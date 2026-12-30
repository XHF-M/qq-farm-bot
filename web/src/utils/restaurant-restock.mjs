/**
 * 餐厅补货阈值（`restaurant_restock_threshold_percent`）在前端的口径。
 *
 * 与后端 `core/src/config/restaurant-automation.ts` 的
 * `RESTAURANT_RESTOCK_THRESHOLD_MIN/MAX/DEFAULT` 保持一致：只收 0–99 整数，
 * 0 = 旧行为「槽位不满就补」，N = 仅当 剩余/容量*100 <= N 才补。
 *
 * 这里单独成模块是为了能被 `web/tests/*.test.mjs` 直接 import：
 * 「填了值 → 保存 → 重新读取还是原值」这条链路必须有用例锁住，
 * 不要再出现「保存成功但切个菜单回来变回 0」。
 */

export const RESTOCK_THRESHOLD_KEY = 'restaurant_restock_threshold_percent'
export const RESTOCK_THRESHOLD_MIN = 0
export const RESTOCK_THRESHOLD_MAX = 99
export const RESTOCK_THRESHOLD_DEFAULT = RESTOCK_THRESHOLD_MIN

/**
 * 把任意输入夹成合法阈值：只认 0–99 的整数。
 * 空值 / 非法值 / 越界值都落到合法区间（缺省 0，与后端默认一致）。
 */
export function clampRestockThreshold(value) {
  if (value === '' || value === null || value === undefined || typeof value === 'boolean')
    return RESTOCK_THRESHOLD_DEFAULT
  const number = Math.round(Number(value))
  if (!Number.isFinite(number) || number <= RESTOCK_THRESHOLD_MIN)
    return RESTOCK_THRESHOLD_MIN
  return Math.min(RESTOCK_THRESHOLD_MAX, number)
}

/**
 * 保存后回读校验：服务端回来的值和我们刚发出去的值是否一致。
 *
 * 用途：后端把键丢掉（旧版本的白名单 / 归一化分支没覆盖）时，
 * 前端要当场提示「没生效」，而不是等用户切菜单回来看见变回 0。
 * 返回 true 表示一致（无需提示）。
 */
export function restockThresholdSaved(automation, expected) {
  const want = clampRestockThreshold(expected)
  const got = clampRestockThreshold(automation?.[RESTOCK_THRESHOLD_KEY])
  return want === got
}
