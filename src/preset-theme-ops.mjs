import fs from 'node:fs/promises';
import path from 'node:path';
import { createSnapshot } from './security.mjs';

export function resolveStUserDirs(stRoot, userHandle = 'default-user', overrides = {}) {
    const rootAbs = path.resolve(stRoot);
    const userDir = path.join(rootAbs, 'data', userHandle || 'default-user');
    return {
        stRoot: rootAbs,
        userDir,
        worldsDir: overrides.worldsDir ? path.resolve(overrides.worldsDir) : path.join(userDir, 'worlds'),
        charactersDir: overrides.charactersDir ? path.resolve(overrides.charactersDir) : path.join(userDir, 'characters'),
        presetsDir: path.join(userDir, 'OpenAI Settings'),
        themesDir: path.join(userDir, 'themes'),
        extensionsDir: path.join(rootAbs, 'public', 'scripts', 'extensions', 'third-party'),
    };
}

function safeName(name, label = '文件名') {
    const clean = String(name || '').trim().replace(/\.json$/i, '');
    if (!clean || /[\\/:*?"<>|]/.test(clean) || clean.includes('..')) {
        throw new Error(`无效的${label}：${name}`);
    }
    return clean;
}

export async function listPresets(presetsDir) {
    let files = [];
    try { files = (await fs.readdir(presetsDir)).filter(f => f.endsWith('.json')).sort(); } catch { return { presets: [] }; }
    const presets = [];
    for (const file of files) {
        try {
            const raw = JSON.parse(await fs.readFile(path.join(presetsDir, file), 'utf8'));
            presets.push({
                name: file.replace(/\.json$/i, ''),
                prompt_count: Array.isArray(raw.prompts) ? raw.prompts.length : 0,
                temperature: raw.temperature ?? null,
                openai_max_tokens: raw.openai_max_tokens ?? null,
                openai_max_context: raw.openai_max_context ?? null,
            });
        } catch {
            presets.push({ name: file.replace(/\.json$/i, ''), error: 'JSON 解析失败' });
        }
    }
    return { presets_dir: presetsDir, count: presets.length, presets };
}

export async function readPreset(presetsDir, { name, identifier = '' } = {}) {
    const clean = safeName(name, '预设名');
    const filePath = path.join(presetsDir, `${clean}.json`);
    const data = JSON.parse(await fs.readFile(filePath, 'utf8'));
    const prompts = Array.isArray(data.prompts) ? data.prompts : [];
    const orderEntry = Array.isArray(data.prompt_order)
        ? (data.prompt_order.find(x => x.character_id === 100001) || data.prompt_order[0])
        : null;
    const enabledMap = new Map((orderEntry?.order || []).map((o, idx) => [o.identifier, { enabled: o.enabled !== false, order_index: idx }]));

    if (identifier) {
        const found = prompts.find(p => p.identifier === identifier || p.name === identifier);
        if (!found) throw new Error(`未找到提示词条目：${identifier}`);
        const state = enabledMap.get(found.identifier) || {};
        return { name: clean, prompt: { ...found, ...state } };
    }

    return {
        name: clean,
        params: {
            temperature: data.temperature,
            top_p: data.top_p,
            frequency_penalty: data.frequency_penalty,
            presence_penalty: data.presence_penalty,
            openai_max_tokens: data.openai_max_tokens,
            openai_max_context: data.openai_max_context,
        },
        prompts: prompts.map(p => ({
            identifier: p.identifier,
            name: p.name || '',
            role: p.role || 'system',
            enabled: enabledMap.has(p.identifier) ? enabledMap.get(p.identifier).enabled : p.enabled !== false,
            order_index: enabledMap.has(p.identifier) ? enabledMap.get(p.identifier).order_index : 999,
            length: String(p.content || '').length,
        })).sort((a, b) => a.order_index - b.order_index),
    };
}

export async function updatePresetPrompt(stRoot, presetsDir, { name, identifier, prompt_name, role, content, enabled, create_if_missing = false } = {}) {
    const clean = safeName(name, '预设名');
    const filePath = path.join(presetsDir, `${clean}.json`);
    const relPath = path.relative(path.resolve(stRoot), filePath).replace(/\\/g, '/');
    const data = JSON.parse(await fs.readFile(filePath, 'utf8'));
    if (!Array.isArray(data.prompts)) data.prompts = [];

    const snapId = await createSnapshot(stRoot, [relPath], `update_preset_prompt:${clean}/${identifier}`);
    let target = data.prompts.find(p => p.identifier === identifier);
    if (!target) {
        if (!create_if_missing) throw new Error(`预设 ${clean} 中未找到条目 ${identifier}（如需新建请设 create_if_missing: true）`);
        target = {
            identifier,
            name: prompt_name || identifier,
            system_prompt: false,
            enabled: enabled !== false,
            marker: false,
            role: role || 'system',
            content: content || '',
            injection_position: 0,
            injection_depth: 4,
            forbid_overrides: false,
        };
        data.prompts.push(target);
    } else {
        if (prompt_name !== undefined) target.name = prompt_name;
        if (role !== undefined) target.role = role;
        if (content !== undefined) target.content = content;
        if (enabled !== undefined) target.enabled = Boolean(enabled);
    }

    if (enabled !== undefined && Array.isArray(data.prompt_order)) {
        for (const group of data.prompt_order) {
            if (!Array.isArray(group.order)) continue;
            const item = group.order.find(o => o.identifier === identifier);
            if (item) item.enabled = Boolean(enabled);
            else if (create_if_missing) group.order.push({ identifier, enabled: Boolean(enabled) });
        }
    }

    await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
    return { ok: true, preset: clean, identifier, snapshot_id: snapId };
}

export async function listThemes(themesDir) {
    let files = [];
    try { files = (await fs.readdir(themesDir)).filter(f => f.endsWith('.json')).sort(); } catch { return { themes: [] }; }
    const themes = [];
    for (const file of files) {
        try {
            const raw = JSON.parse(await fs.readFile(path.join(themesDir, file), 'utf8'));
            themes.push({
                name: raw.name || file.replace(/\.json$/i, ''),
                file: file.replace(/\.json$/i, ''),
                css_length: String(raw.custom_css || '').length,
                blur_strength: raw.blur_strength ?? null,
            });
        } catch {
            themes.push({ file: file.replace(/\.json$/i, ''), error: 'JSON 解析失败' });
        }
    }
    return { themes_dir: themesDir, count: themes.length, themes };
}

export async function readThemeCss(themesDir, { name } = {}) {
    const clean = safeName(name, '主题名');
    const filePath = path.join(themesDir, `${clean}.json`);
    const data = JSON.parse(await fs.readFile(filePath, 'utf8'));
    const colors = {};
    for (const [k, v] of Object.entries(data)) {
        if (k.endsWith('_color') || k === 'blur_strength' || k === 'font_scale' || k === 'chat_width') {
            colors[k] = v;
        }
    }
    return {
        name: data.name || clean,
        file: clean,
        colors,
        custom_css: String(data.custom_css || ''),
    };
}

export async function updateThemeCss(stRoot, themesDir, { name, custom_css, colors = null, create_if_missing = false } = {}) {
    const clean = safeName(name, '主题名');
    const filePath = path.join(themesDir, `${clean}.json`);
    const relPath = path.relative(path.resolve(stRoot), filePath).replace(/\\/g, '/');
    let data;
    try {
        data = JSON.parse(await fs.readFile(filePath, 'utf8'));
    } catch (err) {
        if (err?.code === 'ENOENT' && create_if_missing) {
            data = { name: clean, custom_css: '' };
        } else {
            throw err;
        }
    }
    const snapId = await createSnapshot(stRoot, [relPath], `update_theme_css:${clean}`);
    if (custom_css !== undefined) data.custom_css = String(custom_css);
    if (colors && typeof colors === 'object') {
        for (const [k, v] of Object.entries(colors)) data[k] = v;
    }
    await fs.mkdir(themesDir, { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
    return { ok: true, theme: clean, css_length: String(data.custom_css || '').length, snapshot_id: snapId };
}
