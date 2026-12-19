import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WORKSPACE_TOOLS, SHELL_TOOL, PRESET_THEME_TOOLS } from './tools-registry.mjs';
import { CREATOR_TOOLS } from './creator-tools.mjs';
import { CANVAS_TOOLS, CanvasBridgeStore } from './canvas-bridge.mjs';
import { getPowerStatus, executePowerAction } from './power-control.mjs';
import {
    stWorkspaceTree,
    stCodeSearch,
    stBatchRead,
    stSafePatch,
    stWriteFile,
    stRollbackLast,
    stGitDiff,
    stScopedExec,
    stShellExec,
    stGitCommitPush,
} from './workspace-ops.mjs';
import {
    resolveStUserDirs,
    listPresets,
    readPreset,
    updatePresetPrompt,
    listThemes,
    readThemeCss,
    updateThemeCss,
} from './preset-theme-ops.mjs';
import {
    listWorldbooks,
    getWorldbookTree,
    searchEntries,
    readEntries,
    createWorldbook,
    createFolder,
    createEntry,
    updateEntry,
    deleteEntry,
} from './worldbook-ops.mjs';
import {
    listCharacters,
    readCharacter,
    createCharacter,
    updateCharacter,
    manageGreetings,
    embedWorldbookIntoCharacter,
    manageCharacterRegex,
    manageCharacterScripts,
} from './character-ops.mjs';
import {
    prepareOrganization,
    applyOrganizationBatch,
    restoreOrganizationBackup,
} from './organize-ops.mjs';

const SUPPORTED_PROTOCOLS = new Set(['2025-06-18', '2025-03-26', '2024-11-05']);
const DEFAULT_PROTOCOL = '2025-03-26';
const MAX_BODY_BYTES = 4 * 1024 * 1024;

const SERVER_INSTRUCTIONS = [
    'Echo Bridge MCP (回声之桥) is a full-stack SillyTavern Agent MCP rooted at the user\'s SillyTavern directory.',
    'Use st_workspace_tree / st_code_search / st_batch_read / st_safe_patch / st_write_file / st_rollback_last / st_scoped_exec to inspect SillyTavern source code, build or edit third-party extensions, and verify JS syntax.',
    'Use dedicated structured tools for Presets (list_presets / read_preset / update_preset_prompt), Themes (list_themes / read_theme_css / update_theme_css), Worldbooks (list_worldbooks / get_worldbook_tree / ...), and PNG Character Cards (list_characters / read_character / ...).',
    'Every write creates an automatic recovery snapshot inside .echo-snapshots/; use st_rollback_last if an edit needs to be reverted.',
    'Use canvas_list_ocs / canvas_list_skills / canvas_send_prompt / canvas_get_status to read the user\'s Echo Canvas (回声绘境) OC prompts & skills and push generated prompts straight to their drawing app.',
    'Sensitive files such as secrets.json and .env are blocked by the built-in security guard.',
].join(' ');

export const MODE_LABELS = {
    creator: '创作模式（仅世界书 / 角色卡 / 预设 / 主题美化）',
    dev: '开发者模式（创作 + 酒馆源码工程 + 安全插件提交推送）',
    full: '全权限模式（开发者模式 + 高阶自定义 Shell）',
};

export function normalizeMode(mode, allowShell = false) {
    if (allowShell) return 'full';
    const clean = String(mode || 'dev').trim().toLowerCase();
    if (clean === 'creator' || clean === 'dev' || clean === 'full') return clean;
    return 'dev';
}

const WORKSPACE_TOOL_NAMES = new Set(WORKSPACE_TOOLS.map(t => t.name));

export function getTools({ mode = 'dev', allowShell = false } = {}) {
    const resolved = normalizeMode(mode, allowShell);
    return [
        ...(resolved === 'creator' ? [] : WORKSPACE_TOOLS),
        ...(resolved === 'full' ? [SHELL_TOOL] : []),
        ...PRESET_THEME_TOOLS,
        ...CREATOR_TOOLS,
        ...CANVAS_TOOLS,
    ];
}

