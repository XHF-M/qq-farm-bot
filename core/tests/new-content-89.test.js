'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const {
    getPlantBySeedId,
    getPlantByFruitId,
    getPlantGrowTime,
    getItemById,
    getItemImageById,
    getIllustratedTypeByParam,
    getIllustratedSortByParam,
    getSeedImageBySeedId,
} = require('../dist/config/gameConfig');
const { TSDK_BUILDS, TSDK_VERSION, TSDK_SHA256 } = require('../dist/utils/tsdk-runtime');

const ROOT = path.resolve(__dirname, '../..');
const readJson = relative => JSON.parse(fs.readFileSync(path.join(ROOT, relative), 'utf8'));
const exists = relative => fs.existsSync(path.join(ROOT, relative));
const sha256 = relative => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relative))).digest('hex');

// 本仓库的贴图体系只有 seed_images_named 一套（不引入上游的 plant_images 分阶段图），
// 因此新增作物的图标统一按「物品 id.png」落到 seed_images 下。
const KING_CUBE_ICONS = [
    'core/src/gameConfig/seed_images_named/seed_images/1020533.png',
    'core/src/gameConfig/seed_images_named/seed_images/20533.png',
    'core/src/gameConfig/seed_images_named/seed_images/40533.png',
];

/**
 * 89 版客户端（2026-12-01）静态配置对齐的回归契约：
 * 新作物金魔方、红薯/金魔方图鉴、配套物品与图标、TSDK 升级都要能在运行时被识别。
 */
test('金魔方作物可从种子与果实双向查到，成熟时间 12 小时', () => {
    const plant = getPlantBySeedId(20533);
    assert.ok(plant, '种子 20533 必须能查到金魔方');
    assert.equal(plant.id, 1020533);
    assert.equal(plant.name, '金魔方');
    assert.equal(plant.fruit.id, 40533);
    assert.equal(plant.fruit.count, 10);
    assert.equal(plant.seasons, 1);
    assert.equal(getPlantGrowTime(plant.id), 43200);

    const byFruit = getPlantByFruitId(40533);
    assert.ok(byFruit, '果实 40533 必须能反查到金魔方');
    assert.equal(byFruit.id, 1020533);
});

test('金魔方种子与果实沿用官方等级与售价', () => {
    const seed = getItemById(20533);
    assert.ok(seed);
    assert.equal(seed.name, '金魔方种子');
    assert.equal(seed.type, 5);
    assert.equal(seed.level, 41);
    assert.equal(seed.sells, '1001:2000');
    assert.equal(seed.asset_name, 'Crop_533');

    const fruit = getItemById(40533);
    assert.ok(fruit);
    assert.equal(fruit.name, '金魔方');
    assert.equal(fruit.type, 6);
    assert.equal(fruit.sells, '1005:6');
    assert.equal(fruit.level, 41);
});

test('图鉴补充红薯与金魔方条目，排序号与官方一致', () => {
    assert.equal(getIllustratedTypeByParam(40533), '普通果实');
    assert.equal(getIllustratedSortByParam(40533), 30040);
    assert.equal(getIllustratedTypeByParam(40307), '普通果实');
    assert.equal(getIllustratedSortByParam(40307), 20037);
});

test('金魔方图标可解析到真实文件', () => {
    for (const id of [1020533, 20533, 40533]) {
        assert.equal(getItemImageById(id), `/game-config/seed_images_named/seed_images/${id}.png`);
    }
    assert.equal(getSeedImageBySeedId(20533), '/game-config/seed_images_named/seed_images/20533.png');
    for (const relative of KING_CUBE_ICONS) {
        assert.ok(exists(relative), `${relative} 必须存在`);
    }
});

test('图鉴与物品静态表收录新条目，且不覆盖既有热更条目', () => {
    const illustrated = readJson('core/src/gameConfig/Illustrated.json');
    const illustratedIds = new Set(illustrated.map(row => row.id));
    for (const id of [40307001, 1040307001, 4053301]) {
        assert.ok(illustratedIds.has(id), `图鉴 ${id} 必须已收录`);
    }

    const itemInfo = readJson('core/src/gameConfig/ItemInfo.json');
    const itemIds = new Set(itemInfo.map(row => row.id));
    for (const id of [2165, 101627, 20533, 40533, 204013]) {
        assert.ok(itemIds.has(id), `物品 ${id} 必须已收录`);
    }

    // 蜜薯条目以最新官方配置为准（97 版已更新活动归属与描述），不被旧占位条目回退。
    const sweetPotato = itemInfo.find(row => row.id === 1032);
    assert.ok(sweetPotato);
    assert.match(sweetPotato.desc, /蜜薯/);
    assert.equal(sweetPotato.activity_id, 2026110708);
});

test('12/04 补齐图标后按各自 id 直出，未命中仍返回空串走占位图', () => {
    // 历史口径：101627 福气金豆礼包曾与 100013 新春种子包共用官方图标而降级复用；
    // 2165 金魔方头像框、204013 七彩花弦曾缺图返回空串。
    // 12/04 上游补齐了这三个 seed_images 图标，随稀有商店/新作物一并合入，
    // 现在三者都按自身 id 直出，不再降级、不再缺图。
    assert.equal(getItemImageById(101627), '/game-config/seed_images_named/seed_images/101627.png');
    assert.equal(getItemImageById(2165), '/game-config/seed_images_named/seed_images/2165.png');
    assert.equal(getItemImageById(204013), '/game-config/seed_images_named/seed_images/204013.png');
    // 真正的缺口仍需显式可见：未命中返回空串，前端 @error 占位图兜底，不崩。
    assert.equal(getItemImageById(99999999), '');

    const gift = getItemById(101627);
    assert.equal(gift.name, '福气金豆礼包');
    assert.equal(gift.type, 11);
    const frame = getItemById(2165);
    assert.equal(frame.name, '金魔方头像框');
    assert.equal(frame.rarity, 3);
});

test('TSDK 升级到 1.18.2.25 版：两端各自独立构建，常量与二进制一致', () => {
    const runtimeSource = fs.readFileSync(path.join(ROOT, 'core/src/utils/tsdk-runtime.ts'), 'utf8');
    assert.match(runtimeSource, /'v3\.9\.0\.1797585980'/);
    assert.equal(TSDK_VERSION, 'v3.9.0.1797585980');
    assert.equal(TSDK_BUILDS.qq.sha256, TSDK_SHA256);
    assert.equal(TSDK_BUILDS.wx.version, 'v3.9.0.1797585237');
    assert.notEqual(TSDK_BUILDS.qq.file, TSDK_BUILDS.wx.file);
    assert.notEqual(TSDK_BUILDS.qq.sha256, TSDK_BUILDS.wx.sha256);

    // 线上实际加载的两个文件必须与常量逐字节一致。
    assert.equal(sha256(`core/src/utils/${TSDK_BUILDS.qq.file}`), TSDK_BUILDS.qq.sha256);
    assert.equal(sha256(`core/src/utils/${TSDK_BUILDS.wx.file}`), TSDK_BUILDS.wx.sha256);

    // 版本化副本用于单独回退：QQ 与微信各留一份，内容与主文件相同。
    assert.equal(sha256('core/src/utils/tsdk-v3.9.0.1797585980.wasm'), TSDK_BUILDS.qq.sha256);
    assert.equal(sha256('core/src/utils/tsdk-v3.9.0.1797585237.wasm'), TSDK_BUILDS.wx.sha256);
});
