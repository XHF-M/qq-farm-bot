export {};

/**
 * 餐厅社交自动化：给「显式配置的好友」送餐厅装饰花（F-24，share 之外的社交线）。
 *
 * 为什么单独一个模块而不是塞进 auto.ts / index.ts：
 * 送花要切两次服务（不值得为它改玩法后端正在改的两个文件），
 * 而且它的前置条件（好友列表、道具库存、周亲密度余量）跟餐厅巡查完全无关。
 * auto.ts 只负责在 run() 里调一次本模块的 runGiftDecor，挂载行由玩法后端加。
 *
 * 真机证据（tools/capture-20261230/README.md §⑤）：送花不在 CloseFriendService，
 * 链路是「VisitService.EnterScene 进好友餐厅 → ItemService.Use 带 use_config_id →
 * VisitService.LeaveScene」。
 *
 * 真机校准（2026-12-31 09:09 抓包，出处 tools/capture-20261231/ 与
 * docs/restaurant-20261228.md §9；旧样本口径已被推翻，别改回去）：
 * - 摆放成功的判定看 `UseReply`（core/src/proto/itempb.proto:42-54）：
 *   `used_items` 有量，或 `restaurant`（= restaurantpb.RestaurantItemUseResult，
 *   itempb.proto:51）里有 `social_items` / `remaining_capacity`（proto 注释写明是「剩余摆放次数」）。
 *   注意别拿餐厅快照的 `restaurant.remaining`/`capacity` 当花位——那是
 *   `dish_slots.main_slot[]` 的菜品份量（实测 2039/2050）。
 * - `GetRestaurantVisitorView` 的 `social` 只有 `mooch_status`/`trashes`/`social_items`/
 *   `can_clean_trash`，没有 `remaining_capacity`。`social_items` 条目结构
 *   `{instance_id,item_id,placer_gid,expires_at,use_config_id,x,y,placer_avatar_url}`。
 *   `expires_at` 实测 = 摆放时刻 **+24.01 小时**（6021 于 09:10 摆放 → 次日 09:10:10 到期）；
 *   早先写的「+6.7 小时」只对 2026-12-30 那批样本成立，不能拿来算花位释放。
 *   花位上限至今没有证据：12-30 那批「同一 placer 恒 3 条」只是同一批未过期花的快照
 *   （三条 `expires_at` 相同），不是「每人每餐厅 3 束」的硬上限（用户 2026-12-30 已纠正）。
 * - 送花回包形态：`used_items` + `items[{id:"1104",count:"30"}]`（餐厅经验）+
 *   `restaurant.social_items[{instance_id:"41", item_id:"6021", use_config_id:"602106",
 *   x:"18", y:"18", expires_at, placer_gid, placer_avatar_url}]`；
 *   **没有 `social_reward`、也没有任何亲密度推送**（那是 6011 这类农场互动道具才有，见下）。
 * - 装饰花 6021/6022/6023 **没有周亲密度限额**：`CheckIntimacyWeeklyLimit(item_id=6021)`
 *   回包本来就不填 `remaining`（只有 uid/period_start/period_end/flag），这不是「余量 0」
 *   ——proto3 不序列化零值，所以「缺字段」必须按 item_id 分类解释，不能只看字段在不在。
 *   它真正的限额维度是**日限**：`itempb.ItemUseDailyNotify` 按 use_config_id 分组
 *   （`{type:"602106", item_ids:["602106","602206","602306"], current:"3", limit:"100"}`），
 *   三色花共享每天 100 次（4 个连接全一致；早先注释写「不是限制」「limit 1000」都不对）。
 *   只有 6011 这类农场互动道具才有周额度（自然周，周一起：抓包里 `remaining:"18"`，
 *   反向那发 `weekly_gained:8` 后字段消失 = 8−8 归零被 proto3 省略）。
 * - 所以「送不出去」只可能是背包里没有 6021/6022/6023、花位满了，或日限 100 打满——
 *   跟「周亲密度」无关，别再把缺 `remaining` 当满额跳过（判定见下方 WeeklyIntimacyGate 三态门）。
 */

const network = require('../../utils/network');
const { types } = require('../../utils/proto');
const { log, logWarn } = require('../../utils/utils');
const { inScene, send: sendRaw } = require('./transport');
const {
    RESTAURANT_DECOR_GIFT_ITEMS,
    RESTAURANT_DECOR_GIFT_GIDS_KEY,
    MAX_DECOR_GIFTS_PER_ROUND,
    restaurantDecorGiftGids,
} = require('../../config/restaurant-automation');

const VISIT_SERVICE = 'gamepb.visitpb.VisitService';
const ITEM_SERVICE = 'gamepb.itempb.ItemService';
const LOG_TAG = 'restaurant';

/** 好友餐厅也是全局场景 3（跟自己的餐厅同一个场景 id，靠 host_gid 区分宿主）。 */
const RESTAURANT_SCENE = 3;
/** EnterScene.reason：2 = 好友列表点进来（客户端同款）。 */
const ENTER_REASON_FRIEND_LIST = 2;
/** HostType：0 真人。全部好友都按真人处理（BOT/人形好友见不到送花入口）。 */
const HOST_TYPE_PLAYER = 0;

/**
 * 网关繁忙：换个候选（不带 uid）再试一次，不算真失败。
 * 1000020 不放这里——上游 ceaabbcc 的口径是「进场/参数被拒 → 跳过该好友」，重试只是多打一次。
 */
