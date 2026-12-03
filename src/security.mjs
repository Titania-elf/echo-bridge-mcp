import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const DENIED_BASENAMES = new Set([
    'secrets.json',
    '.env',
    '.mcp-secret',
    '.mcp-tunnel.env',
    'id_rsa',
    'id_ed25519',
]);

const DENIED_PATTERNS = [
    /^\.env\..+$/i,
    /\.(pem|key|p12|pfx|jks)$/i,
    /^secrets\.json(\..+)?$/i,
];

const IGNORED_DIRS = new Set([
    'node_modules',
    '.git',
    '.echo-snapshots',
    'cache',
    'thumbnails',
]);

export function isIgnoredDirName(name) {
    return IGNORED_DIRS.has(String(name || ''));
}

export function isSensitivePath(relPath) {
    const normalized = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = normalized.split('/').filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const lower = part.toLowerCase();
        if (DENIED_BASENAMES.has(lower)) return true;
        if (DENIED_PATTERNS.some(re => re.test(part))) return true;
        if (lower === '.git' && parts[i + 1]?.toLowerCase() === 'config') return true;
    }
    return false;
}

export function normalizeRelPath(inputPath) {
    const raw = String(inputPath || '').trim().replace(/\\/g, '/');
    if (!raw || raw === '.') return '';
    return raw.replace(/^\/+/, '');
}

export async function resolveSafePath(stRoot, relPath, { allowRoot = false } = {}) {
    if (!stRoot) throw new Error('未配置 SillyTavern 根目录（ST_ROOT / --root）。');
    const rootAbs = path.resolve(stRoot);
    const cleaned = normalizeRelPath(relPath);
    if (!cleaned && !allowRoot) throw new Error('请提供有效的相对路径。');
    if (cleaned && isSensitivePath(cleaned)) {
        throw new Error(`安全护栏已拦截敏感路径：${cleaned}（禁止访问 secrets.json / .env / 密钥等敏感文件）`);
    }
    const targetAbs = path.resolve(rootAbs, cleaned);
    const relCheck = path.relative(rootAbs, targetAbs);
    if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
        throw new Error(`安全护栏已拦截越界路径：${relPath}`);
    }
    try {
        const [realRoot, realTarget] = await Promise.all([
            fs.realpath(rootAbs),
            fs.realpath(targetAbs),
        ]);
        const realRel = path.relative(realRoot, realTarget);
        if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
            throw new Error(`安全护栏已拦截符号链接越界路径：${relPath}`);
        }
    } catch (err) {
        if (err?.code !== 'ENOENT') throw err;
    }
    return { absPath: targetAbs, relPath: relCheck.replace(/\\/g, '/') };
}

function snapshotDir(stRoot) {
    return path.join(path.resolve(stRoot), '.echo-snapshots');
}

export async function createSnapshot(stRoot, relPaths, reason = '') {
    const dir = snapshotDir(stRoot);
    await fs.mkdir(dir, { recursive: true });
    const id = `snap_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const files = [];
    for (const rel of relPaths) {
        const { absPath, relPath } = await resolveSafePath(stRoot, rel);
        try {
            const content = await fs.readFile(absPath, 'utf8');
            files.push({ path: relPath, existed: true, content });
        } catch (err) {
            if (err?.code === 'ENOENT') files.push({ path: relPath, existed: false, content: '' });
            else throw err;
        }
    }
    const payload = { id, createdAt: new Date().toISOString(), reason: String(reason || ''), files };
    await fs.writeFile(path.join(dir, `${id}.json`), JSON.stringify(payload, null, 2), 'utf8');
    // Keep at most 40 recent snapshots to avoid bloating mobile storage
    const all = (await fs.readdir(dir)).filter(f => f.startsWith('snap_') && f.endsWith('.json')).sort();
    while (all.length > 40) {
        const oldest = all.shift();
        await fs.unlink(path.join(dir, oldest)).catch(() => {});
    }
    return id;
}

export async function listSnapshots(stRoot, limit = 15) {
    const dir = snapshotDir(stRoot);
    let names = [];
    try {
        names = (await fs.readdir(dir)).filter(f => f.startsWith('snap_') && f.endsWith('.json')).sort().reverse();
    } catch { return []; }
    const out = [];
    for (const name of names.slice(0, limit)) {
        try {
            const data = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8'));
            out.push({
                id: data.id,
                createdAt: data.createdAt,
                reason: data.reason,
                files: (data.files || []).map(f => ({ path: f.path, existed: f.existed })),
            });
        } catch { /* skip corrupt */ }
    }
    return out;
}

export async function restoreSnapshot(stRoot, snapshotId = '') {
    const dir = snapshotDir(stRoot);
    let names = [];
    try {
        names = (await fs.readdir(dir)).filter(f => f.startsWith('snap_') && f.endsWith('.json')).sort().reverse();
    } catch {
        throw new Error('当前没有任何可回滚的快照。');
    }
    if (!names.length) throw new Error('当前没有任何可回滚的快照。');
    const targetName = snapshotId
        ? names.find(n => n === `${snapshotId}.json` || n.startsWith(`${snapshotId}`))
        : names[0];
    if (!targetName) throw new Error(`未找到快照：${snapshotId}`);
    const snap = JSON.parse(await fs.readFile(path.join(dir, targetName), 'utf8'));
    const restored = [];
    for (const item of snap.files || []) {
        const { absPath, relPath } = await resolveSafePath(stRoot, item.path);
        if (item.existed) {
            await fs.mkdir(path.dirname(absPath), { recursive: true });
            await fs.writeFile(absPath, item.content, 'utf8');
            restored.push({ path: relPath, action: 'restored' });
        } else {
            await fs.unlink(absPath).catch(() => {});
            restored.push({ path: relPath, action: 'removed_new_file' });
        }
    }
    return { snapshot_id: snap.id, createdAt: snap.createdAt, reason: snap.reason, restored };
}
