const assert = require('node:assert/strict');
const test = require('node:test');

// F-54 商店线显式归因：商城自动买化肥 / 商城手工购买 / 免费礼包 / 道具商店 / 稀有商店 / 神秘商店 / 装扮商店。
// 服务模块在加载时解构 sendMsgAsync，必须先替换再 require（见 core/tests/rare-shop.test.js 的同一约定）。
const network = require('../dist/utils/network');
const sends = [];
const replies = {};
network.sendMsgAsync = async (service, method, body, timeoutOrOptions) => {
    sends.push({ service, method, body: Buffer.from(body), options: timeoutOrOptions });
    return { body: replies[method] ? Buffer.from(replies[method]) : Buffer.alloc(0) };
};

const { loadProto, types } = require('../dist/utils/proto');
const { runWithLedgerSource } = require('../dist/utils/request-context');
const { buildLedgerAttribution } = require('../dist/utils/ledger-attribution');
const mall = require('../dist/services/mall');
const skinShop = require('../dist/services/skin-shop');
const rareShop = require('../dist/services/rare-shop');
const mysteryShop = require('../dist/services/mystery-shop');
const commerce = require('../dist/services/commerce');

const PURCHASE = 'gamepb.mallpb.MallService';

function encode(typeName, payload) {
    const type = types[typeName];
    assert.ok(type, `协议类型缺失: ${typeName}`);
    return Buffer.from(type.encode(type.create(payload)).finish());
}

function reset() {
    sends.length = 0;
    for (const key of Object.keys(replies)) delete replies[key];
}

function findSend(method) {
    return sends.find(item => item.method === method);
}

test('purchaseMallGoods 把归因声明随请求下发，未传时不伪造 options', async () => {
    await loadProto();
    reset();
    replies.Purchase = encode('PurchaseResponse', { success: true });
    const hint = { key: 'mall.manual.purchase:1003', label: '商城 已购买「有机化肥」×3（金币 600）' };

    await mall.purchaseMallGoods(1003, 3, hint);
    const withHint = findSend('Purchase');
    assert.equal(withHint.service, PURCHASE);
    assert.deepEqual(withHint.options, { ledgerAttribution: hint });

    reset();
    replies.Purchase = encode('PurchaseResponse', { success: true });
    await mall.purchaseMallGoods(1003, 3);
    assert.equal(findSend('Purchase').options, undefined, '没有归因时不应假定任何来源');
});

test('mallGoodsAttribution：动作/商品键、物品名与金币金额', async () => {
    const hint = mall.mallGoodsAttribution({ reward_items: [{ id: 80011, count: 1 }] }, 1003, 5, 200);
    assert.equal(hint.key, 'mall.manual.auto_buy_fertilizer:80011');
    assert.equal(hint.method, 'MallService.Purchase');
    assert.equal(hint.direction, 'out');
    assert.equal(hint.label, '商城 已购买「有机化肥(1小时)」×5（金币 1000）');
    assert.equal(hint.summary, '商城 购买「有机化肥(1小时)」');
});

test('mallGoodsAttribution：无商品明细时按化肥品类兜底，零元不写金额', async () => {
    const inorganic = mall.mallGoodsAttribution({}, 1003, 2, 0);
    assert.equal(inorganic.key, 'mall.manual.auto_buy_fertilizer:1003');
    assert.equal(inorganic.label, '商城 已购买「无机化肥」×2');

    const organic = mall.mallGoodsAttribution({}, 1002, 1, 0);
    assert.equal(organic.label, '商城 已购买「有机化肥」×1');

    // 取不到物品名时用配置名，绝不产出「undefined」
    const unknown = mall.mallGoodsAttribution({ reward_items: [{ id: 999999 }] }, 1002, 1, 50);
    assert.ok(!unknown.label.includes('undefined'));
    assert.equal(unknown.key, 'mall.manual.auto_buy_fertilizer:999999');
});

