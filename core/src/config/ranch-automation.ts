import { animalMap, cubMap } from './ranch-animals';

// 主口径是 stage_within：距「下一次生产 / 下一次收获」还剩 N 分钟以内才喂。
// 罐头的实质是扣掉当前阶段的剩余时间，所以快到点时才喂最省——正好跨过阶段线。
// stage_after（进入阶段之后才喂）保留给「刚进阶段就整段加速」的老用法。
const RANCH_FEED_STAGES = ['any', 'longest', 'to_production', 'near_harvest', 'stage_within', 'stage_after'] as const;
export type RanchFeedStage = typeof RANCH_FEED_STAGES[number];
export const RANCH_NEAR_HARVEST_MS = 10 * 60_000;

/** 固定分钟窗口的上限。牧场单阶段最长 12 小时（生产期/成熟期），留一倍余量。 */
export const RANCH_FEED_WINDOW_MAX_MINUTES = 1440;

/** 罐头「距目标阶段 N 分钟内」模式可选的目标阶段；阶段编号与协议 stage 一致。 */
export const RANCH_FEED_GOAL_STAGES = [
    { value: 2, label: '下一次成长' },
    { value: 3, label: '下一次生产' },
    { value: 4, label: '成熟期开始' },
    { value: 5, label: '下一次收获' },
] as const;
const RANCH_FEED_GOAL_LABELS: Record<number, string> = Object.fromEntries(RANCH_FEED_GOAL_STAGES.map(row => [row.value, row.label]));
/** stage_after 用阶段名（不带「进入」），例如「生产期」。 */
const RANCH_FEED_STAGE_NAMES: Record<number, string> = { 2: '成长期', 3: '生产期', 4: '成熟期', 5: '可收获期' };

/** 窗口口径：固定分钟，或按「当前阶段实际时长」的百分比（100% = 整个阶段）。 */
export const RANCH_FEED_WINDOW_MODES = ['minutes', 'stage_ratio'] as const;
export type RanchFeedWindowMode = typeof RANCH_FEED_WINDOW_MODES[number];

export interface RanchFeedRule {
    stage: RanchFeedStage;
    /** stage_within 模式下要跨入的目标阶段：2 成长期 / 3 生产期 / 4 成熟期 / 5 可收获。 */
    goalStage: number;
    /** stage_within 模式下的时间窗口（毫秒）：距目标阶段进入时点 ≤ 窗口才喂养。 */
    windowMs: number;
    /** stage_within 模式下的窗口口径；stage_ratio 时 windowMs 被忽略。 */
    windowMode: RanchFeedWindowMode;
    /** 阶段占比（0–1），1 = 整个阶段。仅 windowMode=stage_ratio 时生效。 */
    windowRatio: number;
}

/** 动物进入目标阶段的时刻（毫秒）；与协议里 stage 的推进口径一致：第 n 阶段在 deadlines[n-1] 结束。 */
export function ranchStageEnterAtMs(animal: any, goalStage: number): number {
    const at = [0, animal.infant_ready_at_ms, animal.grow_ready_at_ms, animal.produce_ready_at_ms, animal.mature_ready_at_ms][goalStage - 1];
    return Number(at) || 0;
}

/**
 * 目标阶段前一个阶段的「实际全长」（毫秒），用于按占比算窗口。
 * 优先用协议下发的绝对时间戳差（含加速后的真实时长），算不出时退回配置表的名义时长。
 */
export function ranchStageLengthMs(animal: any, goalStage: number): number {
    const end = ranchStageEnterAtMs(animal, goalStage);
    const prev = goalStage >= 3 ? ranchStageEnterAtMs(animal, goalStage - 1) : 0;
    if (end > 0 && prev > 0 && end > prev) return end - prev;
    const config = animalMap.get(Number(animal.animal_id));
    const nominal = config ? ranchFeedDurations(config)[goalStage - 1] : 0;
    return nominal > 0 ? nominal * 1000 : 0;
}

/**
 * 目标阶段本体的「实际全长」（毫秒）：stage_after 的窗口从进入该阶段开始算。
 * 优先用协议下发的绝对时间戳差（含加速后的真实时长），算不出时退回配置表的名义时长。
 */
export function ranchStageSpanMs(animal: any, stage: number): number {
    const start = ranchStageEnterAtMs(animal, stage);
    const end = ranchStageEnterAtMs(animal, stage + 1);
    if (end > 0 && start > 0 && end > start) return end - start;
    const config = animalMap.get(Number(animal.animal_id));
    const nominal = config ? ranchFeedDurations(config)[stage] : 0;
    return nominal > 0 ? nominal * 1000 : 0;
}

