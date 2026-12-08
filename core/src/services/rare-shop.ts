export {};
/**
 * 稀有商店（游戏内「商店 → 稀有」，shop_id=8）。
 *
 * 协议来自上游 2026-12-04 抓包：
 * - ShopService.RefreshShopInfo({ shop_id: 8 }) 读取当前 4 格轮换货架；
 * - ShopService.RefreshShopBuy({ shop_id: 8, source: 1, index, count }) 按位购买。
 *
 * 本项目**不实现「看广告刷新换架」**：服务端只认手机端真实播放激励视频后的
 * 广告平台 S2S 回执，纯协议客户端无法代看（上游 3560e669 已判定为确定性失败）。
 * 需要换架时请在游戏内看完广告，回来调用 getShopInfo 重新读取即可。
 *
 * 所有写操作串行，避免并发请求撞上同一份货架状态。
 */

const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, toNum } = require('../utils/utils');

const SHOP_SERVICE = 'gamepb.shoppb.ShopService';
const RARE_SHOP_ID = 8;
const BUY_SOURCE = 1;

let operationTail: Promise<void> = Promise.resolve();

function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = operationTail.then(operation, operation);
    operationTail = result.then(() => undefined, () => undefined);
    return result;
}

function businessError(code: string, message: string): Error {
    return Object.assign(new Error(message), { code });
}

function decodeShop(reply: any): any {
    const goods = Array.isArray(reply?.goods_list) ? reply.goods_list : [];
    return {
        status: toNum(reply?.status),
        goods: goods.map((item: any) => ({
            index: toNum(item?.index),
            itemId: toNum(item?.item_id),
            // 抓包：item_count 是该格**剩余可买份数**（买完变 0）；
            // bought_count 是该格**限购总份数**（买前买后不变）；price 是**单份单价**。
            remaining: toNum(item?.item_count),
            totalLimit: toNum(item?.bought_count),
            priceId: toNum(item?.price_id),
            price: toNum(item?.price),
            discount: String(item?.discount || ''),
        })),
        nextRefreshTime: toNum(reply?.rotation?.next_refresh_time),
        adRemaining: toNum(reply?.ad_remaining),
        adUnitId: toNum(reply?.ad_unit_id) || 0,
    };
}

async function getShopInfo(): Promise<any> {
    const body = types.RefreshShopInfoRequest.encode(types.RefreshShopInfoRequest.create({
        shop_id: toLong(RARE_SHOP_ID),
    })).finish();
    const { body: replyBody } = await sendMsgAsync(SHOP_SERVICE, 'RefreshShopInfo', body);
    return decodeShop(types.RefreshShopInfoReply.decode(replyBody));
}

/**
 * 购买指定货架位。expected 用于购买前复核，一旦价格/物品/币种与页面展示不一致就拒绝下单。
 */
async function buySlot(indexInput: unknown, countInput: unknown, expected?: any): Promise<any> {
    const index = Number(indexInput);
    const count = Number(countInput);
    if (!Number.isSafeInteger(index) || index <= 0) throw businessError('INVALID_RARE_SHOP_SLOT', '货架位无效');
    if (!Number.isSafeInteger(count) || count <= 0 || count > 999) throw businessError('INVALID_RARE_SHOP_COUNT', '购买数量无效');

    return serialize(async () => {
        const before = await getShopInfo();
        const slot = before.goods.find((item: any) => item.index === index);
        if (!slot) throw businessError('RARE_SHOP_SLOT_STALE', '稀有种子已下架，请重新读取后重试');
        if (expected) {
            const wantedItemId = Number(expected.itemId ?? expected.item_id);
            const wantedPriceId = Number(expected.priceId ?? expected.price_id);
            const wantedPrice = Number(expected.price);
            if (wantedItemId > 0 && wantedItemId !== slot.itemId) throw businessError('RARE_SHOP_SLOT_STALE', '稀有种子已变化，请重新读取后重试');
            if (wantedPriceId > 0 && wantedPriceId !== slot.priceId) throw businessError('RARE_SHOP_PRICE_CHANGED', '币种已变化，请重新读取后重试');
            if (Number.isFinite(wantedPrice) && wantedPrice >= 0 && wantedPrice !== slot.price) throw businessError('RARE_SHOP_PRICE_CHANGED', '价格已变化，请重新读取后重试');
        }
        if (slot.remaining <= 0 || slot.priceId <= 0 || slot.price < 0 || slot.itemId <= 0) {
            throw businessError(slot.remaining <= 0 && slot.itemId > 0 ? 'RARE_SHOP_SOLD_OUT' : 'RARE_SHOP_SLOT_INVALID',
                slot.remaining <= 0 && slot.itemId > 0 ? '该稀有种子已售罄' : '货架数据不完整，请重新读取后重试');
        }
        if (count > slot.remaining) {
            throw businessError('RARE_SHOP_LIMIT_EXCEEDED', `该稀有种子仅剩 ${slot.remaining} 颗`);
        }
        if (slot.totalLimit > 0 && count > slot.totalLimit) {
            throw businessError('RARE_SHOP_LIMIT_EXCEEDED', `该稀有种子限购 ${slot.totalLimit} 颗`);
        }

        const body = types.RefreshShopBuyRequest.encode(types.RefreshShopBuyRequest.create({
            shop_id: toLong(RARE_SHOP_ID),
            source: toLong(BUY_SOURCE),
            index: toLong(index),
            count: toLong(count),
        })).finish();
        const { body: replyBody } = await sendMsgAsync(SHOP_SERVICE, 'RefreshShopBuy', body);
        const reply = types.RefreshShopBuyReply.decode(replyBody);
        const got = (reply as any)?.get_item || {};
        if (toNum(got.id) !== slot.itemId) {
            throw businessError('RARE_SHOP_BUY_MISMATCH', '购买结果与货架不符，请打开背包确认');
        }
        return {
            goods: {
                index: toNum((reply as any)?.goods?.index),
                itemId: toNum((reply as any)?.goods?.item_id),
                remaining: toNum((reply as any)?.goods?.item_count),
                totalLimit: toNum((reply as any)?.goods?.bought_count),
                priceId: toNum((reply as any)?.goods?.price_id),
                price: toNum((reply as any)?.goods?.price),
            },
            itemId: toNum(got.id),
            itemCount: toNum(got.count),
            costId: toNum((reply as any)?.cost_item?.id),
            costCount: toNum((reply as any)?.cost_item?.count),
            nextRefreshTime: toNum((reply as any)?.rotation?.next_refresh_time),
        };
    });
}

module.exports = {
    RARE_SHOP_ID,
    BUY_SOURCE,
    decodeShop,
    getShopInfo,
    buySlot,
};
