import type { NotificationTypes } from '../config/notification-types';
import type { RanchAutomationConfig } from '../config/ranch-automation';
export {};
export type PlantingStrategy =
  | 'preferred'
  | 'level'
  | 'max_exp'
  | 'max_fert_exp'
  | 'max_profit'
  | 'max_fert_profit'
  | 'bag_priority'
  | 'bag_smart';

// bag_smart 自带“背包与商店比较、剩余回退 max_exp”逻辑，不能作为第二优先回退项。
export type BagSeedFallbackStrategy = Exclude<PlantingStrategy, 'bag_priority' | 'bag_smart'>;

export type FertilizerMode = 'both' | 'normal' | 'organic' | 'smart' | 'none' | 'normal_ripen' | 'organic_ripen';

export type FertilizerLandType = 'blue-crystal' | 'purple-gold' | 'gold' | 'black' | 'red' | 'normal';

export interface AutomationConfig extends RanchAutomationConfig {
  farm: boolean;
  farm_harvest_tiangong: boolean;
  farm_push: boolean;
  land_upgrade: boolean;
  friend: boolean;
  friend_auto_accept: boolean;
  friend_help_exp_limit: boolean;
  friend_steal: boolean;
  friend_help: boolean;
  friend_bad: boolean;
  friend_help_protect_dog_ignore_exp_limit: boolean;
  /** 自动给白名单好友投放农场级道具（小兔子 / 发疯大葱 / 烟花桶）；默认关闭。 */
  friend_item_auto_place: boolean;
  /**
   * 好友互动自动化（密友玩法）：领取密友互动 / 等级提升奖励，并对选定好友放农场级互动道具。
   * 默认关闭；即便开启，放道具也只对 close_friend_auto_gids 里显式勾选的好友执行，不遍历全部好友。
   */
  close_friend_auto_enabled: boolean;
  /** 密友自动执行间隔（分钟，5-1440，默认 30）。 */
  close_friend_auto_interval_minutes: number;
  /** 是否自动放互动道具，默认开。 */
  close_friend_auto_place_item: boolean;
  /** 是否自动领取密友奖励，默认开。 */
  close_friend_auto_claim_reward: boolean;
  /** 允许自动放道具的目标好友 GID 白名单。 */
  close_friend_auto_gids: number[];
  task: boolean;
  /**
   * 主线/成长任务链（含客户端上报类 cond_type 15/25 补齐）；与每日任务 `task` 分开控制。
   * 默认开，关掉只影响成长链，不影响每日/活跃任务。
   */
  growth_task: boolean;
  fertilizer_gift: boolean;
  fertilizer_buy_organic: boolean;
  fertilizer_buy_normal: boolean;
  mystery_shop_auto_buy: boolean;
  mystery_shop_allow_gold: boolean;
  mystery_shop_allow_coupon: boolean;
  mystery_shop_allow_gold_bean: boolean;
  mystery_shop_allow_diamond: boolean;
  mystery_shop_arrival_notify: boolean;
  mystery_shop_purchase_notify: boolean;
  /** 稀有商店：每日自动购买当前 4 格货架里可负担的稀有种子，默认关闭。不做看广告刷新换架。 */
  rare_shop_auto_buy: boolean;
  /** 稀有商店自动购买是否允许花金币，默认允许。 */
  rare_shop_allow_gold: boolean;
  /** 稀有商店自动购买是否允许花钻石，默认关闭（保守）。 */
  rare_shop_allow_diamond: boolean;
  /** 只买「还能推进超变图鉴」的稀有种子：货架种子能变异出未解锁的超变果实时才买，默认关闭。 */
  rare_shop_only_locked_mutant_illustrated: boolean;
  /** 稀有商店自动购买成功后是否推送提醒，默认关闭。 */
  rare_shop_purchase_notify: boolean;
  /** 节令自动答题 + 自动领取：只答题库有可靠答案的题，默认关闭。 */
  solar_terms_auto_answer: boolean;
  sell: boolean;
  fertilizer: FertilizerMode;
  fertilizer_multi_season: boolean;
  fertilizer_land_types: FertilizerLandType[];
  fertilizer_smart_seconds: number;
  skip_own_weed_bug: boolean;
  /**
   * 独立定时巡检自家农场场上生效中的普通互动道具（青蛙/小兔子/发疯大葱）与地块级道具（黄金虫/足球/乌云）。
   * 不消耗背包库存，每 10 分钟检查一次，静默时段不运行；默认关闭，由用户主动开启。
   */
  farm_auto_clean_interaction_items: boolean;
  /**
   * 独立定时巡检自家农场场上生效中的烟花（6001/6002）并点燃。
   * 与普通互动道具清理分别控制；默认关闭，由用户主动开启。
   */
  farm_auto_ignite_fireworks: boolean;
  /**
  /**
   * 巡田自动务农时跳过清理农场里已放置的互动道具（烟花桶 / 小兔子 / 发疯大葱）。
   * 关掉后一键务农会连带清掉，道具留不到农场主手动点燃；但同种道具同时在场上限为 1，
   * 不清理就无法继续放置。手动「一键务农」不受该开关影响。
   */
  /** 宠物旅行自动化主开关；关闭时所有旅行写动作都不排程。 */
  travel_auto_enabled: boolean;
  travel_auto_claim_letter: boolean;
  travel_auto_claim_settle: boolean;
  travel_auto_claim_pass: boolean;
  /** 出行初始道具（见面礼）：空请求、服务端幂等，重复调用不会重复发奖。 */
  travel_auto_claim_initial: boolean;
  /**
   * 自动出发（自己带行囊出游，单人 PlaceItem）。默认开；显式关闭后不主动自己出发，
   * 只保留对白名单同游邀请的接受（需同时开启 travel_auto_accept_invite 并勾选好友）。
   * 总开关 travel_auto_enabled 仍决定整条旅行自动化是否排程。
   */
  travel_auto_start_trip: boolean;
  travel_auto_buy_food: boolean;
  /** 库存不足目标份数时允许用来买食物的货币：默认只开金币。 */
  travel_auto_buy_allow_gold: boolean;
  travel_auto_buy_allow_coupon: boolean;
  travel_auto_buy_allow_diamond: boolean;
  travel_auto_guard_swap: boolean;
  /** 自动出行宠物犬优先顺序（狗 id 数组；空数组=按旅行加点降序，同分按 id 降序）。 */
  travel_auto_dog_priority: string[];
  /** 自动出发时每次携带的食物份数（1~9，默认 1；实际不超过所选食物的 placeMax 与可买/库存上限）。 */
  travel_auto_food_count: number;
  /** 自动出发时每次携带的玩具份数（0~9，默认 1；0 表示不带玩具，实际不超过食物份数与库存）。 */
  travel_auto_toy_count: number;
  /** 自动收取好友赠来的明信片（重复卡会由服务端折成碎片，一并收下） */
  travel_auto_claim_card: boolean;
  /** 自动领取四川图鉴（卡册）进度达标但还没领的档位奖励 */
  travel_auto_claim_book_progress: boolean;
  /** 自动激活文创藏品（0→1 星，只激活不升星） */
  travel_auto_activate_collection: boolean;
  /** 自动邀请同游：只在出发后 60 分钟窗口内、且只邀请白名单里的好友 */
  travel_auto_invite: boolean;
  /** 自动接受同游邀请：只接受白名单里的好友，自己已在旅行中时不接受 */
  travel_auto_accept_invite: boolean;
  /** 自动邀请白名单（好友 uid；空列表=一个都不邀请，不是「全部」） */
  travel_auto_invite_uids: string[];
  /** 自动接受白名单（好友 uid；空列表=一个都不接受） */
  travel_auto_accept_uids: string[];
  skip_auto_social_cleanup: boolean;
  show_manual_fertilizer: boolean;
  /** 藏品总评分达标后自动领取对应档位的评分奖励（一次打包领取所有达标档） */
  travel_auto_claim_collection_score: boolean;
  /** 宠物看护：看护时长不足目标天数时自动买狗粮并喂食 */
  pet_auto_feed: boolean;
  /** 目标看护天数（1~30，默认 3） */
  pet_auto_feed_target_days: number;
  /** 允许自动用点券买狗粮（默认关闭，钻石永不自动花） */
  pet_auto_feed_use_coupon: boolean;
  /** 琼酿换万金：每日自动领取黑布林种子 */
  qingmei_auto_claim_seed: boolean;
  /** 琼酿换万金：自动酿造并分享出售 */
  qingmei_auto_brew_sell: boolean;
  /** 琼酿换万金：自动用点券购买特惠商城的每日限购黑布林礼包（默认关闭） */
  qingmei_auto_buy_coupon: boolean;
  /** 琼酿换万金：自动用钻石购买特惠商城的永久限购黑布林礼包（默认关闭） */
  qingmei_auto_buy_diamond: boolean;
  /** 雪乡围炉：每日自动领取商城 1065「雪乡分享有礼」的免费祈愿券（不消耗货币） */
  snow_wish_auto_claim_ticket: boolean;
  /** 雪乡围炉：有福同享自动上报分享、领每日快乐值与达标档位奖励（不消耗货币） */
  snow_wish_auto_share_reward: boolean;
  /** 雪乡围炉：攒够 10 张祈愿券时自动单抽（真实消耗祈愿券，默认关闭） */
  snow_wish_auto_wish: boolean;
  /** 餐厅：自动领取离线收益（走 ProcessOrders 入账，默认关闭） */
  restaurant_auto_claim_offline: boolean;
  /** 餐厅：模拟顾客落座（已下线，方案 A 只靠离线结算；保留键只为兼容旧配置，worker 不再读取） */
  restaurant_auto_seat_customers: boolean;
  /** 餐厅：自动结算到点订单（唯一真正落金币/经验的入口，默认关闭） */
  restaurant_auto_process_orders: boolean;
    /** 餐厅：自动全部补货（消耗食材，默认关闭） */
    restaurant_auto_restock: boolean;
    /**
     * 餐厅：补货阈值百分比（0-99，默认 0）。
     * 0 = 不满就补（旧行为）；N = 仅当槽位 剩余/容量*100 <= N 时才补（补货量仍补满到容量）。
     */
    restaurant_restock_threshold_percent: number;
  /** 餐厅：每日分享礼包（share_id=204，奖励 80041:1 外卖道具，默认关闭） */
  restaurant_auto_daily_share: boolean;
  /** 餐厅：自动清垃圾拿奖励（默认关闭） */
  restaurant_auto_clean_trash: boolean;
  /** 餐厅：自动领工资（默认关闭） */
  restaurant_auto_claim_wage: boolean;
  /** 餐厅：自动研发新菜（每轮最多开一道，按配方扣美食金币，需先试配时自动试配，默认关闭） */
  restaurant_auto_research: boolean;
  /** 餐厅：自动上架新菜（研发学会后自动补空槽位，或替换更弱的同类型菜，默认关闭） */
  restaurant_auto_list_dish: boolean;
  /** 餐厅：策略换菜（按选菜策略对主餐/配餐各换一个售价最低的已售罄槽，默认关闭） */
  restaurant_auto_select_dish: boolean;
  /** 餐厅：选菜策略（level / exp / profit / preferred，默认 level） */
  restaurant_dish_strategy: string;
  /** 餐厅：指定菜品不可用时的备选策略（level / exp / profit / none，默认 none） */
  restaurant_fallback_strategy: string;
  /** 餐厅：指定主菜 dishId（0 = 不调整） */
  restaurant_main_dish: number;
  /** 餐厅：指定配餐 dishId（0 = 不调整） */
  restaurant_side_dish: number;
  /** 餐厅：给指定好友送装饰花（每轮最多 3 束，亲密度满额跳过，默认关闭） */
  restaurant_auto_gift_decor: boolean;
  /** 餐厅：送花好友 gid 白名单（≤100；空数组 = 一个都不送，绝不退化成送全部好友） */
  restaurant_decor_gift_gids: string[];
  /** 餐厅：偷学 — 到点自动召回结算学分（默认关闭） */
  restaurant_auto_study_recall: boolean;
  /** 餐厅：偷学 — 自动补交学费把 pending 学分落账（真实支出，默认关闭） */
  restaurant_auto_study_tuition: boolean;
  /** 餐厅：偷学 — 自动曝光偷学者（社交动作，默认关闭） */
  restaurant_auto_study_expose: boolean;
  /** 餐厅：偷学 — 自动派学（挑好友的菜去学，默认关闭） */
  restaurant_auto_study_dispatch: boolean;
  /** 餐厅：自动雇佣（按特长品阶与岗位对口挑最优候选人，默认关闭） */
  restaurant_auto_hire: boolean;
  /** 餐厅：自动雇佣要招的岗位（1=厨师 2=服务员 3=保安，默认三岗全招） */
  restaurant_hire_roles: number[];
  /** 餐厅：自动雇佣的雇佣时长档（6 / 12 / 24 小时，默认 6） */
  restaurant_hire_hours: number;
  /** 餐厅：自动雇佣的单次工资上限（美食金币，0 = 不限） */
  restaurant_hire_limit: number;
  /** 餐厅：自动雇佣是否允许雇好友（source=2，默认关闭） */
  restaurant_hire_friend: boolean;
  /**
   * 餐厅：偷学 — 极速偷师（跨好友择优 + 学完准点唤醒，默认关闭）。
   * 打开后派学扫描上限 4→8、按等级/熟练度/学费择优，并在最早结束时间准点唤醒巡查。
   */
  restaurant_auto_study_fast: boolean;
  /** 餐厅：自动领餐厅成长任务（500001+ 那条链，只碰餐厅 id 段，默认开） */
  restaurant_auto_task_growth: boolean;
  /** 餐厅：自动领餐厅每日任务（600001–600003 三条，默认开） */
  restaurant_auto_task_daily: boolean;
  /** 餐厅：巡查间隔下限（分钟，1–60），与上限组成每轮随机区间 */
  restaurant_check_minutes: number;
  /** 餐厅：巡查间隔上限（分钟，1–60）；等于下限即固定间隔 */
  restaurant_check_max_minutes: number;
}

