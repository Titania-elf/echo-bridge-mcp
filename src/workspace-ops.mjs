import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile, exec } from 'node:child_process';
import { promisify } from 'node:util';
import {
    resolveSafePath,
    isSensitivePath,
    isIgnoredDirName,
    createSnapshot,
    listSnapshots,
    restoreSnapshot,
} from './security.mjs';

const execFileAsync = promisify(execFile);
const execAsync = promisify(exec);

const BINARY_EXTS = new Set([
    '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.bmp',
    '.mp3', '.wav', '.ogg', '.flac', '.mp4', '.webm',
    '.zip', '.tar', '.gz', '.7z', '.woff', '.woff2', '.ttf', '.otf', '.pdf',
]);

function globToRegex(glob) {
    if (!glob) return null;
    const escaped = String(glob)
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*\*/g, '::DOUBLE_STAR::')
        .replace(/\*/g, '[^/]*')
        .replace(/::DOUBLE_STAR::/g, '.*')
        .replace(/\?/g, '.');
    return new RegExp(`^${escaped}$`, 'i');
}

export async function stWorkspaceTree(stRoot, { subpath = '', max_depth = 3, max_entries = 200 } = {}) {
    const { absPath, relPath } = await resolveSafePath(stRoot, subpath, { allowRoot: true });
    const depthLimit = Math.max(1, Math.min(Number(max_depth) || 3, 6));
    const entryLimit = Math.max(10, Math.min(Number(max_entries) || 200, 600));
    const entries = [];
    let truncated = false;

    async function walk(dirAbs, dirRel, depth) {
        if (entries.length >= entryLimit) { truncated = true; return; }
        let items;
        try {
            items = await fs.readdir(dirAbs, { withFileTypes: true });
        } catch { return; }
        items.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
        for (const item of items) {
            if (entries.length >= entryLimit) { truncated = true; return; }
            const childRel = dirRel ? `${dirRel}/${item.name}` : item.name;
            if (isSensitivePath(childRel)) continue;
            if (item.isDirectory()) {
                if (isIgnoredDirName(item.name)) continue;
                entries.push({ path: childRel + '/', type: 'dir' });
                if (depth < depthLimit) await walk(path.join(dirAbs, item.name), childRel, depth + 1);
            } else {
                entries.push({ path: childRel, type: 'file' });
            }
        }
    }

    await walk(absPath, relPath, 1);
    return {
        root: relPath || '.',
        count: entries.length,
        truncated,
        entries: entries.map(e => e.path),
    };
}

export async function stCodeSearch(stRoot, { pattern, subpath = '', glob = '', ignore_case = true, max_matches = 60, context_lines = 1 } = {}) {
    if (!pattern) throw new Error('请提供搜索正则表达式 pattern。');
    const { absPath, relPath } = await resolveSafePath(stRoot, subpath, { allowRoot: true });
    const regex = new RegExp(pattern, ignore_case ? 'i' : '');
    const globRe = globToRegex(glob);
    const limit = Math.max(1, Math.min(Number(max_matches) || 60, 150));
    const ctx = Math.max(0, Math.min(Number(context_lines) || 1, 3));
    const matches = [];
    let filesScanned = 0;
    let truncated = false;

    async function scan(dirAbs, dirRel) {
        if (matches.length >= limit) { truncated = true; return; }
        let items;
        try { items = await fs.readdir(dirAbs, { withFileTypes: true }); } catch { return; }
        for (const item of items) {
            if (matches.length >= limit) { truncated = true; return; }
            const childRel = dirRel ? `${dirRel}/${item.name}` : item.name;
            if (isSensitivePath(childRel)) continue;
            const childAbs = path.join(dirAbs, item.name);
            if (item.isDirectory()) {
                if (isIgnoredDirName(item.name)) continue;
                await scan(childAbs, childRel);
            } else {
                const ext = path.extname(item.name).toLowerCase();
                if (BINARY_EXTS.has(ext)) continue;
                if (globRe && !globRe.test(childRel) && !globRe.test(item.name)) continue;
                let stat;
                try { stat = await fs.stat(childAbs); } catch { continue; }
                if (stat.size > 1024 * 1024) continue; // skip >1MB files
                filesScanned++;
                let text;
                try { text = await fs.readFile(childAbs, 'utf8'); } catch { continue; }
                const lines = text.split(/\r?\n/);
                for (let i = 0; i < lines.length; i++) {
                    if (regex.test(lines[i])) {
                        const start = Math.max(0, i - ctx);
                        const end = Math.min(lines.length - 1, i + ctx);
                        const snippet = [];
                        for (let j = start; j <= end; j++) {
                            snippet.push(`${j + 1}: ${lines[j].slice(0, 260)}`);
                        }
                        matches.push({ path: childRel, line: i + 1, snippet: snippet.join('\n') });
                        if (matches.length >= limit) { truncated = true; return; }
                    }
                }
            }
        }
    }

    await scan(absPath, relPath);
    return { pattern, subpath: relPath || '.', files_scanned: filesScanned, match_count: matches.length, truncated, matches };
}

