const test = require('node:test');
const assert = require('node:assert/strict');
const { buildLandDetail } = require('../dist/services/farm/land-analysis');
const { getActivityCropByPlantId, getActivityCropBySeedId, getActivityCropName, getActivityCropImage } = require('../dist/config/activity-crops');
const {
    getItemById,
    getItemImageById,
    getFruitName,
    getPlantName,
    getPlantNameBySeedId,
    getMutantDisplayPlantId,
    getAllSeeds,
} = require('../dist/config/gameConfig');

test('activity crop override maps 红薯 by plant id and seed id', () => {
    assert.equal(getActivityCropName(1020307), '红薯');
    assert.equal(getActivityCropImage(1020307), '/game-config/seed_images_named/seed_images/1020307.png');
    assert.equal(getActivityCropByPlantId(1020307).seedId, 20307);
    assert.equal(getActivityCropBySeedId(20307).name, '红薯');
    assert.equal(getActivityCropByPlantId(0), undefined);
    assert.equal(getActivityCropByPlantId(20307), undefined);
});

test('land detail falls back to the activity crop name and image', () => {
    const land = {
        id: 1,
        unlocked: true,
        level: 1,
        max_level: 5,
        land_size: 1,
        plant: {
            id: 1020307,
            name: '',
            season: 1,
            phases: [
                { phase: 2, phase_id: 3, begin_time: 1000, dry_time: 0, weeds_time: 0, insect_time: 0 },
            ],
        },
    };
    const detail = buildLandDetail(land, { nowSec: 1000 + 3600 });
    assert.equal(detail.plantId, 1020307);
    assert.equal(detail.plantName, '红薯');
    assert.equal(detail.seedId, 20307);
    assert.equal(detail.seedImage, '/game-config/seed_images_named/seed_images/20307.png');
});

test('known crops keep their original name and image', () => {
    const land = {
        id: 2,
        unlocked: true,
        level: 1,
        max_level: 5,
        land_size: 1,
        plant: {
            id: 1020306,
            name: '',
            season: 1,
            phases: [
                { phase: 2, phase_id: 3, begin_time: 1000, dry_time: 0, weeds_time: 0, insect_time: 0 },
            ],
        },
    };
    const detail = buildLandDetail(land, { nowSec: 1000 + 3600 });
    assert.equal(detail.plantName, '芹菜');
    assert.equal(detail.seedId, 20306);
    assert.equal(detail.seedImage, '/game-config/seed_images_named/seed_images/20306.png');
});

test('activity items resolve name, type and image instead of 物品40307', () => {
    const seed = getItemById(20307);
    assert.equal(seed.name, '红薯种子');
    assert.equal(seed.type, 5);
    assert.equal(getItemImageById(20307), '/game-config/seed_images_named/seed_images/20307.png');

    const fruit = getItemById(40307);
    assert.equal(fruit.name, '红薯');
    assert.equal(fruit.type, 6);
    assert.equal(getItemImageById(40307), '/game-config/seed_images_named/seed_images/40307.png');

    const golden = getItemById(1040307);
    assert.equal(golden.name, '黄金·红薯');
    assert.equal(golden.type, 17);
    assert.equal(getItemImageById(1040307), '/game-config/seed_images_named/seed_images/1040307.png');

    // 名称查不到时仍保留原有兜底，不能把未知道具变成“存在”
    assert.equal(getItemById(999999), undefined);
    assert.equal(getItemImageById(999999), '');
});

test('activity crop names cascade to seed, fruit and golden variant', () => {
    assert.equal(getPlantNameBySeedId(20307), '红薯');
    assert.equal(getFruitName(40307), '红薯');
    assert.equal(getPlantName(1020307), '红薯');
    assert.equal(getPlantName(1120307), '黄金·红薯');
    assert.equal(getMutantDisplayPlantId(1020307, [5]), 1120307);
    assert.equal(getMutantDisplayPlantId(1020307, []), 1020307);
});

test('activity crop merged into the official table shows up in the seed pool', () => {
    // 红薯已并入官方 Plant.json（与上游 bc7f235c 对齐），EventPlants 不再重复登记，
    // 所以它现在是常驻作物，getAllSeeds() 应当包含它。
    assert.equal(getAllSeeds().some(seed => seed.seedId === 20307), true);
});

// 2026-12-18：红薯/森野甜橙/森野红柚的种子·果实·解锁卡贴图曾被批量同步成
// 「南瓜金币/元宝」等错图——名称对、图不符，背包里最直观。基准取自官方同款
// （上游 muyuewang/main），锁定 md5 防止配置同步再次带回错图。
test('activity crop artwork matches the official images, not the misplaced pumpkin art', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const crypto = require('node:crypto');
    const imageDir = path.join(__dirname, '..', 'src', 'gameConfig', 'seed_images_named', 'seed_images');
    const expectedMd5 = {
        20307: '89398db2545988dbce69098e1e10612e',   // 红薯种子 / 果实
        40307: '89398db2545988dbce69098e1e10612e',
        1020307: 'd67e6d94b6f571188fa5748fcf25a081', // 红薯解锁卡
        1040307: '811e843dc6702f2e42660ac1768a029d', // 黄金·红薯
        20527: 'd8081548b041905f80890261d2f5f3e2',   // 森野甜橙
        40527: 'd8081548b041905f80890261d2f5f3e2',
        1020527: 'd8081548b041905f80890261d2f5f3e2',
        20528: 'e6978d621cb961abe7220c5e7ab0a306',   // 森野红柚
        40528: 'e6978d621cb961abe7220c5e7ab0a306',
        1020528: 'e6978d621cb961abe7220c5e7ab0a306',
    };
    for (const [id, md5] of Object.entries(expectedMd5)) {
        const file = path.join(imageDir, `${id}.png`);
        assert.ok(fs.existsSync(file), `缺少贴图 ${id}.png`);
        assert.equal(crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex'), md5, `${id}.png 贴图不符（可能是错图回流）`);
    }
});