export interface IntervalConfig {
  farm: number;
  farmMin: number;
  farmMax: number;
  friendMin: number;
  friendMax: number;
  helpMin: number;
  helpMax: number;
  stealMin: number;
  stealMax: number;
  [key: string]: number;
}

export interface QuietHoursConfig {
  enabled: boolean;
  start: string;
  end: string;
  continueFarm: boolean;
}

export interface AccountConfig {
  automation: AutomationConfig;
  plantingStrategy: PlantingStrategy;
  preferredSeedId: number;
  intervals: IntervalConfig;
  friendQuietHours: QuietHoursConfig;
  knownFriendGids: number[];
  knownFriendGidSyncCooldownSec: number;
  friendsListCacheTtlSec: number;
  friendBlacklist: number[];
  /** 自动投放道具的目标好友白名单（gid）；为空时该自动化不动作。 */
  friendItemAutoPlaceGids: number[];
  /** 自动投放的农场级道具 id；为空时退化为「全部可投放好友的农场级道具」，通常应显式指定。 */
  friendItemAutoPlaceItemIds: number[];
  /** 自动投放扫描间隔（分钟，1-1440，默认 30）。 */
  friendItemAutoPlaceIntervalMinutes: number;
  ranchFriendBlacklist: number[];
  plantBlacklist: number[];
  stealDelaySeconds: number;
  plantOrderRandom: boolean;
  plantDelaySeconds: number;
  fertilizerBuyOrganicCount: number;
  fertilizerBuyOrganicThresholdHours: number;
  fertilizerBuyNormalCount: number;
  fertilizerBuyNormalThresholdHours: number;
  fertilizerBuyCheckIntervalMinutes: number;
  /** 每天检查邮箱奖励的时间（0-23 点，默认 10 点）；到点后每天只触发一次。 */
  emailClaimHour: number;
  bagSeedPriority: number[];
  /** 是否为明确排在前面的多格背包种子保留尚未连成布局的空地。 */
  bagSeedMultiLandReservationEnabled: boolean;
  /** seedId -> 允许种植的土地类型。缺 key 视为不限制。 */
  bagSeedLandTypes: Record<string, FertilizerLandType[]>;
  bagSeedFallbackStrategy: BagSeedFallbackStrategy;
  autoAcceptFriendMinLevel: number;
  autoAcceptRequireOwnLevel: boolean;
  autoAcceptHarvestStealEnabled: boolean;
  autoAcceptHarvestStealHarvest: number;
  autoAcceptHarvestStealSteal: number;
}

