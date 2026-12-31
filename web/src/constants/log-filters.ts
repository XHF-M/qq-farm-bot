// 运行日志的模块与事件筛选项（Dashboard 与 RunLogCard 共用，避免两处不同步）
// 这里的取值必须与 core 实际发出的日志字段一致：
//  - module 见 core/src/utils/utils.ts 的 inferModuleFromTag / 调用处显式 module
//  - event 见 core/src 里所有 event: 'xxx'（共 101 种，中文为主）
//  - level 见 core/src/runtime/log-taxonomy.ts 的 inferEntryLevel
// 后端另有 /api/logs/facets 返回真实分布，前端会动态补齐静态表覆盖不到的值。

// 日志缓存冗余上限：逐块务农日志密集，缓存比实际显示行数多，
// 保证聚合前不被截断、聚合成四条后有足够多的实际日志可显示。
export const LOG_CACHE_LIMIT = 1000

export interface LogFilterOption {
  label: string
  value: string
  count?: number
}

// 模块真实值 -> 中文名（与后端 log-taxonomy.MODULE_LABELS 镜像）
export const MODULE_LABELS: Record<string, string> = {
  farm: '农场',
  ranch: '牧场',
  restaurant: '餐厅',
  friend: '好友',
  warehouse: '仓库',
  task: '任务',
  system: '系统',
  activity: '活动',
  'close-friend': '密友',
  shop: '商店',
  mall: '商城',
  dog: '宠物',
  scheduler: '调度',
  admin: '管理',
  runtime: '运行时',
  qqbot: 'QQ机器人',
}

export const TAG_MODULE: Record<string, string> = {
  '农场': 'farm',
  '好友': 'friend',
  '仓库': 'warehouse',
  '商店': 'warehouse',
  '购买': 'warehouse',
  '牧场': 'ranch',
  '餐厅': 'restaurant',
  '任务': 'task',
  '活跃': 'task',
  '系统': 'system',
  '错误': 'system',
  '活动': 'activity',
  '密友': 'close-friend',
  'QQ机器人': 'qqbot',
  'WS': 'system',
  '心跳': 'system',
  '推送': 'system',
}

// 一级模块：好友/仓库仍降为「农场」下的子模块；其余按源码真实 module 值单列
export const LOG_MODULES: LogFilterOption[] = [
  { label: '所有模块', value: '' },
  { label: '农场', value: 'farm' },
  { label: '牧场', value: 'ranch' },
  { label: '餐厅', value: 'restaurant' },
  { label: '活动', value: 'activity' },
  { label: '任务', value: 'task' },
  { label: '密友', value: 'close-friend' },
  { label: '商店', value: 'shop,mall' },
  { label: '宠物', value: 'dog' },
  { label: '调度', value: 'scheduler' },
  { label: '系统', value: 'system' },
]

// 二级子模块：按一级模块动态显示
export const SUBMODULES_BY_PARENT: Record<string, LogFilterOption[]> = {
  farm: [
    { label: '所有子模块', value: '' },
    { label: '好友', value: 'friend' },
    { label: '仓库', value: 'warehouse' },
    { label: '土地', value: 'land' },
  ],
  ranch: [
    { label: '所有子模块', value: '' },
    { label: '好友', value: 'friend' },
    { label: '仓库', value: 'warehouse' },
  ],
}

