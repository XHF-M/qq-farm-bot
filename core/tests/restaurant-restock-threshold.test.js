const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

// 餐厅自动补货阈值（F-12）回归锁（2026-12-30）：
//   `restaurant_restock_threshold_percent`（0-99，默认 0）。
//   0 = 旧行为「槽位不满就补」；N = 仅当 剩余/容量*100 <= N 时才补（补货量仍补满到容量）。
//   快照的 restockSlotCount / restockSlots 与 auto.ts 的跳过日志必须用同一个阈值，
//   老快照/配置缺键按 0 处理，不能因为键缺失就永远不补货。

const {
    restaurantRestockThresholdPercent,
    dishSlotFillPercent,
    isRestockNeeded,
    normalizeRestaurantSetting,
} = require('../dist/config/restaurant-automation');

async function buildTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/restaurantpb.proto'),
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/shoppb.proto'),
        path.join(__dirname, '../src/proto/itempb.proto'),
    ], { keepCase: true });
    const ns = root.lookup('gamepb.restaurantpb');
    const types = {};
    for (const [name, def] of Object.entries(ns.nested || {})) {
        if (def instanceof protobuf.Type) types[`Restaurant${name}`] = def;
    }
    return types;
}

function encode(types, typeName, object) {
    const type = types[typeName];
    if (!type) throw new Error(`协议类型缺失: ${typeName}`);
    return Buffer.from(type.encode(type.fromObject(object)).finish());
}

