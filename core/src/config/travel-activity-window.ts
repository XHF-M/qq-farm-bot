export {};

/**
 * 川蜀纪行 · 宠物旅行活动窗口（服务端 UTC+8 秒级时间戳）。
 * 协议抓包与界面文案一致：2026-12-11 ~ 2027-01-09。
 * 自动化排程与配置归一化共用这一份字面量，避免两侧时间漂移。
 */
export const TRAVEL_ACTIVITY_BEGIN_SEC = 1796954400;
export const TRAVEL_ACTIVITY_END_SEC = 1799510399;

/** 当前是否处于活动有效期内。 */
export function isTravelActivityActive(nowSec = Date.now() / 1000): boolean {
    return nowSec >= TRAVEL_ACTIVITY_BEGIN_SEC && nowSec <= TRAVEL_ACTIVITY_END_SEC;
}

const TRAVEL_AUTOMATION_SWITCHES = [
    'travel_auto_enabled',
    'travel_auto_claim_letter',
    'travel_auto_claim_settle',
    'travel_auto_claim_pass',
    'travel_auto_claim_initial',
    'travel_auto_claim_card',
    'travel_auto_claim_book_progress',
    'travel_auto_activate_collection',
    'travel_auto_invite',
    'travel_auto_accept_invite',
    'travel_auto_start_trip',
    'travel_auto_buy_food',
    'travel_auto_buy_allow_gold',
    'travel_auto_buy_allow_coupon',
    'travel_auto_buy_allow_diamond',
    'travel_auto_guard_swap',
] as const;

/** 同游白名单：历史配置可能是逗号字符串或空值，面板按数组使用，统一归一。 */
const TRAVEL_UID_LIST_KEYS = ['travel_auto_invite_uids', 'travel_auto_accept_uids'] as const;

/** 活动结束后把该活动的持久化开关全部归一化为关闭，防止历史配置再次拉起定时任务。 */
export function normalizeTravelSwitches(automation: Record<string, any>, nowSec = Date.now() / 1000): void {
    for (const key of TRAVEL_UID_LIST_KEYS) {
        const value = automation[key];
        if (Array.isArray(value)) {
            automation[key] = value.map((uid: unknown) => String(uid).trim()).filter(Boolean);
        } else if (typeof value === 'string') {
            automation[key] = value.split(',').map(uid => uid.trim()).filter(Boolean);
        } else {
            automation[key] = [];
        }
    }
    if (isTravelActivityActive(nowSec)) return;
    for (const key of TRAVEL_AUTOMATION_SWITCHES) {
        if (automation[key] !== undefined) automation[key] = false;
    }
}
