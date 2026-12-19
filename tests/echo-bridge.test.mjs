import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createMcpServer, getTools, executeTool } from '../src/server.mjs';
import { resolveStUserDirs } from '../src/preset-theme-ops.mjs';

async function makeFixture() {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'echo-st-mcp-'));
    await fs.mkdir(path.join(root, 'data', 'default-user', 'worlds'), { recursive: true });
    await fs.mkdir(path.join(root, 'data', 'default-user', 'characters'), { recursive: true });
    await fs.mkdir(path.join(root, 'data', 'default-user', 'OpenAI Settings'), { recursive: true });
    await fs.mkdir(path.join(root, 'data', 'default-user', 'themes'), { recursive: true });
    await fs.mkdir(path.join(root, 'public', 'scripts', 'extensions', 'third-party', 'demo-ext'), { recursive: true });

    await fs.writeFile(path.join(root, 'secrets.json'), '{"openai":"sk-secret"}', 'utf8');
    await fs.writeFile(path.join(root, '.env'), 'API_KEY=topsecret\n', 'utf8');
    await fs.writeFile(
        path.join(root, 'public', 'scripts', 'extensions', 'third-party', 'demo-ext', 'index.js'),
        'export const version = 1;\nexport function greet() { return "hello"; }\n',
        'utf8',
    );
    await fs.writeFile(
        path.join(root, 'data', 'default-user', 'OpenAI Settings', 'MyPreset.json'),
        JSON.stringify({
            temperature: 0.9,
            prompts: [{ identifier: 'main', name: 'Main Prompt', role: 'system', content: 'Old prompt' }],
            prompt_order: [{ character_id: 100001, order: [{ identifier: 'main', enabled: true }] }],
        }, null, 2),
        'utf8',
    );
    await fs.writeFile(
        path.join(root, 'data', 'default-user', 'themes', 'Midnight.json'),
        JSON.stringify({ name: 'Midnight', blur_strength: 8, custom_css: 'body { color: #eee; }' }, null, 2),
        'utf8',
    );
    return root;
}

test('security guard blocks secrets.json, .env, and path traversal', async () => {
    const root = await makeFixture();
    const ctx = { ...resolveStUserDirs(root), allowShell: false };

    const tree = await executeTool(ctx, 'st_workspace_tree', { max_depth: 3 });
    assert.ok(!tree.entries.some(e => e.includes('secrets.json') || e.includes('.env')));

    await assert.rejects(() => executeTool(ctx, 'st_batch_read', { requests: [{ path: 'secrets.json' }] }), /安全护栏/);
    await assert.rejects(() => executeTool(ctx, 'st_batch_read', { requests: [{ path: '.env' }] }), /安全护栏/);
    await assert.rejects(() => executeTool(ctx, 'st_batch_read', { requests: [{ path: '../outside.txt' }] }), /越界/);
    await assert.rejects(() => executeTool(ctx, 'st_shell_exec', { command: 'echo hi' }), /未启用/);
});

test('st_safe_patch applies edit, checks JS syntax, and st_rollback_last restores cleanly', async () => {
    const root = await makeFixture();
    const ctx = { ...resolveStUserDirs(root), allowShell: false };
    const rel = 'public/scripts/extensions/third-party/demo-ext/index.js';

    const patched = await executeTool(ctx, 'st_safe_patch', {
        path: rel,
        edits: [{ old_text: 'return "hello";', new_text: 'return "echo-st";' }],
        verify_js: true,
    });
    assert.equal(patched.ok, true);
    assert.equal(patched.syntax_check.ok, true);

    const readAfter = await executeTool(ctx, 'st_batch_read', { requests: [{ path: rel, start_line: 1, end_line: 5 }] });
    assert.match(readAfter.fragments[0].content, /echo-st/);

    // Invalid JS triggers auto-rollback
    await assert.rejects(() => executeTool(ctx, 'st_safe_patch', {
        path: rel,
        edits: [{ old_text: 'return "echo-st";', new_text: 'return (((' }],
        verify_js: true,
    }), /自动回滚/);

    // Manual rollback restores original
    const rolled = await executeTool(ctx, 'st_rollback_last', { snapshot_id: patched.snapshot_id });
    assert.equal(rolled.restored[0].action, 'restored');
    const readFinal = await executeTool(ctx, 'st_batch_read', { requests: [{ path: rel }] });
    assert.match(readFinal.fragments[0].content, /hello/);
});

