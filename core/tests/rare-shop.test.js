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
const rareAuto = require('../dist/services/rare-shop-auto');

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

test('超变图鉴种子映射：目标果实都落在超变图鉴里，未知种子返回空', () => {
    const gameConfig = require('../dist/config/gameConfig');
    assert.deepEqual(gameConfig.getMutantIllustratedFruitIdsBySeedId(999999), []);
    assert.deepEqual(gameConfig.getMutantIllustratedFruitIdsBySeedId(0), []);

    // 不写死官方 id：从配置里动态挑出「单变异」和「组合变异」两类种子。
    const withSingle = [];
    const withMany = [];
    for (const plant of gameConfig.getAllPlants()) {
        const seedId = Number(plant.seed_id) || 0;
        if (seedId <= 0) continue;
        const fruitIds = gameConfig.getMutantIllustratedFruitIdsBySeedId(seedId);
        if (fruitIds.length === 1) withSingle.push({ seedId, fruitIds });
        if (fruitIds.length > 1) withMany.push({ seedId, fruitIds });
    }
    assert.ok(withSingle.length > 0, '官方配置应存在只变异出一种超变图鉴果实的种子');
    assert.ok(withMany.length > 0, '官方配置应存在沿变异链收到多种超变图鉴果实的种子');
    for (const { fruitIds } of [...withSingle, ...withMany]) {
        for (const fruitId of fruitIds) {
            assert.ok(gameConfig.getPlantByFruitId(fruitId), `果实 ${fruitId} 应能反查到植物`);
        }
        assert.deepEqual(fruitIds, [...fruitIds].sort((a, b) => a - b), '果实 id 应升序输出');
    }
});

test('只购买未解锁超变图鉴：全解锁、无法映射、缺图鉴条目都不买', () => {
    const gameConfig = require('../dist/config/gameConfig');
    const target = gameConfig.getAllPlants()
        .map((plant) => Number(plant.seed_id) || 0)
        .filter((seedId) => seedId > 0)
        .map((seedId) => ({ seedId, fruitIds: gameConfig.getMutantIllustratedFruitIdsBySeedId(seedId) }))
        .find((entry) => entry.fruitIds.length > 1);
    assert.ok(target, '需要至少一个组合变异种子做用例');

    const shop = {
        goods: [
            { index: 1, reward: { id: target.seedId, name: '组合变异种子' }, price: { id: 1001, count: 40000, balance: 100000 }, remaining: 3, available: true, affordable: true },
            { index: 2, reward: { id: 999999, name: '未知种子' }, price: { id: 1001, count: 1, balance: 100000 }, remaining: 3, available: true, affordable: true },
        ],
    };
    const auto = { rare_shop_auto_buy: true, rare_shop_allow_gold: true, rare_shop_only_locked_mutant_illustrated: true };
    const partiallyLocked = new Map(target.fruitIds.map(fruitId => [fruitId, true]));
    partiallyLocked.set(target.fruitIds[0], false);
    const hit = rareAuto.decideRareShopTick(shop, auto, rareAuto.emptyState(), '2026-12-21', { mutantIllustratedStatuses: partiallyLocked });
    assert.deepEqual(hit.buyCandidates.map(slot => slot.index), [1], '还有一条未解锁就可买；无映射的未知种子始终跳过');

    const allUnlocked = new Map(target.fruitIds.map(fruitId => [fruitId, true]));
    assert.deepEqual(
        rareAuto.decideRareShopTick(shop, auto, rareAuto.emptyState(), '2026-12-21', { mutantIllustratedStatuses: allUnlocked }).buyCandidates,
        [],
        '图鉴全解锁时不买',
    );
    assert.equal(rareAuto.hasLockedMutantIllustrated(target.seedId, new Map()), false, '图鉴条目缺失视为无法确认，不能当未解锁');
    assert.equal(rareAuto.hasLockedMutantIllustrated(999999, partiallyLocked), false, '无映射种子不参与购买');

    const off = rareAuto.decideRareShopTick(
        shop,
        { ...auto, rare_shop_only_locked_mutant_illustrated: false },
        rareAuto.emptyState(),
        '2026-12-21',
        { mutantIllustratedStatuses: allUnlocked },
    );
    assert.deepEqual(off.buyCandidates.map(slot => slot.index), [1, 2], '关掉筛选时恢复原有「能买就买」');
});

