import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

type RanchFeedStage = 'any' | 'longest' | 'to_production' | 'near_harvest' | 'stage_within' | 'stage_after'
type RanchFeedWindowMode = 'minutes' | 'stage_ratio'

export interface AutomationConfig {
  ranch_harvest?: boolean
  ranch_produce?: boolean
  ranch_buy?: boolean
  ranch_upgrade?: boolean
  ranch_activate_shed?: boolean
  ranch_sell?: boolean
  ranch_market_organic?: boolean
  ranch_market_organic_poop?: boolean
  ranch_market_organic_pinecone?: boolean
  /** 集市「牧场好物」货架：松果换金券。 */
  ranch_market_pinecone_gold?: boolean
  ranch_grass?: boolean
  ranch_grass_buy?: boolean
  ranch_grass_threshold_percent?: number
  ranch_fill_cans?: boolean
  ranch_feed_normal?: boolean
  ranch_feed_normal_stage?: RanchFeedStage
  /** 普通罐头「距目标阶段 N 分钟内」的目标阶段：2 成长期 / 3 生产期 / 4 成熟期 / 5 可收获。 */
  ranch_feed_normal_goal_stage?: number
  /** 窗口口径：minutes 固定分钟 / stage_ratio 按当前阶段时长占比。 */
  ranch_feed_normal_window_mode?: RanchFeedWindowMode
  ranch_feed_normal_window_minutes?: number
  /** 占比模式下生效：100 = 整个阶段，50 = 阶段一半。 */
  ranch_feed_normal_window_percent?: number
  ranch_feed_organic?: boolean
  ranch_feed_organic_stage?: RanchFeedStage
  ranch_feed_organic_goal_stage?: number
  ranch_feed_organic_window_mode?: RanchFeedWindowMode
  ranch_feed_organic_window_minutes?: number
  ranch_feed_organic_window_percent?: number
  ranch_clean?: boolean
  // 培育所自动培育、闪耀动物自动放置与自动领取掉落礼包。
  ranch_lab_auto?: boolean
  ranch_decor_place?: boolean
  ranch_decor_gift?: boolean
  ranch_stroke?: boolean
  ranch_friend_steal?: boolean
  ranch_friend_produce?: boolean
  ranch_friend_clean?: boolean
  ranch_friend_mosquito?: boolean
  ranch_task?: boolean
  ranch_illustrated?: boolean
  ranch_share?: boolean
  ranch_daily_benefit?: boolean
  /** 巡查间隔下限（分钟）；与 ranch_check_max_minutes 组成每次随机的区间 */
  ranch_check_minutes?: number
  /** 巡查间隔上限（分钟）；等于下限时是固定间隔 */
  ranch_check_max_minutes?: number
  ranch_strategy?: string
  ranch_bag_fallback?: string
  ranch_coop_animal?: number
  ranch_shed_animal?: number
  ranch_coop_cub_priority?: number[]
  ranch_shed_cub_priority?: number[]
  farm?: boolean
  farm_harvest_tiangong?: boolean
  farm_push?: boolean
  land_upgrade?: boolean
  friend?: boolean
  friend_auto_accept?: boolean
  task?: boolean
  /** 主线/成长任务链自动领取（含客户端上报类任务补齐），与每日任务分开控制。 */
  growth_task?: boolean
  sell?: boolean
  fertilizer?: string
  fertilizer_multi_season?: boolean
  fertilizer_land_types?: string[]
  fertilizer_smart_seconds?: number
  friend_steal?: boolean
  friend_help?: boolean
  friend_bad?: boolean
  friend_help_exp_limit?: boolean
  friend_help_protect_dog_ignore_exp_limit?: boolean
  /** 自动给白名单好友投放农场级道具；默认关闭。 */
  friend_item_auto_place?: boolean
  /** 密友互动自动化：自动领取密友奖励 + 给选定好友放道具；默认关闭。 */
  close_friend_auto_enabled?: boolean
  /** 密友自动执行间隔（分钟，5–1440）。 */
  close_friend_auto_interval_minutes?: number
  /** 自动给选定好友放农场级互动道具。 */
  close_friend_auto_place_item?: boolean
  /** 自动领取密友互动 / 等级提升奖励。 */
  close_friend_auto_claim_reward?: boolean
  /** 密友自动放道具的目标好友 GID 白名单。 */
  close_friend_auto_gids?: number[]
  fertilizer_gift?: boolean
  fertilizer_buy_organic?: boolean
  fertilizer_buy_normal?: boolean
  mystery_shop_auto_buy?: boolean
  mystery_shop_allow_gold?: boolean
  mystery_shop_allow_coupon?: boolean
  mystery_shop_allow_gold_bean?: boolean
  mystery_shop_allow_diamond?: boolean
  mystery_shop_arrival_notify?: boolean
  mystery_shop_purchase_notify?: boolean
  /** 稀有商店：每日自动购买当前货架可负担的稀有种子；默认关闭。不做看广告刷新换架。 */
  rare_shop_auto_buy?: boolean
  /** 稀有商店自动购买允许金币，默认允许。 */
  rare_shop_allow_gold?: boolean
  /** 稀有商店自动购买允许钻石，默认关闭。 */
  rare_shop_allow_diamond?: boolean
  /** 只买能推进超变图鉴的稀有种子（按未解锁果实过滤），默认关闭。 */
  rare_shop_only_locked_mutant_illustrated?: boolean
  /** 稀有商店自动购买成功后推送提醒，默认关闭。 */
  rare_shop_purchase_notify?: boolean
  /** 节令自动答题 + 自动领取：只答题库有可靠答案的题，默认关闭。 */
  solar_terms_auto_answer?: boolean
  skip_own_weed_bug?: boolean
  /** 川蜀纪行 · 宠物旅行：主开关默认关，子开关在活动期内按粒度生效。 */
  travel_auto_enabled?: boolean
  travel_auto_claim_letter?: boolean
  travel_auto_claim_settle?: boolean
  travel_auto_claim_pass?: boolean
  travel_auto_start_trip?: boolean
  /** 宠物旅行自动出行宠物犬优先顺序（dog_id 数组；空数组=按旅行加点降序） */
  travel_auto_dog_priority?: string[]
  /** 自动出发每次携带的食物份数（1~9，默认 1） */
  travel_auto_food_count?: number
  /** 自动出发每次携带的玩具份数（0~9，默认 1；0 表示不带玩具） */
  travel_auto_toy_count?: number
  travel_auto_buy_food?: boolean
  travel_auto_buy_allow_gold?: boolean
  travel_auto_buy_allow_coupon?: boolean
  travel_auto_buy_allow_diamond?: boolean
  travel_auto_guard_swap?: boolean
  /** 明信片社交：重复卡自动收；邀请/接受只对白名单好友生效，空列表=一个都不做。 */
  travel_auto_claim_initial?: boolean
  travel_auto_claim_card?: boolean
  /** 自动领取图鉴进度达标档位 / 自动激活 0 星文创藏品 */
  travel_auto_claim_book_progress?: boolean
  travel_auto_activate_collection?: boolean
  travel_auto_invite?: boolean
  travel_auto_accept_invite?: boolean
  travel_auto_invite_uids?: string[]
  travel_auto_accept_uids?: string[]
  /** 巡田自动务农时跳过清理已放置的互动道具（烟花桶等），留给农场主手动点燃；默认关闭。 */
  skip_auto_social_cleanup?: boolean
  /** 独立定时清理自家农场普通互动道具（不含烟花）。 */
  farm_auto_clean_interaction_items?: boolean
  /** 独立定时点燃自家农场烟花（6001/6002）。 */
  farm_auto_ignite_fireworks?: boolean
  show_manual_fertilizer?: boolean
  travel_auto_claim_collection_score?: boolean
  pet_auto_feed?: boolean
  pet_auto_feed_target_days?: number
  pet_auto_feed_use_coupon?: boolean
  qingmei_auto_claim_seed?: boolean
  qingmei_auto_brew_sell?: boolean
  /** 琼酿换万金：自动用点券买特惠商城每日限购黑布林礼包 */
  qingmei_auto_buy_coupon?: boolean
  /** 琼酿换万金：自动用钻石买特惠商城永久限购黑布林礼包 */
  qingmei_auto_buy_diamond?: boolean
  /** 雪乡围炉：每日领商城 1065 免费祈愿券 */
  snow_wish_auto_claim_ticket?: boolean
  /** 雪乡围炉：有福同享自动分享/领每日快乐值/领档位奖励 */
  snow_wish_auto_share_reward?: boolean
  /** 雪乡围炉：攒够 10 张券自动单抽（真实消耗券，默认关闭） */
  snow_wish_auto_wish?: boolean
  /** 餐厅：自动领离线收益 */
  restaurant_auto_claim_offline?: boolean
  /** 餐厅：自动领每日分享礼包（每天一次，先上报分享再领奖；默认关闭） */
  restaurant_auto_daily_share?: boolean
  /** 餐厅：自动给指定好友送餐厅鲜花（花材来自店内库存；默认关闭） */
  restaurant_auto_gift_decor?: boolean
  /** 餐厅送花目标好友 GID 名单（最多 100 个；后端 restaurantDecorGiftGids() 会去重、丢非法值） */
  restaurant_decor_gift_gids?: string[]
  /** 餐厅：自动结算到点订单 */
  restaurant_auto_process_orders?: boolean
  /** 餐厅：自动全部补货 */
  restaurant_auto_restock?: boolean
  /** 餐厅：自动清垃圾 */
  restaurant_auto_clean_trash?: boolean
  /** 餐厅：自动领工资 */
  restaurant_auto_claim_wage?: boolean
  /** 餐厅：自动研发新菜（每轮最多开一道，按配方扣美食金币） */
  restaurant_auto_research?: boolean
  /** 餐厅：自动上架新菜（已学会未上架的菜补空槽位或替换更弱的同类型菜） */
  restaurant_auto_list_dish?: boolean
  /** 餐厅：策略换菜（按选菜策略换主餐/配餐售价最低的已售罄槽，旧菜有库存先等售完） */
  restaurant_auto_select_dish?: boolean
  /** 餐厅：选菜策略（level / exp / profit / preferred） */
  restaurant_dish_strategy?: string
  /** 餐厅：指定菜品不可用时的备选策略（level / exp / profit / none） */
  restaurant_fallback_strategy?: string
  /** 餐厅：指定主菜 dishId（0 = 不调整） */
  restaurant_main_dish?: number
  /** 餐厅：指定配餐 dishId（0 = 不调整） */
  restaurant_side_dish?: number
  /** 餐厅偷学：自动召回（到点结算学分） */
  restaurant_auto_study_recall?: boolean
  /** 餐厅偷学：自动交学费（落账 pending 学分） */
  restaurant_auto_study_tuition?: boolean
  /** 餐厅偷学：自动曝光偷学者 */
  restaurant_auto_study_expose?: boolean
  /** 餐厅偷学：自动派学（挑已知好友的菜去学，会花学费） */
  restaurant_auto_study_dispatch?: boolean
  /** 餐厅偷学：极速偷师（跨好友择优 + 学完准点唤醒；需同时打开自动派学） */
  restaurant_auto_study_fast?: boolean
  /** 餐厅自动雇佣（F-23）：按空缺岗位 + 候选特长增益 + 岗位对口挑单次最优，默认关 */
  restaurant_auto_hire?: boolean
  /** 自动雇佣：招什么岗位（多选，1=厨师 2=服务员 3=保安，默认 [1,2,3]） */
  restaurant_hire_roles?: number[]
  /** 自动雇佣：雇佣时长档位（6/12/24 小时，默认 6） */
  restaurant_hire_hours?: number
  /** 自动雇佣：单次工资上限（美食金币，0=不限，默认 0） */
  restaurant_hire_limit?: number
  /** 自动雇佣：是否允许雇好友（source=2，按 gid 认人，默认关） */
  restaurant_hire_friend?: boolean
  /** 餐厅：巡查间隔下限（分钟，1–60），与上限组成每轮随机区间 */
  restaurant_check_minutes?: number
  /** 餐厅：巡查间隔上限（分钟，1–60）；等于下限即固定间隔 */
  restaurant_check_max_minutes?: number
  /** 餐厅：自动补货阈值百分比（0–99）；0=不满就补，N=库存占比≤N%才补 */
  restaurant_restock_threshold_percent?: number
}

