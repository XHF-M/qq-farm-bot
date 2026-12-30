export {};
const { EventEmitter } = require('node:events');
const { getRuntimeConfig } = require('../config/config');
const { createModuleLogger } = require('../services/logger');
const { getTodayKey, loadPersistedStats } = require('../services/stats');
const { formatSystemDateTime24, inferLogLevel } = require('../utils/utils');
const { MODULE_LABELS, normalizeEventValue, inferEntryLevel, getLogModule } = require('./log-taxonomy');

interface RuntimeStateOptions {
    store: any;
    operationKeys?: string[];
}

interface LogEntry {
    time: string;
    tag: string;
    msg: string;
    meta: Record<string, any>;
    ts: number;
    _searchText?: string;
    [key: string]: any;
}

interface AccountLogEntry {
    time: string;
    action: string;
    msg: string;
    accountId: string;
    accountName: string;
    [key: string]: any;
}

interface LogFilters {
    keyword?: string;
    tag?: string;
    module?: string;
    event?: string;
    level?: string;
    isWarn?: boolean | string;
    timeFrom?: string;
    timeTo?: string;
}

// 内存日志缓冲上限。逐块务农日志密集，1000 条历史很快滚出，提到 5000 条。
const LOG_BUFFER_LIMIT = 5000;