test('只购买未解锁超变图鉴：一次读取复用到刷新后的新货架', async () => {
    const os = require('node:os');
    const gameConfig = require('../dist/config/gameConfig');
    const unlocked = gameConfig.getAllPlants()
        .map((plant) => Number(plant.seed_id) || 0)
        .filter((seedId) => seedId > 0)
        .map((seedId) => ({ seedId, fruitIds: gameConfig.getMutantIllustratedFruitIdsBySeedId(seedId) }))
        .find((entry) => entry.fruitIds.length > 0);
    assert.ok(unlocked, '需要至少一个可映射到超变图鉴果实的种子');

    const filePath = path.join(os.tmpdir(), `rare-shop-mutant-filter-${process.pid}-${Date.now()}.json`);
    const nextRefreshTime = 1797604800;
    const makeSlot = (index, seedId, count, price) => ({
        index, remaining: 1, totalLimit: 1,
        reward: { id: seedId, name: '种子', count },
        price: { id: 1001, name: '金币', count: price, balance: 100000 },
        available: true, affordable: true,
    });
    const currentShop = { nextRefreshTime, goods: [makeSlot(1, unlocked.seedId, 1, 40000), makeSlot(2, 999999, 1, 20000)] };
    const newShop = { nextRefreshTime: nextRefreshTime + 3600, goods: [makeSlot(1, unlocked.seedId, 1, 40000), makeSlot(2, 999999, 1, 20000)] };
    const statuses = new Map(unlocked.fruitIds.map(fruitId => [fruitId, false]));
    let statusCalls = 0;
    let refreshCalls = 0;
    const buyCalls = [];
    const result = await rareAuto.checkRareShopTick({
        automation: { rare_shop_auto_buy: true, rare_shop_allow_gold: true, rare_shop_only_locked_mutant_illustrated: true },
        accountId: 'test',
        filePath,
        getShop: async () => currentShop,
        getMutantIllustratedStatuses: async () => { statusCalls++; return statuses; },
        refresh: async () => { refreshCalls++; return newShop; },
        buy: async (index, count) => {
            buyCalls.push([index, count]);
            return { purchase: { reward: { name: '种子', count } } };
        },
    });
    fs.rmSync(filePath, { force: true });
    assert.equal(statusCalls, 1, '同一轮刷新前后只读一次图鉴状态');
    assert.equal(refreshCalls, 1);
    assert.deepEqual(buyCalls, [[1, 1], [1, 1]], '当前货架与新货架都只买能推进图鉴的那一格');
    assert.equal(result.refreshed, true);
    assert.equal(result.bought.length, 2);
});

test('只购买未解锁超变图鉴：状态读取失败或为空时本轮不买也不刷新', async () => {
    const os = require('node:os');
    const filePath = path.join(os.tmpdir(), `rare-shop-mutant-filter-error-${process.pid}-${Date.now()}.json`);
    const shop = {
        nextRefreshTime: 1797604800,
        goods: [{ index: 1, remaining: 1, totalLimit: 1, reward: { id: 21353, name: '种子', count: 1 }, price: { id: 1001, name: '金币', count: 40000, balance: 100000 }, available: true, affordable: true }],
    };
    let buys = 0;
    let refreshes = 0;
    const common = {
        automation: { rare_shop_auto_buy: true, rare_shop_allow_gold: true, rare_shop_only_locked_mutant_illustrated: true },
        accountId: 'test',
        filePath,
        getShop: async () => shop,
        refresh: async () => { refreshes++; return shop; },
        buy: async () => { buys++; return { purchase: { reward: { name: '种子', count: 1 } } }; },
    };
    try {
        const failed = await rareAuto.checkRareShopTick({
            ...common,
            getMutantIllustratedStatuses: async () => { throw new Error('offline'); },
        });
        assert.equal(failed.skipped, 'error');
        const empty = await rareAuto.checkRareShopTick({
            ...common,
            getMutantIllustratedStatuses: async () => new Map(),
        });
        assert.equal(empty.skipped, 'error');
    } finally {
        fs.rmSync(filePath, { force: true });
    }
    assert.equal(buys, 0);
    assert.equal(refreshes, 0);
});

