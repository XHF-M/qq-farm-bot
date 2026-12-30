export {};

const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { getServerTimeSec, toNum, log } = require('../utils/utils');
const { getBag } = require('./warehouse');
const { getMallGoodsList, purchaseMallGoods } = require('./mall');
const { getItemById, getItemImageById } = require('../config/gameConfig');

// 雪乡围炉（2026-12-24 10:00 ~ 2027-01-10 23:59:59 UTC+8），活动组 2026122200
// 子活动：2026122201 祈愿(type 36)、2026122202 兑换商店(type 3)、2026122204 有福同享(type 24)、2026122205 随机掉落(type 6)
// 有福同享（2026122204）是独立活动卡片，走 share-reward-activity.ts，本文件只管祈愿与每日免费券。
const SNOW_GROUP_ID = 2026122200;
const WISH_ACTIVITY_ID = 2026122201;
const TICKET_ITEM_ID = 1056; // 祈愿券：单抽 10 张，十连 100 张
const SINGLE_TICKET_COST = 10;
const TEN_TICKET_COST = 100;
const DAILY_WISH_LIMIT = 300;
// 商城 slot 1（农场）里的每日免费祈愿券：goods_id 1065，share_only，需先上报一次分享
const TICKET_MALL_GOODS_ID = 1065;
const MALL_SHARE_SCENE = 2002;

// Module state is scoped to one account worker; writes are serialized.
let mutationTail: Promise<any> = Promise.resolve();

function fail(code: string, message: string): never {
    throw Object.assign(new Error(message), { code });
}

function findEntry(entry: any, id: number): any {
    if (!entry) return null;
    if (toNum(entry?.activity?.activity_id) === id) return entry;
    for (const child of entry.children || []) {
        const found = findEntry(child, id);
        if (found) return found;
    }
    return null;
}

async function fetchSnowGroup(): Promise<any> {
    const body = types.GetGroupRequest.encode({ group_id: SNOW_GROUP_ID }).finish();
    const response = await sendMsgAsync('gamepb.activitypb.ActivityService', 'GetGroup', body);
    return types.GetGroupReply.decode(response.body).group;
}

function bagItems(bagReply: any): any[] {
    if (bagReply?.item_bag?.items?.length) return bagReply.item_bag.items;
    return bagReply?.items || [];
}

function countTicket(bagReply: any): number {
    let total = 0;
    for (const item of bagItems(bagReply)) {
        if (toNum(item?.id) === TICKET_ITEM_ID) total += toNum(item?.count);
    }
    return total;
}

function rewardView(item: any): any {
    const id = toNum(item?.id ?? item?.item_id);
    const info = getItemById(id);
    return {
        id,
        count: toNum(item?.count),
        name: info?.name || `物品 #${id}`,
        image: getItemImageById(id),
    };
}

function wishResultView(result: any): any {
    return {
        goodsId: toNum(result?.goods_id),
        isNew: !!result?.is_new,
        source: toNum(result?.source),
        items: (result?.items || []).map(rewardView),
    };
}

function isTicketGoods(goods: any): boolean {
    return toNum(goods?.goods_id) === TICKET_MALL_GOODS_ID;
}

function ticketGoodsView(goods: any) {
    if (!goods) return null;
    const limit = goods.purchase_limit || {};
    const limitCount = toNum(limit.limit_count);
    const boughtCount = toNum(limit.bought_count);
    const exhausted = limitCount > 0 && boughtCount >= limitCount;
    return {
        goodsId: toNum(goods.goods_id),
        name: String(goods.name || '雪乡分享有礼'),
        available: goods.is_available !== false && !exhausted,
        exhausted,
        boughtCount,
        limitCount,
        shareOnly: goods.share?.share_only === true || goods.share?.share_only === 1,
        shareId: toNum(goods.share?.share_id),
    };
}

async function findTicketGoods(): Promise<any> {
    try {
        const list = await getMallGoodsList(1);
        return (Array.isArray(list) ? list : []).find(isTicketGoods) || null;
    } catch {
        return null;
    }
}