export async function executeTool(ctx, name, args = {}) {
    const { stRoot, worldsDir, charactersDir, presetsDir, themesDir, allowShell } = ctx;
    const mode = normalizeMode(ctx.mode, allowShell);
    if (mode === 'creator' && (WORKSPACE_TOOL_NAMES.has(name) || name === 'st_shell_exec')) {
        throw new Error(`当前为「创作模式」，未开放源码工程或终端工具（${name}）。请使用 --mode dev 或 --mode full 启动，或在 Termux 运行 echo-bridge --config 切换模式。`);
    }
    switch (name) {
        // Workspace & Extension Engineering
        case 'st_workspace_tree': return stWorkspaceTree(stRoot, args);
        case 'st_code_search': return stCodeSearch(stRoot, args);
        case 'st_batch_read': return stBatchRead(stRoot, args);
        case 'st_safe_patch': return stSafePatch(stRoot, args);
        case 'st_write_file': return stWriteFile(stRoot, args);
        case 'st_rollback_last': return stRollbackLast(stRoot, args);
        case 'st_git_diff': return stGitDiff(stRoot, args);
        case 'st_scoped_exec': return stScopedExec(stRoot, args);
        case 'st_git_commit_push': return stGitCommitPush(stRoot, args);
        case 'st_shell_exec': return stShellExec(stRoot, args, { allowShell: mode === 'full' });

        // Presets & Themes
        case 'list_presets': return listPresets(presetsDir);
        case 'read_preset': return readPreset(presetsDir, args);
        case 'update_preset_prompt': return updatePresetPrompt(stRoot, presetsDir, args);
        case 'list_themes': return listThemes(themesDir);
        case 'read_theme_css': return readThemeCss(themesDir, args);
        case 'update_theme_css': return updateThemeCss(stRoot, themesDir, args);

        // Worldbook CRUD & Organization
        case 'list_worldbooks': return listWorldbooks(worldsDir);
        case 'get_worldbook_tree': return getWorldbookTree(worldsDir, args.book);
        case 'search_entries': return searchEntries(worldsDir, args.book, args.query, args.folder_path || '');
        case 'read_entries': return readEntries(worldsDir, args.book, args.uids);
        case 'create_worldbook': return createWorldbook(worldsDir, args.book);
        case 'create_folder': return createFolder(worldsDir, args.book, args.name, args.parent_path || '');
        case 'create_entry': return createEntry(worldsDir, args.book, args);
        case 'update_entry': return updateEntry(worldsDir, args.book, args);
        case 'delete_entry': return deleteEntry(worldsDir, args.book, args.uid);
        case 'prepare_organization': return prepareOrganization(worldsDir, args.book, args);
        case 'apply_organization_batch': return applyOrganizationBatch(worldsDir, args.book, args);
        case 'restore_organization_backup': return restoreOrganizationBackup(worldsDir, args.book, args.backup_file || '');

        // Character Cards (V2/V3 PNG)
        case 'list_characters': return listCharacters(charactersDir);
        case 'read_character': return readCharacter(charactersDir, args.character);
        case 'create_character': return createCharacter(charactersDir, args);
        case 'update_character': return updateCharacter(charactersDir, args);
        case 'manage_greetings': return manageGreetings(charactersDir, args);
        case 'embed_worldbook_into_character': return embedWorldbookIntoCharacter(worldsDir, charactersDir, args);
        case 'manage_character_regex': return manageCharacterRegex(charactersDir, args);
        case 'manage_character_scripts': return manageCharacterScripts(charactersDir, args);

        // Echo Canvas (回声绘境) Bridge
        case 'canvas_list_ocs': return ctx.canvasStore.listOcs(args.query || '');
        case 'canvas_list_skills': return ctx.canvasStore.listSkills(args.query || '');
        case 'canvas_send_prompt': return ctx.canvasStore.enqueuePrompt(args);
        case 'canvas_get_status': return ctx.canvasStore.getStatus();

        default:
            throw new Error(`未知工具：${name}`);
    }
}
function readBody(req) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', chunk => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                reject(new Error('Request body too large'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        req.on('error', reject);
    });
}

function sendJson(res, status, data, extraHeaders = {}) {
    const body = JSON.stringify(data);
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'Mcp-Session-Id',
        ...extraHeaders,
    });
    res.end(body);
}

