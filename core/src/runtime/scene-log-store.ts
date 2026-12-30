export {};
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ensureDataDir } = require('../config/runtime-paths');

/**
 * 低频场景（餐厅、牧场）的运行日志单独留存（F-42，依据上游 21ab0907）。
 *
 * 为什么需要：共用的 `globalLogs` 只有 1000 条，而且被密集的农场日志主导；
 * 餐厅巡检半小时一次、牧场一轮也稀疏，面板打开之前产生的场景日志早被挤出去了。
 * `globalLogs` 也不落盘，重启即丢。所以这里给「每账号 × 每场景」单独留一份，
 * 追加写 jsonl，行数到 2N 再整体压回 N 行。
 *
 * 只搬存储：上游同一提交里那套「共享侧栏布局」是本仓既定不跟的东西
 * （见 docs/dev-board/upstream-gap.md 第四节），这里不涉及任何 web 侧改动。
 */

/** 归档的场景；新增场景只改这里，日志识别与清理都跟着走。 */
const SCENE_LOG_MODULES = ['restaurant', 'ranch'] as const;

/** 每账号每场景保留条数；按当前巡检频率足够覆盖数天，文件只有几十 KB。 */
const SCENE_LOG_LIMIT = 200;

/**
 * 页面每次读取餐厅都会记一条成功计时（`restaurant_read` + success），
 * 留着只会把自动化记录挤掉；失败/超时仍算场景日志。
 */
function isSceneNoise(entry: any): boolean {
    const meta = entry?.meta || {};
    return meta.event === 'restaurant_read' && meta.result === 'success';
}

/** worker 日志的 module/event 落在 meta 上；手工动作有时只写 event 前缀。 */
function sceneOfLog(entry: any): string {
    const meta = (entry && typeof entry.meta === 'object' && entry.meta) || {};
    const moduleName = String(meta.module || entry?.module || '');
    const event = String(meta.event || entry?.event || '');
    if (isSceneNoise(entry)) return '';
    for (const scene of SCENE_LOG_MODULES) {
        if (moduleName === scene || event.startsWith(`${scene}_`)) return scene;
    }
    return '';
}

function isSceneLogModule(value: any): boolean {
    return (SCENE_LOG_MODULES as readonly string[]).includes(String(value || ''));
}

/**
 * 账号 ID 来自配置，直接拼文件名会带 `../` 之类的路径穿越风险。
 * 本仓没有上游 `ledger-store.accountKey`（那张账本表还没搬），所以就地做一份：
 * 非 `[A-Za-z0-9_-]` 一律换成 `_`，被替换过的再补 8 位哈希，避免 `a/b` 与 `a_b` 撞名。
 */
function safeAccountKey(accountId: string): string {
    const raw = String(accountId || '');
    const cleaned = raw.replace(/[^\w-]/g, '_');
    if (cleaned === raw) return cleaned;
    return `${cleaned}-${crypto.createHash('sha1').update(raw).digest('hex').slice(0, 8)}`;
}

/** 与 worker-manager 的检索文本同一公式；仅用于从磁盘读回、尚未带该字段的条目。 */
function withSearchText(entry: any): any {
    if (typeof entry?._searchText === 'string') return entry;
    return { ...entry, _searchText: `${entry?.msg || ''} ${entry?.tag || ''} ${JSON.stringify(entry?.meta || {})}`.toLowerCase() };
}

/** 落盘时去掉派生字段，读回时再算。 */
function persistable(entry: any): any {
    const { _searchText, ...rest } = entry || {};
    return rest;
}

interface SceneLogStoreOptions {
    /** 默认是数据目录下的 scene-logs/；测试传临时目录。 */
    dir?: string;
    limit?: number;
}