async function getSnowWishState(): Promise<any> {
    const group = await fetchSnowGroup();
    const entry = findEntry(group, WISH_ACTIVITY_ID);
    if (!entry?.activity) fail('SNOW_WISH_UNAVAILABLE', '雪乡围炉活动未返回，请稍后刷新');
    const head = entry.activity;
    const now = getServerTimeSec();
    const startTime = toNum(head.begin_time);
    const endTime = toNum(head.end_time);
    const active = startTime <= now && endTime > now;
    const wish = entry.wish || {};
    const tickets = countTicket(await getBag({ fresh: true }));
    return {
        id: String(WISH_ACTIVITY_ID),
        title: head.name || '雪乡围炉',
        serverTime: now * 1000,
        startTime: startTime * 1000,
        endTime: endTime * 1000,
        active,
        totalWishCount: toNum(wish.total_wish_count),
        dailyWishCount: toNum(wish.daily_wish_count),
        specialProgress: toNum(wish.special_progress),
        ownedGoods: (wish.owned_goods || []).map(toNum),
        skipAnim: !!wish.skip_anim,
        settleShown: !!wish.settle_shown,
        tickets,
        singleCost: SINGLE_TICKET_COST,
        tenCost: TEN_TICKET_COST,
        dailyWishLimit: DAILY_WISH_LIMIT,
        canSingleWish: active && tickets >= SINGLE_TICKET_COST,
        canTenWish: active && tickets >= TEN_TICKET_COST,
        ticketMall: ticketGoodsView(await findTicketGoods()),
    };
}

function ensureActive(state: any): void {
    if (!state.active) fail('SNOW_WISH_ENDED', '活动尚未开放或已经结束');
}

// 祈愿 Operate（cmd 106~109）用 WishOperateRequest 的 231~234 字段
async function sendWishOperate(operateType: number, paramsField: string, params: any): Promise<any> {
    return sendOperate('WishOperateRequest', WISH_ACTIVITY_ID, operateType, paramsField, params);
}

async function sendOperate(requestType: string, activityId: number, operateType: number, paramsField: string, params: any): Promise<any> {
    const MessageType = types[requestType];
    if (!MessageType) fail('SNOW_WISH_PROTO_MISSING', `缺少协议 ${requestType}`);
    const body = MessageType.encode({
        activity_id: activityId,
        operate_type: operateType,
        [paramsField]: params,
    }).finish();
    const response = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', body);
    const reply = types.ActivityOperateReply.decode(response.body);
    if (toNum(reply.activity_id) !== activityId || toNum(reply.operate_type) !== operateType || !reply[paramsField]) {
        fail('SNOW_WISH_RESPONSE_INVALID', '操作回包不完整，请刷新确认结果，勿重复提交');
    }
    return reply;
}

/**
 * 上报一次分享并等回包（不能用 sendMsgNoReply：商城 1065 是 share_only，
 * 必须确保服务端已记账再下单，否则会以「未分享」被拒）。
 */
async function reportShareOnce(shareId: number, scene: number): Promise<void> {
    // F-30 后 sharepb 的字段名是 share_id/doc_id；旧 field_1/field_4 会 encode 成 0 字节，
    // 商城 1065 的 share_only 校验就永远不通过。
    const body = types.ReportShareRequest.encode(types.ReportShareRequest.create({
        share_id: shareId,
        doc_id: scene,
    })).finish();
    await sendMsgAsync('gamepb.sharepb.ShareService', 'ReportShare', body);
}

function isPurchaseLimitError(error: any): boolean {
    const text = `${error?.message || ''} ${error?.errorMessage || ''}`;
    return /限购|上限|已购买|已领取|超过.*数量|limit|sold\s*out/i.test(text);
}

/** 领每日祈愿券：商城 1065（share_only）。已领过直接返回 claimed=false，不抛错以便自动化幂等。 */
async function claimDailyTicket(): Promise<any> {
    const state = await getSnowWishState();
    ensureActive(state);
    // getSnowWishState 已顺带读了商城目录，直接复用，避免一次多余请求。
    const view = state.ticketMall || ticketGoodsView(await findTicketGoods());
    if (view?.exhausted) return { claimed: false, reason: '今日祈愿券已领取', ticketMall: view };
    if (view && !view.available) fail('SNOW_WISH_TICKET_UNAVAILABLE', '每日祈愿券当前不可领取');

    // 抓包顺序：CheckCanShare → ReportShare{share_id, 2002} → Purchase 1065。
    // 前置两步失败不阻断购买（部分账号 share_status 已是已分享），由购买结果判定。
    // view 为空说明目录里已没有 1065（今日领过被服务端下架 / 活动未投放），
    // 仍按 0 元商品尝试一次，限购类错误按「已领取」幂等返回。
    if (view?.shareOnly && view.shareId > 0) {
        try {
            const checkBody = types.CheckCanShareRequest.encode(types.CheckCanShareRequest.create({})).finish();
            await sendMsgAsync('gamepb.sharepb.ShareService', 'CheckCanShare', checkBody);
        } catch { /* ignore */ }
        try { await reportShareOnce(view.shareId, MALL_SHARE_SCENE); } catch { /* ignore */ }
    }
    let reply: any = null;
    try {
        reply = await purchaseMallGoods(TICKET_MALL_GOODS_ID, 1);
    } catch (error: any) {
        if (!view && isPurchaseLimitError(error)) {
            return { claimed: false, reason: '今日祈愿券已领取', ticketMall: null };
        }
        throw error;
    }
    const rewards = (reply.reward_items || []).map(rewardView);
    let refreshed: any = null;
    try { refreshed = await getSnowWishState(); } catch { /* ignore */ }
    const gained = refreshed ? Math.max(0, toNum(refreshed.tickets) - toNum(state.tickets)) : 0;
    if (!rewards.length && gained === 0) {
        return { claimed: false, reason: '今日祈愿券已领取', ticketMall: refreshed?.ticketMall || view };
    }
    return { claimed: true, rewards, ticketMall: refreshed?.ticketMall || view, state: refreshed };
}