export interface OfflineReminderChannel {
  channel: string;
  enabled: boolean;
  endpoint: string;
  token: string;
  secret: string;
}

export interface OfflineReminder {
  notificationTypes: NotificationTypes;
  channels: OfflineReminderChannel[];
  channel: string;
  endpoint: string;
  token: string;
  secret: string;
  title: string;
  msg: string;
  offlineDeleteSec: number;
}

export interface UIConfig {
  theme: 'light' | 'dark';
}

export interface LoginSettings {
  wechatQrLogin: boolean;
  qqQrLogin: boolean;
  napCatEndpoint: string;
  napCatSignature: string;
}

export interface DeviceInfo {
  os: string;
  clientVersion: string;
  sysSoftware: string;
  network: string;
  memory: string;
  deviceId: string;
  userAgent: string;
}

export interface SystemConfig {
  serverUrl: string;
  clientVersion: string;
  clientVersionUpdatedAt?: number;
  wxClientVersion: string;
  wxClientVersionUpdatedAt?: number;
  platform: string;
  os: string;
  timeZone: string;
  deviceInfo: DeviceInfo;
}

export interface GlobalConfig {
  accountConfigs: Record<string, AccountConfig>;
  defaultAccountConfig: AccountConfig;
  ui: UIConfig;
  loginSettings: LoginSettings;
  offlineReminder: OfflineReminder;
  systemConfig: SystemConfig | null;
}
