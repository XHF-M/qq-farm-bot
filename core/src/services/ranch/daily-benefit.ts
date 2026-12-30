export {};

const { rpc, inScene } = require('./transport');
const { quantity, itemDto, signature, error } = require('./model');
const reservations = require('./operation-state');
const { log } = require('../../utils/utils');
const LEGACY_GOODS_ID = '2001';
const CAN_ITEM_ID = '80021'; // 普通罐头(1小时)，每日福利固定奖励
let cached: any = null;
const dateKey = () => require('./daily-share').getState().dateKey;

/** 每日限购 1 且已买过 1 次 = 今日已领；是否已领只看 bought_count，不看 is_available。 */
function isClaimedToday(entry: any): boolean {
    const limit = entry?.purchase_limit;
    return !!limit && limit.limit_type === 1 && quantity(limit.limit_count) === '1' && BigInt(quantity(limit.bought_count)) >= 1n;
}

/**
 * 每日福利商品按特征识别，不硬编码 goods_id：
 * 游戏改版会换商品 ID（12/5 起罐头 ×1 → ×5），旧 ID 2001 不再下发给本账号，
 * 只认旧 ID 会导致 read() 找不到商品、claim() 静默 skipped。
 *
 * 关键：不能用 is_available 做硬过滤。服务端在商品领过后会把 is_available 置 false，
 * 若按"不可购买"排除，会把"今天已领"误判成"商品不存在"（reason=none），
 * 导致面板一直显示未领、例程反复重试、日志误导。是否为福利商品只看稳定特征
 * （免费、价格 0、每日限购 1、奖励含普通罐头），是否已领交给 bought_count 判断。
 */
function pickGift(goodsList: any[]): { good: any, reason: string } {
    // 旧 ID 优先，但仅在它今日尚未领取时；已领则继续按特征找当前在售的福利商品。
    const legacy = goodsList.find((entry: any) => quantity(entry.goods_id) === LEGACY_GOODS_ID && !isClaimedToday(entry));
    if (legacy) return { good: legacy, reason: 'legacy_id' };
    const match = goodsList.find((entry: any) => {
        if (!entry || !entry.is_free || !entry.price || BigInt(quantity(entry.price.count)) !== 0n) return false;
        if (entry.is_owned || entry.ad_only || entry.share?.share_only) return false;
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
    const claimed = isClaimedToday(good);
    // 可领只看稳定特征 + 未领；is_available 在领过后会变 false，不参与"能否领"判断。
    const available = !!good && good.is_free && !!good.price && BigInt(quantity(good.price.count)) === 0n
        && good.purchase_limit?.limit_type === 1 && quantity(good.purchase_limit.limit_count) === '1'
        && !good.is_owned && !good.ad_only && !good.share?.share_only && good.reward_items.length > 0;
    cached = {
        dateKey: dateKey(), claimed, available: available && !claimed, hasGift: !!good,
        goodsId, matchReason: reason, rewards: (good?.reward_items || []).map(itemDto),
    };
    // 诊断：记录礼包商城里免费商品的识别结果，便于核对改版后的商品字段。
    if (!good || reason !== 'legacy_id') {
        const freeGoods = goodsList.filter((entry: any) => entry?.is_free).map((entry: any) => ({
            id: quantity(entry.goods_id), available: !!entry.is_available, owned: !!entry.is_owned,
            claimed: isClaimedToday(entry),
            limit: entry.purchase_limit ? `${entry.purchase_limit.limit_type}/${quantity(entry.purchase_limit.limit_count)}/${quantity(entry.purchase_limit.bought_count)}` : '',
            rewards: (entry.reward_items || []).map((item: any) => `${quantity(item.id)}×${quantity(item.count)}`).join(','),
        }));
        log('牧场', `每日福利商品识别：${reason}·${goodsId || '未找到'}·${claimed ? '今日已领' : '待领'}·免费商品 ${JSON.stringify(freeGoods)}`,
            { module: 'ranch', event: 'ranch_benefit_goods', result: good ? 'ok' : 'none', goodsId, claimed });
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
            // 免费罐头不经过 operate()，在这里单独记入牧场流水；旁路记录出错不影响领取结果
            try {
                require('../operation-ledger').recordRanchOperation({
                    action: 'claimDailyBenefit',
                    label: '领取每日福利',
                    completed: 1,
                    costs: [],
                    rewards: reply.reward_items.map((item: any) => ({
                        id: Number(item.id),
                        name: String(item.name || `物品${item.id}`),
                        count: Number(item.count) || 0,
                    })),
                });
            } catch {
                // ignore
            }
            return { skipped: false, claimed: true, rewards: reply.reward_items.map(itemDto) };
        });
    }));
}

function getCachedState(): any {
    return cached?.dateKey === dateKey() ? cached : null;
}

module.exports = { read, claim, getCachedState };
