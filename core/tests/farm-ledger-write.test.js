// 本测试文件覆盖以下源文件（供契约测试追踪）：
// core/src/services/farm/api.ts
// core/src/utils/ledger-attribution.ts
// core/src/utils/request-context.ts
//
// F-44 最后一块：农作物流水写入点 + 写请求显式归因。
// 服务模块在加载时就把 sendMsgAsync 解构走了，必须先替换 dist/utils/network 的导出再 require 服务模块；
// operation-ledger 走懒加载，所以只需要在调用前替换 require.cache 里的模块导出。
const test = require('node:test');
const assert = require('node:assert/strict');

const network = require('../dist/utils/network');
const { types, loadProto } = require('../dist/utils/proto');
const { runWithLedgerSource } = require('../dist/utils/request-context');
const { buildLedgerAttribution } = require('../dist/utils/ledger-attribution');

test.before(async () => { await loadProto(); });

const sends = [];
const ledgerCalls = { fertilize: [], harvest: [], buySeed: [], plant: [], sell: [], ranch: [] };

const ledgerPath = require.resolve('../dist/services/operation-ledger');
require.cache[ledgerPath] = {
    id: ledgerPath,
    filename: ledgerPath,
    loaded: true,
    exports: {
        recordFertilize: (params) => ledgerCalls.fertilize.push(params),
        recordHarvest: (params) => ledgerCalls.harvest.push(params),
        recordBuySeed: (params) => ledgerCalls.buySeed.push(params),
        recordPlant: (params) => ledgerCalls.plant.push(params),
        recordSell: (params) => ledgerCalls.sell.push(params),
        recordRanchOperation: (params) => ledgerCalls.ranch.push(params),
    },
};

// 每个请求按顺序消费 scripted 里的一条：{ body } 或 { error }；用尽后回空包。
const originalSend = network.sendMsgAsync;
let scripted = [];
network.sendMsgAsync = async (service, method, body, options) => {
    sends.push({ service, method, options: options || {} });
    const next = scripted.shift();
    if (next && next.error) throw next.error;
    return { body: (next && next.body) || Buffer.alloc(0), meta: {} };
};

const api = require('../dist/services/farm/api');

test.after(() => {
    network.sendMsgAsync = originalSend;
    delete require.cache[ledgerPath];
});

function reset() {
    sends.length = 0;
    scripted = [];
    for (const key of Object.keys(ledgerCalls)) ledgerCalls[key].length = 0;
}

function fertilizeReply(landIds) {
    return types.FertilizeReply.encode(types.FertilizeReply.create({
        land: landIds.map((id) => ({ id })),
        operation_limits: [],
    })).finish();
}

function gatewayError(code, message) {
    return Object.assign(new Error(message || `code=${code}`), { code });
}

test('一键施肥只把回包里出现的目标地块计入流水', async () => {
    reset();
    scripted.push({ body: fertilizeReply([1, 2, 9]) });
    await api.fertilizeBatch([1, 2], 1011);
    assert.deepEqual(ledgerCalls.fertilize, [{ fertilizerId: 1011, landIds: [1, 2] }]);
});

test('逐块施肥把成功的地块合并成一条流水，可跳过地块不计入', async () => {
    reset();
    scripted.push(
        { body: fertilizeReply([1]) },
        { error: gatewayError(1001024, '第 2 块地当前不能施肥') },
        { body: fertilizeReply([3]) },
    );
    const success = await api.fertilize([1, 2, 3], 1012);
    assert.equal(success, 2, '跳过的地块不算成功次数');
    assert.deepEqual(ledgerCalls.fertilize, [{ fertilizerId: 1012, landIds: [1, 3] }]);
});

test('逐块施肥中途抛错时，此前成功的施肥仍然入账', async () => {
    reset();
    scripted.push(
        { body: fertilizeReply([7]) },
        { error: Object.assign(new Error('boom'), { code: 500 }) },
    );
    await assert.rejects(api.fertilize([7, 8], 1011, true), /boom/);
    assert.deepEqual(ledgerCalls.fertilize, [{ fertilizerId: 1011, landIds: [7] }]);
});