// 子模块过滤规则：
//  - byModule：按日志 meta.module / tag 匹配（好友/仓库整个模块降级为农场子模块）
//  - byEvents：按 event 白名单匹配（土地、牧场下的好友/仓库）
export const SUBMODULE_BY_MODULE: Record<string, string> = {
  'farm:friend': 'friend',
  'farm:warehouse': 'warehouse',
}
export const SUBMODULE_BY_TAG: Record<string, string> = {
  'farm:friend': '好友',
  'farm:warehouse': '仓库',
}
// 事件白名单用源码真实 event 值（中文 + 英文 ranch_*），不再用已废弃的英文旧名
export const SUBMODULE_EVENTS: Record<string, string[]> = {
  'farm:land': [
    '农场循环', '种植种子', '铲除植物', '收获作物', '收获后状态分类', '收获后状态补拉',
    '收获后出售', '偷菜后出售', '施肥', '一键施肥', '临熟催熟', '多季节施肥', '手动施肥',
    '施肥后收获作物', 'check_fertilizer', 'check_fertilizer_normal', 'check_fertilizer_organic',
    '购买化肥', '购买化肥计时器', '开启化肥礼包', '跳过不可售物品', '蔬菜黑名单跳过',
    '进入农场', '自动投放道具', '放虫放草失败', '放虫放草次数上限', '放虫放草次数用完',
    'interact_records', 'fertilizer_auto_buy',
  ],
  'ranch:friend': [
    'ranch_friend', 'ranch_friend_leave', 'ranch_friend_blacklist', 'ranch_automation',
    '照顾好友', '好友巡查循环', '开始好友巡查', '好友巡查跳过', '好友巡查失败',
    '好友扫描', '获取好友列表',
  ],
  'ranch:warehouse': [
    'ranch_benefit_goods', 'ranch_daily_benefit', 'ranch_daily_share', 'ranch_feed', '使用狗粮',
  ],
}

// 一级模块 -> 后端 module 参数（逗号分隔支持多选）；农场需含降级为子模块的 friend/warehouse
export const PARENT_MODULE_QUERY: Record<string, string> = {
  farm: 'farm,friend,warehouse',
  ranch: 'ranch',
  activity: 'activity',
  task: 'task',
  'close-friend': 'close-friend',
  'shop,mall': 'shop,mall',
  dog: 'dog',
  scheduler: 'scheduler',
  system: 'system',
}

// 英文旧名 -> 源码实际发出的中文 event（与后端 log-taxonomy.EVENT_ALIASES 镜像）
// 旧面板下拉用这套命名，多数源码从不发出；保留只作兼容，不再作为选项展示。
export const EVENT_ALIASES: Record<string, string> = {
    farm_cycle: '农场循环',
    harvest_crop: '收获作物',
    remove_plant: '铲除植物',
    plant_seed: '种植种子',
    fertilize: '施肥',
    seed_pick: '选择种子',
    seed_buy: '购买种子',
    fertilizer_buy: '购买化肥',
    fertilizer_gift_open: '开启化肥礼包',
    task_scan: '扫描任务',
    task_claim: '领取任务',
    illustrated_rewards: '图鉴奖励',
    email_rewards: '领取活跃奖励',
    sell_success: '收获后出售',
    upgrade_land: '升级土地',
    unlock_land: '解锁土地',
    friend_cycle: '好友巡查循环',
    visit_friend: '进入农场',
}

export function normalizeEventValue(value: unknown): string {
  const s = String(value || '').trim()
  return EVENT_ALIASES[s] || s
}

