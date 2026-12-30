/**
 * 餐厅自动化的配置口径：巡查间隔随机区间 + 校验。
 *
 * 语义与牧场 `ranch_check_minutes` / `ranch_check_max_minutes` 一致：
 * 两个值都是 1–60 的整数分钟，每轮结束后在 [下限, 上限] 里随机取下一次间隔；
 * 上限缺省或小于下限时退化成固定间隔（等于下限）。
 */
export const RESTAURANT_CHECK_MINUTES_DEFAULT = 10;
export const RESTAURANT_CHECK_MAX_MINUTES_DEFAULT = 20;
export const RESTAURANT_CHECK_MINUTES_MIN = 1;
export const RESTAURANT_CHECK_MINUTES_MAX = 60;

export const RESTAURANT_CHECK_KEYS = ['restaurant_check_minutes', 'restaurant_check_max_minutes'] as const;

/**
 * 补货阈值百分比 `restaurant_restock_threshold_percent`（0-99）。
 *
 * 语义：0（默认）= 旧行为「槽位不满就补」，行为完全不变；
 * N（1-99）= 仅当某槽位 剩余/容量*100 <= N 时才补（补货量仍然补满到容量）。
 * 阈值只在「触发条件」上起作用，用户要的是别每轮巡查都补一次。
 */
export const RESTAURANT_RESTOCK_THRESHOLD_KEY = 'restaurant_restock_threshold_percent';
export const RESTAURANT_RESTOCK_THRESHOLD_DEFAULT = 0;
export const RESTAURANT_RESTOCK_THRESHOLD_MIN = 0;
export const RESTAURANT_RESTOCK_THRESHOLD_MAX = 99;

/**
 * 归一化补货阈值：缺省/非法值一律落回 0（不满就补），
 * 不能因为配置键缺失或写坏就变成「永远不补货」。
 */
export function restaurantRestockThresholdPercent(value: unknown): number {
    if (value === undefined || value === null || value === '' || typeof value === 'boolean') {
        return RESTAURANT_RESTOCK_THRESHOLD_DEFAULT;
    }
    const number = Math.round(Number(value));
    if (!Number.isFinite(number)) return RESTAURANT_RESTOCK_THRESHOLD_DEFAULT;
    return Math.min(RESTAURANT_RESTOCK_THRESHOLD_MAX, Math.max(RESTAURANT_RESTOCK_THRESHOLD_MIN, number));
}

/** 槽位库存百分比（整数 0-100）；容量缺失/为 0 时回 null，表示该槽位不参与补货判定。 */
export function dishSlotFillPercent(remaining: unknown, capacity: unknown): number | null {
    const cap = Number(capacity);
    if (!Number.isFinite(cap) || cap <= 0) return null;
    const rest = Math.max(0, Number(remaining) || 0);
    return Math.round(Math.min(rest, cap) / cap * 100);
}

/**
 * 该槽位这一轮要不要补：先要求已上架且有容量且未满，再按阈值过滤。
 * 阈值 0 = 旧行为「不满就补」（哪怕只少 1 份）；阈值 N = 库存百分比 <= N 才补。
 */
export function isRestockNeeded(remaining: unknown, capacity: unknown, thresholdPercent: unknown = 0): boolean {
    const percent = dishSlotFillPercent(remaining, capacity);
    if (percent === null) return false;
    const rest = Math.max(0, Number(remaining) || 0);
    const cap = Number(capacity);
    if (rest >= cap) return false;
    const limit = restaurantRestockThresholdPercent(thresholdPercent);
    if (limit <= 0) return true;
    return percent <= limit;
}

function clampMinutes(value: unknown, fallback: number): number {
    const number = Math.round(Number(value));
    if (!Number.isFinite(number) || number <= 0) return fallback;
    return Math.min(RESTAURANT_CHECK_MINUTES_MAX, Math.max(RESTAURANT_CHECK_MINUTES_MIN, number));
}

export function normalizeRestaurantSetting(key: string, value: unknown): boolean | number {
    if (key === 'restaurant_check_minutes' || key === 'restaurant_check_max_minutes') {
        // 布尔值不能被 Number() 悄悄转成 0/1，直接判非法。
        const number = typeof value === 'boolean' || value === null || value === '' ? Number.NaN : Number(value);
        if (!Number.isInteger(number) || number < RESTAURANT_CHECK_MINUTES_MIN || number > RESTAURANT_CHECK_MINUTES_MAX) {
            const message = key === 'restaurant_check_minutes'
                ? '餐厅巡查间隔必须是 1–60 的整数分钟'
                : '餐厅巡查间隔上限必须是 1–60 的整数分钟';
            throw Object.assign(new Error(message), { code: 'INVALID_CONFIG' });
        }
        // 允许上限先小于下限：运行时按下限处理（等于固定间隔）。
        return number;
    }
    if (key === RESTAURANT_RESTOCK_THRESHOLD_KEY) {
        // 同样是数值档位：不能被布尔兜底写成 true。
        const number = typeof value === 'boolean' || value === null || value === '' ? Number.NaN : Number(value);
        if (!Number.isInteger(number) || number < RESTAURANT_RESTOCK_THRESHOLD_MIN || number > RESTAURANT_RESTOCK_THRESHOLD_MAX) {
            throw Object.assign(new Error('餐厅补货阈值必须是 0–99 的整数百分比'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    return !!value;
}

/**
 * 本轮巡查间隔（分钟）：在 [restaurant_check_minutes, restaurant_check_max_minutes] 内每次随机取整数。
 * random 参数供测试注入。
 */
export function restaurantCheckIntervalMinutes(
    automation: Partial<Record<string, any>> = {},
    random: () => number = Math.random,
): number {
    const min = clampMinutes(automation.restaurant_check_minutes, RESTAURANT_CHECK_MINUTES_DEFAULT);
    const rawMax = Number(automation.restaurant_check_max_minutes);
    const maxCandidate = Number.isFinite(rawMax) && rawMax > 0
        ? Math.round(rawMax)
        : RESTAURANT_CHECK_MAX_MINUTES_DEFAULT;
    const max = Math.min(RESTAURANT_CHECK_MINUTES_MAX, Math.max(min, maxCandidate));
    if (max <= min) return min;
    return Math.min(max, min + Math.floor(Math.max(0, random()) * (max - min + 1)));
}

export function restaurantCheckIntervalMs(
    automation: Partial<Record<string, any>> = {},
    random?: () => number,
): number {
    return restaurantCheckIntervalMinutes(automation, random) * 60_000;
}