function timingSafeMatch(a, b) {
    const bufA = Buffer.from(String(a));
    const bufB = Buffer.from(String(b));
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

export function createMcpServer({ stRoot, userHandle = 'default-user', worldsDir = '', charactersDir = '', secret = '', mode = 'dev', allowShell = false, canvasStateFile = '' }) {
    const resolvedMode = normalizeMode(mode, allowShell);
    const dirs = resolveStUserDirs(stRoot, userHandle, { worldsDir, charactersDir });
    const canvasStore = new CanvasBridgeStore(canvasStateFile || path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), '.echo-canvas-state.json'));
    const ctx = { ...dirs, mode: resolvedMode, allowShell: resolvedMode === 'full', canvasStore };
    const tools = getTools({ mode: resolvedMode });
    const sessions = new Set();

    async function handleRpc(message) {
        if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
            return { jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
        }
        const { id, method, params } = message;
        if (id === undefined) return null;

        if (method === 'initialize') {
            const requested = params?.protocolVersion;
            const protocolVersion = SUPPORTED_PROTOCOLS.has(requested) ? requested : DEFAULT_PROTOCOL;
            return {
                jsonrpc: '2.0',
                id,
                result: {
                    protocolVersion,
                    capabilities: { tools: { listChanged: false } },
                    serverInfo: { name: 'echo-bridge-mcp', version: '1.0.0' },
                    instructions: SERVER_INSTRUCTIONS,
                },
            };
        }

        if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
        if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools } };

        if (method === 'tools/call') {
            try {
                const data = await executeTool(ctx, params?.name, params?.arguments || {});
                return {
                    jsonrpc: '2.0',
                    id,
                    result: {
                        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
                        structuredContent: data,
                        isError: false,
                    },
                };
            } catch (error) {
                return {
                    jsonrpc: '2.0',
                    id,
                    result: {
                        content: [{ type: 'text', text: String(error?.message || '工具执行失败') }],
                        isError: true,
                    },
                };
            }
        }

        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
    }

    return http.createServer(async (req, res) => {
        const url = new URL(req.url || '/', 'http://localhost');
        const pathname = url.pathname.replace(/\/+$/, '') || '/';

        if (req.method === 'OPTIONS') {
            res.writeHead(204, {
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
                'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Authorization, ngrok-skip-browser-warning',
                'Access-Control-Expose-Headers': 'Mcp-Session-Id',
            });
            res.end();
            return;
        }

        if (req.method === 'GET' && pathname === '/health') {
            sendJson(res, 200, { ok: true, server: 'echo-bridge-mcp', version: '1.0.0', mode: ctx.mode, tools: tools.length, allowShell: ctx.allowShell });
            return;
        }

        const canvasBase = secret ? `/canvas/${secret}` : '/canvas';
        if (pathname.startsWith(`${canvasBase}/`) || pathname === canvasBase) {
            const sub = pathname.slice(canvasBase.length);
            if (req.method === 'GET' && sub === '/poll') {
                sendJson(res, 200, await canvasStore.pollFromApp());
                return;
            }
            if (req.method === 'GET' && sub === '/power') {
                sendJson(res, 200, getPowerStatus());
                return;
            }
            if (req.method === 'POST' && sub === '/power') {
                let bodyObj;
                try {
                    bodyObj = JSON.parse(await readBody(req));
                } catch {
                    sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
                    return;
                }
                try {
                    const out = await executePowerAction(bodyObj || {});
                    sendJson(res, out.ok === false ? 400 : 200, out);
                } catch (err) {
                    sendJson(res, 400, { ok: false, error: String(err?.message || '操作失败') });
                }
                return;
            }
            if (req.method === 'POST' && (sub === '/sync' || sub === '/ack')) {
                let bodyObj;
                try {
                    bodyObj = JSON.parse(await readBody(req));
                } catch {
                    sendJson(res, 400, { error: 'Invalid JSON' });
                    return;
                }
                const out = sub === '/sync'
                    ? await canvasStore.syncFromApp(bodyObj)
                    : await canvasStore.ackFromApp(bodyObj);
                sendJson(res, 200, out);
                return;
            }
            sendJson(res, 404, { error: 'Not Found' });
            return;
        }

        const expectedPath = secret ? `/mcp/${secret}` : '/mcp';
        if (!timingSafeMatch(pathname, expectedPath)) {
            sendJson(res, 404, { error: 'Not Found' });
            return;
        }

        if (req.method === 'DELETE') {
            const sessionId = req.headers['mcp-session-id'];
            if (typeof sessionId === 'string') sessions.delete(sessionId);
            res.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
            res.end();
            return;
        }

        if (req.method === 'GET') {
            res.writeHead(405, { Allow: 'POST, DELETE, OPTIONS', 'Access-Control-Allow-Origin': '*' });
            res.end('Method Not Allowed');
            return;
        }

        if (req.method !== 'POST') {
            sendJson(res, 405, { error: 'Method Not Allowed' });
            return;
        }

        let payload;
        try {
            payload = JSON.parse(await readBody(req));
        } catch {
            sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
            return;
        }

        const extraHeaders = {};
        const incomingSession = req.headers['mcp-session-id'];
        if (payload?.method === 'initialize') {
            const sessionId = crypto.randomUUID();
            sessions.add(sessionId);
            extraHeaders['Mcp-Session-Id'] = sessionId;
        } else if (typeof incomingSession === 'string' && incomingSession) {
            extraHeaders['Mcp-Session-Id'] = incomingSession;
        }

        if (Array.isArray(payload)) {
            const responses = (await Promise.all(payload.map(item => handleRpc(item)))).filter(Boolean);
            if (!responses.length) {
                res.writeHead(202, { 'Access-Control-Allow-Origin': '*', ...extraHeaders });
                res.end();
                return;
            }
            sendJson(res, 200, responses, extraHeaders);
            return;
        }

        const response = await handleRpc(payload);
        if (response === null) {
            res.writeHead(202, { 'Access-Control-Allow-Origin': '*', ...extraHeaders });
            res.end();
            return;
        }
        sendJson(res, 200, response, extraHeaders);
    });
}

