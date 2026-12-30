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
 * VisitService.LeaveScene」，每周余量查 CheckIntimacyWeeklyLimit（intimacy/intimacy_next）。
 *
 * 真机校准（17:33 那批抓包，§⑧）：
 * - 摆放成功的判定看 `UseReply`（core/src/proto/itempb.proto:42-54）：
 *   `used_items` 有量，或 `restaurant`（= restaurantpb.RestaurantItemUseResult，
 *   itempb.proto:51）里有 `social_items` / `remaining_capacity`（proto 注释写明是「剩余摆放次数」）。
 *   注意别拿餐厅快照的 `restaurant.remaining`/`capacity` 当花位——那是
 *   `dish_slots.main_slot[]` 的菜品份量（实测 2039/2050）。
 * - `GetRestaurantVisitorView` 的 `social` 只有 `mooch_status`/`trashes`/`social_items`/
 *   `can_clean_trash`，没有 `remaining_capacity`。`social_items` 条目结构
 *   `{instance_id,item_id,placer_gid,expires_at,use_config_id,x,y,placer_avatar_url}`，
 *   同一个 placer 在同一个餐厅实测恒为 3 条（≈ 每人每餐厅 3 束的硬上限），`expires_at` ≈ 摆放时刻 +6.7 小时。
 * - 每日次数不是限制：`itempb.ItemUseDailyNotify` 按 use_config_id 分组
 *   （`{type:"602106", item_ids:["602106","602206","602306"], current:"3", limit:"1000"}`）。
 *   「送不出去」只会是背包里没有 6021/6022/6023，或亲密度/花位满了，与每日次数无关。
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
 * 本周还能不能给这个好友送：余量 > 0 才能送。
 * 查不到（没有查询函数 / RPC 抛错）一律返回 null，调用方按「未知 → 跳过」处理，
 * 因为我们没法证明还有余量，送出去就是白扔花。
 */
async function weeklyRemaining(
    fetchWeekly: ((gid: string, itemId: number) => Promise<any>) | null,
    hostGid: string,
    itemId: number,
): Promise<number | null> {
    if (typeof fetchWeekly !== 'function') return null;
    try {
        const weekly: any = await fetchWeekly(hostGid, itemId);
        const remaining = Number(weekly?.remaining);
        return Number.isFinite(remaining) ? remaining : null;
    } catch (error: any) {
        logWarn(LOG_TAG, `查周亲密度余量失败（gid=${hostGid}）：${error?.message || error}`);
        return null;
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
        const remaining = await weeklyRemaining(fetchWeekly, hostGid, stack.itemId);
        if (remaining === null) {
            // CheckIntimacyWeeklyLimit 属于密友服务，普通好友可能查不到额度。
            // 查不到不等于不能送：照常进好友餐厅发 Use，由服务端回包裁决（满额会回 1005030，走 SKIP_USE_CODES）。
            writeLog(LOG_TAG, `查不到好友 ${hostGid} 的${itemName}周亲密度余量，仍尝试送花，由服务端判定`);
        } else if (remaining <= 0) {
            writeLog(LOG_TAG, `好友 ${hostGid} 本周${itemName}亲密度已满，跳过`);
            reason = '部分好友本周亲密度已满';
            continue;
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

module.exports = {
    runGiftDecor,
    // 供用例单测的纯函数
    giftTargets,
    giftStacks,
};
