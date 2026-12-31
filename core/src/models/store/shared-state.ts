import type { AccountConfig, AutomationConfig, BagSeedFallbackStrategy, FertilizerLandType, FertilizerMode, GlobalConfig, IntervalConfig, LoginSettings, OfflineReminder, PlantingStrategy, QuietHoursConfig } from '../../types/config';
import { normalizeNotificationTypes } from '../../config/notification-types';
import { PUSHOO_CHANNELS } from '../../config/push-channels';
export {};

const { DEFAULT_TIME_ZONE, normalizeTimeZone, resolveClientVersion } = require('../../config/config');
const { getDataFile, ensureDataDir } = require('../../config/runtime-paths');
const { createConfigStorage } = require('./config-storage');
const { storageError } = require('../../services/json-db');
const { parseHourOfDay } = require('../../utils/hour-of-day');
const { RANCH_AUTOMATION_DEFAULTS, normalizeRanchSetting, migrateRanchMarketAutomation } = require('../../config/ranch-automation');
const { normalizeRestaurantSetting, restaurantDecorGiftGids, restaurantHireRoles, restaurantHireHours, restaurantHireLimit } = require('../../config/restaurant-automation');
const { normalizeTravelSwitches } = require('../../config/travel-activity-window');
const { normalizeTravelDogPriority } = require('../../config/travel-dog-priority');
const { normalizeTravelFoodCount, normalizeTravelToyCount } = require('../../config/travel-carry');
const { normalizeQingMeiSwitches } = require('../../config/qingmei-activity-window');
const { normalizeSnowWishSwitches } = require('../../config/snow-wish-activity-window');

const STORE_FILE: string = getDataFile('store.json');
const ACCOUNTS_FILE: string = getDataFile('accounts.json');
const configStorage = createConfigStorage(STORE_FILE);
const KNOWN_FRIEND_GIDS_DIR: string = getDataFile('known_friend_gids');
// 以薯换福的「好友铺子分享标识」按 gid 一文件存放：每个账号进程只写自己那一个，
// 别的账号进程只读，避免多进程同时改同一个 JSON 互相覆盖。
const YISHU_SHARE_KEYS_DIR: string = getDataFile('yishu_share_keys');

const ALLOWED_PLANTING_STRATEGIES: PlantingStrategy[] = ['preferred', 'level', 'max_exp', 'max_fert_exp', 'max_profit', 'max_fert_profit', 'bag_priority', 'bag_smart'];
const ALLOWED_BAG_SEED_FALLBACK_STRATEGIES: BagSeedFallbackStrategy[] = ALLOWED_PLANTING_STRATEGIES.filter((s): s is BagSeedFallbackStrategy => s !== 'bag_priority' && s !== 'bag_smart');
const DEFAULT_FERTILIZER_LAND_TYPES: FertilizerLandType[] = ['purple-gold', 'gold', 'black', 'red', 'normal'];
const FERTILIZER_MODES = new Set<FertilizerMode>(['both', 'normal', 'organic', 'smart', 'none', 'normal_ripen', 'organic_ripen']);
const ALL_FERTILIZER_LAND_TYPES: FertilizerLandType[] = ['blue-crystal', ...DEFAULT_FERTILIZER_LAND_TYPES];
const FERTILIZER_LAND_TYPE_SET: Set<string> = new Set(ALL_FERTILIZER_LAND_TYPES);
const INTERVAL_MAX_SEC: number = 86400;
const DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC: number = 300;
const DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC: number = 60;
let systemConfigMigrated: boolean = false;
let accountFallbackConfig: AccountConfig;

const DEFAULT_OFFLINE_REMINDER: OfflineReminder = {
    notificationTypes: normalizeNotificationTypes(),
    channels: [],
    channel: 'webhook',
    endpoint: '',
    token: '',
    secret: '',
    title: '账号下线提醒',
    msg: '账号下线',
    offlineDeleteSec: 0,
};

const DEFAULT_LOGIN_SETTINGS: LoginSettings = {
    wechatQrLogin: true,
    qqQrLogin: false,
    napCatEndpoint: '',
    napCatSignature: '',
};

