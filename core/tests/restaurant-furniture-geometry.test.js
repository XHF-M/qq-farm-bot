const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const {
    DIRECTION_NAME_TO_CODE,
    baseFurnitureId,
    allowedDirections,
    furnitureGeometry,
    furnitureFootprint,
    furnitureGeometryCount,
    attachFurnitureGeometry,
} = require('../dist/services/restaurant/furniture-geometry.js');

const furnitureRows = require('../src/gameConfig/restaurant/RestaurantFurniture.json');
const catalog = require('../src/activity-data/restaurant-2026122801.json');

// F-52：家具 DTO 补占格与朝向几何（依据上游 1d79f394 model.ts 的 buildFurnitureGeometryMap）。
// 验收口径：
//   1. gameConfig 的 72 条全部进几何索引，且与本仓 catalog.furniture 的 72 条 id 一一对齐。
//   2. default_direction 中文转 1..4；direction_mask 位掩码取值；place_layer 原样。
//   3. grid_size 按 dir=1 定义，dir=2/4 宽高互换。
//   4. 家具 id（8 位）与皮肤 id（12 位）都能查到；配置缺失时给 1×1 兜底并标 source='fallback'。

test('72 条配置全部进几何索引，且与 catalog.furniture 的 id 一一对齐', () => {
    assert.equal(furnitureGeometryCount(), 72);
    assert.equal(furnitureRows.length, 72);
    const catalogIds = catalog.furniture.map((row) => String(row.id));
    assert.equal(catalogIds.length, 72);
    for (const id of catalogIds) {
        const geometry = furnitureGeometry(id);
        assert.equal(geometry.source, 'config', `家具 ${id} 没查到配置几何`);
    }
});

test('中文朝向、朝向掩码、层级与 catalog 原值一致；占格来自 gameConfig', () => {
    for (const row of furnitureRows) {
        const geometry = furnitureGeometry(row.id);
        const meta = catalog.furniture.find((item) => String(item.id) === String(row.id));
        assert.ok(meta, `catalog 里没有家具 ${row.id}`);
        // 中文朝向转码后，DTO 里同时给出数字码与中文名。
        assert.equal(geometry.defaultDirection, DIRECTION_NAME_TO_CODE[row.default_direction]);
        assert.equal(geometry.defaultDirectionName, row.default_direction);
        // 配置里有一条 direction_mask 为 null（18080025 地毯），按「全朝向」兜底。
        assert.equal(geometry.directionMask, row.direction_mask == null ? 15 : row.direction_mask);
        assert.equal(geometry.placeLayer, row.place_layer);
        assert.equal(geometry.gridWidth, row.grid_size.width);
        assert.equal(geometry.gridHeight, row.grid_size.height);
        assert.equal(geometry.canDrag, row.canDrag);
        // 本仓 catalog 的朝向码（字符串或数字）与上游一致，防止两边漂移：
        // catalog 把「无限制」记成 '0'，上游配置记成 null，两者都算全朝向 15。
        const catalogMask = Number(meta.directionMask) || 15;
        assert.equal(geometry.directionMask, catalogMask);
    }
});

test('占格分布与上游一致：1×1 38、2×1 21、2×2 4、1×2 2、3×2 2、3×3 3、4×4 2', () => {
    const counts = new Map();
    for (const row of furnitureRows) {
        const key = `${row.grid_size.width}x${row.grid_size.height}`;
        counts.set(key, (counts.get(key) || 0) + 1);
    }
    assert.deepEqual(Object.fromEntries([...counts.entries()].sort()), {
        '1x1': 38, '1x2': 2, '2x1': 21, '2x2': 4, '3x2': 2, '3x3': 3, '4x4': 2,
    });
});

test('dir=2/4 宽高互换，1/3 保持原占格', () => {
    // 18010001 桌椅：官方 grid_size 1×2（按 dir=1 定义）。
    const geometry = furnitureGeometry(18010001);
    assert.equal(geometry.gridWidth, 1);
    assert.equal(geometry.gridHeight, 2);
    assert.deepEqual(geometry.gridSizeByDirection['1'], { width: 1, height: 2 });
    assert.deepEqual(geometry.gridSizeByDirection['2'], { width: 2, height: 1 });
    assert.deepEqual(geometry.gridSizeByDirection['3'], { width: 1, height: 2 });
    assert.deepEqual(geometry.gridSizeByDirection['4'], { width: 2, height: 1 });
    assert.deepEqual(furnitureFootprint('18010001', 2), { width: 2, height: 1 });
    // 朝向非法时按默认朝向算（这件家具默认右下 = 2，所以是互换后的 2×1）。
    assert.deepEqual(furnitureFootprint('18010001', 9), { width: 2, height: 1 });
    // 3×2 的家具：dir=2 时变成 2×3。
    const wide = furnitureRows.find((row) => row.grid_size.width === 3 && row.grid_size.height === 2);
    assert.deepEqual(furnitureFootprint(wide.id, 1), { width: 3, height: 2 });
    assert.deepEqual(furnitureFootprint(wide.id, 2), { width: 2, height: 3 });
});