async function resolveSecret(repoDir) {
    if (process.env.MCP_SECRET) return process.env.MCP_SECRET.trim();
    const secretFile = path.join(repoDir, '.mcp-secret');
    try {
        const existing = (await fs.readFile(secretFile, 'utf8')).trim();
        if (existing) return existing;
    } catch { /* generate on first run */ }
    const generated = crypto.randomBytes(24).toString('base64url');
    await fs.writeFile(secretFile, `${generated}\n`, 'utf8');
    return generated;
}

function parseCliArgs(argv) {
    const out = {};
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--root' && argv[i + 1]) out.stRoot = argv[++i];
        else if (argv[i] === '--user' && argv[i + 1]) out.userHandle = argv[++i];
        else if (argv[i] === '--worlds' && argv[i + 1]) out.worldsDir = argv[++i];
        else if (argv[i] === '--characters' && argv[i + 1]) out.charactersDir = argv[++i];
        else if (argv[i] === '--port' && argv[i + 1]) out.port = Number(argv[++i]);
        else if (argv[i] === '--host' && argv[i + 1]) out.host = argv[++i];
        else if (argv[i] === '--mode' && argv[i + 1]) out.mode = argv[++i];
        else if (argv[i] === '--allow-shell') out.allowShell = true;
    }
    return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
    const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const cli = parseCliArgs(process.argv.slice(2));
    const stRoot = cli.stRoot || process.env.ST_ROOT || '';
    if (!stRoot) {
        console.error('请通过 --root 或环境变量 ST_ROOT 指定 SillyTavern 根目录。');
        console.error('示例：node src/server.mjs --root "F:\\LEE\\SillyTavern-1.18.0"');
        process.exit(1);
    }
    const userHandle = cli.userHandle || process.env.ST_USER || 'default-user';
    const allowShell = Boolean(cli.allowShell || process.env.ECHO_ALLOW_SHELL === '1');
    const mode = normalizeMode(cli.mode || process.env.ECHO_MODE || 'dev', allowShell);
    const host = cli.host || process.env.HOST || '127.0.0.1';
    const port = cli.port || Number(process.env.PORT) || 3789;
    const secret = await resolveSecret(repoDir);
    const dirs = resolveStUserDirs(stRoot, userHandle, {
        worldsDir: cli.worldsDir || process.env.WORLDS_DIR || '',
        charactersDir: cli.charactersDir || process.env.CHARACTERS_DIR || '',
    });
    const server = createMcpServer({
        stRoot: dirs.stRoot,
        userHandle,
        worldsDir: dirs.worldsDir,
        charactersDir: dirs.charactersDir,
        secret,
        mode,
        allowShell,
    });
    server.listen(port, host, () => {
        const count = getTools({ mode }).length;
        console.log('[回声之桥 · Echo Bridge MCP] 服务已启动');
        console.log(`  酒馆根目录 : ${dirs.stRoot}`);
        console.log(`  用户目录   : ${dirs.userDir}`);
        console.log(`  已加载工具 : ${count} 个（高阶 Shell：${allowShell ? '已开启' : '已关闭（安全默认）'}）`);
        console.log(`  本地端点   : http://${host}:${port}/mcp/${secret}`);
    });
}