// 源码实际发出的 101 种 event（core/src/**/*.ts 里 event: 'xxx' 全集），
// 中文 event 直接作为 label，英文 event 给出中文译名。
const RAW_EVENTS: Array<[string, string?]> = [
  // 中文 event（源码原值，label 同值）
  ['一键施肥'],
  ['上场宠物'],
  ['上报成长任务'],
  ['临熟催熟'],
  ['使用狗粮'],
  ['偷菜后出售'],
  ['农场循环'],
  ['删除好友'],
  ['加黑名单'],
  ['升级土地'],
  ['同步好友GID'],
  ['同气连枝礼包'],
  ['启动序列'],
  ['图鉴奖励'],
  ['多季节施肥'],
  ['好友任务超时'],
  ['好友列表接口'],
  ['好友宠物同步'],
  ['好友巡查失败'],
  ['好友巡查循环'],
  ['好友巡查跳过'],
  ['好友扫描'],
  ['好友统一任务'],
  ['宠物旅行回包解码'],
  ['宠物旅行地图'],
  ['宠物旅行自动'],
  ['宠物旅行邀请列表'],
  ['宠物看护自动'],
  ['开启化肥礼包'],
  ['开始好友巡查'],
  ['手动施肥'],
  ['扫描任务'],
  ['扫描活跃奖励'],
  ['收回宠物'],
  ['收获作物'],
  ['收获后出售'],
  ['收获后状态分类'],
  ['收获后状态补拉'],
  ['放虫放草失败'],
  ['放虫放草次数上限'],
  ['放虫放草次数用完'],
  ['施肥'],
  ['施肥后收获作物'],
  ['检测失效好友GID'],
  ['每日任务'],
  ['激活宠物'],
  ['购买宠物卡'],
  ['照顾好友'],
  ['琼酿换万金自动'],
  ['雪乡围炉自动'],
  ['神秘商人自动购买'],
  ['种植种子'],
  ['稀有商店广告刷新'],
  ['稀有商店超变图鉴筛选'],
  ['稀有商店自动化'],
  ['稀有商店自动购买'],
  ['网关退避'],
  ['自动投放道具'],
  ['自动清理互动道具'],
  ['节令自动处理'],
  ['节令自动答题'],
  ['节令自动领取'],
  ['获取好友列表'],
  ['蔬菜黑名单跳过'],
  ['解锁土地'],
  ['访客补充好友GID'],
  ['购买化肥'],
  ['购买化肥计时器'],
  ['购买种子'],
  ['购买种子跳过'],
  ['跳过不可售物品'],
  ['进入农场'],
  ['选择种子'],
  ['铲除植物'],
  ['领取任务'],
  ['领取同气连枝礼包'],
  ['领取活跃奖励'],
  ['研发完成'],
  ['餐厅候选'],
  ['餐厅自动'],
  ['餐厅离线'],
  ['餐厅重试'],
  ['餐厅好友'],
  ['餐厅工资'],
  ['餐厅菜谱'],
  ['餐厅家具'],
  ['餐厅偷学'],
  // F-39 core/src/services/restaurant/auto-claim.ts 新增的事件
  ['餐厅通知补领'],
  // 英文 event（源码原值，附中文译名）
  ['antidata_failed', '反作弊失败'],
  ['antidata_received', '反作弊数据'],
  ['antidata_roundtrip', '反作弊往返'],
  ['charity_settlement_gift_open', '公益结算礼包'],
  ['check_fertilizer', '检查化肥'],
  ['check_fertilizer_normal', '检查普通化肥'],
  ['check_fertilizer_organic', '检查有机化肥'],
  ['close_friend_auto', '密友自动'],
  ['connection_summary', '连接摘要'],
  ['disconnected', '连接断开'],
  ['fertilizer_auto_buy', '化肥自动购买'],
  ['interact_records', '交互记录'],
  ['ranch_automation', '牧场巡查'],
  ['ranch_benefit_goods', '牧场福利商品'],
  ['ranch_daily_benefit', '牧场每日福利'],
  ['ranch_daily_share', '牧场每日分享'],
  ['ranch_feed', '牧场罐头喂养'],
  ['ranch_friend', '拜访好友牧场'],
  ['ranch_friend_blacklist', '牧场好友黑名单'],
  ['ranch_friend_leave', '离开好友牧场'],
  ['ranch_gate_trace', '牧场门禁追踪'],
  ['ranch_scene_restore', '恢复场景'],
  ['ranch_task_claim', '领取牧场任务'],
  ['ranch_task_detail', '牧场任务详情'],
  ['ranch_task_report', '上报成长任务'],
  ['rare_shop_refreshed', '稀有商店已刷新'],
  ['restaurant_read', '餐厅读取'],
  ['restaurant_leave_scene', '餐厅离开场景'],
  ['restaurant_scene_restore', '餐厅恢复场景'],
  ['restaurant_scene_decode', '餐厅场景解码'],
  ['restaurant_decode_degraded', '餐厅场景解码降级'],
  ['restaurant_task_claim', '领取餐厅任务'],
  ['restaurant_task_scan', '餐厅任务扫描'],
  ['restaurant_battle_pass_empty_claim', '餐厅通行证空领'],
  ['restaurant_auto_claim_reward', '餐厅领取兼职工资'],
  ['tsdk_host_limitation', 'TSDK 宿主限制'],
  ['tsdk_task_failed', 'TSDK 任务失败'],
]