test('自家收获声明不产生四币变动，手工来源按 manual 归档', async () => {
    reset();
    scripted.push({ body: types.HarvestReply.encode(types.HarvestReply.create({ land: [] })).finish() });
    await api.harvest([1, 2, 3]);
    const hint = sends[0].options.ledgerAttribution;
    assert.equal(hint.key, 'farm.manual.harvest');
    assert.equal(hint.direction, 'none');
    assert.equal(hint.method, 'PlantService.Harvest');
    assert.match(hint.label, /^自家农场 收获 3 块地$/);
    assert.match(hint.summary, /^自家农场 收获作物$/);
});

test('自动化来源的收获归因换成 auto 前缀，来源文案随 runWithLedgerSource 走', async () => {
    reset();
    scripted.push({ body: types.HarvestReply.encode(types.HarvestReply.create({ land: [] })).finish() });
    await runWithLedgerSource('农场自动', () => api.harvest([4]));
    const hint = sends[0].options.ledgerAttribution;
    assert.equal(hint.key, 'farm.auto.harvest');
    assert.match(hint.label, /^农场自动 收获 1 块地$/);
});

test('升级土地带出地块与等级变化，且只解释扣款', async () => {
    reset();
    scripted.push({ body: types.UpgradeLandReply.encode(types.UpgradeLandReply.create({})).finish() });
    await api.upgradeLand(5, { fromLevel: 3 });
    const hint = sends[0].options.ledgerAttribution;
    assert.equal(hint.key, 'farm.manual.upgrade_land:5');
    assert.equal(hint.direction, 'out');
    assert.match(hint.label, /土地#5 升级（Lv3 → Lv4）/);
});

test('解锁土地声明扣款方向与地块号', async () => {
    reset();
    scripted.push({ body: types.UnlockLandReply.encode(types.UnlockLandReply.create({})).finish() });
    await api.unlockLand(6);
    const hint = sends[0].options.ledgerAttribution;
    assert.equal(hint.key, 'farm.manual.unlock_land:6');
    assert.equal(hint.direction, 'out');
    assert.equal(hint.method, 'PlantService.UnlockLand');
});

test('商店购买只在调用方声明归因时透传，未声明时不带多余字段', async () => {
    reset();
    scripted.push({ body: types.BuyGoodsReply.encode(types.BuyGoodsReply.create({})).finish() });
    await api.buyGoods(20104, 2, 100);
    assert.equal(sends[0].options.ledgerAttribution, undefined);

    reset();
    scripted.push({ body: types.BuyGoodsReply.encode(types.BuyGoodsReply.create({})).finish() });
    const hint = buildLedgerAttribution({
        domain: 'farm',
        defaultSource: '自家农场',
        action: 'buy_seed',
        goodsId: 20104,
        detail: '已购买「非洲菊」种子 ×2（金币 200）',
        summaryAction: '购买种子「非洲菊」',
        method: 'ShopService.BuyGoods',
        direction: 'out',
    });
    await api.buyGoods(20104, 2, 100, hint);
    const sent = sends[0].options.ledgerAttribution;
    assert.equal(sent.key, 'farm.manual.buy_seed:20104');
    assert.equal(sent.direction, 'out');
    assert.match(sent.label, /已购买「非洲菊」种子 ×2/);
});

test('归因天然区分手工与自动来源，且不污染彼此的环境上下文', () => {
    const manual = buildLedgerAttribution({
        domain: 'ranch_lab',
        defaultSource: '牧场',
        action: 'research',
        goodsId: 9001,
        detail: '培育「闪耀兔」',
        summaryAction: '培育「闪耀兔」',
        method: 'RanchLabService.ResearchAnimal',
        direction: 'out',
    });
    assert.equal(manual.key, 'ranch_lab.manual.research:9001');

    const auto = runWithLedgerSource('牧场自动', () => buildLedgerAttribution({
        domain: 'ranch_lab',
        defaultSource: '牧场',
        action: 'research',
        goodsId: 9001,
        detail: '培育「闪耀兔」',
        summaryAction: '培育「闪耀兔」',
        method: 'RanchLabService.ResearchAnimal',
        direction: 'out',
    }));
    assert.equal(auto.key, 'ranch_lab.auto.research:9001');
    assert.match(auto.label, /^牧场自动 培育「闪耀兔」$/);

    const afterUnwind = buildLedgerAttribution({
        domain: 'ranch_lab',
        defaultSource: '牧场',
        action: 'research',
        detail: '培育「闪耀兔」',
        summaryAction: '培育「闪耀兔」',
    });
    assert.equal(afterUnwind.key, 'ranch_lab.manual.research', '来源上下文必须在调用后回退');
});