const RETRY_USE_CODES = new Set([1020001]);
/**
 * 只跳过「这个人这次送不了」的明确拒绝码，换下一个好友继续：
 * 1005030 = 本周亲密度满了；1054003 = 真实语义尚未真机验证（早期按「摆满」猜的），先按跳过处理；
 * 1000020 = 进场/参数被拒（上游 ceaabbcc 也是跳过，且这种不进场的失败不补发 LeaveScene）。
 * 送花不看花的有效期、也不数对方餐厅已有的束数——用户口径：能送出去就送，重复送允许。
 */
const SKIP_USE_CODES = new Set([1054003, 1005030, 1000020]);

/**
 * 进场被明确拒绝（没进到好友餐厅）：
 * 1000020（上游注释举例：农场 NPC 小果这种角色进不了餐厅）、1054003、1005030、
 * 以及「餐厅未创建 / 非双方同玩好友」文案。这种不该补发 LeaveScene——没进场就离场只会刷失败日志。
 * 没有任何错误码的失败（超时等）保持保守：可能包已经落地，照常补一次离场。
 */
function isEnterSceneRefused(error: any): boolean {
    if (num(error?.code) > 0) return true;
    const message = String(error?.message || error || '');
    return message.includes('餐厅未创建') || message.includes('非双方同玩好友');
}

function num(value: any): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

function str(value: any): string {
    if (value === undefined || value === null) return '';
    return String(value);
}

function businessError(message: string, code: string): any {
    const error: any = new Error(message);
    error.code = code;
    return error;
}

/** 原始 RPC：编解码自己来，服务名/方法名由调用方给（visitpb / itempb 都不在 Restaurant 前缀下）。 */
async function rpc(
    service: string,
    method: string,
    requestType: string,
    replyType: string,
    input: any = {},
): Promise<any> {
    const reqType: any = (types as any)[requestType];
    const respType: any = (types as any)[replyType];
    if (!reqType) throw businessError(`协议类型缺失: ${requestType}`, 'RESTAURANT_PROTO_MISSING');
    if (!respType) throw businessError(`协议类型缺失: ${replyType}`, 'RESTAURANT_PROTO_MISSING');
    const payload = Buffer.from(reqType.encode(reqType.fromObject(input || {})).finish());
    const { body } = await sendRaw(service, method, payload);
    return respType.decode(body);
}

/** 自己的 gid：用于把「配错成自己」的好友剔掉，不然会把花摆到自己家。 */
function selfGid(): string {
    const state = typeof network.getUserState === 'function' ? network.getUserState() : null;
    return str(state?.gid);
}

/**
 * 只送显式配置的好友：`restaurant_decor_gift_gids`（≤100）。
 * 剔除自己的 gid 与好友黑名单；名单为空就一个人都不送（绝不退化成全好友广播）。
 */
function giftTargets(automation: any = {}, blacklist: string[] = []): string[] {
    const configured = restaurantDecorGiftGids(automation?.[RESTAURANT_DECOR_GIFT_GIDS_KEY]);
    const self = selfGid();
    const blocked = new Set(blacklist.map((gid) => str(gid).trim()).filter(Boolean));
    return configured.filter((gid) => gid !== self && !blocked.has(gid));
}

/**
 * 包里可送的装饰花：只认 6021/6022/6023，跳过锁定的堆，
 * 数量多的排前面（少留半堆，分包更整齐）。
 */
function giftStacks(bag: any): Array<{ itemId: number, uid: number, count: number }> {
    const items: any[] = Array.isArray(bag?.item_bag?.items)
        ? bag.item_bag.items
        : Array.isArray(bag?.items) ? bag.items : [];
    const stacks: Array<{ itemId: number, uid: number, count: number }> = [];
    for (const item of items) {
        const itemId = num(item?.id);
        if (!Object.prototype.hasOwnProperty.call(RESTAURANT_DECOR_GIFT_ITEMS, itemId)) continue;
        const count = num(item?.count);
        if (count <= 0) continue;
        if (item?.locked === true || num(item?.locked) > 0) continue;
        stacks.push({ itemId, uid: num(item?.uid), count });
    }
    return stacks.sort((a, b) => b.count - a.count);
}

async function enterFriendScene(hostGid: string): Promise<void> {
    await rpc(VISIT_SERVICE, 'EnterScene', 'VisitEnterSceneRequest', 'VisitEnterSceneReply', {
        host_gid: hostGid,
        global_scene_id: RESTAURANT_SCENE,
        reason: ENTER_REASON_FRIEND_LIST,
        host_type: HOST_TYPE_PLAYER,
    });
}

async function leaveFriendScene(hostGid: string): Promise<void> {
    // 退场景失败不影响已经摆好的花，只记 warn（同 index.ts 的 leaveHostScene 口径）。
    try {
        await rpc(VISIT_SERVICE, 'LeaveScene', 'VisitLeaveSceneRequest', 'VisitLeaveSceneReply', {
            host_gid: hostGid,
            global_scene_id: RESTAURANT_SCENE,
            host_type: HOST_TYPE_PLAYER,
        });
    } catch (error: any) {
        logWarn(LOG_TAG, `离开好友餐厅失败（gid=${hostGid}）：${error?.message || error}`);
    }
}

