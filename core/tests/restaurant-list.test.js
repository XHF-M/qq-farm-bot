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
 * @param {Array}  options.slots        服务端回的已解锁槽位 [{ slot_id, slot_type, dish_id, remaining? }]
 * @param {object} options.recipes      菜谱进度 map：dish_id -> recipe_state（2=已学会）
 */
async function createService({ level = 20, slots = [], recipes = {} } = {}) {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const replaced = [];
    const restocked = [];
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
                                remaining: slot.remaining !== undefined ? slot.remaining : (slot.dish_id ? 10 : 0),
                                capacity: 100,
                            })),
                            side_slot: slots.filter(slot => Number(slot.slot_type) === 2).map(slot => ({
                                slot_id: slot.slot_id,
                                unlocked: true,
                                slot_type: 2,
                                dish_id: slot.dish_id || 0,
                                remaining: slot.remaining !== undefined ? slot.remaining : (slot.dish_id ? 10 : 0),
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
        if (method === 'RestockDish') {
            const request = types.RestaurantRestockDishRequest.decode(payload);
            const slotId = String(request.slot?.slot_id ?? '');
            restocked.push(slotId);
            return {
                body: encode(types, 'RestaurantRestockDishReply', {
                    slots: [{
                        slot_id: request.slot?.slot_id,
                        unlocked: true,
                        slot_type: 1,
                        dish_id: request.slot?.dish_id,
                        remaining: 100,
                        capacity: 100,
                    }],
                    costs: [],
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
    return { service, replaced, restocked };
}

test('自动上架：没有空槽位时用更高级的新菜替换最弱且已售罄的槽位', async () => {
    // slot1 广式萝卜糕 Lv11（卖 94）、slot2 鼎湖上素 Lv15（卖 134）；新学会 1903009 姜汁撞奶 Lv17。
    // 两槽旧菜都已售罄（remaining=0），可以替换。
    const { service, replaced } = await createService({
        level: 20,
        slots: [
            { slot_id: 1, slot_type: 1, dish_id: 1903006, remaining: 0 },
            { slot_id: 2, slot_type: 1, dish_id: 1903008, remaining: 0 },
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

test('自动上架：库存护栏——旧菜还有库存时不替换，等售完再换', async () => {
    // slot1 广式萝卜糕 Lv11 还剩 5 份（未售罄）；新学会 1903009 姜汁撞奶 Lv17 更强，但本轮不能顶掉旧菜。
    const { service, replaced } = await createService({
        level: 20,
        slots: [
            { slot_id: 1, slot_type: 1, dish_id: 1903006, remaining: 5 },
            { slot_id: 2, slot_type: 1, dish_id: 1903008, remaining: 10 },
        ],
        recipes: { 1903006: 2, 1903008: 2, 1903009: 2 },
    });

    const result = await service.autoListRestaurantDish();

    assert.equal(result.skipped, true);
    assert.equal(result.waitingForSellout, true);
    assert.match(String(result.reason), /还没售完/);
    assert.match(String(result.reason), /剩 5 份/);
    assert.deepEqual(replaced, [], '有库存的槽位不替换，避免丢旧菜库存');
});

test('自动上架：库存护栏——有售罄的弱槽就换它，不动有库存的槽', async () => {
    // slot1 鼎湖上素 Lv15 还有库存；slot2 广式萝卜糕 Lv11 已售罄 → 换最弱且售罄的 slot2。
    const { service, replaced } = await createService({
        level: 20,
        slots: [
            { slot_id: 1, slot_type: 1, dish_id: 1903008, remaining: 10 },
            { slot_id: 2, slot_type: 1, dish_id: 1903006, remaining: 0 },
        ],
        recipes: { 1903006: 2, 1903008: 2, 1903009: 2 },
    });

    const result = await service.autoListRestaurantDish();

    assert.equal(result.skipped, false);
    assert.equal(result.dishId, '1903009');
    assert.equal(result.slotId, '2', '有售罄槽时只换售罄的那个');
    assert.deepEqual(replaced, [{ slotId: '2', dishId: '1903009' }]);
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

// ---------- 策略换菜（二期） ----------
// 口径：每类只换售价最低的槽（空槽/已售罄槽，有库存等售完）；按策略从已学会未上架的菜里挑最优。
// 1903006 广式萝卜糕 Lv11 卖 94；1903008 鼎湖上素 Lv15 卖 134；1903009 姜汁撞奶 Lv17。

test('策略换菜：按等级策略把更强的已学会菜换到售价最低的已售罄槽', async () => {
    const { service, replaced } = await createService({
        level: 20,
        slots: [
            { slot_id: 1, slot_type: 1, dish_id: 1903006, remaining: 0 },
            { slot_id: 2, slot_type: 1, dish_id: 1903008, remaining: 0 },
        ],
        recipes: { 1903006: 2, 1903008: 2, 1903009: 2 },
    });

    const result = await service.autoSelectRestaurantDishes({ strategy: 'level' });

    assert.equal(result.changed, true);
    assert.equal(result.decisions.length, 1);
    assert.equal(result.decisions[0].slotId, '1', '售价最低的槽（卖 94）优先换');
    assert.equal(result.decisions[0].replacementDishId, '1903009');
    assert.deepEqual(replaced, [{ slotId: '1', dishId: '1903009' }]);
});

test('策略换菜：旧菜还有库存时不换，记为等售完', async () => {
    const { service, replaced } = await createService({
        level: 20,
        slots: [
            { slot_id: 1, slot_type: 1, dish_id: 1903006, remaining: 5 },
            { slot_id: 2, slot_type: 1, dish_id: 1903008, remaining: 0 },
        ],
        recipes: { 1903006: 2, 1903008: 2, 1903009: 2 },
    });

    const result = await service.autoSelectRestaurantDishes({ strategy: 'level' });

    assert.equal(result.changed, false);
    assert.deepEqual(replaced, []);
    assert.equal(result.waiting.length, 1);
    assert.equal(result.waiting[0].slotId, '1');
    assert.equal(result.waiting[0].remaining, 5);
    assert.match(String(result.detail), /等旧菜售完再换/);
    assert.match(String(result.detail), /剩 5 份/);
});

test('策略换菜：指定菜品（preferred）不做强度比较，按指定换', async () => {
    const { service, replaced } = await createService({
        level: 20,
        slots: [{ slot_id: 1, slot_type: 1, dish_id: 1903008, remaining: 0 }],
        recipes: { 1903006: 2, 1903008: 2, 1903009: 2 },
    });

    const result = await service.autoSelectRestaurantDishes({
        strategy: 'preferred',
        fallbackStrategy: 'none',
        mainDish: '1903006',
        sideDish: '0',
    });

    assert.equal(result.changed, true);
    assert.equal(result.decisions[0].replacementDishId, '1903006');
    assert.equal(result.decisions[0].reason, '指定菜品');
    assert.deepEqual(replaced, [{ slotId: '1', dishId: '1903006' }]);
});

test('策略换菜：没有已学会未上架的菜时什么都不发', async () => {
    const { service, replaced } = await createService({
        level: 20,
        slots: [{ slot_id: 1, slot_type: 1, dish_id: 1903009, remaining: 0 }],
        recipes: { 1903009: 2 },
    });

    const result = await service.autoSelectRestaurantDishes({ strategy: 'level' });

    assert.equal(result.changed, false);
    assert.deepEqual(result.decisions, []);
    assert.deepEqual(replaced, []);
});

test('策略换菜：等售完的槽位自动补货跳过，其它槽位照常补', async () => {
    const { service, restocked } = await createService({
        level: 20,
        slots: [
            { slot_id: 1, slot_type: 1, dish_id: 1903006, remaining: 5 },
            { slot_id: 2, slot_type: 1, dish_id: 1903008, remaining: 0 },
        ],
        recipes: { 1903006: 2, 1903008: 2, 1903009: 2 },
    });

    // 1903006 还剩 5 份 → 被策略换菜记为「等售完」，不补货；1903008 已售罄 → 正常补货
    const select = await service.autoSelectRestaurantDishes({ strategy: 'level' });
    assert.equal(select.waiting.length, 1);
    assert.equal(select.waiting[0].slotId, '1');

    await service.restockRestaurantDish(undefined, true);
    assert.deepEqual(restocked, ['2'], '等售完换菜的槽位不补货');
});