export async function stBatchRead(stRoot, { requests = [] } = {}) {
    if (!Array.isArray(requests) || !requests.length) throw new Error('请提供至少一个读取请求 requests。');
    const slice = requests.slice(0, 8);
    const results = [];
    for (const req of slice) {
        const { absPath, relPath } = await resolveSafePath(stRoot, req.path);
        const text = await fs.readFile(absPath, 'utf8');
        const lines = text.split(/\r?\n/);
        const start = Math.max(1, Number(req.start_line) || 1);
        const end = Math.min(lines.length, Number(req.end_line) || Math.min(lines.length, start + 199));
        const numbered = [];
        for (let i = start; i <= end; i++) {
            numbered.push(`${i}: ${lines[i - 1]}`);
        }
        results.push({
            path: relPath,
            total_lines: lines.length,
            start_line: start,
            end_line: end,
            content: numbered.join('\n'),
        });
    }
    return { count: results.length, fragments: results };
}
async function checkJsSyntax(absPath, sourceText = null) {
    const code = sourceText ?? await fs.readFile(absPath, 'utf8');
    const isEsm = /\.mjs$/i.test(absPath) || /^\s*(import|export)\b/m.test(code);
    if (!isEsm) {
        await checkJsSyntax(absPath, updated);
        return;
    }
    await new Promise((resolve, reject) => {
        const child = execFile(process.execPath, ['--check', '--input-type=module'], { timeout: 15000 }, (err, stdout, stderr) => {
            if (err) {
                err.stderr = stderr || err.message;
                reject(err);
            } else {
                resolve();
            }
        });
        child.stdin.end(code);
    });
}
function countOccurrences(haystack, needle) {
    if (!needle) return 0;
    let count = 0;
    let pos = 0;
    while ((pos = haystack.indexOf(needle, pos)) !== -1) {
        count++;
        pos += needle.length;
    }
    return count;
}

export async function stSafePatch(stRoot, { path: targetPath, edits = [], reason = '', verify_js = false } = {}) {
    if (!Array.isArray(edits) || !edits.length) throw new Error('请提供至少一条精确替换 edits（每项含 old_text 与 new_text）。');
    const { absPath, relPath } = await resolveSafePath(stRoot, targetPath);
    const original = await fs.readFile(absPath, 'utf8');
    let updated = original;

    for (let i = 0; i < edits.length; i++) {
        const edit = edits[i];
        const oldText = String(edit.old_text ?? '');
        const newText = String(edit.new_text ?? '');
        if (!oldText) throw new Error(`第 ${i + 1} 条 edit 缺少 old_text。`);
        const hits = countOccurrences(updated, oldText);
        if (hits === 0) throw new Error(`第 ${i + 1} 条 edit 未在 ${relPath} 中找到精确匹配的 old_text。`);
        if (hits > 1 && !edit.replace_all) {
            throw new Error(`第 ${i + 1} 条 edit 在 ${relPath} 中命中 ${hits} 处，请增加上下文使其唯一，或传 replace_all: true。`);
        }
        updated = edit.replace_all ? updated.split(oldText).join(newText) : updated.replace(oldText, newText);
    }

    const snapId = await createSnapshot(stRoot, [relPath], reason || `safe_patch:${relPath}`);
    await fs.writeFile(absPath, updated, 'utf8');

    let syntaxCheck = null;
    if (verify_js && /\.(m?js|cjs)$/i.test(absPath)) {
        try {
            await checkJsSyntax(absPath, updated);
            syntaxCheck = { ok: true };
        } catch (err) {
            await restoreSnapshot(stRoot, snapId);
            throw new Error(`JS 语法校验失败，已自动回滚快照 ${snapId}：\n${err.stderr || err.message}`);
        }
    }

    return {
        ok: true,
        path: relPath,
        edits_applied: edits.length,
        snapshot_id: snapId,
        bytes_before: Buffer.byteLength(original, 'utf8'),
        bytes_after: Buffer.byteLength(updated, 'utf8'),
        syntax_check: syntaxCheck,
    };
}

