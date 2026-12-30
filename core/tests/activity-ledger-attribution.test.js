const assert = require('node:assert/strict');
const test = require('node:test');

// F-53 活动中心显式归因：工具构造器的 key 规则 + 服务层真的把 hint 随请求下发，
// 并守住两条边界——只读请求不带归因、没有归因时不伪造 options。
const { loadProto, types } = require('../dist/utils/proto');
const { runWithLedgerSource } = require('../dist/utils/request-context');
const { buildLedgerAttribution } = require('../dist/utils/ledger-attribution');
const { createCharityActivityService } = require('../dist/services/activity-center/charity');
const { createTravelService } = require('../dist/services/activity-center/travel');

const CHARITY_ACTIVITY_ID = '2026090901';

function charityHarness() {
    const sends = [];
    const service = createCharityActivityService({
        types,
        sendMsgAsync: async (serviceName, method, body, options) => {
            sends.push({ serviceName, method, body: Buffer.from(body), options });
            const reply = types.ActivityOperateReply.encode(types.ActivityOperateReply.create({
                activity_id: CHARITY_ACTIVITY_ID,
                operate_type: 35,
            })).finish();
            return { body: Buffer.from(reply), meta: { error_code: 0 } };
        },
        GatewayError: class GatewayError extends Error {},
        getServerTimeSec: () => 1796960000,
        getSystemDateKey: () => '2026-12-30',
        createEmptyCharityRedFlowerState: () => ({}),
        loadCharityRedFlowerState: () => null,
        mergeCharityRedFlowerStates: (a) => a || {},
        persistCharityRedFlowerState: () => {},
        int64String: (value) => (value == null ? '0' : String(value)),
        int64Number: (value) => Number(value || 0),
        compareInt64: (a, b) => Number(a || 0) - Number(b || 0),
        bytesToText: (value) => String(value || ''),
        itemDto: (item) => ({ id: String(item?.id ?? '0'), count: String(item?.count ?? '0') }),
        textContent: (value) => String(value || ''),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        positiveDecimal: (value) => String(value),
        activityWindowIsActive: () => true,
        serializeMutation: (operation) => operation(),
    });
    return { service, sends };
}

