const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..', '..');
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const exists = relative => fs.existsSync(path.join(ROOT, relative));

// rare-shop.ts 用解构 `const { sendMsgAsync } = require('../utils/network')`，
// 引用在模块加载时固定。所以必须在 require rare-shop **之前**替换，mock 才生效。
const network = require('../dist/utils/network');
const captured = [];
let forcedInfoReplyHex = null;
let forcedBuyReply = null;
network.sendMsgAsync = async (service, method, body) => {
    captured.push({ service, method, body: Buffer.from(body) });
    const { types } = require('../dist/utils/proto');
    if (method === 'RefreshShopInfo') {
        return { body: forcedInfoReplyHex ? Buffer.from(forcedInfoReplyHex, 'hex') : Buffer.alloc(0) };
    }
    if (method === 'RefreshShopBuy' && forcedBuyReply) {
        return { body: Buffer.from(types.RefreshShopBuyReply.encode(
            types.RefreshShopBuyReply.create(forcedBuyReply),
        ).finish()) };
    }
    return { body: Buffer.alloc(0) };
};

const { loadProto, types } = require('../dist/utils/proto');
const rareShop = require('../dist/services/rare-shop');

// 2026-12-04 抓包的 RefreshShopInfoReply 请求体（解密后），验证协议字段编号。
const REFRESH_INFO_REPLY_HEX = '08011211080110d09e01180420e90728c0b8023804'
    + '1210080210909d01180a20e90728d461380a'
    + '1213080310b0a001180920e90728904e3809420135'
    + '1214080410cbe201180120ec07280c38014203372e35'
    + '1a04080118011a0b08021801220508ec07101e'
    + '220620808dd6d806280130924e';

// 2026-12-04 22:34 抓包：紫薇 3 颗 40000/颗、勿忘我 7 颗 20000/颗、帝王血 7 颗 20000/颗、蔷薇 7 颗 12500/颗。
const REFRESH_INFO_REPLY_HEX_2234 = '08021211080110e9a601180320e90728c0b8023803'
    + '1211080210a19d01180720e90728a09c013807'
    + '1211080310a89e01180720e90728a09c013807'
    + '1210080410999d01180720e90728d4613807'
    + '1a060801100118011a0b08021801220508ec07101e'
    + '220620808dd6d80630924e';

function resetMocks() {
    captured.length = 0;
    forcedInfoReplyHex = null;
    forcedBuyReply = null;
}

test('稀有商店协议字段编号与 12/04 抓包一致', async () => {
    await loadProto();
    const infoReq = Buffer.from(types.RefreshShopInfoRequest.encode(
        types.RefreshShopInfoRequest.create({ shop_id: 8 }),
    ).finish()).toString('hex');
    assert.equal(infoReq, '0808');
    const buyReq = Buffer.from(types.RefreshShopBuyRequest.encode(
        types.RefreshShopBuyRequest.create({ shop_id: 8, source: 1, index: 1, count: 4 }),
    ).finish()).toString('hex');
    assert.equal(buyReq, '0808100118012004');

    const decoded = types.RefreshShopInfoReply.decode(Buffer.from(REFRESH_INFO_REPLY_HEX, 'hex'));
    assert.equal(decoded.goods_list.length, 4);
    assert.equal(Number(decoded.goods_list[0].item_id), 20304);
    assert.equal(Number(decoded.goods_list[0].price), 40000);
    assert.equal(Number(decoded.goods_list[3].price_id), 1004);
    assert.equal(decoded.goods_list[3].discount, '7.5');
    assert.equal(Number(decoded.ad_unit_id), 10002);
    assert.equal(Number(decoded.rotation.next_refresh_time), 1796572800);

    // item_count=剩余可买颗数，bought_count=限购总颗数，price=单份单价。
    const shop = rareShop.decodeShop(decoded);
    assert.equal(shop.goods[0].remaining, 4);
    assert.equal(shop.goods[0].totalLimit, 4);
    assert.equal(shop.goods[3].remaining, 1);
    assert.equal(shop.nextRefreshTime, 1796572800);
});

test('22:34 抓包：剩余颗数、单价与整格总价对齐游戏内显示', async () => {
    await loadProto();
    const decoded = types.RefreshShopInfoReply.decode(Buffer.from(REFRESH_INFO_REPLY_HEX_2234, 'hex'));
    const shop = rareShop.decodeShop(decoded);
    assert.deepEqual(shop.goods.map(item => [item.index, item.itemId, item.remaining, item.totalLimit, item.price]), [
        [1, 21353, 3, 3, 40000],
        [2, 20129, 7, 7, 20000],
        [3, 20264, 7, 7, 20000],
        [4, 20121, 7, 7, 12500],
    ]);
    assert.deepEqual(shop.goods.map(item => item.price * item.remaining), [120000, 140000, 140000, 87500]);
});