const DEFAULT_ACCOUNT_CONFIG: AccountConfig = {
    automation: {
        ...RANCH_AUTOMATION_DEFAULTS,
        farm: true,
        farm_harvest_tiangong: true,
        farm_push: true,
        land_upgrade: true,
        friend: true,
        friend_auto_accept: true,
        friend_help_exp_limit: true,
        friend_steal: true,
        friend_help: true,
        friend_bad: true,
        friend_help_protect_dog_ignore_exp_limit: true,
        friend_item_auto_place: false,
        // 密友互动自动化：默认关闭；开启后也只对显式勾选的好友放道具。
        close_friend_auto_enabled: false,
        close_friend_auto_interval_minutes: 30,
        close_friend_auto_place_item: true,
        close_friend_auto_claim_reward: true,
        close_friend_auto_gids: [],
        task: true,
        /** 主线/成长任务链（含客户端上报类 cond_type 15/25 补齐）；与每日任务分开控制。 */
        growth_task: true,
        fertilizer_gift: false,
        fertilizer_buy_organic: false,
        fertilizer_buy_normal: false,
        mystery_shop_auto_buy: false,
        mystery_shop_allow_gold: true,
        mystery_shop_allow_coupon: false,
        mystery_shop_allow_gold_bean: false,
        mystery_shop_allow_diamond: false,
        mystery_shop_arrival_notify: false,
        mystery_shop_purchase_notify: false,
        // 稀有商店自动化：会花真实货币的动作，保守默认全部关闭；
        // 允许金币是「开关已开」后的口径，钻石必须显式打开。
        rare_shop_auto_buy: false,
        rare_shop_allow_gold: true,
        rare_shop_allow_diamond: false,
        // 只买能推进超变图鉴的稀有种子：默认关闭，开启后才按图鉴未解锁果实过滤。
        rare_shop_only_locked_mutant_illustrated: false,
        rare_shop_purchase_notify: false,
        // 节令答题每天一次机会、答错当天作废，默认关闭，由用户主动开启。
        solar_terms_auto_answer: false,
        sell: true,
        fertilizer: 'none',
        fertilizer_multi_season: true,
        fertilizer_land_types: [...DEFAULT_FERTILIZER_LAND_TYPES],
        fertilizer_smart_seconds: 300,
        skip_own_weed_bug: true,
        // 宠物旅行是限时活动的写动作，主开关默认关；子开关保持可用，开启主开关后即可按粒度调整。
        travel_auto_enabled: false,
        travel_auto_claim_letter: true,
        travel_auto_claim_settle: true,
        travel_auto_claim_pass: true,
        travel_auto_start_trip: true,
        travel_auto_buy_food: true,
        travel_auto_buy_allow_gold: true,
        travel_auto_buy_allow_coupon: false,
        travel_auto_buy_allow_diamond: false,
        travel_auto_guard_swap: true,
        /** 自动出行宠物犬优先顺序（狗 id 数组；空数组=按旅行加点降序） */
        travel_auto_dog_priority: [] as string[],
        /** 自动出发每次携带的食物份数（默认 1，1~9） */
        travel_auto_food_count: 1,
        /** 自动出发每次携带的玩具份数（默认 1，0~9，0 表示不带玩具） */
        travel_auto_toy_count: 1,
        // 明信片初始道具与好友赠卡自动收下；同游邀请/接受默认关，必须先填白名单。
        travel_auto_claim_initial: true,
        travel_auto_claim_card: true,
        /** 图鉴进度达标就自动领取对应档位奖励（幂等，已领的不会重复发） */
        travel_auto_claim_book_progress: true,
        /** 文创藏品收集到后自动激活（0→1 星，只激活不额外升星） */
        travel_auto_activate_collection: true,
        travel_auto_invite: false,
        travel_auto_accept_invite: false,
        travel_auto_invite_uids: [] as string[],
        travel_auto_accept_uids: [] as string[],
        // 默认跟随一键务农清理：点燃烟花能拿经验，留着反而挡住下一次放置。
        skip_auto_social_cleanup: false,
        // 独立 10 分钟巡检自动清理自家互动道具与点燃烟花：默认关，由用户主动开启。
        farm_auto_clean_interaction_items: false,
        farm_auto_ignite_fireworks: false,
        show_manual_fertilizer: true,
        /** 藏品评分达标后自动领取档位奖励（一次打包领所有达标档） */
        travel_auto_claim_collection_score: true,
        // 宠物看护：看护剩余时长不足目标天数时自动买狗粮并喂食；默认只花金币，点券需另开开关，钻石永不自动花。
        pet_auto_feed: true,
        pet_auto_feed_target_days: 3,
        pet_auto_feed_use_coupon: false,
        /** 琼酿换万金：每日自动领取黑布林种子 */
        qingmei_auto_claim_seed: true,
        /** 琼酿换万金：自动酿造并分享出售 */
        qingmei_auto_brew_sell: true,
        /** 琼酿换万金：自动用点券买特惠商城每日限购黑布林礼包（涉及付费货币，默认关） */
        qingmei_auto_buy_coupon: false,
        /** 琼酿换万金：自动用钻石买特惠商城永久限购黑布林礼包（涉及付费货币，默认关） */
        qingmei_auto_buy_diamond: false,
        /** 雪乡围炉：每日领免费祈愿券（商城 1065，0 元，不消耗货币） */
        snow_wish_auto_claim_ticket: true,
        /** 雪乡围炉：有福同享分享/每日快乐值/档位奖励（免费动作） */
        snow_wish_auto_share_reward: true,
        /** 雪乡围炉：攒够 10 张券自动单抽（真实消耗券，默认关） */
        snow_wish_auto_wish: false,
        /** 餐厅：每日分享礼包（share_id=204，奖励 80041:1 外卖道具，默认关） */
        restaurant_auto_daily_share: false,
        /** 餐厅：领离线收益（真实入账，默认关） */
        restaurant_auto_claim_offline: false,
        /**
         * 餐厅：模拟顾客落座（往服务端上报 PlaceOrder，在座订单与收入的来源，默认关）。
         * 旧值曾是 true，但 auto.ts 的 isRestaurantAutomationEnabled 是「任一开关为 true 即开」，
         * 于是每个账号默认就在跑餐厅巡查并真的上报 PlaceOrder —— 与餐厅「真实经济玩法、全部开关
         * 默认关、由用户自己开」的口径冲突（F-01 裁定改为 false）。
         */
        restaurant_auto_seat_customers: false,
        /** 餐厅：结算到点订单（真实落金币/经验，默认关） */
        restaurant_auto_process_orders: false,
        /** 餐厅：全部补货（消耗食材，默认关） */
        restaurant_auto_restock: false,
        /** 餐厅：清垃圾（默认关） */
        restaurant_auto_clean_trash: false,
        /** 餐厅：领工资（默认关） */
        restaurant_auto_claim_wage: false,
        /** 餐厅：自动研发新菜（每轮最多开一道；按配方扣美食金币，需先试配时自动试配，默认关） */
        restaurant_auto_research: false,
        /** 餐厅：自动上架新菜（研发学会后自动补空槽位，或替换更弱的同类型菜，默认关） */
        restaurant_auto_list_dish: false,
        /** 餐厅：策略换菜（按选菜策略换主餐/配餐各一个售价最低的已售罄槽，默认关） */
        restaurant_auto_select_dish: false,
        /** 餐厅：选菜策略（level 解锁等级 / exp 经验 / profit 利润 / preferred 指定菜品，默认 level） */
        restaurant_dish_strategy: 'level',
        /** 餐厅：指定菜品不可用时的备选策略（level / exp / profit / none=保留当前槽位，默认 none） */
        restaurant_fallback_strategy: 'none',
        /** 餐厅：指定主菜 dishId（0 = 不调整） */
        restaurant_main_dish: 0,
        /** 餐厅：指定配餐 dishId（0 = 不调整） */
        restaurant_side_dish: 0,
        /** 餐厅：给指定好友送装饰花（每轮最多 3 束，亲密度满额跳过，默认关） */
        restaurant_auto_gift_decor: false,
        /** 餐厅：送花好友 gid 白名单（≤100；空数组 = 一个都不送，绝不退化成送全部好友） */
        restaurant_decor_gift_gids: [] as string[],
        /** 餐厅：偷学 — 到点召回结算学分（默认关） */
        restaurant_auto_study_recall: false,
        /** 餐厅：偷学 — 补交学费把 pending 学分落账（真实支出，默认关） */
        restaurant_auto_study_tuition: false,
        /** 餐厅：偷学 — 曝光偷学者（社交动作，默认关） */
        restaurant_auto_study_expose: false,
        /** 餐厅：偷学 — 自动派学（挑好友的菜去学，默认关） */
        restaurant_auto_study_dispatch: false,
        /** 餐厅：偷学 — 极速偷师（跨好友择优 + 学完准点唤醒，默认关） */
        restaurant_auto_study_fast: false,
        /** 餐厅：自动雇佣（按特长品阶与岗位对口挑最优候选人，默认关） */
        restaurant_auto_hire: false,
        /** 餐厅：自动雇佣要招的岗位（1=厨师 2=服务员 3=保安，默认三岗全招） */
        restaurant_hire_roles: [1, 2, 3] as number[],
        /** 餐厅：自动雇佣的雇佣时长档（6 / 12 / 24 小时，默认 6） */
        restaurant_hire_hours: 6,
        /** 餐厅：自动雇佣的单次工资上限（美食金币，0 = 不限） */
        restaurant_hire_limit: 0,
        /** 餐厅：自动雇佣是否允许雇好友（source=2，默认关） */
        restaurant_hire_friend: false,
        /** 餐厅：自动领餐厅成长任务（500001+ 那条链，只碰餐厅 id 段，默认开） */
        restaurant_auto_task_growth: true,
        /** 餐厅：自动领餐厅每日任务（600001–600003 三条，默认开） */
        restaurant_auto_task_daily: true,
        /** 餐厅：巡查间隔下限（分钟），与上限组成每轮随机区间 */
        restaurant_check_minutes: 10,
        /** 餐厅：巡查间隔上限（分钟）；等于下限即固定间隔 */
        restaurant_check_max_minutes: 20,
        /** 餐厅：补货阈值百分比（0-99）。0 = 不满就补（旧行为），N = 仅当槽位剩余/容量*100 <= N 时才补 */
        restaurant_restock_threshold_percent: 0,
    },
    plantingStrategy: 'max_exp',
    preferredSeedId: 0,
    intervals: {
        farm: 2,
        farmMin: 20,
        farmMax: 25,
        friendMin: 20,
        friendMax: 25,
        helpMin: 20,
        helpMax: 25,
        stealMin: 20,
        stealMax: 25,
    },
    friendQuietHours: {
        enabled: false,
        start: '01:00',
        end: '07:30',
        continueFarm: true,
    },
    knownFriendGids: [],
    knownFriendGidSyncCooldownSec: DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    friendsListCacheTtlSec: DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
    friendBlacklist: [],
    friendItemAutoPlaceGids: [],
    friendItemAutoPlaceItemIds: [],
    friendItemAutoPlaceIntervalMinutes: 30,
    ranchFriendBlacklist: [],
    plantBlacklist: [
        20002,
        20003,
        20059,
        20065,
        20064,
        20060,
        20061,
    ],
    stealDelaySeconds: 1,
    plantOrderRandom: true,
    plantDelaySeconds: 2,
    fertilizerBuyOrganicCount: 1,
    fertilizerBuyOrganicThresholdHours: 10,
    fertilizerBuyNormalCount: 1,
    fertilizerBuyNormalThresholdHours: 10,
    fertilizerBuyCheckIntervalMinutes: 60,
    emailClaimHour: 10,
    bagSeedPriority: [],
    bagSeedMultiLandReservationEnabled: false,
    bagSeedLandTypes: {},
    bagSeedFallbackStrategy: 'level',
    autoAcceptFriendMinLevel: 0,
    autoAcceptRequireOwnLevel: false,
    autoAcceptHarvestStealEnabled: true,
    autoAcceptHarvestStealHarvest: 8,
    autoAcceptHarvestStealSteal: 1,
};

