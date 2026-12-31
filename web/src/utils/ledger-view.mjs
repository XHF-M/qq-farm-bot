/**
 * 面板流水（F-56）的纯函数：方向标签、金额格式化、经营/未归因拆分、按天分组、
 * 游标分页合并与筛选参数拼装。
 *
 * 数据来自 F-44 落地的四条只读路由：
 *   GET /api/currency-ledger          （货币流水，core/src/services/currency-ledger.ts 的 readLedger）
 *   GET /api/currency-ledger/export   （CSV，后端已带 BOM + 公式注入转义，前端不拼 CSV）
 *   GET /api/operation-ledger         （农场/牧场操作流水，scene=farm|ranch）
 *   GET /api/operation-ledger/export
 *
 * 口径（与后端保持一致，别在前端另立一套）：
 *   - 条目本身没有 direction 字段，方向只看 delta 符号：>0 入账、<0 支出、=0 无变动；
 *   - 「未归因」指 reasonKey 落在 UNATTRIBUTED_REASON_KEYS（后端 isUnattributedReason 同一集合），
 *     summary 里 operating / unattributed 两个桶就是按这个集合切的；未归因条目不得计入经营口径；
 *   - reasonKey 折叠（core/src/services/currency-ledger.ts:606 normalizeReasonGroup）会把
 *     steal/help/farm.buy_seed/farm.buy_props 的 auto|manual 段抹掉，来源只能从 reason 文案
 *     的前缀（「农场自动 …」）或未折叠的 `.auto.`/`.manual.` 段推断，认不出时按手工入口算。
 */

/** 货币顺序与文案对齐面板其它页（Dashboard.vue / pet-shop.ts）。 */
export const LEDGER_CURRENCIES = Object.freeze([
  Object.freeze({ value: 'gold', label: '金币' }),
  Object.freeze({ value: 'coupon', label: '点券' }),
  Object.freeze({ value: 'goldBean', label: '金豆豆' }),
  Object.freeze({ value: 'diamond', label: '钻石' }),
])

/** 与后端 UNATTRIBUTED_REASON_KEYS 相同（core/src/services/currency-ledger.ts:99）。 */
export const UNATTRIBUTED_REASON_KEYS = Object.freeze(['login_sync', 'server_push', 'balance_refresh'])

export const LEDGER_BUCKETS = Object.freeze([
  Object.freeze({ value: 'operating', label: '经营' }),
  Object.freeze({ value: 'unattributed', label: '未归因' }),
  Object.freeze({ value: 'all', label: '全部' }),
])

/** 时间范围选项：后端 days 夹在 1..30（RETENTION_DAYS）。 */
export const LEDGER_DAY_OPTIONS = Object.freeze([
  Object.freeze({ value: 1, label: '今天' }),
  Object.freeze({ value: 3, label: '近 3 天' }),
  Object.freeze({ value: 7, label: '近 7 天' }),
  Object.freeze({ value: 14, label: '近 14 天' }),
  Object.freeze({ value: 30, label: '近 30 天' }),
])

export const LEDGER_LEDGER_KINDS = Object.freeze([
  Object.freeze({ value: 'currency', label: '货币流水' }),
  Object.freeze({ value: 'operation', label: '操作流水' }),
])

const CURRENCY_LABELS = Object.fromEntries(LEDGER_CURRENCIES.map(item => [item.value, item.label]))

export function currencyLabel(currency) {
  return CURRENCY_LABELS[String(currency || '')] || String(currency || '')
}