function travelHarness() {
    const sends = [];
    const service = createTravelService({
        types,
        sendMsgAsync: async (serviceName, method, body, options) => {
            sends.push({ serviceName, method, body: Buffer.from(body), options });
            return { body: Buffer.alloc(0), meta: { error_code: 0 } };
        },
        getBag: async () => ({ items: [] }),
        getBagItems: (bag) => bag.items || [],
        getServerTimeSec: () => 1796960000,
        int64String: (value) => (value == null ? '0' : String(value)),
        int64Number: (value) => Number(value || 0),
        itemDto: (item) => ({ id: String(item?.id ?? '0'), count: String(item?.count ?? '0'), name: '', image: '', rarity: 0 }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: (operation) => operation(),
    });
    return { service, sends };
}

test('buildLedgerAttribution：手工入口键为域.manual.动作[:商品]，来源前缀取默认来源', async () => {
    const hint = buildLedgerAttribution({
        domain: 'charity',
        defaultSource: '公益小红花',
        action: 'claim_seed',
        detail: '已领取小红花种子',
        summaryAction: '领取小红花种子',
    });
    assert.equal(hint.key, 'charity.manual.claim_seed');
    assert.equal(hint.label, '公益小红花 已领取小红花种子');
    assert.equal(hint.summary, '公益小红花 领取小红花种子');
    assert.equal(hint.method, 'ActivityService.Operate', '缺省方法名沿用 ActivityService.Operate');
    assert.equal(hint.direction, undefined, '没声明方向时不能凭空补一个');

    const withGoods = buildLedgerAttribution({
        domain: 'yishuhuanfu',
        defaultSource: '以薯换福',
        action: 'exchange',
        detail: '已兑换「x」×1',
        summaryAction: '兑换「x」',
        goodsId: 1003,
        method: 'ActivityService.Operate',
    });
    assert.equal(withGoods.key, 'yishuhuanfu.manual.exchange:1003');
});

test('buildLedgerAttribution：后台来源上下文把键切到 auto，并用后台任务名当前缀', async () => {
    const hint = runWithLedgerSource('宠物旅行自动', () => buildLedgerAttribution({
        domain: 'travel',
        defaultSource: '宠物旅行',
        action: 'claim_pass',
        detail: '已领取川蜀纪行战令奖励',
        summaryAction: '领取川蜀纪行战令奖励',
    }));
    assert.equal(hint.key, 'travel.auto.claim_pass');
    assert.equal(hint.label, '宠物旅行自动 已领取川蜀纪行战令奖励');
});

test('charity 领取种子：归因随 Operate 请求下发', async () => {
    await loadProto();
    const { service, sends } = charityHarness();
    await service.claimCharityRedFlowerSeeds();
    assert.equal(sends.length, 1);
    assert.equal(sends[0].method, 'Operate');
    const hint = sends[0].options?.ledgerAttribution;
    assert.ok(hint, '写操作必须带 ledgerAttribution');
    assert.equal(hint.key, 'charity.manual.claim_seed');
    assert.equal(hint.label, '公益小红花 已领取小红花种子');
    assert.equal(hint.method, 'ActivityService.Operate');
});

test('travel 领取战令：归因随 ActivityService.Operate 下发，商品键缺省不加后缀', async () => {
    await loadProto();
    const { service, sends } = travelHarness();
    await service.claimTravelPass();
    const call = sends.find(item => item.method === 'Operate');
    assert.ok(call, '应当发出一次 Operate');
    const hint = call.options?.ledgerAttribution;
    assert.ok(hint, '写操作必须带 ledgerAttribution');
    assert.equal(hint.key, 'travel.manual.claim_pass');
    assert.equal(hint.method, 'ActivityService.Operate');
    assert.equal(hint.label, '宠物旅行 已领取川蜀纪行战令奖励');
});

test('travel 购买行囊食物：商品 id 进键、金额写进明细', async () => {
    await loadProto();
    const { service, sends } = travelHarness();
    // 目录里 goods_id=30001 是「宠物香肠」，10000 金币一份。
    await service.buyTravelFood('acc', '30001', 2);
    const call = sends.find(item => item.method === 'BuyGoods');
    assert.ok(call, '应当发出一次 BuyGoods');
    const hint = call.options?.ledgerAttribution;
    assert.ok(hint, '写操作必须带 ledgerAttribution');
    assert.equal(hint.key, 'travel.manual.buy_food:8010011');
    assert.equal(hint.method, 'TravelService.BuyGoods');
    assert.match(hint.label, /^宠物旅行 已购买「宠物香肠」×2（金币 20000）$/);
    assert.equal(hint.summary, '宠物旅行 购买「宠物香肠」');
});

test('travel 只读分区：读取请求一律不带归因，也不伪造 options', async () => {
    await loadProto();
    const { service, sends } = travelHarness();
    await service.getTravelTrip();
    assert.ok(sends.length >= 2, '行程分区至少要发 GetTravelInfo 与邀请列表');
    for (const call of sends) {
        assert.equal(call.options?.ledgerAttribution, undefined, `${call.method} 是只读请求，不该声明归因`);
    }
});

test('活动中心的读路径不因为归因改造而产生 options 噪声', async () => {
    await loadProto();
    const { service, sends } = travelHarness();
    await service.claimTravelInitialItem();
    const call = sends.find(item => item.method === 'ClaimInitialItem');
    assert.ok(call);
    assert.equal(call.options?.expectedErrorCodes, undefined, '非限流退避路径不该带 expectedErrorCodes');
    assert.ok(call.options?.ledgerAttribution, 'ClaimInitialItem 是写操作，仍要有归因');
});
