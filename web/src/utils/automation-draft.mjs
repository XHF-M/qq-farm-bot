/**
 * 自动化草稿 vs 已保存快照的差异计数（F-59）。
 *
 * 只做「改了几项」的判定，用于统一保存条上的「有 N 项未保存」；口径：
 * - 递归比较叶子值，对象/数组按结构比；
 * - 空值等价：undefined / null / '' 视为同一状态（输入框清空后后端会兜回默认值，
 *   不该让保存条永远挂着一条改不掉的「未保存」）；
 * - 数字与数字字符串等价（`BaseInput type="number"` 可能回传 '10'）。
 */

/** 两个草稿值是否等价。 */
export function sameDraftValue(a, b) {
  if (a === b)
    return true
  const aNil = a === undefined || a === null || a === ''
  const bNil = b === undefined || b === null || b === ''
  if (aNil || bNil)
    return aNil && bNil

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b))
      return false
    return a.length === b.length && a.every((item, index) => sameDraftValue(item, b[index]))
  }

  if (typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    for (const key of keys) {
      if (!sameDraftValue(a[key], b[key]))
        return false
    }
    return true
  }

  return String(a) === String(b)
}

/**
 * 草稿相对已保存快照改了几项（递归数叶子）。
 * 快照缺失（空对象/未加载）时返回 0——没有基准就不该报「未保存」。
 */
export function countDraftChanges(draft, saved) {
  if (!draft || !saved || typeof draft !== 'object' || typeof saved !== 'object')
    return 0
  if (Object.keys(saved).length === 0)
    return 0

  let count = 0
  for (const key of Object.keys(draft)) {
    const next = draft[key]
    const prev = saved[key]
    const bothObjects = next && prev && typeof next === 'object' && typeof prev === 'object'
      && !Array.isArray(next) && !Array.isArray(prev)
    if (bothObjects)
      count += countDraftChanges(next, prev)
    else if (!sameDraftValue(next, prev))
      count += 1
  }
  return count
}

/** 从 JSON 快照字符串还原对象，解析失败给空对象。 */
export function parseDraftSnapshot(raw) {
  if (!raw || typeof raw !== 'string')
    return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  }
  catch {
    return {}
  }
}

/** 快照字符串 → 改动项数（保存条用）。 */
export function countChangesFromSnapshot(draft, snapshot) {
  return countDraftChanges(draft, parseDraftSnapshot(snapshot))
}
