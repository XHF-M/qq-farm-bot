/** 最多送花好友数，跟后端 restaurantDecorGiftGids() 的截断上限一致。 */
export const DECOR_GIFT_GIDS_MAX: number

/** 归一化送花好友名单：字符串按逗号/空白切分，去重保序，丢非法值与 0，最多 100 个。 */
export function normalizeDecorGiftGids(value: unknown): string[]

/** 把配置值渲染成文本框内容（逗号分隔）；空 / 非法一律返回空串。 */
export function decorGiftGidsText(value: unknown): string

/** 草稿文本与已保存名单归一化后是否等价。 */
export function isDecorGiftGidsEqual(draft: unknown, saved: unknown): boolean