/** 解析某只动物实际生效的窗口毫秒数（占比模式下按该动物阶段全长折算）。 */
export function ranchFeedWindowMs(animal: any, rule: RanchFeedRule): number {
    if (rule.windowMode !== 'stage_ratio' || rule.windowRatio <= 0) return rule.windowMs;
    // stage_within 的窗口落在目标阶段之前，取前一阶段全长；stage_after 落在目标阶段本体上。
    const total = rule.stage === 'stage_after' ? ranchStageSpanMs(animal, rule.goalStage)
        : rule.stage === 'stage_within' ? ranchStageLengthMs(animal, rule.goalStage) : 0;
    return total > 0 ? Math.round(total * rule.windowRatio) : rule.windowMs;
}

/** 按账号配置解析某一类罐头的喂养规则；旧值（any/longest/to_production/near_harvest）语义保持不变。 */
export function ranchFeedRule(automation: Partial<Record<string, any>>, kind: 'normal' | 'organic'): RanchFeedRule {
    const prefix = `ranch_feed_${kind}`;
    const stage = (automation[`${prefix}_stage`] as RanchFeedStage) || 'any';
    const goalStage = Number(automation[`${prefix}_goal_stage`]) || 0;
    const windowMinutes = Number(automation[`${prefix}_window_minutes`]) || 0;
    const windowMode = (automation[`${prefix}_window_mode`] as RanchFeedWindowMode) || 'minutes';
    const windowPercent = Number(automation[`${prefix}_window_percent`]) || 0;
    return {
        stage,
        goalStage,
        windowMs: stage === 'near_harvest' ? RANCH_NEAR_HARVEST_MS : windowMinutes * 60_000,
        windowMode,
        windowRatio: windowMode === 'stage_ratio' ? Math.min(1, Math.max(0, windowPercent / 100)) : 0,
    };
}

/** 规则指纹：用于判断运行中被改过设置，避免半途沿用旧规则。 */
export function ranchFeedRuleKey(rule: RanchFeedRule): string {
    return `${rule.stage}:${rule.goalStage}:${rule.windowMs}:${rule.windowMode}:${rule.windowRatio}`;
}

/** 占比转成文案用的百分比：最多保留两位小数，去掉无意义的 0。 */
function ranchRatioText(ratio: number): string {
    const percent = Math.round(ratio * 10000) / 100;
    return String(percent);
}

