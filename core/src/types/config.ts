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
  | 'bag_priority';

export type BagSeedFallbackStrategy = Exclude<PlantingStrategy, 'bag_priority'>;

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
   * 巡田自动务农时跳过清理农场里已放置的互动道具（烟花桶 / 小兔子 / 发疯大葱）。
   * 关掉后一键务农会连带清掉，道具留不到农场主手动点燃；但同种道具同时在场上限为 1，
   * 不清理就无法继续放置。手动「一键务农」不受该开关影响。
   */
  skip_auto_social_cleanup: boolean;
  show_manual_fertilizer: boolean;
  // 以薯换福：领种子 / 分享 / 自动按好友收购价卖薯，数值项控制比价频率与分摊风险。
  yishu_claim_seed: boolean;
  yishu_share: boolean;
  yishu_auto_sell: boolean;
  /** 小铺收购提成（好友把蜜薯卖进你的铺子产生）到账后自动领。 */
  yishu_claim_commission: boolean;
  /** 好友铺子当天都收满时，把剩下的卖给自己铺子（不浪费已收获的蜜薯）。 */
  yishu_sell_fallback_own: boolean;
  /** 每次比价扫描的好友数量上限，好友越多单轮读请求越多。 */
  yishu_scan_friend_limit: number;
  /** 两次比价之间的最小间隔（分钟），间隔内复用上一轮结果。 */
  yishu_scan_interval_minutes: number;
  /** 背包蜜薯达到该数量才进入比价卖薯。 */
  yishu_sell_min_count: number;
  /**
   * 到点之后才开始卖薯（"HH:MM"，空串 = 不限）。
   * 不做精准卡点：过了这个时刻，之后每一轮自动任务（10 分钟）都会按原逻辑卖。
   * 卖太早好友还没暴击、价格排后面；卖太晚高价铺子的额度又可能被别人吃满。
   */
  yishu_sell_after_time: string;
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