function toNumber(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

/** 千分位数字（不带符号），用于金额/余额/次数。 */
export function formatNumber(value) {
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(toNumber(value))
}

/** 方向：>0 入账 in、<0 支出 out、=0 无变动 none。 */
export function directionOf(delta) {
  const n = toNumber(delta)
  if (n > 0)
    return 'in'
  if (n < 0)
    return 'out'
  return 'none'
}

export function directionLabel(direction) {
  if (direction === 'in')
    return '收入'
  if (direction === 'out')
    return '支出'
  return '无变动'
}

/** 带符号金额：+1,200 / -1,200 / 0。 */
export function formatLedgerAmount(delta) {
  const n = toNumber(delta)
  if (n === 0)
    return '0'
  return `${n > 0 ? '+' : '-'}${formatNumber(Math.abs(n))}`
}

export function isUnattributedEntry(entry) {
  return UNATTRIBUTED_REASON_KEYS.includes(String(entry?.reasonKey || ''))
}

/** 条目属于哪个桶：未归因（登录校准/推送/余额刷新）vs 经营（有具体业务归因）。 */
export function entryBucket(entry) {
  return isUnattributedEntry(entry) ? 'unattributed' : 'operating'
}

/** 桶筛选：'all' 不过滤。 */
export function matchesBucket(entry, bucket) {
  if (!bucket || bucket === 'all')
    return true
  return entryBucket(entry) === bucket
}

/** 归因来源：auto（后台任务）/ manual（面板手动）。 */
export function attributionSource(entry) {
  const key = String(entry?.reasonKey || '')
  if (/\.auto\./.test(key))
    return 'auto'
  if (/\.manual\./.test(key))
    return 'manual'
  // reasonKey 被折叠后丢掉了 auto/manual 段，只能看文案前缀（「农场自动 收获…」）
  const reason = String(entry?.reason || '')
  if (/自动/.test(reason))
    return 'auto'
  return 'manual'
}

export function attributionSourceLabel(source) {
  return source === 'auto' ? '自动' : '手动'
}

/** 条目文案：优先 summaryLabel（汇总行不带单笔数量/价格），其次 reason。 */
export function entryLabel(entry) {
  const summaryLabel = String(entry?.summaryLabel || '').trim()
  if (summaryLabel)
    return summaryLabel
  return String(entry?.reason || entry?.reasonKey || '').trim()
}

/** 服务器时区下的时间展示：后端按 CONFIG.timeZone 切天，前端不自行猜时区。 */
export function formatLedgerTime(ts, timeZone) {
  const ms = toNumber(ts)
  if (!ms)
    return ''
  const options = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }
  try {
    if (timeZone)
      options.timeZone = timeZone
    // sv-SE 的默认格式就是 YYYY-MM-DD HH:mm:ss，省掉手工拼装
    return new Intl.DateTimeFormat('sv-SE', options).format(new Date(ms))
  }
  catch {
    delete options.timeZone
    return new Intl.DateTimeFormat('sv-SE', options).format(new Date(ms))
  }
}

/** 只取 时:分:秒，用于按天分组后的明细行。 */
export function formatLedgerClock(ts, timeZone) {
  const text = formatLedgerTime(ts, timeZone)
  const match = /\s(\d{2}:\d{2}:\d{2})$/.exec(text)
  return match ? match[1] : text
}

/** 日期标签：今天 / 昨天 / 原样 YYYY-MM-DD。 */
export function dayLabel(day, today) {
  const value = String(day || '')
  if (!value)
    return ''
  if (!today)
    return value
  if (value === String(today))
    return '今天'
  const dayMs = 24 * 60 * 60 * 1000
  const current = Date.parse(`${today}T00:00:00Z`)
  const target = Date.parse(`${value}T00:00:00Z`)
  if (Number.isFinite(current) && Number.isFinite(target) && current - target === dayMs)
    return '昨天'
  return value
}

/**
 * 按天分组（后端已按服务器时区给每条明细带 `day`，这里只做聚合，不重算时区）：
 * 返回 [{ day, label, income, expense, net, count, entries }]，保持入参顺序。
 */
