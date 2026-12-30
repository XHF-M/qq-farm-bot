const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');

const express = require('express');
const { getRestaurantLevels, computeGrid } = require('../dist/controllers/admin/restaurant-levels.js');
const { mountRestaurantRoutes } = require('../dist/controllers/admin/restaurant-routes.js');

/**
 * F-51 的 controller 级用例：直接调 DTO 构造器断言形状，再走真实 HTTP 验鉴权与 { ok, data } 回包。
 * 重点锁住「web F-46 要用的字段一次给全」：栅格参数、zone 房间矩形、朝向、家具几何。
 */

const TOKEN = 'test-token';
let server;
let base;

function makeCtx() {
    return {
        tokens: new Set([TOKEN]),
        provider: {
            getAccounts: () => ({ accounts: [{ id: '1', name: '测试号' }] }),
            resolveAccountId: x => x,
        },
    };
}

before(async () => {
    const app = express();
    app.use(express.json());
    mountRestaurantRoutes(app, makeCtx());
    server = await new Promise((resolve) => {
        const instance = app.listen(0, () => resolve(instance));
    });
    base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
    if (server) server.close();
});

function getLevels({ token = TOKEN, accountId = '1' } = {}) {
    return fetch(`${base}/api/restaurant/levels`, {
        headers: {
            ...(token ? { 'x-admin-token': token } : {}),
            ...(accountId ? { 'x-account-id': accountId } : {}),
        },
    });
}

test('栅格：默认 12×12（cols=rows=14）下 tw=32 / th=16，2:1 等距与投影参数齐全', () => {
    const grid = computeGrid(14, 14);
    assert.equal(grid.tileWidth, 32);
    assert.equal(grid.tileHeight, 16);
    assert.equal(grid.wallHeight, 102);
    assert.equal(grid.mid, 17);
    assert.equal(grid.centerX, 500);
    assert.equal(grid.centerY, 409);

    const dto = getRestaurantLevels();
    assert.equal(dto.grid.stageWidth, 1000);
    assert.equal(dto.grid.stageHeight, 700);
    assert.equal(dto.grid.minFloorCoord, 3);
    assert.equal(dto.grid.defaultCols, 14);
    assert.equal(dto.grid.defaultRows, 14);
    assert.equal(dto.grid.maxCols, 26);
    assert.equal(dto.grid.maxRows, 26);
    assert.equal(dto.grid.tileWidthMax, 32);
    assert.equal(dto.grid.wallSliceRatio, 102 / 32);
    assert.match(dto.grid.projectHint, /centerX \+ \(x - y\) \* tileWidth/);
    assert.equal(dto.floor.cols, 14);
    assert.equal(dto.floor.rows, 14);
});

test('朝向只有 1..4 四档（不是 0..9，也不是角度）', () => {
    const dto = getRestaurantLevels();
    assert.deepEqual(dto.directions.map(d => d.code), [1, 2, 3, 4]);
    assert.deepEqual(dto.directions.map(d => d.name), ['右上', '右下', '左下', '左上']);
    assert.deepEqual(dto.directions.map(d => d.arrow), ['↗', '↘', '↙', '↖']);
});

test('zone：7 条全覆盖，104 街区不可编辑、没有房间矩形', () => {
    const dto = getRestaurantLevels();
    assert.equal(dto.zones.length, 7);
    const byId = Object.fromEntries(dto.zones.map(z => [z.id, z]));
    assert.deepEqual(Object.keys(byId).sort(), ['101', '102', '103', '104', '105', '106', '107']);

    // 101 厨房 x3..5 y5..rows
    assert.deepEqual(byId['101'].bounds, { xMin: 3, xMax: 5, yMin: 5, yMax: 14 });
    // 102 大厅 x7..cols y3..rows
    assert.deepEqual(byId['102'].bounds, { xMin: 7, xMax: 14, yMin: 3, yMax: 14 });
    // 103 出餐区 x6..6 y3..rows（一列）
    assert.deepEqual(byId['103'].bounds, { xMin: 6, xMax: 6, yMin: 3, yMax: 14 });
    // 105 东北墙 y=2 一行
    assert.deepEqual(byId['105'].bounds, { xMin: 3, xMax: 14, yMin: 2, yMax: 2 });
    // 106 西北墙 x=2 一列
    assert.deepEqual(byId['106'].bounds, { xMin: 2, xMax: 2, yMin: 3, yMax: 14 });
    // 107 学艺区 x3..5 y3..4
    assert.deepEqual(byId['107'].bounds, { xMin: 3, xMax: 5, yMin: 3, yMax: 4 });

    assert.equal(byId['104'].editable, false);
    assert.equal(byId['104'].bounds, null);
    assert.equal(byId['104'].boundsRule, null);

    // dirMask 取自上游 ZONE_RULES：105=5（只允许 1/3）、106=10（只允许 2/4）
    assert.equal(byId['105'].dirMask, 5);
    assert.deepEqual(byId['105'].allowedDirections, [1, 3]);
    assert.equal(byId['106'].dirMask, 10);
    assert.deepEqual(byId['106'].allowedDirections, [2, 4]);
    assert.deepEqual(byId['101'].allowedDirections, [1, 2, 3, 4]);

    // 可编辑区都带 boundsRule，网格变大时前端能自己重算（102 的 xMax 贴 cols）
    assert.deepEqual(byId['102'].boundsRule, { xMin: 7, xMax: 'cols', yMin: 3, yMax: 'rows' });
    assert.deepEqual(byId['101'].allowedFurnitureTypes, [2, 4, 8, 9]);
});

