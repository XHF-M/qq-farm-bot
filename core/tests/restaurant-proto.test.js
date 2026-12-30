const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

// 餐厅（常驻玩法，2026-12-28）协议回归锁。
// 字段号来自 100 包（wx5306c5978fdb76e4 1.19.0.2_20261228）game.js 里内嵌的 protobuf 静态代码，
// 反解脚本见 .capture/dump-restaurant-proto.cjs，wire 交叉验证见 .capture/verify-proto-tags.cjs。

async function loadRoot() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/restaurantpb.proto'),
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/shoppb.proto'),
    ], { keepCase: true });
    return root;
}

test('restaurantpb.proto 加载后 7 个服务都在，方法数与客户端一致', async () => {
    const root = await loadRoot();
    const ns = root.lookup('gamepb.restaurantpb');
    const services = Object.keys(ns.nested || {}).filter(name => name.endsWith('Service'));
    assert.deepEqual(services.sort(), [
        'RestaurantBuildService',
        'RestaurantOrderService',
        'RestaurantRecipeService',
        'RestaurantService',
        'RestaurantSocialService',
        'RestaurantStaffService',
        'RestaurantStudyService',
    ]);
    const methodCount = services.reduce((sum, name) => sum + Object.keys(ns.lookup(name).methods).length, 0);
    // 57 个 RPC：Service 5 / Recipe 12 / Build 13 / Staff 11 / Social 6 / Study 9 / Order 1
    assert.equal(methodCount, 57);
});

test('餐厅关键 message 字段号与类型锁死（改动即破）', async () => {
    const root = await loadRoot();
    const pick = (name) => {
        const type = root.lookupType(`gamepb.restaurantpb.${name}`);
        return Object.fromEntries(Object.entries(type.fields).map(([key, field]) => [key, [field.id, field.type]]));
    };

    assert.deepEqual(pick('RestockDishRequest'), {
        slot: [1, 'RestockDishSlot'],
        all: [2, 'Empty'],
    });
    assert.deepEqual(pick('ReplaceDishRequest'), {
        slot_id: [1, 'int64'],
        dish_id: [2, 'int64'],
    });
    assert.deepEqual(pick('RecycleDishRequest'), {
        slot_id: [1, 'int64'],
        dish_id: [2, 'int64'],
        count: [3, 'int64'],
    });
    assert.deepEqual(pick('ClaimWageRequest'), {
        employment_ids: [1, 'int64'],
    });
    // 菜谱进度容器是 map<dish_id, RecipeProgress>
    const overview = root.lookupType('gamepb.restaurantpb.RecipeProgressOverview');
    assert.equal(overview.fields.recipes.id, 3);
    assert.equal(overview.fields.recipes.keyType, 'int64');
    assert.equal(overview.fields.recipes.type, 'RecipeProgress');
    assert.equal(overview.fields.cuisine_changes_used.id, 2);
});

test('餐厅请求编码与 client 静态 encode 的 wire tag 对齐', async () => {
    const root = await loadRoot();
    const hex = (name, payload) => {
        const type = root.lookupType(`gamepb.restaurantpb.${name}`);
        const message = type.fromObject(payload || {});
        return Buffer.from(type.encode(message).finish()).toString('hex');
    };

    // GetRestaurantRequest 是空 message，线上就是 0 字节 body
    assert.equal(hex('GetRestaurantRequest'), '');
    assert.equal(hex('ProcessOrdersRequest'), '');
    assert.equal(hex('CleanTrashRequest'), '');

    // RestockDish all=true -> field 2 wire 2 -> tag 0x12 + len 0
    assert.equal(hex('RestockDishRequest', { all: {} }), '1200');
    // RestockDish 指定槽位 slot_id=3 -> field 1 wire 2 -> 0a 02 08 03
    assert.equal(hex('RestockDishRequest', { slot: { slot_id: 3 } }), '0a020803');
    // ReplaceDish slot_id=1 dish_id=2 -> 08 01 10 02
    assert.equal(hex('ReplaceDishRequest', { slot_id: 1, dish_id: 2 }), '08011002');
});