export interface IntervalsConfig {
  farm?: number
  friend?: number
  farmMin?: number
  farmMax?: number
  friendMin?: number
  friendMax?: number
  helpMin?: number
  helpMax?: number
  stealMin?: number
  stealMax?: number
}

export interface FriendQuietHoursConfig {
  enabled?: boolean
  start?: string
  end?: string
  continueFarm?: boolean
}

export interface PushChannelOption {
  label: string
  value: string
  docUrl: string
}

export const PUSH_CHANNEL_OPTIONS: PushChannelOption[] = [
  { label: 'Webhook(自定义接口)', value: 'webhook', docUrl: '' },
  { label: 'Qmsg 酱', value: 'qmsg', docUrl: 'https://qmsg.zendee.cn/' },
  { label: 'Server 酱', value: 'serverchan', docUrl: 'https://sct.ftqq.com/' },
  { label: 'Push Plus', value: 'pushplus', docUrl: 'https://www.pushplus.plus/' },
  { label: 'Push Plus Hxtrip', value: 'pushplushxtrip', docUrl: 'https://pushplus.hxtrip.com/' },
  { label: '钉钉', value: 'dingtalk', docUrl: 'https://open.dingtalk.com/document/orgapp/customize-robot-security-settings' },
  { label: '企业微信', value: 'wecom', docUrl: 'https://guole.fun/posts/626/' },
  { label: 'Bark', value: 'bark', docUrl: 'https://github.com/Finb/Bark' },
  { label: 'Go-cqhttp', value: 'gocqhttp', docUrl: 'https://docs.go-cqhttp.org/api/' },
  { label: 'OneBot', value: 'onebot', docUrl: 'https://docs.go-cqhttp.org/api/' },
  { label: 'Atri', value: 'atri', docUrl: 'https://blog.tianli0.top/' },
  { label: 'PushDeer', value: 'pushdeer', docUrl: 'https://www.pushdeer.com/' },
  { label: 'iGot', value: 'igot', docUrl: 'https://push.hellyw.com/' },
  { label: 'Telegram', value: 'telegram', docUrl: 'https://core.telegram.org/bots' },
  { label: '飞书', value: 'feishu', docUrl: 'https://www.feishu.cn/hc/zh-CN/articles/360024984973' },
  { label: 'IFTTT', value: 'ifttt', docUrl: 'https://ifttt.com/maker_webhooks' },
  { label: '企业微信群机器人', value: 'wecombot', docUrl: 'https://developer.work.weixin.qq.com/document/path/91770' },
  { label: 'Discord', value: 'discord', docUrl: 'https://discord.com/developers/docs/resources/webhook#execute-webhook' },
  { label: 'WxPusher', value: 'wxpusher', docUrl: 'https://wxpusher.zjiecode.com/docs/#/' },
  { label: 'MeoW', value: 'meow', docUrl: 'https://www.chuckfang.com/MeoW/api_doc.html' },
]