test('朝向掩码按位升序取方向；家具数据里没有 5/10（那是 zone 级墙面常量）', () => {
    assert.deepEqual(allowedDirections(15), [1, 2, 3, 4]);
    assert.deepEqual(allowedDirections(5), [1, 3]);
    assert.deepEqual(allowedDirections(10), [2, 4]);
    assert.deepEqual(allowedDirections(1), [1]);
    assert.deepEqual(allowedDirections(3), [1, 2]);
    assert.deepEqual(allowedDirections(6), [2, 3]);
    assert.deepEqual(allowedDirections(9), [1, 4]);
    // 缺失/非法掩码按全朝向处理。
    assert.deepEqual(allowedDirections(null), [1, 2, 3, 4]);
    assert.deepEqual(allowedDirections(0), [1, 2, 3, 4]);
    // 默认朝向照配置原样下发；允许集合与之一致时 defaultDirectionAllowed 必须是 true。
    for (const row of furnitureRows) {
        const geometry = furnitureGeometry(row.id);
        assert.equal(geometry.defaultDirectionAllowed, geometry.allowedDirections.includes(geometry.defaultDirection));
        // 掩码只出现在配置实际取值集合里（1/3/6/9/15），防止数据漂移。
        assert.ok([1, 3, 6, 9, 15].includes(geometry.directionMask), `家具 ${row.id} 掩码 ${geometry.directionMask} 越界`);
    }
});

test('18110001 招牌：默认朝向照配置下发，掩码冲突只标记不篡改', () => {
    const geometry = furnitureGeometry(18110001);
    assert.equal(geometry.defaultDirection, 1); // 右上，上游配置原值
    assert.equal(geometry.defaultDirectionName, '右上');
    assert.equal(geometry.directionMask, 6);
    assert.deepEqual(geometry.allowedDirections, [2, 3]);
    assert.equal(geometry.defaultDirectionAllowed, false);
    // 只有这一条冲突，别把它当成普遍规则。
    const conflicts = furnitureRows.filter((row) => furnitureGeometry(row.id).defaultDirectionAllowed === false);
    assert.deepEqual(conflicts.map((row) => row.id), [18110001]);
});

test('家具 id 与皮肤 id 都能查到同一份几何', () => {
    assert.equal(baseFurnitureId('180100010001'), '18010001');
    const byFurniture = furnitureGeometry('18010001');
    const bySkin = furnitureGeometry('180100010001');
    assert.deepEqual(bySkin, byFurniture);
    assert.equal(bySkin.source, 'config');
});

test('配置缺失时给 1×1 兜底并标出来源，不假定上游兜底表全覆盖', () => {
    const geometry = furnitureGeometry('19999999');
    assert.equal(geometry.source, 'fallback');
    assert.equal(geometry.gridWidth, 1);
    assert.equal(geometry.gridHeight, 1);
    assert.equal(geometry.directionMask, 15);
    assert.deepEqual(geometry.allowedDirections, [1, 2, 3, 4]);
    assert.equal(geometry.canDrag, true);
    assert.deepEqual(geometry.gridSizeByDirection['2'], { width: 1, height: 1 });
    assert.equal(furnitureGeometry(null).source, 'fallback');
});

test('挂几何不覆盖原有字段：catalog 条目保留中文 defaultDirection，几何挂在子对象里', () => {
    const catalogItem = catalog.furniture.find((item) => String(item.id) === '18010001');
    const decorated = attachFurnitureGeometry({ ...catalogItem, skins: [] });
    // 原有扁平的字段全部还在，且中文字段没被数字码覆盖。
    assert.equal(decorated.id, catalogItem.id);
    assert.equal(decorated.defaultDirection, '右下');
    assert.equal(decorated.furnitureType, catalogItem.furnitureType);
    assert.deepEqual(decorated.skins, []);
    // 几何在子对象里，字段名与上游 DTO 对齐。
    assert.equal(decorated.geometry.defaultDirection, DIRECTION_NAME_TO_CODE['右下']);
    assert.equal(decorated.geometry.defaultDirectionName, '右下');
    assert.equal(decorated.geometry.gridWidth, 1);
    assert.equal(decorated.geometry.gridHeight, 2);
    assert.equal(decorated.geometry.source, 'config');
    // 背包聚合行用的是 furnitureId 而不是 id，也要能挂上。
    const inventoryRow = attachFurnitureGeometry({ furnitureId: '18010001', count: 3 });
    assert.equal(inventoryRow.count, 3);
    assert.equal(inventoryRow.geometry.gridHeight, 2);
    // 皮肤 id（12 位）同样能归到基 id。
    assert.equal(attachFurnitureGeometry({ furnitureId: '180100010003' }).geometry.gridHeight, 2);
});

test('几何模块只依赖数据，不读运行时路径（打包后也能拿到）', () => {
    const jsonPath = path.join(__dirname, '../src/gameConfig/restaurant/RestaurantFurniture.json');
    assert.equal(require(jsonPath).length, 72);
});
