export {};

const { rpc, inScene } = require('./transport');
const { quantity, itemDto, signature, error } = require('./model');
const reservations = require('./operation-state');
const { log } = require('../../utils/utils');
const LEGACY_GOODS_ID = '2001';
const CAN_ITEM_ID = '80021'; // 普通罐头(1小时)，每日福利固定奖励
let cached: any = null;
const dateKey = () => require('./daily-share').getState().dateKey;

/**
 * 每日福利商品按特征识别，不硬编码 goods_id：
 * 游戏改版会换商品 ID（12/5 起罐头 ×1 → ×5），旧 ID 2001 不再下发给本账号，
 * 只认旧 ID 会导致 read() 找不到商品、claim() 静默 skipped。
 * 匹配条件保持严格：免费、价格 0、每日限购 1、可购买、奖励含普通罐头。
 */
function pickGift(goodsList: any[]): { good: any, reason: string } {
    const legacy = goodsList.find((entry: any) => quantity(entry.goods_id) === LEGACY_GOODS_ID);
    if (legacy) return { good: legacy, reason: 'legacy_id' };
    const match = goodsList.find((entry: any) => {
        if (!entry || !entry.is_free || !entry.price || BigInt(quantity(entry.price.count)) !== 0n) return false;
        if (!entry.is_available || entry.is_owned || entry.ad_only || entry.share?.share_only) return false;
        const limit = entry.purchase_limit;
        if (!limit || limit.limit_type !== 1 || quantity(limit.limit_count) !== '1') return false;
        return (entry.reward_items || []).some((item: any) => quantity(item.id) === CAN_ITEM_ID);
    });
    return { good: match || null, reason: match ? 'reward_match' : 'none' };
}

async function read(): Promise<any> {
    const reply = await rpc('canShop', { slot_type: 6, is_manual_open: true, global_scene_id: 2 });
    const goodsList: any[] = Array.isArray(reply.goods_list) ? reply.goods_list : [];
    const { good, reason } = pickGift(goodsList);
    const goodsId = good ? quantity(good.goods_id) : '';
    const limit = good?.purchase_limit;
    const claimed = !!limit && limit.limit_type === 1 && quantity(limit.limit_count) === '1' && BigInt(quantity(limit.bought_count)) >= 1n;
    const available = !!good && good.is_free && !!good.price && BigInt(quantity(good.price.count)) === 0n
        && limit?.limit_type === 1 && quantity(limit.limit_count) === '1'
        && good.is_available && !good.is_owned && !good.ad_only && !good.share?.share_only && good.reward_items.length > 0;
    cached = {
        dateKey: dateKey(), claimed, available: available && !claimed, hasGift: !!good,
        goodsId, matchReason: reason, rewards: (good?.reward_items || []).map(itemDto),
    };
    // 诊断：记录礼包商城里免费商品的识别结果，便于核对改版后的商品字段。
    if (!good || reason !== 'legacy_id') {
        const freeGoods = goodsList.filter((entry: any) => entry?.is_free).map((entry: any) => ({
            id: quantity(entry.goods_id), available: !!entry.is_available, owned: !!entry.is_owned,
            limit: entry.purchase_limit ? `${entry.purchase_limit.limit_type}/${quantity(entry.purchase_limit.limit_count)}/${quantity(entry.purchase_limit.bought_count)}` : '',
            rewards: (entry.reward_items || []).map((item: any) => `${quantity(item.id)}×${quantity(item.count)}`).join(','),
        }));
        log('牧场', `每日福利商品识别：${reason}·${goodsId || '未找到'}·免费商品 ${JSON.stringify(freeGoods)}`,
            { module: 'ranch', event: 'ranch_benefit_goods', result: good ? 'ok' : 'none', goodsId });
    }
    return cached;
}

async function claim(): Promise<any> {
    return inScene(() => reservations.forCurrentAccount().withLock(async () => {
        const state = await read();
        if (state.claimed || !state.available) return { skipped: true, claimed: state.claimed, rewards: [] };
        const goodsId = state.goodsId;
        if (!goodsId) return { skipped: true, claimed: false, rewards: [] };
        return reservations.forCurrentAccount().spend({ target: `ranch:dailyBenefit:${state.dateKey}`, label: '领取牧场每日福利', costs: [], balances: [] }, async () => {
            const reply = await rpc('buyCan', { goods_id: goodsId, count: 1 }, true);
            if (!reply.success || quantity(reply.goods_id) !== goodsId || signature(reply.reward_items) !== signature(state.rewards)
                || reply.purchase_limit?.limit_type !== 1 || quantity(reply.purchase_limit.bought_count) !== '1') {
                throw error('RANCH_RESULT_UNKNOWN', '每日福利领取回包未能确认，请刷新核对，勿重复提交');
            }
            cached = { ...state, claimed: true, available: false };
            return { skipped: false, claimed: true, rewards: reply.reward_items.map(itemDto) };
        });
    }));
}

function getCachedState(): any {
    return cached?.dateKey === dateKey() ? cached : null;
}

module.exports = { read, claim, getCachedState };