export interface OfflineChannelConfig {
  channel: string
  enabled: boolean
  endpoint: string
  token: string
  secret: string
}

export type PushChannelChange = Pick<OfflineChannelConfig, 'channel' | 'enabled'> & Partial<OfflineChannelConfig>

export interface OfflineConfig {
  notificationTypes?: {
    offline: boolean
    mysteryArrival: boolean
    mysteryPurchase: boolean
  }
  channel: string
  endpoint: string
  token: string
  secret: string
  channels: OfflineChannelConfig[]
  title: string
  msg: string
  offlineDeleteSec: number
}

const VALID_PUSH_CHANNELS = new Set(PUSH_CHANNEL_OPTIONS.map(item => item.value))

export function getPushChannelLabel(channel: string): string {
  const key = String(channel || '').trim().toLowerCase()
  return PUSH_CHANNEL_OPTIONS.find(item => item.value === key)?.label || key || '未知渠道'
}

export function getPushChannelDocUrl(channel: string): string {
  const key = String(channel || '').trim().toLowerCase()
  return PUSH_CHANNEL_OPTIONS.find(item => item.value === key)?.docUrl || ''
}

export function isPushChannelConfigured(input?: Partial<OfflineChannelConfig>): boolean {
  if (!input)
    return false
  const channel = String(input.channel || '').trim().toLowerCase()
  if (!VALID_PUSH_CHANNELS.has(channel))
    return false
  const endpoint = String(input.endpoint || '').trim()
  const token = String(input.token || '').trim()
  if (channel === 'webhook')
    return endpoint.length > 0
  if (channel === 'dingtalk')
    return endpoint.length > 0 || token.length > 0
  return token.length > 0
}