const ALLOWED_AUTOMATION_KEYS: Set<string> = new Set(Object.keys(DEFAULT_ACCOUNT_CONFIG.automation));

// ============ Normalization Helpers ============

function normalizeKnownFriendGids(input: unknown, fallback: number[] = []): number[] {
    const source: unknown[] = Array.isArray(input) ? input : fallback;
    const normalized: number[] = [];
    for (const item of source) {
        const value = Number.parseInt(item as string, 10);
        if (!Number.isFinite(value) || value <= 0) continue;
        if (normalized.includes(value)) continue;
        normalized.push(value);
    }
    return normalized;
}

function normalizeKnownFriendGidSyncCooldownSec(input: unknown, fallback: number = DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(30, Math.min(INTERVAL_MAX_SEC, base));
}

function normalizeFriendsListCacheTtlSec(input: unknown, fallback: number = DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(10, Math.min(INTERVAL_MAX_SEC, base));
}

function normalizeFriendItemAutoPlaceIntervalMinutes(input: unknown, fallback: number = DEFAULT_ACCOUNT_CONFIG.friendItemAutoPlaceIntervalMinutes): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(1, Math.min(1440, base));
}

function normalizeEmailClaimHour(input: unknown, fallback: number = DEFAULT_ACCOUNT_CONFIG.emailClaimHour): number {
    return parseHourOfDay(input) ?? parseHourOfDay(fallback) ?? DEFAULT_ACCOUNT_CONFIG.emailClaimHour;
}

function normalizeAutoAcceptFriendMinLevel(input: unknown, fallback: number = 0): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(0, Math.min(200, base));
}

function normalizeAutoAcceptHarvestStealHarvest(input: unknown, fallback: number = 8): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(0, Math.min(9999, base));
}

function normalizeAutoAcceptHarvestStealSteal(input: unknown, fallback: number = 1): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(1, Math.min(9999, base));
}

function normalizeBagSeedPriority(input: unknown): number[] {
    if (!Array.isArray(input)) return [];
    const normalized: number[] = [];
    for (const item of input) {
        const value = Number.parseInt(item as string, 10);
        if (!Number.isFinite(value) || value <= 0) continue;
        if (normalized.includes(value)) continue;
        normalized.push(value);
    }
    return normalized;
}

/**
 * seedId -> 允许的土地类型。缺 key、空数组、全类型三者等价于不限制，统一省略该 key。
 */
function normalizeBagSeedLandTypes(input: unknown): Record<string, FertilizerLandType[]> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    const normalized: Record<string, FertilizerLandType[]> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
        const seedId = Number.parseInt(key, 10);
        if (!Number.isFinite(seedId) || seedId <= 0) continue;
        if (!Array.isArray(value)) continue;
        const types: FertilizerLandType[] = [];
        for (const item of value) {
            const type = String(item || '').trim().toLowerCase();
            if (!FERTILIZER_LAND_TYPE_SET.has(type)) continue;
            if (types.includes(type as FertilizerLandType)) continue;
            types.push(type as FertilizerLandType);
        }
        if (types.length === 0 || types.length === ALL_FERTILIZER_LAND_TYPES.length) continue;
        normalized[String(seedId)] = types;
    }
    return normalized;
}

function normalizeBagSeedFallbackStrategy(input: unknown, fallback: BagSeedFallbackStrategy = 'level'): BagSeedFallbackStrategy {
    const strategy = String(input || '').trim();
    if (ALLOWED_BAG_SEED_FALLBACK_STRATEGIES.includes(strategy as BagSeedFallbackStrategy)) return strategy as BagSeedFallbackStrategy;
    return fallback;
}

function normalizeFertilizerLandTypes(input: unknown, fallback: FertilizerLandType[] = DEFAULT_FERTILIZER_LAND_TYPES): FertilizerLandType[] {
    const source: unknown[] = Array.isArray(input) ? input : fallback;
    const normalized: FertilizerLandType[] = [];
    for (const item of source) {
        const value = String(item || '').trim().toLowerCase();
        if (!FERTILIZER_LAND_TYPE_SET.has(value)) continue;
        if (normalized.includes(value as FertilizerLandType)) continue;
        normalized.push(value as FertilizerLandType);
    }
    return normalized;
}

