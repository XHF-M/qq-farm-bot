/**
 * 作物图鉴的分组与检索纯函数。
 *
 * 品质分组依据官方配置表 core/src/gameConfig/Illustrated.json 的 sort 字段：
 * sort 的万位段就是品质档（普通 sort=1xxxx、稀有 2xxxx、珍品 3xxxx、天工 4xxxx），
 * 已用 ItemInfo.rarity 交叉校验过 361 条全部一致（普通图鉴 155/35/39/6，
 * 超变图鉴 15/33/36/6）。
 *
 * 层级分组不用 sort 反推：sort 的百位十位只在前 30 层规整，第 30 层之后
 * 同段编码会跨层（sort=10331 是第 33 层、sort=10335 是第 34 层），
 * 反推不可靠。协议 IllustratedInfoV2.layer 本来就下发了层级，
 * 后端透传为 cropCategory，直接用它；缺失时归入「其他」，不猜数值。
 *
 * 本模块不引入 Vue / Pinia / @/api 运行时依赖，便于 web/tests 用 node --test 直接导入。
 */

export interface IllustratedItemLike {
  seedId: number
  name: string
  /** 图鉴条目的贴图地址，卡片直接透传给 BookTile。 */
  image?: string
  unlocked: boolean
  progress: number
  isNew?: boolean
  sort?: number
  /** 后端下发的 rewardCategory 对应协议里的 rarity 字段，部分条目为 0。 */
  rewardCategory?: number
  /** 后端下发的 cropCategory 对应协议里的 layer 字段。 */
  cropCategory?: number
  /** 超变图鉴的果实来源分组：gold / decoration / activity。 */
  group?: string
}

/** 品质档与官方 ItemInfo.rarity_color 对齐：普通米色、稀有淡蓝、珍品淡紫、天工金。 */
export const ILLUSTRATED_RARITIES = [
  { key: 1, label: '普通', color: '#D2C5AC' },
  { key: 2, label: '稀有', color: '#A8C1F4' },
  { key: 3, label: '珍品', color: '#B09DED' },
  { key: 4, label: '天工', color: '#D1A21E' },
] as const

export type IllustratedRarityKey = typeof ILLUSTRATED_RARITIES[number]['key']

/** 超变图鉴按果实来源分组的标题与顺序。 */
export const MUTANT_SOURCE_GROUPS = [
  { key: 'gold', label: '黄金果实' },
  { key: 'decoration', label: '装扮果实' },
  { key: 'activity', label: '活动果实' },
] as const

/** sort 万位段 → 品质档。超出 1–4 的（超变图鉴里的装扮/活动果实 sort<10000）归到 0「特殊」。 */
export function rarityFromSort(sort: number | undefined): number {
  const value = Number(sort)
  if (!Number.isFinite(value) || value <= 0)
    return 0
  const bucket = Math.floor(value / 10000)
  return bucket >= 1 && bucket <= 4 ? bucket : 0
}

/**
 * 品质优先时用后端 rarity，缺失或为 0 时回落到 sort 推导。
 * 协议里的 rarity 字段客户端没写满，部分条目会是 0，不能只信它。
 */
export function rarityOf(item: IllustratedItemLike): number {
  const fromDto = Number(item.rewardCategory)
  if (Number.isFinite(fromDto) && fromDto >= 1 && fromDto <= 4)
    return fromDto
  return rarityFromSort(item.sort)
}

/**
 * 种植层级。只认协议下发的 layer（后端透传为 cropCategory）；
 * 缺失时返回 0，调用方归入「其他」分组。
 */
export function layerOf(item: IllustratedItemLike): number {
  const fromDto = Number(item.cropCategory)
  if (Number.isFinite(fromDto) && fromDto > 0 && fromDto <= 99)
    return fromDto
  return 0
}

export interface IllustratedGroup {
  key: string
  title: string
  /** 组内条目数量。 */
  total: number
  /** 组内已收录数量。 */
  unlocked: number
  /** 品质色；其他分组为 null。 */
  color: string | null
  items: IllustratedItemLike[]
}

