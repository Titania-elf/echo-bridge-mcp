import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const CANVAS_TOOLS = [
    {
        name: 'canvas_list_ocs',
        description: '读取用户从「回声绘境」App 同步过来的 OC 角色设定列表（包含角色名、简介、核心提示词与全部服装提示词），方便在写生图提示词时直接引用，无需用户复制粘贴。',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: '可选：按角色名或关键词筛选' },
            },
        },
    },
    {
        name: 'canvas_list_skills',
        description: '读取用户从「回声绘境」App 同步过来的提示词技能库（如反推技能、生图写词模板等），直接按技能规则生成提示词。',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: '可选：按技能名称或关键词筛选' },
            },
        },
    },
    {
        name: 'canvas_send_prompt',
        description: '将最终整理好的生图提示词直接推送到用户的「回声绘境」App。App 收到后会自动填入提示词（并可按指定切换 OC、服装与画幅）且可直接开始生图。',
        inputSchema: {
            type: 'object',
            properties: {
                positive_prompt: { type: 'string', description: '必填：要发送给绘境的正向画面/场景提示词' },
                negative_prompt: { type: 'string', description: '可选：反向提示词（留空则沿用绘境默认设置）' },
                oc_name: { type: 'string', description: '可选：要在绘境里自动选中的 OC 名称（留空则保持当前选中，填 "无" 或 "自由创作" 可取消选中）' },
                outfit_name: { type: 'string', description: '可选：该 OC 的服装名称' },
                ratio: { type: 'string', description: '可选：画幅比例，如 portrait（竖图）、landscape（横图）、square（方图）或具体尺寸如 832x1216' },
                auto_generate: { type: 'boolean', description: '可选：是否让绘境收到后直接开始生图，默认 true' },
                note: { type: 'string', description: '可选：给用户的简短中文说明（如画面要点）' },
            },
            required: ['positive_prompt'],
        },
    },
    {
        name: 'canvas_get_status',
        description: '查看「回声绘境」App 与回声之桥的同步状态、已同步的 OC 与技能数量、待接收提示词队列以及最近一次下发结果。',
        inputSchema: {
            type: 'object',
            properties: {},
        },
    },
];

export const CANVAS_TOOL_NAMES = new Set(CANVAS_TOOLS.map((t) => t.name));

function createEmptyState() {
    return {
        updatedAt: 0,
        lastAppPingAt: 0,
        ocs: [],
        skills: [],
        queue: [],
        lastAck: null,
    };
}

export class CanvasBridgeStore {
    constructor(stateFilePath) {
        this.stateFilePath = stateFilePath || '';
        this.state = createEmptyState();
        this.loaded = false;
    }