/**
 * 在好友餐厅摆一束花。
 *
 * 候选顺序：带 uid 的精确堆 → 省略 uid（服务端按道具类型自己扣）。
 * 只对「uid 过期 / 网关繁忙」换候选，其它错误直接冒泡给上层判跳过。
 * 回包必须能证明真的消耗/摆放了：used_items 有量，或餐厅侧回了 RestaurantItemUseResult。
 * 两者都没有就当成「没送出去」抛错，避免下轮重复扣花。
 */
async function useFlowerOnFriend(
    hostGid: string,
    stack: { itemId: number, uid: number },
): Promise<void> {
    const config = (RESTAURANT_DECOR_GIFT_ITEMS as any)[stack.itemId];
    const candidates: any[] = [];
    if (stack.uid > 0) {
        candidates.push({ item: { id: stack.itemId, count: 1, uid: stack.uid }, target: { host_gid: hostGid, use_config_id: config.useConfigId } });
    }
    candidates.push({ item: { id: stack.itemId, count: 1 }, target: { host_gid: hostGid, use_config_id: config.useConfigId } });

    let lastError: any = null;
    for (const candidate of candidates) {
        try {
            const reply: any = await rpc(ITEM_SERVICE, 'Use', 'UseRequest', 'UseReply', candidate);
            const used = (Array.isArray(reply?.used_items) ? reply.used_items : [])
                .reduce((sum: number, item: any) => sum + num(item?.count), 0);
            const restaurant = reply?.restaurant || null;
            if (used <= 0 && !restaurant) {
                throw businessError('送花回包未确认消耗', 'RESTAURANT_GIFT_UNCONFIRMED');
            }
            // 回包里的 remaining_capacity / social_items 只用来看「确实摆上了」，不参与后续判断：
            // 语义（proto 注释写「剩余摆放次数」）尚未真机验证，且用户口径是能送就送、允许重复。
            return;
        } catch (error: any) {
            lastError = error;
            if (!RETRY_USE_CODES.has(num(error?.code))) throw error;
        }
    }
    throw lastError || businessError('送花失败', 'RESTAURANT_GIFT_FAILED');
}

/**
 * 周亲密度余量查询函数：deps 没注入时退回 close-friend 的实现
 * （懒加载，避免 restaurant 模块化时就把好友服务整套拉进来）。
 */
function resolveWeeklyFetcher(deps: any): ((gid: string, itemId: number) => Promise<any>) | null {
    // 显式注入了（哪怕是 null，表示「本环境没有这个查询」）就用注入的，不去碰真实服务。
    if (deps && Object.prototype.hasOwnProperty.call(deps, 'fetchWeeklyIntimacy')) {
        return typeof deps.fetchWeeklyIntimacy === 'function' ? deps.fetchWeeklyIntimacy : null;
    }
    try {
        const { fetchWeeklyIntimacy } = require('../close-friend');
        return typeof fetchWeeklyIntimacy === 'function' ? fetchWeeklyIntimacy : null;
    } catch {
        return null;
    }
}

/**
 * 周亲密度门槛的三种结论，**不能**压成一个数字：
 *   - `limited`：服务端给了剩余额度，`remaining <= 0` 才是本周已满 → 跳过该好友；
 *   - `unlimited`：服务端没下发 `remaining`（该道具不受周限额约束，如餐厅装饰花 6021/6022/6023，
 *     2026-12-31 真机抓包只有 uid/period_start/period_end/flag）→ 直接送；
 *   - `unknown`：没有查询函数 / RPC 抛错，证明不了也不否定 → 记 warn 后照常送，由 Use 回包裁决
 *     （真满了服务端会回 1005030，走 SKIP_USE_CODES）。
 *
 * 之前这里把「缺字段」当 0 用，等于把 unlimited 当成「已满」，装饰花一束都送不出去。
 */
type WeeklyIntimacyGate =
    | { kind: 'limited', remaining: number }
    | { kind: 'unlimited' }
    | { kind: 'unknown', error: string };

async function weeklyGate(
    fetchWeekly: ((gid: string, itemId: number) => Promise<any>) | null,
    hostGid: string,
    itemId: number,
): Promise<WeeklyIntimacyGate> {
    if (typeof fetchWeekly !== 'function') return { kind: 'unknown', error: '没有可用的周亲密度查询函数' };
    try {
        const weekly: any = await fetchWeekly(hostGid, itemId);
        // hasRemaining 是判断依据；老实现/测试桩没这个字段时退回「数字有限即受限」的旧口径。
        const hasRemaining: boolean = weekly?.hasRemaining === undefined
            ? Number.isFinite(Number(weekly?.remaining))
            : weekly.hasRemaining === true;
        if (!hasRemaining) return { kind: 'unlimited' };
        const remaining = Number(weekly?.remaining);
        if (!Number.isFinite(remaining)) return { kind: 'unknown', error: '回包没有可用的 remaining' };
        return { kind: 'limited', remaining };
    } catch (error: any) {
        logWarn(LOG_TAG, `查周亲密度余量失败（gid=${hostGid}）：${error?.message || error}`);
        return { kind: 'unknown', error: String(error?.message || error) };
    }
}

export interface GiftDecorResult {
    changed: boolean;
    detail: string;
}