export function validateDingTalkWebhook(endpointInput: string): string {
  const endpoint = String(endpointInput || '').trim()
  if (!endpoint)
    return '请填写钉钉机器人设置页提供的完整 Webhook 地址'
  try {
    const url = new URL(endpoint)
    const isOfficialWebhook = url.protocol === 'https:'
      && url.hostname.toLowerCase() === 'oapi.dingtalk.com'
      && url.pathname === '/robot/send'
      && !!url.searchParams.get('access_token')
    if (!isOfficialWebhook)
      return '钉钉 Webhook 地址格式不正确，请从群机器人设置页重新复制'
  }
  catch {
    return '钉钉 Webhook 地址格式不正确，请从群机器人设置页重新复制'
  }
  return ''
}

export function normalizeChannelEntry(raw: Partial<OfflineChannelConfig> | null | undefined): OfflineChannelConfig | null {
  if (!raw || typeof raw !== 'object')
    return null
  const channel = String(raw.channel || '').trim().toLowerCase()
  if (!VALID_PUSH_CHANNELS.has(channel))
    return null
  let endpoint = String(raw.endpoint || '').trim()
  let token = String(raw.token || '').trim()
  const secret = String(raw.secret || '').trim()

  if (channel === 'dingtalk') {
    if (!endpoint && token) {
      endpoint = /^https?:\/\//i.test(token)
        ? token
        : `https://oapi.dingtalk.com/robot/send?access_token=${encodeURIComponent(token)}`
    }
    token = ''
  }

  const configured = isPushChannelConfigured({ channel, endpoint, token })
  if (!configured && !endpoint && !token && !secret)
    return null

  return {
    channel,
    enabled: raw.enabled === true && configured,
    endpoint,
    token,
    secret,
  }
}

