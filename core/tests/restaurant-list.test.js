const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

// 餐厅「研发完成后自动上架」口径回归锁（2026-12-30）：
//   1. 只挑「已学会且没在任何一个已解锁槽位里」的菜；
//   2. 同类型（主餐/配餐）已解锁槽位优先填空槽位（slotId 小的优先）；
//   3. 没空槽位时，只有新菜解锁等级更高（同等级比卖价）才替换，且只换最弱的那个；
//   4. 每次最多上架一道（一次 ReplaceDish）。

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

function createDeps(types, send) {
    return {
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
            name: String(item?.id ?? ''),
            image: '',
        }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: fn => fn(),
    };
}

function encode(types, typeName, object) {
    const type = types[typeName];
    if (!type) throw new Error(`协议类型缺失: ${typeName}`);
    return Buffer.from(type.encode(type.fromObject(object)).finish());
}

/**
 * @param {object} options
 * @param {number} options.level        餐厅等级（决定哪些槽位已解锁）
 * @param {Array}  options.slots        服务端回的已解锁槽位 [{ slot_id, slot_type, dish_id }]
 * @param {object} options.recipes      菜谱进度 map：dish_id -> recipe_state（2=已学会）
 */
async function createService({ level = 20, slots = [], recipes = {} } = {}) {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const replaced = [];
    const service = createRestaurantService(createDeps(types, async (_service, method, payload) => {
        if (method === 'GetRestaurant') {
            return {
                body: encode(types, 'RestaurantGetRestaurantReply', {
                    restaurant: {
                        status: 2,
                        profile: { name: '测试餐厅', level, exp: 0 },
                        dish_slots: {
                            main_slot: slots.filter(slot => Number(slot.slot_type) === 1).map(slot => ({
                                slot_id: slot.slot_id,
                                unlocked: true,
                                slot_type: 1,
                                dish_id: slot.dish_id || 0,
                                remaining: slot.dish_id ? 10 : 0,
                                capacity: 100,
                            })),
                            side_slot: slots.filter(slot => Number(slot.slot_type) === 2).map(slot => ({
                                slot_id: slot.slot_id,
                                unlocked: true,
                                slot_type: 2,
                                dish_id: slot.dish_id || 0,
                                remaining: slot.dish_id ? 10 : 0,
                                capacity: 100,
                            })),
                        },
                    },
                }),
            };
        }
        if (method === 'GetAllRecipeProgress') {
            const map = {};
            for (const [dishId, state] of Object.entries(recipes)) {
                map[dishId] = { dish_id: dishId, recipe_state: state };
            }
            return {
                body: encode(types, 'RestaurantRecipeProgressOverview', {
                    cuisine_id: 3,
                    recipes: map,
                }),
            };
        }
        if (method === 'ReplaceDish') {
            const request = types.RestaurantReplaceDishRequest.decode(payload);
            const slotId = String(request.slot_id);
            const dishId = String(request.dish_id);
            replaced.push({ slotId, dishId });
            return {
                body: encode(types, 'RestaurantReplaceDishReply', {
                    slot: {
                        slot_id: request.slot_id,
                        unlocked: true,
                        slot_type: slotId === '1' || slotId === '2' || slotId === '3' ? 1 : 2,
                        dish_id: request.dish_id,
                        remaining: 100,
                        capacity: 100,
                    },
                }),
            };
        }
        return { body: Buffer.alloc(0) };
    }));
    return { service, replaced };
}

test('自动上架：没有空槽位时用更高级的新菜替换最弱的同类型槽位', async () => {
    // slot1 广式萝卜糕 Lv11（卖 94）、slot2 鼎湖上素 Lv15（卖 134）；新学会 1903009 姜汁撞奶 Lv17。
    const { service, replaced } = await createService({
        level: 20,
        slots: [
            { slot_id: 1, slot_type: 1, dish_id: 1903006 },
            { slot_id: 2, slot_type: 1, dish_id: 1903008 },
        ],
        recipes: { 1903006: 2, 1903008: 2, 1903009: 2 },
    });

    const result = await service.autoListRestaurantDish();

    assert.equal(result.skipped, false);
    assert.equal(result.dishId, '1903009');
    assert.equal(result.slotId, '1', '两个槽位都被占时挑最弱的一个（Lv11 的 1903006）');
    assert.equal(result.replacedDishId, '1903006');
    assert.deepEqual(replaced, [{ slotId: '1', dishId: '1903009' }]);
});

test('自动上架：有空槽位时优先填空槽，不顶掉已有菜（即使新菜更弱）', async () => {
    // 餐厅 Lv30 解锁 3 号主餐；slot1 是更强的鼎湖上素 Lv15，新学会的是广式萝卜糕 Lv11。
    const { service, replaced } = await createService({
        level: 30,
        slots: [
            { slot_id: 1, slot_type: 1, dish_id: 1903008 },
            { slot_id: 3, slot_type: 1, dish_id: 0 },
        ],
        recipes: { 1903006: 2, 1903008: 2 },
    });

    const result = await service.autoListRestaurantDish();

    assert.equal(result.skipped, false);
    assert.equal(result.dishId, '1903006');
    assert.equal(result.slotId, '3', '有空的 3 号槽位就填空槽，不动 1 号');
    assert.equal(result.replacedDishId, null);
    assert.deepEqual(replaced, [{ slotId: '3', dishId: '1903006' }]);
});

test('自动上架：同类型槽位都被更强的菜占着时不替换，直接 skipped', async () => {
    const { service, replaced } = await createService({
        level: 10,
        slots: [{ slot_id: 1, slot_type: 1, dish_id: 1903009 }],
        recipes: { 1903006: 2, 1903009: 2 },
    });

    const result = await service.autoListRestaurantDish();

    assert.equal(result.skipped, true);
    assert.match(String(result.reason), /更强的菜/);
    assert.deepEqual(replaced, [], '不能拿低级菜把高级菜顶掉');
});

test('自动上架：已学会的菜都已经在槽位上时不发 ReplaceDish', async () => {
    const { service, replaced } = await createService({
        level: 20,
        slots: [{ slot_id: 1, slot_type: 1, dish_id: 1903009 }],
        recipes: { 1903009: 2 },
    });

    const result = await service.autoListRestaurantDish();

    assert.equal(result.skipped, true);
    assert.match(String(result.reason), /没有已学会但未上架/);
    assert.deepEqual(replaced, []);
});

test('自动上架：可指定 dishId 只上架那一道菜', async () => {
    const { service, replaced } = await createService({
        level: 30,
        slots: [
            { slot_id: 1, slot_type: 1, dish_id: 1903008 },
            { slot_id: 2, slot_type: 1, dish_id: 0 },
            { slot_id: 3, slot_type: 1, dish_id: 0 },
        ],
        recipes: { 1903006: 2, 1903009: 2, 1903008: 2 },
    });

    const result = await service.autoListRestaurantDish('1903009');

    assert.equal(result.skipped, false);
    assert.equal(result.dishId, '1903009');
    assert.equal(result.slotId, '2');
    assert.deepEqual(replaced, [{ slotId: '2', dishId: '1903009' }]);
});