export const LOG_EVENTS: LogFilterOption[] = [
  { label: '所有事件', value: '' },
  ...RAW_EVENTS.map(([value, label]) => ({ label: label || value, value })),
]

export const LOG_LEVELS: LogFilterOption[] = [
  { label: '所有等级', value: '' },
  { label: '成功', value: 'success' },
  { label: '普通', value: 'info' },
  { label: '警告', value: 'warn' },
  { label: '错误', value: 'error' },
]

// 与后端 log-taxonomy.inferEntryLevel 同一套规则：优先 meta.level，缺失时按 result/isWarn 兼容推导
const LEVEL_ERROR = new Set(['error', 'failed', 'confirm_error', 'bag_load_error', 'land_type_error', 'rpc_uncertain'])
const LEVEL_SUCCESS = new Set(['ok', 'success', 'done', 'resume', 'resumed'])
const LEVEL_WARN = new Set([
  'defer', 'skip', 'skipped', 'skip_no_layout', 'skip_unknown', 'none', 'stop', 'tolerated',
  'limit', 'stalled', 'degraded', 'ignored', 'locked', 'auto_blocked', 'auto_removed', 'empty',
  'insufficient_gold_or_limit', 'plan', 'bag_plant_uncertain', 'bag_seed_skip',
  'footprint_uncertain', 'land_type_empty', 'plant_uncertain', 'purchase_uncertain',
  'reserve_future_layout',
])
export type LogLevel = 'error' | 'warn' | 'success' | 'info'
export function inferLogLevel(log: any): LogLevel {
  const meta = log?.meta || {}
  const explicit = String(meta.level || '')
  if (explicit === 'error' || explicit === 'warn' || explicit === 'success' || explicit === 'info') return explicit
  const tag = String(log?.tag || '')
  const result = String(meta.result || '').toLowerCase()
  if (tag === '错误' || LEVEL_ERROR.has(result)) return 'error'
  if (log?.isWarn || tag === '警告') return 'warn'
  if (LEVEL_SUCCESS.has(result)) return 'success'
  if (LEVEL_WARN.has(result)) return 'warn'
  return 'info'
}

export function getLogModule(log: any): string {
  const fromMeta = String(log?.meta?.module || '').trim()
  if (fromMeta) return fromMeta
  return TAG_MODULE[String(log?.tag || '').trim()] || ''
}

export function buildEventLabelMap(): Record<string, string> {
  const map: Record<string, string> = {}
  for (const e of LOG_EVENTS) if (e.value) map[e.value] = e.label
  for (const [alias, real] of Object.entries(EVENT_ALIASES)) {
    if (!map[alias]) map[alias] = map[real] || real
  }
  return map
}

// 日志的模块路径标签（一级/二级），与筛选分类保持一致
export function getModulePath(log: any): string {
  const module = getLogModule(log)
  const event = String(log?.meta?.event || '')
  const tag = String(log?.tag || '')
  // 二级（先判事件白名单，再判降级模块）
  for (const [key, events] of Object.entries(SUBMODULE_EVENTS)) {
    if (events.includes(event)) {
      const [parent = '', child = ''] = key.split(':')
      return `${moduleLabel(parent)} / ${submoduleLabel(child)}`
    }
  }
  for (const [key, mod] of Object.entries(SUBMODULE_BY_MODULE)) {
    if (module === mod || tag === SUBMODULE_BY_TAG[key]) {
      const [parent = '', child = ''] = key.split(':')
      return `${moduleLabel(parent)} / ${submoduleLabel(child)}`
    }
  }
  if (module && MODULE_LABELS[module]) return MODULE_LABELS[module]
  if (event.startsWith('ranch_') || tag === '牧场') return '牧场'
  if (tag === '系统' || tag === '错误') return '系统'
  return '农场'
}

function moduleLabel(value: string): string {
  return LOG_MODULES.find(m => m.value === value)?.label || MODULE_LABELS[value] || value
}
function submoduleLabel(value: string): string {
  for (const list of Object.values(SUBMODULES_BY_PARENT)) {
    const found = list.find(s => s.value === value)
    if (found) return found.label
  }
  return value
}