test('自动化入口下归因来源改为后台任务名，键位切到 auto', async () => {
    const hint = runWithLedgerSource('商城自动', () => mall.mallGoodsAttribution({}, 1002, 3, 100));
    assert.equal(hint.key, 'mall.auto.auto_buy_fertilizer:1002');
    assert.equal(hint.label, '商城自动 已购买「有机化肥」×3（金币 300）');
});

test('免费礼包归因：direction 为 none，不参与币种变化', async () => {
    await loadProto();
    reset();
    replies.GetMallListBySlotType = encode('GetMallListBySlotTypeResponse', {
        goods_list: [
            { goods_id: 2001, is_free: true, is_available: true, price: { id: 1001, count: 0 } },
        ],
    });
    replies.Purchase = encode('PurchaseResponse', { success: true });

    const bought = await mall.buyFreeGifts(true);
    assert.equal(bought, 1);
    const purchase = findSend('Purchase');
    assert.equal(purchase.options.ledgerAttribution.key, 'mall.manual.free_gift:2001');
    assert.equal(purchase.options.ledgerAttribution.direction, 'none');
    assert.equal(purchase.options.ledgerAttribution.label, '商城 领取商城免费礼包');
});

test('装扮商店购买带商品名、币种与金额归因', async () => {
    await loadProto();
    reset();
    replies.ShopInfo = encode('ShopInfoReply', {
        goods_list: [{ id: 501, item_id: 80011, unlocked: true, price: 1200, limit_count: 0, bought_num: 0 }],
    });
    replies.BuyGoods = encode('BuyGoodsReply', {
        get_items: [{ id: 80011, count: 2 }],
        cost_items: [{ id: 1001, count: 2400 }],
    });

    const result = await skinShop.buyShopGoods(9, 501, 1200, 2);
    assert.equal(result.count, 2);
    const buy = findSend('BuyGoods');
    assert.equal(buy.options.ledgerAttribution.key, 'skin_shop.manual.buy:80011');
    assert.equal(buy.options.ledgerAttribution.method, 'ShopService.BuyGoods');
    assert.equal(buy.options.ledgerAttribution.direction, 'out');
    assert.match(buy.options.ledgerAttribution.label, /^装扮商店 已购买「有机化肥\(1小时\)」×2（.+ 2400）$/);
});

test('神秘商店购买：既不等回包也带归因', async () => {
    await loadProto();
    reset();
    const hint = buildLedgerAttribution({
        domain: 'mystery_shop',
        defaultSource: '神秘商店',
        action: 'buy',
        goodsId: 1001,
        detail: '已购买「某物」×1（金币 100）',
        summaryAction: '购买「某物」',
        method: 'MysteryShopService.Buy',
        direction: 'out',
    });

    await mysteryShop.buy(9, hint).catch(() => {});
    const buy = findSend('Buy');
    assert.equal(buy.service, 'gamepb.mysteryshoppb.MysteryShopService');
    assert.equal(buy.options.expectReply, false);
    assert.deepEqual(buy.options.ledgerAttribution, hint);
});

test('稀有商店购买把归因透传到 RefreshShopBuy', async () => {
    await loadProto();
    reset();
    // 12/04 22:34 抓包：slot1 itemId=21353 priceId=1001 price=40000（见 core/tests/rare-shop.test.js）
    replies.RefreshShopInfo = Buffer.from('08021211080110e9a601180320e90728c0b8023803'
        + '1211080210a19d01180720e90728a09c013807'
        + '1211080310a89e01180720e90728a09c013807'
        + '1210080410999d01180720e90728d4613807'
        + '1a060801100118011a0b08021801220508ec07101e'
        + '220620808dd6d80630924e', 'hex');
    replies.RefreshShopBuy = encode('RefreshShopBuyReply', {
        goods: { index: 1, item_id: 21353, item_count: 2, bought_count: 3, price_id: 1001, price: 40000 },
        get_item: { id: 21353, count: 1 },
        cost_item: { id: 1001, count: 40000 },
        rotation: { next_refresh_time: 1796572800 },
    });
    const hint = buildLedgerAttribution({
        domain: 'rare_shop',
        defaultSource: '稀有商店',
        action: 'buy',
        goodsId: 21353,
        detail: '已购买「紫薇」×1（金币 40000）',
        summaryAction: '购买「紫薇」',
        method: 'ShopService.RefreshShopBuy',
        direction: 'out',
    });

    await rareShop.buySlot(1, 1, undefined, hint);
    const buy = findSend('RefreshShopBuy');
    assert.equal(buy.options.ledgerAttribution.key, 'rare_shop.manual.buy:21353');
    assert.deepEqual(buy.options.ledgerAttribution, hint);
});

