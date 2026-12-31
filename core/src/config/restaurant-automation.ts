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

/**
 * 偷学派学（F-22）：普通模式单轮最多试几个好友；极速模式跨好友择优时的扫描上限。
 * 普通模式遇到第一位有可学菜的好友就派；极速模式要扫满上限、比出「等级最高」的再派，
 * 所以上限给到 8。两者都是本仓库节流，不是服务端限制。
 */
export const STUDY_SCAN_LIMIT = 4;
export const STUDY_FAST_SCAN_LIMIT = 8;
/** 扫描多好友比等级时，至少为最终派遣保留的剩余单轮时长（毫秒）；不够就提前落袋。 */
export const STUDY_DISPATCH_RESERVE_MS = 4500;
/** 偷师状态仍是 1（进行中）但计划学时已过：服务端还没翻态，等这么久再重试（毫秒）。 */
export const STUDY_PENDING_FLIP_RETRY_MS = 10_000;
/** 极速偷师：学完准点唤醒的缓冲（毫秒），在预计结束时间之后再加一点，避免抢在服务端翻态前。 */
export const STUDY_WAKE_BUFFER_MS = 5000;
/** 极速偷师：两次准点唤醒之间的防抖（毫秒），避免服务端时间漂移导致连续空跑。 */
export const STUDY_FAST_COOLDOWN_MS = 5 * 60 * 1000;
/** 极速偷师单轮跨好友扫描的时间预算（毫秒）：用完了就落袋已比出的最优候选，别把派遣挤没。 */
export const STUDY_FAST_SCAN_BUDGET_MS = 60 * 1000;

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
 * 策略换菜（二期，2026-12-31，参考上游 muyuewang auto-dishes.ts 口径）。
 *
 * `restaurant_auto_select_dish` 开关默认关；策略键默认 level（与上游默认一致）：
 *   - restaurant_dish_strategy：level / exp / profit / preferred
 *   - restaurant_fallback_strategy：指定菜不可用时 level / exp / profit / none（默认 none=保留当前槽位）
 *   - restaurant_main_dish / restaurant_side_dish：指定菜品 dishId，0 = 该类不调整
 */
export const RESTAURANT_AUTO_SELECT_DISH_KEY = 'restaurant_auto_select_dish';
export const RESTAURANT_DISH_STRATEGY_KEY = 'restaurant_dish_strategy';
export const RESTAURANT_FALLBACK_STRATEGY_KEY = 'restaurant_fallback_strategy';
export const RESTAURANT_MAIN_DISH_KEY = 'restaurant_main_dish';
export const RESTAURANT_SIDE_DISH_KEY = 'restaurant_side_dish';
export const RESTAURANT_DISH_STRATEGIES = ['level', 'exp', 'profit', 'preferred'];
export const RESTAURANT_DISH_FALLBACK_STRATEGIES = ['level', 'exp', 'profit', 'none'];

/**
 * 指定好友送花（F-24）的配置口径。
 *
 * `restaurant_decor_gift_gids` 只认显式配置的好友 gid（最多 100 个），
 * 空数组 = 一个人都不送，绝不退化成“送给全部好友”。
 * 三个道具是餐厅装饰花：6021 大麦 / 6022 满堂红 / 6023 彩蝶迎宾，
 * 作用在好友餐厅场景时必须带各自的 use_config_id（602106 / 602206 / 602306）。
 */
export const RESTAURANT_DECOR_GIFT_GIDS_KEY = 'restaurant_decor_gift_gids';
export const MAX_DECOR_GIFT_GIDS = 100;
export const MAX_DECOR_GIFTS_PER_ROUND = 3;

export interface RestaurantDecorGiftItem {
    name: string;
    useConfigId: number;
}

export const RESTAURANT_DECOR_GIFT_ITEMS: Record<number, RestaurantDecorGiftItem> = {
    6021: { name: '大麦', useConfigId: 602106 },
    6022: { name: '满堂红', useConfigId: 602206 },
    6023: { name: '彩蝶迎宾', useConfigId: 602306 },
};

export const RESTAURANT_DECOR_GIFT_ITEM_NAMES = Object.keys(RESTAURANT_DECOR_GIFT_ITEMS)
    .map((id) => Number(id))
    .sort((a, b) => a - b)
    .map((id) => RESTAURANT_DECOR_GIFT_ITEMS[id].name);

const GIFT_GID_PATTERN = /^[1-9]\d{0,18}$/;

/**
 * 归一化送花好友列表：接受数组或逗号/空白分隔的字符串，
 * 丢掉非法 gid（非数字、0、超过 19 位）与重复项，最多保留 MAX_DECOR_GIFT_GIDS 个。
 * 归一化只做“能送谁”的筛选，不关心这些人是否真是好友——那是调用方的事。
 */
export function restaurantDecorGiftGids(value: unknown): string[] {
    const raw: unknown[] = Array.isArray(value)
        ? value
        : typeof value === 'string'
            ? value.split(/[\s,，;；]+/)
            : [];
    const gids: string[] = [];
    for (const item of raw) {
        if (gids.length >= MAX_DECOR_GIFT_GIDS) break;
        const gid = String(item === undefined || item === null ? '' : item).trim();
        if (!GIFT_GID_PATTERN.test(gid)) continue;
        if (gids.includes(gid)) continue;
        gids.push(gid);
    }
    return gids;
}

/** 该道具是不是送花用的三个餐厅装饰之一。 */
export function isRestaurantDecorGiftItem(itemId: unknown): boolean {
    return Object.prototype.hasOwnProperty.call(RESTAURANT_DECOR_GIFT_ITEMS, Number(itemId));
}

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