export async function stWriteFile(stRoot, { path: targetPath, content = '', overwrite = false, reason = '' } = {}) {
    const { absPath, relPath } = await resolveSafePath(stRoot, targetPath);
    let exists = false;
    try { await fs.access(absPath); exists = true; } catch { exists = false; }
    if (exists && !overwrite) {
        throw new Error(`文件已存在：${relPath}。如需覆盖请传 overwrite: true，或优先使用 st_safe_patch。`);
    }
    const snapId = await createSnapshot(stRoot, [relPath], reason || `write_file:${relPath}`);
    await fs.mkdir(path.dirname(absPath), { recursive: true });
    await fs.writeFile(absPath, String(content), 'utf8');
    return { ok: true, path: relPath, existed: exists, bytes: Buffer.byteLength(String(content), 'utf8'), snapshot_id: snapId };
}

export async function stRollbackLast(stRoot, { snapshot_id = '', list_only = false } = {}) {
    if (list_only) {
        return { snapshots: await listSnapshots(stRoot, 15) };
    }
    return restoreSnapshot(stRoot, snapshot_id);
}

export async function stGitDiff(stRoot, { subpath = '', paths = [], staged = false } = {}) {
    const { absPath } = await resolveSafePath(stRoot, subpath, { allowRoot: true });
    const args = ['diff'];
    if (staged) args.push('--staged');
    if (Array.isArray(paths) && paths.length) {
        args.push('--');
        for (const p of paths) {
            const safe = await resolveSafePath(stRoot, p);
            args.push(safe.absPath);
        }
    }
    try {
        const { stdout: statusOut } = await execFileAsync('git', ['status', '--short'], { cwd: absPath, timeout: 15000, maxBuffer: 512 * 1024 });
        const { stdout: diffOut } = await execFileAsync('git', args, { cwd: absPath, timeout: 15000, maxBuffer: 1024 * 1024 });
        return {
            status: statusOut.trim(),
            diff: diffOut.slice(0, 64 * 1024),
            truncated: diffOut.length > 64 * 1024,
        };
    } catch (err) {
        throw new Error(`git 执行失败（请确认该目录已初始化 git）：${err.stderr || err.message}`);
    }
}

export async function stScopedExec(stRoot, { preset, subpath = '', target_file = '' } = {}) {
    const { absPath } = await resolveSafePath(stRoot, subpath, { allowRoot: true });
    let cmd = '';
    let args = [];
    if (preset === 'node_check') {
        if (!target_file) throw new Error('preset="node_check" 需要提供 target_file。');
        const safe = await resolveSafePath(stRoot, target_file);
        cmd = process.execPath;
        args = ['--check', safe.absPath];
    } else if (preset === 'npm_build') {
        cmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
        args = ['run', 'build'];
    } else if (preset === 'npm_test') {
        cmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
        args = ['test'];
    } else if (preset === 'git_status') {
        cmd = 'git';
        args = ['status', '--short', '--branch'];
    } else if (preset === 'git_log') {
        cmd = 'git';
        args = ['log', '-n', '10', '--oneline'];
    } else {
        throw new Error(`不支持的白名单预设：${preset}（仅允许 node_check / npm_build / npm_test / git_status / git_log）`);
    }

    try {
        const { stdout, stderr } = await execFileAsync(cmd, args, { cwd: absPath, timeout: 60000, maxBuffer: 1024 * 1024 });
        return { ok: true, preset, cwd: subpath || '.', stdout: stdout.slice(0, 32 * 1024), stderr: stderr.slice(0, 16 * 1024) };
    } catch (err) {
        return {
            ok: false,
            preset,
            cwd: subpath || '.',
            exit_code: err.code ?? 1,
            stdout: String(err.stdout || '').slice(0, 32 * 1024),
            stderr: String(err.stderr || err.message || '').slice(0, 16 * 1024),
        };
    }
}