test('看广告刷新换架已接线：协议、服务、路由、自动化与前端齐全', () => {
    const service = read('core/src/services/rare-shop.ts');
    assert.match(service, /IaaService\.RequestAd/);
    assert.match(service, /ReportAd\(/);
    assert.match(service, /RefreshShopRefreshedNotify/);
    assert.equal(typeof rareShop.refreshWithAd, 'function', '应导出 refreshWithAd');

    const routes = read('core/src/controllers/admin/commerce-routes.ts');
    assert.match(routes, /app\.get\('\/api\/rare-shop'/);
    assert.match(routes, /app\.post\('\/api\/rare-shop\/refresh'/);
    assert.match(routes, /app\.post\('\/api\/rare-shop\/purchase'/);
    assert.match(read('core/src/services/commerce.ts'), /function getRareShop/);
    assert.match(read('core/src/services/commerce.ts'), /function refreshRareShop/);
    assert.match(read('core/src/services/commerce.ts'), /function purchaseRareShop/);
    assert.match(read('core/src/services/rare-shop-auto.ts'), /decision\.shouldRefresh/);
    assert.match(read('core/src/services/rare-shop-auto.ts'), /rare_shop_auto_buy/);
    assert.match(read('web/src/stores/commerce.ts'), /api\.post\('\/api\/rare-shop\/refresh'/);
});

test('buySlot 购买数量不得超过剩余颗数，校验失败不下单', async () => {
    await loadProto();
    resetMocks();
    forcedInfoReplyHex = REFRESH_INFO_REPLY_HEX; // slot1 remaining=4
    try {
        await assert.rejects(() => rareShop.buySlot(1, 5), /仅剩 4 颗/);
        assert.ok(!captured.some(item => item.method === 'RefreshShopBuy'), '数量校验失败时不应下单');
    } finally {
        resetMocks();
    }
});

test('buySlot 已售罄的货架不再下单', async () => {
    await loadProto();
    resetMocks();
    // 把 22:34 抓包里 slot1 的 item_count 由 3 改成 0（字段 3 的值）。
    forcedInfoReplyHex = REFRESH_INFO_REPLY_HEX_2234.replace(
        '10e9a601180320e90728c0b8023803',
        '10e9a601180020e90728c0b8023803',
    );
    try {
        await assert.rejects(() => rareShop.buySlot(1, 1), /已售罄/);
        assert.ok(!captured.some(item => item.method === 'RefreshShopBuy'), '售罄时不应下单');
    } finally {
        resetMocks();
    }
});

test('buySlot 购买前复核物品/价格/币种漂移', async () => {
    await loadProto();
    resetMocks();
    forcedInfoReplyHex = REFRESH_INFO_REPLY_HEX_2234; // slot1 itemId=21353 priceId=1001 price=40000
    try {
        await assert.rejects(() => rareShop.buySlot(1, 1, { itemId: 99999 }), /稀有种子已变化/);
        await assert.rejects(() => rareShop.buySlot(1, 1, { itemId: 21353, priceId: 1004 }), /币种已变化/);
        await assert.rejects(() => rareShop.buySlot(1, 1, { itemId: 21353, priceId: 1001, price: 1 }), /价格已变化/);
        assert.ok(!captured.some(item => item.method === 'RefreshShopBuy'), '漂移时不应下单');
    } finally {
        resetMocks();
    }
});

test('buySlot 成功回包解析：物品、花费、剩余颗数', async () => {
    await loadProto();
    resetMocks();
    forcedInfoReplyHex = REFRESH_INFO_REPLY_HEX_2234;
    forcedBuyReply = {
        goods: { index: 1, item_id: 21353, item_count: 2, bought_count: 3, price_id: 1001, price: 40000 },
        get_item: { id: 21353, count: 1 },
        cost_item: { id: 1001, count: 40000 },
        rotation: { next_refresh_time: 1796572800 },
    };
    try {
        const result = await rareShop.buySlot(1, 1);
        assert.equal(result.itemId, 21353);
        assert.equal(result.itemCount, 1);
        assert.equal(result.costId, 1001);
        assert.equal(result.costCount, 40000);
        assert.equal(result.goods.remaining, 2);
        const buy = captured.find(item => item.method === 'RefreshShopBuy');
        assert.ok(buy, '应发出 RefreshShopBuy');
        assert.equal(buy.service, 'gamepb.shoppb.ShopService');
    } finally {
        resetMocks();
    }
});

test('buySlot 购买回包物品与货架不符时拒绝确认', async () => {
    await loadProto();
    resetMocks();
    forcedInfoReplyHex = REFRESH_INFO_REPLY_HEX_2234;
    forcedBuyReply = {
        get_item: { id: 99999, count: 1 }, // 与 slot1 的 21353 不符
        cost_item: { id: 1001, count: 40000 },
    };
    try {
        await assert.rejects(() => rareShop.buySlot(1, 1), /购买结果与货架不符/);
    } finally {
        resetMocks();
    }
});

test('稀有商店从协议到路由、worker、配置与前端完整接线', () => {
    const sources = [
        'core/src/proto/shoppb.proto',
        'core/src/utils/proto.ts',
        'core/src/services/rare-shop.ts',
        'core/src/services/rare-shop-auto.ts',
        'core/src/services/commerce.ts',
        'core/src/controllers/admin/commerce-routes.ts',
        'core/src/runtime/data-provider.ts',
        'core/src/core/worker.ts',
        'core/src/types/config.ts',
        'core/src/models/store/shared-state.ts',
        'web/src/stores/commerce.ts',
        'web/src/stores/setting.ts',
        'web/src/views/Settings.vue',
        'web/src/components/settings/AutomationSettingsForm.vue',
        'web/src/components/commerce/RareShopPanel.vue',
        'web/src/views/GameMall.vue',
    ];
    for (const relative of sources)
        assert.ok(exists(relative), `缺少 ${relative}`);

    const proto = read('core/src/utils/proto.ts');
    assert.match(proto, /iaapb\.proto/);
    for (const name of [
        'RefreshShopInfoRequest', 'RefreshShopInfoReply', 'RefreshShopBuyRequest', 'RefreshShopBuyReply',
        'RefreshShopRefreshedNotify', 'RequestAdRequest', 'RequestAdReply', 'ReportAdRequest', 'ReportAdReply',
    ])
        assert.match(proto, new RegExp(`['"]${name}['"]`));

    const commerce = read('core/src/services/commerce.ts');
    assert.match(commerce, /getRareShop,/);
    assert.match(commerce, /purchaseRareShop,/);
    assert.match(read('core/src/controllers/admin/commerce-routes.ts'), /ctx\.provider\.getRareShop/);
    assert.match(read('core/src/controllers/admin/commerce-routes.ts'), /ctx\.provider\.purchaseRareShop/);
    const provider = read('core/src/runtime/data-provider.ts');
    assert.match(provider, /callWorkerApi\([\s\S]*?'getRareShop'\)/);
    assert.match(provider, /callWorkerApi\([\s\S]*?'purchaseRareShop'/);

    const worker = read('core/src/core/worker.ts');
    assert.match(worker, /case 'getRareShop'/);
    assert.match(worker, /case 'purchaseRareShop'/);
    assert.match(worker, /startRareShopTimer\(\)/);
    assert.match(worker, /rareShopConfigChanged\(prevAuto, nextAuto\)/);

    // 4 个开关走 automation 整体透传，必须同时出现在类型 / 默认值 / UI 三处，杜绝 F5 回显丢失。
    for (const key of ['rare_shop_auto_buy', 'rare_shop_allow_gold', 'rare_shop_allow_diamond', 'rare_shop_purchase_notify']) {
        assert.match(read('core/src/types/config.ts'), new RegExp(`${key}: boolean`), `types/config 漏 ${key}`);
        assert.match(read('core/src/models/store/shared-state.ts'), new RegExp(`${key}:`), `shared-state 漏 ${key}`);
        assert.match(read('web/src/stores/setting.ts'), new RegExp(`${key}\\?: boolean`), `setting.ts 漏 ${key}`);
        assert.match(read('web/src/views/Settings.vue'), new RegExp(`${key}:`), `Settings.vue 漏 ${key}`);
        assert.match(read('web/src/components/settings/AutomationSettingsForm.vue'), new RegExp(key), `设置表单漏 ${key}`);
    }
    assert.match(read('web/src/views/GameMall.vue'), /\{ key: 'rare', label: '稀有商店'/);
    assert.match(read('web/src/views/GameMall.vue'), /<RareShopPanel/);
});