/**
 * 一轮送花：给配置里的好友逐个送，单轮最多尝试 MAX_DECOR_GIFTS_PER_ROUND 束
 * （这是本仓库自己的节流常量，不是服务端上限，服务端上限尚未验证）。
 *
 * 判定顺序（每束都重来一遍，因为亲密度/次数是按人算的）：
 *   1. 配置里没有好友 → 直接返回「未配置」，不动任何 RPC。
 *   2. 包里没有可送的花 → 返回「没有可送的道具」。
 *   3. 周亲密度余量 ≤ 0 → 这个好友本轮跳过（明确满额）；查不到（普通好友可能不在密友服务里）
 *      → 记一条 warn 后照常进场景 Use，由服务端回包裁决（同 close-friend-auto 的口径）。
 *   4. 进好友餐厅 → Use（带 use_config_id）→ 退场景。
 *
 * 成功判定只看回包：`used_items` 有量（或等价成功标志）就算送出；只有明确拒绝码
 * （RETRY_USE_CODES 换参数再试一次、SKIP_USE_CODES 跳过该好友）才算这次没送成。
 * 不按 `expires_at`、也不按对方餐厅已有 `social_items` 条数做跳过判断。
 *
 * 不抛错：失败只降级成 detail 文案，自动化下一步照跑（跟 auto.ts 的 step 口径一致）。
 */
async function runGiftDecor(snapshot: any, automation: any = {}, deps: any = {}): Promise<GiftDecorResult> {
    void snapshot;
    const writeLog = typeof deps.log === 'function' ? deps.log : log;
    const blacklist: string[] = Array.isArray(deps.blacklist)
        ? deps.blacklist.map((gid: any) => str(gid))
        : [];
    const targets = giftTargets(automation, blacklist);
    if (targets.length === 0) return { changed: false, detail: '未配置送花好友' };

    let bag: any;
    try {
        bag = await (typeof deps.getBag === 'function' ? deps.getBag() : require('../warehouse').getBag());
    } catch (error: any) {
        return { changed: false, detail: `读取背包失败：${error?.message || error}` };
    }
    let stacks = giftStacks(bag);
    if (stacks.length === 0) return { changed: false, detail: '没有可送的装饰花' };

    const fetchWeekly = resolveWeeklyFetcher(deps);
    const limit = Math.min(MAX_DECOR_GIFTS_PER_ROUND, targets.length);
    let gifted = 0;
    let reason = '';
    for (const hostGid of targets) {
        if (gifted >= limit) break;
        const stack = stacks[0];
        if (!stack) {
            // 花送完了：已经是成功的一轮，detail 不用再解释。
            if (gifted === 0) reason = '没有可送的装饰花';
            break;
        }
        const itemName = (RESTAURANT_DECOR_GIFT_ITEMS as any)[stack.itemId].name;
        const gate = await weeklyGate(fetchWeekly, hostGid, stack.itemId);
        if (gate.kind === 'limited' && gate.remaining <= 0) {
            writeLog(LOG_TAG, `好友 ${hostGid} 本周${itemName}亲密度已满，跳过`);
            reason = '部分好友本周亲密度已满';
            continue;
        }
        if (gate.kind === 'unknown') {
            // CheckIntimacyWeeklyLimit 属于密友服务，普通好友可能查不到额度。
            // 查不到不等于能送：照常进好友餐厅发 Use，由服务端回包裁决（满额会回 1005030，走 SKIP_USE_CODES）。
            writeLog(LOG_TAG, `查不到好友 ${hostGid} 的${itemName}周亲密度余量，仍尝试送花，由服务端判定`);
        }
        try {
            await inScene(async () => {
                try {
                    await enterFriendScene(hostGid);
                } catch (error: any) {
                    // 明确拒绝进场（1000020 等）说明没进到好友餐厅，不补发 LeaveScene；
                    // 没有错误码（超时等）时包可能已经落地，保守补一次离场。
                    if (!isEnterSceneRefused(error)) await leaveFriendScene(hostGid);
                    throw error;
                }
                try {
                    return await useFlowerOnFriend(hostGid, stack);
                } finally {
                    await leaveFriendScene(hostGid);
                }
            });
            gifted += 1;
            stack.count -= 1;
            if (stack.count <= 0) stacks = stacks.slice(1);
            else stacks = giftStacks({ items: stacks.map((s) => ({ id: s.itemId, uid: s.uid, count: s.count })) });
        } catch (error: any) {
            const code = num(error?.code);
            const message = error?.message || String(error);
            if (SKIP_USE_CODES.has(code)) {
                writeLog(LOG_TAG, `好友 ${hostGid} 送不了${itemName}（${message}），跳过`);
                reason = '部分好友暂不可送';
                continue;
            }
            writeLog(LOG_TAG, `给好友 ${hostGid} 送${itemName}失败：${message}`);
            reason = `送花失败：${message}`;
        }
    }

    if (gifted === 0) return { changed: false, detail: reason || '本轮没有送出的花' };
    const detail = `送出 ${gifted} 束`;
    return { changed: true, detail: reason ? `${detail}（${reason}）` : detail };
}