function normalizeTimeString(v: unknown, fallback: string): string {
    const s = String(v || '').trim();
    const m = s.match(/^(\d{1,2}):(\d{1,2})$/);
    if (!m) return fallback;
    const hh = Math.max(0, Math.min(23, Number.parseInt(m[1], 10)));
    const mm = Math.max(0, Math.min(59, Number.parseInt(m[2], 10)));
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function normalizeIntervals(intervals: Partial<IntervalConfig> | undefined): IntervalConfig {
    const src = (intervals && typeof intervals === 'object') ? intervals : {} as Partial<IntervalConfig>;
    const toSec = (v: unknown, d: number): number => Math.max(1, Number.parseInt(v as string, 10) || d);
    const farm = toSec(src.farm, 2);

    let farmMin = toSec(src.farmMin, farm);
    let farmMax = toSec(src.farmMax, farm);
    if (farmMin > farmMax) [farmMin, farmMax] = [farmMax, farmMin];

    let helpMin = toSec(src.helpMin, 10);
    let helpMax = toSec(src.helpMax, 10);
    if (helpMin > helpMax) [helpMin, helpMax] = [helpMax, helpMin];

    let stealMin = toSec(src.stealMin, 10);
    let stealMax = toSec(src.stealMax, 10);
    if (stealMin > stealMax) [stealMin, stealMax] = [stealMax, stealMin];

    // 新配置使用统一好友任务间隔；旧账号自动取帮助/偷菜两组间隔中较快的一组。
    let friendMin = toSec(src.friendMin, Math.min(helpMin, stealMin));
    let friendMax = toSec(src.friendMax, Math.min(helpMax, stealMax));
    if (friendMin > friendMax) [friendMin, friendMax] = [friendMax, friendMin];

    return {
        ...src,
        farm,
        farmMin,
        farmMax,
        friendMin,
        friendMax,
        helpMin,
        helpMax,
        stealMin,
        stealMax,
    } as IntervalConfig;
}

function cloneAccountConfig(base: Partial<AccountConfig> = DEFAULT_ACCOUNT_CONFIG): AccountConfig {
    const srcAutomation = (base && base.automation && typeof base.automation === 'object')
        ? migrateRanchMarketAutomation(base.automation)
        : {} as Partial<AutomationConfig>;
    const automation: AutomationConfig = { ...DEFAULT_ACCOUNT_CONFIG.automation };
    for (const key of Object.keys(automation) as Array<keyof AutomationConfig>) {
        if (key === 'fertilizer_land_types') {
            automation[key] = normalizeFertilizerLandTypes(srcAutomation[key], DEFAULT_FERTILIZER_LAND_TYPES);
            continue;
        }
        if (key === 'ranch_coop_cub_priority' || key === 'ranch_shed_cub_priority') {
            automation[key] = [...(srcAutomation[key] ?? automation[key])];
            continue;
        }
        // 送花好友白名单是数组，必须走专用归一化并复制，避免各账号共享同一个引用。
        if (key === 'restaurant_decor_gift_gids') {
            automation[key] = restaurantDecorGiftGids(srcAutomation[key]);
            continue;
        }
        // 自动雇佣配置（F-23）：岗位是数组，必须走专用归一化并复制，避免各账号共享同一个引用；
        // 时长/工资上限是数值，同样不能被布尔兜底吃掉。
        if (key === 'restaurant_hire_roles') {
            automation[key] = restaurantHireRoles(srcAutomation[key]);
            continue;
        }
        if (key === 'restaurant_hire_hours') {
            automation[key] = restaurantHireHours(srcAutomation[key]);
            continue;
        }
        if (key === 'restaurant_hire_limit') {
            automation[key] = restaurantHireLimit(srcAutomation[key]);
            continue;
        }
        // 策略换菜（二期）：策略是字符串枚举、指定菜是数值 ID，不能被布尔兜底吃掉。
        if (key === 'restaurant_dish_strategy' || key === 'restaurant_fallback_strategy'
            || key === 'restaurant_main_dish' || key === 'restaurant_side_dish') {
            const fallback = (DEFAULT_ACCOUNT_CONFIG.automation as any)[key];
            try {
                (automation as any)[key] = srcAutomation[key] === undefined
                    ? fallback
                    : normalizeRestaurantSetting(key, srcAutomation[key]);
            } catch { (automation as any)[key] = fallback; }
            continue;
        }
        // 宠物犬出行顺序是数组，必须走专用归一化并复制，避免各账号共享同一个引用。
        if (key === 'travel_auto_dog_priority') {
            automation[key] = normalizeTravelDogPriority((srcAutomation as any)[key]);
            continue;
        }
        // 旅行携带份数是数值项，不能被布尔兜底吃掉，读旧配置时也一并归一化。
        if (key === 'travel_auto_food_count') {
            automation[key] = normalizeTravelFoodCount((srcAutomation as any)[key]);
            continue;
        }
        if (key === 'travel_auto_toy_count') {
            automation[key] = normalizeTravelToyCount((srcAutomation as any)[key]);
            continue;
        }
        if (srcAutomation[key] !== undefined) (automation as any)[key] = (srcAutomation as any)[key];
    }
    // 限时活动结束后把历史开关归一化为关闭，配置保存时写回，定时任务也不会再被拉起。
    normalizeTravelSwitches(automation as Record<string, any>);
    normalizeQingMeiSwitches(automation as Record<string, any>);
    normalizeSnowWishSwitches(automation as Record<string, any>);

    const rawBlacklist: number[] = Array.isArray(base.friendBlacklist) ? base.friendBlacklist : [];
    const rawRanchFriendBlacklist: number[] = Array.isArray(base.ranchFriendBlacklist) ? base.ranchFriendBlacklist : [];

    const knownFriendGids = normalizeKnownFriendGids(base.knownFriendGids);
    const knownFriendGidSyncCooldownSec = normalizeKnownFriendGidSyncCooldownSec(base.knownFriendGidSyncCooldownSec);
    const friendItemAutoPlaceGids = normalizeKnownFriendGids(base.friendItemAutoPlaceGids);
    const friendItemAutoPlaceItemIds = normalizeKnownFriendGids(base.friendItemAutoPlaceItemIds);
    const friendItemAutoPlaceIntervalMinutes = normalizeFriendItemAutoPlaceIntervalMinutes(base.friendItemAutoPlaceIntervalMinutes);
    const friendsListCacheTtlSec = normalizeFriendsListCacheTtlSec(base.friendsListCacheTtlSec);

    const rawPlantBlacklist: number[] = Array.isArray(base.plantBlacklist) ? base.plantBlacklist : [];

    return {
        ...DEFAULT_ACCOUNT_CONFIG,
        ...base,
        automation,
        intervals: { ...(base.intervals || DEFAULT_ACCOUNT_CONFIG.intervals) },
        friendQuietHours: { ...DEFAULT_ACCOUNT_CONFIG.friendQuietHours, ...(base.friendQuietHours || {}) },
        knownFriendGids,
        knownFriendGidSyncCooldownSec,
        friendsListCacheTtlSec,
        friendBlacklist: rawBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        friendItemAutoPlaceGids,
        friendItemAutoPlaceItemIds,
        friendItemAutoPlaceIntervalMinutes,
        ranchFriendBlacklist: rawRanchFriendBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        plantingStrategy: ALLOWED_PLANTING_STRATEGIES.includes(String(base.plantingStrategy || '') as PlantingStrategy)
            ? String(base.plantingStrategy) as PlantingStrategy
            : DEFAULT_ACCOUNT_CONFIG.plantingStrategy,
        preferredSeedId: Math.max(0, Number.parseInt(String(base.preferredSeedId), 10) || 0),
        plantBlacklist: rawPlantBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        stealDelaySeconds: Math.max(0, Math.min(300, Number(base.stealDelaySeconds) || 0)),
        plantOrderRandom: !!(base.plantOrderRandom),
        plantDelaySeconds: Math.max(0, Math.min(60, Number(base.plantDelaySeconds) || 0)),
        fertilizerBuyOrganicCount: Math.max(0, Math.min(10000, Number(base.fertilizerBuyOrganicCount) || 0)),
        fertilizerBuyOrganicThresholdHours: Math.max(0, Math.min(990, Number(base.fertilizerBuyOrganicThresholdHours) || 0)),
        fertilizerBuyNormalCount: Math.max(0, Math.min(10000, Number(base.fertilizerBuyNormalCount) || 0)),
        fertilizerBuyNormalThresholdHours: Math.max(0, Math.min(990, Number(base.fertilizerBuyNormalThresholdHours) || 0)),
        fertilizerBuyCheckIntervalMinutes: Math.max(1, Math.min(1440, Number(base.fertilizerBuyCheckIntervalMinutes) || 30)),
        emailClaimHour: normalizeEmailClaimHour(base.emailClaimHour, DEFAULT_ACCOUNT_CONFIG.emailClaimHour),
        bagSeedPriority: normalizeBagSeedPriority(base.bagSeedPriority),
        bagSeedMultiLandReservationEnabled: base.bagSeedMultiLandReservationEnabled !== undefined
            ? !!base.bagSeedMultiLandReservationEnabled
            : DEFAULT_ACCOUNT_CONFIG.bagSeedMultiLandReservationEnabled,
        bagSeedLandTypes: normalizeBagSeedLandTypes(base.bagSeedLandTypes),
        bagSeedFallbackStrategy: normalizeBagSeedFallbackStrategy(base.bagSeedFallbackStrategy),
        autoAcceptFriendMinLevel: normalizeAutoAcceptFriendMinLevel(base.autoAcceptFriendMinLevel, DEFAULT_ACCOUNT_CONFIG.autoAcceptFriendMinLevel),
        autoAcceptRequireOwnLevel: !!base.autoAcceptRequireOwnLevel,
        autoAcceptHarvestStealEnabled: base.autoAcceptHarvestStealEnabled !== undefined
            ? !!base.autoAcceptHarvestStealEnabled
            : DEFAULT_ACCOUNT_CONFIG.autoAcceptHarvestStealEnabled,
        autoAcceptHarvestStealHarvest: normalizeAutoAcceptHarvestStealHarvest(base.autoAcceptHarvestStealHarvest, DEFAULT_ACCOUNT_CONFIG.autoAcceptHarvestStealHarvest),
        autoAcceptHarvestStealSteal: normalizeAutoAcceptHarvestStealSteal(base.autoAcceptHarvestStealSteal, DEFAULT_ACCOUNT_CONFIG.autoAcceptHarvestStealSteal),
    };
}

function normalizeFertilizerMode(value: unknown, fallback: FertilizerMode): FertilizerMode {
    return FERTILIZER_MODES.has(value as FertilizerMode) ? value as FertilizerMode : fallback;
}

function normalizeAccountConfig(input: unknown, fallback: AccountConfig = accountFallbackConfig): AccountConfig {
    const src: Record<string, any> = (input && typeof input === 'object') ? input as Record<string, any> : {};
    const cfg = cloneAccountConfig(fallback || DEFAULT_ACCOUNT_CONFIG);

    if (src.automation && typeof src.automation === 'object') {
        // 旧账号同时关闭补栏与金券升级时保留手动解锁。
        if (src.automation.ranch_activate_shed === undefined && src.automation.ranch_upgrade === false && src.automation.ranch_buy === false) {
            cfg.automation.ranch_activate_shed = false;
        }
        for (const [k, v] of Object.entries(migrateRanchMarketAutomation(src.automation))) {
            if (!ALLOWED_AUTOMATION_KEYS.has(k)) continue;
            if (k === 'fertilizer') {
                cfg.automation.fertilizer = normalizeFertilizerMode(v, cfg.automation.fertilizer);
            } else if (k === 'fertilizer_land_types') {
                cfg.automation.fertilizer_land_types = normalizeFertilizerLandTypes(v, cfg.automation.fertilizer_land_types);
            } else if (k.startsWith('ranch_')) {
                (cfg.automation as any)[k] = normalizeRanchSetting(k, v);
            } else if (k === 'restaurant_check_minutes' || k === 'restaurant_check_max_minutes' || k === 'restaurant_restock_threshold_percent') {
                // 巡查间隔是数值，落布尔兜底会被写成 true；读到非法旧值就保留默认值。
                try {
                    (cfg.automation as any)[k] = normalizeRestaurantSetting(k, v);
                } catch { /* 回退默认值 */ }
            } else if (k === 'restaurant_decor_gift_gids') {
                // 送花好友白名单是数组，落布尔兜底会被写成 true。
                (cfg.automation as any)[k] = normalizeRestaurantSetting(k, v);
            } else if (k === 'restaurant_hire_roles' || k === 'restaurant_hire_hours' || k === 'restaurant_hire_limit') {
                // 自动雇佣：岗位是数组、时长/工资上限是数值，落布尔兜底会被写成 true。
                try {
                    (cfg.automation as any)[k] = normalizeRestaurantSetting(k, v);
                } catch { /* 回退默认值 */ }
            } else if (k === 'restaurant_dish_strategy' || k === 'restaurant_fallback_strategy'
                || k === 'restaurant_main_dish' || k === 'restaurant_side_dish') {
                // 策略换菜：字符串枚举 / 数值 ID，不能被布尔归一化写成 true/false。
                try {
                    (cfg.automation as any)[k] = normalizeRestaurantSetting(k, v);
                } catch { /* 回退默认值 */ }
            } else if (k === 'travel_auto_invite_uids' || k === 'travel_auto_accept_uids') {
                // 同游白名单是 uid 数组，不能被布尔归一化吃掉。
                (cfg.automation as any)[k] = Array.isArray(v)
                    ? [...new Set(v.map(uid => String(uid ?? '').trim()).filter(uid => /^[1-9]\d{4,19}$/.test(uid)))]
                    : [];
            } else if (k === 'travel_auto_dog_priority') {
                // 宠物犬优先顺序是数组项，不能被布尔归一化吃掉。
                (cfg.automation as any)[k] = normalizeTravelDogPriority(v);
            } else if (k === 'travel_auto_food_count') {
                // 旅行携带份数是数值项，不能被布尔归一化吃掉。
                (cfg.automation as any)[k] = normalizeTravelFoodCount(v);
            } else if (k === 'travel_auto_toy_count') {
                (cfg.automation as any)[k] = normalizeTravelToyCount(v);
            } else if (k === 'fertilizer_smart_seconds') {
                cfg.automation.fertilizer_smart_seconds = Math.max(30, Math.min(3600, Number(v) || 300));
            } else if (k === 'pet_auto_feed_target_days') {
                // 目标天数同样是数值，落布尔兜底会写成 true。
                const parsed = Math.floor(Number(v));
                cfg.automation.pet_auto_feed_target_days = Number.isFinite(parsed) && parsed > 0
                    ? Math.min(30, parsed)
                    : DEFAULT_ACCOUNT_CONFIG.automation.pet_auto_feed_target_days;
            } else {
                (cfg.automation as any)[k] = !!v;
            }
        }
    }

    if (src.plantingStrategy && ALLOWED_PLANTING_STRATEGIES.includes(src.plantingStrategy)) {
        cfg.plantingStrategy = src.plantingStrategy;
    }

    if (src.preferredSeedId !== undefined && src.preferredSeedId !== null) {
        cfg.preferredSeedId = Math.max(0, Number.parseInt(src.preferredSeedId, 10) || 0);
    }

    if (src.intervals && typeof src.intervals === 'object') {
        for (const [type, sec] of Object.entries(src.intervals)) {
            if (cfg.intervals[type] === undefined) continue;
            cfg.intervals[type] = Math.max(1, Number.parseInt(sec as string, 10) || cfg.intervals[type] || 1);
        }
        cfg.intervals = normalizeIntervals(cfg.intervals);
    } else {
        cfg.intervals = normalizeIntervals(cfg.intervals);
    }

    if (src.friendQuietHours && typeof src.friendQuietHours === 'object') {
        const old: Partial<QuietHoursConfig> = cfg.friendQuietHours || {};
        cfg.friendQuietHours = {
            enabled: src.friendQuietHours.enabled !== undefined ? !!src.friendQuietHours.enabled : !!old.enabled,
            start: normalizeTimeString(src.friendQuietHours.start, old.start || '23:00'),
            end: normalizeTimeString(src.friendQuietHours.end, old.end || '07:00'),
            continueFarm: src.friendQuietHours.continueFarm !== undefined
                ? !!src.friendQuietHours.continueFarm
                : (old.continueFarm !== undefined ? !!old.continueFarm : true),
        };
    }

    if (Array.isArray(src.friendBlacklist)) {
        cfg.friendBlacklist = src.friendBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (Array.isArray(src.ranchFriendBlacklist)) {
        cfg.ranchFriendBlacklist = src.ranchFriendBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (src.knownFriendGids !== undefined) {
        cfg.knownFriendGids = normalizeKnownFriendGids(src.knownFriendGids, cfg.knownFriendGids);
    }

    if (src.knownFriendGidSyncCooldownSec !== undefined) {
        cfg.knownFriendGidSyncCooldownSec = normalizeKnownFriendGidSyncCooldownSec(
            src.knownFriendGidSyncCooldownSec,
            cfg.knownFriendGidSyncCooldownSec,
        );
    }

    if (src.friendsListCacheTtlSec !== undefined) {
        cfg.friendsListCacheTtlSec = normalizeFriendsListCacheTtlSec(
            src.friendsListCacheTtlSec,
            cfg.friendsListCacheTtlSec,
        );
    }

    if (Array.isArray(src.plantBlacklist)) {
        cfg.plantBlacklist = src.plantBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (Array.isArray(src.friendItemAutoPlaceGids)) {
        cfg.friendItemAutoPlaceGids = normalizeKnownFriendGids(src.friendItemAutoPlaceGids);
    }

    if (Array.isArray(src.friendItemAutoPlaceItemIds)) {
        cfg.friendItemAutoPlaceItemIds = normalizeKnownFriendGids(src.friendItemAutoPlaceItemIds);
    }

    if (src.friendItemAutoPlaceIntervalMinutes !== undefined && src.friendItemAutoPlaceIntervalMinutes !== null) {
        cfg.friendItemAutoPlaceIntervalMinutes = normalizeFriendItemAutoPlaceIntervalMinutes(src.friendItemAutoPlaceIntervalMinutes);
    }

    if (src.stealDelaySeconds !== undefined && src.stealDelaySeconds !== null) {
        cfg.stealDelaySeconds = Math.max(0, Math.min(300, Number(src.stealDelaySeconds) || 0));
    }

    if (src.plantOrderRandom !== undefined && src.plantOrderRandom !== null) {
        cfg.plantOrderRandom = !!src.plantOrderRandom;
    }

    if (src.plantDelaySeconds !== undefined && src.plantDelaySeconds !== null) {
        cfg.plantDelaySeconds = Math.max(0, Math.min(60, Number(src.plantDelaySeconds) || 0));
    }

    if (src.fertilizerBuyOrganicCount !== undefined && src.fertilizerBuyOrganicCount !== null) {
        cfg.fertilizerBuyOrganicCount = Math.max(0, Math.min(10000, Number(src.fertilizerBuyOrganicCount) || 0));
    }

    if (src.fertilizerBuyOrganicThresholdHours !== undefined && src.fertilizerBuyOrganicThresholdHours !== null) {
        cfg.fertilizerBuyOrganicThresholdHours = Math.max(0, Math.min(990, Number(src.fertilizerBuyOrganicThresholdHours) || 0));
    }

    if (src.fertilizerBuyNormalCount !== undefined && src.fertilizerBuyNormalCount !== null) {
        cfg.fertilizerBuyNormalCount = Math.max(0, Math.min(10000, Number(src.fertilizerBuyNormalCount) || 0));
    }

    if (src.fertilizerBuyNormalThresholdHours !== undefined && src.fertilizerBuyNormalThresholdHours !== null) {
        cfg.fertilizerBuyNormalThresholdHours = Math.max(0, Math.min(990, Number(src.fertilizerBuyNormalThresholdHours) || 0));
    }

    if (src.fertilizerBuyCheckIntervalMinutes !== undefined && src.fertilizerBuyCheckIntervalMinutes !== null) {
        cfg.fertilizerBuyCheckIntervalMinutes = Math.max(1, Math.min(1440, Number(src.fertilizerBuyCheckIntervalMinutes) || 30));
    }

    if (src.emailClaimHour !== undefined && src.emailClaimHour !== null) {
        cfg.emailClaimHour = normalizeEmailClaimHour(src.emailClaimHour, cfg.emailClaimHour);
    }

    if (src.bagSeedPriority !== undefined && src.bagSeedPriority !== null) {
        cfg.bagSeedPriority = normalizeBagSeedPriority(src.bagSeedPriority);
    }

    if (src.bagSeedMultiLandReservationEnabled !== undefined && src.bagSeedMultiLandReservationEnabled !== null) {
        cfg.bagSeedMultiLandReservationEnabled = !!src.bagSeedMultiLandReservationEnabled;
    }

    if (src.bagSeedLandTypes !== undefined && src.bagSeedLandTypes !== null) {
        cfg.bagSeedLandTypes = normalizeBagSeedLandTypes(src.bagSeedLandTypes);
    }

    if (src.bagSeedFallbackStrategy !== undefined && src.bagSeedFallbackStrategy !== null) {
        cfg.bagSeedFallbackStrategy = normalizeBagSeedFallbackStrategy(src.bagSeedFallbackStrategy, cfg.bagSeedFallbackStrategy);
    }

    if (src.autoAcceptFriendMinLevel !== undefined && src.autoAcceptFriendMinLevel !== null) {
        cfg.autoAcceptFriendMinLevel = normalizeAutoAcceptFriendMinLevel(src.autoAcceptFriendMinLevel, cfg.autoAcceptFriendMinLevel);
    }

    if (src.autoAcceptRequireOwnLevel !== undefined && src.autoAcceptRequireOwnLevel !== null) {
        cfg.autoAcceptRequireOwnLevel = !!src.autoAcceptRequireOwnLevel;
    }

    if (src.autoAcceptHarvestStealEnabled !== undefined && src.autoAcceptHarvestStealEnabled !== null) {
        cfg.autoAcceptHarvestStealEnabled = !!src.autoAcceptHarvestStealEnabled;
    }

    if (src.autoAcceptHarvestStealHarvest !== undefined && src.autoAcceptHarvestStealHarvest !== null) {
        cfg.autoAcceptHarvestStealHarvest = normalizeAutoAcceptHarvestStealHarvest(src.autoAcceptHarvestStealHarvest, cfg.autoAcceptHarvestStealHarvest);
    }

    if (src.autoAcceptHarvestStealSteal !== undefined && src.autoAcceptHarvestStealSteal !== null) {
        cfg.autoAcceptHarvestStealSteal = normalizeAutoAcceptHarvestStealSteal(src.autoAcceptHarvestStealSteal, cfg.autoAcceptHarvestStealSteal);
    }

    return cfg;
}

// ============ Global Config (mutable shared state) ============

accountFallbackConfig = {
    ...DEFAULT_ACCOUNT_CONFIG,
    automation: { ...DEFAULT_ACCOUNT_CONFIG.automation, fertilizer_land_types: [...DEFAULT_FERTILIZER_LAND_TYPES] },
    intervals: { ...DEFAULT_ACCOUNT_CONFIG.intervals },
    friendQuietHours: { ...DEFAULT_ACCOUNT_CONFIG.friendQuietHours },
    knownFriendGids: [],
    knownFriendGidSyncCooldownSec: DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    friendsListCacheTtlSec: DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
};

const globalConfig: GlobalConfig = {
    accountConfigs: {},
    defaultAccountConfig: cloneAccountConfig(DEFAULT_ACCOUNT_CONFIG),
    ui: {
        theme: 'light',
    },
    loginSettings: { ...DEFAULT_LOGIN_SETTINGS },
    offlineReminder: { ...DEFAULT_OFFLINE_REMINDER },
    systemConfig: null,
};

function resolveAccountId(accountId: unknown): string {
    const direct = (accountId !== undefined && accountId !== null) ? String(accountId).trim() : '';
    if (direct) return direct;
    const envId = String((process as any).env.FARM_ACCOUNT_ID || '').trim();
    return envId;
}

// ============ One-off account config migrations (F-31) ============

/**
 * 一次性迁移：老账号落盘的 `restaurant_auto_seat_customers: true` 改成 false。
 * 口径（F-31）：只刷「其余 restaurant_auto_* 开关一个都没开」的账号，也就是从没手动
 * 动过餐厅开关、被旧默认值带开的那批；手动开过任何餐厅开关的账号一律不动。
 * 幂等靠全局文档里的 accountConfigMigrations 版本标记，重跑不再扫描/写入。
 */
const ACCOUNT_CONFIG_MIGRATION_SEAT_CUSTOMERS = 'restaurant-seat-customers-default-off';
const ACCOUNT_CONFIG_MIGRATION_SEAT_CUSTOMERS_VERSION = 1;
const RESTAURANT_AUTO_SWITCH_PREFIX = 'restaurant_auto_';
const SEAT_CUSTOMERS_SWITCH_KEY = 'restaurant_auto_seat_customers';

/** 纯函数：从**落盘的原始配置**里挑出待迁移账号（不能看归一化后的值，默认值会掩盖旧值）。 */
function planRestaurantSeatCustomersMigration(
    rawConfigs: Record<string, any>,
): Array<{ accountId: string, before: true }> {
    const plan: Array<{ accountId: string, before: true }> = [];
    for (const [id, cfg] of Object.entries(rawConfigs || {})) {
        const accountId = String(id || '').trim();
        if (!accountId || !cfg || typeof cfg !== 'object') continue;
        const automation = (cfg as any).automation;
        if (!automation || typeof automation !== 'object') continue;
        if (automation[SEAT_CUSTOMERS_SWITCH_KEY] !== true) continue;
        const otherSwitchOn = Object.keys(automation).some((key) => (
            key !== SEAT_CUSTOMERS_SWITCH_KEY
            && key.startsWith(RESTAURANT_AUTO_SWITCH_PREFIX)
            && automation[key] === true
        ));
        if (otherSwitchOn) continue;
        plan.push({ accountId, before: true });
    }
    return plan;
}

/** 只读干跑：读一遍落盘配置，打印会改哪些账号，不写任何文件。 */
function describeAccountConfigMigrations(): { marker: number, plan: Array<{ accountId: string, before: true }> } {
    const data: any = configStorage.load({ migrate: false });
    const marker = Number(data?.accountConfigMigrations?.[ACCOUNT_CONFIG_MIGRATION_SEAT_CUSTOMERS] || 0);
    return { marker, plan: planRestaurantSeatCustomersMigration(data?.accountConfigs || {}) };
}

/** 迁移日志：测试用 vm 沙箱里的假 console 可能没有 log，缺了就静默。 */
function logMigration(message: string): void {
    try {
        if (typeof (console as any)?.log === 'function') (console as any).log(message);
    } catch { /* 沙箱 console 不完整时忽略 */ }
}

/** 在既有加载路径里跑一次；写 per-account 文件 + 全局版本标记。 */
function applyAccountConfigMigrations(
    data: any,
    rawConfigs: Record<string, any>,
): { applied: string[], skipped?: string, dryRun?: boolean } {
    const marker = (data && typeof data.accountConfigMigrations === 'object' && data.accountConfigMigrations)
        ? data.accountConfigMigrations
        : {};
    if (Number(marker[ACCOUNT_CONFIG_MIGRATION_SEAT_CUSTOMERS] || 0) >= ACCOUNT_CONFIG_MIGRATION_SEAT_CUSTOMERS_VERSION) {
        return { applied: [], skipped: 'already-migrated' };
    }
    const plan = planRestaurantSeatCustomersMigration(rawConfigs);
    if (String(process.env.FARM_ACCOUNT_CONFIG_MIGRATION_DRY_RUN || '') === '1') {
        logMigration(`[config-migration] ${ACCOUNT_CONFIG_MIGRATION_SEAT_CUSTOMERS} 干跑：待改 ${plan.length} 个账号 ${JSON.stringify(plan)}`);
        return { applied: [], skipped: 'dry-run', dryRun: true };
    }
    const applied: string[] = [];
    for (const { accountId } of plan) {
        const next = cloneAccountConfig(globalConfig.accountConfigs[accountId] || rawConfigs[accountId]);
        // 归一化后仍为 true 才算真要改（落盘缺键时默认已是 false）。
        if (next.automation[SEAT_CUSTOMERS_SWITCH_KEY] !== true) continue;
        next.automation[SEAT_CUSTOMERS_SWITCH_KEY] = false;
        configStorage.saveAccount(accountId, next);
        globalConfig.accountConfigs[accountId] = next;
        applied.push(accountId);
    }
    // 标记必须最后写：中途抛错就整条重跑，不会留下「改了一半却标记完成」的状态。
    data.accountConfigMigrations = {
        ...marker,
        [ACCOUNT_CONFIG_MIGRATION_SEAT_CUSTOMERS]: ACCOUNT_CONFIG_MIGRATION_SEAT_CUSTOMERS_VERSION,
    };
    configStorage.saveGlobal(data);
    logMigration(`[config-migration] ${ACCOUNT_CONFIG_MIGRATION_SEAT_CUSTOMERS} v${ACCOUNT_CONFIG_MIGRATION_SEAT_CUSTOMERS_VERSION} 完成：改动 ${applied.length} 个账号 ${applied.join(', ') || '(无)'}`);
    return { applied };
}

function loadGlobalConfig(): void {
    try {
        ensureDataDir();
        const data: any = configStorage.load({ migrate: !process.env.FARM_ACCOUNT_ID });
        if (data && typeof data === 'object') {
            accountFallbackConfig = cloneAccountConfig(DEFAULT_ACCOUNT_CONFIG);
            globalConfig.defaultAccountConfig = cloneAccountConfig(accountFallbackConfig);

            const cfgMap = (data.accountConfigs && typeof data.accountConfigs === 'object')
                ? data.accountConfigs
                : {};
            globalConfig.accountConfigs = Object.create(null);
            for (const [id, cfg] of Object.entries(cfgMap)) {
                const sid = String(id || '').trim();
                if (!sid) continue;
                globalConfig.accountConfigs[sid] = normalizeAccountConfig(cfg, DEFAULT_ACCOUNT_CONFIG);
            }

            // F-31：老账号的餐厅开关一次性迁移。worker 进程（FARM_ACCOUNT_ID）不参与，
            // 避免多进程同时写配置文件；失败只记日志不拦启动——标记最后写，下次启动幂等重跑。
            if (!process.env.FARM_ACCOUNT_ID) {
                try {
                    applyAccountConfigMigrations(data, cfgMap);
                } catch (e: any) {
                    console.error('账号配置一次性迁移失败（下次启动会重跑）:', e.message);
                }
            }
            globalConfig.ui = { ...globalConfig.ui, ...(data.ui || {}) };
            const theme = String(globalConfig.ui.theme || '').toLowerCase();
            globalConfig.ui.theme = theme === 'light' ? 'light' : 'dark';

            // offlineReminder normalization done in global-config
            if (data.offlineReminder && typeof data.offlineReminder === 'object') {
                globalConfig.offlineReminder = data.offlineReminder;
            }

            if (data.loginSettings && typeof data.loginSettings === 'object') {
                globalConfig.loginSettings = {
                    wechatQrLogin: typeof data.loginSettings.wechatQrLogin === 'boolean'
                        ? data.loginSettings.wechatQrLogin
                        : DEFAULT_LOGIN_SETTINGS.wechatQrLogin,
                    qqQrLogin: typeof data.loginSettings.qqQrLogin === 'boolean'
                        ? data.loginSettings.qqQrLogin
                        : DEFAULT_LOGIN_SETTINGS.qqQrLogin,
                    napCatEndpoint: typeof data.loginSettings.napCatEndpoint === 'string'
                        ? data.loginSettings.napCatEndpoint.trim()
                        : DEFAULT_LOGIN_SETTINGS.napCatEndpoint,
                    napCatSignature: typeof data.loginSettings.napCatSignature === 'string'
                        ? data.loginSettings.napCatSignature.trim()
                        : DEFAULT_LOGIN_SETTINGS.napCatSignature,
                };
            }

            if (data.systemConfig && typeof data.systemConfig === 'object') {
                const srcDevice = (data.systemConfig.deviceInfo && typeof data.systemConfig.deviceInfo === 'object')
                    ? data.systemConfig.deviceInfo : {};
                const deviceOs = String(srcDevice.os || data.systemConfig.os || 'Windows').trim();
                const savedTopVersion = String(data.systemConfig.clientVersion || '').trim();
                const savedDeviceVersion = String(srcDevice.clientVersion || '').trim();
                const savedVersion = savedDeviceVersion || savedTopVersion;
                const savedVersionUpdatedAt = Number(data.systemConfig.clientVersionUpdatedAt);
                const {
                    clientVersion: deviceClientVersion,
                    clientVersionUpdatedAt: deviceClientVersionUpdatedAt,
                } = resolveClientVersion(savedVersion, savedVersionUpdatedAt);
                const wxVersion = resolveClientVersion(data.systemConfig.wxClientVersion, data.systemConfig.wxClientVersionUpdatedAt, 'wx');
                const normalizedSystemConfig = {
                    serverUrl: String(data.systemConfig.serverUrl || '').trim(),
                    clientVersion: deviceClientVersion,
                    clientVersionUpdatedAt: deviceClientVersionUpdatedAt,
                    wxClientVersion: wxVersion.clientVersion,
                    wxClientVersionUpdatedAt: wxVersion.clientVersionUpdatedAt,
                    platform: String(data.systemConfig.platform || 'qq').trim(),
                    os: deviceOs,
                    timeZone: normalizeTimeZone(data.systemConfig.timeZone || DEFAULT_TIME_ZONE),
                    deviceInfo: {
                        os: deviceOs,
                        clientVersion: deviceClientVersion,
                        sysSoftware: String(srcDevice.sysSoftware || 'Windows').trim(),
                        network: String(srcDevice.network || 'wifi').trim(),
                        memory: String(srcDevice.memory || '16384').trim(),
                        deviceId: String(srcDevice.deviceId || 'DESKTOP-PC<WPC>').trim(),
                        userAgent: String(srcDevice.userAgent || '').trim(),
                    },
                };
                systemConfigMigrated = savedTopVersion !== deviceClientVersion
                    || savedDeviceVersion !== deviceClientVersion
                    || Number(data.systemConfig.clientVersionUpdatedAt) !== deviceClientVersionUpdatedAt
                    || data.systemConfig.wxClientVersion !== wxVersion.clientVersion
                    || Number(data.systemConfig.wxClientVersionUpdatedAt) !== wxVersion.clientVersionUpdatedAt
                    || data.systemConfig.timeZone !== normalizedSystemConfig.timeZone;
                globalConfig.systemConfig = normalizedSystemConfig;
            }
        }
    } catch (e: any) {
        console.error('加载配置失败:', e.message);
        throw storageError('读取', STORE_FILE, e);
    }
}

module.exports = {
    // File paths
    STORE_FILE,
    configStorage,
    ACCOUNTS_FILE,
    KNOWN_FRIEND_GIDS_DIR,
    YISHU_SHARE_KEYS_DIR,
    // Constants
    ALLOWED_PLANTING_STRATEGIES,
    ALLOWED_BAG_SEED_FALLBACK_STRATEGIES,
    PUSHOO_CHANNELS,
    DEFAULT_FERTILIZER_LAND_TYPES,
    FERTILIZER_LAND_TYPE_SET,
    INTERVAL_MAX_SEC,
    DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
    DEFAULT_OFFLINE_REMINDER,
    DEFAULT_LOGIN_SETTINGS,
    DEFAULT_ACCOUNT_CONFIG,
    ALLOWED_AUTOMATION_KEYS,
    // Mutable shared state (by reference)
    globalConfig,
    get accountFallbackConfig() { return accountFallbackConfig; },
    set accountFallbackConfig(v: AccountConfig) { accountFallbackConfig = v; },
    get systemConfigMigrated() { return systemConfigMigrated; },
    set systemConfigMigrated(v: boolean) { systemConfigMigrated = !!v; },
    // Helpers
    normalizeKnownFriendGids,
    normalizeKnownFriendGidSyncCooldownSec,
    normalizeFriendsListCacheTtlSec,
    normalizeEmailClaimHour,
    normalizeBagSeedPriority,
    normalizeBagSeedLandTypes,
    normalizeBagSeedFallbackStrategy,
    normalizeFertilizerMode,
    normalizeFertilizerLandTypes,
    normalizeTimeString,
    normalizeIntervals,
    normalizeAutoAcceptFriendMinLevel,
    normalizeAutoAcceptHarvestStealHarvest,
    normalizeAutoAcceptHarvestStealSteal,
    normalizeAccountConfig,
    cloneAccountConfig,
    resolveAccountId,
    loadGlobalConfig,
    // One-off migrations (F-31)
    ACCOUNT_CONFIG_MIGRATION_SEAT_CUSTOMERS,
    ACCOUNT_CONFIG_MIGRATION_SEAT_CUSTOMERS_VERSION,
    planRestaurantSeatCustomersMigration,
    describeAccountConfigMigrations,
    applyAccountConfigMigrations,
};
