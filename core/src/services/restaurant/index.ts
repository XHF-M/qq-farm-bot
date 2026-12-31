import catalog from '../../activity-data/restaurant-2026122801.json';

const { log, logWarn, serverTimeToLocalMs } = require('../../utils/utils');
const { inScene, send: sendRaw, restaurantFromScene, RESTAURANT_SCENE } = require('./transport');
const { createRestaurantActions } = require('./actions');
const { getDataFile } = require('../../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('../json-db');
const { TRIAL_ROUND_LIMIT, maxTrialsFor, learnRequiredCount, ingredientCombinations, combinationKey } = require('./trial-probe');
const { attachFurnitureGeometry } = require('./furniture-geometry');
const { planDishSwaps } = require('./dish-policy');
const {
    restaurantRestockThresholdPercent,
    dishSlotFillPercent,
    isRestockNeeded,
    STUDY_SCAN_LIMIT,
    STUDY_FAST_SCAN_LIMIT,
    STUDY_DISPATCH_RESERVE_MS,
    STUDY_PENDING_FLIP_RETRY_MS,
} = require('../../config/restaurant-automation');

export {};

/**
 * 餐厅玩法（2026-12-28 上线的常驻玩法，开业战令 2026122801 / 成长基金 2026123001）。
 *
 * 协议不是抓包反解的，而是直接从 100 包（wx5306c5978fdb76e4, 1.19.0.2_20261228）的
 * game.js 里把 protobufjs static module 的 decode 函数解出来生成的，字段名/号/类型
 * 与客户端完全一致，见 core/src/proto/restaurantpb.proto。
 *
 * 服务路由共 7 个（都在 gamepb.restaurantpb 下）：
 *   RestaurantRecipeService  菜谱：学菜/试菜/研发/补货/上架/回收（12 个方法）
 *   RestaurantService        餐厅本体：创建/改名/换形象/读状态/访客视角（5）
 *   RestaurantBuildService   装修：布局/家具/扩建/装饰等级奖励（13）
 *   RestaurantOrderService   订单：结算入座顾客（1）
 *   RestaurantStaffService   雇员：招聘/换岗/辞退/工资（11）
 *   RestaurantSocialService  社交：蹭菜/清垃圾/清理/信任检查（6）
 *   RestaurantStudyService   偷学：派学/召回/学费/清退（9）
 *
 * 这里只做「读状态 → DTO」和自动化会用到的动作。玩法主体（点餐/做饭/顾客动线）
 * 是纯客户端模拟，服务端只算结算，所以后端能做的自动化主要是：
 *   补货（RestockDish）、上架/回收、结算订单（ProcessOrders）、清垃圾、领工资/雇员工资。
 */

/** 餐厅主服务。餐厅状态本身是常驻的，不按活动窗口开关。 */
const RECIPE_SERVICE = 'gamepb.restaurantpb.RestaurantRecipeService';
const RESTAURANT_SERVICE = 'gamepb.restaurantpb.RestaurantService';
const BUILD_SERVICE = 'gamepb.restaurantpb.RestaurantBuildService';
const ORDER_SERVICE = 'gamepb.restaurantpb.RestaurantOrderService';
const STAFF_SERVICE = 'gamepb.restaurantpb.RestaurantStaffService';
const SOCIAL_SERVICE = 'gamepb.restaurantpb.RestaurantSocialService';
const STUDY_SERVICE = 'gamepb.restaurantpb.RestaurantStudyService';

/** 美食金币（ItemInfo 1034）：买食材、扩建都用它。 */
const COIN_ITEM_ID = '1034';
/** 爆单积分（ItemInfo 1061）：成长基金转化物。 */
const BP_POINT_ITEM_ID = '1061';

/**
 * 网关繁忙码。1020002 的主因不在这里 —— 它是「当前场景不对」的表现（餐厅是全局场景 3，
 * 见 ./transport.ts），退避重试救不回来。但同账号另一条连接（手机端在玩）抢闸时也会回
 * 同一个码，那种情况退避一下确实能好，所以保留一次重试当兜底。
 */
const RETRYABLE_GATEWAY_CODES = new Set([1020002]);
const RPC_MAX_ATTEMPTS = 2;
const RPC_RETRY_DELAY_MS = 900;
/** 场景内的读接口之间留一点间隔，别在一条连接上打满突发。 */
const RPC_STEP_GAP_MS = 180;

/**
 * 1054114 = 「不在对方餐厅内，需先进入好友餐厅」（客户端枚举 RestaurantStudyNotInStore）。
 * 偷学的 GetStudyCandidates / DispatchStudy 都要求会话真的处在「对方餐厅场景」里，
 * 光带 host_gid 不够。建立这个上下文的协议是 VisitService.EnterScene —— 见 enterHostScene。
 */
const VISIT_REQUIRED_CODE = 1054114;
/** VisitService。EnterScene/LeaveScene 在这里，不在 restaurantpb 下。 */
const VISIT_SERVICE = 'gamepb.visitpb.VisitService';

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const RESTAURANT_STATUS = {
    UNKNOWN: 0,
    NOT_CREATED: 1,
    CREATED: 2,
} as const;

const DISH_SLOT_TYPE = {
    UNKNOWN: 0,
    MAIN: 1,
    SIDE: 2,
} as const;

/**
 * RecipeProgress.recipe_state 枚举（客户端协议包导出）：
 * UNKNOWN=0 / RESEARCHABLE=1 / MASTERED=2 / LEVEL_LOCKED=3 / RESEARCHING=4。
 * 2026-12-29 实测：服务端把「已学会」回 2；没学会又不在当前菜系的菜（含白开水这类
 * 无 research_cost 的通用配餐）回 0（UNKNOWN，不是可研发）。之前把 0 当可研发，
 * 面板就把 9 道根本不能研发的菜列成「可研发」，点下去必回 1054204 菜品不支持研发。
 */
const RECIPE_STATE = {
    UNKNOWN: 0,
    RESEARCHABLE: 1,
    MASTERED: 2,
    LEVEL_LOCKED: 3,
    RESEARCHING: 4,
} as const;

const STAFF_JOB = {
    UNKNOWN: 0,
    COOK: 1,
    WAITER: 2,
    GUARD: 3,
} as const;

const levelByLevel: Map<number, any> = new Map(
    (catalog.levels || []).map((row: any) => [Number(row.level), row]),
);
const cuisineById: Map<string, any> = new Map(
    (catalog.cuisines || []).map((row: any) => [String(row.cuisineId), row]),
);
const dishById: Map<string, any> = new Map(
    (catalog.dishes || []).map((row: any) => [String(row.dishId), row]),
);
const ingredientById: Map<string, any> = new Map(
    (catalog.ingredients || []).map((row: any) => [String(row.ingredientId), row]),
);
const buffById: Map<number, any> = new Map(
    (catalog.buffs || []).map((row: any) => [Number(row.id), row]),
);
const furnitureById: Map<string, any> = new Map(
    (catalog.furniture || []).map((row: any) => [String(row.id), row]),
);
const staffTierById: Map<number, any> = new Map(
    (catalog.staff_tiers || []).map((row: any) => [Number(row.id), row]),
);
/**
 * 家具皮肤表（146 条）：Furniture.default_skins 只是每件家具的默认皮肤（1~5 个），
 * 真实皮肤数最多 15 个。图鉴要按这张表按家具分组展开才「显示得全」。
 */
const skinsByFurnitureId: Map<string, any[]> = new Map();
for (const row of ((catalog as any).furniture_skins || [])) {
    const key = String(row.furnitureId);
    if (!skinsByFurnitureId.has(key)) skinsByFurnitureId.set(key, []);
    skinsByFurnitureId.get(key)!.push(row);
}
/** 皮肤套装（5 套）：一套皮肤由多件家具的 skinId 组成，用来给图鉴标「皮肤系列」。 */
const furnitureSkinSets: any[] = (catalog as any).furniture_skin_sets || [];
/** 菜品槽位表：6 条（3 主餐 + 3 配餐），每条带解锁等级与逐级容量。 */
const dishSlotConfig: any[] = (Array.isArray((catalog as any).dish_slots) ? (catalog as any).dish_slots : [])
    .slice()
    .sort((a: any, b: any) => Number(a.slotId) - Number(b.slotId));

/** 当前等级配置；超出 100 级就取最后一行。 */
function levelConfig(level: number) {
    const target = Math.max(1, Math.min(Number(level) || 1, catalog.levels.length));
    return levelByLevel.get(target) || catalog.levels[catalog.levels.length - 1];
}

/** 距离下一级还差多少经验 / 进度百分比。 */
function levelProgress(level: number, exp: number) {
    const current = levelConfig(level);
    const next = levelByLevel.get(Math.min(Number(level) + 1, catalog.levels.length));
    const base = Number(current?.exp) || 0;
    const target = next ? Number(next.exp) || base : base;
    const span = target - base;
    const done = Math.max(0, Number(exp) - base);
    return {
        level,
        exp: Number(exp) || 0,
        levelExp: base,
        nextLevelExp: next ? target : null,
        remaining: next ? Math.max(0, target - (Number(exp) || 0)) : 0,
        percent: span > 0 ? Math.min(100, Math.round(done / span * 1000) / 10) : (next ? 0 : 100),
    };
}

function createRestaurantService(deps: any) {
    const {
        types, getBag, getBagItems, getServerTimeSec,
        int64String: str, int64Number: num, itemDto, businessError,
        serializeMutation,
    } = deps;

    // 场景切换与发送都允许注入：单测里换成直通实现，不碰真实连接。
    const sceneRun: (run: (scene: any) => Promise<any>, query?: { deadline: number }) => Promise<any> = deps.inScene || inScene;
    const sender: (service: string, method: string, payload: Buffer) => Promise<any> = deps.send || sendRaw;

    const fail = (message: string, code = 'RESTAURANT_UNAVAILABLE') => {
        throw businessError(code, message);
    };

    /**
     * 策略换菜「等旧菜售完」的槽位：slotId -> 旧菜 dishId。
     * 只在本服务实例的内存里（进程重启丢失只会多补一轮旧菜，不会卡死换菜）。
     * 被记下的槽位：自动补货（restockAll / 快照补货预检）跳过，等旧菜卖完再由策略换菜换掉；
     * 每次 autoSelectRestaurantDishes 先清空重填，关闭策略换菜时由调用方 clearRestaurantSelectWaiting。
     */
    const selectWaiting: Map<string, string> = new Map();
    /** 槽位是否在「等旧菜售完再换菜」：是则自动补货跳过它（旧菜不售罄就永远换不掉）。 */
    const isSelectWaitingSlot = (slotId: unknown, dishId: unknown) => {
        const waitingDish = selectWaiting.get(String(slotId));
        return !!waitingDish && waitingDish === String(dishId);
    };

    /**
     * 通用 RPC：所有餐厅方法都是「空/简单请求 → 全量或增量回包」。
     * 不做容错解码——proto 是从客户端生成器里精确导出的，字段号不会错，
     * 真出错说明服务端换协议了，应当直接报出来而不是吞掉。
     *
     * 注意：这里只负责发，不负责切场景。场景由 ./transport.ts 的 inScene 在
     * 对外方法外层统一切换，同一个动作里的多个 RPC 才能共用一次场景登录。
     *
     * 方法名必须 PascalCase：客户端 rpcCall 传的是方法函数的 name（"GetRestaurant"），
     * 网关按这个字符串精确路由，小驼峰会被当成未知方法直接回 1020002。
     */
    async function rpc(service: string, method: string, requestType: string, replyType: string, input: any = {}): Promise<any> {
        const reqType = types[`Restaurant${requestType}`];
        if (!reqType) fail(`协议类型缺失: ${requestType}`, 'RESTAURANT_PROTO_MISSING');
        const respType = types[`Restaurant${replyType}`];
        if (!respType) fail(`协议类型缺失: ${replyType}`, 'RESTAURANT_PROTO_MISSING');
        const payload = Buffer.from(reqType.encode(reqType.fromObject(input || {})).finish());
        const wireMethod = method.charAt(0).toUpperCase() + method.slice(1);
        for (let attempt = 1; ; attempt += 1) {
            try {
                const { body: replyBody } = await sender(service, wireMethod, payload);
                return respType.decode(replyBody);
            } catch (error: any) {
                const code = Number(error?.code);
                if (attempt < RPC_MAX_ATTEMPTS && RETRYABLE_GATEWAY_CODES.has(code)) {
                    logWarn('餐厅', `餐厅 ${wireMethod} 网关繁忙（code=${code}），${RPC_RETRY_DELAY_MS}ms 后重试`, {
                        module: 'restaurant', event: '餐厅重试', method: wireMethod, code,
                    });
                    await sleep(RPC_RETRY_DELAY_MS);
                    continue;
                }
                throw error;
            }
        }
    }

    /** 读餐厅主状态（GetRestaurant，空请求）。返回 undefined 表示还没创建餐厅。 */
    async function readRestaurant() {
        const reply = await rpc(RESTAURANT_SERVICE, 'getRestaurant', 'GetRestaurantRequest', 'GetRestaurantReply');
        return reply?.restaurant || null;
    }

    /**
     * 读餐厅场景的任务列表（TaskService.TaskInfo, global_scene_id=3）。
     * 自动偷师要用它识别「去某机器人餐厅偷师某道菜」的定向任务；失败返回空数组，不阻断派学。
     * 单测注入的 types 里没有任务协议时直接返回空，不发请求。
     */
    async function readRestaurantTasks(): Promise<any[]> {
        try {
            const reqType = types.TaskInfoRequest;
            const respType = types.TaskInfoReply;
            if (!reqType || !respType) return [];
            const payload = Buffer.from(reqType.encode(reqType.fromObject({ global_scene_id: 3 })).finish());
            const { body } = await sender('gamepb.taskpb.TaskService', 'TaskInfo', payload);
            const reply = respType.decode(body);
            const info = reply?.task_info || {};
            const rows = [
                ...(Array.isArray(info.growth_tasks) ? info.growth_tasks : []),
                ...(Array.isArray(info.daily_tasks) ? info.daily_tasks : []),
                ...(Array.isArray(info.tasks) ? info.tasks : []),
            ];
            const seen = new Set<number>();
            const out: any[] = [];
            for (const task of rows) {
                const id = Number(task?.id) || 0;
                if (id > 0) {
                    if (seen.has(id)) continue;
                    seen.add(id);
                }
                out.push({
                    id,
                    desc: String(task?.desc || ''),
                    progress: Number(task?.progress) || 0,
                    totalProgress: Number(task?.total_progress) || 0,
                    isClaimed: !!task?.is_claimed,
                    isUnlocked: task?.is_unlocked !== false,
                    params: Array.isArray(task?.params) ? task.params.map((value: any) => String(value)) : [],
                });
            }
            return out;
        } catch {
            return [];
        }
    }

    /**
     * 以访客身份打开好友餐厅（GetRestaurantVisitorView）。
     * 只读快照，不改变会话场景 —— 好友页批量看别人餐厅就靠它，
     * 早先误以为它能「进店」，实际解锁 1054114 的是 enterHostScene。
     */
    async function openRestaurantVisit(hostGid: unknown, hostType: unknown) {
        const reply = await rpc(
            RESTAURANT_SERVICE, 'getRestaurantVisitorView',
            'GetRestaurantVisitorViewRequest', 'GetRestaurantVisitorViewReply',
            { host_gid: str(hostGid), host_type: num(hostType) },
        );
        return reply?.restaurant || null;
    }

    /** 好友餐厅列表缓存：面板一次拉全部好友，60 秒内复用，避免连点把连接刷爆。 */
    const FRIENDS_VIEW_CACHE_MS = 60 * 1000;
    let friendsViewCache: { at: number, rows: any[] } | null = null;
    let scene3FriendsCache: { at: number, rows: any[] } | null = null;

    /** 场景 3 好友列表（含系统 NPC/BOT），含自己，调用方按需排掉。60 秒缓存。 */
    async function fetchScene3Friends() {
        const nowMs = Date.now();
        if (scene3FriendsCache && nowMs - scene3FriendsCache.at < FRIENDS_VIEW_CACHE_MS)
            return scene3FriendsCache.rows;
        const reqType = types.GetAllFriendsRequest;
        const repType = types.GetAllFriendsReply;
        if (!reqType || !repType) return [];
        const payload = Buffer.from(reqType.encode(reqType.fromObject({ global_scene_id: 3 })).finish());
        const { body } = await sender('gamepb.friendpb.FriendService', 'GetAll', payload);
        const reply = repType.decode(body);
        const rows = (Array.isArray(reply?.game_friends) ? reply.game_friends : []).map((item: any) => ({
            gid: str(item?.gid),
            name: String(item?.remark || item?.name || ''),
            avatar: String(item?.avatar_url || ''),
            level: str(item?.level),
            source: 'scene3',
            // GameFriend.host_type（field 11）：0 真人 / 1 系统 NPC(BOT) / 3 人形。
            // 系统 NPC 的餐厅查询与偷学必须直接走 host_type=1，别先拿 0 去撞 1005030。
            hostType: Number(item?.host_type) === 1 ? 1 : 0,
        })).filter((item: any) => !!item.gid && item.gid !== '0');
        scene3FriendsCache = { at: nowMs, rows };
        return rows;
    }

    /** 菜系 id → 名字（好友卡片上要显示对方定的菜系）。 */
    const CUISINE_NAMES = new Map<string, string>(
        ((catalog as any).cuisines || []).map((item: any) => [String(item?.cuisineId), String(item?.name || '')]),
    );

    /** 好友餐厅读取失败的码 → 说人话。都不是错误登录态问题，不用弹红。 */
    const FRIEND_UNAVAILABLE_TEXT: Record<number, string> = {
        1054003: '对方还没开餐厅',
        1005029: '同玩互动已关闭或任一方关闭同玩开关',
        1005030: '非双方同玩好友',
        1054102: '非双向好友或已拉黑',
    };

    /** 访客视图 → 好友页卡片要的字段（只读快照，够用就行）。 */
    function summarizeVisitorView(view: any) {
        if (!view) return null;
        const brief = view.brief || {};
        const slots = view.dish_slots || {};
        const allSlots = [...(slots.main_slot || []), ...(slots.side_slot || [])];
        const onShelf = allSlots.filter((slot: any) => {
            const id = str(slot?.dish_id);
            return !!id && id !== '0';
        });
        const cuisineId = str(brief.cuisine_id);
        return {
            name: String(brief.name || ''),
            level: str(brief.level),
            cuisineId,
            cuisineName: CUISINE_NAMES.get(cuisineId) || '',
            buildLevel: str(brief.build_level),
            buildScore: str(brief.build_score),
            dishCount: onShelf.length,
            unlockedSlots: allSlots.filter((slot: any) => !!slot?.unlocked).length,
            totalSlots: allSlots.length,
            trashCount: (view.social?.trashes || []).length,
            learnerCount: (view.learners || []).length,
            staffCount: (view.staffs || []).length,
            sellOutAtMs: str(view.business_forecast?.sell_out_at_ms),
            coin: str(brief.coin),
        };
    }

    /**
     * 好友餐厅一览。
     *
     * 数据源是好友缓存里的 gid（跟自动派学同一份），逐个打 GetRestaurantVisitorView。
     * 这是只读接口、不切场景，可以安全批量；单个好友失败只在自己卡上标原因，
     * 不影响整张表 —— 大部分好友根本没开餐厅，那是常态不是错误。
     */
    async function getRestaurantFriends(force: unknown = false) {
        const nowMs = Date.now();
        if (!force && friendsViewCache && nowMs - friendsViewCache.at < FRIENDS_VIEW_CACHE_MS)
            return { friends: friendsViewCache.rows, cached: true, fetchedAt: friendsViewCache.at };

        const { getFriendsListCacheOnly } = require('../friend/visit-strategy');
        const cached: any[] = getFriendsListCacheOnly() || [];
        const byGid = new Map<string, any>();
        for (const item of cached) {
            const gid = str(item?.gid);
            if (!gid || gid === '0') continue;
            byGid.set(gid, {
                gid,
                name: String(item?.name || ''),
                avatar: String(item?.avatar || item?.avatar_url || ''),
                level: str(item?.level),
                source: 'friend',
            });
        }
        // 餐厅场景（global_scene_id=3）的好友列表可能含系统 NPC / 机器人餐厅，
        // 不在农场好友缓存里；这里补拉一次只读 GetAll 合并去重，缺名字的用 GID 兜底。
        // GetAll 也包含自己，按当前登录 gid 排掉，避免好友页出现「自己」。
        const selfGid = str(require('../../utils/network').getUserState?.()?.gid);
        try {
            for (const item of await fetchScene3Friends()) {
                if (item.gid === selfGid || byGid.has(item.gid)) continue;
                byGid.set(item.gid, { ...item, name: item.name || `GID:${item.gid}` });
            }
        } catch (error: any) {
            logWarn('餐厅', `餐厅场景好友列表读取失败：${error?.message || error}`, { module: 'restaurant', event: '餐厅好友' });
        }
        const rows: any[] = [];
        for (const item of byGid.values()) {
            const gid = item.gid;
            const row: any = {
                gid,
                name: item.name,
                avatar: item.avatar,
                level: item.level,
                source: item.source,
                // 系统 NPC（scene3 好友列表里 host_type=1）直接按 BOT 口径查，不再先拿 0 试错。
                hostType: Number(item.hostType) === 1 ? 1 : 0,
                restaurant: null,
                unavailableCode: 0,
                unavailableReason: '',
            };
            const isBotHost = row.hostType === 1;
            // 系统 NPC 的访客视图：要先切进它的餐厅场景（EnterScene host_type=1）再读，
            // 直接 VisitorView 会被当成真人好友去查同玩门槛（1005029 同玩互动已关闭 / 1005030 非双方同玩好友），
            // 读完立刻退回自己场景。真人不进场景，沿用原来的一次直读。
            const readVisitor = async (hostType: number) => {
                if (hostType !== 1) return openRestaurantVisit(gid, 0);
                await enterHostScene(gid, 1).catch(() => null);
                try {
                    return await openRestaurantVisit(gid, 1);
                } finally {
                    await leaveHostScene(gid, 1).catch(() => null);
                }
            };
            const botRetryCodes = new Set([1005029, 1005030, 1000020]);
            try {
                const view = await readVisitor(row.hostType);
                row.restaurant = summarizeVisitorView(view);
                if ((!row.restaurant || !row.restaurant.name) && item.source === 'scene3' && !isBotHost) {
                    // 来源没标 host_type 的旧口径兜底：真人视图空视图时再试一次 BOT
                    const botView = await readVisitor(1).catch(() => null);
                    row.restaurant = summarizeVisitorView(botView);
                    if (row.restaurant && row.restaurant.name) row.hostType = 1;
                }
                if (!row.restaurant || !row.restaurant.name) {
                    row.restaurant = null;
                    row.unavailableCode = 1054003;
                    row.unavailableReason = FRIEND_UNAVAILABLE_TEXT[1054003];
                }
            } catch (error: any) {
                const code = Number(error?.code) || 0;
                // 来源没标 host_type 的兜底：系统 NPC / 机器人餐厅的 host_type=1(BOT)，
                // 用 0 读会抛 1005029 / 1005030 / 1000020。已按 BOT 查过就不必再试。
                if (!isBotHost && (botRetryCodes.has(code) || (item.source === 'scene3' && code === 1054003))) {
                    try {
                        const botView = await readVisitor(1);
                        const botSummary = summarizeVisitorView(botView);
                        if (botSummary && botSummary.name) {
                            row.restaurant = botSummary;
                            row.hostType = 1;
                            row.unavailableCode = 0;
                            row.unavailableReason = '';
                        }
                    } catch { /* 回退失败则保留原始错误码 */ }
                }
                if (!row.restaurant) {
                    row.unavailableCode = code;
                    row.unavailableReason = FRIEND_UNAVAILABLE_TEXT[code] || String(error?.message || '读取失败');
                }
            }
            rows.push(row);
            await sleep(RPC_STEP_GAP_MS);
        }
        // 有餐厅的排前面，同组按等级降序 —— 好友页第一眼就能看到能去的人
        rows.sort((a: any, b: any) => {
            const av = a.restaurant ? 1 : 0;
            const bv = b.restaurant ? 1 : 0;
            if (av !== bv) return bv - av;
            return (Number(b.restaurant?.level) || 0) - (Number(a.restaurant?.level) || 0);
        });
        friendsViewCache = { at: Date.now(), rows };
        return { friends: rows, cached: false, fetchedAt: friendsViewCache.at };
    }

    /**
     * 进入好友的餐厅场景（VisitService.EnterScene）—— 这是 1054114 的真正解药。
     *
     * Enter 只管好友农场（回包解出来是好友的地块），跨场景必须用 EnterScene：
     * 请求里 global_scene_id 指定场景，服务端把会话切到「host 的这个场景」。
     * 依据：100 包 game.js gamepb.visitpb.VisitService.EnterScene。
     */
    async function enterHostScene(hostGid: unknown, hostType: unknown, sceneId: number = RESTAURANT_SCENE) {
        const reqType = types.VisitEnterSceneRequest;
        if (!reqType) return null;
        const payload = Buffer.from(reqType.encode(reqType.fromObject({
            host_gid: str(hostGid), global_scene_id: sceneId, reason: 2, host_type: num(hostType),
        })).finish());
        const { body } = await sender(VISIT_SERVICE, 'EnterScene', payload);
        return types.VisitEnterSceneReply.decode(body);
    }
    /**
     * 退出好友场景，回到自己的同名场景（LeaveScene.global_scene_id 就是「回哪个场景」）。
     * 退出失败不影响业务结果，只记日志 —— 后续动作各自会重新切场景。
     */
    async function leaveHostScene(hostGid: unknown, hostType: unknown, sceneId: number = RESTAURANT_SCENE) {
        const reqType = types.VisitLeaveSceneRequest;
        if (!reqType) return null;
        const payload = Buffer.from(reqType.encode(reqType.fromObject({
            host_gid: str(hostGid), global_scene_id: sceneId, host_type: num(hostType),
        })).finish());
        try {
            const { body } = await sender(VISIT_SERVICE, 'LeaveScene', payload);
            return types.VisitLeaveSceneReply.decode(body);
        } catch (error: any) {
            logWarn('餐厅', `退出好友场景失败：${error?.message || error}`, {
                module: 'restaurant', event: 'restaurant_leave_scene', hostGid: str(hostGid),
            });
            return null;
        }
    }

    /**
     * 偷学 RPC 的统一前置：撞 1054114 就先「进好友餐厅场景」(EnterScene)，再重试一次；
     * 还不行退到访客视图（只读快照，历史兜底，保留但优先级最低）。
     * 正常路径不多打 RPC（第一次成功就直接返回）。跑完 finally 里退出好友场景。
     */
    async function withVisit<T>(hostGid: unknown, hostType: unknown, run: () => Promise<T>): Promise<T> {
        let enteredScene = false;
        let firstError: any = null;
        try {
            try {
                return await run();
            } catch (error: any) {
                if (Number(error?.code) !== VISIT_REQUIRED_CODE) throw error;
                firstError = error;
            }
            const attempts: Array<() => Promise<any>> = [
                async () => {
                    const reply: any = await enterHostScene(hostGid, hostType);
                    enteredScene = true;
                    return reply;
                },
                () => openRestaurantVisit(hostGid, hostType),
            ];
            for (const prepare of attempts) {
                try {
                    await prepare();
                } catch {
                    // 前置动作自己失败也照样重试一次 run：失败可能只是回包/超时问题，
                    // 上下文未必没建立；反正不吞错，最后仍然抛第一次的 1054114。
                }
                await sleep(RPC_STEP_GAP_MS);
                try {
                    return await run();
                } catch (retryError: any) {
                    if (Number(retryError?.code) !== VISIT_REQUIRED_CODE) throw retryError;
                }
            }
            // 全都没用：抛第一次的 1054114（「不在对方餐厅内」比兜底动作自己的错更贴近真相）
            throw firstError;
        } finally {
            if (enteredScene) await leaveHostScene(hostGid, hostType);
        }
    }

    /** 背包里的美食金币 / 爆单积分。读失败不抛错，只是显示 0。 */
    async function readWallet() {
        const result = { coin: '0', bpPoint: '0', takeout: [] as any[] };
        try {
            const bag = await getBag();
            const items = getBagItems(bag) || [];
            for (const item of items) {
                const id = str(item?.item_id ?? item?.itemId ?? item?.id);
                const count = str(item?.count);
                if (id === COIN_ITEM_ID) result.coin = count;
                else if (id === BP_POINT_ITEM_ID) result.bpPoint = count;
                else if (catalog.takeout.some((t: any) => t.id === id)) {
                    result.takeout.push({ id, count, name: itemDto(item).name, image: itemDto(item).image });
                }
            }
        } catch {
            /* 背包读不到就当 0，不影响主面板 */
        }
        return result;
    }

    /**
     * 配料 DTO。
     *
     * 图标有三种来源，前端按 `iconSource` 取不同静态目录：
     *   - `restaurant`：texure/shicai/… 辅料，走 /restaurant-assets/ingredients/<id>.png
     *   - `game-config`：model/v4/Crop_*.… 作物、texture/* 牧场产物，走
     *     /game-config/seed_images_named/seed_images/<id>.png（id 就是 ingredientId）
     */
    function ingredientDto(id: string) {
        const meta = ingredientById.get(String(id)) || null;
        const icon = String(meta?.icon || '');
        return {
            ingredientId: String(id),
            name: meta?.name || `食材 #${id}`,
            type: Number(meta?.type) || 0,
            icon,
            iconSource: icon.startsWith('texure/shicai') ? 'restaurant' : 'game-config',
        };
    }

    /** 菜品解锁条件形如「餐厅等级:12」，解析成等级数字；没有条件就当 1 级。 */
    function dishUnlockLevel(cond: any): number {
        const match = /餐厅等级[:：]\s*(\d+)/.exec(String(cond || ''));
        return match ? Number(match[1]) : 1;
    }

    /**
     * 配置里这道菜能不能研发：RSTRestaurantDish 有 research_cost（白开水这类通用饮品没有）。
     * 研发时长配置字段是 study_time_ms（配置里没有 research_time）。
     */
    function dishResearchCost(meta: any): any {
        const cost = meta?.researchCost || null;
        return cost && Number(cost.count) > 0 ? cost : null;
    }

    function dishResearchTimeMs(meta: any): number {
        return Math.max(0, Number(meta?.researchTimeSec) || 0) * 1000;
    }

    /**
     * 只有配置、没有进度的菜品行。
     *
     * GetAllRecipeProgress 只回**当前菜系**有进度的菜，其它菜系的菜一条都没有；
     * 菜谱页如果只用服务端回包，就只能看到几十道菜。这里按 RSTRestaurantDish 铺满
     * 全部 450 道（含图），没进度的标 hasProgress=false，前端按其解锁等级显示成「未解锁」。
     */
    function catalogDishRecipeRow(dish: any) {
        const dishId = str(dish?.dishId);
        const cuisineId = str(dish?.cuisineId);
        return {
            dishId,
            name: dish?.name || '',
            icon: dish?.icon || '',
            dishType: dish?.dishType || '',
            dishTypeCode: dish?.dishType === '主餐' ? DISH_SLOT_TYPE.MAIN : DISH_SLOT_TYPE.SIDE,
            cuisineId,
            cuisineName: cuisineById.get(cuisineId)?.name || '',
            state: -1,
            learned: false,
            researching: false,
            researchable: false,
            hasProgress: false,
            hasRedDot: false,
            learnSource: 0,
            proficiency: '0',
            proficiencyCap: Number(dish?.proficiencyCap) || 0,
            researchableRedDotViewed: false,
            research: null,
            trial: null,
            cookTimeMs: Number(dish?.cookTimeMs) || 0,
            diningTimeMs: Number(dish?.diningTimeMs) || 0,
            sellPrice: dish?.sellPrice || null,
            exp: Number(dish?.exp) || 0,
            researchCost: dishResearchCost(dish),
            researchTimeMs: dishResearchTimeMs(dish),
            cond: dish?.cond || '',
            unlockLevel: dishUnlockLevel(dish?.cond),
        };
    }

    /** 菜谱进度：容器是 map<dish_id, RecipeProgress>，key 是 int64，protobufjs 会给字符串。 */
    async function readRecipeProgress() {
        const reply = await rpc(RECIPE_SERVICE, 'getAllRecipeProgress', 'GetAllRecipeProgressRequest', 'RecipeProgressOverview');
        const recipes = reply?.recipes || {};
        const currentCuisineId = str(reply?.cuisine_id);
        const list = Object.entries(recipes).map(([key, raw]: [string, any]) => {
            // map<int64, RecipeProgress> 的 key 解码后是 protobufjs 的 longToHash 串
            // （形如 "É\x01\x1D\x00..."），不能当 dishId 用；值里的 dish_id 才是真 id。
            const dishId = str(raw?.dish_id) || String(key);
            const meta = dishById.get(dishId) || null;
            // 结算后服务端会把 research_progress 留着清零（end_at_ms=0 / popup_unshown=true），
            // 这种残留不是「研发中」——实测 1903009 结算后已学会仍被它误判成研发中。
            const rawResearch = raw?.research_progress || null;
            const research = rawResearch && num(rawResearch.end_at_ms) > 0 ? rawResearch : null;
            const trial = raw?.trial_progress || null;
            const state = num(raw?.recipe_state);
            const cuisineId = meta?.cuisineId || currentCuisineId;
            const learned = state === RECIPE_STATE.MASTERED;
            const researching = !learned && (state === RECIPE_STATE.RESEARCHING || !!research);
            /**
             * 可研发只有两种情况：
             *   1. 服务端明确回 RESEARCHABLE(1)；
             *   2. 回 UNKNOWN(0)、但属于当前菜系且配置里有 research_cost（服务端对当前菜系里
             *      没动过的菜有时只回 0；非当前菜系/无 research_cost 的 0 一律不算，实测点了回 1054204）。
             */
            const researchable = !learned && !researching && !!dishResearchCost(meta) && (
                state === RECIPE_STATE.RESEARCHABLE
                || (state === RECIPE_STATE.UNKNOWN && !!cuisineId && cuisineId === currentCuisineId)
            );
            return {
                dishId,
                name: meta?.name || '',
                icon: meta?.icon || '',
                dishType: meta?.dishType || '',
                dishTypeCode: meta?.dishType === '主餐' ? DISH_SLOT_TYPE.MAIN : DISH_SLOT_TYPE.SIDE,
                cuisineId,
                cuisineName: meta?.cuisineId ? (cuisineById.get(meta.cuisineId)?.name || '') : '',
                state,
                learned,
                researching,
                researchable,
                hasProgress: true,
                hasRedDot: !!raw?.has_red_dot,
                learnSource: num(raw?.learn_source),
                proficiency: str(raw?.proficiency),
                proficiencyCap: Number(meta?.proficiencyCap) || 0,
                researchableRedDotViewed: !!raw?.researchable_red_dot_viewed,
                research: research ? {
                    startAtMs: str(research.start_at_ms),
                    durationMs: str(research.duration_ms),
                    endAtMs: str(research.end_at_ms),
                    popupUnshown: !!research.popup_unshown,
                } : null,
                trial: trial ? {
                    failCount: num(trial.fail_count),
                    canReveal: !!trial.can_reveal,
                    ingredientIds: (Array.isArray(trial.ingredient_ids) ? trial.ingredient_ids : []).map(str),
                    ingredients: (Array.isArray(trial.ingredient_ids) ? trial.ingredient_ids : [])
                        .map((id: any) => ingredientDto(str(id))),
                } : null,
                cookTimeMs: Number(meta?.cookTimeMs) || 0,
                diningTimeMs: Number(meta?.diningTimeMs) || 0,
                sellPrice: meta?.sellPrice || null,
                exp: Number(meta?.exp) || 0,
                researchCost: dishResearchCost(meta),
                researchTimeMs: dishResearchTimeMs(meta),
                cond: meta?.cond || '',
                unlockLevel: dishUnlockLevel(meta?.cond),
            };
        });
        return {
            cuisineId: str(reply?.cuisine_id),
            cuisineChangesUsed: num(reply?.cuisine_changes_used),
            settings: reply?.settings ? {
                restockThresholdPermyriad: str(reply.settings.restock_threshold_permyriad),
                lowStockThresholdPermyriad: str(reply.settings.low_stock_threshold_permyriad),
            } : null,
            recipes: list,
        };
    }

    /** 某个槽位在指定餐厅等级下的容量（配置逐级给，缺级就是还没容量）。 */
    function slotCapacityAt(config: any, level: number): number {
        const caps = config?.capacityByLevel || {};
        const hit = caps[String(level)];
        return hit == null ? 0 : Number(hit) || 0;
    }

    /** 单个菜品槽位（DishSlot）：slot_id / unlocked / slot_type / dish_id / remaining / capacity。 */
    function dishSlotDto(raw: any, fallbackType: number) {
        if (!raw) return null;
        const dishId = str(raw.dish_id);
        const meta = dishById.get(dishId) || null;
        const remaining = Number(str(raw.remaining)) || 0;
        const capacity = Number(str(raw.capacity)) || 0;
        const slotType = num(raw.slot_type) || fallbackType;
        return {
            slotType,
            slotTypeName: slotType === DISH_SLOT_TYPE.MAIN ? '主餐' : slotType === DISH_SLOT_TYPE.SIDE ? '配餐' : '未定',
            slotId: str(raw.slot_id),
            unlocked: !!raw.unlocked,
            dishId,
            name: meta?.name || '',
            icon: meta?.icon || '',
            remaining: String(remaining),
            capacity: String(capacity),
            /** 旧字段名保留：面板早期按 count 读数量，现在等同 remaining。 */
            count: String(remaining),
            cookTimeMs: Number(meta?.cookTimeMs) || 0,
            sellPrice: meta?.sellPrice || null,
            /** 菜品自身解锁所需餐厅等级（配置 cond「餐厅等级:N」）；空槽位为 0。 */
            dishUnlockLevel: meta ? dishUnlockLevel(meta.cond) : 0,
        };
    }

    /**
     * 菜品槽位（DishSlots）：proto 里 main_slot / side_slot 都是 repeated DishSlot（解锁多个槽位就有多条）。
     * 之前按单对象读 slots.main / slots.side 且读了 proto 里不存在的 count，导致槽位始终为空、
     * 补货预检也拿不到库存。现在主/配餐都按数组返回，main/side 保留第一条有菜品的槽位兼容旧模板。
     *
     * 2026-12-28 补：服务端只回**已解锁**的槽位，未解锁的槽位（Lv10 第 2 个主餐、Lv40 第 3 个配餐等）
     * 从回包里根本看不到，面板上就成了「凭空少几个」。这里按 RSTRestaurantDishSlot 配置把
     * 全部 6 个槽位补齐，未解锁的给 unlocked:false + unlockLevel，前端据此只展示不给操作。
     */
    function dishSlotsDto(slots: any, level: number) {
        const mapSlots = (list: any, type: number) => (Array.isArray(list) ? list : [])
            .map((raw: any) => dishSlotDto(raw, type))
            .filter(Boolean);
        const fromServer = [
            ...mapSlots(slots?.main_slot, DISH_SLOT_TYPE.MAIN),
            ...mapSlots(slots?.side_slot, DISH_SLOT_TYPE.SIDE),
        ];
        const bySlotId = new Map<string, any>();
        for (const slot of fromServer) bySlotId.set(String(slot.slotId), slot);

        const roster: any[] = [];
        for (const config of dishSlotConfig) {
            const key = String(config.slotId);
            const served = bySlotId.get(key);
            const unlockLevel = Number(config.unlockLevel) || 1;
            if (served) {
                bySlotId.delete(key);
                roster.push({ ...served, unlockLevel, slotTypeName: config.slotType || served.slotTypeName });
                continue;
            }
            const unlockedByLevel = level >= unlockLevel;
            roster.push({
                slotType: Number(config.slotTypeCode) || DISH_SLOT_TYPE.MAIN,
                slotTypeName: config.slotType || '',
                slotId: key,
                unlocked: false,
                dishId: '0',
                name: '',
                icon: '',
                remaining: '0',
                capacity: unlockedByLevel ? String(slotCapacityAt(config, level)) : '0',
                count: '0',
                cookTimeMs: 0,
                sellPrice: null,
                unlockLevel,
                dishUnlockLevel: 0,
            });
        }
        // 配置里没登记、服务端却回了的槽位照样保留，不能因为配置表漏项就吞数据。
        for (const extra of bySlotId.values()) roster.push(extra);

        roster.sort((a, b) => (a.slotType - b.slotType) || (Number(a.slotId) - Number(b.slotId)));
        const mainSlots = roster.filter(slot => slot.slotType === DISH_SLOT_TYPE.MAIN);
        const sideSlots = roster.filter(slot => slot.slotType === DISH_SLOT_TYPE.SIDE);
        const hasDish = (slot: any) => !!slot.dishId && slot.dishId !== '0';
        return {
            main: mainSlots.find(hasDish) || mainSlots[0] || null,
            side: sideSlots.find(hasDish) || sideSlots[0] || null,
            mainSlots,
            sideSlots,
            all: roster,
            /** 已解锁 / 总槽位数，面板标题直接用。 */
            unlockedCount: roster.filter(slot => slot.unlocked).length,
            totalCount: roster.length,
        };
    }

    /** 雇员（Staff）：job 1 厨子 / 2 服务员 / 3 保安。 */
    /**
     * 特长（Buff）→ 前端/自动雇佣共用视图。
     *
     * 自动雇佣（F-23）按 `type` 去重、按 `grade`/`effectValue` 比增益，按 `scopeRole`/`scopeKind`
     * 判岗位对口，所以这几个字段必须原样保留数字语义（effect_value 服务端是 int64，这里转成字符串
     * 给前端，自动雇佣侧自己 Number()）。
     */
    function buffDto(buff: any) {
        const meta = buffById.get(Number((buff as any)?.cfg_id) || 0) || null;
        return {
            cfgId: str(buff?.cfg_id),
            type: num(buff?.type),
            grade: num(buff?.grade),
            effectValue: str(buff?.effect_value),
            dayStart: str(buff?.day_start),
            endTime: str(buff?.end_time),
            name: meta?.name || String(buff?.name || ''),
            desc: meta?.desc || '',
            scopeKind: num(buff?.scope_kind),
            scopeRole: num(buff?.scope_role),
        };
    }

    function staffDto(staff: any) {
        const job = num(staff?.job);
        const buffs = Array.isArray(staff?.buffs) ? staff.buffs.map(buffDto) : [];
        const profile = staff?.profile || null;
        return {
            staffId: str(staff?.staff_id),
            employmentId: str(staff?.employment_id),
            cfgId: str(staff?.cfg_id),
            job,
            jobName: job === STAFF_JOB.COOK ? '厨师' : job === STAFF_JOB.WAITER ? '服务员' : job === STAFF_JOB.GUARD ? '保安' : '未上岗',
            name: String(profile?.name || ''),
            gid: str(profile?.gid),
            avatarUrl: String(profile?.avatar_url || ''),
            avatarId: num(profile?.avatar_id),
            source: num(profile?.source),
            endAt: str(staff?.end_at),
            canChangeJob: !!staff?.can_change_job,
            buffs,
            trustChecks: Array.isArray(staff?.trust_checks) ? staff.trust_checks.map((check: any) => ({
                checkId: str(check?.check_id),
                action: num(check?.action),
                senderOption: num(check?.sender_option),
                deadline: str(check?.deadline),
            })) : [],
        };
    }

    /** 装修评分（DecorScore）与布局（Layout）。 */
    function buildDto(restaurant: any) {
        const layout = restaurant?.layout || null;
        const score = restaurant?.score || null;
        const expansion = restaurant?.expansion || null;
        return {
            layout: layout ? {
                layoutId: str(layout.layout_id),
                name: String(layout.name || ''),
                mapId: str(layout.map_id),
                slot: num(layout.slot),
                // layout 串格式 "type:x:y:dir;..."，原样给前端自己去解析或只展示数量
                layoutText: String(layout.layout || ''),
                furnitureCount: String(layout.layout || '').split(';').filter(Boolean).length,
            } : null,
            score: score ? {
                buildScore: str(score.build_score),
                buildLevel: num(score.build_level),
                decorLevel: num(score.decor_level),
            } : null,
            expansion: expansion ? {
                level: num(expansion.level),
                nextLevelCost: expansion.next_level_cost ? {
                    itemId: str(expansion.next_level_cost.id),
                    count: str(expansion.next_level_cost.count),
                } : null,
            } : null,
        };
    }

    /**
     * 离线结算（OfflineSettlement）：离线期间的营业额与经验。
     *
     * 字段与 proto 一一对应（restaurantpb.proto OfflineSettlement）：
     *   offline_seconds / started_at_ms / main_sold_count / side_sold_count / coin / exp
     * proto 里没有 claimed / customer_count / rewards，旧 DTO 读这些不存在的字段，
     * 导致离线时长、顾客数、「已领」全是假值（2026-12-31 修正）。
     */
    function offlineSettlementDto(raw: any) {
        if (!raw) return null;
        return {
            offlineSeconds: num(raw.offline_seconds),
            startedAtMs: str(raw.started_at_ms),
            mainSoldCount: num(raw.main_sold_count),
            sideSoldCount: num(raw.side_sold_count),
            coin: str(raw.coin),
            exp: str(raw.exp),
        };
    }

    /** 离线结算是否有实际内容（服务端可能返回一个全 0 的空壳）。 */
    function hasOfflineSettlementValue(raw: any): boolean {
        if (!raw) return false;
        return num(raw.offline_seconds) > 0
            || num(raw.main_sold_count) > 0
            || num(raw.side_sold_count) > 0
            || Number(str(raw.coin)) > 0
            || Number(str(raw.exp)) > 0;
    }

    /**
     * 营业预测（BusinessForecast）：sell_out_at_ms / coin_per_hour / exp_per_hour / orders_per_hour。
     * 旧 DTO 读的 forecast_coin / forecast_exp / forecast_customers / taken 在 proto 里都不存在，
     * 面板「今日预测」一直是 0（2026-12-31 修正）。
     */
    function forecastDto(raw: any) {
        if (!raw) return null;
        return {
            sellOutAtMs: str(raw.sell_out_at_ms),
            coinPerHour: str(raw.coin_per_hour),
            expPerHour: str(raw.exp_per_hour),
            ordersPerHour: str(raw.orders_per_hour),
        };
    }

    /** 社交视图（SocialView）：可蹭次数、垃圾、道具。 */
    function socialDto(raw: any) {
        if (!raw) return { trashes: [], socialItems: [] };
        return {
            moochRemaining: num(raw.mooch_remaining),
            moochQuota: num(raw.mooch_quota),
            blockReason: num(raw.block_reason),
            trashes: Array.isArray(raw.trashes) ? raw.trashes.map((trash: any) => ({
                trashId: str(trash?.trash_id),
                placerGid: str(trash?.placer_gid),
                itemId: str(trash?.item?.id),
                count: str(trash?.item?.count),
                appearanceId: str(trash?.appearance_id),
            })) : [],
            socialItems: Array.isArray(raw.social_items) ? raw.social_items.map((item: any) => ({
                instanceId: str(item?.instance_id),
                itemId: str(item?.item_id),
                placerGid: str(item?.placer_gid),
                expiresAt: str(item?.expires_at),
                useConfigId: str(item?.use_config_id),
                x: str(item?.x),
                y: str(item?.y),
                placerAvatarUrl: String(item?.placer_avatar_url || ''),
            })) : [],
        };
    }

    /** 主 DTO：一次 GetRestaurant 就能拼出整个面板。 */
    function restaurantDto(restaurant: any, wallet: any, recipes: any) {
        const profile = restaurant?.profile || null;
        const status = num(restaurant?.status);
        const level = num(profile?.level);
        const exp = Number(str(profile?.exp));
        const progress = levelProgress(level, exp);
        const currentLevel = levelConfig(level);
        const buffs = Array.isArray(restaurant?.buffs) ? restaurant.buffs.map((buff: any) => {
            const meta = buffById.get(Number((buff as any)?.cfg_id) || 0) || null;
            return {
                cfgId: str(buff?.cfg_id),
                type: num(buff?.type),
                grade: num(buff?.grade),
                effectValue: str(buff?.effect_value),
                name: meta?.name || String(buff?.name || ''),
                desc: meta?.desc || '',
                endTime: str(buff?.end_time),
            };
        }) : [];
        // RestaurantProfile 里没有 cuisine_id（proto 就没有这个字段），菜系只能从
        // GetAllRecipeProgress 回包的 cuisine_id 拿；保留 profile.cuisine_id 兜底以防服务端补字段。
        const cuisineId = str(recipes?.cuisineId) || str(profile?.cuisine_id);
        return {
            status,
            created: status === RESTAURANT_STATUS.CREATED,
            profile: profile ? {
                name: String(profile.name || ''),
                level,
                exp: str(profile.exp),
                buildLevel: num(profile.build_level),
                buildScore: str(profile.build_score),
                coin: str(profile.coin),
                cuisineId,
                cuisineName: cuisineById.get(cuisineId)?.name || '',
                characterId: str(profile.character_id),
                createdAt: str(profile.created_at),
            } : null,
            progress,
            /** 当前等级允许的雇员数 / 同时在场顾客上限 / 基础时薪 */
            limits: {
                employeeLimit: Number(currentLevel?.employeeLimit) || 0,
                totalLimit: Number(currentLevel?.totalLimit) || 0,
                baseWagePerHour: Number(currentLevel?.baseWagePerHour) || 0,
                takeoutSales: Number(currentLevel?.takeoutSales) || 0,
            },
            wallet,
            dishSlots: dishSlotsDto(restaurant?.dish_slots, level),
            staffs: Array.isArray(restaurant?.staffs) ? restaurant.staffs.map(staffDto) : [],
            openOrders: Array.isArray(restaurant?.open_orders) ? restaurant.open_orders.map((order: any) => ({
                orderId: str(order?.order_id),
                placeId: str(order?.place_id),
                mainDishId: str(order?.main_dish_id),
                mainDishName: dishById.get(str(order?.main_dish_id))?.name || '',
                sideDishId: str(order?.side_dish_id),
                sideDishName: dishById.get(str(order?.side_dish_id))?.name || '',
                createdAtMs: str(order?.created_at_ms),
                checkoutAtMs: str(order?.checkout_at_ms),
                clientOrderId: str(order?.client_order_id),
            })) : [],
            build: buildDto(restaurant),
            offlineSettlement: offlineSettlementDto(restaurant?.offline_settlement),
            forecast: forecastDto(restaurant?.business_forecast),
            social: socialDto(restaurant?.social),
            learners: Array.isArray(restaurant?.learners) ? restaurant.learners.map((learner: any) => ({
                dispatchId: str(learner?.dispatch_id),
                dishId: str(learner?.dish_id),
                dishName: dishById.get(str(learner?.dish_id))?.name || '',
                dishUnlockLevel: dishUnlockLevel(dishById.get(str(learner?.dish_id))?.cond),
                name: String(learner?.profile?.name || ''),
                gid: str(learner?.profile?.gid),
                learnedSec: str(learner?.learned_sec),
                planStudySec: str(learner?.plan_study_sec),
                protectionEndAt: str(learner?.protection_end_at),
                canExpose: !!learner?.can_expose,
                exposeThreshold: str(learner?.expose_threshold),
                expectedProficiency: str(learner?.expected_proficiency),
                pendingProficiency: str(learner?.pending_proficiency),
            })) : [],
            buffs,
            recipeSummary: recipes ? {
                cuisineId: recipes.cuisineId,
                cuisineChangesUsed: recipes.cuisineChangesUsed,
                total: recipes.recipes.length,
                learned: recipes.recipes.filter((r: any) => r.learned).length,
                researching: recipes.recipes.filter((r: any) => r.researching || r.research).length,
                canResearch: recipes.recipes.filter((r: any) => isRecipeResearchable(r)).length,
            } : null,
        };
    }

    /**
     * 待领工资状态：来自 GetEmploymentRecords.pending_rewards。
     *
     * 坑：GetEmployOverviewResponse 协议里只有 employer_state / employee_state / active_buffs，
     * 没有 total_wage / unclaimed_wage；之前读它恒为 undefined → 兜成 '0'，
     * 面板和自动化既拿不到真实工资，营业待办又只按「有雇员」就显示「领取」按钮，
     * 点下去服务端回 1054321 无待领工资。现在统一按未结算待领奖励求和，宁可少报不可误报。
     */
    async function readWageOverview(): Promise<{ employedCount: number; totalWage: string; unclaimedWage: string }> {
        let employedCount = 0;
        let overviewUnclaimed = 0;
        try {
            const overview = await rpc(STAFF_SERVICE, 'getEmployOverview', 'GetEmployOverviewRequest', 'GetEmployOverviewResponse');
            const staffs = overview?.employer_state?.staffs;
            if (Array.isArray(staffs)) employedCount = staffs.length;
            // 兼容服务端将来补发但未在本地 proto 注册的同名字段
            overviewUnclaimed = Number(str(overview?.unclaimed_wage)) || 0;
        } catch (error: any) {
            logWarn('餐厅', `餐厅工资概览读取失败：${error?.message || error}`, { module: 'restaurant', event: '餐厅工资' });
        }
        let pendingSum = 0;
        try {
            const records = await rpc(STAFF_SERVICE, 'getEmploymentRecords', 'GetEmploymentRecordsRequest', 'GetEmploymentRecordsResponse', {});
            for (const item of (Array.isArray(records?.pending_rewards) ? records.pending_rewards : [])) {
                pendingSum += Number(str(item?.count)) || 0;
            }
        } catch (error: any) {
            logWarn('餐厅', `餐厅雇佣记录读取失败：${error?.message || error}`, { module: 'restaurant', event: '餐厅工资' });
        }
        const unclaimedWage = Math.max(pendingSum, overviewUnclaimed);
        return {
            employedCount,
            totalWage: String(unclaimedWage),
            unclaimedWage: String(unclaimedWage),
        };
    }

    /**
     * 雇佣记录（自动领兼职工资退避用，F-23/上游 3cddaded）。
     *
     * 返回：
     *   records        每条记录的雇佣编号 / 结束时间 / 是否已领 / 可领奖励；
     *   pendingRewards 未结算待领奖励汇总（无此项时自动领取直接跳过）。
     */
    async function readEmploymentRecords() {
        const reply = await rpc(STAFF_SERVICE, 'getEmploymentRecords', 'GetEmploymentRecordsRequest', 'GetEmploymentRecordsResponse', {});
        const endMsOf = (value: any) => {
            const n = Number(str(value)) || 0;
            if (!n) return 0;
            return n > 1e12 ? n : n * 1000;
        };
        return {
            records: (Array.isArray(reply?.records) ? reply.records : []).map((row: any) => ({
                employmentId: str(row?.employment_id),
                job: num(row?.job),
                endAt: str(row?.end_at),
                endMs: endMsOf(row?.end_at),
                reason: num(row?.reason),
                claimedAt: num(row?.claimed_at),
                claimableRewards: (Array.isArray(row?.claimable_rewards) ? row.claimable_rewards : [])
                    .map((item: any) => ({
                        itemId: str(item?.id),
                        amount: str(item?.count),
                        ...itemDto(item),
                    })),
            })),
            pendingRewards: (Array.isArray(reply?.pending_rewards) ? reply.pending_rewards : [])
                .map((item: any) => ({
                    itemId: str(item?.id),
                    amount: str(item?.count),
                    ...itemDto(item),
                })),
        };
    }

    /**
     * 面板主入口：餐厅主体 + 背包 + 菜谱汇总。
     *
     * 餐厅主体优先用场景登录回包里的快照（RestaurantSceneExtData.restaurant）：
     * 切场景那一步本来就要拿它，等于白捡一份全量状态，省一次 getRestaurant。
     * 快照缺失（已在场景内复用连接）才回退去问服务端。
     */
    async function getRestaurantActivity(scene?: any) {
        const restaurant = (scene ? restaurantFromScene(scene) : null) || await readRestaurant();
        if (!restaurant) {
            return {
                created: false,
                status: RESTAURANT_STATUS.NOT_CREATED,
                catalog: {
                    nameMinLength: catalog.config.nameMinLength,
                    nameMaxLength: catalog.config.nameMaxLength,
                    cuisines: catalog.cuisines.map((c: any) => ({
                        cuisineId: c.cuisineId, name: c.name, description: c.description, recommendNames: c.recommendNames,
                    })),
                },
            };
        }
        // 读接口串行：Bag 与 GetAllRecipeProgress 同时打过去会被网关判成突发，回 1020002。
        const wallet = await readWallet();
        await sleep(RPC_STEP_GAP_MS);
        const recipes = await readRecipeProgress().catch((error: any) => {
            logWarn('餐厅', `餐厅菜谱读取失败：${error?.message || error}`, { module: 'restaurant', event: '餐厅菜谱' });
            return null;
        });
        const dto: any = restaurantDto(restaurant, wallet, recipes);
        dto.catalog = {
            nameMinLength: catalog.config.nameMinLength,
            nameMaxLength: catalog.config.nameMaxLength,
            cuisines: catalog.cuisines.map((c: any) => ({
                cuisineId: c.cuisineId, name: c.name, description: c.description, recommendNames: c.recommendNames,
            })),
        };
        // 营业待办要判断「工资能不能领」，不能只看有没有雇员；有雇员时才多读一次工资状态。
        dto.staffOverview = Array.isArray(dto.staffs) && dto.staffs.length > 0
            ? await readWageOverview().catch(() => null)
            : null;
        return dto;
    }

    /**
     * 菜谱页：进度 + 配置全量合并，按菜系分组。
     *
     * GetAllRecipeProgress 只回当前菜系，直接拿它渲染菜谱页会「少一大半」；
     * 这里以 RSTRestaurantDish（450 道 / 8 菜系）为骨架，把有进度的菜覆盖进去，
     * 保证菜谱页每道菜的图片都在，没进度的标 hasProgress=false。
     */
    async function getRestaurantRecipes() {
        const recipes = await readRecipeProgress();
        const currentCuisineId = str(recipes.cuisineId);
        const progressByDishId = new Map<string, any>(
            recipes.recipes.map((row: any) => [String(row.dishId), row]),
        );
        const groups = new Map<string, any>();
        const ensureGroup = (key: string) => {
            if (!groups.has(key)) {
                const cuisine = cuisineById.get(key) || null;
                groups.set(key, {
                    cuisineId: key,
                    // cuisineId=0 的 50 道菜全是「配餐」（白开水/冰水/柠檬水…），不属于任何菜系
                    name: cuisine?.name || (key === '0' ? '通用配餐' : '未知菜系'),
                    description: cuisine?.description || (key === '0' ? '不分菜系，所有餐厅都能上架的饮品配餐。' : ''),
                    isCurrent: key === currentCuisineId,
                    signatureDishes: (Array.isArray(cuisine?.signatureRecipeIds) ? cuisine.signatureRecipeIds : [])
                        .map((id: any) => {
                            const meta = dishById.get(String(id)) || null;
                            return meta ? { dishId: String(id), name: meta.name || '', dishType: meta.dishType || '' } : null;
                        })
                        .filter(Boolean),
                    recipes: [] as any[],
                });
            }
            return groups.get(key)!;
        };

        for (const dish of (catalog.dishes || [])) {
            const group = ensureGroup(String(dish.cuisineId || '0'));
            const dishId = String(dish.dishId);
            const progress = progressByDishId.get(dishId);
            if (progress) {
                group.recipes.push(progress);
                progressByDishId.delete(dishId);
            } else {
                group.recipes.push(catalogDishRecipeRow(dish));
            }
        }
        // 配置里没有、服务端却回了的菜谱也不要丢
        for (const row of progressByDishId.values()) {
            ensureGroup(String(row.cuisineId || '0')).recipes.push(row);
        }

        // 菜系按 cuisineId 升序，通用配餐（'0'）永远排最后
        const groupOrder = (row: any) => (String(row.cuisineId) === '0' ? 999 : (Number(row.cuisineId) || 0));
        const orderedGroups = [...groups.values()].sort((a: any, b: any) => groupOrder(a) - groupOrder(b));
        for (const group of orderedGroups) {
            group.recipes.sort((a: any, b: any) => (Number(a.dishId) || 0) - (Number(b.dishId) || 0));
            group.ownedCount = group.recipes.filter((row: any) => row.hasProgress).length;
            group.learnedCount = group.recipes.filter((row: any) => row.learned).length;
        }

        return {
            cuisineId: recipes.cuisineId,
            cuisineChangesUsed: recipes.cuisineChangesUsed,
            settings: recipes.settings,
            dishTotal: (catalog.dishes || []).length,
            ingredients: (catalog.ingredients || []).map((row: any) => ingredientDto(String(row.ingredientId))),
            groups: orderedGroups,
        };
    }

    /**
     * 候选雇员（StaffCandidate）→ 前端契约。
     *
     * 坑：候选跟在岗 Staff **不是一个形状**，proto 里没有 staff_id / job / hire_state /
     * hire_cost / tier_id（见 `core/src/proto/restaurantpb.proto:1042-1052`）：
     *   Profile target = 1;  RestaurantBrief shop = 2;  repeated Buff buffs = 3;
     *   int32 state = 4;  int64 end_at = 5;  RestaurantBrief employer_shop = 6;
     *   repeated HireCostPreview hire_costs = 7;  int32 working_job = 8;  int64 cfg_id = 9;
     * 其中 `HireCostPreview { int64 tier_id = 1; int64 wage = 2; int64 hire_sec = 3; }`
     * (`restaurantpb.proto:1034-1038`)。之前按 staff_id / profile.job / hire_state /
     * hire_cost / tier_id 读全是 undefined，而 int64String(undefined) 返回 '0'，面板于是
     * 整列显示「0 / 未定 / 档位 0 / —」，5 行的 :key 还全撞成 '0'。
     *
     * 档位是**雇佣时长档**（`staff_tiers`: 1=6小时 2=12小时 3=24小时），一个候选带 3 档费用；
     * 前端确认框一次只发一个 tierId，这里取最小档当默认，另外回 hireCosts[] 供以后做档位选择。
     * HireCostPreview 不带道具 id，itemId 只能按美食金币（COIN_ITEM_ID）填；真正扣什么
     * 道具以 HireStaffResponse.total_cost 为准（hireStaff 已原样回给前端）。
     */
    function staffCandidateDto(candidate: any, index: number) {
        const target = candidate?.target || null;
        const gidNum = num(target?.gid);
        const cfgNum = num(candidate?.cfg_id);
        const job = num(candidate?.working_job);
        const costs = (Array.isArray(candidate?.hire_costs) ? candidate.hire_costs : [])
            .map((cost: any) => {
                const tierId = num(cost?.tier_id);
                const tier = staffTierById.get(tierId) || null;
                return {
                    tierId,
                    tierName: tier?.name || '',
                    wage: str(cost?.wage),
                    wageNum: num(cost?.wage),
                    hireSec: num(cost?.hire_sec) || Number(tier?.hireSec) || 0,
                };
            })
            .sort((a: any, b: any) => (a.tierId || 99) - (b.tierId || 99));
        // 一档都没有的候选（比如服务端没下费用预览）照样要能显示，只是 tierId/tierName 留空。
        const primary: any = costs[0] || null;
        return {
            staffId: gidNum > 0 ? str(target?.gid) : (cfgNum > 0 ? str(candidate?.cfg_id) : `candidate-${index}`),
            cfgId: cfgNum > 0 ? str(candidate?.cfg_id) : '',
            gid: gidNum > 0 ? str(target?.gid) : '',
            name: String(target?.name || ''),
            avatarUrl: String(target?.avatar_url || ''),
            avatarId: num(target?.avatar_id),
            source: num(target?.source),
            job,
            jobName: job === STAFF_JOB.COOK ? '厨师' : job === STAFF_JOB.WAITER ? '服务员' : job === STAFF_JOB.GUARD ? '保安' : '未定',
            hireState: num(candidate?.state),
            endAt: num(candidate?.end_at) > 0 ? str(candidate?.end_at) : '',
            tierId: primary?.tierId || 0,
            tierName: primary?.tierName || '',
            hireSec: primary?.hireSec || 0,
            hireCost: primary && primary.wageNum > 0 ? {
                itemId: COIN_ITEM_ID,
                count: primary.wage,
            } : null,
            hireCosts: costs.map((cost: any) => ({
                tierId: cost.tierId,
                tierName: cost.tierName,
                hireSec: cost.hireSec,
                itemId: COIN_ITEM_ID,
                count: cost.wage,
            })),
            /** 特长（自动雇佣按品阶/岗位对口打分，F-23）。之前没暴露，面板也看不到候选人特长。 */
            buffs: Array.isArray(candidate?.buffs) ? candidate.buffs.map(buffDto) : [],
            /** 候选是否已在别人店里上班（好友候选被别家雇佣时不能再雇）。 */
            employerShop: !!candidate?.employer_shop,
        };
    }

    /** 雇员页：直接用 GetRestaurant 里的 staffs，再补上岗位上限。 */
    async function getRestaurantStaff() {
        const restaurant = await readRestaurant();
        if (!restaurant) return { created: false, staffs: [], candidates: [], limit: 0 };
        const dto = restaurantDto(restaurant, { coin: '0', bpPoint: '0', takeout: [] }, null);
        // 候选人要单独拉（GetStaffCandidates），失败不影响在岗列表
        let candidates: any[] = [];
        let overview: any = null;
        try {
            const reply = await rpc(STAFF_SERVICE, 'getStaffCandidates', 'GetStaffCandidatesRequest', 'GetStaffCandidatesResponse', {});
            candidates = Array.isArray(reply?.candidates)
                ? reply.candidates.map((candidate: any, index: number) => staffCandidateDto(candidate, index))
                : [];
        } catch (error: any) {
            logWarn('餐厅', `餐厅雇员候选读取失败：${error?.message || error}`, { module: 'restaurant', event: '餐厅候选' });
        }
        if (dto.staffs.length > 0) {
            overview = await readWageOverview().catch(() => null);
        }
        return {
            created: true,
            staffs: dto.staffs,
            candidates,
            limit: dto.limits.employeeLimit,
            overview,
            tiers: catalog.staff_tiers,
        };
    }

    /**
     * 雇主状态（自动雇佣用，F-23）：`max_staffs` 与 `quotas` 只在
     * `GetEmployOverviewReply.employer_state` 里（`restaurantpb.proto:940-951`），
     * `Restaurant` 消息本身没有这两个字段，所以自动雇佣不能只靠巡查快照。
     *
     * `StaffQuota.max === 0` 的含义是「该岗位无单岗上限，只受 max_staffs 总人数限制」，
     * 不是「没有位置」——判定逻辑在 services/restaurant/auto-staff.ts 的 staffVacancy。
     */
    async function getRestaurantEmployerState() {
        const overview = await rpc(STAFF_SERVICE, 'getEmployOverview', 'GetEmployOverviewRequest', 'GetEmployOverviewResponse');
        const employer = overview?.employer_state || null;
        return {
            capacity: num(employer?.max_staffs),
            staffs: Array.isArray(employer?.staffs) ? employer.staffs.map(staffDto) : [],
            quotas: Array.isArray(employer?.quotas) ? employer.quotas.map((quota: any) => ({
                job: num(quota?.job),
                count: num(quota?.count),
                max: num(quota?.max),
            })) : [],
            /** 今日已激活特长（跨雇员全局，自动雇佣去重时要用）。 */
            todayBuffs: Array.isArray(overview?.active_buffs) ? overview.active_buffs.map(buffDto) : [],
        };
    }

    /** 人才市场候选（自动雇佣视图）；读失败降级成空列表，不影响巡查本身。 */
    async function getRestaurantHireCandidates() {
        try {
            const reply = await rpc(STAFF_SERVICE, 'getStaffCandidates', 'GetStaffCandidatesRequest', 'GetStaffCandidatesResponse', {});
            return Array.isArray(reply?.candidates)
                ? reply.candidates.map((candidate: any, index: number) => staffCandidateDto(candidate, index))
                : [];
        } catch (error: any) {
            logWarn('餐厅', `餐厅雇佣候选读取失败：${error?.message || error}`, { module: 'restaurant', event: '餐厅候选' });
            return [];
        }
    }

    /**
     * 家具库存（GetBuildInventory）。
     *
     * 坑：`GetBuildInventoryReply.furnitures` 是 repeated **Furniture**（每件家具一个实例），
     * 字段是 instance_id / item_id / level / placement / skin.skin_id / buffs，
     * **没有 furniture_id、没有 skin_id、更没有 count**。之前按 `f.furniture_id / f.skin_id / f.count`
     * 读全是 undefined，面板「家具库存」因此每项都是空 id、空数量，看起来什么都没显示。
     * 现在按 item_id 聚合成「家具 + 各皮肤件数 + 总数」。
     */
    async function getRestaurantBuild() {
        const restaurant = await readRestaurant();
        if (!restaurant) return { created: false };
        const dto = restaurantDto(restaurant, { coin: '0', bpPoint: '0', takeout: [] }, null);
        const result: any = { created: true, build: dto.build, score: dto.build.score, expansion: dto.build.expansion };
        try {
            const inventory = await rpc(BUILD_SERVICE, 'getBuildInventory', 'GetBuildInventoryRequest', 'GetBuildInventoryReply', {});
            const instances = Array.isArray(inventory?.furnitures) ? inventory.furnitures : [];
            const aggregated = new Map<string, any>();
            for (const instance of instances) {
                const furnitureId = str(instance?.item_id);
                if (!furnitureId || furnitureId === '0') continue;
                const skinId = str(instance?.skin?.skin_id);
                const meta = furnitureById.get(furnitureId) || null;
                if (!aggregated.has(furnitureId)) {
                    // 占格/朝向几何（F-52）：背包格子也要能画占地，按家具 id 索引。
                    aggregated.set(furnitureId, attachFurnitureGeometry({
                        furnitureId,
                        furnitureType: meta?.furnitureType || '',
                        name: meta?.furnitureType || `家具 #${furnitureId}`,
                        score: Number(meta?.score) || 0,
                        count: 0,
                        skins: [] as any[],
                    }));
                }
                const row = aggregated.get(furnitureId);
                row.count += 1;
                const skinRow = row.skins.find((skin: any) => skin.skinId === skinId);
                if (skinRow) skinRow.count += 1;
                else row.skins.push({ skinId, count: 1, level: num(instance?.level) });
            }
            result.inventory = {
                furnitures: [...aggregated.values()].sort((a, b) => b.count - a.count),
                instances: instances.map((instance: any) => ({
                    instanceId: str(instance?.instance_id),
                    furnitureId: str(instance?.item_id),
                    skinId: str(instance?.skin?.skin_id),
                    level: num(instance?.level),
                    placed: !!instance?.placement,
                })),
                /** 已解锁的皮肤（服务端直接给 skin_id 列表）。 */
                skinIds: (Array.isArray(inventory?.skin_ids) ? inventory.skin_ids : []).map(str),
                totalCount: instances.length,
                limitByType: Object.fromEntries(Object.entries(inventory?.limit_by_furniture_type || {}).map(([k, v]: any) => [k, str(v)])),
                ownedByType: Object.fromEntries(Object.entries(inventory?.owned_by_furniture_type || {}).map(([k, v]: any) => [k, str(v)])),
            };
            result.redDot = inventory?.red_dot ? {
                newFurnitureIds: (inventory.red_dot.new_furniture_ids || []).map(str),
                newSkinIds: (inventory.red_dot.new_skin_ids || []).map(str),
                unlockedFurnitureIds: (inventory.red_dot.unlocked_furniture_ids || []).map(str),
                unlockedSkinIds: (inventory.red_dot.unlocked_skin_ids || []).map(str),
            } : null;
        } catch (error: any) {
            logWarn('餐厅', `餐厅家具库存读取失败：${error?.message || error}`, { module: 'restaurant', event: '餐厅家具' });
        }
        // 预设布局（GetLayoutSet）在客户端里只有定义、没有任何调用点，服务端也没注册，
        // 一调就回 1020002（ErrUnknownMethod），所以这里不再请求它：布局只用 GetRestaurant
        // 自带的 layout，前端配合 inventory + catalog 画家具与分类。
        const activeLayout = result.build?.layout || null;
        result.layouts = activeLayout ? [{
            layoutId: activeLayout.layoutId,
            name: activeLayout.name,
            slot: activeLayout.slot,
            mapId: activeLayout.mapId,
            furnitureCount: activeLayout.furnitureCount,
            active: true,
        }] : [];
        result.slots = [];
        // 配置侧：分类、价位、扩建条件，前端用来画商店
        result.catalog = {
            zones: catalog.zones,
            // 图鉴要「显示得全」：每件家具把皮肤表里的全部皮肤一起带出去（原 defaultSkins 只有 1~5 个），
            // 前端用 furnitureIconUrl(skinId) 逐个取图。
            // 占格与朝向几何（F-52）：装修房间的可视化要按 grid 画占地，数据来自
            // gameConfig/restaurant/RestaurantFurniture.json（72 条），见 ./furniture-geometry.ts。
            furniture: catalog.furniture.map((item: any) => attachFurnitureGeometry({
                ...item,
                skins: (skinsByFurnitureId.get(String(item.id)) || []).map((skin: any) => ({
                    skinId: String(skin.skinId),
                    score: Number(skin.score) || 0,
                    disabled: !!skin.disabled,
                })),
            })),
            furnitureSkinSets,
            furnitureLevelNeed: catalog.furniture_level_need,
            decoTypeA: catalog.deco_type_a,
            decoTypeB: catalog.deco_type_b,
        };
        return result;
    }

    /**
     * 结算订单：ProcessOrders。服务端只在这里真正落金币/经验，
     * 客户端模拟完顾客离席后必须调一次，否则订单一直挂在 open_orders 里。
     */
    async function processRestaurantOrders(payloadOverride?: any) {
        return serializeMutation(async () => {
            // allowEmpty：即使没有到点订单也发一次 ProcessOrders（只带 timestamp）。
            // 离线结算没有独立 RPC，只能靠 ProcessOrders 触发入账；之前 claimRestaurantOffline
            // 走这里时被 skipped 提前返回，连请求都没发，离线收益永远领不到（2026-12-31 修正）。
            const allowEmpty = payloadOverride?.allowEmpty === true;
            const input: any = payloadOverride && typeof payloadOverride === 'object'
                ? { ...payloadOverride }
                : {};
            delete input.allowEmpty;
            // 服务端按毫秒校验 timestamp；传秒会被静默丢弃（不报 rejected_order）
            if (input.timestamp === undefined) input.timestamp = str(Date.now());
            // 结算必须显式带 checkout_order_ids；只传 timestamp 服务端不会结算任何单。
            // 未指定时从 open_orders 里取所有已到点（checkout_at_ms 已过）的订单。
            if (input.checkout_order_ids === undefined) {
                const restaurant = await readRestaurant().catch(() => null);
                const nowMs = Date.now();
                const readyIds = (Array.isArray(restaurant?.open_orders) ? restaurant.open_orders : [])
                    .filter((order: any) => {
                        const checkout = Number(str(order?.checkout_at_ms));
                        return checkout > 0 && serverTimeToLocalMs(checkout) <= nowMs;
                    })
                    .map((order: any) => Number(str(order?.order_id)))
                    .filter((id: number) => Number.isFinite(id) && id > 0);
                input.checkout_order_ids = readyIds;
            }
            if (!Array.isArray(input.checkout_order_ids) || input.checkout_order_ids.length === 0) {
                if (!allowEmpty) {
                    return {
                        processed: 0, accepted: 0, receipts: [], rejected: [], results: [],
                        totalCoin: '0', totalExp: '0', skipped: true,
                    };
                }
                input.checkout_order_ids = [];
            }
            const reply = await rpc(ORDER_SERVICE, 'processOrders', 'ProcessOrdersRequest', 'ProcessOrdersReply', input);
            const receipts = (Array.isArray(reply?.receipts) ? reply.receipts : []).map((raw: any) => ({
                orderId: str(raw?.order_id),
                placeId: str(raw?.place_id),
                mainDishId: str(raw?.main_dish_id),
                sideDishId: str(raw?.side_dish_id),
                coin: str(raw?.coin),
                exp: str(raw?.exp),
            }));
            const rejected = (Array.isArray(reply?.rejected_checkouts) ? reply.rejected_checkouts : []).map((raw: any) => ({
                orderId: str(raw?.order_id),
                reason: num(raw?.reason),
                retryAfterMs: str(raw?.retry_after_ms),
            }));
            return {
                processed: receipts.length,
                accepted: receipts.length,
                receipts,
                rejected,
                results: receipts,
                totalCoin: receipts.reduce((sum: bigint, r: any) => sum + BigInt(r.coin || '0'), 0n).toString(),
                totalExp: receipts.reduce((sum: bigint, r: any) => sum + BigInt(r.exp || '0'), 0n).toString(),
            };
        });
    }

    /** 布局里已摆放的桌椅实例（item_id=18010001）即 place_id；拿不到时退化为 1..N 序号。 */
    function tablePlaceIds(restaurant: any, fallbackLimit = 8): string[] {
        const furnitures = Array.isArray(restaurant?.layout?.furnitures) ? restaurant.layout.furnitures : [];
        const tableIds: string[] = furnitures
            .filter((f: any) => str(f?.item_id) === '18010001' && Number(str(f?.instance_id)) > 0)
            .map((f: any) => String(str(f.instance_id)));
        const unique = [...new Set(tableIds)];
        if (unique.length) return unique.sort((a, b) => Number(a) - Number(b));
        return Array.from({ length: Math.max(1, Math.min(60, fallbackLimit)) }, (_, i) => String(i + 1));
    }

    /**
     * 模拟顾客落座：ProcessOrders { orders: [{ place_id, client_order_id }], timestamp }。
     * 服务端只在收到客户端上报的落座订单后才往 open_orders 挂单；
     * 只做结算不落座的话，「在座与到点」永远为 0，ProcessOrders 也无单可结。
     */
    async function placeRestaurantOrders(payloadOverride?: any) {
        return serializeMutation(async () => {
            const restaurant = await readRestaurant();
            if (!restaurant) fail('餐厅状态读取失败', 'RESTAURANT_NOT_FOUND');
            const openOrders = Array.isArray(restaurant.open_orders) ? restaurant.open_orders : [];
            const occupied = new Set(openOrders.map((order: any) => str(order?.place_id)));
            const tables = tablePlaceIds(restaurant, 8);
            const free = tables.filter((id: string) => !occupied.has(id));
            const requested = Math.min(free.length, num(payloadOverride?.count) || 3);
            if (requested <= 0) {
                return { placed: 0, skipped: true, freePlaces: 0, rejected: [], notice: '没有空闲桌椅' };
            }
            const baseClientOrderId = Date.now();
            const orders = free.slice(0, requested).map((placeId: string, i: number) => ({
                place_id: Number(placeId),
                client_order_id: baseClientOrderId + i,
            }));
            const reply = await rpc(ORDER_SERVICE, 'processOrders', 'ProcessOrdersRequest', 'ProcessOrdersReply', {
                orders,
                timestamp: str(Date.now()),
            });
            const accepted = (Array.isArray(reply?.accepted_orders) ? reply.accepted_orders : []).map((o: any) => ({
                orderId: str(o?.order_id),
                placeId: str(o?.place_id),
                mainDishId: str(o?.main_dish_id),
                sideDishId: str(o?.side_dish_id),
                createdAtMs: str(o?.created_at_ms),
                checkoutAtMs: str(o?.checkout_at_ms),
                clientOrderId: str(o?.client_order_id),
            }));
            const rejected = (Array.isArray(reply?.rejected_orders) ? reply.rejected_orders : []).map((o: any) => ({
                placeId: str(o?.place_id),
                reason: num(o?.reason),
                clientOrderId: str(o?.client_order_id),
            }));
            const flow = reply?.flow_control || null;
            return {
                placed: accepted.length,
                accepted,
                rejected,
                freePlaces: free.length,
                flowControl: flow ? {
                    tokenWindow: str(flow.token_window),
                    maxSpeedupRate: str(flow.max_speedup_rate),
                    speedupThreshold: str(flow.speedup_threshold),
                } : null,
                notice: `招待顾客 ${accepted.length} 桌${rejected.length ? `，拒绝 ${rejected.length}` : ''}`,
            };
        });
    }

    /** 补货：RestockDish，slot 指定槽位；all=true 表示全部补满（用 all 字段）。 */
    async function restockRestaurantDish(slot?: unknown, all?: unknown) {
        return serializeMutation(async () => {
            const runRestock = (input: any) => rpc(
                RECIPE_SERVICE, 'restockDish', 'RestockDishRequest', 'RestockDishReply', input,
            );
            const mapReply = (reply: any) => ({
                // RestockDishReply 里是 repeated DishSlot slots（不是单个 slot），按数组解析。
                slots: (Array.isArray(reply?.slots) ? reply.slots : [])
                    .map((raw: any) => dishSlotDto(raw, num(raw?.slot_type)))
                    .filter(Boolean),
                costs: (reply?.costs || []).map(itemDto),
                raw: reply ? Object.keys(reply) : [],
            });
            if (!all) {
                if (slot == null) fail('补货需要指定 slot 或 all', 'RESTAURANT_BAD_REQUEST');
                const mapped = mapReply(await runRestock({ slot: { slot_id: str(slot) } }));
                return { ...mapped, slot: mapped.slots[0] || null };
            }
            // 官方 RestockDish(all=true) 在当前服务端会返回 1000020（请求参数错误）：
            // 一键补货改为逐槽位调用官方 RestockDish，单个失败不影响其它槽位。
            const restaurant = await readRestaurant();
            if (!restaurant) fail('餐厅尚未开业，无法补货', 'RESTAURANT_NOT_CREATED');
            const dto = dishSlotsDto(restaurant?.dish_slots, num(restaurant?.profile?.level));
            const targets: any[] = [...(dto.mainSlots || []), ...(dto.sideSlots || [])]
                .filter((item: any) => item.unlocked && item.dishId && item.dishId !== '0'
                    && Number(item.capacity) > Number(item.remaining)
                    // 等旧菜售完再换菜的槽位不补货，否则旧菜一直满仓、策略换菜永远换不掉。
                    && !isSelectWaitingSlot(item.slotId, item.dishId));
            const slots: any[] = [];
            const costMap = new Map<string, any>();
            const failures: string[] = [];
            let completed = 0;
            for (const target of targets) {
                const count = Math.max(1, Number(target.capacity) - Number(target.remaining));
                try {
                    const mapped = mapReply(await runRestock({
                        slot: { slot_id: str(target.slotId), dish_id: str(target.dishId), count: str(count) },
                    }));
                    slots.push(...mapped.slots);
                    for (const cost of mapped.costs) {
                        const prev = costMap.get(String(cost.id));
                        if (prev) prev.count = String(Number(prev.count || 0) + Number(cost.count || 0));
                        else costMap.set(String(cost.id), { ...cost });
                    }
                    completed += 1;
                } catch (error: any) {
                    failures.push(`${target.slotId}: ${error?.message || error}`);
                }
            }
            if (!completed && failures.length) fail(`补货失败：${failures[0]}`, 'RESTAURANT_RESTOCK_FAILED');
            return {
                slots,
                slot: slots[0] || null,
                costs: [...costMap.values()],
                raw: [],
                completed,
                failures,
            };
        });
    }

    /** 上架一道菜：ReplaceDish（slot_id + dish_id）。 */
    async function replaceRestaurantDish(slotId: unknown, dishId: unknown) {
        return serializeMutation(async () => {
            if (slotId == null || dishId == null) fail('上架需要 slotId 与 dishId', 'RESTAURANT_BAD_REQUEST');
            const reply = await rpc(RECIPE_SERVICE, 'replaceDish', 'ReplaceDishRequest', 'ReplaceDishReply', {
                slot_id: str(slotId), dish_id: str(dishId),
            });
            return { slot: reply?.slot || null };
        });
    }

    /** 回收菜品换金币：RecycleDish（slot_id + dish_id + count）。 */
    async function recycleRestaurantDish(slotId: unknown, dishId: unknown, count: unknown = 1) {
        return serializeMutation(async () => {
            const slot = str(slotId);
            const dish = str(dishId);
            if (slotId == null || dishId == null || !slot || slot === '0' || !dish || dish === '0') {
                fail('回收菜品需要 slotId 与 dishId', 'RESTAURANT_BAD_REQUEST');
            }
            const amount = Number(count);
            if (!Number.isFinite(amount) || !Number.isInteger(amount) || amount < 1) {
                fail('回收数量必须是正整数', 'RESTAURANT_BAD_REQUEST');
            }
            const reply = await rpc(RECIPE_SERVICE, 'recycleDish', 'RecycleDishRequest', 'RecycleDishReply', {
                slot_id: slot, dish_id: dish, count: String(amount),
            });
            return { slot: reply?.slot || null, coin: str(reply?.coin), rewards: (reply?.rewards || []).map(itemDto) };
        });
    }

    /**
     * 可研发判定（前后端统一口径）：直接用 readRecipeProgress 算好的 researchable。
     * 口径 = 未学会、不在研发中、配置有 research_cost，且
     *        state === RESEARCHABLE(1)，或 state === UNKNOWN(0) 但属于当前菜系。
     * 兼容旧行（没有 researchable 字段时）只认 state === 1，不再把 0 当可研发。
     */
    function isRecipeResearchable(row: any): boolean {
        if (!row) return false;
        if (typeof row.researchable === 'boolean') return row.researchable;
        return row.hasProgress !== false && !row.learned && !row.research && num(row.state) === RECIPE_STATE.RESEARCHABLE;
    }

    /** 服务端「必须先试配成功才能研发」错误码（RestaurantRecipeTrialRequired）。 */
    const RECIPE_TRIAL_REQUIRED = 1054208;
    /**
     * 1054209 = 「试配食材种类数错误」（RestaurantRecipeTrialCountInvalid）。
     * 老服务端只回文案不给码，所以码和文案两种都认（见 isTrialCountError）。
     */
    const RECIPE_TRIAL_COUNT_INVALID = 1054209;
    const TRIAL_COUNT_MESSAGE_PATTERN = /试配食材种类数|食材种类数(?:错误|不对)/;
    function isTrialCountError(error: any): boolean {
        if (Number(error?.code) === RECIPE_TRIAL_COUNT_INVALID) return true;
        return TRIAL_COUNT_MESSAGE_PATTERN.test(String(error?.errorMessage || error?.message || error || ''));
    }

    /**
     * 试配探测的本地记录（F-20）：按菜谱记住「服务端要几种食材」和已经试过的组合。
     * 这份记录必须跨进程存活 —— 一次研发要跨好几轮巡查，记在内存里等于每轮都从零猜。
     */
    const TRIAL_PROBE_FILE = getDataFile('restaurant-trial-probe.json');
    function readTrialProbeState(): any {
        const state = readJsonFile(TRIAL_PROBE_FILE, () => ({ dishes: {} }));
        if (!state || typeof state !== 'object' || !state.dishes || typeof state.dishes !== 'object') return { dishes: {} };
        return state;
    }
    function saveTrialProbeDish(dishId: string, patch: { requiredCount?: number, tried?: string[] } | null): void {
        const state = readTrialProbeState();
        if (patch === null) delete state.dishes[dishId];
        else state.dishes[dishId] = { ...(state.dishes[dishId] || {}), ...patch };
        try { writeJsonFileAtomic(TRIAL_PROBE_FILE, state); } catch { /* 记录写不进去不该阻断研发 */ }
    }

    /**
     * 统一动作入口（actions.ts）：开业 / 试做 / 揭示配方 / 雇佣 / 装修保存 / 商城 /
     * 活动领奖 / 拜访好友 / 已读标记。依赖内部函数，所以在闭包里实例化。
     * 放在试配函数之前：trialDishForResearch 要用它的 raw 版本，而被依赖的内部函数
     * 都是函数声明（已提升），提前实例化不受影响。
     */
    const actions = createRestaurantActions({
        types, rpc, sender, readRestaurant, str, num, itemDto, fail, serializeMutation,
        dishById, ingredientById, ingredientDto,
        enterHostScene, leaveHostScene, openRestaurantVisit, summarizeVisitorView,
        readRestaurantTasks,
    });

    /**
     * 自动试配（F-20）：ResearchRecipe 被 1054208 拦住时，揭示配方后**试探**出正确的食材组合。
     *
     * 以前只把揭示出来的整组 id 提交一次：服务端要的种类数不对就回 1054209，这一轮就废了，
     * 那道菜从此永远研发不出来。现在按池子做有界探测：
     *   1. 池子 = 该菜谱自己揭示出来的 ingredient_ids（绝不拿全局食材表凑）；
     *   2. 先按池子大小整组试一次；回 1054209 就把目标种类数退一格（learnRequiredCount），
     *      并在同一轮里继续试新规模的组合，单轮上限 TRIAL_ROUND_LIMIT(8) 次；
     *   3. 单次规模用 maxTrialsFor 反推预算，组合按字典序枚举、跳过已试过的；
     *   4. 学到的种类数与已试组合写进 restaurant-trial-probe.json，下一轮接着探，不重复烧钱；
     *   5. 池子凑不出目标种类数时直接放弃该菜（不退化成一堆随机组合）。
     * 注意：调用方已在 serializeMutation 里，这里必须用 actions 的 raw 版本，不能再包一层串行器。
     */
    async function trialDishForResearch(dishId: string, row: any) {
        const known = Array.isArray(row?.trial?.ingredientIds)
            ? row.trial.ingredientIds.map((id: any) => str(id)).filter((id: string) => id && id !== '0')
            : [];
        let ingredientIds: string[] = known;
        let revealed = false;
        const costs: any[] = [];
        if (!ingredientIds.length) {
            const revealedReply = await actions.doRevealRecipe({ dishId });
            ingredientIds = (Array.isArray(revealedReply?.ingredientIds) ? revealedReply.ingredientIds : [])
                .map((id: any) => str(id)).filter((id: string) => id && id !== '0');
            revealed = true;
            for (const cost of (revealedReply?.costs || [])) costs.push(cost);
        }
        if (!ingredientIds.length) {
            return { matched: false, revealed, ingredientIds, costs, reason: '揭示配方后没有拿到配方食材' };
        }
        const pool: string[] = Array.from(new Set(ingredientIds));
        const record = (readTrialProbeState().dishes || {})[dishId] || {};
        const tried = new Set<string>(Array.isArray(record.tried) ? record.tried.map(String) : []);
        let requiredCount: number = Number(record.requiredCount) > 0
            ? Math.min(Number(record.requiredCount), pool.length)
            : pool.length;
        let attempts = 0;
        let lastIds: string[] = ingredientIds;
        let lastFailCount: any = null;
        const abandon = (reason: string) => ({ matched: false, revealed, ingredientIds: lastIds, costs, failCount: lastFailCount, trials: attempts, requiredCount, reason });

        while (attempts < TRIAL_ROUND_LIMIT) {
            const budget = Math.min(TRIAL_ROUND_LIMIT, maxTrialsFor(pool.length, requiredCount));
            if (attempts >= budget) break;
            const combos = ingredientCombinations(pool, requiredCount).filter(ids => !tried.has(combinationKey(ids)));
            if (!combos.length) {
                // 当前规模已经试遍：池子凑不出这个种类数，或组合都被试过 —— 该菜放弃，等下轮揭示出新食材再说。
                return abandon(pool.length < requiredCount
                    ? `该菜谱只有 ${pool.length} 种食材，凑不出 ${requiredCount} 种的组合`
                    : `试配未匹配：已试遍 ${requiredCount} 种食材的全部组合`);
            }
            const ids = combos[0];
            attempts += 1;
            lastIds = ids;
            let trialReply: any = null;
            try {
                trialReply = await actions.doTrialRecipe({ dishId, ingredientIds: ids });
            } catch (error: any) {
                if (!isTrialCountError(error)) throw error;
                // 种类数不对：把刚刚提交的数量退一格当作下一次的目标，并记住这次组合试过了。
                tried.add(combinationKey(ids));
                requiredCount = learnRequiredCount(ids.length);
                saveTrialProbeDish(dishId, { requiredCount, tried: [...tried] });
                if (pool.length < requiredCount) {
                    return abandon(`该菜谱只有 ${pool.length} 种食材，凑不出 ${requiredCount} 种的组合`);
                }
                continue;
            }
            tried.add(combinationKey(ids));
            lastFailCount = trialReply?.trial?.failCount ?? null;
            if (trialReply?.matched) {
                // 学到了就清掉探测记录，下次这道菜不用再猜。
                saveTrialProbeDish(dishId, null);
                return {
                    matched: true,
                    revealed,
                    ingredientIds: ids,
                    costs,
                    failCount: lastFailCount,
                    trials: attempts,
                    requiredCount,
                    reason: '',
                };
            }
            saveTrialProbeDish(dishId, { requiredCount, tried: [...tried] });
        }
        return abandon(`试配未匹配：本轮试了 ${attempts} 次（${requiredCount} 种食材的组合），下轮继续`);
    }

    /**
     * 开始研发一道菜：ResearchRecipe（dish_id）。
     * 先读一次 GetAllRecipeProgress 做前置判断 —— 已学会 / 正在研发 / 不是可研发就直接跳过，
     * 不把必然失败的请求打给服务器（跟补货、清垃圾那些「先检测再执行」一个口径）。
     * 服务端要求先试配成功时（1054208），自动揭示配方 + 试配一次再重发 ResearchRecipe。
     */
    async function researchRestaurantDish(dishId: unknown) {
        const target = str(dishId);
        if (!target || target === '0') fail('研发需要 dishId', 'RESTAURANT_BAD_REQUEST');
        return serializeMutation(async () => {
            const progress = await readRecipeProgress();
            const row = (Array.isArray(progress?.recipes) ? progress.recipes : [])
                .find((item: any) => String(item.dishId) === target) || null;
            if (row && row.learned) return { dishId: target, skipped: true, reason: '这道菜已经学会' };
            if (row && (row.researching || row.research)) return { dishId: target, skipped: true, reason: '这道菜正在研发中' };
            if (!row) return { dishId: target, skipped: true, reason: '这道菜还没有解锁（服务端没有进度）' };
            if (!isRecipeResearchable(row)) {
                const meta = dishById.get(target) || null;
                if (!dishResearchCost(meta)) return { dishId: target, skipped: true, reason: '这道菜不支持研发（配置没有研发配方）' };
                if (String(meta?.cuisineId || '') !== String(progress?.cuisineId || '')) {
                    return { dishId: target, skipped: true, reason: '只能研发当前菜系的菜，先切换菜系' };
                }
                return { dishId: target, skipped: true, reason: `菜谱状态 ${num(row.state)} 不可研发` };
            }
            let reply: any = null;
            let trialInfo: any = null;
            try {
                reply = await rpc(RECIPE_SERVICE, 'researchRecipe', 'ResearchRecipeRequest', 'ResearchRecipeReply', {
                    dish_id: target,
                });
            } catch (error: any) {
                if (Number(error?.code) !== RECIPE_TRIAL_REQUIRED) throw error;
                trialInfo = await trialDishForResearch(target, row);
                if (!trialInfo.matched) {
                    return {
                        dishId: target,
                        skipped: true,
                        trialed: false,
                        trial: trialInfo,
                        reason: trialInfo.reason || '试配未成功，无法开始研发',
                    };
                }
                reply = await rpc(RECIPE_SERVICE, 'researchRecipe', 'ResearchRecipeRequest', 'ResearchRecipeReply', {
                    dish_id: target,
                });
            }
            const recipe: any = reply?.recipe || null;
            const research: any = recipe?.research_progress || null;
            return {
                dishId: target,
                skipped: false,
                trialed: !!trialInfo,
                trial: trialInfo,
                costs: [...((trialInfo?.costs) || []), ...((reply?.costs || []).map(itemDto))],
                state: recipe ? num(recipe.recipe_state) : null,
                research: research ? {
                    startAtMs: str(research.start_at_ms),
                    durationMs: str(research.duration_ms),
                    endAtMs: str(research.end_at_ms),
                } : null,
            };
        });
    }

    /**
     * 自动上架：把「已学会但还没上架」的菜摆到同类型槽位。
     *   1. 同类型（主餐/配餐）已解锁槽位里优先填空槽位（slotId 小的优先）；
     *   2. 没有空槽位时，只有新菜解锁等级更高（同等级比卖价更高）才替换，且挑最弱的一个
     *      （解锁等级最低、卖价最低）换，不会拿低级菜把高级菜顶掉；
     *   2.1 库存护栏（2026-12-31）：旧菜还有库存（remaining > 0）的槽位一律不替换 —— ReplaceDish
     *      会丢掉旧菜剩余库存，等旧菜售罄（remaining === 0）后再换；
     *   3. 每次调用最多上架一道（一次 ReplaceDish），下一轮巡查再看还有没有。
     * 本身不进 serializeMutation —— replaceRestaurantDish 自己会进。
     */
    async function autoListRestaurantDish(dishId?: unknown) {
        const only = str(dishId);
        const restaurant = await readRestaurant();
        if (!restaurant) return { skipped: true, reason: '餐厅还没开业' };
        const dto = restaurantDto(restaurant, { coin: '0', bpPoint: '0', takeout: [] }, null);
        const slots = (dto.dishSlots?.all || []).filter((slot: any) => slot.unlocked);
        const placed = new Set(slots
            .filter((slot: any) => slot.dishId && slot.dishId !== '0')
            .map((slot: any) => String(slot.dishId)));
        const progress = await readRecipeProgress();
        const learned = (Array.isArray(progress?.recipes) ? progress.recipes : [])
            .filter((row: any) => row.learned && !placed.has(String(row.dishId)))
            .filter((row: any) => !only || only === '0' || String(row.dishId) === only)
            .sort((a: any, b: any) => (Number(b.unlockLevel) || 0) - (Number(a.unlockLevel) || 0));
        if (!learned.length) return { skipped: true, reason: '没有已学会但未上架的菜' };
        /** 被库存护栏挡下的槽位说明（有库存的旧菜槽不换，等售完）。 */
        let stockBlocked = '';
        for (const dish of learned) {
            const type = Number(dish.dishTypeCode) || DISH_SLOT_TYPE.MAIN;
            const sameType = slots.filter((slot: any) => Number(slot.slotType) === type);
            if (!sameType.length) continue;
            const empty = sameType
                .filter((slot: any) => !slot.dishId || slot.dishId === '0')
                .sort((a: any, b: any) => Number(a.slotId) - Number(b.slotId));
            let target: any = empty[0] || null;
            let replaced: any = null;
            if (!target) {
                const newLevel = Number(dish.unlockLevel) || 0;
                const newPrice = Number(dish.sellPrice?.count || 0);
                const weaker = sameType.filter((slot: any) => {
                    const occ = dishById.get(String(slot.dishId)) || null;
                    const occLevel = dishUnlockLevel(occ?.cond);
                    const occPrice = Number(occ?.sellPrice?.count || 0);
                    return newLevel > occLevel || (newLevel === occLevel && newPrice > occPrice);
                }).sort((a: any, b: any) => {
                    const metaA = dishById.get(String(a.dishId)) || null;
                    const metaB = dishById.get(String(b.dishId)) || null;
                    return (dishUnlockLevel(metaA?.cond) - dishUnlockLevel(metaB?.cond))
                        || (Number(metaA?.sellPrice?.count || 0) - Number(metaB?.sellPrice?.count || 0));
                });
                if (weaker.length) {
                    // 库存护栏：旧菜还有库存（remaining > 0）的槽位不替换 —— ReplaceDish 会丢掉旧菜
                    // 剩余库存，等旧菜售罄（remaining === 0）再换；全部有库存时本轮跳过。
                    const sellable = weaker.filter((slot: any) => !(Number(slot.remaining) > 0));
                    if (!sellable.length) {
                        stockBlocked = weaker
                            .map((slot: any) => `${dishById.get(String(slot.dishId))?.name || slot.dishId} 剩 ${Number(slot.remaining) || 0} 份`)
                            .join('、');
                    } else {
                        target = sellable[0];
                        replaced = dishById.get(String(target.dishId)) || null;
                    }
                }
            }
            if (!target) continue;
            const reply = await replaceRestaurantDish(target.slotId, dish.dishId);
            return {
                skipped: false,
                dishId: String(dish.dishId),
                name: dish.name || '',
                slotId: String(target.slotId),
                slotType: type,
                replacedDishId: replaced ? String(target.dishId) : null,
                replacedName: replaced?.name || '',
                slot: reply?.slot || null,
            };
        }
        return {
            skipped: true,
            reason: stockBlocked
                ? `槽位旧菜还没售完（${stockBlocked}），售完后再换`
                : '同类型槽位都已被更强的菜占着，没有可替换的槽位',
            waitingForSellout: !!stockBlocked,
        };
    }

    /**
     * 策略换菜（二期，2026-12-31）：按选菜策略对主餐、配餐各换一个槽 ——
     * 只换每类售价最低的槽（有已解锁空槽时先填空槽），从「已掌握但未上架」的菜里挑得分最高的
     * （level 解锁等级 / exp 经验 / profit 利润 / preferred 指定菜品），不比当前槽位强就不换；
     * 策略计算在 ./dish-policy.ts。库存护栏：目标槽旧菜还有库存时不换，登记进 selectWaiting，
     * 自动补货同时跳过这些槽，等旧菜售完下一轮再换（不丢库存）。
     * 每次每类最多 1 次 ReplaceDish；不抛业务错误以外的东西，由调用方 step 统一记账。
     */
    async function autoSelectRestaurantDishes(options: any = {}) {
        const strategy = str(options?.strategy) || 'level';
        const fallbackStrategy = str(options?.fallbackStrategy) || 'none';
        const mainDish = str(options?.mainDish) || '0';
        const sideDish = str(options?.sideDish) || '0';
        const restaurant = await readRestaurant();
        if (!restaurant) return { changed: false, detail: '餐厅还没开业', decisions: [], waiting: [] };
        const dto = restaurantDto(restaurant, { coin: '0', bpPoint: '0', takeout: [] }, null);
        const slots = dto.dishSlots?.all || [];
        const placed = new Set(slots
            .filter((slot: any) => slot.dishId && slot.dishId !== '0')
            .map((slot: any) => String(slot.dishId)));
        const progress = await readRecipeProgress();
        const learned = (Array.isArray(progress?.recipes) ? progress.recipes : [])
            .filter((row: any) => row.learned && !placed.has(String(row.dishId)))
            .map((row: any) => ({
                dishId: String(row.dishId),
                name: row.name || '',
                dishTypeCode: Number(row.dishTypeCode) || 0,
                unlockLevel: Number(row.unlockLevel) || 0,
            }));
        const plan = planDishSwaps({
            slots,
            learned,
            level: Number(dto.profile?.level) || 0,
            strategy,
            fallbackStrategy,
            mainDish,
            sideDish,
        });
        // 本轮「等旧菜售完」的槽位重新登记（上一轮的先清掉：菜换了/售罄了/没有候选了都不该再挡补货）。
        selectWaiting.clear();
        for (const wait of plan.waiting) selectWaiting.set(String(wait.slotId), String(wait.dishId));
        const details: string[] = [];
        for (const decision of plan.decisions) {
            await replaceRestaurantDish(decision.slotId, decision.replacementDishId);
            selectWaiting.delete(String(decision.slotId));
            details.push(`${decision.kindName}槽位${decision.slotId} ${decision.currentName} → ${decision.replacementName}（${decision.reason}）`);
        }
        return {
            changed: details.length > 0,
            detail: details.length
                ? details.join('；')
                : plan.waiting.length
                    ? `等旧菜售完再换：${plan.waiting.map((wait: any) => `${wait.name} 剩 ${wait.remaining} 份`).join('、')}`
                    : '没有更合适的已掌握菜品可换',
            decisions: plan.decisions,
            waiting: plan.waiting,
        };
    }

    /** 关闭策略换菜时清掉「等售完」登记，恢复这些槽位的自动补货。 */
    function clearRestaurantSelectWaiting() {
        selectWaiting.clear();
    }

    /**
     * 加速研发：SpeedUpRecipeResearch（dish_id + count，count = 消耗的时钟道具数）。
     * 服务端没有「完成研发/领研发」RPC —— 研发到 end_at_ms 由服务端自己结算成已学会；
     * 想提前完成只能靠这个接口喂时钟（道具 1035）。
     */
    async function speedUpRestaurantResearch(dishId: unknown, count: unknown = 1) {
        const target = str(dishId);
        if (!target || target === '0') fail('加速研发需要 dishId', 'RESTAURANT_BAD_REQUEST');
        const clocks = Math.max(1, Math.min(999, Math.floor(Number(count) || 1)));
        return serializeMutation(async () => {
            const progress = await readRecipeProgress();
            const row = (Array.isArray(progress?.recipes) ? progress.recipes : [])
                .find((item: any) => String(item.dishId) === target) || null;
            if (row && row.learned) return { dishId: target, skipped: true, reason: '这道菜已经学会' };
            if (!row || !(row.researching || row.research)) return { dishId: target, skipped: true, reason: '这道菜不在研发中' };
            const reply = await rpc(RECIPE_SERVICE, 'speedUpRecipeResearch', 'SpeedUpRecipeResearchRequest', 'SpeedUpRecipeResearchReply', {
                dish_id: target,
                count: str(clocks),
            });
            const recipe: any = reply?.recipe || null;
            const research: any = recipe?.research_progress || null;
            return {
                dishId: target,
                skipped: false,
                count: clocks,
                costs: (reply?.costs || []).map(itemDto),
                state: recipe ? num(recipe.recipe_state) : null,
                research: research ? {
                    startAtMs: str(research.start_at_ms),
                    durationMs: str(research.duration_ms),
                    endAtMs: str(research.end_at_ms),
                } : null,
            };
        });
    }

    /** 清垃圾：CleanTrash（好友餐厅里帮人清，拿奖励）。 */
    async function cleanRestaurantTrash() {
        return serializeMutation(async () => {
            const reply = await rpc(SOCIAL_SERVICE, 'cleanTrash', 'CleanTrashRequest', 'CleanTrashReply', {});
            const cleanResults: Record<string, any> = {};
            for (const [k, v] of Object.entries(reply?.clean_results || {})) {
                cleanResults[k] = { cleaned: !!((v as any)?.cleaned) };
            }
            return {
                trashes: (reply?.trashes || []).map((trash: any) => ({ trashId: str(trash?.trash_id) })),
                rewards: (reply?.rewards || []).map(itemDto),
                cleanedCount: str(reply?.cleaned_count),
                cleanResults,
                specialItem: reply?.special_item ? itemDto(reply.special_item) : null,
            };
        });
    }

    /** 领工资：ClaimWage（employment_ids 为空表示领全部可领）。 */
    async function claimRestaurantWage(employmentIds?: unknown) {
        return serializeMutation(async () => {
            // 只有「不传/传 null」才表示领全部；传错类型时不能静默降级成领全部工资。
            if (employmentIds !== undefined && employmentIds !== null && !Array.isArray(employmentIds)) {
                fail('employmentIds 必须是数组', 'RESTAURANT_BAD_REQUEST');
            }
            const ids = Array.isArray(employmentIds) ? employmentIds.map(str) : [];
            const reply = await rpc(STAFF_SERVICE, 'claimWage', 'ClaimWageRequest', 'ClaimWageResponse', {
                employment_ids: ids,
            });
            return {
                claimed: (reply?.claimed || []).map((row: any) => ({
                    employmentId: str(row?.employment_id),
                    wage: str(row?.wage),
                    rewards: (row?.rewards || []).map(itemDto),
                })),
                totalWage: str(reply?.total_wage),
            };
        });
    }

    /**
     * 领取离线结算。
     *
     * 离线收益没有单独的领取 RPC（RestaurantOrderService 只有 ProcessOrders 一个方法），
     * 只能靠 ProcessOrders 触发入账。之前直接调 processRestaurantOrders()，没有到点订单时
     * 会被 skipped 提前返回、连请求都不发 → 离线收益永远领不到（2026-12-31 修正）。
     * 现在传 allowEmpty：即使没有到点订单，也带 timestamp 发一次 ProcessOrders。
     */
    async function claimRestaurantOffline() {
        return serializeMutation(async () => {
            const restaurant = await readRestaurant();
            const settlement = restaurant?.offline_settlement;
            if (!settlement) return { claimed: false, reason: 'no-settlement' };
            if (!hasOfflineSettlementValue(settlement)) return { claimed: false, reason: 'empty-settlement' };
            const offlineSeconds = num(settlement.offline_seconds);
            const mainSoldCount = num(settlement.main_sold_count);
            const sideSoldCount = num(settlement.side_sold_count);
            const coin = str(settlement.coin);
            const exp = str(settlement.exp);
            log('餐厅', `领取离线收益：离线 ${offlineSeconds}s，主餐 ${mainSoldCount} 份 / 配餐 ${sideSoldCount} 份，+${coin} 金币 +${exp} 经验`, {
                module: 'restaurant', event: '餐厅离线', offlineSeconds, mainSoldCount, sideSoldCount, coin, exp,
            });
            const result = await processRestaurantOrders({ allowEmpty: true });
            // 回读一次：看服务端是否把 offline_settlement 清掉（清掉 = 已入账，用于诊断）
            const after = await readRestaurant().catch(() => null);
            const cleared = !hasOfflineSettlementValue(after?.offline_settlement);
            return {
                claimed: true,
                cleared,
                coin,
                exp,
                offlineSeconds,
                mainSoldCount,
                sideSoldCount,
                ...result,
            };
        });
    }

    // ==================== 偷学（RestaurantStudyService） ====================
    // 协议：GetStudyDispatches（我在学谁）/ GetHostLearners（谁在学我）/ GetStudyCandidates（可学目标）
    //      DispatchStudy（派学，要交学费）/ RecallStudy（召回，结算已学学分）
    //      PayStudyTuition（补交学费，结算学分）/ ExposeLearner（曝光偷学者）。
    // 全是真实经济 + 社交动作，所以自动化开关默认全关。

    /** StudyPreview：计划学多久、预计涨多少熟练度、学费上限。 */
    function studyPreviewDto(raw: any) {
        if (!raw) return null;
        return {
            planStudySec: str(raw.plan_study_sec),
            expectedProficiency: str(raw.expected_proficiency),
            maxTuition: raw.max_tuition ? itemDto(raw.max_tuition) : null,
        };
    }

    /** StudyGainResult：本次结算实际涨了多少熟练度。 */
    function studyGainDto(raw: any) {
        if (!raw) return null;
        return {
            gainedProficiency: str(raw.gained_proficiency),
            totalProficiency: str(raw.total_proficiency),
            proficiencyFull: !!raw.proficiency_full,
        };
    }

    /**
     * 结清偷师待缴学费（F-35，依据上游 bdd1a070 / 7a15698c）。
     *
     * RecallStudy 在学习者还欠着学费时会直接拒（1054111「有待缴学费」），上游的做法是降级成
     * PayStudyTuition 把 pending 的熟练度落账后继续召回。学费理论上可能是钻石（ItemInfo 1004），
     * 钻石不是自动化的常规消耗 —— 必须显式 allowDiamond 才付，否则抛 RESTAURANT_DIAMOND_PROTECTED。
     * 结不清（读不到金额 / RPC 失败）就进阻塞终态：快照把这条从 recalling / payable / studyEndAtMs
     * 里摘掉，免得每轮巡查对着不可能的召回反复打 RPC、极速模式还一直准点唤醒。
     */
    const STUDY_TUITION_DUE_CODE = 1054111;
    /** 钻石（ItemInfo 1004）：学费是它时不能自动结清。 */
    const DIAMOND_ITEM_ID = '1004';
    /** dispatchId → 阻塞原因（结不清学费的那几条）。 */
    const studyTuitionBlocked = new Map<string, string>();
    function clearStudyTuitionBlock(dispatchId?: unknown) {
        if (dispatchId == null || dispatchId === '') studyTuitionBlocked.clear();
        else studyTuitionBlocked.delete(str(dispatchId));
    }
    function isStudyTuitionDueError(error: any): boolean {
        const code = Number(error?.code)
            || Number(String(error?.message || error || '').match(/\bcode=(\d+)\b/)?.[1] || 0);
        return code === STUDY_TUITION_DUE_CODE || String(error?.message || error || '').includes('有待缴学费');
    }
    /** 读一条派遣当前待缴的学费（GetStudyDispatches 的 tuition 字段）；没有/读不到返回 null。 */
    async function readStudyTuition(dispatchId: string) {
        const reply = await rpc(STUDY_SERVICE, 'getStudyDispatches', 'GetStudyDispatchesRequest', 'GetStudyDispatchesReply');
        const raw = (Array.isArray(reply?.records) ? reply.records : [])
            .find((record: any) => str(record?.dispatch_id) === dispatchId);
        if (!raw?.tuition) return null;
        const tuition = itemDto(raw.tuition);
        return Number(tuition?.count) > 0 ? tuition : null;
    }
    /**
     * 结清一条派遣的待缴学费：PayStudyTuition 结算 pending 熟练度。
     * 返回与召回同形的 gain，外加 cost / paidTuition，调用方日志能说清「这条是交完学费才结算的」。
     */
    async function settleStudyTuition(dispatchId: string, options: { allowDiamond?: boolean } = {}) {
        const tuition = await readStudyTuition(dispatchId).catch(() => null);
        const tuitionItemId = str(tuition?.id);
        const tuitionCount = Number(tuition?.count) || 0;
        if (tuitionItemId === DIAMOND_ITEM_ID && tuitionCount > 0 && options.allowDiamond !== true) {
            const reason = `偷师任务 #${dispatchId} 待缴学费为钻石 ×${tuitionCount}，不在自动结清范围（需要显式 allowDiamond）`;
            studyTuitionBlocked.set(dispatchId, reason);
            fail(reason, 'RESTAURANT_DIAMOND_PROTECTED');
        }
        try {
            const reply = await rpc(STUDY_SERVICE, 'payStudyTuition', 'PayStudyTuitionRequest', 'PayStudyTuitionReply', {
                dispatch_id: dispatchId,
            });
            clearStudyTuitionBlock(dispatchId);
            return {
                endReason: 0,
                learnedSec: '',
                gain: studyGainDto(reply?.gain_result),
                cost: reply?.cost ? itemDto(reply.cost) : null,
                abandonedProficiency: str(reply?.abandoned_proficiency),
                paidTuition: true,
            };
        } catch (error: any) {
            if (error?.code === 'RESTAURANT_DIAMOND_PROTECTED') throw error;
            const reason = `偷师任务 #${dispatchId} 待缴学费自动结清失败：${error?.message || error}，请进游戏结清后再召回`;
            studyTuitionBlocked.set(dispatchId, reason);
            fail(reason, 'RESTAURANT_STUDY_TUITION_BLOCKED');
        }
    }

    /** StudyState：1=LEARNING，2=DONE（已学完待结算），3=SETTLED（已结算落账）。 */
    const STUDY_STATE_DONE = 2;
    const STUDY_STATE_SETTLED = 3;

    /** StudyDispatchView：我在学的记录。 */
    function studyDispatchDto(raw: any, nowSec: number) {
        if (!raw) return null;
        const dishId = str(raw.dish_id);
        const state = num(raw.state);
        const recallReadyAt = Number(str(raw.recall_ready_at)) || 0;
        const planStudySec = Number(str(raw.plan_study_sec)) || 0;
        const learnedSec = Number(str(raw.learned_sec)) || 0;
        return {
            dispatchId: str(raw.dispatch_id),
            state,
            hostGid: str(raw.host_gid),
            hostType: num(raw.host_type),
            dishId,
            dishName: dishById.get(dishId)?.name || '',
            dishUnlockLevel: dishUnlockLevel(dishById.get(dishId)?.cond),
            icon: dishById.get(dishId)?.icon || '',
            startAt: str(raw.start_at),
            learnedSec: String(learnedSec),
            planStudySec: String(planStudySec),
            protectionEndAt: str(raw.protection_end_at),
            expectedProficiency: str(raw.expected_proficiency),
            pendingProficiency: str(raw.pending_proficiency),
            gainedProficiency: str(raw.gained_proficiency),
            recallReadyAt: String(recallReadyAt),
            tuition: raw.tuition ? itemDto(raw.tuition) : null,
            endReason: num(raw.end_reason),
            /**
             * 到召回点（或学满）才自动召回，避免打断还在涨的熟练度。
             * SETTLED(3) 是已经结算落账的历史记录，再发 RecallStudy 服务端必拒 —— 一律不算可召回，
             * 否则每轮巡查都会对它产生一条无意义的失败日志。
             */
            canRecall: state === STUDY_STATE_SETTLED
                ? false
                : (recallReadyAt > 0 ? recallReadyAt <= nowSec : (planStudySec > 0 && learnedSec >= planStudySec)),
        };
    }

    /**
     * 一条 StudyDispatchView 算不算「已经学过」（已结算 / 已中断的历史）。
     *
     * GetStudyDispatches 会把历史记录一起返回（面板「已经学过」段就是靠它们渲染的），
     * 所以「还在学」不能再用 !canRecall 反推 —— 已中断（end_reason=5 被清退 / 1 到期）
     * 的记录 learned_sec < plan_study_sec 且没有 recall_ready_at，永远 !canRecall，
     * 会被当成「一直有偷学在进行」，把自动派学永久挡住。
     *
     * 判定口径与面板 `isStudyFinished`（web/src/components/restaurant/RestaurantPanel.vue:915）一致：
     * 还能召回的一律不算结束；其余按 state=STUDY_STATE_DONE(2)/SETTLED(3) 或 end_reason>0 判定。
     */
    /** 卡死判定宽限：计划学时过了这么久还没学满，就按「服务端不会再推进的历史记录」处理。 */
    const STUDY_STALE_GRACE_SEC = 600;
    function isStudyDispatchFinished(record: any): boolean {
        if (!record) return true;
        if (record.canRecall) return false;
        const state = Number(record.state) || 0;
        if (state === STUDY_STATE_DONE || state === STUDY_STATE_SETTLED) return true;
        return (Number(record.endReason) || 0) > 0;
    }

    /**
     * 卡住的历史记录：既没到召回点、也没标结束，但计划学时早就过完了仍没学满
     * （start_at + plan_study_sec 已经过去 STUDY_STALE_GRACE_SEC 以上）。
     * 真在学的记录 learned_sec 是随时间涨的，学时过完还差一大截只可能是服务端不再推进的死记录；
     * 不排掉它，自动派学就会被它永久占住名额 —— 这正是 F-08 的症状（三天零动作）。
     * 没有 start_at 时无法判断，按「还在学」保守处理。
     */
    function isStudyDispatchStale(record: any, nowSec: number): boolean {
        if (!record || record.canRecall) return false;
        if (isStudyDispatchFinished(record)) return false;
        const startAt = Number(record.startAt) || 0;
        if (startAt <= 0) return false;
        const planStudySec = Number(record.planStudySec) || 0;
        if (planStudySec <= 0) return false;
        if (Number(record.learnedSec) >= planStudySec) return false;
        return nowSec - startAt >= planStudySec + STUDY_STALE_GRACE_SEC;
    }

    /**
     * 最早需要唤醒结算的时间（本地毫秒），给「学完准点唤醒」用（F-22）。
     * 没有进行中/待结算的派驻返回 0。
     * - state=2（DONE，已学完待结算）：现在就能召回，返回 nowMs；
     * - state=1（LEARNING）：按 start_at + plan_study_sec 估结束时间；计划学时已过但服务端还没翻态
     *   （status 仍为 1、剩余 0 秒），按 now + STUDY_PENDING_FLIP_RETRY_MS 等一会儿再试。
     */
    function studyActiveEndMs(dispatches: any[], nowMs: number = Date.now()): number {
        let earliest = 0;
        for (const d of dispatches) {
            const state = Number(d?.state) || 0;
            let endMs = 0;
            if (state === STUDY_STATE_DONE) {
                endMs = nowMs;
            } else if (state === 1) {
                const startAt = Number(d?.startAt) || 0;
                const planStudySec = Number(d?.planStudySec) || 0;
                const plannedMs = startAt > 0 && planStudySec > 0
                    ? serverTimeToLocalMs((startAt + planStudySec) * 1000)
                    : 0;
                endMs = plannedMs > nowMs ? plannedMs : nowMs + STUDY_PENDING_FLIP_RETRY_MS;
            }
            if (endMs > 0 && (earliest === 0 || endMs < earliest)) earliest = endMs;
        }
        return earliest;
    }

    /** 「还在学」= 既没到召回点、也没结束。历史记录不算，否则自动派学永远被「已经有偷学在进行」挡住。 */
    function isStudyDispatchStudying(record: any, nowSec: number): boolean {
        if (!record || record.canRecall) return false;
        if (isStudyDispatchFinished(record)) return false;
        return !isStudyDispatchStale(record, nowSec);
    }

    /**
     * 待交学费的偷学记录（F-17）。
     *
     * PayStudyTuition 的请求体只有 dispatch_id（core/src/proto/restaurantpb.proto:1349-1351），
     * 结算的是「我作为学习者欠下的那笔学费」，所以数据源只能是 GetStudyDispatches 里的 dispatch；
     * 而 HostLearner.payable_tuition（getHostLearners）是「别人在我这儿学时我该收的钱」——
     * 旧代码把后者当 payable，于是「已学完待结算」的 dispatch 永远不在清单里，
     * 自动交学费从不触发（日志只会写「没有待交学费」）。两者不是一回事，不能混用。
     *
     * 真机口径（tools/capture-20261230/README.md §②）：待结算只体现在 state=DONE(2) 上，
     * 该记录 pending_proficiency=4、gained_proficiency 缺省；SETTLED(3) 的 20 条反过来 pending 清零。
     * 已到召回点的记录交给 studyRecall 结算（真机对 state=2 也是走 RecallStudy 拿到 gained），
     * 这里只挑召回不掉的，避免同一轮对同一条记录既召回又交学费。
     */
    function studyTuitionDue(dispatches: any[]): any[] {
        return (Array.isArray(dispatches) ? dispatches : []).filter((record: any) => {
            if (!record || !record.dispatchId || record.dispatchId === '0') return false;
            if (Number(record.pendingProficiency) <= 0) return false;
            if (record.canRecall) return false;
            return Number(record.state) !== STUDY_STATE_SETTLED;
        });
    }

    /** HostLearner：别人在我这儿学（我的菜被偷学）。 */
    function hostLearnerDto(raw: any) {
        const learner = raw?.learner || null;
        if (!learner) return null;
        const dishId = str(learner.dish_id);
        return {
            dispatchId: str(learner.dispatch_id),
            hostGid: str(learner.profile?.gid),
            learnerGid: str(learner.profile?.gid),
            learnerName: String(learner.profile?.name || ''),
            learnerAvatarUrl: String(learner.profile?.avatar_url || ''),
            dishId,
            dishName: dishById.get(dishId)?.name || '',
            dishUnlockLevel: dishUnlockLevel(dishById.get(dishId)?.cond),
            learnedSec: str(learner.learned_sec),
            planStudySec: str(learner.plan_study_sec),
            protectionEndAt: str(learner.protection_end_at),
            exposeThreshold: str(learner.expose_threshold),
            exposerGids: (learner.exposer_gids || []).map(str),
            canExpose: !!learner.can_expose,
            expectedProficiency: str(learner.expected_proficiency),
            pendingProficiency: str(learner.pending_proficiency),
            payableTuition: raw?.payable_tuition ? itemDto(raw.payable_tuition) : null,
        };
    }

    /**
     * 偷学状态：两个读接口串行（同一条连接连发会被判突发）。
     * 任一读失败只降级成空列表，不影响餐厅主面板。
     */
    async function readStudyState() {
        const nowSec = getServerTimeSec();
        let dispatches: any[] = [];
        let learners: any[] = [];
        let dailyTuition: any = null;
        let hasRedDot = false;
        try {
            const reply = await rpc(STUDY_SERVICE, 'getStudyDispatches', 'GetStudyDispatchesRequest', 'GetStudyDispatchesReply');
            dispatches = (Array.isArray(reply?.records) ? reply.records : [])
                .map((raw: any) => studyDispatchDto(raw, nowSec))
                .filter(Boolean);
            hasRedDot = !!reply?.has_red_dot;
        } catch (error: any) {
            logWarn('餐厅', `餐厅偷学记录读取失败：${error?.message || error}`, { module: 'restaurant', event: '餐厅偷学' });
        }
        await sleep(RPC_STEP_GAP_MS);
        try {
            const reply = await rpc(STUDY_SERVICE, 'getHostLearners', 'GetHostLearnersRequest', 'GetHostLearnersReply');
            learners = (Array.isArray(reply?.learners) ? reply.learners : [])
                .map(hostLearnerDto)
                .filter(Boolean);
            dailyTuition = {
                earned: reply?.daily_tuition_earned ? itemDto(reply.daily_tuition_earned) : null,
                cap: reply?.daily_tuition_cap ? itemDto(reply.daily_tuition_cap) : null,
            };
        } catch (error: any) {
            logWarn('餐厅', `餐厅偷学访客读取失败：${error?.message || error}`, { module: 'restaurant', event: '餐厅偷学' });
        }
        return { dispatches, learners, dailyTuition, hasRedDot, nowSec };
    }

    /** 偷学页：我在学 / 谁在学我 / 每日学费额度。 */
    async function getRestaurantStudy() {
        const state = await readStudyState();
        return {
            dispatches: state.dispatches,
            learners: state.learners,
            dailyTuition: state.dailyTuition,
            hasRedDot: state.hasRedDot,
            recallingCount: state.dispatches.filter((d: any) => d.canRecall).length,
            exposableCount: state.learners.filter((l: any) => l.canExpose).length,
            // 待交学费按「我在学的 dispatch」算，不是 learners 的待收学费（见 studyTuitionDue / F-17）。
            payableCount: studyTuitionDue(state.dispatches).length,
        };
    }

    /** 可学目标：看某个 host 的菜（hostType 默认 0，服务端按好友判定）。 */
    async function getRestaurantStudyCandidates(hostGid: unknown, hostType: unknown = 0) {
        const host = str(hostGid);
        if (!host || host === '0') fail('查看可学菜需要 hostGid', 'RESTAURANT_BAD_REQUEST');
        const reply = await withVisit(host, hostType, () => rpc(
            STUDY_SERVICE, 'getStudyCandidates', 'GetStudyCandidatesRequest', 'GetStudyCandidatesReply',
            { host_gid: host, host_type: num(hostType) },
        ));
        return {
            hostGid: host,
            hostType: num(hostType),
            candidates: (Array.isArray(reply?.candidates) ? reply.candidates : []).map((raw: any) => {
                const dishId = str(raw.dish_id);
                const dish = dishById.get(dishId);
                return {
                    dishId,
                    dishName: dish?.name || '',
                    // 主餐/配餐（F-36）：极速偷师优先学主餐，候选要带上类型给 compareStudyCandidate 用。
                    dishType: dish?.dishType || '',
                    isMainDish: dish?.dishType === '主餐',
                    dishUnlockLevel: dishUnlockLevel(dish?.cond),
                    icon: dish?.icon || '',
                    totalProficiency: str(raw.total_proficiency),
                    proficiencyCap: str(raw.proficiency_cap),
                    isMyCuisine: !!raw.is_my_cuisine,
                    savedCost: raw.saved_cost ? itemDto(raw.saved_cost) : null,
                    preview: studyPreviewDto(raw.preview),
                };
            }),
        };
    }

    /** 派学：去 host 餐厅学一道菜。 */
    async function dispatchRestaurantStudy(hostGid: unknown, dishId: unknown, hostType: unknown = 0) {
        return serializeMutation(async () => {
            if (hostGid == null || dishId == null) fail('派学需要 hostGid 与 dishId', 'RESTAURANT_BAD_REQUEST');
            const reply = await withVisit(hostGid, hostType, () => rpc(
                STUDY_SERVICE, 'dispatchStudy', 'DispatchStudyRequest', 'DispatchStudyReply',
                { host_gid: str(hostGid), dish_id: str(dishId), host_type: num(hostType) },
            ));
            return {
                dispatchId: str(reply?.dispatch_id),
                preview: studyPreviewDto(reply?.preview),
                protectionEndAt: str(reply?.protection_end_at),
                recallReadyAt: str(reply?.recall_ready_at),
            };
        });
    }

    /**
     * 召回：结算已学熟练度。
     *
     * F-35：服务端回 1054111（有待缴学费）时不再直接失败 —— 降级成 PayStudyTuition 结清后继续，
     * 返回值带 paidTuition=true 让日志说清「这条是交完学费才结算的」。学费是钻石时抛
     * RESTAURANT_DIAMOND_PROTECTED；结不清就进阻塞态（快照会把它摘出召回清单）。
     */
    async function recallRestaurantStudy(dispatchId: unknown, options: { allowDiamond?: boolean } = {}) {
        return serializeMutation(async () => {
            if (dispatchId == null) fail('召回需要 dispatchId', 'RESTAURANT_BAD_REQUEST');
            const id = str(dispatchId);
            const blocked = studyTuitionBlocked.get(id);
            // 已确认结不清的派遣不再打 RPC：每轮重复调用只会刷失败日志。
            if (blocked) fail(blocked, 'RESTAURANT_STUDY_TUITION_BLOCKED');
            try {
                const reply = await rpc(STUDY_SERVICE, 'recallStudy', 'RecallStudyRequest', 'RecallStudyReply', {
                    dispatch_id: id,
                });
                clearStudyTuitionBlock(id);
                return {
                    endReason: num(reply?.end_reason),
                    learnedSec: str(reply?.learned_sec),
                    gain: studyGainDto(reply?.gain_result),
                    paidTuition: false,
                };
            } catch (error: any) {
                if (!isStudyTuitionDueError(error)) throw error;
                return settleStudyTuition(id, { allowDiamond: options.allowDiamond === true });
            }
        });
    }

    /** 补交学费：把 pending 的熟练度真正落账。学费是钻石时同样要显式 allowDiamond（F-35）。 */
    async function payRestaurantStudyTuition(dispatchId: unknown, options: { allowDiamond?: boolean } = {}) {
        return serializeMutation(async () => {
            if (dispatchId == null) fail('交学费需要 dispatchId', 'RESTAURANT_BAD_REQUEST');
            const id = str(dispatchId);
            const tuition = await readStudyTuition(id).catch(() => null);
            if (str(tuition?.id) === DIAMOND_ITEM_ID && Number(tuition?.count) > 0 && options.allowDiamond !== true) {
                const reason = `偷师任务 #${id} 待缴学费为钻石 ×${Number(tuition?.count)}，不在自动结算范围（需要显式 allowDiamond）`;
                studyTuitionBlocked.set(id, reason);
                fail(reason, 'RESTAURANT_DIAMOND_PROTECTED');
            }
            const reply = await rpc(STUDY_SERVICE, 'payStudyTuition', 'PayStudyTuitionRequest', 'PayStudyTuitionReply', {
                dispatch_id: id,
            });
            clearStudyTuitionBlock(id);
            return {
                cost: reply?.cost ? itemDto(reply.cost) : null,
                gain: studyGainDto(reply?.gain_result),
                abandonedProficiency: str(reply?.abandoned_proficiency),
            };
        });
    }

    /** 曝光偷学者（社交动作，会让对方掉熟练度）。 */
    async function exposeRestaurantLearner(hostGid: unknown, learnerGid: unknown, dispatchId: unknown) {
        return serializeMutation(async () => {
            if (hostGid == null || learnerGid == null || dispatchId == null) {
                fail('曝光需要 hostGid / learnerGid / dispatchId', 'RESTAURANT_BAD_REQUEST');
            }
            const reply = await rpc(STUDY_SERVICE, 'exposeLearner', 'ExposeLearnerRequest', 'ExposeLearnerReply', {
                host_gid: str(hostGid), learner_gid: str(learnerGid), dispatch_id: str(dispatchId),
            });
            return { learner: hostLearnerDto({ learner: reply?.learner }) };
        });
    }

    /**
     * 本轮补货阈值百分比。默认从账号配置读（与 worker 用的同一份 automation），
     * 也允许调用方显式传入（快照预览 / 单测）；配置读不到就按 0「不满就补」，
     * 不能因为一次读失败就让自动补货彻底不动。
     */
    function resolveRestockThresholdPercent(options: { restockThresholdPercent?: number } = {}): number {
        if (options?.restockThresholdPercent !== undefined) {
            return restaurantRestockThresholdPercent(options.restockThresholdPercent);
        }
        try {
            const automation = (typeof deps.getAutomation === 'function'
                ? deps.getAutomation()
                : require('../models/store').getAutomation()) || {};
            return restaurantRestockThresholdPercent(automation.restaurant_restock_threshold_percent);
        } catch {
            return restaurantRestockThresholdPercent(undefined);
        }
    }

    /** 自动化用：一次读全，判断哪些动作可做。 */
    async function getRestaurantAutomationSnapshot(
        options: { study?: boolean, research?: boolean, restockThresholdPercent?: number, hire?: boolean } = {},
    ) {
        const restaurant = await readRestaurant();
        if (!restaurant) return { created: false };
        const dto = restaurantDto(restaurant, { coin: '0', bpPoint: '0', takeout: [] }, null);
        // 自动雇佣的可用预算要读背包里的美食金币：`RestaurantProfile.coin` 服务端一直是 0，
        // 真实余额只在背包 COIN_ITEM_ID 里（与主面板 wallet.coin 同源）。
        // 只有开了自动雇佣（options.hire）才多读这一次背包，别让其它巡查白花流量。
        let hireCoin: string | null = null;
        if (options?.hire) {
            await sleep(RPC_STEP_GAP_MS);
            const wallet = await readWallet();
            hireCoin = str(wallet?.coin);
        }
        const openOrders = Array.isArray(restaurant?.open_orders) ? restaurant.open_orders : [];
        const tables = tablePlaceIds(restaurant, dto.limits.totalLimit || 8);
        const occupiedPlaces = new Set(openOrders.map((order: any) => str(order?.place_id)));
        // 可结算 = checkout_at_ms 已过的订单（服务端时间转本地毫秒比较）
        const nowMs = Date.now();
        const readyOrders = openOrders.filter((order: any) => {
            const checkout = Number(str(order?.checkout_at_ms));
            return checkout > 0 && serverTimeToLocalMs(checkout) <= nowMs;
        });
        /**
         * 补货预检：已解锁、已上架且有容量的槽位参与判定，再按 `restaurant_restock_threshold_percent` 过滤。
         * 阈值 0（默认）= 旧行为「不满就补」；阈值 N = 库存百分比 <= N 才补（补货量仍补满到容量）。
         * 快照与 auto.ts 的跳过日志用同一份阈值，避免「预检说不用补、RPC 前又补」的口径分裂。
         */
        const restockThresholdPercent = resolveRestockThresholdPercent(options);
        const restockSlots = (dto.dishSlots.all || [])
            .filter((slot: any) => slot.unlocked && slot.dishId && slot.dishId !== '0' && Number(slot.capacity) > 0)
            .map((slot: any) => {
                // 策略换菜正在等这道菜售完：不补货（否则永远不售罄），日志里标出来。
                const paused = isSelectWaitingSlot(slot.slotId, slot.dishId);
                return {
                    slotId: slot.slotId,
                    dishId: slot.dishId,
                    name: slot.name,
                    remaining: slot.remaining,
                    capacity: slot.capacity,
                    /** 库存百分比（整数）；用它解释「为什么这轮不补」。 */
                    percent: dishSlotFillPercent(slot.remaining, slot.capacity),
                    paused,
                    needsRestock: !paused && isRestockNeeded(slot.remaining, slot.capacity, restockThresholdPercent),
                };
            });
        const restockNeededSlots = restockSlots.filter((slot: any) => slot.needsRestock);
        // 未领工资按 GetEmploymentRecords.pending_rewards 判定；读失败返回 null，
        // 自动化按「未知 → 照常尝试」处理，不能因为一次读失败就永远不领。
        let unclaimedWage: string | null = '0';
        if (dto.staffs.length > 0) {
            const wage = await readWageOverview().catch(() => null);
            unclaimedWage = wage ? wage.unclaimedWage : null;
        }
        // 偷学只在开了偷学类开关时才读（多两个 RPC，没开就别白花流量）。
        let study: any = null;
        if (options?.study) {
            const state = await readStudyState();
            const nowSec = state.nowSec;
            // 阻塞终态清理（F-35）：用户可能在游戏里把学费结了，不在列表里的记录就别再挡着。
            for (const blockedId of [...studyTuitionBlocked.keys()]) {
                if (!state.dispatches.some((d: any) => d.dispatchId === blockedId)) studyTuitionBlocked.delete(blockedId);
            }
            // 结不清学费的派遣不再参与自动召回/交学费，也不再驱动极速模式的准点唤醒。
            const blockedDispatches = state.dispatches.filter((d: any) => studyTuitionBlocked.has(d.dispatchId));
            const activeDispatches = state.dispatches.filter((d: any) => !studyTuitionBlocked.has(d.dispatchId));
            const finishedDispatches = activeDispatches.filter(isStudyDispatchFinished);
            const staleDispatches = activeDispatches.filter((d: any) => isStudyDispatchStale(d, nowSec));
            const tuitionDue = studyTuitionDue(activeDispatches);
            study = {
                recallingCount: activeDispatches.filter((d: any) => d.canRecall).length,
                recalling: activeDispatches.filter((d: any) => d.canRecall)
                    .map((d: any) => ({ dispatchId: d.dispatchId, dishId: d.dishId, dishName: d.dishName })),
                /** 待交学费：我在学的 dispatch 里 pending_proficiency > 0 且召回不掉的那些（F-17）。 */
                payableCount: tuitionDue.length,
                payable: tuitionDue.map((d: any) => ({
                    dispatchId: d.dispatchId, dishId: d.dishId, dishName: d.dishName,
                    pendingProficiency: d.pendingProficiency, tuition: d.tuition,
                })),
                /** 学费结不清、等用户处理的条数与原因（F-35）：只用于日志，不参与自动动作。 */
                tuitionBlockedCount: blockedDispatches.length,
                tuitionBlocked: blockedDispatches.map((d: any) => ({
                    dispatchId: d.dispatchId, dishName: d.dishName, reason: studyTuitionBlocked.get(d.dispatchId) || '',
                })),
                exposableCount: state.learners.filter((l: any) => l.canExpose).length,
                exposable: state.learners.filter((l: any) => l.canExpose)
                    .map((l: any) => ({
                        hostGid: l.hostGid, learnerGid: l.learnerGid, dispatchId: l.dispatchId,
                        learnerName: l.learnerName, dishName: l.dishName,
                    })),
                /**
                 * 还在学的条数：必须按 state / end_reason 判定，不能拿 !canRecall 反推 ——
                 * GetStudyDispatches 会连历史记录一起返回，而已中断/已结算的记录永远 !canRecall，
                 * 用反推法会被当成「一直有偷学在进行」，自动派学永久不触发（F-08 根因）。
                 */
                studyingCount: activeDispatches.filter((d: any) => isStudyDispatchStudying(d, nowSec)).length,
                /** 已学过（已结算 / 已中断）的条数：只用于日志说明，不参与派学判定。 */
                finishedCount: finishedDispatches.length,
                /** 卡住的历史记录条数（学时过完还没学满）：同样不占派学名额，只用于日志说明。 */
                staleCount: staleDispatches.length,
                /** 最早需要唤醒结算的时间（本地毫秒），0 = 没有进行中/待结算的派驻（F-22 准点唤醒）。 */
                studyEndAtMs: studyActiveEndMs(activeDispatches),
            };
        }
        // 自动研发：开了研发开关，或前端带 research=1 查「可研发」清单时，才读菜谱（GetAllRecipeProgress 一个 RPC，按需才花流量）。
        let researchable: Array<{ dishId: string, name: string, unlockLevel: number }> = [];
        let researchingCount = 0;
        // 自动上架候选：已学会但还没出现在任何已解锁槽位里的菜（研发完成自动上架用）。
        let listable: Array<{ dishId: string, name: string, dishTypeCode: number, unlockLevel: number }> = [];
        if (options?.research) {
            try {
                const progress = await readRecipeProgress();
                const list = Array.isArray(progress?.recipes) ? progress.recipes : [];
                researchingCount = list.filter((r: any) => r.researching || r.research).length;
                researchable = list.filter((r: any) => isRecipeResearchable(r))
                    .map((r: any) => ({ dishId: String(r.dishId), name: r.name || '', unlockLevel: Number(r.unlockLevel) || 0 }));
                const placedDishIds = new Set((dto.dishSlots?.all || [])
                    .filter((slot: any) => slot.unlocked && slot.dishId && slot.dishId !== '0')
                    .map((slot: any) => String(slot.dishId)));
                listable = list.filter((r: any) => r.learned && !placedDishIds.has(String(r.dishId)))
                    .map((r: any) => ({
                        dishId: String(r.dishId),
                        name: r.name || '',
                        dishTypeCode: Number(r.dishTypeCode) || DISH_SLOT_TYPE.MAIN,
                        unlockLevel: Number(r.unlockLevel) || 0,
                    }));
            } catch (error: any) {
                logWarn('餐厅', `自动研发读取菜谱失败：${error?.message || error}`, { module: 'restaurant', event: '餐厅自动' });
            }
        }
        return {
            created: true,
            level: dto.profile?.level || 0,
            coin: hireCoin ?? (dto.profile?.coin || '0'),
            openOrderCount: openOrders.length,
            readyOrderCount: readyOrders.length,
            customerLimit: dto.limits.totalLimit,
            tablePlaceIds: tables,
            /** 已摆放家具（灶台配比/自动调岗用）：只带判定需要的编号与实例号。 */
            layout: Array.isArray(restaurant?.layout?.furnitures)
                ? restaurant.layout.furnitures.map((f: any) => ({
                    instanceId: str(f?.instance_id),
                    itemId: str(f?.item_id),
                    level: num(f?.level),
                }))
                : [],
            freePlaceCount: tables.filter((id: string) => !occupiedPlaces.has(id)).length,
            trashCount: dto.social.trashes.length,
            unclaimedWage,
            /** 本轮要到补货阈值的槽位数（阈值 0 时等价于「没满的槽位数」）。 */
            restockSlotCount: restockNeededSlots.length,
            /** 实际要补的槽位。 */
            restockSlots: restockNeededSlots,
            /** 参与判定的全部槽位（含本轮到阈值的），auto.ts 用它解释「为什么这轮不补」。 */
            dishSlotFills: restockSlots,
            /** 本轮生效的补货阈值百分比，日志与面板都用它说明口径。 */
            restockThresholdPercent,
            hasOfflineSettlement: hasOfflineSettlementValue(restaurant?.offline_settlement),
            staffCount: dto.staffs.length,
            staffLimit: dto.limits.employeeLimit,
            canHire: dto.staffs.length < dto.limits.employeeLimit,
            researchable,
            researchingCount,
            listable,
            study,
        };
    }

    /**
     * 自动派遣（偷学）：面板/自动化都靠这个挑一个目标。
     *
     * 目标来自「已知好友 gid」（好友模块已有缓存，不再额外拉好友列表），逐个问
     * GetStudyCandidates：普通模式挑第一个「同菜系 + 有学费折扣」的候选派出，最多试
     * STUDY_SCAN_LIMIT(4) 个 host；极速模式（restaurant_auto_study_fast）扫
     * STUDY_FAST_SCAN_LIMIT(8) 个 host 跨好友择优。
     *
     * F-38：不再用一个内存里的 30 分钟冷却 Map 盲扫，而是先让 auto-social 的 planStudyHosts
     * 按本地档案 + 菜系进度排好序（已知有可学菜的直奔、菜系这一级学完了的整片跳过、
     * 上一轮刚偷过和过期待复查的垫到兜底），再逐位尝试，把「学到哪 / 学完了 / 没开放」
     * 写回档案。冷却也落进档案的 busyUntil，重启不会把已经失败的宿主再问一遍。
     */
    const STUDY_HOST_COOLDOWN_MS = 30 * 60 * 1000;
    const STUDY_NOT_OPEN_CODE = 1054101;
    /** 上一轮真正派出去的那位：下一轮垫到兜底，别连着薅同一个好友。 */
    let lastStudyHostGid = '';
    /** 菜系剪枝要判「这道菜我学会没有」；十分钟内复用同一份菜谱进度，别每轮多打一次 RPC。 */
    const LEARNED_RECIPE_CACHE_MS = 10 * 60_000;
    let learnedRecipeCache: { at: number, dishIds: Set<number> } | null = null;
    /**
     * 未掌握的菜谱判定器。
     *
     * 读菜谱失败时退回「都能学」：宁可多扫两个好友，也不能让一次读失败把整轮派学停掉
     * （auto-social.studyableFromRecipes 的口径同理：查不到必须视为可学）。
     */
    async function resolveStudyable(): Promise<(recipeId: number) => boolean> {
        const nowMs = Date.now();
        if (!learnedRecipeCache || nowMs - learnedRecipeCache.at > LEARNED_RECIPE_CACHE_MS) {
            try {
                const progress = await readRecipeProgress();
                learnedRecipeCache = {
                    at: nowMs,
                    dishIds: new Set((progress.recipes || [])
                        .filter((row: any) => row.learned)
                        .map((row: any) => Number(row.dishId))),
                };
            } catch {
                return () => true;
            }
        }
        const learned = learnedRecipeCache.dishIds;
        return (recipeId: number) => !learned.has(Number(recipeId));
    }
    function studyErrorCode(error: any): number {
        const direct = Number(error?.code);
        if (Number.isFinite(direct) && direct > 0) return direct;
        const match = String(error?.message || error || '').match(/\bcode=(\d+)\b/);
        return match ? Number(match[1]) : 0;
    }
    function isStudyNotOpenError(error: any): boolean {
        return studyErrorCode(error) === STUDY_NOT_OPEN_CODE
            || String(error?.message || error || '').includes('偷师未开放');
    }
    /**
     * 偷学候选排序（F-22 极速偷师）：等级高 → 总熟练度高 → 学费低。
     * 等级取菜品解锁等级（dishUnlockLevel），学费取 preview.max_tuition 的数量。
     * F-36：preferMain（极速模式）时先比「是不是主餐」——配置里 dishType='主餐' 的菜先学，
     * 主餐学完了才轮其它菜系/配餐，避免把学费花在配餐上。
     */
    function studyCandidateFee(candidate: any): number {
        const count = Number(candidate?.preview?.maxTuition?.count);
        return Number.isFinite(count) && count > 0 ? count : 0;
    }
    function isMainDishCandidate(candidate: any): boolean {
        return candidate?.isMainDish === true || candidate?.dishType === '主餐';
    }
    function compareStudyCandidate(a: any, b: any, preferMain = false): number {
        const mainRank = preferMain
            ? Number(isMainDishCandidate(b)) - Number(isMainDishCandidate(a))
            : 0;
        return mainRank
            || ((Number(b?.dishUnlockLevel) || 0) - (Number(a?.dishUnlockLevel) || 0))
            || ((Number(b?.totalProficiency) || 0) - (Number(a?.totalProficiency) || 0))
            || (studyCandidateFee(a) - studyCandidateFee(b));
    }

    /**
     * 自动派学。
     *
     * 普通模式：遇到第一位有可学菜的好友就派（单轮最多试 STUDY_SCAN_LIMIT 个好友）。
     * 极速模式（restaurant_auto_study_fast）：最多扫 STUDY_FAST_SCAN_LIMIT 个好友，
     * 跨好友按 compareStudyCandidate 择优再派（F-36：优先主餐）；
     * 扫到「等级已到自身上限」的候选（优先主餐时还要求它是主餐）、
     * 或剩余单轮时长不足 STUDY_DISPATCH_RESERVE_MS 时提前落袋。
     */
    async function autoDispatchRestaurantStudy(
        hostGids?: unknown[],
        options: {
            fast?: boolean,
            deadline?: number,
            myLevel?: number,
            /** gid → 好友农场等级（可选）：只是「对方更高级可能菜更多」的排序加权。 */
            friendLevels?: Record<string, number>,
            /** 任务列表（可选）：不传时自己读一次餐厅任务，用于识别「去某机器人餐厅偷师某道菜」的定向目标。 */
            tasks?: any[],
        } = {},
    ) {
        const fast = options.fast === true;
        /** F-36：极速偷师优先主餐（普通模式维持「第一位可学好友直接派」，不受影响）。 */
        const preferMain = fast;
        const scanLimit = fast ? STUDY_FAST_SCAN_LIMIT : STUDY_SCAN_LIMIT;
        const myLevel = Number(options.myLevel) || 0;
        const deadline = Number(options.deadline) || 0;
        // auto-social 是社交后端的车道，只借用它导出的纯函数与档案读写，本文件不加业务逻辑。
        const social = require('./auto-social');
        const studyTargets = require('./study-targets');
        const { getEffectiveKnownQqFriendGids } = require('../friend/gid-manager');
        const fromCaller: string[] = (Array.isArray(hostGids) ? hostGids : []).map((gid: any) => str(gid));
        const knownFriends: any[] = getEffectiveKnownQqFriendGids() || [];
        const fromFriends: string[] = knownFriends.map((gid: any) => str(gid));
        let scene3Gids: string[] = [];
        /** 场景 3 好友里带 host_type=1 的系统 NPC：偷学/拜访直接走 BOT 口径，不先拿真人口径去撞错误。 */
        const scene3HostTypes = new Map<string, number>();
        const selfGid = str(require('../../utils/network').getUserState?.()?.gid);
        try {
            for (const item of await fetchScene3Friends()) {
                if (!item.gid || item.gid === selfGid) continue;
                scene3Gids.push(item.gid);
                if (Number(item.hostType) === 1) scene3HostTypes.set(item.gid, 1);
            }
        } catch { /* 场景 3 好友拉取失败时照旧跑农场好友 */ }
        const hosts: string[] = [...fromCaller, ...fromFriends, ...scene3Gids]
            .filter((gid: string, index: number, list: string[]) => !!gid && gid !== '0' && list.indexOf(gid) === index);
        const nowMs = Date.now();
        const marks: Record<string, any> = social.loadStudyHostMarks(selfGid);
        const isStudyable = await resolveStudyable();
        const plan = social.planStudyHosts({
            hosts,
            marks,
            myLevel,
            selfFarmLevel: Number(require('../../utils/network').getUserState?.()?.level) || 0,
            friendLevels: options.friendLevels || {},
            lastHost: lastStudyHostGid,
            isStudyable,
            now: nowMs,
        });
        /**
         * 排好序的目标：定向任务（机器人餐厅 + 指定菜）最前 → 已确认有可学菜的 → 没扫过的 →
         * 接待位满的 → 上一轮那位/过期待复查的。
         */
        const taskRows = Array.isArray(options.tasks) ? options.tasks : await readRestaurantTasks();
        const taskTargets = studyTargets.activeStudyTaskTargets(taskRows)
            .filter((target: any) => !!target.gid && target.gid !== '0' && target.gid !== selfGid);
        const taskEntries = taskTargets.map((target: any) => ({
            gid: String(target.gid), hostType: 1, taskRecipeId: Number(target.recipeId) || 0,
        }));
        const taskGids = new Set(taskEntries.map((entry: any) => entry.gid));
        const ordered: Array<{ gid: string, hostType: number, taskRecipeId: number }> = [
            ...taskEntries,
            ...[...plan.primary, ...plan.fallback]
                .filter((entry: any) => !taskGids.has(entry.gid))
                .map((entry: any) => ({
                    gid: entry.gid,
                    hostType: scene3HostTypes.get(entry.gid) ? 1 : 0,
                    taskRecipeId: 0,
                })),
        ];
        const markBusy = (hostGid: string) => {
            marks[hostGid] = social.withStudyHostBusy(marks[hostGid], nowMs + STUDY_HOST_COOLDOWN_MS, nowMs);
        };
        let tried = 0;
        let locked = 0;
        /** 最后一处真失败的原因：巡查日志要能说清「为什么这轮没派出去」，不能一律报「没有可派学的好友菜」。 */
        let lastReason = '';
        /** 极速模式下跨好友比出来的最优候选（含 hostType，好友/ NPC 两种 host 都可能）。 */
        let best: { hostGid: string, hostType: number, candidate: any } | null = null;
        const tryDispatch = async (hostGid: string, hostType: number, target: any) => {
            try {
                const reply = await dispatchRestaurantStudy(hostGid, target.dishId, hostType);
                lastStudyHostGid = hostGid;
                return { dispatched: true, hostGid, dishId: target.dishId, ...reply, dishName: target.dishName, ...(locked ? { locked } : {}), taskTargets: taskTargets.length };
            } catch (error: any) {
                if (isStudyNotOpenError(error)) {
                    locked += 1;
                    marks[hostGid] = social.studyHostMarkLocked({
                        myLevel, code: studyErrorCode(error), now: nowMs,
                    });
                    return null;
                }
                lastReason = `派学失败：${error?.message || error}`;
                markBusy(hostGid);
                logWarn('餐厅', `餐厅偷学派学失败（host=${hostGid}）：${error?.message || error}`, {
                    module: 'restaurant', event: '餐厅偷学', hostGid,
                });
                return null;
            }
        };
        try {
            for (const entry of ordered) {
                const hostGid = entry.gid;
                const taskRecipeId = Number(entry.taskRecipeId) || 0;
                if (tried >= scanLimit && !taskRecipeId) break;
                // 极速模式已经比出候选、且本轮剩余时长不够再扫下一个好友：提前落袋，别把派遣挤没。
                if (fast && best && deadline > 0 && deadline - Date.now() < STUDY_DISPATCH_RESERVE_MS) break;
                const until = Number(marks[hostGid]?.busyUntil) || 0;
                // 定向任务不受普通好友的冷却档案拦：任务目标必须优先推进。
                if (!taskRecipeId && until > nowMs) continue;
                tried += 1;
                let candidates: any[] = [];
                // 场景 3 好友列表已标明 host_type=1 的系统 NPC 直接按 BOT 口径查，少打一次必错的真人查询。
                let hostType = Number(entry.hostType) === 1 ? 1 : 0;
                if (taskRecipeId) {
                    hostType = 1;
                    try {
                        const result = await getRestaurantStudyCandidates(hostGid, 1);
                        candidates = result.candidates || [];
                    } catch (error: any) {
                        if (isStudyNotOpenError(error)) {
                            locked += 1;
                            marks[hostGid] = social.studyHostMarkLocked({
                                myLevel, code: studyErrorCode(error), now: nowMs,
                            });
                            continue;
                        }
                        lastReason = `读取任务机器人餐厅可学菜失败：${error?.message || error}`;
                        continue;
                    }
                } else {
                    try {
                        const result = await getRestaurantStudyCandidates(hostGid, hostType);
                        candidates = result.candidates || [];
                    } catch (error: any) {
                        // 偷师未开放（餐厅等级不足，可能是自己或对方）：按跳过处理，不记失败也不触发退避。
                        if (isStudyNotOpenError(error)) {
                            locked += 1;
                            marks[hostGid] = social.studyHostMarkLocked({
                                myLevel, code: studyErrorCode(error), now: nowMs,
                            });
                            continue;
                        }
                        if (hostType === 1) {
                            // 已按 BOT 口径查过，不再回退真人；直接记为失败并压冷却。
                            lastReason = `读取系统 NPC 餐厅可学菜失败：${error?.message || error}`;
                            markBusy(hostGid);
                            continue;
                        }
                        // 来源没标 host_type 的 NPC/BOT 餐厅：真人口径 0 会抛 1005030，回退 BOT 再试一次
                        try {
                            const botResult = await getRestaurantStudyCandidates(hostGid, 1);
                            candidates = botResult.candidates || [];
                            hostType = 1;
                        } catch (botError: any) {
                            if (isStudyNotOpenError(botError)) {
                                locked += 1;
                                marks[hostGid] = social.studyHostMarkLocked({
                                    myLevel, code: studyErrorCode(botError), now: nowMs,
                                });
                                continue;
                            }
                            lastReason = `读取好友可学菜失败：${botError?.message || botError}`;
                            markBusy(hostGid);
                            continue;
                        }
                    }
                }
                // 读到可学菜就先把「学到哪」写进档案（含外菜系未收录的新菜），派学失败也不丢这份情报。
                // 没有可学菜时同一个构造器给出 exhausted（记下下次解锁等级，到点或升级后才复查）。
                marks[hostGid] = social.studyHostMarkLearnable(candidates, { myLevel, now: nowMs });
                if (!candidates.length) {
                    lastReason = taskRecipeId ? '任务指定餐厅暂无可学菜' : '好友的菜都没有可学空间';
                    continue;
                }
                const selectable = taskRecipeId
                    ? candidates.filter((candidate: any) => Number(candidate.dishId) === taskRecipeId)
                    : candidates;
                if (!selectable.length) {
                    lastReason = '任务指定的菜当前不可学';
                    continue;
                }
                // 优先同菜系（`is_my_cuisine`），其次熟练度离上限最远的（能学得多）。
                const ranked = selectable.slice().sort((a, b) => {
                    if (fast) return compareStudyCandidate(a, b, preferMain);
                    if (a.isMyCuisine !== b.isMyCuisine) return a.isMyCuisine ? -1 : 1;
                    const roomA = (Number(a.proficiencyCap) || 0) - (Number(a.totalProficiency) || 0);
                    const roomB = (Number(b.proficiencyCap) || 0) - (Number(b.totalProficiency) || 0);
                    return roomB - roomA;
                });
                const target = ranked[0];
                // 定向任务直接派（指定菜已命中），不再参与跨好友择优。
                if (!fast || taskRecipeId) {
                    const result = await tryDispatch(hostGid, hostType, target);
                    if (result) return result;
                    continue;
                }
                const current = { hostGid, hostType, candidate: target };
                if (!best || compareStudyCandidate(current.candidate, best.candidate, preferMain) < 0) best = current;
                // 命中自身等级上限：不用再扫了，直接在当前好友这里派（趁在场）。
                // 优先主餐时，只有「满级且是主餐」才算真的没得挑——满级配餐后面可能还有主餐。
                const priorityCapReached = myLevel > 0
                    && (Number(target.dishUnlockLevel) || 0) >= myLevel
                    && (!preferMain || isMainDishCandidate(target));
                if (priorityCapReached) {
                    const result = await tryDispatch(hostGid, hostType, target);
                    if (result) return result;
                }
            }
            if (fast && best) {
                const result = await tryDispatch(best.hostGid, best.hostType, best.candidate);
                if (result) return result;
            }
            const prune = plan.skippedCuisineDone + plan.skippedHostLevelLow + plan.skippedExhausted + plan.skippedLocked;
            const reason = tried > 0
                ? (lastReason || (locked ? '好友的菜都学不了（偷师未开放或无可学空间）' : '没有可派学的好友菜'))
                : (hosts.length
                    ? (prune > 0
                        ? `暂无可派学的好友（档案跳过 ${prune} 位：菜系学完 ${plan.skippedCuisineDone}、等级不够 ${plan.skippedHostLevelLow}、学完 ${plan.skippedExhausted}、未开放 ${plan.skippedLocked}）`
                        : '可学的好友都在冷却中')
                    : '没有可派学的好友（先同步好友列表）');
            return {
                dispatched: false,
                tried,
                reason,
                ...(locked ? { locked } : {}),
                /** 档案剪枝的计数，日志/面板可用（F-38）。 */
                skipped: {
                    cuisineDone: plan.skippedCuisineDone,
                    hostLevelLow: plan.skippedHostLevelLow,
                    exhausted: plan.skippedExhausted,
                    locked: plan.skippedLocked,
                },
                knownLearnable: plan.knownLearnableCount,
                taskTargets: taskTargets.length,
            };
        } finally {
            try {
                social.saveStudyHostMarks(selfGid, marks);
            } catch { /* 档案写失败不能把派学结果吞掉 */ }
        }
    }

    /**
     * 对外动作统一包一层场景切换：切进餐厅场景 → 跑动作 → 切回原场景。
     * 内部函数之间互相调用（领离线结算复用结算订单）走的是内部引用，不会重复切换。
     * 面板只读入口可带排队预算（deadline）：场景读取进互斥队列时优先执行、超时自动出队并记分段耗时。
     */
    const readQuery = (deadline?: number) => (deadline ? { deadline } : undefined);
    return {
        operateRestaurantAction: (action: unknown, input?: any) => (
            sceneRun(() => actions.operate(String(action || ''), input))
        ),
        getRestaurantActivities: (deadline?: number) => sceneRun(() => actions.getRestaurantActivities(), readQuery(deadline)),
        getRestaurantMall: (deadline?: number) => sceneRun(() => actions.getRestaurantMall(), readQuery(deadline)),
        getRestaurantActivity: (deadline?: number) => sceneRun((scene: any) => getRestaurantActivity(scene), readQuery(deadline)),
        getRestaurantRecipes: (deadline?: number) => sceneRun(() => getRestaurantRecipes(), readQuery(deadline)),
        getRestaurantStaff: (deadline?: number) => sceneRun(() => getRestaurantStaff(), readQuery(deadline)),
        getRestaurantBuild: (deadline?: number) => sceneRun(() => getRestaurantBuild(), readQuery(deadline)),
        processRestaurantOrders: (payload?: any) => sceneRun(() => processRestaurantOrders(payload)),
        placeRestaurantOrders: (payload?: any) => sceneRun(() => placeRestaurantOrders(payload)),
        restockRestaurantDish: (slot?: unknown, all?: unknown) => sceneRun(() => restockRestaurantDish(slot, all)),
        replaceRestaurantDish: (slotId: unknown, dishId: unknown) => sceneRun(() => replaceRestaurantDish(slotId, dishId)),
        recycleRestaurantDish: (slotId: unknown, dishId: unknown, count: unknown = 1) => (
            sceneRun(() => recycleRestaurantDish(slotId, dishId, count))
        ),
        researchRestaurantDish: (dishId: unknown) => sceneRun(() => researchRestaurantDish(dishId)),
        speedUpRestaurantResearch: (dishId: unknown, count?: unknown) => (
            sceneRun(() => speedUpRestaurantResearch(dishId, count))
        ),
        autoListRestaurantDish: (dishId?: unknown) => sceneRun(() => autoListRestaurantDish(dishId)),
        autoSelectRestaurantDishes: (options?: any) => sceneRun(() => autoSelectRestaurantDishes(options)),
        clearRestaurantSelectWaiting: () => clearRestaurantSelectWaiting(),
        cleanRestaurantTrash: () => sceneRun(() => cleanRestaurantTrash()),
        claimRestaurantWage: (employmentIds?: unknown) => sceneRun(() => claimRestaurantWage(employmentIds)),
        /** 雇佣记录（含可领奖励与待结算汇总），自动领工资退避用。 */
        getRestaurantEmploymentRecords: () => sceneRun(() => readEmploymentRecords()),
        claimRestaurantOffline: () => sceneRun(() => claimRestaurantOffline()),
        getRestaurantStudy: (deadline?: number) => sceneRun(() => getRestaurantStudy(), readQuery(deadline)),
        getRestaurantFriends: (force?: unknown, deadline?: number) => (
            sceneRun(() => getRestaurantFriends(force), readQuery(deadline))
        ),
        getRestaurantStudyCandidates: (hostGid: unknown, hostType: unknown = 0, deadline?: number) => (
            sceneRun(() => getRestaurantStudyCandidates(hostGid, hostType), readQuery(deadline))
        ),
        dispatchRestaurantStudy: (hostGid: unknown, dishId: unknown, hostType: unknown = 0) => (
            sceneRun(() => dispatchRestaurantStudy(hostGid, dishId, hostType))
        ),
        recallRestaurantStudy: (dispatchId: unknown, options?: { allowDiamond?: boolean }) => (
            sceneRun(() => recallRestaurantStudy(dispatchId, options || {}))
        ),
        payRestaurantStudyTuition: (dispatchId: unknown, options?: { allowDiamond?: boolean }) => (
            sceneRun(() => payRestaurantStudyTuition(dispatchId, options || {}))
        ),
        /** 学费阻塞态清理（F-35）：用户手动结清后清掉，自动召回下一轮就能重新尝试。 */
        clearStudyTuitionBlock: (dispatchId?: unknown) => clearStudyTuitionBlock(dispatchId),
        exposeRestaurantLearner: (hostGid: unknown, learnerGid: unknown, dispatchId: unknown) => (
            sceneRun(() => exposeRestaurantLearner(hostGid, learnerGid, dispatchId))
        ),
        autoDispatchRestaurantStudy: (
            hostGids?: unknown[],
            options?: { fast?: boolean, deadline?: number, myLevel?: number, friendLevels?: Record<string, number>, tasks?: any[] },
        ) => sceneRun(() => autoDispatchRestaurantStudy(hostGids, options)),
        /** 雇主状态（岗位配额/总人数/今日特长），自动雇佣用（F-23）。 */
        getRestaurantEmployerState: () => sceneRun(() => getRestaurantEmployerState()),
        /** 人才市场候选（含特长与费用档位），自动雇佣用（F-23）。 */
        getRestaurantHireCandidates: () => sceneRun(() => getRestaurantHireCandidates()),
        /**
         * 巡查快照入口顺带预热好友基础缓存（F-21）。
         *
         * 餐厅巡查里的派学（autoDispatchRestaurantStudy）要用好友 gid，而好友列表平时只有
         * 用户进过好友页/农场好友轮次才会被拉一次；没预热时那一轮只能拿到数字 GID，
         * 面板和日志都看不出是谁。ensureFriendsCached() 自带缓存判定，命中时是纯内存读，
         * 不会每轮都发协议；预热失败也不能挡住巡查本身。
         */
        getRestaurantAutomationSnapshot: async (options?: { study?: boolean, research?: boolean, restockThresholdPercent?: number, hire?: boolean }, deadline?: number) => {
            await require('../friend').ensureFriendsCached().catch(() => null);
            return sceneRun(() => getRestaurantAutomationSnapshot(options), readQuery(deadline));
        },
    };
}

/**
 * 生产实例。餐厅之前挂在活动中心下、依赖由 activity-center.ts 代为装配；
 * 现在它是独立玩法，自己装配（不反向依赖活动中心）。
 */
function createDefaultService() {
    const { types } = require('../../utils/proto');
    const { getServerTimeSec } = require('../../utils/utils');
    const { getBag, getBagItems } = require('../warehouse');
    const { businessError, int64String, int64Number, itemDto, createSerializer } = require('./deps');
    return createRestaurantService({
        types, getBag, getBagItems, getServerTimeSec,
        int64String, int64Number, itemDto, businessError,
        serializeMutation: createSerializer(),
    });
}

/**
 * 通知补领调度（F-39）：装在这里而不是 worker.ts —— 通知是账号级的实时信号，
 * 而餐厅已经有「一处装配默认实例」的先例（本文件的 createDefaultService）。
 * 调度器自己只做合并/节流/互斥，真正的领取动作仍然交给 ./auto 的单轮执行器（claimsOnly 模式）。
 */
require('./auto-claim').installRestaurantClaimPass();

module.exports = {
    createRestaurantService,
    ...createDefaultService(),
    // 餐厅每日分享（share_id=204，奖励 80041:1 外卖道具）：不切场景，独立文件
    ...require('./share'),
};
