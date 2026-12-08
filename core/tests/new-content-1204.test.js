const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..', '..');
const CONFIG = path.join(ROOT, 'core/src/gameConfig');
const ICONS = path.join(CONFIG, 'seed_images_named/seed_images');
const load = name => JSON.parse(fs.readFileSync(path.join(CONFIG, name), 'utf8'));

// 12/04 新增：10 个普通作物 + 10 个黄金变种。
// [作物 id, 名称, 种子 id, 果实 id]
const NEW_CROPS = [
    [1020441, '红豆', 20441, 40441],
    [1021159, '花椒', 21159, 41159],
    [1021394, '绿萼梅', 21394, 41394],
    [1021467, '腊梅花', 21467, 41467],
    [1022990, '儿菜', 22990, 42990],
    [1026024, '木芙蓉', 26024, 46024],
    [1026086, '鹤望兰', 26086, 46086],
    [1029007, '珙桐', 29007, 49007],
    [1029010, '蒙顶山茶', 29010, 49010],
    [1029011, '川芎', 29011, 49011],
];
// [黄金作物 id, 名称, 黄金果实 id]
const GOLD_CROPS = [
    [1120441, '黄金·红豆', 1040441],
    [1121159, '黄金·花椒', 1041159],
    [1121394, '黄金·绿萼梅', 1041394],
    [1121467, '黄金·腊梅花', 1041467],
    [1122990, '黄金·儿菜', 1042990],
    [1126024, '黄金·木芙蓉', 1046024],
    [1126086, '黄金·鹤望兰', 1046086],
    [1129007, '黄金·珙桐', 1049007],
    [1129010, '黄金·蒙顶山茶', 1049010],
    [1129011, '黄金·川芎', 1049011],
];

function assertPng(id) {
    const file = path.join(ICONS, `${id}.png`);
    assert.ok(fs.existsSync(file), `缺少图标 seed_images/${id}.png`);
    const body = fs.readFileSync(file);
    assert.ok(body.length > 100, `图标为空 seed_images/${id}.png`);
    assert.deepEqual([...body.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `不是 PNG ${id}.png`);
}

test('Plant.json 含 10 个新作物与 10 个黄金变种，字段完整', () => {
    const byId = new Map(load('Plant.json').map(item => [item.id, item]));
    for (const [id, name, seed, fruit] of NEW_CROPS) {
        const plant = byId.get(id);
        assert.ok(plant, `缺少作物 ${id} ${name}`);
        assert.equal(plant.name, name);
        assert.equal(plant.seed_id, seed);
        assert.equal(plant.fruit.id, fruit);
    }
    for (const [id, name, goldFruit] of GOLD_CROPS) {
        const plant = byId.get(id);
        assert.ok(plant, `缺少黄金变种 ${id}`);
        assert.equal(plant.name, name);
        assert.equal(plant.fruit.id, goldFruit);
        assert.equal(plant.fruit.count, 10, '黄金变种果实产量应为 10');
    }
});

test('ItemInfo.json 覆盖新增作物的种子/果实/黄金果实及稀有商品物品', () => {
    // 注意：作物 id（102xxxx）与黄金作物 id（112xxxx）是 Plant.json 主键，不是物品 id，
    // ItemInfo 里只有种子 / 果实 / 黄金果实这类可进背包的物品。
    const ids = new Set(load('ItemInfo.json').map(item => item.id));
    for (const [pid, , seed, fruit] of NEW_CROPS) {
        assert.ok(ids.has(seed), `ItemInfo 缺种子 ${seed}（作物 ${pid}）`);
        assert.ok(ids.has(fruit), `ItemInfo 缺果实 ${fruit}（作物 ${pid}）`);
    }
    for (const [, , goldFruit] of GOLD_CROPS)
        assert.ok(ids.has(goldFruit), `ItemInfo 缺黄金果实 ${goldFruit}`);
    const rareGoods = load('Goods.json').filter(goods => String(goods.item_id).startsWith('8010'));
    for (const goods of rareGoods)
        assert.ok(ids.has(goods.item_id), `ItemInfo 缺稀有商品物品 ${goods.item_id}`);
});

test('Illustrated.json 新增 20 条图鉴（普通果实 + 黄金果实）', () => {
    const params = new Set(load('Illustrated.json').map(item => item.param));
    for (const [, , , fruit] of NEW_CROPS)
        assert.ok(params.has(fruit), `图鉴缺普通果实 ${fruit}`);
    for (const [, , goldFruit] of GOLD_CROPS)
        assert.ok(params.has(goldFruit), `图鉴缺黄金果实 ${goldFruit}`);
});

test('Goods.json 新增 10 条稀有商品，币种为金币/钻石且引用物品可解析', () => {
    const rare = load('Goods.json').filter(goods => String(goods.item_id).startsWith('8010'));
    assert.equal(rare.length, 10, '应有 10 条稀有商品');
    const gold = rare.filter(goods => goods.price_id === 1001);
    const diamond = rare.filter(goods => goods.price_id === 1004);
    assert.equal(gold.length, 5, '金币档 5 条');
    assert.equal(diamond.length, 5, '钻石档 5 条');
    for (const goods of rare) {
        assert.ok(goods.item_count > 0);
        assert.ok(goods.price_count > 0);
    }
});

test('新作物/黄金变种/稀有商品图标全部落盘且为非空 PNG', () => {
    for (const [pid, , seed, fruit] of NEW_CROPS) {
        for (const id of [pid, seed, fruit]) assertPng(id);
        assertPng(Number(`112${String(pid).slice(-4)}`)); // 黄金作物
        assertPng(Number(`104${String(fruit).slice(-4)}`)); // 黄金果实
    }
    for (const goods of load('Goods.json').filter(item => String(item.item_id).startsWith('8010')))
        assertPng(goods.item_id);
});

test('贴图维持本地单套 seed_images 体系，不引入上游 plant_images 分阶段图', () => {
    assert.ok(fs.existsSync(ICONS), 'seed_images 目录应存在');
    assert.ok(!fs.existsSync(path.join(CONFIG, 'plant_images')), '不应引入 plant_images 分阶段图体系');
    const gameConfig = fs.readFileSync(path.join(ROOT, 'core/src/config/gameConfig.ts'), 'utf8');
    assert.doesNotMatch(gameConfig, /plant_images|goldPlantPhaseImageMap/);
});