export function groupByDay(entries, today) {
  const list = Array.isArray(entries) ? entries : []
  const groups = []
  const index = new Map()
  for (const entry of list) {
    const day = String(entry?.day || '')
    let group = index.get(day)
    if (!group) {
      group = { day, label: dayLabel(day, today), income: 0, expense: 0, net: 0, count: 0, entries: [] }
      index.set(day, group)
      groups.push(group)
    }
    group.entries.push(entry)
    group.count += 1
    const delta = toNumber(entry?.delta)
    if (delta > 0)
      group.income += delta
    else if (delta < 0)
      group.expense += -delta
    group.net += delta
  }
  return groups
}

/** 用当前页条目算收支合计（后端 summary 覆盖整个时间范围，筛选后要用这个看当前页）。 */
export function totalsOf(entries) {
  const list = Array.isArray(entries) ? entries : []
  let income = 0
  let expense = 0
  let count = 0
  for (const entry of list) {
    count += 1
    const delta = toNumber(entry?.delta)
    if (delta > 0)
      income += delta
    else if (delta < 0)
      expense += -delta
  }
  return { income, expense, net: income - expense, count }
}

function compact(params) {
  const out = {}
  for (const [key, value] of Object.entries(params || {})) {
    if (value === undefined || value === null || value === '')
      continue
    out[key] = value
  }
  return out
}

/** 货币流水查询参数：空值不发，避免后端把空串当筛选条件。 */
export function buildCurrencyQuery(state = {}) {
  return compact({
    days: Number(state.days) > 0 ? Number(state.days) : 7,
    currency: state.currency || '',
    reason: String(state.reason || '').trim(),
    keyword: String(state.keyword || '').trim(),
    limit: Number(state.limit) > 0 ? Number(state.limit) : 100,
    before: state.before || '',
  })
}

/** 操作流水查询参数：scene 只认 farm/ranch（其它值后端 400）。 */
export function buildOperationQuery(state = {}) {
  return compact({
    scene: state.scene === 'ranch' ? 'ranch' : 'farm',
    days: Number(state.days) > 0 ? Number(state.days) : 7,
    op: String(state.op || '').trim(),
    limit: Number(state.limit) > 0 ? Number(state.limit) : 100,
    before: state.before || '',
  })
}

/** 导出地址（导出走浏览器下载，参数与列表一致，但不带 before/limit）。 */
export function buildExportPath(kind, state = {}) {
  const params = kind === 'operation'
    ? buildOperationQuery({ ...state, before: '', limit: 0 })
    : buildCurrencyQuery({ ...state, before: '', limit: 0 })
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (key === 'limit')
      continue
    search.set(key, String(value))
  }
  const path = kind === 'operation' ? '/api/operation-ledger/export' : '/api/currency-ledger/export'
  const query = search.toString()
  return query ? `${path}?${query}` : path
}

/** 游标分页：下一页游标；没有更多时返回空串。 */
export function nextCursorOf(data) {
  if (!data || !data.hasMore)
    return ''
  return String(data.nextCursor || '')
}

/** 游标失效（超出保留期被清理/筛选范围变化）要整页重拉，不能当成「没有更多」。 */
export function cursorInvalid(data) {
  return Boolean(data && data.cursorInvalid)
}

/** 合并分页结果，按 id 去重（重拉首屏与「加载更多」共用）。 */
export function mergeEntries(prev, next) {
  const list = [...(Array.isArray(prev) ? prev : []), ...(Array.isArray(next) ? next : [])]
  const seen = new Set()
  const out = []
  for (const entry of list) {
    const id = String(entry?.id ?? '')
    if (id && seen.has(id))
      continue
    if (id)
      seen.add(id)
    out.push(entry)
  }
  return out
}

/** 后端 summary 的 operating/unattributed 桶转成展示行。 */
export function bucketRows(summary, currency) {
  const bucket = summary && currency ? summary[currency] : null
  if (!bucket)
    return []
  const rows = []
  for (const key of ['operating', 'unattributed']) {
    const item = bucket[key]
    if (!item)
      continue
    rows.push({
      key,
      label: key === 'operating' ? '经营' : '未归因',
      income: toNumber(item.income),
      expense: toNumber(item.expense),
      net: toNumber(item.net ?? toNumber(item.income) - toNumber(item.expense)),
      count: toNumber(item.count),
    })
  }
  return rows
}