test('家具几何：72 条全覆盖，占格/朝向/可拖/层级/皮肤归基 id 都在', () => {
    const dto = getRestaurantLevels();
    assert.equal(dto.furniture.length, 72);
    const byId = Object.fromEntries(dto.furniture.map(f => [f.id, f]));
    assert.equal(byId['18010001'].furnitureType, '桌椅');

    // 桌椅 18010001 官方占格 1×2、默认右下(2)：dir=2/4 时宽高互换
    const table = byId['18010001'].geometry;
    assert.equal(table.gridWidth, 1);
    assert.equal(table.gridHeight, 2);
    assert.equal(table.defaultDirection, 2);
    assert.deepEqual(table.gridSizeByDirection['1'], { width: 1, height: 2 });
    assert.deepEqual(table.gridSizeByDirection['2'], { width: 2, height: 1 });
    assert.deepEqual(table.gridSizeByDirection['3'], { width: 1, height: 2 });
    assert.deepEqual(table.gridSizeByDirection['4'], { width: 2, height: 1 });
    assert.equal(table.source, 'config');

    // 地毯 18080010 官方 2×1、默认左上(4)、掩码 9 只允许 1/4
    const carpet = byId['18080010'].geometry;
    assert.equal(carpet.gridWidth, 2);
    assert.equal(carpet.gridHeight, 1);
    assert.equal(carpet.defaultDirection, 4);
    assert.deepEqual(carpet.allowedDirections, [1, 4]);
    assert.deepEqual(carpet.gridSizeByDirection['1'], { width: 2, height: 1 });
    assert.deepEqual(carpet.gridSizeByDirection['4'], { width: 1, height: 2 });

    // 18110001 招牌：上游自相矛盾，只标记不篡改
    assert.equal(byId['18110001'].geometry.defaultDirectionAllowed, false);

    for (const item of dto.furniture) {
        assert.ok(item.geometry, `${item.id} 缺 geometry`);
        assert.ok(item.geometry.gridWidth >= 1 && item.geometry.gridHeight >= 1);
        assert.ok([1, 2, 3, 4].includes(item.geometry.defaultDirection));
        assert.ok(item.geometry.allowedDirections.length > 0);
        assert.equal(typeof item.geometry.canDrag, 'boolean');
        assert.ok(item.geometry.placeLayer >= 1);
    }
});

test('sources 带出处行号，DTO 幂等（同一次构建复用）', () => {
    const a = getRestaurantLevels();
    const b = getRestaurantLevels();
    assert.equal(a, b);
    assert.match(a.sources.zoneBounds, /RestaurantDecorRoom\.vue:578-596/);
    assert.match(a.sources.zoneRules, /RestaurantDecorRoom\.vue:100-131/);
    assert.match(a.sources.grid, /RestaurantDecorRoom\.vue:283-334/);
    assert.match(a.sources.directions, /RestaurantDecorRoom\.vue:133-144/);
});

test('GET /api/restaurant/levels：带 token + account 回 { ok, data }，字段齐全', async () => {
    const res = await getLevels();
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    const data = json.data;
    assert.equal(data.zones.length, 7);
    assert.equal(data.furniture.length, 72);
    assert.equal(data.directions.length, 4);
    assert.equal(data.grid.tileWidth, 32);
    assert.equal(data.floor.cols, 14);
    assert.deepEqual(data.zones.find(z => z.id === '105').bounds, { xMin: 3, xMax: 14, yMin: 2, yMax: 2 });
});

test('鉴权：无 token 401，缺 x-account-id 400（走既有 API 错误契约）', async () => {
    const noToken = await getLevels({ token: '' });
    assert.equal(noToken.status, 401);
    assert.equal((await noToken.json()).ok, false);

    const noAccount = await getLevels({ accountId: '' });
    assert.equal(noAccount.status, 400);
    const json = await noAccount.json();
    assert.equal(json.ok, false);
    assert.equal(json.code, 'MISSING_ACCOUNT_ID');
});