/** 祈愿：count=1 单抽（10 券），count=10 十连（100 券）。真实消耗祈愿券。 */
async function doWish(count: unknown): Promise<any> {
    const n = toNum(count) === 10 ? 10 : toNum(count) === 1 ? 1 : 0;
    if (!n) fail('INVALID_SNOW_WISH_COUNT', '祈愿次数只能是 1 或 10');
    const cost = n * SINGLE_TICKET_COST;
    const state = await getSnowWishState();
    ensureActive(state);
    if (state.dailyWishCount >= DAILY_WISH_LIMIT) {
        fail('SNOW_WISH_DAILY_LIMIT', `今日祈愿次数已达上限（${DAILY_WISH_LIMIT}），请明天再来`);
    }
    if (state.tickets < cost) {
        fail('SNOW_WISH_TICKET_NOT_ENOUGH', `祈愿券不足：需要 ${cost} 张，当前 ${state.tickets} 张`);
    }
    const reply = await sendWishOperate(106, 'wish_do', { count: n });
    const rsp = reply.wish_do || {};
    const normalRewards = (rsp.normal_rewards || []).map(wishResultView);
    const specialRewards = (rsp.special_rewards || []).map(wishResultView);
    const dropRewards = (rsp.drop_rewards || []).map(rewardView);
    const costs = (rsp.costs || []).map(rewardView);
    let refreshed: any = null;
    try { refreshed = await getSnowWishState(); } catch { /* ignore */ }
    return {
        count: n,
        normalRewards,
        specialRewards,
        dropRewards,
        costs,
        newGoods: (rsp.newly_owned_goods || []).map(toNum),
        totalWishCount: toNum(rsp.total_wish_count) || refreshed?.totalWishCount || 0,
        specialProgress: toNum(rsp.special_progress) || refreshed?.specialProgress || 0,
        state: refreshed,
    };
}

const ACTIONS: Record<string, (input: any) => Promise<any>> = {
    'claim-ticket': () => claimDailyTicket(),
    wish: (input: any) => doWish(input?.count),
};

function operateSnowWishActivity(action: string, input: any = {}): Promise<any> {
    const handler = ACTIONS[String(action || '')];
    if (!handler) return Promise.reject(Object.assign(new Error('未知的雪乡围炉操作'), { code: 'INVALID_SNOW_WISH_ACTION' }));
    const run = mutationTail.then(() => handler(input));
    mutationTail = run.catch(() => {});
    return run;
}

// 零成本探测：只在确认祈愿券不足单抽时才发 Operate cmd 106(count=1)，
// 目的只是拿服务端的错误码/报文验证 231 字段与 cmd 106 对应关系，绝不真实消耗券。
async function probeSnowWishDo(): Promise<any> {
    if (process.env.SNOW_WISH_PROBE !== '1') fail('SNOW_WISH_PROBE_DISABLED', '未开启探测开关');
    const state = await getSnowWishState();
    if (state.tickets >= SINGLE_TICKET_COST) {
        fail('SNOW_WISH_PROBE_REFUSED', `当前有 ${state.tickets} 张祈愿券，探测会真实消耗，已中止`);
    }
    const payload = Buffer.from(types.WishOperateRequest.encode({
        activity_id: WISH_ACTIVITY_ID,
        operate_type: 106,
        wish_do: { count: 1 },
    }).finish());
    const requestHex = payload.toString('hex');
    try {
        const response = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', payload);
        const reply = types.ActivityOperateReply.decode(response.body);
        return { requestHex, ok: true, replyHex: Buffer.from(response.body).toString('hex'), reply: types.ActivityOperateReply.toObject(reply, { longs: String, bytes: String }) };
    } catch (error: any) {
        return {
            requestHex,
            ok: false,
            errorCode: toNum(error?.code),
            errorMessage: String(error?.errorMessage || ''),
            message: String(error?.message || error),
        };
    }
}

module.exports = {
    getSnowWishState,
    operateSnowWishActivity,
    claimDailyTicket,
    doWish,
    probeSnowWishDo,
    SNOW_WISH_CONST: { SNOW_GROUP_ID, WISH_ACTIVITY_ID, TICKET_ITEM_ID, SINGLE_TICKET_COST, DAILY_WISH_LIMIT },
};
