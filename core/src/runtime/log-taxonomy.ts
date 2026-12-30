export {};
// 日志分类单一真源（后端）：模块中文名、tag 归一化、事件英文别名、等级推导。
// 前端 web/src/constants/log-filters.ts 有对应的镜像常量，改这里的 EVENT_ALIASES 要同步那边。

export type LogLevel = 'error' | 'warn' | 'success' | 'info';

// 源码实际出现的 module 值 -> 中文名
const MODULE_LABELS: Record<string, string> = {
    farm: '农场',
    ranch: '牧场',
    restaurant: '餐厅',
    friend: '好友',
    warehouse: '仓库',
    task: '任务',
    system: '系统',
    activity: '活动',
    'close-friend': '密友',
    shop: '商店',
    mall: '商城',
    dog: '宠物',
    scheduler: '调度',
    admin: '管理',
    runtime: '运行时',
    qqbot: 'QQ机器人',
};

// 日志 tag（中文）-> module 值。补齐历史缺失的 活动/密友/商店 等。
const TAG_MODULE: Record<string, string> = {
    '农场': 'farm',
    '好友': 'friend',
    '仓库': 'warehouse',
    '商店': 'warehouse',
    '购买': 'warehouse',
    '牧场': 'ranch',
    '餐厅': 'restaurant',
    '任务': 'task',
    '活跃': 'task',
    '系统': 'system',
    '错误': 'system',
    '活动': 'activity',
    '密友': 'close-friend',
    'QQ机器人': 'qqbot',
    'WS': 'system',
    '心跳': 'system',
    '推送': 'system',
};

// 英文旧名 -> 源码实际发出的中文 event。
// 老面板下拉用的是这套英文命名，多数源码从不发出；归一化后旧筛选也能命中。
const EVENT_ALIASES: Record<string, string> = {
    farm_cycle: '农场循环',
    harvest_crop: '收获作物',
    remove_plant: '铲除植物',
    plant_seed: '种植种子',
    fertilize: '施肥',
    seed_pick: '选择种子',
    seed_buy: '购买种子',
    fertilizer_buy: '购买化肥',
    fertilizer_gift_open: '开启化肥礼包',
    task_scan: '扫描任务',
    task_claim: '领取任务',
    illustrated_rewards: '图鉴奖励',
    email_rewards: '领取活跃奖励',
    sell_success: '收获后出售',
    upgrade_land: '升级土地',
    unlock_land: '解锁土地',
    friend_cycle: '好友巡查循环',
    visit_friend: '进入农场',
};

function normalizeEventValue(value: unknown): string {
    const s = String(value || '').trim();
    return EVENT_ALIASES[s] || s;
}

// 日志条目等级：优先 meta.level（记录端统一写入），缺失时按老规则兼容推导。
const LEVEL_ERROR = new Set(['error', 'failed', 'confirm_error', 'bag_load_error', 'land_type_error', 'rpc_uncertain']);
const LEVEL_SUCCESS = new Set(['ok', 'success', 'done', 'resume', 'resumed']);
const LEVEL_WARN = new Set([
    'defer', 'skip', 'skipped', 'skip_no_layout', 'skip_unknown', 'none', 'stop', 'tolerated',
    'limit', 'stalled', 'degraded', 'ignored', 'locked', 'auto_blocked', 'auto_removed', 'empty',
    'insufficient_gold_or_limit', 'plan', 'bag_plant_uncertain', 'bag_seed_skip',
    'footprint_uncertain', 'land_type_empty', 'plant_uncertain', 'purchase_uncertain',
    'reserve_future_layout',
]);
function inferEntryLevel(entry: any): LogLevel {
    const meta = (entry && entry.meta) || {};
    const explicit = String(meta.level || '');
    if (explicit === 'error' || explicit === 'warn' || explicit === 'success' || explicit === 'info') return explicit;
    const tag = String((entry && entry.tag) || '');
    const result = String(meta.result || '').toLowerCase();
    if (tag === '错误' || LEVEL_ERROR.has(result)) return 'error';
    if ((entry && entry.isWarn) || tag === '警告') return 'warn';
    if (LEVEL_SUCCESS.has(result)) return 'success';
    if (LEVEL_WARN.has(result)) return 'warn';
    return 'info';
}

function getLogModule(entry: any): string {
    const fromMeta = String((entry?.meta || {}).module || '').trim();
    if (fromMeta) return fromMeta;
    return TAG_MODULE[String(entry?.tag || '').trim()] || '';
}

module.exports = {
    MODULE_LABELS,
    TAG_MODULE,
    EVENT_ALIASES,
    normalizeEventValue,
    inferEntryLevel,
    getLogModule,
};
