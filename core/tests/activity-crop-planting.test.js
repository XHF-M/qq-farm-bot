const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * 活动作物（红薯）参与自动种植的回归锁。
 *
 * 背景：getBagSeeds() 用 `getPlantBySeedId(seedId)` 过滤背包物品，
 * 红薯种子 20307 不在 Plant.json 里，会被静默丢弃，自动种植永远看不到它。
 * 这里用假 BagReply 替换网络层，跑真实的 getBagSeeds 逻辑（不连账号）。
 */

const path = require('node:path');
const CORE = path.resolve(__dirname, '..');

const proto = require(path.join(CORE, 'dist/utils/proto'));
const gameConfig = require(path.join(CORE, 'dist/config/gameConfig'));

test('activity seed is plantable: official Plant entry covers 红薯', () => {
    // 2026-11-30 起红薯/黄金·红薯已并入官方 Plant.json（与上游 bc7f235c 对齐），
    // 走的是官方全量字段，不再是 EventPlants 合成的简版。
    const plant = gameConfig.getPlantBySeedId(20307);
    assert.ok(plant, '红薯应有 Plant 条目');
    assert.equal(plant.name, '红薯');
    assert.equal(plant.seed_id, 20307);
    assert.equal(plant.fruit.id, 40307);
    // 官方主表用 size 留空表示单格（全表 302/325 都是这样），
    // 布局侧统一按 Math.max(1, size || 1) 兜底，见 planting.ts 的 getPlantSizeBySeedId。
    assert.ok(plant.size == null || Number(plant.size) >= 1, 'size 只能是空或 >= 1');
    assert.equal(plant.land_level_need, 1);
    assert.equal(plant.exp, 1440);
    assert.ok(String(plant.grow_phases).includes('种子:8640'), '应有完整生长阶段');
    assert.equal(gameConfig.getPlantGrowTime(1020307), 43200, '生长总时长应为 12 小时');
    assert.equal(gameConfig.getPlantGrowPhases(1020307).length, 6);
    assert.equal(gameConfig.isActivitySeed(20307), true);
    assert.equal(gameConfig.isActivitySeed(20002), false);
});

test('activity seed merged into the official Plant table, single source of truth', () => {
    // 上游 bc7f235c 起，红薯与黄金·红薯已并入官方 Plant.json，EventPlants.json 不再重复登记。
    // 因此 getAllSeeds() 会包含红薯（它已是常驻作物），而活动表里不应再有同 id 条目。
    const seeds = gameConfig.getAllSeeds();
    assert.ok(seeds.some(seed => seed.seedId === 20307), '红薯已进官方主表，应出现在种子池');

    const eventPlants = require(path.join(CORE, 'src/gameConfig/EventPlants.json'));
    assert.equal(eventPlants.some(p => p.id === 1020307), false, 'EventPlants 不应重复登记已入主表的作物');
    assert.equal(eventPlants.some(p => p.seed_id === 20307), false);
});

test('getBagSeeds picks up 红薯种子 and ignores fruits', async () => {
    await proto.loadProto();
    const { types } = proto;
    assert.ok(types.BagReply, 'BagReply 协议应可用');

    const fakeItems = [
        { id: 20307, count: 5, uid: 9001 },   // 红薯种子
        { id: 20002, count: 12, uid: 9002 },  // 白萝卜种子
        { id: 40307, count: 68, uid: 9003 },  // 红薯果实：不能当种子
        { id: 1040307, count: 7, uid: 9004 }, // 黄金·红薯果实：不能当种子
        { id: 20017, count: 24, uid: 6084 },  // 黑布林种子（面板实测 UID 6084）
        { id: 40017, count: 3, uid: 6085 },   // 黑布林果实：不能当种子
    ];
    const body = types.BagReply.encode(types.BagReply.create({ item_bag: { items: fakeItems } })).finish();

    // warehouse 用解构赋值拿 sendMsgAsync，必须在它 require 之前替换模块导出
    const netPath = require.resolve(path.join(CORE, 'dist/utils/network'));
    const net = require(netPath);
    const originalSend = net.sendMsgAsync;
    net.sendMsgAsync = async () => ({ body });

    try {
        const warehouse = require(path.join(CORE, 'dist/services/warehouse'));
        const seeds = await warehouse.getBagSeeds();
        const byId = new Map(seeds.map(s => [Number(s.seedId), s]));

        assert.ok(byId.has(20307), `背包应识别出红薯种子，实际: ${[...byId.keys()].join(',')}`);
        assert.equal(byId.get(20307).name, '红薯');
        assert.equal(byId.get(20307).count, 5);
        assert.ok(Number(byId.get(20307).plantSize) >= 1);

        assert.ok(byId.has(20002), '普通种子不受影响');
        assert.equal(byId.has(40307), false, '果实不能被当成种子');
        assert.equal(byId.has(1040307), false, '超变果实不能被当成种子');

        const qingmei = byId.get(20017);
        assert.ok(qingmei, `背包应识别出黑布林种子，实际: ${[...byId.keys()].join(',')}`);
        assert.equal(qingmei.name, '黑布林');
        assert.equal(qingmei.count, 24);
        assert.ok(Number(qingmei.plantSize) >= 1);
        assert.equal(byId.has(40017), false, '黑布林果实不能被当成种子');
    } finally {
        net.sendMsgAsync = originalSend;
    }
});