function createRuntimeState(options: RuntimeStateOptions) {
    const {
        store,
        operationKeys = [],
    } = options;

    const workers: Record<string, any> = {};
    const globalLogs: LogEntry[] = [];
    const accountLogs: AccountLogEntry[] = [];
    const runtimeEvents = new EventEmitter();
    let configRevision = Date.now();
    const runtimeLogger = createModuleLogger('runtime');

    function nextConfigRevision(): number {
        configRevision += 1;
        return configRevision;
    }

    function buildConfigSnapshotForAccount(accountId: string): any {
        const { ui: _ui, ...accountConfig } = store.getConfigSnapshot(accountId);
        return {
            ...accountConfig,
            systemTimeZone: getRuntimeConfig().timeZone,
            systemServerUrl: getRuntimeConfig().serverUrl,
            systemClientVersion: getRuntimeConfig().clientVersion,
            systemWxClientVersion: getRuntimeConfig().wxClientVersion,
            systemDeviceInfo: getRuntimeConfig().deviceInfo,
            __revision: configRevision,
        };
    }

    function log(tag: string, msg: string, extra: Record<string, any> = {}): void {
        const time = formatSystemDateTime24();
        const level = tag === '错误' ? 'error' : 'info';
        runtimeLogger[level](msg, { tag, ...extra });
        const moduleName = (tag === '系统' || tag === '错误') ? 'system' : '';
        // meta.level 与 worker 日志统一：前端筛选和后端 filterLogs 都读它
        const meta: Record<string, any> = {
            ...(moduleName ? { module: moduleName } : {}),
            level: inferLogLevel(extra, false, tag),
        };
        const entry: LogEntry = {
            time,
            tag,
            msg,
            meta,
            ts: Date.now(),
            ...extra,
        };
        entry._searchText = `${entry.msg || ''} ${entry.tag || ''} ${JSON.stringify(entry.meta || {})}`.toLowerCase();
        globalLogs.push(entry);
        if (globalLogs.length > LOG_BUFFER_LIMIT) globalLogs.shift();
        runtimeEvents.emit('log', entry);
    }

    function addAccountLog(action: string, msg: string, accountId = '', accountName = '', extra: Record<string, any> = {}): void {
        const entry: AccountLogEntry = {
            time: formatSystemDateTime24(),
            action,
            msg,
            accountId: accountId ? String(accountId) : '',
            accountName: accountName || '',
            ...extra,
        };
        accountLogs.push(entry);
        if (accountLogs.length > 300) accountLogs.shift();
        runtimeEvents.emit('account_log', entry);
    }

    function normalizeStatusForPanel(data: any, accountId: string, accountName: string): any {
        const src = (data && typeof data === 'object') ? data : {};
        const ops = (src.operations && typeof src.operations === 'object') ? { ...src.operations } : {};
        for (const k of operationKeys) {
            if (ops[k] === undefined || ops[k] === null || Number.isNaN(Number(ops[k]))) {
                ops[k] = 0;
            } else {
                ops[k] = Number(ops[k]);
            }
        }
        return {
            ...src,
            accountId,
            accountName,
            operations: ops,
        };
    }

    function buildDefaultOperations(): Record<string, number> {
        const ops: Record<string, number> = {};
        for (const k of operationKeys) ops[k] = 0;
        return ops;
    }

    function buildDefaultStatus(accountId: string): any {
        const id = String(accountId || '');
        const operations = buildDefaultOperations();
        let totalSteal = 0;

        if (id) {
            const saved = loadPersistedStats(id);
            const todayKey = getTodayKey();
            if (saved) {
                if (saved.date === todayKey && saved.operations) {
                    for (const k of operationKeys) {
                        if (saved.operations[k] !== undefined) {
                            operations[k] = Number(saved.operations[k]) || 0;
                        }
                    }
                }
                if (typeof saved.totalSteal === 'number') {
                    totalSteal = saved.totalSteal;
                }
            }
        }

        return {
            connection: { connected: false },
            status: { name: '', level: 0, gold: 0, exp: 0, platform: 'qq' },
            uptime: 0,
            operations,
            totalSteal,
            sessionExpGained: 0,
            sessionGoldGained: 0,
            sessionCouponGained: 0,
            lastExpGain: 0,
            lastGoldGain: 0,
            limits: {},
            wsError: null,
            automation: store.getAutomation(accountId),
            preferredSeed: store.getPreferredSeed(accountId),
            expProgress: { current: 0, needed: 0, level: 0 },
            configRevision,
            accountId: id,
        };
    }

    function filterLogs(list: LogEntry[], filters: LogFilters = {}): LogEntry[] {
        const f = filters || {};
        const keyword = String(f.keyword || '').trim().toLowerCase();
        const keywordTerms = keyword ? keyword.split(/\s+/).filter(Boolean) : [];
        const tag = String(f.tag || '').trim();
        // module/event/level 都支持逗号分隔多选；event 先做英文别名归一化
        const modules = String(f.module || '').split(',').map(s => s.trim()).filter(Boolean);
        const events = String(f.event || '').split(',').map(s => normalizeEventValue(s)).filter(Boolean);
        const levels = String(f.level || '').split(',').map(s => s.trim()).filter(Boolean);
        const isWarn = f.isWarn;
        const timeFromMs = f.timeFrom ? Date.parse(String(f.timeFrom)) : Number.NaN;
        const timeToMs = f.timeTo ? Date.parse(String(f.timeTo)) : Number.NaN;
        return (list || []).filter((l) => {
            const logMs = Number(l && l.ts) || Date.parse(String((l && l.time) || ''));
            if (Number.isFinite(timeFromMs) && Number.isFinite(logMs) && logMs < timeFromMs) return false;
            if (Number.isFinite(timeToMs) && Number.isFinite(logMs) && logMs > timeToMs) return false;
            if (tag && String(l.tag || '') !== tag) return false;
            if (modules.length) {
                // getLogModule: meta.module 优先，tag 映射兜底（覆盖 meta.module 为空的主进程日志）
                const logModule = getLogModule(l);
                if (!modules.includes(logModule)) return false;
            }
            if (events.length) {
                const logEvent = normalizeEventValue((l.meta || {}).event);
                if (!events.includes(logEvent)) return false;
            }
            // 等级统一读 meta.level（inferEntryLevel 兼容缺失该字段的旧日志）
            if (levels.length && !levels.includes(inferEntryLevel(l))) return false;
            // 兼容旧 isWarn 布尔参数（前端已改用 level）
            if (isWarn !== undefined && isWarn !== null && String(isWarn) !== '') {
                const expected = String(isWarn) === '1' || String(isWarn).toLowerCase() === 'true';
                if (!!l.isWarn !== expected) return false;
            }
            if (keywordTerms.length > 0) {
                const text = String(l._searchText || `${l.msg || ''} ${l.tag || ''}`).toLowerCase();
                for (const term of keywordTerms) {
                    if (!text.includes(term)) return false;
                }
            }
            return true;
        });
    }

    // 从当前内存日志聚合真实筛选选项，供前端下拉动态补齐（静态表覆盖不到时兜底）
    function getLogFilterFacets(): { modules: any[], events: any[], levels: any[] } {
        const modCount = new Map<string, number>();
        const evtCount = new Map<string, number>();
        const lvlCount = new Map<string, number>();
        for (const l of globalLogs) {
            const m = getLogModule(l);
            if (m) modCount.set(m, (modCount.get(m) || 0) + 1);
            const e = String((l.meta || {}).event || '').trim();
            if (e) evtCount.set(e, (evtCount.get(e) || 0) + 1);
            const lv = inferEntryLevel(l);
            lvlCount.set(lv, (lvlCount.get(lv) || 0) + 1);
        }
        const toOptions = (counts: Map<string, number>, labels?: Record<string, string>) =>
            [...counts.entries()]
                .map(([value, count]) => ({ value, label: (labels && labels[value]) || value, count }))
                .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
        return {
            modules: toOptions(modCount, MODULE_LABELS),
            events: toOptions(evtCount),
            levels: toOptions(lvlCount, { error: '错误', warn: '警告', success: '成功', info: '普通' }),
        };
    }

    return {
        workers,
        globalLogs,
        accountLogs,
        runtimeEvents,
        nextConfigRevision,
        buildConfigSnapshotForAccount,
        log,
        addAccountLog,
        normalizeStatusForPanel,
        buildDefaultStatus,
        filterLogs,
        getLogFilterFacets,
    };
}