/**
 * 自动雇佣（F-23）的配置口径。
 *
 * `restaurant_hire_roles`：要招的岗位，1=厨师 2=服务员 3=保安，默认三个都招；
 * `restaurant_hire_hours`：雇佣时长档，服务端只认 6/12/24 小时（对应 `hire_sec`）；
 * `restaurant_hire_limit`：**单次工资上限**（美食金币），0 = 不限，超过上限的候选人跳过；
 * `restaurant_hire_friend`：是否允许雇好友（source=2）。默认关——雇好友要花自己的工资
 *   给好友发钱，属于社交动作，和雇系统 NPC 不是一回事，让用户显式开。
 */
export const RESTAURANT_HIRE_ROLES_KEY = 'restaurant_hire_roles';
export const RESTAURANT_HIRE_ROLES_DEFAULT = [1, 2, 3];
export const RESTAURANT_HIRE_HOURS_KEY = 'restaurant_hire_hours';
export const RESTAURANT_HIRE_HOURS_DEFAULT = 6;
export const RESTAURANT_HIRE_LIMIT_KEY = 'restaurant_hire_limit';
export const RESTAURANT_HIRE_LIMIT_DEFAULT = 0;
export const RESTAURANT_HIRE_LIMIT_MAX = 10_000_000;
export const RESTAURANT_HIRE_FRIEND_KEY = 'restaurant_hire_friend';
export const RESTAURANT_HIRE_HOURS_OPTIONS = [6, 12, 24];

/** 归一化岗位列表：只留 1/2/3、去重、升序；非法或空回落到默认三岗。 */
export function restaurantHireRoles(value: unknown): number[] {
    const rows = Array.isArray(value)
        ? value
        : (typeof value === 'string' ? value.split(/[,\s]+/) : []);
    const roles = [...new Set(rows
        .map((row: any) => Number(row))
        .filter((role: number) => [1, 2, 3].includes(role)))]
        .sort((a, b) => a - b);
    return roles.length ? roles : [...RESTAURANT_HIRE_ROLES_DEFAULT];
}

/** 归一化雇佣时长：只认 6/12/24，其他一律回落到默认 6 小时。 */
export function restaurantHireHours(value: unknown): number {
    const hours = Number(value);
    return RESTAURANT_HIRE_HOURS_OPTIONS.includes(hours) ? hours : RESTAURANT_HIRE_HOURS_DEFAULT;
}

/** 归一化单次工资上限：非负整数，0 = 不限；非法回落默认 0。 */
export function restaurantHireLimit(value: unknown): number {
    const limit = Number(value);
    if (!Number.isFinite(limit) || limit <= 0) return RESTAURANT_HIRE_LIMIT_DEFAULT;
    return Math.min(RESTAURANT_HIRE_LIMIT_MAX, Math.floor(limit));
}

export function normalizeRestaurantSetting(key: string, value: unknown): boolean | number | string | string[] | number[] {
    if (key === 'restaurant_dish_strategy') {
        if (!RESTAURANT_DISH_STRATEGIES.includes(String(value))) {
            throw Object.assign(new Error('餐厅选菜策略只能是 level / exp / profit / preferred'), { code: 'INVALID_CONFIG' });
        }
        return String(value);
    }
    if (key === 'restaurant_fallback_strategy') {
        if (!RESTAURANT_DISH_FALLBACK_STRATEGIES.includes(String(value))) {
            throw Object.assign(new Error('餐厅指定菜备选策略只能是 level / exp / profit / none'), { code: 'INVALID_CONFIG' });
        }
        return String(value);
    }
    if (key === 'restaurant_main_dish' || key === 'restaurant_side_dish') {
        // 指定菜 dishId：0 = 不调整；非法值（布尔/小数/负数）直接判非法，不走布尔兜底。
        const number = typeof value === 'boolean' || value === null || value === '' ? Number.NaN : Number(value);
        if (!Number.isInteger(number) || number < 0) {
            throw Object.assign(new Error('餐厅指定菜品必须是 0（不调整）或菜品的数字 ID'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === RESTAURANT_DECOR_GIFT_GIDS_KEY) {
        // 好友列表：只保留合法 gid，非法项静默丢弃（保存面板表单时不该因为一个错 gid 整单失败）。
        return restaurantDecorGiftGids(value);
    }
    if (key === RESTAURANT_HIRE_ROLES_KEY) {
        // 岗位列表：静默过滤非法项；全非法时回落到默认三岗，别把「一个都没选」存成空数组。
        return restaurantHireRoles(value);
    }
    if (key === RESTAURANT_HIRE_HOURS_KEY) {
        const hours = Number(value);
        if (!RESTAURANT_HIRE_HOURS_OPTIONS.includes(hours)) {
            throw Object.assign(new Error('餐厅雇佣时长只支持 6 / 12 / 24 小时'), { code: 'INVALID_CONFIG' });
        }
        return hours;
    }
    if (key === RESTAURANT_HIRE_LIMIT_KEY) {
        const limit = typeof value === 'boolean' || value === null || value === '' ? Number.NaN : Number(value);
        if (!Number.isInteger(limit) || limit < 0 || limit > RESTAURANT_HIRE_LIMIT_MAX) {
            throw Object.assign(new Error('餐厅单次雇佣工资上限必须是 0（不限）或正整数'), { code: 'INVALID_CONFIG' });
        }
        return limit;
    }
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