    async ensureLoaded() {
        if (this.loaded) return;
        this.loaded = true;
        if (!this.stateFilePath) return;
        try {
            const raw = await fs.readFile(this.stateFilePath, 'utf8');
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                this.state = {
                    ...createEmptyState(),
                    ...parsed,
                    ocs: Array.isArray(parsed.ocs) ? parsed.ocs : [],
                    skills: Array.isArray(parsed.skills) ? parsed.skills : [],
                    queue: Array.isArray(parsed.queue) ? parsed.queue : [],
                };
            }
        } catch {
            // start with fresh state
        }
    }

    async save() {
        if (!this.stateFilePath) return;
        try {
            await fs.mkdir(path.dirname(this.stateFilePath), { recursive: true });
            await fs.writeFile(this.stateFilePath, JSON.stringify(this.state, null, 2), 'utf8');
        } catch {
            // ignore disk error
        }
    }

    async syncFromApp({ ocs = [], skills = [] } = {}) {
        await this.ensureLoaded();
        const now = Date.now();
        this.state.ocs = (Array.isArray(ocs) ? ocs : []).slice(0, 200).map((o) => ({
            id: String(o?.id || ''),
            name: String(o?.name || '未命名 OC'),
            subtitle: String(o?.subtitle || ''),
            corePrompt: String(o?.corePrompt || ''),
            outfits: (Array.isArray(o?.outfits) ? o.outfits : []).slice(0, 50).map((f) => ({
                id: String(f?.id || ''),
                name: String(f?.name || '服装'),
                prompt: String(f?.prompt || ''),
            })),
        }));
        this.state.skills = (Array.isArray(skills) ? skills : []).slice(0, 200).map((s) => ({
            id: String(s?.id || ''),
            name: String(s?.name || '未命名技能'),
            content: String(s?.content || ''),
            isDefaultVision: Boolean(s?.isDefaultVision),
        }));
        this.state.updatedAt = now;
        this.state.lastAppPingAt = now;
        await this.save();
        return {
            ok: true,
            ocsCount: this.state.ocs.length,
            skillsCount: this.state.skills.length,
            pendingCount: this.state.queue.length,
        };
    }

    async pollFromApp() {
        await this.ensureLoaded();
        this.state.lastAppPingAt = Date.now();
        return {
            ok: true,
            jobs: this.state.queue,
            ocsCount: this.state.ocs.length,
            skillsCount: this.state.skills.length,
        };
    }

    async ackFromApp({ ids = [], status = 'received', detail = '' } = {}) {
        await this.ensureLoaded();
        const idSet = new Set((Array.isArray(ids) ? ids : []).map(String));
        const before = this.state.queue.length;
        this.state.queue = this.state.queue.filter((j) => !idSet.has(String(j.id)));
        this.state.lastAppPingAt = Date.now();
        this.state.lastAck = {
            at: Date.now(),
            ids: Array.from(idSet),
            status: String(status || 'received'),
            detail: String(detail || ''),
        };
        await this.save();
        return { ok: true, removed: before - this.state.queue.length, remaining: this.state.queue.length };
    }

    async listOcs(query = '') {
        await this.ensureLoaded();
        const q = String(query || '').trim().toLowerCase();
        const list = q
            ? this.state.ocs.filter((o) =>
                `${o.name} ${o.subtitle} ${o.corePrompt} ${(o.outfits || []).map((f) => f.name).join(' ')}`.toLowerCase().includes(q)
            )
            : this.state.ocs;
        return {
            synced: this.state.updatedAt > 0,
            updatedAt: this.state.updatedAt ? new Date(this.state.updatedAt).toISOString() : null,
            total: list.length,
            ocs: list,
        };
    }

    async listSkills(query = '') {
        await this.ensureLoaded();
        const q = String(query || '').trim().toLowerCase();
        const list = q
            ? this.state.skills.filter((s) => `${s.name} ${s.content}`.toLowerCase().includes(q))
            : this.state.skills;
        return {
            synced: this.state.updatedAt > 0,
            updatedAt: this.state.updatedAt ? new Date(this.state.updatedAt).toISOString() : null,
            total: list.length,
            skills: list,
        };
    }

    async enqueuePrompt(args = {}) {
        await this.ensureLoaded();
        const positive = String(args.positive_prompt || '').trim();
        if (!positive) throw new Error('positive_prompt 不能为空');

        const job = {
            id: `job_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            createdAt: Date.now(),
            positivePrompt: positive,
            negativePrompt: String(args.negative_prompt || '').trim(),
            ocName: String(args.oc_name || '').trim(),
            outfitName: String(args.outfit_name || '').trim(),
            ratio: String(args.ratio || '').trim(),
            autoGenerate: args.auto_generate !== false,
            note: String(args.note || '').trim(),
        };
        this.state.queue.push(job);
        if (this.state.queue.length > 20) {
            this.state.queue = this.state.queue.slice(-20);
        }
        await this.save();

        const appRecentlyOnline = this.state.lastAppPingAt > 0 && (Date.now() - this.state.lastAppPingAt) < 120000;
        return {
            queued: true,
            jobId: job.id,
            pendingCount: this.state.queue.length,
            appRecentlyOnline,
            message: appRecentlyOnline
                ? '已推送到「回声绘境」，App 在线，几秒内会自动接收处理。'
                : '已放入「回声绘境」待收队列，打开或切回「回声绘境」App 后会自动接收。',
        };
    }

    async getStatus() {
        await this.ensureLoaded();
        const now = Date.now();
        return {
            synced: this.state.updatedAt > 0,
            updatedAt: this.state.updatedAt ? new Date(this.state.updatedAt).toISOString() : null,
            lastAppPingAt: this.state.lastAppPingAt ? new Date(this.state.lastAppPingAt).toISOString() : null,
            appRecentlyOnline: this.state.lastAppPingAt > 0 && (now - this.state.lastAppPingAt) < 120000,
            ocsCount: this.state.ocs.length,
            skillsCount: this.state.skills.length,
            pendingCount: this.state.queue.length,
            lastAck: this.state.lastAck,
        };
    }
}