// ==================== 偷师好友建档与菜系等级筛选（F-38，依据上游 6eade882 / c6699a2a） ====================
//
// 为什么要建档：本仓原来的 autoDispatchRestaurantStudy 只带一个内存里的冷却 Map，
// 好友「已学完 / 未开放偷师 / 接待位满」这些结论每轮巡查都要重新问一遍服务端，
// 而且不知道对方菜系，没法在「我这一级已经把某菜系学完」时直接跳过整片好友。
// 这里把上游的 planStudyHosts / buildCuisineStudyProgress 抽成纯函数 + 一个小 JSON 档案，
// index.ts 的派遣循环只需要换成「先 plan、再逐位尝试、把结果写回档案」。

const CATALOG_FILE = require('../../activity-data/restaurant-2026122801.json');
const { readJsonFileStrict, writeJsonFileAtomic } = require('../json-db');
const { getDataFile } = require('../../config/runtime-paths');

/** 已确认当前等级无可学菜的好友：自身升级前的周期复查间隔（毫秒）。 */
const STUDY_EXHAUSTED_RECHECK_MS = 6 * 60 * 60_000;
/** 已确认未开放偷师/餐厅未创建的好友复查间隔（毫秒）。 */
const STUDY_LOCKED_RECHECK_MS = 24 * 60 * 60_000;
/** 建档最多保留多少个好友，避免 JSON 越滚越大（按 checkedAt 保留最近的）。 */
const STUDY_MARK_MAX_HOSTS = 500;
/** 超过这个时间没被复查过的档案直接丢掉（天）。 */
const STUDY_MARK_MAX_AGE_MS = 30 * 24 * 60 * 60_000;

interface StudyHostDishMark {
    recipeId: number;
    level: number;
    isMain: boolean;
}

interface StudyHostMark {
    status: 'learnable' | 'exhausted' | 'locked' | 'busy';
    checkedAt: number;
    myLevel: number;
    cuisineId?: number;
    hostRestaurantLevel?: number;
    hostFarmLevel?: number;
    learnableDishes?: StudyHostDishMark[];
    nextUnlockLevel?: number;
    maxDishLevel?: number;
    hasLearnableSide?: boolean;
    lastCode?: number;
    busyUntil?: number;
}

interface DishMeta {
    level: number;
    cuisineId: number;
    isMain: boolean;
}

/** 官方菜谱目录：菜系、解锁等级（配置写在 cond「餐厅等级:N」里）、主餐/配餐。 */
const dishMetaById = new Map<number, DishMeta>();
for (const raw of (CATALOG_FILE as any)?.dishes || []) {
    const id = Number(raw?.dishId);
    if (!(id > 0)) continue;
    const matched = /餐厅等级[:：]\s*(\d+)/.exec(String(raw?.cond || ''));
    dishMetaById.set(id, {
        level: matched ? Number(matched[1]) || 1 : 1,
        cuisineId: Number(raw?.cuisineId) || 0,
        isMain: raw?.dishType === '主餐',
    });
}

function dishMeta(recipeId: unknown): DishMeta | undefined {
    return dishMetaById.get(Number(recipeId));
}

/**
 * 自身未掌握的菜谱判定器：`recipes` 是面板/快照里的 recipeAll。
 *
 * 注意外菜系尚未收录的菜谱根本不会出现在自己的 recipeAll 里，
 * 所以「查不到」必须视为可学（上游 c6699a2a 的 bug 就是这里把新菜筛掉了）。
 */
function studyableFromRecipes(recipes: any[], activeRecipeIds: number[] = []): (recipeId: number) => boolean {
    const active = new Set(activeRecipeIds.map((id) => Number(id)));
    const byId = new Map<number, any>((recipes || []).map((raw: any) => [Number(raw?.recipeId ?? raw?.dishId), raw]));
    return (recipeId: number): boolean => {
        const id = Number(recipeId);
        if (!(id > 0) || active.has(id)) return false;
        const existing = byId.get(id);
        if (!existing) return true;
        return existing.notMastered === true && existing.mastered !== true && existing.levelLocked !== true;
    };
}

interface CuisineStudyStat {
    doneAtMyLevel: boolean;
    minUnmasteredLevel: number;
    nextHigherLevel: number;
}

interface CuisineStudyProgress {
    sideDoneAtMyLevel: boolean;
    minUnmasteredSideLevel: number;
    byCuisine: Map<number, CuisineStudyStat>;
}

/**
 * 按官方菜谱全量目录 + 自身掌握情况，算出当前餐厅等级下：
 * 1) 哪些菜系已经把这一级能学的主菜全部偷师完（整片好友可以跳过）；
 * 2) 每个菜系尚未学完的最低主菜等级（好友餐厅等级低于它就不可能有新菜）。
 */
function buildCuisineStudyProgress(myLevel: number, isStudyable: (recipeId: number) => boolean): CuisineStudyProgress | null {
    if (!(myLevel > 0)) return null;
    if (!dishMetaById.size) return null;
    let minUnmasteredSideLevel = Infinity;
    const byCuisine = new Map<number, CuisineStudyStat>();
    for (const [dishId, meta] of dishMetaById) {
        const level = meta.level;
        if (!(dishId > 0) || !(level > 0)) continue;
        if (!meta.isMain) {
            if (level <= myLevel && isStudyable(dishId) && level < minUnmasteredSideLevel) minUnmasteredSideLevel = level;
            continue;
        }
        const cuisineId = meta.cuisineId;
        if (!(cuisineId > 0)) continue;
        let stat = byCuisine.get(cuisineId);
        if (!stat) {
            stat = { doneAtMyLevel: true, minUnmasteredLevel: Infinity, nextHigherLevel: 0 };
            byCuisine.set(cuisineId, stat);
        }
        if (level <= myLevel) {
            if (isStudyable(dishId)) {
                stat.doneAtMyLevel = false;
                if (level < stat.minUnmasteredLevel) stat.minUnmasteredLevel = level;
            }
        } else if (stat.nextHigherLevel === 0 || level < stat.nextHigherLevel) {
            stat.nextHigherLevel = level;
        }
    }
    return {
        sideDoneAtMyLevel: !Number.isFinite(minUnmasteredSideLevel),
        minUnmasteredSideLevel,
        byCuisine,
    };
}