export function normalizeOfflineConfig(config?: Partial<OfflineConfig>): OfflineConfig {
  const rawChannel = String(config?.channel || 'webhook').trim().toLowerCase()
  let channel = VALID_PUSH_CHANNELS.has(rawChannel) ? rawChannel : 'webhook'
  let endpoint = String(config?.endpoint ?? '').trim()
  let token = String(config?.token ?? '').trim()
  let secret = String(config?.secret ?? '').trim()

  const hasExplicitChannels = Array.isArray(config?.channels)
  const channels: OfflineChannelConfig[] = []
  if (hasExplicitChannels) {
    const map = new Map<string, OfflineChannelConfig>()
    for (const item of config!.channels!) {
      const normalized = normalizeChannelEntry(item)
      if (!normalized)
        continue
      if (map.has(normalized.channel))
        map.delete(normalized.channel)
      map.set(normalized.channel, normalized)
    }
    channels.push(...map.values())
  }
  else {
    const migrated = normalizeChannelEntry({ channel, endpoint, token, secret, enabled: true })
    if (migrated && isPushChannelConfigured(migrated))
      channels.push(migrated)
  }

  const primary = channels.find(c => c.enabled)
  if (primary) {
    channel = primary.channel
    endpoint = primary.endpoint
    token = primary.token
    secret = primary.secret
  }
  else if (hasExplicitChannels) {
    channel = 'webhook'
    endpoint = ''
    token = ''
    secret = ''
  }

  const parsedDeleteSec = Number.parseInt(String(config?.offlineDeleteSec ?? 0), 10)
  return {
    channel,
    endpoint,
    token,
    secret,
    channels,
    notificationTypes: config?.notificationTypes ? { ...config.notificationTypes } : undefined,
    title: typeof config?.title === 'string' ? config.title : '账号下线提醒',
    msg: typeof config?.msg === 'string' ? config.msg : '账号下线',
    offlineDeleteSec: Number.isFinite(parsedDeleteSec) && parsedDeleteSec >= 0 ? parsedDeleteSec : 0,
  }
}

export interface UIConfig {
  theme?: string
}

