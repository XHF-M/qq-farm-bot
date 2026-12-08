const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const store = require('../dist/models/store');

const ACCOUNT_ID = '__test_friend_item_auto_place__';

test('自动投放配置：默认关闭、白名单为空', () => {
    const automation = store.getAutomation(ACCOUNT_ID);
    assert.equal(automation.friend_item_auto_place, false);

    const cfg = store.getFriendItemAutoPlaceConfig(ACCOUNT_ID);
    assert.deepEqual(cfg.gids, []);
    assert.deepEqual(cfg.itemIds, []);
    assert.equal(cfg.intervalMinutes, 30);
});

test('自动投放配置：归一化时过滤非法 gid / 去重 / 夹取间隔', () => {
    // persist:false：只测归一化行为，不写 core/data/account-configs，避免测试之间互相污染。
    const snapshot = store.applyConfigSnapshot({
        automation: { friend_item_auto_place: true },
        friendItemAutoPlaceGids: [123, 0, -1, 123, 456],
        friendItemAutoPlaceItemIds: [6011, 6012, 6011],
        friendItemAutoPlaceIntervalMinutes: 9999,
    }, { accountId: ACCOUNT_ID, persist: false });

    assert.equal(snapshot.automation.friend_item_auto_place, true);
    assert.deepEqual(snapshot.friendItemAutoPlaceGids, [123, 456]);
    assert.deepEqual(snapshot.friendItemAutoPlaceItemIds, [6011, 6012]);
    assert.equal(snapshot.friendItemAutoPlaceIntervalMinutes, 1440);
});

test('自动投放配置：账号之间隔离', () => {
    const other = store.getFriendItemAutoPlaceConfig('__test_other_account__');
    assert.deepEqual(other.gids, []);
    assert.deepEqual(other.itemIds, []);
});

test('自动投放配置：saveSettings 白名单必须透传三个顶层字段', () => {
    // saveSettings 用 copyIfPresent 手写白名单，漏一个字段前端保存就会被静默丢弃（保存后下拉回显为空）。
    const src = fs.readFileSync(path.join(__dirname, '../src/runtime/data-provider.ts'), 'utf8');
    const start = src.indexOf("copyIfPresent('plantingStrategy')");
    const end = src.indexOf('applyConfigSnapshot', start);
    assert.ok(start > 0 && end > start, '未定位到 saveSettings 白名单段');
    const block = src.slice(start, end);
    for (const field of ['friendItemAutoPlaceGids', 'friendItemAutoPlaceItemIds', 'friendItemAutoPlaceIntervalMinutes']) {
        assert.ok(block.includes(`'${field}'`), `saveSettings 白名单漏了 ${field}`);
    }
});

test('自动投放配置：GET /api/settings 必须回传三个顶层字段', () => {
    // GET handler 也是手写字段列表（不走 getConfigSnapshot），漏字段会导致 F5 刷新后回显被默认值清空。
    // 保存侧与读取侧是两处独立白名单，必须同时锁住才算闭环。
    const src = fs.readFileSync(path.join(__dirname, '../src/controllers/admin/account-routes.ts'), 'utf8');
    const start = src.indexOf("app.get('/api/settings'");
    const end = src.indexOf("app.get('/api/settings/default'", start);
    assert.ok(start > 0 && end > start, '未定位到 GET /api/settings handler');
    const block = src.slice(start, end);
    for (const field of ['friendItemAutoPlaceGids', 'friendItemAutoPlaceItemIds', 'friendItemAutoPlaceIntervalMinutes']) {
        assert.ok(block.includes(`${field}:`), `GET /api/settings 漏了 ${field}`);
    }
});