test('商城 RPC 手工购买把商品名与金额写进归因（commerce 入口）', async () => {
    await loadProto();
    reset();
    replies.GetMallListBySlotType = encode('GetMallListBySlotTypeResponse', {
        goods_list: [
            {
                goods_id: 1002,
                is_available: true,
                reward_items: [{ id: 80011, count: 10 }],
                price: { id: 1001, count: 0 },
                is_free: true,
            },
        ],
    });
    replies.Purchase = encode('PurchaseResponse', {
        success: true,
                get_items: [{ id: 80011, count: 10 }],
        goods_id: 1002,
        reward_items: [{ id: 80011, count: 10 }],
    });

    const result = await commerce.purchaseMallProduct(1002, 1);
    assert.equal(result.purchase.goodsId, 1002);
    const purchase = findSend('Purchase');
    assert.equal(purchase.options.ledgerAttribution.key, 'mall.manual.purchase:1002');
    assert.equal(purchase.options.ledgerAttribution.direction, 'out');
    assert.match(purchase.options.ledgerAttribution.label, /^商城 已购买「有机化肥\(1小时\)」×1/);
});

test('道具商店购买按报价金额归因（commerce -> farm/api.buyGoods）', async () => {
    await loadProto();
    reset();
    // Goods.json 里 shop_id=4 的 2129：item_id=20040、price_id=1001、price_count=20、不限购。
    const api = require('../dist/services/farm/api');
    const originalGetShopInfo = api.getShopInfo;
    api.getShopInfo = async () => ({
        goods_list: [{ id: 2129, item_id: 20040, item_count: 1, price: 20, unlocked: true, limit_count: 0, bought_num: 0 }],
    });
    replies.Bag = encode('BagReply', { item_bag: { items: [{ id: 1001, count: 100000 }] } });
    replies.BuyGoods = encode('BuyGoodsReply', {
        get_items: [{ id: 20040, count: 1 }],
        cost_items: [{ id: 1001, count: 20 }],
    });
    try {
        const result = await commerce.purchaseProps(2129, 1, {
            price: { id: 1001, count: 20 },
            rewards: [{ id: 20040, count: 1 }],
        });
        assert.equal(result.purchase.goodsId, 2129);
        const buy = findSend('BuyGoods');
        // F-63 收口：道具商店也走 buildLedgerAttribution，键统一为 `域.来源模式.动作:商品`；
        // 老键 `farm.props.buy:2129` 在 currency-ledger 读取时折到 `farm.buy_props:2129`，历史流水不分裂。
        assert.equal(buy.options.ledgerAttribution.key, 'farm.manual.buy_props:2129');
        assert.equal(buy.options.ledgerAttribution.method, 'ShopService.BuyGoods');
        assert.equal(buy.options.ledgerAttribution.direction, 'out');
        assert.match(buy.options.ledgerAttribution.label, /^道具商店 已购买「.+」×1（.+ 20）$/);
        assert.match(buy.options.ledgerAttribution.summary, /^道具商店 购买「.+」$/);
    } finally {
        api.getShopInfo = originalGetShopInfo;
    }
});