test('关闭超变图鉴筛选时不读取图鉴状态', async () => {
    const os = require('node:os');
    const filePath = path.join(os.tmpdir(), `rare-shop-mutant-filter-off-${process.pid}-${Date.now()}.json`);
    let statusCalls = 0;
    const shop = {
        nextRefreshTime: 1797604800,
        goods: [{ index: 1, remaining: 1, totalLimit: 1, reward: { id: 21353, name: '种子', count: 1 }, price: { id: 1001, name: '金币', count: 40000, balance: 100000 }, available: true, affordable: true }],
    };
    try {
        await rareAuto.checkRareShopTick({
            automation: { rare_shop_auto_buy: true, rare_shop_allow_gold: true },
            accountId: 'test',
            filePath,
            getShop: async () => shop,
            getMutantIllustratedStatuses: async () => { statusCalls++; return new Map(); },
            refresh: async () => shop,
            buy: async (index, count) => ({ purchase: { reward: { name: '种子', count } } }),
        });
    } finally {
        fs.rmSync(filePath, { force: true });
    }
    assert.equal(statusCalls, 0);
});

test('广告未完成（1044006）有独立错误码，不再与次数用完混为一谈', () => {
    assert.equal(rareShop.AD_NOT_COMPLETED_CODE, 1044006);
    assert.notEqual(rareShop.AD_NOT_COMPLETED_CODE, rareShop.AD_PERIOD_USED_CODE);
    const source = read('core/src/services/rare-shop.ts');
    assert.match(source, /RARE_SHOP_AD_NOT_COMPLETED/);
    assert.match(source, /广告未观看完成/);
});

test('广告未完成与次数用完同样终止本轮次重试，自动购买不受影响', async () => {
    const os = require('node:os');
    const { getSystemDateKey } = require('../dist/utils/utils');
    const filePath = path.join(os.tmpdir(), `rare-shop-ad-not-completed-${process.pid}-${Date.now()}.json`);
    const dateKey = getSystemDateKey();
    fs.rmSync(filePath, { force: true });
    const nextRefreshTime = 1797604800;
    const shop = {
        nextRefreshTime,
        goods: [{ index: 1, remaining: 1, totalLimit: 1, reward: { id: 21353, name: '种子' }, price: { id: 1001, name: '金币', count: 100, balance: 1000 }, available: true, affordable: true }],
    };
    let refreshCalls = 0;
    const buyCalls = [];
    const common = {
        automation: { rare_shop_auto_buy: true, rare_shop_allow_gold: true },
        accountId: 'test',
        filePath,
        getShop: async () => shop,
        refresh: async () => {
            refreshCalls++;
            throw Object.assign(new Error('ad not completed'), { code: 'RARE_SHOP_AD_NOT_COMPLETED' });
        },
        buy: async (index, count) => {
            buyCalls.push([index, count]);
            return { purchase: { reward: { name: '种子', count } } };
        },
    };
    try {
        const first = await rareAuto.checkRareShopTick(common);
        assert.equal(first.refreshed, false);
        assert.deepEqual(buyCalls, [[1, 1]], '广告未完成不影响当前货架自动购买');

        const second = await rareAuto.checkRareShopTick(common);
        assert.equal(second.refreshed, false);
        assert.equal(refreshCalls, 1, '本轮次广告未完成后不再重试');
        const saved = rareAuto.normalizeState(JSON.parse(fs.readFileSync(filePath, 'utf8')).test, dateKey, `next:${nextRefreshTime}`);
        assert.equal(rareAuto.decideRareShopTick(shop, common.automation, saved, dateKey).shouldRefresh, false);
    } finally {
        fs.rmSync(filePath, { force: true });
    }
});