/** reasonOptions 过滤出当前币种（reason 是空串表示「全部原因」）。 */
export function reasonOptionsFor(reasonOptions, currency) {
  const list = Array.isArray(reasonOptions) ? reasonOptions : []
  return list
    .filter(item => !currency || item?.currency === currency)
    .map((item) => {
      const count = toNumber(item?.count)
      const suffix = count > 0 ? `（${count}）` : ''
      const mark = item?.unattributed ? '·未归因' : ''
      return {
        value: String(item?.reasonKey || ''),
        label: `${String(item?.reason || item?.reasonKey || '')}${mark}${suffix}`,
      }
    })
    .filter(item => item.value)
}

/** 操作流水的动作筛选项：后端 FARM_OPS + 牧场动作，标签来自 summary.actions。 */
export function operationOptionsFor(summary) {
  const actions = Array.isArray(summary?.actions) ? summary.actions : []
  return actions
    .map(item => ({
      value: String(item?.key || ''),
      label: `${String(item?.label || item?.key || '')}（${toNumber(item?.times)} 次）`,
    }))
    .filter(item => item.value)
}

/** 操作条目里的指标（后端已算好 exp/income/expense，前端不再各自解析 extras）。 */
export function operationMetrics(entry) {
  const metrics = entry?.metrics || {}
  return {
    exp: toNumber(metrics.exp),
    income: toNumber(metrics.income),
    expense: toNumber(metrics.expense),
  }
}

/**
 * 操作条目的明细摘要：农场按 op 取各自字段（core/src/services/operation-ledger.ts:23 FarmEntry），
 * 牧场取 costs/rewards（同文件 :52 RanchEntry）。
 */
export function operationDetailText(entry) {
  const parts = []
  const costs = Array.isArray(entry?.costs) ? entry.costs : []
  const rewards = Array.isArray(entry?.rewards) ? entry.rewards : []
  for (const item of costs)
    parts.push(`-${String(item?.name || item?.id || '')}×${toNumber(item?.count)}`)
  for (const item of rewards)
    parts.push(`+${String(item?.name || item?.id || '')}×${toNumber(item?.count)}`)
  if (parts.length > 0)
    return parts.slice(0, 4).join(' ')

  const op = String(entry?.op || '')
  if (op === 'buy_seed') {
    const name = String(entry?.seedName || entry?.seedId || '种子')
    const cost = toNumber(entry?.totalCost)
    parts.push(`${name}×${toNumber(entry?.count)}`)
    if (cost > 0)
      parts.push(`${formatNumber(cost)} 金币`)
  }
  else if (op === 'plant') {
    parts.push(`${toNumber(entry?.landCount)} 块地`)
  }
  else if (op === 'fertilize') {
    parts.push(`${String(entry?.fertilizerName || '化肥')}×${toNumber(entry?.times)} 次`)
    parts.push(`${toNumber(entry?.landCount)} 块地`)
  }
  else if (op === 'harvest') {
    parts.push(`收获 ${toNumber(entry?.harvestCount)} 个`)
    for (const item of Array.isArray(entry?.fruitGains) ? entry.fruitGains : [])
      parts.push(`${String(item?.name || item?.id || '')}×${toNumber(item?.count)}`)
  }
  else if (op === 'sell') {
    for (const item of Array.isArray(entry?.items) ? entry.items : [])
      parts.push(`${String(item?.name || item?.id || '')}×${toNumber(item?.count)}`)
    const earned = toNumber(entry?.goldEarned)
    if (earned > 0)
      parts.push(`${formatNumber(earned)} 金币`)
  }
  return parts.slice(0, 4).join(' ')
}