type StudyHostTier = 'learnable' | 'unscanned' | 'busy_learnable' | 'busy_unknown' | 'last_host' | 'stale_recheck';

interface PlannedStudyHost {
    gid: string;
    tier: StudyHostTier;
    friendLevel: number;
    hostRestaurantLevel: number;
    maxDishLevel: number;
    hasMain: boolean;
    bestLevel: number;
    isHigherLevel: boolean;
    order: number;
}

interface PlanStudyHostsInput {
    /** 本轮候选好友（已去重、已剔除自己/黑名单，顺序即轮转顺序）。 */
    hosts: string[];
    marks?: Record<string, StudyHostMark>;
    myLevel?: number;
    /** 自己的农场等级：好友农场等级更高的，餐厅大概率也更高级。 */
    selfFarmLevel?: number;
    /** gid → 好友农场等级（好友列表里的 level）。 */
    friendLevels?: Record<string, number>;
    lastHost?: string;
    isStudyable?: (recipeId: number) => boolean;
    now?: number;
}

interface PlanStudyHostsResult {
    primary: PlannedStudyHost[];
    fallback: PlannedStudyHost[];
    totalWhitelist: number;
    knownLearnableCount: number;
    skippedExhausted: number;
    skippedLocked: number;
    skippedCuisineDone: number;
    skippedHostLevelLow: number;
}

/**
 * 排队：本地档案里已知还有可学菜的好友先跑（直奔目标），没扫过的次之，接待位满的垫后，
 * 上一轮偷过的那位和「过期需要复查」的只作兜底。菜系已学完/对方等级不够的直接不排。
 */
