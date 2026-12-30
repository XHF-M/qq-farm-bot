/**
 * 餐厅「自动雇佣」参数（F-23：restaurant_hire_roles / restaurant_hire_hours / restaurant_hire_limit）的前端纯逻辑。
 *
 * 后端 core/src/config/restaurant-automation.ts 的 restaurantHireRoles() / restaurantHireHours() /
 * restaurantHireLimit() 才是权威：岗位只留 1/2/3、去重升序、空回落 [1,2,3]；时长只认 6/12/24、回落 6；
 * 工资上限非负整数、0 = 不限、上限 1000 万。前端这里做同一套规则的轻量归一化，目的：
 *   1. 读进来的配置 / 手输的数值先在界面显示成「后端真正会保存的值」；
 *   2. 「是否有未保存改动」按归一化后的值比，避免空格 / 顺序差异一直显示未保存。
 * 规则必须跟后端一致——放宽会让面板显示的值与保存值不一致，收紧会吞掉后端认的值。
 */

/** 可招岗位：1=厨师 2=服务员 3=保安（对齐后端 restaurantHireRoles）。 */
export const HIRE_ROLE_OPTIONS = [1, 2, 3]

/** 岗位文案（对齐后端 STAFF_ROLE_NAMES）。 */
export const HIRE_ROLE_LABELS = { 1: '厨师', 2: '服务员', 3: '保安' }

/** 雇佣时长档位：6 / 12 / 24 小时（对齐后端 RESTAURANT_HIRE_HOURS_OPTIONS）。 */
export const HIRE_HOURS_OPTIONS = [6, 12, 24]

/** 单次工资上限的最大值，跟后端 RESTAURANT_HIRE_LIMIT_MAX 一致。 */
export const HIRE_LIMIT_MAX = 10000000

export const HIRE_ROLES_DEFAULT = [1, 2, 3]
export const HIRE_HOURS_DEFAULT = 6
export const HIRE_LIMIT_DEFAULT = 0

/**
 * 归一化岗位列表：只留 1/2/3、去重、升序；非法或空回落到默认三岗。
 * 输入允许数组或逗号/空白分隔的字符串（跟后端一致）。
 * @param {unknown} value
 * @returns {number[]}
 */
export function normalizeHireRoles(value) {
  const rows = Array.isArray(value)
    ? value
    : (typeof value === 'string' ? value.split(/[,\s]+/) : [])
  const roles = [...new Set(rows
    .map(row => Number(row))
    .filter(role => HIRE_ROLE_OPTIONS.includes(role)))]
    .sort((a, b) => a - b)
  return roles.length ? roles : [...HIRE_ROLES_DEFAULT]
}

/**
 * 归一化雇佣时长：只认 6/12/24，其他一律回落到默认 6 小时。
 * @param {unknown} value
 * @returns {number}
 */
export function normalizeHireHours(value) {
  const hours = Number(value)
  return HIRE_HOURS_OPTIONS.includes(hours) ? hours : HIRE_HOURS_DEFAULT
}

/**
 * 归一化单次工资上限：非负整数，0 = 不限；非法回落默认 0。
 * @param {unknown} value
 * @returns {number}
 */
export function normalizeHireLimit(value) {
  const limit = Number(value)
  if (!Number.isFinite(limit) || limit <= 0) return HIRE_LIMIT_DEFAULT
  return Math.min(HIRE_LIMIT_MAX, Math.floor(limit))
}

/**
 * 判断两份岗位列表归一化后是否等价（用于「未保存改动」判定）。
 * @param {unknown} draft
 * @param {unknown} saved
 * @returns {boolean}
 */
export function isHireRolesEqual(draft, saved) {
  const left = normalizeHireRoles(draft)
  const right = normalizeHireRoles(saved)
  return left.length === right.length && left.every((role, index) => role === right[index])
}

/**
 * 候选在某个时长档（小时）下的雇佣代价（F-61）。
 * 数据源是候选的 hireCosts（服务端 HireCostPreview 三档都下发）；找不到这一档返回 null。
 * @param {{ hireCosts?: Array<{ hireSec?: number, itemId?: string, count?: string }>, hireCost?: { itemId?: string, count?: string } | null, hireSec?: number } | null | undefined} candidate
 * @param {unknown} hours
 * @returns {{ itemId: string, count: string } | null}
 */
export function hireCostForHours(candidate, hours) {
  const hour = normalizeHireHours(hours)
  const tiers = Array.isArray(candidate?.hireCosts) ? candidate.hireCosts : []
  const matched = tiers.find(tier => Math.round(Number(tier?.hireSec || 0) / 3600) === hour)
  if (matched && matched.itemId)
    return { itemId: String(matched.itemId), count: String(matched.count ?? '') }
  // 只带一档（老回包 / 只有主档）时，命中主档就按 hireCost 显示
  const primaryHours = Math.round(Number(candidate?.hireSec || 0) / 3600)
  if (primaryHours === hour && candidate?.hireCost?.itemId)
    return { itemId: String(candidate.hireCost.itemId), count: String(candidate.hireCost.count ?? '') }
  return null
}

/**
 * 打开雇用弹窗时默认选的时长：优先用候选主档对应的 6/12/24，认不出就回落 6 小时。
 * @param {{ hireSec?: number, tierId?: number } | null | undefined} candidate
 * @returns {number}
 */
export function defaultHireHours(candidate) {
  const fromSec = Math.round(Number(candidate?.hireSec || 0) / 3600)
  if (HIRE_HOURS_OPTIONS.includes(fromSec))
    return fromSec
  return HIRE_HOURS_DEFAULT
}
