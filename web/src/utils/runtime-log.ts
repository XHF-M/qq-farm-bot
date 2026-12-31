/**
 * 运行日志事件名的中文标签表（F-47，依据上游 6eade882）。
 *
 * 为什么单独一张表：
 *   日志行的 `meta.event` 有 36 个是英文标识（ranch_task_claim、restaurant_scene_decode …），
 *   它们出现在事件筛选下拉、已选筛选 chip、日志行事件名里。中文名必须集中在一处维护：
 *   写死在多个组件里，一旦同一事件出现两种译法，下拉里显示的标签和日志行显示的标签就对不上。
 *
 * 与 constants/log-filters.ts 的关系：
 *   log-filters 的 RAW_EVENTS 是「事件筛选下拉」的静态全集（含中文值事件、别名、等级规则）；
 *   本表收的是其中「英文 key 需要中文展示名」的那部分，取值与 RAW_EVENTS 逐条一致，
 *   web/tests/runtime-event-labels.test.mjs 会锁死两处一致、且覆盖 core 真实发出的每个英文 event，
 *   所以不会出现「表里有、源码没有」的死条目，也不会漂移。
 *   后端 /api/logs/facets 动态补齐的事件也能靠 formatRuntimeEventLabel 拿到中文名，
 *   不会因为静态表没跟上就把英文 key 直接露在界面上。
 */

/** 英文事件标识 → 中文展示名。只收 core 真实会发出的 event（值全为英文 key）。 */
export const RUNTIME_EVENT_LABELS: Record<string, string> = {
  // ---- 安全数据 / 连接 / 环境 ----
  antidata_failed: '反作弊失败',
  antidata_received: '反作弊数据',
  antidata_roundtrip: '反作弊往返',
  connection_summary: '连接摘要',
  disconnected: '连接断开',
  tsdk_host_limitation: 'TSDK 宿主限制',
  tsdk_task_failed: 'TSDK 任务失败',
  // ---- 好友 / 化肥 / 商店 / 礼包 ----
  charity_settlement_gift_open: '公益结算礼包',
  check_fertilizer: '检查化肥',
  check_fertilizer_normal: '检查普通化肥',
  check_fertilizer_organic: '检查有机化肥',
  close_friend_auto: '密友自动',
  fertilizer_auto_buy: '化肥自动购买',
  interact_records: '交互记录',
  rare_shop_refreshed: '稀有商店已刷新',
  // ---- 牧场 ----
  ranch_automation: '牧场巡查',
  ranch_benefit_goods: '牧场福利商品',
  ranch_daily_benefit: '牧场每日福利',
  ranch_daily_share: '牧场每日分享',
  ranch_feed: '牧场罐头喂养',
  ranch_friend: '拜访好友牧场',
  ranch_friend_blacklist: '牧场好友黑名单',
  ranch_friend_leave: '离开好友牧场',
  ranch_gate_trace: '牧场门禁追踪',
  ranch_scene_restore: '恢复场景',
  ranch_task_claim: '领取牧场任务',
  ranch_task_detail: '牧场任务详情',
  ranch_task_report: '上报成长任务',
  // ---- 餐厅 ----
  restaurant_read: '餐厅读取',
  restaurant_leave_scene: '餐厅离开场景',
  restaurant_scene_restore: '餐厅恢复场景',
  restaurant_scene_decode: '餐厅场景解码',
  restaurant_decode_degraded: '餐厅场景解码降级',
  restaurant_task_claim: '领取餐厅任务',
  restaurant_task_scan: '餐厅任务扫描',
  restaurant_battle_pass_empty_claim: '餐厅通行证空领',
  restaurant_auto_claim_reward: '餐厅领取兼职工资',
}

/** 中文判断：用来识别「看起来像标签、其实是英文 key 兜底」的值。 */
const CJK_RE = /[\u3400-\u9FFF]/u

/** 字符串里是否有中文字符（判断 facets 给的 label 能不能直接用、值是不是本来就是中文事件名）。 */
export function hasCjkText(value: unknown): boolean {
  return CJK_RE.test(String(value ?? ''))
}

/**
 * 取事件的中文展示名。
 * @param event 事件英文标识（meta.event）
 * @param extraMap 调用方本地覆盖表（例如后端 facets 已经给过中文名），命中中文时优先级最高
 * @returns 命中映射返回中文名；未命中的英文 key 原样返回，交由调用方决定是否显示
 */
export function formatRuntimeEventLabel(event: unknown, extraMap?: Record<string, string>): string {
  const key = String(event ?? '').trim()
  if (!key) return ''
  const fromExtra = extraMap?.[key]
  if (fromExtra && hasCjkText(fromExtra)) return fromExtra
  const known = RUNTIME_EVENT_LABELS[key]
  if (known) return known
  return key
}

/**
 * 取「可以安全显示」的事件名：未收录的英文 key 返回空串，避免面板上裸露英文标识；
 * 本身就是中文的事件名（RAW_EVENTS 里大多数事件的值就是中文）原样返回。
 */
export function displayRuntimeEventLabel(event: unknown, extraMap?: Record<string, string>): string {
  const label = formatRuntimeEventLabel(event, extraMap)
  if (!label) return ''
  return hasCjkText(label) ? label : ''
}