test('未知广告刷新错误按退避重试，连续 3 次后停止本轮次尝试', async () => {
    const os = require('node:os');
    const filePath = path.join(os.tmpdir(), `rare-shop-ad-backoff-${process.pid}-${Date.now()}.json`);
    fs.rmSync(filePath, { force: true });
    const nextRefreshTime = 1797604800;
    const shop = { nextRefreshTime, goods: [] };
    const baseNow = 1800000000000;
    let refreshCalls = 0;
    const common = {
        automation: { rare_shop_auto_buy: true, rare_shop_allow_gold: true },
        accountId: 'test',
        filePath,
        getShop: async () => shop,
        refresh: async () => {
            refreshCalls++;
            throw new Error('network timeout');
        },
        buy: async () => ({ purchase: {} }),
    };
    const saved = () => JSON.parse(fs.readFileSync(filePath, 'utf8')).test;
    try {
        await rareAuto.checkRareShopTick({ ...common, nowMs: baseNow });
        assert.equal(refreshCalls, 1);
        assert.equal(saved().refreshFailures, 1);
        assert.equal(saved().nextRefreshAt, baseNow + 60 * 60 * 1000);

        // 退避期内即使定时器触发也不发起请求
        await rareAuto.checkRareShopTick({ ...common, nowMs: baseNow + 30 * 60 * 1000 });
        assert.equal(refreshCalls, 1);

        const secondNow = baseNow + 60 * 60 * 1000;
        await rareAuto.checkRareShopTick({ ...common, nowMs: secondNow });
        assert.equal(refreshCalls, 2);
        assert.equal(saved().refreshFailures, 2);
        assert.equal(saved().nextRefreshAt, secondNow + 4 * 60 * 60 * 1000);

        const thirdNow = secondNow + 4 * 60 * 60 * 1000;
        await rareAuto.checkRareShopTick({ ...common, nowMs: thirdNow });
        assert.equal(refreshCalls, 3);
        assert.equal(saved().refreshFailures, 3);
        assert.equal(saved().nextRefreshAt, 0);

        // 连续 3 次失败后本轮次停止尝试
        await rareAuto.checkRareShopTick({ ...common, nowMs: thirdNow + 24 * 60 * 60 * 1000 });
        assert.equal(refreshCalls, 3);
    } finally {
        fs.rmSync(filePath, { force: true });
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
    for (const key of ['rare_shop_auto_buy', 'rare_shop_allow_gold', 'rare_shop_allow_diamond', 'rare_shop_only_locked_mutant_illustrated', 'rare_shop_purchase_notify']) {
        assert.match(read('core/src/types/config.ts'), new RegExp(`${key}: boolean`), `types/config 漏 ${key}`);
        assert.match(read('core/src/models/store/shared-state.ts'), new RegExp(`${key}:`), `shared-state 漏 ${key}`);
        assert.match(read('web/src/stores/setting.ts'), new RegExp(`${key}\\?: boolean`), `setting.ts 漏 ${key}`);
        assert.match(read('web/src/views/Settings.vue'), new RegExp(`${key}:`), `Settings.vue 漏 ${key}`);
        assert.match(read('web/src/components/settings/AutomationSettingsForm.vue'), new RegExp(key), `设置表单漏 ${key}`);
    }
    assert.match(read('web/src/views/GameMall.vue'), /\{ key: 'rare', label: '稀有商店'/);
    assert.match(read('web/src/views/GameMall.vue'), /<RareShopPanel/);
});

test('稀有商店返回 1004015 刷新商店未开放时按 not_open 静默跳过', async () => {
    const os = require('node:os');
    const rareAuto = require('../dist/services/rare-shop-auto');
    const filePath = path.join(os.tmpdir(), `rare-shop-not-open-${Date.now()}.json`);
    const err = Object.assign(new Error('gamepb.shoppb.ShopService.RefreshShopInfo 错误: code=1004015 刷新商店未开放'), { code: 1004015 });
    const result = await rareAuto.checkRareShopTick({
        filePath,
        accountId: 'acc-not-open',
        automation: { rare_shop_auto_buy: true, rare_shop_allow_gold: true },
        getShop: async () => { throw err; },
    });
    assert.equal(result.skipped, 'not_open');
    assert.deepEqual(result.bought, []);
    fs.rmSync(filePath, { force: true });
});
