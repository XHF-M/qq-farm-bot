/**
 * 餐厅「指定好友送花」名单（restaurant_decor_gift_gids）的前端纯逻辑。
 *
 * 后端 core/src/config/restaurant-automation.ts 的 restaurantDecorGiftGids() 才是权威：
 * 它会去重、丢非法值（非数字、0、超过 19 位）、截到 100 个。前端这里只做同一套规则的轻量归一化，
 * 目的有两个：
 *   1. 文本框里允许逗号 / 中文逗号 / 换行 / 空格任意分隔，读进来先切成数组；
 *   2. 「已填 N 个」计数得跟真正会保存的数组一致，不能把空串算成一个好友。
 * 所以规则必须跟后端一致——放宽会让计数虚高，收紧会把后端认的值吞掉。
 */

/** 最多送花好友数，跟后端 RESTAURANT_DECOR_GIFT_GIDS_MAX 一致。 */
export const DECOR_GIFT_GIDS_MAX = 100

/** gid 是 1–19 位数字，且不能是 0（0 在服务端表示「未选」）。 */
const GID_PATTERN = /^\d{1,19}$/

/**
 * 归一化送花好友名单。
 * @param {unknown} value 配置里保存的数组，或文本框里的原始字符串
 * @returns {string[]} 去重、保序、最多 DECOR_GIFT_GIDS_MAX 个的 gid 字符串数组
 */
export function normalizeDecorGiftGids(value) {
  const list = Array.isArray(value)
    ? value
    : typeof value === 'string' ? value.split(/[\s,，]+/) : []
  const out = []
  for (const item of list) {
    const gid = String(item ?? '').trim()
    if (!GID_PATTERN.test(gid) || /^0+$/.test(gid) || out.includes(gid))
      continue
    out.push(gid)
    if (out.length >= DECOR_GIFT_GIDS_MAX)
      break
  }
  return out
}

/**
 * 把配置值渲染成文本框内容（逗号分隔）。
 * 空 / 非数组 / 全是非法值时返回 ''，不是一个误导人的占位。
 * @param {unknown} value
 * @returns {string}
 */
export function decorGiftGidsText(value) {
  return normalizeDecorGiftGids(value).join(',')
}

/**
 * 判断草稿文本和已保存的名单是否等价（归一化后再比，避免空格/换行差异一直显示「未保存」）。
 * @param {unknown} draft 文本框草稿
 * @param {unknown} saved 已保存的配置值
 * @returns {boolean}
 */
export function isDecorGiftGidsEqual(draft, saved) {
  const left = normalizeDecorGiftGids(draft)
  const right = normalizeDecorGiftGids(saved)
  return left.length === right.length && left.every((gid, index) => gid === right[index])
}