function createDeps(types, send, getAutomation) {
    const deps = {
        types,
        send,
        inScene: run => run(null),
        getBag: async () => ({}),
        getBagItems: () => [],
        getServerTimeSec: () => 1798430800,
        int64String: v => (v == null ? '0' : String(v)),
        int64Number: v => Number(v || 0),
        itemDto: item => ({
            id: String(item?.id ?? ''),
            count: String(item?.count ?? '0'),
            name: `物品${String(item?.id ?? '')}`,
            image: '',
        }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: fn => fn(),
    };
    if (getAutomation) deps.getAutomation = getAutomation;
    return deps;
}

/** 三个已上架槽位：30%（3/10）、40%（4/10）、满仓（10/10），外加一个未解锁槽位做干扰。 */
function restaurantReply(types) {
    return {
        body: encode(types, 'RestaurantGetRestaurantReply', {
            restaurant: {
                status: 2,
                profile: { name: '测试餐厅', level: 12, exp: 0 },
                dish_slots: {
                    main_slot: [
                        { slot_id: 1, unlocked: true, slot_type: 1, dish_id: 1901001, remaining: 3, capacity: 10 },
                        { slot_id: 2, unlocked: true, slot_type: 1, dish_id: 1901002, remaining: 4, capacity: 10 },
                        { slot_id: 3, unlocked: true, slot_type: 1, dish_id: 1901003, remaining: 10, capacity: 10 },
                        { slot_id: 4, unlocked: false, slot_type: 1, dish_id: 0, remaining: 0, capacity: 0 },
                    ],
                },
            },
        }),
    };
}

async function createService(getAutomation) {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const service = createRestaurantService(createDeps(types, async (_svc, method) => {
        if (method === 'GetRestaurant') return restaurantReply(types);
        return { body: Buffer.alloc(0) };
    }, getAutomation));
    return service;
}

test('补货阈值配置：0-99 整数，缺省/非法一律落回 0（不满就补）', () => {
    assert.equal(restaurantRestockThresholdPercent(undefined), 0);
    assert.equal(restaurantRestockThresholdPercent(null), 0);
    assert.equal(restaurantRestockThresholdPercent(''), 0);
    assert.equal(restaurantRestockThresholdPercent(true), 0, '布尔不能被当成 1');
    assert.equal(restaurantRestockThresholdPercent('30'), 30, '设置接口可能传来字符串');
    assert.equal(restaurantRestockThresholdPercent(29.6), 30);
    assert.equal(restaurantRestockThresholdPercent(120), 99, '越界夹到 99');
    assert.equal(restaurantRestockThresholdPercent(-5), 0, '负数落回 0');

    // 设置写入时是严格校验，不是静默夹取
    assert.equal(normalizeRestaurantSetting('restaurant_restock_threshold_percent', 45), 45);
    assert.throws(
        () => normalizeRestaurantSetting('restaurant_restock_threshold_percent', 100),
        err => err.code === 'INVALID_CONFIG',
    );
    assert.throws(
        () => normalizeRestaurantSetting('restaurant_restock_threshold_percent', true),
        err => err.code === 'INVALID_CONFIG',
    );
});

test('补货阈值判定：刚好等于阈值要补，高于阈值不补，0 阈值等价「不满就补」', () => {
    assert.equal(dishSlotFillPercent(3, 10), 30);
    assert.equal(dishSlotFillPercent(0, 10), 0);
    assert.equal(dishSlotFillPercent(1, 3), 33);
    assert.equal(dishSlotFillPercent(5, 0), null, '容量 0 的槽位不参与判定');

    // 阈值 0：旧行为
    assert.equal(isRestockNeeded(9, 10, 0), true, '少 1 份也补');
    assert.equal(isRestockNeeded(10, 10, 0), false, '满仓不补');
    assert.equal(isRestockNeeded(0, 10, 0), true);

    // 阈值 30：边界
    assert.equal(isRestockNeeded(3, 10, 30), true, '刚好 30% 要补');
    assert.equal(isRestockNeeded(4, 10, 30), false, '40% 不补');
    assert.equal(isRestockNeeded(0, 10, 30), true);
    assert.equal(isRestockNeeded(10, 10, 30), false, '满仓永远不补');
    assert.equal(isRestockNeeded(1, 4, 30), true, '25% <= 30%');
    assert.equal(isRestockNeeded(1, 3, 30), false, '33% > 30%');
    assert.equal(isRestockNeeded(5, 0, 30), false, '没有容量的槽位不补');
});

test('自动化快照：restockSlotCount 按配置阈值过滤，并回带阈值与每条槽位百分比', async () => {
    const service = await createService(() => ({ restaurant_restock_threshold_percent: 30 }));
    const snapshot = await service.getRestaurantAutomationSnapshot();

    assert.equal(snapshot.restockThresholdPercent, 30);
    assert.equal(snapshot.restockSlotCount, 1, '只有 30% 那个槽位到阈值');
    assert.deepEqual(snapshot.restockSlots.map(slot => slot.slotId), ['1']);
    assert.equal(snapshot.restockSlots[0].percent, 30);

    // 未解锁/无容量槽位不进判定集合；满仓槽位进集合但标 needsRestock=false（供日志解释）
    assert.deepEqual(snapshot.dishSlotFills.map(slot => slot.slotId), ['1', '2', '3']);
    assert.deepEqual(snapshot.dishSlotFills.map(slot => slot.percent), [30, 40, 100]);
    assert.deepEqual(snapshot.dishSlotFills.map(slot => slot.needsRestock), [true, false, false]);
});

test('自动化快照：阈值 0（默认）保持旧行为，只剩满仓不补', async () => {
    const withZero = await (await createService(() => ({ restaurant_restock_threshold_percent: 0 })))
        .getRestaurantAutomationSnapshot();
    assert.equal(withZero.restockThresholdPercent, 0);
    assert.equal(withZero.restockSlotCount, 2, '30% 与 40% 都补，满仓不补');

    // 配置里根本没有这个键 / 读配置抛错：都按 0 处理，不能变成「永远不补」
    const missingKey = await (await createService(() => ({}))).getRestaurantAutomationSnapshot();
    assert.equal(missingKey.restockThresholdPercent, 0);
    assert.equal(missingKey.restockSlotCount, 2);

    const brokenConfig = await (await createService(() => { throw new Error('config boom'); }))
        .getRestaurantAutomationSnapshot();
    assert.equal(brokenConfig.restockThresholdPercent, 0);
    assert.equal(brokenConfig.restockSlotCount, 2);
});

test('自动化快照：调用方可显式传阈值（面板预览/单测），优先于账号配置', async () => {
    const service = await createService(() => ({ restaurant_restock_threshold_percent: 30 }));
    const looser = await service.getRestaurantAutomationSnapshot({ restockThresholdPercent: 45 });
    assert.equal(looser.restockThresholdPercent, 45);
    assert.equal(looser.restockSlotCount, 2, '45% 时 30% 与 40% 都要补');
});

test('自动补货：跳过日志写明生效阈值与每条槽位百分比', async () => {
    const { createRestaurantAutomation } = require('../dist/services/restaurant/auto');
    const logs = [];
    const calls = [];
    const automation = createRestaurantAutomation({
        getSnapshot: async () => ({
            created: true,
            restockSlotCount: 0,
            restockThresholdPercent: 30,
            dishSlotFills: [
                { slotId: '1', name: '麻婆豆腐', remaining: '6', capacity: '10', percent: 60, needsRestock: false },
                { slotId: '2', name: '水煮鱼', remaining: '10', capacity: '10', percent: 100, needsRestock: false },
            ],
            staffCount: 0,
        }),
        processOrders: async () => { calls.push('processOrders'); },
        restockAll: async () => { calls.push('restockAll'); },
        cleanTrash: async () => { calls.push('cleanTrash'); },
        claimWage: async () => { calls.push('claimWage'); },
        claimOffline: async () => { calls.push('claimOffline'); },
        log: (_module, message, meta) => logs.push({ message, meta }),
        sleep: async () => {},
    });

    await automation.run({ restock: true });
    assert.deepEqual(calls, [], '没有槽位到阈值就不发 RestockDish');
    const skip = logs.find(row => row.meta?.result === 'skip' && row.meta?.action === '全部补货');
    assert.ok(skip, '要有一条跳过日志');
    assert.match(skip.message, /阈值 30%/);
    assert.match(skip.message, /麻婆豆腐 60%\(6\/10\)/);
    assert.match(skip.message, /水煮鱼 100%\(10\/10\)/);
});