test('preset & theme structured tools read, update, and snapshot safely', async () => {
    const root = await makeFixture();
    const ctx = { ...resolveStUserDirs(root), allowShell: false };

    const presets = await executeTool(ctx, 'list_presets', {});
    assert.equal(presets.count, 1);

    await executeTool(ctx, 'update_preset_prompt', {
        name: 'MyPreset',
        identifier: 'main',
        content: 'Updated system prompt',
        enabled: false,
    });
    const presetRead = await executeTool(ctx, 'read_preset', { name: 'MyPreset', identifier: 'main' });
    assert.equal(presetRead.prompt.content, 'Updated system prompt');
    assert.equal(presetRead.prompt.enabled, false);

    await executeTool(ctx, 'update_theme_css', { name: 'Midnight', custom_css: 'body { color: #d4af72; }' });
    const theme = await executeTool(ctx, 'read_theme_css', { name: 'Midnight' });
    assert.match(theme.custom_css, /#d4af72/);
});

test('MCP HTTP JSON-RPC exposes 30 (creator), 39 (dev), and 40 (full) tools', async () => {
    const root = await makeFixture();
    assert.equal(getTools({ mode: 'creator' }).length, 30);
    assert.equal(getTools({ mode: 'dev' }).length, 39);
    assert.equal(getTools({ mode: 'full' }).length, 40);
    assert.equal(getTools({ allowShell: true }).length, 40);

    const server = createMcpServer({ stRoot: root, secret: 'testsec', allowShell: false });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}/mcp/testsec`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
        });
        assert.equal(res.status, 200);
        const json = await res.json();
        assert.equal(json.result.tools.length, 39);
    } finally {
        server.close();
    }
});

test('creator mode blocks workspace tools and st_git_commit_push restricts to third-party extensions', async () => {
    const root = await makeFixture();
    const creatorCtx = { ...resolveStUserDirs(root), mode: 'creator' };
    await assert.rejects(() => executeTool(creatorCtx, 'st_workspace_tree', {}), /创作模式/);
    await assert.rejects(() => executeTool(creatorCtx, 'st_git_commit_push', { subpath: 'public/scripts/extensions/third-party/demo-ext', message: 'test' }), /创作模式/);

    const devCtx = { ...resolveStUserDirs(root), mode: 'dev' };
    await assert.rejects(() => executeTool(devCtx, 'st_git_commit_push', { subpath: 'data/default-user', message: 'bad' }), /仅允许在/);
});

test('character card read/update supports extensions_patch (e.g. tavern_helper & regex_scripts)', async () => {
    const root = await makeFixture();
    const ctx = { ...resolveStUserDirs(root), mode: 'creator' };

    await executeTool(ctx, 'create_character', { name: 'HelperHero', description: 'Test hero' });
    await executeTool(ctx, 'update_character', {
        character: 'HelperHero',
        extensions_patch: {
            tavern_helper: { scripts: [{ name: 'status-bar', enabled: true, content: 'console.log("ok")' }] },
            regex_scripts: [{ scriptName: 'hide-tag', findRegex: '<tag>.*?</tag>', replaceString: '' }],
        },
    });
    const card = await executeTool(ctx, 'read_character', { character: 'HelperHero' });
    assert.equal(card.extensions.tavern_helper.scripts[0].name, 'status-bar');
    assert.equal(card.extensions.regex_scripts[0].scriptName, 'hide-tag');
});

test('manage_character_regex & manage_character_scripts CRUD with defaults, V2/V3 PNG sync, and extension preservation', async () => {
    const root = await makeFixture();
    const ctx = { ...resolveStUserDirs(root), mode: 'creator' };

    await executeTool(ctx, 'create_character', { name: 'StatusHero', description: 'Card with regex & scripts', worldbook: 'MainLore' });

    // Regex CRUD
    const addedRx = await executeTool(ctx, 'manage_character_regex', {
        character: 'StatusHero',
        action: 'add',
        scriptName: '状态栏渲染',
        findRegex: '/<status>([\\s\\S]*?)<\\/status>/g',
        replaceString: '<div class="status">$1</div>',
    });
    assert.equal(addedRx.ok, true);
    assert.ok(addedRx.item.id);
    assert.deepEqual(addedRx.item.trimStrings, []);
    assert.deepEqual(addedRx.item.placement, [2]);
    assert.equal(addedRx.item.disabled, false);
    assert.equal(addedRx.item.markdownOnly, true);
    assert.equal(addedRx.item.promptOnly, false);
    assert.equal(addedRx.item.runOnEdit, false);
    assert.equal(addedRx.item.substituteRegex, 0);
    assert.equal(addedRx.item.minDepth, null);
    assert.equal(addedRx.item.maxDepth, null);

    const toggledRx = await executeTool(ctx, 'manage_character_regex', { character: 'StatusHero', action: 'toggle', scriptName: '状态栏渲染' });
    assert.equal(toggledRx.item.disabled, true);

    // TavernHelper Script CRUD (also preserve existing variables & extensions.world)
    await executeTool(ctx, 'update_character', {
        character: 'StatusHero',
        extensions_patch: { tavern_helper: { scripts: [], variables: { hp: 100 } } },
    });
    const addedSc = await executeTool(ctx, 'manage_character_scripts', {
        character: 'StatusHero',
        action: 'add',
        name: '状态栏交互脚本',
        content: 'console.log("status ready");',
    });
    assert.equal(addedSc.ok, true);
    assert.equal(addedSc.item.type, 'script');
    assert.equal(addedSc.item.enabled, true);
    assert.deepEqual(addedSc.item.button, { enabled: true, buttons: [] });
    assert.deepEqual(addedSc.item.export_with, { data: true, button: true });

    await executeTool(ctx, 'manage_character_scripts', {
        character: 'StatusHero',
        action: 'update',
        id: addedSc.item.id,
        content: 'console.log("updated");',
        enabled: false,
    });

    const card = await executeTool(ctx, 'read_character', { character: 'StatusHero' });
    assert.equal(card.bound_worldbook, 'MainLore');
    assert.equal(card.regex_scripts.length, 1);
    assert.equal(card.regex_scripts[0].disabled, true);
    assert.equal(card.tavern_helper_scripts.length, 1);
    assert.equal(card.tavern_helper_scripts[0].content, 'console.log("updated");');
    assert.equal(card.tavern_helper_scripts[0].enabled, false);
    assert.equal(card.extensions.tavern_helper.variables.hp, 100);

    // Delete both
    await executeTool(ctx, 'manage_character_regex', { character: 'StatusHero', action: 'delete', id: addedRx.item.id });
    await executeTool(ctx, 'manage_character_scripts', { character: 'StatusHero', action: 'delete', name: '状态栏交互脚本' });
    const afterDel = await executeTool(ctx, 'read_character', { character: 'StatusHero' });
    assert.equal(afterDel.regex_scripts.length, 0);
    assert.equal(afterDel.tavern_helper_scripts.length, 0);
    assert.equal(afterDel.bound_worldbook, 'MainLore');
});

test('worldbook update_entry works with both numeric and string uid', async () => {
    const root = await makeFixture();
    const ctx = { ...resolveStUserDirs(root), mode: 'creator' };

    await executeTool(ctx, 'create_worldbook', { book: 'DemoBook' });
    const created = await executeTool(ctx, 'create_entry', {
        book: 'DemoBook',
        title: '旧城钟楼',
        content: '初始描述',
        mode: 'green',
        keys: ['钟楼'],
    });
    const updNum = await executeTool(ctx, 'update_entry', {
        book: 'DemoBook',
        uid: Number(created.uid),
        content: '更新后的数字UID描述',
    });
    assert.equal(updNum.title, '旧城钟楼');

    const updStr = await executeTool(ctx, 'update_entry', {
        book: 'DemoBook',
        uid: String(created.uid),
        title: '旧城钟楼（已修）',
        mode: 'blue',
    });
    assert.equal(updStr.title, '旧城钟楼（已修）');
    assert.equal(updStr.mode, 'blue');
});


test('Echo Canvas bridge syncs OCs/skills and delivers AI-pushed prompts to app', async () => {
    const root = await makeFixture();
    const stateFile = path.join(root, '.test-canvas-state.json');
    const server = createMcpServer({ stRoot: root, secret: 'csec', mode: 'creator', canvasStateFile: stateFile });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    try {
        // 1. App syncs OCs & skills
        const syncRes = await fetch(`${base}/canvas/csec/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ocs: [{ id: 'oc1', name: '陆望舒', corePrompt: '1boy, black hair', outfits: [{ id: 'o1', name: '常服', prompt: 'hanfu' }] }],
                skills: [{ id: 'sk1', name: '光影写词', content: 'Always describe lighting clearly.' }],
            }),
        });
        assert.equal(syncRes.status, 200);
        const syncJson = await syncRes.json();
        assert.equal(syncJson.ocsCount, 1);
        assert.equal(syncJson.skillsCount, 1);

        // 2. Web AI reads OCs & skills via MCP
        const callMcp = async (name, args = {}) => {
            const r = await fetch(`${base}/mcp/csec`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
            });
            const j = await r.json();
            return j.result.structuredContent;
        };
        const ocs = await callMcp('canvas_list_ocs', { query: '望舒' });
        assert.equal(ocs.total, 1);
        assert.equal(ocs.ocs[0].name, '陆望舒');

        const skills = await callMcp('canvas_list_skills');
        assert.equal(skills.total, 1);
        assert.equal(skills.skills[0].name, '光影写词');

        // 3. Web AI pushes prompt to Echo Canvas
        const pushed = await callMcp('canvas_send_prompt', {
            positive_prompt: 'rainy night, holding umbrella, cinematic lighting',
            oc_name: '陆望舒',
            outfit_name: '常服',
            ratio: 'portrait',
            auto_generate: true,
        });
        assert.equal(pushed.queued, true);
        assert.equal(pushed.pendingCount, 1);

        // 4. App polls & acknowledges
        const pollJson = await (await fetch(`${base}/canvas/csec/poll`)).json();
        assert.equal(pollJson.jobs.length, 1);
        assert.equal(pollJson.jobs[0].ocName, '陆望舒');

        const ackJson = await (await fetch(`${base}/canvas/csec/ack`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: [pollJson.jobs[0].id], status: 'started' }),
        })).json();
        assert.equal(ackJson.remaining, 0);
    } finally {
        server.close();
    }
});


test('Canvas power endpoint reports status and rejects invalid actions', async () => {
    const root = await makeFixture();
    const server = createMcpServer({ stRoot: root, secret: 'psec', mode: 'creator' });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    try {
        const st = await (await fetch(`${base}/canvas/psec/power`)).json();
        assert.equal(st.ok, true);
        assert.equal(typeof st.supported, 'boolean');

        const bad = await fetch(`${base}/canvas/psec/power`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'unknown_action' }),
        });
        assert.equal(bad.status, 400);
        const badJson = await bad.json();
        assert.equal(badJson.ok, false);
    } finally {
        server.close();
    }
});