function createSceneLogStore(options: SceneLogStoreOptions = {}) {
    const limit = Math.max(1, Number(options.limit) || SCENE_LOG_LIMIT);
    // 文件只追加，行数超过 2N 时整体重写为最近 N 条；lines 记的是文件当前行数。
    const buffers = new Map<string, { list: any[], lines: number }>();
    let dir = options.dir || '';
    let dirReady = false;

    function resolveDir(): string {
        if (!dir) dir = path.join(ensureDataDir(), 'scene-logs');
        if (!dirReady) {
            fs.mkdirSync(dir, { recursive: true });
            dirReady = true;
        }
        return dir;
    }

    function keyOf(accountId: string, scene: string): string {
        return `${accountId}:${scene}`;
    }

    function fileOf(accountId: string, scene: string): string {
        return path.join(resolveDir(), `${safeAccountKey(accountId)}-${scene}.jsonl`);
    }

    function load(accountId: string, scene: string): { list: any[], lines: number } {
        const key = keyOf(accountId, scene);
        const cached = buffers.get(key);
        if (cached) return cached;
        const list: any[] = [];
        let lines = 0;
        try {
            const file = fileOf(accountId, scene);
            if (fs.existsSync(file)) {
                const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
                lines = rows.length;
                // 从末尾倒着解析，凑够 limit 条即停；文件最多 2N 行，前半段大多用不上。
                for (let i = rows.length - 1; i >= 0 && list.length < limit; i--) {
                    try {
                        const entry = JSON.parse(rows[i]!);
                        // 旧版本落盘的成功读取计时在加载时剔除，不占留存名额。
                        if (!isSceneNoise(entry)) list.push(withSearchText(entry));
                    } catch {
                        // 进程被杀时可能留下半行，跳过即可。
                    }
                }
            }
        } catch {
            list.length = 0;
        }
        const buffer = { list: list.reverse(), lines };
        buffers.set(key, buffer);
        return buffer;
    }

    function add(entry: any): void {
        const accountId = String(entry?.accountId || '');
        const scene = sceneOfLog(entry);
        if (!accountId || !scene) return;
        const buffer = load(accountId, scene);
        buffer.list.push(withSearchText(entry));
        if (buffer.list.length > limit) buffer.list.splice(0, buffer.list.length - limit);
        // 写盘失败只影响重启后的历史，不能打断日志主流程。
        try {
            const file = fileOf(accountId, scene);
            if (buffer.lines + 1 > limit * 2) {
                const body = buffer.list.map((item: any) => JSON.stringify(persistable(item))).join('\n');
                fs.writeFileSync(file, `${body}\n`);
                buffer.lines = buffer.list.length;
            } else {
                fs.appendFileSync(file, `${JSON.stringify(persistable(entry))}\n`);
                buffer.lines += 1;
            }
        } catch {
            // ignore persistence failures
        }
    }

    function list(accountId: string, scene: string): any[] {
        if (!accountId || !isSceneLogModule(scene)) return [];
        return load(String(accountId), scene).list;
    }

    function clear(accountId = ''): void {
        const target = String(accountId || '');
        for (const key of [...buffers.keys()]) {
            // 按 `id:` 前缀匹配，账号 1 不会误删账号 10 的缓冲。
            if (!target || key.startsWith(`${target}:`)) buffers.delete(key);
        }
        let files: string[] = [];
        try {
            files = target
                ? SCENE_LOG_MODULES.map((scene: string) => fileOf(target, scene))
                : fs.readdirSync(resolveDir())
                    .filter((name: string) => SCENE_LOG_MODULES.some((scene: string) => name.endsWith(`-${scene}.jsonl`)))
                    .map((name: string) => path.join(resolveDir(), name));
        } catch {
            return;
        }
        for (const file of files) {
            try {
                fs.rmSync(file, { force: true });
            } catch {
                // ignore
            }
        }
    }

    return { add, list, clear };
}

module.exports = {
    SCENE_LOG_MODULES,
    SCENE_LOG_LIMIT,
    safeAccountKey,
    sceneOfLog,
    createSceneLogStore,
};