function planStudyHosts(input: PlanStudyHostsInput): PlanStudyHostsResult {
    const marks = input.marks || {};
    const myLevel = Number(input.myLevel) || 0;
    const selfFarmLevel = Number(input.selfFarmLevel) || 0;
    const friendLevels = input.friendLevels || {};
    const isStudyable = input.isStudyable || (() => true);
    const now = Number(input.now) || Date.now();
    const lastHost = String(input.lastHost || '');
    const hosts = (input.hosts || []).map((gid) => String(gid)).filter(Boolean);
    const cuisineProgress = buildCuisineStudyProgress(myLevel, isStudyable);

    const knownLearnable: PlannedStudyHost[] = [];
    const unscanned: PlannedStudyHost[] = [];
    const busyLearnable: PlannedStudyHost[] = [];
    const busyUnknown: PlannedStudyHost[] = [];
    const lastHostFallback: PlannedStudyHost[] = [];
    const staleRecheck: PlannedStudyHost[] = [];
    let skippedExhausted = 0;
    let skippedLocked = 0;
    let skippedCuisineDone = 0;
    let skippedHostLevelLow = 0;

    hosts.forEach((gid, order) => {
        const mark = marks[gid];
        const friendLevel = Number(friendLevels[gid]) || 0;
        const hostRestaurantLevel = Number(mark?.hostRestaurantLevel) || 0;
        const maxDishLevel = Number(mark?.maxDishLevel) || 0;
        const knownRestLevel = Math.max(hostRestaurantLevel, maxDishLevel);
        const isHigherLevel = (myLevel > 0 && knownRestLevel > myLevel)
            || (selfFarmLevel > 0 && friendLevel > selfFarmLevel);
        const isLast = !!lastHost && gid === lastHost;
        const isBusyNow = !!mark?.busyUntil && now < mark.busyUntil;
        const hostFarmLevelGrew = Number(mark?.hostFarmLevel) > 0 && friendLevel > Number(mark?.hostFarmLevel);

        const makeEntry = (tier: StudyHostTier, hasMain = false, bestLevel = 0): PlannedStudyHost => ({
            gid,
            tier,
            friendLevel,
            hostRestaurantLevel,
            maxDishLevel,
            hasMain,
            bestLevel,
            isHigherLevel,
            order,
        });

        // 1) 档案里明确记着还有当前等级能学的菜：直奔目标，别被下面的剪枝误杀。
        if (mark?.status === 'learnable') {
            const stillLearnable = (mark.learnableDishes || []).filter((dish) =>
                dish.recipeId > 0
                && dish.level > 0
                && (myLevel <= 0 || dish.level <= myLevel)
                && isStudyable(dish.recipeId));
            if (stillLearnable.length > 0) {
                const hasMain = stillLearnable.some((dish) => dish.isMain);
                const bestLevel = Math.max(...stillLearnable.map((dish) => dish.level));
                if (isLast) lastHostFallback.push(makeEntry('last_host', hasMain, bestLevel));
                else if (isBusyNow) busyLearnable.push(makeEntry('busy_learnable', hasMain, bestLevel));
                else knownLearnable.push(makeEntry('learnable', hasMain, bestLevel));
                return;
            }
        }

        // 2) 菜系剪枝：该菜系这一级已学完，或对方等级低于我还没学的最低门槛 → 不排。
        const hostCuisineId = Number(mark?.cuisineId) || 0;
        const cuisineStat = cuisineProgress && hostCuisineId > 0 ? cuisineProgress.byCuisine.get(hostCuisineId) : undefined;
        if (cuisineProgress && cuisineStat) {
            const effectiveHostLevel = hostRestaurantLevel > 0
                ? hostRestaurantLevel
                : (mark?.status === 'exhausted' && maxDishLevel > 0 ? maxDishLevel : 0);
            const sideCovered = cuisineProgress.sideDoneAtMyLevel
                || mark?.hasLearnableSide === false
                || (effectiveHostLevel > 0 && effectiveHostLevel < cuisineProgress.minUnmasteredSideLevel && !hostFarmLevelGrew);
            if (cuisineStat.doneAtMyLevel && sideCovered) {
                skippedCuisineDone += 1;
                return;
            }
            if (!cuisineStat.doneAtMyLevel
                && effectiveHostLevel > 0
                && effectiveHostLevel < cuisineStat.minUnmasteredLevel
                && sideCovered
                && !hostFarmLevelGrew) {
                skippedHostLevelLow += 1;
                return;
            }
        }

        if (mark?.status === 'learnable') {
            // 记下的菜都学完了：复核一次这位还有没有别的可学菜。
            if (isLast) lastHostFallback.push(makeEntry('last_host'));
            else unscanned.push(makeEntry('unscanned'));
            return;
        }
        if (mark?.status === 'exhausted') {
            const nextUnlock = Number(mark.nextUnlockLevel) || 0;
            const unlockedByMyLevel = myLevel > Number(mark.myLevel || 0) && (!(nextUnlock > 0) || myLevel >= nextUnlock);
            if (unlockedByMyLevel || hostFarmLevelGrew) {
                if (isLast) lastHostFallback.push(makeEntry('last_host'));
                else unscanned.push(makeEntry('unscanned'));
                return;
            }
            if (now - Number(mark.checkedAt || 0) >= STUDY_EXHAUSTED_RECHECK_MS) staleRecheck.push(makeEntry('stale_recheck'));
            else skippedExhausted += 1;
            return;
        }
        if (mark?.status === 'locked') {
            // 1000020 这种硬拒（参数/角色问题）不会自己好，留到复查窗口再看。
            if (hostFarmLevelGrew || now - Number(mark.checkedAt || 0) >= STUDY_LOCKED_RECHECK_MS) {
                staleRecheck.push(makeEntry('stale_recheck'));
            } else {
                skippedLocked += 1;
            }
            return;
        }

        if (isLast) lastHostFallback.push(makeEntry('last_host'));
        else if (isBusyNow) busyUnknown.push(makeEntry('busy_unknown'));
        else unscanned.push(makeEntry('unscanned'));
    });

    const compareLearnable = (a: PlannedStudyHost, b: PlannedStudyHost) =>
        (Number(b.hasMain) - Number(a.hasMain))
        || (b.bestLevel - a.bestLevel)
        || (Number(b.isHigherLevel) - Number(a.isHigherLevel))
        || (b.hostRestaurantLevel - a.hostRestaurantLevel)
        || (b.friendLevel - a.friendLevel)
        || (a.order - b.order);
    const compareExplore = (a: PlannedStudyHost, b: PlannedStudyHost) =>
        (Number(b.isHigherLevel) - Number(a.isHigherLevel))
        || (b.hostRestaurantLevel - a.hostRestaurantLevel)
        || (b.friendLevel - a.friendLevel)
        || (b.maxDishLevel - a.maxDishLevel)
        || (a.order - b.order);

    knownLearnable.sort(compareLearnable);
    busyLearnable.sort(compareLearnable);
    unscanned.sort(compareExplore);
    busyUnknown.sort(compareExplore);
    staleRecheck.sort(compareExplore);

    return {
        primary: [...knownLearnable, ...unscanned, ...busyLearnable, ...busyUnknown],
        fallback: [...lastHostFallback, ...staleRecheck],
        totalWhitelist: hosts.length,
        knownLearnableCount: knownLearnable.length + busyLearnable.length,
        skippedExhausted,
        skippedLocked,
        skippedCuisineDone,
        skippedHostLevelLow,
    };
}

/** 档案文件：每个账号一份，跟餐厅自动化的其它 JSON 放同一个 data 目录。 */
function studyMarksPath(gid: string): string {
    return getDataFile(`restaurant-study-${gid}.json`);
}

function loadStudyHostMarks(gid: unknown): Record<string, StudyHostMark> {
    const id = str(gid);
    if (!/^[1-9]\d*$/.test(id)) return {};
    let raw: any = {};
    try {
        raw = readJsonFileStrict(studyMarksPath(id), () => ({}));
    } catch {
        // 档案坏了不能把巡查带崩：当空档案重建。
        raw = {};
    }
    const hosts = raw && typeof raw === 'object' && raw.hosts && typeof raw.hosts === 'object' ? raw.hosts : {};
    const out: Record<string, StudyHostMark> = {};
    const now = Date.now();
    for (const [hostGid, mark] of Object.entries<any>(hosts)) {
        if (!/^[1-9]\d*$/.test(hostGid) || !mark || typeof mark !== 'object') continue;
        if (now - (Number(mark.checkedAt) || 0) > STUDY_MARK_MAX_AGE_MS) continue;
        out[hostGid] = mark as StudyHostMark;
    }
    return out;
}