/** source 是本地超变图鉴原有的「按果实来源」分组，其余三种与上游图鉴分组一致。 */
export type IllustratedGroupMode = 'rarity' | 'layer' | 'status' | 'source'

const STATUS_GROUP = {
  unlocked: { key: 'unlocked', title: '已收录' },
  locked: { key: 'locked', title: '未收录' },
} as const

function makeGroup(key: string, title: string, color: string | null, items: IllustratedItemLike[]): IllustratedGroup {
  return {
    key,
    title,
    color,
    total: items.length,
    unlocked: items.filter(item => item.unlocked).length,
    items,
  }
}

/**
 * 把条目按所选维度分组。组内保持传入顺序（后端已按 sort 排好序），
 * 组间按品质档 1→4 / 层级数字 / 固定来源顺序，兜底的「其他」永远排最后。
 */
export function groupIllustrated(items: IllustratedItemLike[], mode: IllustratedGroupMode): IllustratedGroup[] {
  const list = Array.isArray(items) ? items : []
  if (mode === 'status') {
    return [
      makeGroup(STATUS_GROUP.unlocked.key, STATUS_GROUP.unlocked.title, null, list.filter(item => item.unlocked)),
      makeGroup(STATUS_GROUP.locked.key, STATUS_GROUP.locked.title, null, list.filter(item => !item.unlocked)),
    ].filter(group => group.total > 0)
  }

  if (mode === 'source') {
    const groups = MUTANT_SOURCE_GROUPS
      .map(group => makeGroup(`source-${group.key}`, group.label, null, list.filter(item => item.group === group.key)))
      .filter(group => group.total > 0)
    const loose = list.filter(item => !MUTANT_SOURCE_GROUPS.some(group => group.key === item.group))
    if (loose.length)
      groups.push(makeGroup('source-loose', '其他', null, loose))
    return groups
  }

  if (mode === 'layer') {
    const layers = [...new Set(list.map(item => layerOf(item)).filter(layer => layer > 0))].sort((a, b) => a - b)
    const groups = layers.map(layer => makeGroup(`layer-${layer}`, `第 ${layer} 层`, null, list.filter(item => layerOf(item) === layer)))
    // 层级为 0 的条目（装扮/活动果实、稀有档没有 layer 的那批）单独成组，
    // 不能混进「第 0 层」这种看不懂的标题。
    const loose = list.filter(item => layerOf(item) <= 0)
    if (loose.length)
      groups.push(makeGroup('layer-loose', '其他', null, loose))
    return groups
  }

  const groups = ILLUSTRATED_RARITIES
    .map(rarity => makeGroup(`rarity-${rarity.key}`, rarity.label, rarity.color, list.filter(item => rarityOf(item) === rarity.key)))
    .filter(group => group.total > 0)
  // 品质为 0 的（后端没给 rarity、sort 也推不出档位）不能丢，放进「其他」。
  const loose = list.filter(item => rarityOf(item) <= 0)
  if (loose.length)
    groups.push(makeGroup('rarity-loose', '其他', null, loose))
  return groups
}

/** 按名称或编号检索。名称大小写不敏感，编号支持部分匹配。 */
export function searchIllustrated(items: IllustratedItemLike[], keyword: string): IllustratedItemLike[] {
  const query = String(keyword || '').trim().toLowerCase()
  if (!query)
    return Array.isArray(items) ? items : []
  return (items || []).filter((item) => {
    const name = String(item.name || '').toLowerCase()
    const id = String(item.seedId ?? '')
    return name.includes(query) || id.includes(query)
  })
}

/** 收录进度百分比，分母为条目总数。 */
export function illustratedCompletion(items: IllustratedItemLike[]): { unlocked: number, total: number, percent: number } {
  const list = Array.isArray(items) ? items : []
  const unlocked = list.filter(item => item.unlocked).length
  return {
    unlocked,
    total: list.length,
    percent: list.length ? Math.round((unlocked / list.length) * 100) : 0,
  }
}