/** 时长文案：整小时用「N 小时」，其余用「N 分钟」。日志与面板共用。 */
export function ranchDurationText(ms: number): string {
    const minutes = Math.max(1, Math.round(ms / 60_000));
    if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60} 小时`;
    return `${minutes} 分钟`;
}

/** 规则的中文说明，日志与前端提示共用一套口径。 */
export function ranchFeedRuleText(rule: RanchFeedRule): string {
    if (rule.stage === 'longest') return '仅最长阶段';
    if (rule.stage === 'to_production') return '成长期加速到生产期';
    if (rule.stage === 'near_harvest') return '距收获 10 分钟内';
    // 距「下一次生产 / 下一次收获」还剩 N 分钟以内：到点前喂，罐头直接把人推过阶段线。
    if (rule.stage === 'stage_within') {
        const goal = RANCH_FEED_GOAL_LABELS[rule.goalStage] || '目标阶段';
        if (rule.windowMode === 'stage_ratio') {
            if (rule.windowRatio >= 1) return `${goal}前的整个阶段`;
            return `${goal}前 ${ranchRatioText(rule.windowRatio)}% 阶段内`;
        }
        return `距${goal} ${ranchDurationText(rule.windowMs)}内`;
    }
    // 已进入目标阶段后的一段窗口内喂，直到能生产 / 能收获为止。
    if (rule.stage === 'stage_after') {
        const name = RANCH_FEED_STAGE_NAMES[rule.goalStage] || '目标阶段';
        if (rule.windowMode === 'stage_ratio') {
            if (rule.windowRatio >= 1) return `${name}整段加速`;
            return `进入${name}后前 ${ranchRatioText(rule.windowRatio)}% 阶段内`;
        }
        return `进入${name}后 ${ranchDurationText(rule.windowMs)}内`;
    }
    return '任意阶段';
}

/** 四个成长阶段的时长（秒），下标与协议 stage 对齐。 */
function ranchFeedDurations(config: any): number[] {
    return [0, config.infant_sec, config.grow_sec, config.product_round_sec, config.mature_sec];
}

/** 判断一只动物在给定时刻是否命中罐头喂养规则。 */
export function ranchMatchesFeedStage(animal: any, rule: RanchFeedRule, nowMs: number): boolean {
    const stage = rule.stage;
    if (stage === 'to_production') return animal.stage === 2;
    if (stage === 'near_harvest') {
        const remaining = Number(animal.mature_ready_at_ms) - nowMs;
        return animal.stage === 4 && remaining > 0 && remaining <= RANCH_NEAR_HARVEST_MS;
    }
    // 距目标阶段 N 分钟内：只喂「当前阶段正好是目标阶段前一个」且距离进入目标阶段 ≤ 窗口的动物。
    if (stage === 'stage_within') {
        if (animal.stage !== rule.goalStage - 1) return false;
        // 已经能产 / 能收的先让生产、收获动作处理掉，别把罐头烧在马上就能白拿的时刻。
        if (animal.can_deliver || animal.can_harvest) return false;
        const remaining = ranchStageEnterAtMs(animal, rule.goalStage) - nowMs;
        return remaining > 0 && remaining <= ranchFeedWindowMs(animal, rule);
    }
    // 已进入目标阶段：窗口从「进入目标阶段的时刻」往后再算 N（支持固定分钟或阶段占比）。
    // 窗口内只喂还在等产出的个体；可生产 / 可收获的不喂，避免白烧时长。
    if (stage === 'stage_after') {
        if (animal.stage !== rule.goalStage) return false;
        if (animal.can_deliver || animal.can_harvest) return false;
        const windowMs = ranchFeedWindowMs(animal, rule);
        if (windowMs <= 0) return true;
        const sinceEnter = nowMs - ranchStageEnterAtMs(animal, rule.goalStage);
        return sinceEnter >= 0 && sinceEnter < windowMs;
    }
    if (stage === 'longest') {
        const config = animalMap.get(Number(animal.animal_id));
        if (!config) return false;
        const durations = ranchFeedDurations(config);
        const current = durations[animal.stage];
        return current > 0 && current === Math.max(...durations);
    }
    return true;
}

export const RANCH_AUTOMATION_DEFAULTS = {
    ranch_harvest: true,
    ranch_produce: true,
    ranch_buy: true,
    ranch_activate_shed: true,
    ranch_upgrade: true,
    ranch_sell: true,
    // 旧总开关仅用于兼容旧配置；运行时分别检查两种货币开关。
    ranch_market_organic: true,
    ranch_market_organic_poop: true,
    ranch_market_organic_pinecone: true,
    // 松果换金券（牧场好物货架）会烧掉高级货币，和培育所一样默认关闭，由用户主动开。
    ranch_market_pinecone_gold: false,
    ranch_grass: true,
    ranch_grass_buy: true,
    ranch_grass_threshold_percent: 20,
    ranch_fill_cans: true,
    ranch_feed_normal: true,
    // 普通罐头默认催收获：动物在成熟期、离能收走还剩 60 分钟内就喂，直接变成可收获。
    ranch_feed_normal_stage: 'stage_within' as RanchFeedStage,
    ranch_feed_normal_goal_stage: 5,
    ranch_feed_normal_window_mode: 'minutes' as RanchFeedWindowMode,
    ranch_feed_normal_window_minutes: 60,
    ranch_feed_normal_window_percent: 100,
    ranch_feed_organic: true,
    // 有机罐头默认催生产：动物在成长期、离能产蛋/产奶还剩 60 分钟内就喂，直接跨进生产期。
    ranch_feed_organic_stage: 'stage_within' as RanchFeedStage,
    ranch_feed_organic_goal_stage: 3,
    ranch_feed_organic_window_mode: 'minutes' as RanchFeedWindowMode,
    ranch_feed_organic_window_minutes: 60,
    ranch_feed_organic_window_percent: 100,
    ranch_clean: true,
    // 培育会消耗松果/点券，自动放置会调整闪耀动物装扮位，均改动账号状态，保守默认关闭。
    ranch_lab_auto: false,
    ranch_decor_place: false,
    // 领取闪耀动物掉落礼包只收下已掉落的奖励，默认开启。
    ranch_decor_gift: true,
    ranch_stroke: true,
    ranch_friend_steal: true,
    ranch_friend_produce: false,
    ranch_friend_clean: true,
    ranch_friend_mosquito: true,
    ranch_task: true,
    ranch_illustrated: true,
    ranch_share: true,
    ranch_daily_benefit: true,
    // 巡查间隔：ranch_check_minutes = 下限，ranch_check_max_minutes = 上限；
    // 每轮结束在区间内随机取整数分钟。上限等于下限就是固定间隔（旧行为）。
    ranch_check_minutes: 5,
    ranch_check_max_minutes: 10,
    ranch_strategy: 'level' as 'level' | 'preferred' | 'bag_priority',
    ranch_bag_fallback: 'level' as 'level' | 'preferred',
    ranch_coop_animal: 0,
    ranch_shed_animal: 0,
    ranch_coop_cub_priority: [] as number[],
    ranch_shed_cub_priority: [] as number[],
};

export type RanchAutomationConfig = typeof RANCH_AUTOMATION_DEFAULTS;
export const RANCH_SWITCH_KEYS = Object.keys(RANCH_AUTOMATION_DEFAULTS).filter(key => typeof RANCH_AUTOMATION_DEFAULTS[key as keyof RanchAutomationConfig] === 'boolean');
export const RANCH_ANIMAL_OPTIONS = [...animalMap.values()].filter(animal => animal.enable_flag).map(animal => ({ value: animal.id, label: animal.name, kind: animal.husbandry_type }));

export function normalizeRanchSetting(key: string, value: unknown): boolean | number | string | number[] {
    if (key === 'ranch_feed_normal_stage' || key === 'ranch_feed_organic_stage') {
        if (typeof value !== 'string' || !RANCH_FEED_STAGES.includes(value as RanchFeedStage)) {
            throw Object.assign(new Error('请选择有效的罐头使用时机'), { code: 'INVALID_CONFIG' });
        }
        return value;
    }
    if (key === 'ranch_feed_normal_goal_stage' || key === 'ranch_feed_organic_goal_stage') {
        const stage = Number(value);
        if (!RANCH_FEED_GOAL_STAGES.some(row => row.value === stage)) {
            throw Object.assign(new Error('请选择有效的罐头目标阶段'), { code: 'INVALID_CONFIG' });
        }
        return stage;
    }
    if (key === 'ranch_feed_normal_window_minutes' || key === 'ranch_feed_organic_window_minutes') {
        const minutes = Number(value);
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > RANCH_FEED_WINDOW_MAX_MINUTES) {
            throw Object.assign(new Error(`罐头距离窗口必须是 1–${RANCH_FEED_WINDOW_MAX_MINUTES} 的整数分钟`), { code: 'INVALID_CONFIG' });
        }
        return minutes;
    }
    if (key === 'ranch_feed_normal_window_mode' || key === 'ranch_feed_organic_window_mode') {
        if (typeof value !== 'string' || !RANCH_FEED_WINDOW_MODES.includes(value as RanchFeedWindowMode)) {
            throw Object.assign(new Error('请选择有效的罐头窗口口径'), { code: 'INVALID_CONFIG' });
        }
        return value;
    }
    if (key === 'ranch_feed_normal_window_percent' || key === 'ranch_feed_organic_window_percent') {
        const percent = Number(value);
        if (!Number.isFinite(percent) || percent <= 0 || percent > 100) {
            throw Object.assign(new Error('罐头阶段占比必须大于 0 且不超过 100，可带两位小数（如 37.5）'), { code: 'INVALID_CONFIG' });
        }
        return Math.round(percent * 100) / 100;
    }
    if (key === 'ranch_strategy' || key === 'ranch_bag_fallback') {
        const allowed = key === 'ranch_strategy' ? ['level', 'preferred', 'bag_priority'] : ['level', 'preferred'];
        if (!allowed.includes(String(value))) throw Object.assign(new Error('请选择有效的养殖策略'), { code: 'INVALID_CONFIG' });
        return String(value);
    }
    if (key === 'ranch_coop_animal' || key === 'ranch_shed_animal') {
        const id = Number(value);
        if (id !== 0 && !RANCH_ANIMAL_OPTIONS.some(animal => animal.value === id && animal.kind === (key === 'ranch_coop_animal' ? '窝' : '棚'))) {
            throw Object.assign(new Error('所选动物不适用于当前窝或棚'), { code: 'INVALID_CONFIG' });
        }
        return id;
    }
    if (key === 'ranch_coop_cub_priority' || key === 'ranch_shed_cub_priority') {
        const housing = key === 'ranch_coop_cub_priority' ? '窝' : '棚';
        if (!Array.isArray(value) || value.some(id => cubMap.get(id)?.husbandry_type !== housing)) {
            throw Object.assign(new Error(`${housing}的背包顺序只能包含适用于${housing}的幼崽`), { code: 'INVALID_CONFIG' });
        }
        return [...new Set<number>(value)];
    }
    if (key === 'ranch_check_minutes') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 60) {
            throw Object.assign(new Error('牧场巡查间隔必须是 1–60 的整数分钟'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'ranch_check_max_minutes') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 60) {
            throw Object.assign(new Error('牧场巡查间隔上限必须是 1–60 的整数分钟'), { code: 'INVALID_CONFIG' });
        }
        // 允许先单独保存：上限小于下限时运行时按下限处理（等于固定间隔）。
        return number;
    }
    if (key === 'ranch_grass_threshold_percent') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 100) {
            throw Object.assign(new Error('牧草补充阈值必须是 1–100 的整数百分比'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (typeof value !== 'boolean') throw Object.assign(new Error('牧场开关必须为布尔值'), { code: 'INVALID_CONFIG' });
    return value;
}

/**
 * 集市兑换开关：同一种货币可能对应多个货架（松果既换有机化肥，也按「牧场好物」换金券），
 * 所以按「货币 + 奖励」拆成独立开关，互不牵连。
 */
export const RANCH_MARKET_SWITCH_BY_CURRENCY = {
    7002: ['ranch_market_organic_poop'],
    1008: ['ranch_market_organic_pinecone', 'ranch_market_pinecone_gold'],
} as const;
export const RANCH_MARKET_SWITCH_KEYS = Object.values(RANCH_MARKET_SWITCH_BY_CURRENCY).flat();
/** 旧总开关只迁移这两个化肥开关；松果换金券是新增的消耗型兑换，必须由用户显式开启。 */
const LEGACY_MARKET_SWITCH_KEYS = ['ranch_market_organic_poop', 'ranch_market_organic_pinecone'];

/** 旧配置的总开关只填充缺失的新字段，已明确设置的独立开关优先。 */
export function migrateRanchMarketAutomation(input: Record<string, any>): Record<string, any> {
    const result = { ...input };
    if (typeof result.ranch_market_organic === 'boolean') {
        for (const key of LEGACY_MARKET_SWITCH_KEYS) {
            if (result[key] === undefined) result[key] = result.ranch_market_organic;
        }
    }
    return result;
}

/**
 * 罐头时机口径的历史清理：只收拾两个更老的固定时机（面板下拉里已不再出现）。
 *
 * 注意：这里**不改写 window_mode**。曾经 stage_within / stage_after + stage_ratio 会被
 * 无条件迁回 minutes，于是面板选「按阶段时长占比」保存后，读配置时又被改回去（并发落盘），
 * 界面永远显示「固定分钟数」。运行时代码 ranchFeedWindowMs 已同时支持两种口径，
 * 占比 100% 与旧口径等价，保留用户选择即可。
 */
export function migrateLegacyFeedStage(automation: Record<string, any>): Record<string, any> {
    const patch: Record<string, any> = {};
    for (const kind of ['normal', 'organic']) {
        const prefix = `ranch_feed_${kind}`;
        const stage = automation[`${prefix}_stage`];
        if (stage === 'to_production') {
            Object.assign(patch, {
                [`${prefix}_stage`]: 'stage_within', [`${prefix}_goal_stage`]: 3,
                [`${prefix}_window_mode`]: 'minutes', [`${prefix}_window_minutes`]: 1440,
            });
        } else if (stage === 'near_harvest') {
            Object.assign(patch, {
                [`${prefix}_stage`]: 'stage_within', [`${prefix}_goal_stage`]: 5,
                [`${prefix}_window_mode`]: 'minutes', [`${prefix}_window_minutes`]: 10,
            });
        }
    }
    return patch;
}

export function isRanchMarketEnabled(input: Partial<RanchAutomationConfig>): boolean {
    return RANCH_MARKET_SWITCH_KEYS.some(key => (input[key] ?? input.ranch_market_organic) === true);
}

/**
 * 本轮巡查间隔（分钟）：在 [ranch_check_minutes, ranch_check_max_minutes] 内每次随机取整数。
 * 上限缺省或小于下限时按固定间隔（旧行为）。random 参数供测试注入。
 */
export function ranchCheckIntervalMinutes(automation: Partial<Record<string, any>>, random: () => number = Math.random): number {
    const min = Math.min(60, Math.max(1, Math.round(Number(automation.ranch_check_minutes) || 5)));
    const rawMax = Number(automation.ranch_check_max_minutes);
    const max = Number.isFinite(rawMax) && rawMax > 0 ? Math.min(60, Math.max(min, Math.round(rawMax))) : min;
    if (max <= min) return min;
    return Math.min(max, min + Math.floor(Math.max(0, random()) * (max - min + 1)));
}

export function ranchCheckIntervalMs(automation: Partial<Record<string, any>>, random?: () => number): number {
    return ranchCheckIntervalMinutes(automation, random) * 60_000;
}