test('getAvailableSeeds exposes activity seed as a non-purchasable option', async () => {
    // 设置页「优先种植种子」的数据源就是 /api/seeds。活动种子买不到，
    // 但必须能在这里被选中，才能借背包优先顺序把它排到最前。
    const apiPath = require.resolve(path.join(CORE, 'dist/services/farm/api'));
    const api = require(apiPath);
    const originalGetShopInfo = api.getShopInfo;

    api.getShopInfo = async () => ({
        goods_list: [
            { id: 2001, item_id: 20002, price: 100, item_count: 1, unlocked: true, conds: [{ type: 1, param: 1 }], limit_count: 0, bought_num: 0 },
            { id: 2002, item_id: 20306, price: 200, item_count: 1, unlocked: true, conds: [{ type: 1, param: 3 }], limit_count: 0, bought_num: 0 },
        ],
    });

    try {
        const planting = require(path.join(CORE, 'dist/services/farm/planting'));
        const list = await planting.getAvailableSeeds(true);
        const ids = list.map(item => Number(item.seedId));
        assert.ok(ids.includes(20307), `商店种子列表应附带活动种子，实际: ${ids.join(',')}`);

        const activity = list.find(item => Number(item.seedId) === 20307);
        assert.equal(activity.name, '红薯');
        assert.equal(activity.purchasable, false, '必须标记为不可购买，避免前端误下单');
        assert.equal(activity.goodsId, 0);
        assert.equal(activity.price, null);
        assert.equal(activity.locked, false);
        assert.equal(activity.soldOut, false);

        // 活动种子固定排在商店种子之后，不抢默认选项（红薯 + 黑布林）
        assert.ok(ids.includes(20307) && ids.includes(20017));
        assert.equal(list.filter(item => item.purchasable === false).length, 2, '两个活动种子都不可购买');
        assert.equal(list.filter(item => item.purchasable !== false).length, 2, '商店种子数量不受影响');
    } finally {
        api.getShopInfo = originalGetShopInfo;
    }
});

test('explicit priority puts 红薯种子 first in bag planting order', () => {
    const planting = require(path.join(CORE, 'dist/services/farm/planting'));
    const bag = [
        { seedId: 20002, name: '白萝卜', count: 12, requiredLevel: 1, plantSize: 1 },
        { seedId: 20307, name: '红薯', count: 5, requiredLevel: 0, plantSize: 1 },
        { seedId: 20306, name: '芹菜', count: 3, requiredLevel: 3, plantSize: 1 },
    ];

    const explicit = planting.sortBagSeedsForPlanting(bag, [20307, 20306, 20002]);
    assert.deepEqual(explicit.map(seed => seed.seedId), [20307, 20306, 20002]);

    // 没配优先级时活动种子仍然排在普通种子之前（活动有期限，留着会作废）
    const auto = planting.sortBagSeedsForPlanting(bag, []);
    assert.equal(auto[0].seedId, 20307);
});

// ---- 琼酿换万金：黑布林种子 20017（2026-12-19 适配） ----

test('qingmei seed 20017 resolves through official Plant/ItemInfo tables', () => {
    const plant = gameConfig.getPlantBySeedId(20017);
    assert.ok(plant, '黑布林种子应能解析出作物配置（背包自动种植依赖此判断）');
    assert.equal(plant.id, 1020017);
    assert.equal(plant.name, '黑布林');
    assert.equal(plant.seed_id, 20017);
    assert.equal(plant.fruit.id, 40017);
    assert.equal(plant.land_level_need, 1);
    assert.equal(gameConfig.getPlantGrowTime(1020017), 43200, '黑布林生长总时长 12 小时');
    assert.equal(gameConfig.getPlantGrowPhases(1020017).length, 6);

    const seed = gameConfig.getItemById(20017);
    assert.equal(seed.name, '黑布林种子');
    assert.equal(seed.type, 5);
    const fruit = gameConfig.getItemById(40017);
    assert.equal(fruit.name, '黑布林');
    assert.equal(fruit.type, 6);
});

test('qingmei seed 20017 is flagged as an activity seed and exposed as non-purchasable option', async () => {
    assert.equal(gameConfig.isActivitySeed(20017), true, '活动种子应在背包排序里排最前');
    assert.ok(gameConfig.getAllSeeds().some(seed => seed.seedId === 20017), '已在官方主表，应进种子池');

    const apiPath = require.resolve(path.join(CORE, 'dist/services/farm/api'));
    const api = require(apiPath);
    const originalGetShopInfo = api.getShopInfo;
    api.getShopInfo = async () => ({ goods_list: [] });
    try {
        const planting = require(path.join(CORE, 'dist/services/farm/planting'));
        const list = await planting.getAvailableSeeds(true);
        // 主表已含 20017，getAvailableSeeds 会走 getAllSeeds 兜底路径
        const entry = list.find(item => Number(item.seedId) === 20017);
        assert.ok(entry, `可选种子列表应能选中黑布林，实际: ${list.map(i => i.seedId).join(',')}`);
        assert.equal(entry.goodsId, 0);
        assert.equal(entry.price, null);
        assert.equal(entry.locked, false);
    } finally {
        api.getShopInfo = originalGetShopInfo;
    }
});

test('qingmei seed/fruit/plant images resolve to upstream png files', () => {
    const fs = require('node:fs');
    for (const id of [20017, 40017, 1020017]) {
        const url = gameConfig.getItemImageById(id);
        assert.equal(url, `/game-config/seed_images_named/seed_images/${id}.png`, `id=${id} 应命中同名贴图`);
        const file = path.join(CORE, 'src/gameConfig/seed_images_named/seed_images', `${id}.png`);
        assert.ok(fs.existsSync(file), `${id}.png 应存在于仓库`);
    }
});
