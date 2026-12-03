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

test('MCP HTTP JSON-RPC exposes 24 (creator), 33 (dev), and 34 (full) tools', async () => {
    const root = await makeFixture();
    assert.equal(getTools({ mode: 'creator' }).length, 24);
    assert.equal(getTools({ mode: 'dev' }).length, 33);
    assert.equal(getTools({ mode: 'full' }).length, 34);
    assert.equal(getTools({ allowShell: true }).length, 34);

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
        assert.equal(json.result.tools.length, 33);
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