export interface SettingsState {
  plantingStrategy: string
  preferredSeedId: number
  bagSeedPriority: number[]
  bagSeedMultiLandReservationEnabled: boolean
  bagSeedLandTypes: Record<string, string[]>
  bagSeedFallbackStrategy: string
  intervals: IntervalsConfig
  friendQuietHours: FriendQuietHoursConfig
  automation: AutomationConfig
  ui: UIConfig
  offlineReminder: OfflineConfig
  stealDelaySeconds: number
  plantOrderRandom: boolean
  plantDelaySeconds: number
  fertilizerBuyOrganicCount: number
  fertilizerBuyOrganicThresholdHours: number
  fertilizerBuyNormalCount: number
  fertilizerBuyNormalThresholdHours: number
  fertilizerBuyCheckIntervalMinutes: number
  emailClaimHour: number
  autoAcceptFriendMinLevel: number
  autoAcceptRequireOwnLevel: boolean
  autoAcceptHarvestStealEnabled: boolean
  autoAcceptHarvestStealHarvest: number
  autoAcceptHarvestStealSteal: number
  friendItemAutoPlaceGids: number[]
  friendItemAutoPlaceItemIds: number[]
  friendItemAutoPlaceIntervalMinutes: number
}

type SaveableSettingsKey
  = | 'plantingStrategy'
    | 'preferredSeedId'
    | 'bagSeedPriority'
    | 'bagSeedMultiLandReservationEnabled'
    | 'bagSeedLandTypes'
    | 'bagSeedFallbackStrategy'
    | 'intervals'
    | 'friendQuietHours'
    | 'automation'
    | 'stealDelaySeconds'
    | 'plantOrderRandom'
    | 'plantDelaySeconds'
    | 'fertilizerBuyOrganicCount'
    | 'fertilizerBuyOrganicThresholdHours'
    | 'fertilizerBuyNormalCount'
    | 'fertilizerBuyNormalThresholdHours'
    | 'fertilizerBuyCheckIntervalMinutes'
    | 'emailClaimHour'
    | 'autoAcceptFriendMinLevel'
    | 'autoAcceptRequireOwnLevel'
    | 'autoAcceptHarvestStealEnabled'
    | 'autoAcceptHarvestStealHarvest'
    | 'autoAcceptHarvestStealSteal'
    | 'friendItemAutoPlaceGids'
    | 'friendItemAutoPlaceItemIds'
    | 'friendItemAutoPlaceIntervalMinutes'

export type SettingsSavePayload = Partial<Pick<SettingsState, SaveableSettingsKey>>

const SAVEABLE_SETTINGS_KEYS: SaveableSettingsKey[] = [
  'plantingStrategy',
  'preferredSeedId',
  'bagSeedPriority',
  'bagSeedMultiLandReservationEnabled',
  'bagSeedLandTypes',
  'bagSeedFallbackStrategy',
  'intervals',
  'friendQuietHours',
  'automation',
  'stealDelaySeconds',
  'plantOrderRandom',
  'plantDelaySeconds',
  'fertilizerBuyOrganicCount',
  'fertilizerBuyOrganicThresholdHours',
  'fertilizerBuyNormalCount',
  'fertilizerBuyNormalThresholdHours',
  'fertilizerBuyCheckIntervalMinutes',
  'emailClaimHour',
  'autoAcceptFriendMinLevel',
  'autoAcceptRequireOwnLevel',
  'autoAcceptHarvestStealEnabled',
  'autoAcceptHarvestStealHarvest',
  'autoAcceptHarvestStealSteal',
  'friendItemAutoPlaceGids',
  'friendItemAutoPlaceItemIds',
  'friendItemAutoPlaceIntervalMinutes',
]

function createDefaultSettings(): SettingsState {
  return {
    plantingStrategy: 'max_exp',
    preferredSeedId: 0,
    bagSeedPriority: [],
    bagSeedMultiLandReservationEnabled: false,
    bagSeedLandTypes: {},
    bagSeedFallbackStrategy: 'level',
    intervals: {},
    friendQuietHours: { enabled: false, start: '23:00', end: '07:00', continueFarm: true },
    automation: {},
    ui: {},
    offlineReminder: normalizeOfflineConfig(),
    stealDelaySeconds: 0,
    plantOrderRandom: false,
    plantDelaySeconds: 0,
    fertilizerBuyOrganicCount: 10,
    fertilizerBuyOrganicThresholdHours: 10,
    fertilizerBuyNormalCount: 10,
    fertilizerBuyNormalThresholdHours: 10,
    fertilizerBuyCheckIntervalMinutes: 30,
    emailClaimHour: 10,
    autoAcceptFriendMinLevel: 0,
    autoAcceptRequireOwnLevel: false,
    autoAcceptHarvestStealEnabled: true,
    autoAcceptHarvestStealHarvest: 8,
    autoAcceptHarvestStealSteal: 1,
    friendItemAutoPlaceGids: [],
    friendItemAutoPlaceItemIds: [],
    friendItemAutoPlaceIntervalMinutes: 30,
  }
}

