export {};

/**
 * 雪乡围炉活动窗口（服务端 UTC+8 秒级时间戳）。
 * 2026-12-24 10:00 ~ 2027-01-10 23:59:59。
 * 自动化排程与配置归一化共用这一份字面量，避免两侧时间漂移。
 */
export const SNOW_WISH_ACTIVITY_BEGIN_SEC = 1798077600;
export const SNOW_WISH_ACTIVITY_END_SEC = 1799855999;

/** 当前是否处于活动有效期内。 */
export function isSnowWishActivityActive(nowSec = Date.now() / 1000): boolean {
    return nowSec >= SNOW_WISH_ACTIVITY_BEGIN_SEC && nowSec <= SNOW_WISH_ACTIVITY_END_SEC;
}

const SNOW_WISH_AUTOMATION_SWITCHES = [
    'snow_wish_auto_claim_ticket',
    'snow_wish_auto_share_reward',
    'snow_wish_auto_wish',
] as const;

/** 活动结束后把该活动的持久化开关全部归一化为关闭，防止历史配置再次拉起定时任务。 */
export function normalizeSnowWishSwitches(automation: Record<string, any>, nowSec = Date.now() / 1000): void {
    if (isSnowWishActivityActive(nowSec)) return;
    for (const key of SNOW_WISH_AUTOMATION_SWITCHES) {
        if (automation[key] !== undefined) automation[key] = false;
    }
}
