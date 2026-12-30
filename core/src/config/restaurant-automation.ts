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
