const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

// 餐厅入参边界锁（2026-12-30，F-01 顺手收口的三处静默吞参）：
//   1. recycleRestaurantDish 之前完全无校验：缺 slotId/dishId/count 时 str() 会把 undefined 变成 '0'
//      直接发给服务端，count 也没有上下界 —— 现在缺参/非正整数一律 RESTAURANT_BAD_REQUEST，不发 RPC。
//   2. claimRestaurantWage 之前把非数组当「领全部」：传对象/字符串会静默领光所有可领工资。
//      现在只有不传或传 null 才算领全部，其余类型一律 400。
//   3. getRestaurantStudyCandidates 之前不校验 hostGid，缺参时带 host_gid='0' 去 EnterScene。
//      现在缺 hostGid/'0' 直接 400，不切场景。

const RECIPE_SERVICE = 'gamepb.restaurantpb.RestaurantRecipeService';
const STAFF_SERVICE = 'gamepb.restaurantpb.RestaurantStaffService';

async function buildTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/restaurantpb.proto'),
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/shoppb.proto'),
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

function createDeps(types, send) {
    return {
        types,
        send,
        inScene: run => run(null),
        getBag: async () => ({}),
        getBagItems: () => [],
        getServerTimeSec: () => 1798500000,
        int64String: v => (v == null ? '0' : String(v)),
        int64Number: v => Number(v || 0),
        itemDto: item => ({
            id: String(item?.id ?? ''),
            count: String(item?.count ?? '0'),
            name: String(item?.id ?? ''),
            image: '',
        }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: fn => fn(),
    };
}

/** handlers: 方法名 -> 回包对象；未命中的方法直接抛错（用来证明「不该发的 RPC 没发」）。 */
async function createService(handlers) {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const calls = [];
    const service = createRestaurantService(createDeps(types, async (svc, method, payload) => {
        calls.push({ svc, method, payload });
        const handler = handlers[method];
        if (!handler) throw new Error(`未预期的 RPC: ${svc}.${method}`);
        return { body: encode(types, handler.type, await handler.reply()) };
    }));
    return { service, calls, types };
}

test('回收菜品：缺 slotId / dishId 直接 400，不发 RPC', async () => {
    const { service, calls } = await createService({});
    await assert.rejects(() => service.recycleRestaurantDish(undefined, 1901001, 1), /回收菜品需要 slotId 与 dishId/);
    await assert.rejects(() => service.recycleRestaurantDish(1, null, 1), /回收菜品需要 slotId 与 dishId/);
    await assert.rejects(() => service.recycleRestaurantDish('0', 1901001, 1), /回收菜品需要 slotId 与 dishId/);
    await assert.rejects(() => service.recycleRestaurantDish(1, '', 1), /回收菜品需要 slotId 与 dishId/);
    assert.deepEqual(calls, []);
});

test('回收菜品：count 非正整数直接 400，不发 RPC', async () => {
    const { service, calls } = await createService({});
    for (const count of [0, -1, 'abc', null, 1.5]) {
        await assert.rejects(
            () => service.recycleRestaurantDish(1, 1901001, count),
            /回收数量必须是正整数/,
            `count=${String(count)} 应被拒绝`,
        );
    }
    assert.deepEqual(calls, []);
});

test('回收菜品：合法入参按 protobuf 发出 slot_id / dish_id / count', async () => {
    const { service, calls, types } = await createService({
        RecycleDish: {
            type: 'RestaurantRecycleDishReply',
            reply: () => ({ slot: { slot_id: 2, dish_id: 1901001, remaining: 7, capacity: 10, unlocked: true } }),
        },
    });
    const result = await service.recycleRestaurantDish('2', 1901001, '3');
    assert.deepEqual(calls.map(c => c.method), ['RecycleDish']);
    assert.equal(calls[0].svc, RECIPE_SERVICE);
    const request = types.RestaurantRecycleDishRequest.decode(calls[0].payload);
    assert.equal(String(request.slot_id), '2');
    assert.equal(String(request.dish_id), '1901001');
    assert.equal(Number(request.count), 3);
    assert.equal(String(result.slot?.slot_id), '2');
    assert.equal(String(result.slot?.dish_id), '1901001');
});

test('领工资：employmentIds 传非数组不再静默领全部', async () => {
    const { service, calls } = await createService({});
    for (const bad of ['all', 123, { a: 1 }, true]) {
        await assert.rejects(
            () => service.claimRestaurantWage(bad),
            /employmentIds 必须是数组/,
            `employmentIds=${JSON.stringify(bad)} 应被拒绝`,
        );
    }
    assert.deepEqual(calls, []);
});

test('领工资：不传参仍表示领全部（employment_ids 为空）', async () => {
    const { service, calls, types } = await createService({
        ClaimWage: {
            type: 'RestaurantClaimWageResponse',
            reply: () => ({ employment_ids: [77], wage: { id: 80041, count: 1 } }),
        },
    });
    const result = await service.claimRestaurantWage();
    assert.deepEqual(calls.map(c => c.method), ['ClaimWage']);
    assert.equal(calls[0].svc, STAFF_SERVICE);
    const request = types.RestaurantClaimWageRequest.decode(calls[0].payload);
    assert.deepEqual(request.employment_ids.map(String), []);
    assert.deepEqual(result.claimed, []);
});

test('查看可学菜：缺 hostGid / hostGid=0 直接 400，不切场景也不发 RPC', async () => {
    const { service, calls } = await createService({});
    await assert.rejects(() => service.getRestaurantStudyCandidates(undefined), /查看可学菜需要 hostGid/);
    await assert.rejects(() => service.getRestaurantStudyCandidates(''), /查看可学菜需要 hostGid/);
    await assert.rejects(() => service.getRestaurantStudyCandidates('0'), /查看可学菜需要 hostGid/);
    assert.deepEqual(calls, []);
});