/**
 * 按当前服务器时刻刷新缓存状态里的下次检查剩余时间。
 * worker 每 3 秒同步一次快照，期间前端重新订阅或轮询 /api/status 时若直接返回旧 remainSec，
 * 会出现 1~3 秒的倒计时回跳；利用同机下发的 nextRunAt 实时重算可消除陈旧偏移。
 */
function refreshStatusNextChecks(status: any, nowMs: number = Date.now()): any {
    if (!status || typeof status !== 'object') return status;
    if (!status.connection?.connected) return status;
    const raw = status.nextChecks;
    if (!raw || typeof raw !== 'object') return status;

    const farmNextRunAt = Number(raw.farmNextRunAt || 0);
    const friendNextRunAt = Number(raw.friendNextRunAt || 0);
    if (!(farmNextRunAt > 0) && !(friendNextRunAt > 0)) return status;

    const nextChecks: Record<string, any> = { ...raw };
    if (farmNextRunAt > 0) {
        const farmRemainMs = Math.max(0, farmNextRunAt - nowMs);
        nextChecks.farmRemainMs = farmRemainMs;
        nextChecks.farmRemainSec = Math.max(0, Math.ceil(farmRemainMs / 1000));
    }
    if (friendNextRunAt > 0) {
        const friendRemainMs = Math.max(0, friendNextRunAt - nowMs);
        const friendRemainSec = Math.max(0, Math.ceil(friendRemainMs / 1000));
        const helpOff = raw.helpDisabled === true || Number(raw.helpRemainSec) < 0;
        const stealOff = raw.stealDisabled === true || Number(raw.stealRemainSec) < 0;
        nextChecks.friendRemainMs = friendRemainMs;
        nextChecks.friendRemainSec = friendRemainSec;
        nextChecks.helpRemainMs = helpOff ? -1 : friendRemainMs;
        nextChecks.helpRemainSec = helpOff ? -1 : friendRemainSec;
        nextChecks.stealRemainMs = stealOff ? -1 : friendRemainMs;
        nextChecks.stealRemainSec = stealOff ? -1 : friendRemainSec;
    }

    return {
        ...status,
        nextChecks,
    };
}

module.exports = {
    createRuntimeState,
    refreshStatusNextChecks,
};