export async function stShellExec(stRoot, { command, subpath = '', timeout_ms = 30000 } = {}, { allowShell = false } = {}) {
    if (!allowShell) {
        throw new Error('st_shell_exec 当前未启用。请使用 --allow-shell 或 ECHO_ALLOW_SHELL=1 启动服务以开启高阶终端模式。');
    }
    if (!command || !String(command).trim()) throw new Error('请提供要执行的 command。');
    const { absPath } = await resolveSafePath(stRoot, subpath, { allowRoot: true });
    const boundedTimeout = Math.max(1000, Math.min(Number(timeout_ms) || 30000, 120000));
    try {
        const { stdout, stderr } = await execAsync(String(command), { cwd: absPath, timeout: boundedTimeout, maxBuffer: 1024 * 1024 });
        return { ok: true, cwd: subpath || '.', stdout: stdout.slice(0, 32 * 1024), stderr: stderr.slice(0, 16 * 1024) };
    } catch (err) {
        return {
            ok: false,
            cwd: subpath || '.',
            exit_code: err.code ?? 1,
            stdout: String(err.stdout || '').slice(0, 32 * 1024),
            stderr: String(err.stderr || err.message || '').slice(0, 16 * 1024),
        };
    }
}

export async function stGitCommitPush(stRoot, { subpath, message, files = [], push = false, remote = 'origin', branch = '' } = {}) {
    if (!subpath || !String(subpath).trim()) {
        throw new Error('请通过 subpath 指定要提交的第三方插件目录（如 public/scripts/extensions/third-party/my-plugin）。');
    }
    if (!message || !String(message).trim()) {
        throw new Error('请提供提交说明 message。');
    }
    const { absPath, relPath } = await resolveSafePath(stRoot, subpath);
    const normRel = relPath.replace(/\\/g, '/').replace(/\/+$/, '');
    if (!/^public\/scripts\/extensions\/third-party\/[^/]+(\/.*)?$/i.test(normRel)) {
        throw new Error(`安全护栏拦截：st_git_commit_push 仅允许在 public/scripts/extensions/third-party/<插件目录> 内执行（当前路径：${normRel}）。`);
    }
    const safeRemote = String(remote || 'origin').trim();
    if (!/^[a-zA-Z0-9._-]+$/.test(safeRemote)) throw new Error(`无效的 remote 名称：${safeRemote}`);
    const safeBranch = String(branch || '').trim();
    if (safeBranch && !/^[a-zA-Z0-9._/-]+$/.test(safeBranch)) throw new Error(`无效的分支名称：${safeBranch}`);

    // Stage files safely
    if (Array.isArray(files) && files.length) {
        const safeArgs = ['add', '--'];
        for (const f of files) {
            const target = await resolveSafePath(stRoot, path.posix.join(normRel, String(f).replace(/\\/g, '/')));
            safeArgs.push(path.relative(absPath, target.absPath));
        }
        await execFileAsync('git', safeArgs, { cwd: absPath, timeout: 15000 });
    } else {
        const { stdout: preStatus } = await execFileAsync('git', ['status', '--porcelain'], { cwd: absPath, timeout: 15000 });
        for (const line of preStatus.split(/\r?\n/)) {
            const filePart = line.slice(3).trim();
            if (filePart && isSensitivePath(filePart)) {
                throw new Error(`安全护栏拦截：检测到敏感文件 ${filePart}，已取消暂存与提交。`);
            }
        }
        await execFileAsync('git', ['add', '-A'], { cwd: absPath, timeout: 15000 });
    }

    let commitOut = '';
    try {
        const res = await execFileAsync('git', ['commit', '-m', String(message).trim()], { cwd: absPath, timeout: 20000 });
        commitOut = `${res.stdout || ''}${res.stderr || ''}`.trim();
    } catch (err) {
        throw new Error(`git commit 失败：${err.stderr || err.stdout || err.message}`);
    }

    let pushOut = null;
    if (push) {
        const pushArgs = safeBranch ? ['push', safeRemote, safeBranch] : ['push', safeRemote];
        try {
            const res = await execFileAsync('git', pushArgs, { cwd: absPath, timeout: 45000 });
            pushOut = `${res.stdout || ''}${res.stderr || ''}`.trim() || 'pushed';
        } catch (err) {
            throw new Error(`提交已成功，但 git push 失败（请确认本机已配置 Git 免密凭证）：${err.stderr || err.message}`);
        }
    }

    return { ok: true, subpath: normRel, committed: true, pushed: Boolean(push), commit_output: commitOut, push_output: pushOut };
}