function cloneValue<T>(value: T): T {
  if (value === undefined || value === null)
    return value
  return JSON.parse(JSON.stringify(value))
}

export const useSettingStore = defineStore('setting', () => {
  const settings = ref<SettingsState>(createDefaultSettings())
  const supportsPushChannels = ref<boolean | null>(null)
  const loading = ref(false)
  const loadedAccountId = ref('')
  let pendingRequests = 0
  let fetchRevision = 0
  let latestRequestedAccountId = ''

  function beginRequest() {
    pendingRequests++
    loading.value = true
  }

  function endRequest() {
    pendingRequests = Math.max(0, pendingRequests - 1)
    loading.value = pendingRequests > 0
  }

  function applyFetchedSettings(data: any) {
    supportsPushChannels.value = Array.isArray(data.offlineReminder?.channels)
    const defaults = createDefaultSettings()
    settings.value = {
      plantingStrategy: data.strategy || defaults.plantingStrategy,
      preferredSeedId: data.preferredSeed || defaults.preferredSeedId,
      bagSeedPriority: cloneValue(data.bagSeedPriority ?? defaults.bagSeedPriority),
      bagSeedMultiLandReservationEnabled: data.bagSeedMultiLandReservationEnabled ?? defaults.bagSeedMultiLandReservationEnabled,
      bagSeedLandTypes: cloneValue(data.bagSeedLandTypes ?? defaults.bagSeedLandTypes),
      bagSeedFallbackStrategy: data.bagSeedFallbackStrategy ?? defaults.bagSeedFallbackStrategy,
      intervals: cloneValue(data.intervals || defaults.intervals),
      friendQuietHours: {
        ...defaults.friendQuietHours,
        ...(cloneValue(data.friendQuietHours) || {}),
      },
      automation: cloneValue(data.automation || defaults.automation),
      ui: cloneValue(data.ui || defaults.ui),
      offlineReminder: normalizeOfflineConfig(data.offlineReminder),
      stealDelaySeconds: data.stealDelaySeconds ?? defaults.stealDelaySeconds,
      plantOrderRandom: data.plantOrderRandom ?? defaults.plantOrderRandom,
      plantDelaySeconds: data.plantDelaySeconds ?? defaults.plantDelaySeconds,
      fertilizerBuyOrganicCount: data.fertilizerBuyOrganicCount ?? defaults.fertilizerBuyOrganicCount,
      fertilizerBuyOrganicThresholdHours: data.fertilizerBuyOrganicThresholdHours ?? defaults.fertilizerBuyOrganicThresholdHours,
      fertilizerBuyNormalCount: data.fertilizerBuyNormalCount ?? defaults.fertilizerBuyNormalCount,
      fertilizerBuyNormalThresholdHours: data.fertilizerBuyNormalThresholdHours ?? defaults.fertilizerBuyNormalThresholdHours,
      fertilizerBuyCheckIntervalMinutes: data.fertilizerBuyCheckIntervalMinutes ?? defaults.fertilizerBuyCheckIntervalMinutes,
      emailClaimHour: data.emailClaimHour ?? defaults.emailClaimHour,
      autoAcceptFriendMinLevel: data.autoAcceptFriendMinLevel ?? defaults.autoAcceptFriendMinLevel,
      autoAcceptRequireOwnLevel: data.autoAcceptRequireOwnLevel ?? defaults.autoAcceptRequireOwnLevel,
      autoAcceptHarvestStealEnabled: data.autoAcceptHarvestStealEnabled ?? defaults.autoAcceptHarvestStealEnabled,
      autoAcceptHarvestStealHarvest: data.autoAcceptHarvestStealHarvest ?? defaults.autoAcceptHarvestStealHarvest,
      autoAcceptHarvestStealSteal: data.autoAcceptHarvestStealSteal ?? defaults.autoAcceptHarvestStealSteal,
      friendItemAutoPlaceGids: cloneValue(data.friendItemAutoPlaceGids ?? defaults.friendItemAutoPlaceGids),
      friendItemAutoPlaceItemIds: cloneValue(data.friendItemAutoPlaceItemIds ?? defaults.friendItemAutoPlaceItemIds),
      friendItemAutoPlaceIntervalMinutes: data.friendItemAutoPlaceIntervalMinutes ?? defaults.friendItemAutoPlaceIntervalMinutes,
    }
  }

  function applySavedSettings(payload: SettingsSavePayload, data: any) {
    const normalized = data && typeof data === 'object' ? data : {}
    for (const key of SAVEABLE_SETTINGS_KEYS) {
      if (Object.prototype.hasOwnProperty.call(payload, key))
        (settings.value as any)[key] = cloneValue(payload[key])
      if (Object.prototype.hasOwnProperty.call(normalized, key))
        (settings.value as any)[key] = cloneValue(normalized[key])
    }

    if (normalized.strategy !== undefined)
      settings.value.plantingStrategy = normalized.strategy || 'max_exp'
    if (normalized.preferredSeed !== undefined)
      settings.value.preferredSeedId = normalized.preferredSeed || 0
  }

  async function fetchSettings(accountId: string) {
    const requestRevision = ++fetchRevision
    latestRequestedAccountId = accountId
    loadedAccountId.value = ''
    beginRequest()
    try {
      const { data } = await api.get('/api/settings', {
        headers: { 'x-account-id': accountId },
      })
      if (requestRevision !== fetchRevision)
        return false
      if (data && data.ok && data.data) {
        applyFetchedSettings(data.data)
        loadedAccountId.value = accountId
        return true
      }
      return false
    }
    finally {
      endRequest()
    }
  }

  async function saveSettings(accountId: string, newSettings: SettingsSavePayload) {
    if (!accountId)
      return { ok: false, error: '未选择账号' }

    const payload: SettingsSavePayload = {}
    for (const key of SAVEABLE_SETTINGS_KEYS) {
      if (Object.prototype.hasOwnProperty.call(newSettings, key))
        (payload as any)[key] = cloneValue(newSettings[key])
    }

    if (Object.keys(payload).length === 0)
      return { ok: false, error: '没有需要保存的设置' }

    beginRequest()
    try {
      const { data } = await api.post('/api/settings/save', payload, {
        headers: { 'x-account-id': accountId },
        timeout: 15000,
      })
      if (!data?.ok) {
        if (data?.saved && (!latestRequestedAccountId || latestRequestedAccountId === accountId)) {
          loadedAccountId.value = accountId
          applySavedSettings(payload, data.data)
        }
        return {
          ok: false,
          saved: !!data?.saved,
          unconfirmed: !!data?.unconfirmed,
          data: data?.data,
          error: getApiErrorMessage(data, '保存失败'),
        }
      }

      if (!latestRequestedAccountId || latestRequestedAccountId === accountId) {
        loadedAccountId.value = accountId
        applySavedSettings(payload, data.data)
      }
      return { ok: true, data: data.data }
    }
    catch (error: any) {
      return { ok: false, error: getApiErrorMessage(error, '保存失败') }
    }
    finally {
      endRequest()
    }
  }

  async function saveOfflineConfig(config: Partial<OfflineConfig> & { enabled?: boolean }) {
    beginRequest()
    try {
      let payload = cloneValue(config)
      if (supportsPushChannels.value === false && config.enabled !== undefined) {
        const { channel = 'webhook', endpoint = '', token = '', secret = '' } = config
        payload = config.enabled ? { channel, endpoint, token, secret } : { channel: 'webhook', endpoint: '', token: '', secret: '' }
      }
      const { data } = await api.post('/api/settings/offline-reminder', payload)
      if (data && data.ok) {
        supportsPushChannels.value = Array.isArray(data.data?.channels)
        settings.value.offlineReminder = normalizeOfflineConfig(data.data)
        return { ok: true }
      }
      return { ok: false, error: '保存失败' }
    }
    catch (error: any) {
      return { ok: false, error: error?.response?.data?.error || error?.message || '保存失败' }
    }
    finally {
      endRequest()
    }
  }

  return { settings, loading, loadedAccountId, supportsPushChannels, fetchSettings, saveSettings, saveOfflineConfig }
})