/** 写档案：按 checkedAt 只留最近的 STUDY_MARK_MAX_HOSTS 位，避免文件无限长。 */
function saveStudyHostMarks(gid: unknown, marks: Record<string, StudyHostMark>): void {
    const id = str(gid);
    if (!/^[1-9]\d*$/.test(id)) return;
    const rows = Object.entries(marks || {})
        .filter(([hostGid, mark]) => /^[1-9]\d*$/.test(hostGid) && mark && typeof mark === 'object')
        .sort((a, b) => (Number(b[1].checkedAt) || 0) - (Number(a[1].checkedAt) || 0))
        .slice(0, STUDY_MARK_MAX_HOSTS);
    writeJsonFileAtomic(studyMarksPath(id), { version: 1, hosts: Object.fromEntries(rows) });
}

interface StudyAttemptInput {
    myLevel?: number;
    hostRestaurantLevel?: number;
    friendLevel?: number;
    code?: number;
    now?: number;
}

/** 读到可学菜：记下具体哪几道能学（含外菜系未收录的新菜），下次直奔目标。 */
function studyHostMarkLearnable(candidates: any[], input: StudyAttemptInput = {}): StudyHostMark {
    const myLevel = Number(input.myLevel) || 0;
    const now = Number(input.now) || Date.now();
    const dishes: StudyHostDishMark[] = [];
    let maxDishLevel = 0;
    let nextUnlockLevel = 0;
    for (const raw of candidates || []) {
        const recipeId = Number(raw?.dishId ?? raw?.recipeId) || 0;
        if (!(recipeId > 0)) continue;
        const meta = dishMeta(recipeId);
        const level = Number(raw?.dishUnlockLevel ?? raw?.level) || meta?.level || 0;
        const isMain = raw?.isMainDish != null ? raw.isMainDish === true : !!meta?.isMain;
        if (level > maxDishLevel) maxDishLevel = level;
        if (myLevel > 0 && level > myLevel) {
            if (!(nextUnlockLevel > 0) || level < nextUnlockLevel) nextUnlockLevel = level;
            continue;
        }
        if (!(level > 0)) continue;
        dishes.push({ recipeId, level, isMain });
    }
    if (!dishes.length) {
        return {
            status: 'exhausted',
            checkedAt: now,
            myLevel,
            ...(input.hostRestaurantLevel ? { hostRestaurantLevel: Number(input.hostRestaurantLevel) } : {}),
            ...(input.friendLevel ? { hostFarmLevel: Number(input.friendLevel) } : {}),
            maxDishLevel,
            ...(nextUnlockLevel > 0 ? { nextUnlockLevel } : {}),
        };
    }
    const mainDish = dishes.find((dish) => dish.isMain) || dishes[0];
    const cuisineId = dishMeta(mainDish.recipeId)?.cuisineId || 0;
    return {
        status: 'learnable',
        checkedAt: now,
        myLevel,
        ...(cuisineId > 0 ? { cuisineId } : {}),
        ...(input.hostRestaurantLevel ? { hostRestaurantLevel: Number(input.hostRestaurantLevel) } : {}),
        ...(input.friendLevel ? { hostFarmLevel: Number(input.friendLevel) } : {}),
        learnableDishes: dishes,
        maxDishLevel,
        hasLearnableSide: dishes.some((dish) => !dish.isMain),
        ...(nextUnlockLevel > 0 ? { nextUnlockLevel } : {}),
    };
}

/** 未开放偷师 / 餐厅未创建：记 locked，24 小时（或对方农场升级）后再看。 */
function studyHostMarkLocked(input: StudyAttemptInput = {}): StudyHostMark {
    return {
        status: 'locked',
        checkedAt: Number(input.now) || Date.now(),
        myLevel: Number(input.myLevel) || 0,
        ...(Number(input.code) ? { lastCode: Number(input.code) } : {}),
        ...(input.friendLevel ? { hostFarmLevel: Number(input.friendLevel) } : {}),
    };
}

/** 接待位满 / 刚被偷过：档案不动结论，只把这位压到 busyUntil 之后。 */
function withStudyHostBusy(mark: StudyHostMark | undefined, busyUntil: number, now: number = Date.now()): StudyHostMark {
    const base: StudyHostMark = mark && typeof mark === 'object'
        ? { ...mark }
        : { status: 'busy', checkedAt: now, myLevel: 0 };
    base.busyUntil = Number(busyUntil) || 0;
    base.checkedAt = Number(now) || Date.now();
    return base;
}

module.exports = {
    runGiftDecor,
    // 供用例单测的纯函数
    giftTargets,
    giftStacks,
    // F-38 偷师好友建档
    buildCuisineStudyProgress,
    planStudyHosts,
    studyableFromRecipes,
    loadStudyHostMarks,
    saveStudyHostMarks,
    studyHostMarkLearnable,
    studyHostMarkLocked,
    withStudyHostBusy,
    STUDY_EXHAUSTED_RECHECK_MS,
    STUDY_LOCKED_RECHECK_MS,
    STUDY_MARK_MAX_HOSTS,
};
