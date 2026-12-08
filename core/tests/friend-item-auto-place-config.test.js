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

test('自动投放：getter 把字符串白名单归一化为数字，杜绝 Set.has 类型不匹配', () => {
    // 2026-12-08 线上 15 次 no_item 的根因：DTO 的 itemId 是字符串，
    // toNum 对字符串原样返回 → usableIds 是字符串集合，与数字白名单 Set.has 严格匹配必然 false。
    const cfg = store.getFriendItemAutoPlaceConfig('__test_string_ids__');
    assert.deepEqual(cfg.gids, []);
    assert.deepEqual(cfg.itemIds, []);

    const snapshot = store.applyConfigSnapshot({
        friendItemAutoPlaceGids: ['1246388440', 111],
        friendItemAutoPlaceItemIds: ['6011', '6012', 6001],
    }, { accountId: '__test_string_ids__', persist: false });
    assert.deepEqual(snapshot.friendItemAutoPlaceGids, [1246388440, 111]);
    assert.deepEqual(snapshot.friendItemAutoPlaceItemIds, [6011, 6012, 6001]);

    const normalized = store.getFriendItemAutoPlaceConfig('__test_string_ids__');
    assert.ok(normalized.itemIds.every(id => typeof id === 'number'), 'getter 必须返回数字 id');
    assert.ok(normalized.gids.every(gid => typeof gid === 'number'), 'getter 必须返回数字 gid');
});

test('自动投放：scheduler 必须用 Number() 归一化 DTO 的 itemId（字符串）后再 Set.has', () => {
    // toNum("6011") === "6011"（string），裸用会让 usableIds 变成字符串集合。
    const { toNum } = require('../dist/utils/utils');
    assert.equal(toNum('6011'), '6011');
    const bad = new Set(['6011'].map(id => toNum(id)));
    assert.equal(bad.has(6011), false, '裸 toNum 的字符串集合匹配不上数字，正是线上 no_item 的成因');
    const good = new Set(['6011'].map(id => Number(toNum(id))));
    assert.equal(good.has(6011), true, 'Number() 归一化后才能命中数字白名单');

    // 静态锁住 scheduler 的修复点，防止以后有人改回裸 toNum。
    const src = fs.readFileSync(path.join(__dirname, '../src/services/friend/scheduler.ts'), 'utf8');
    assert.match(src, /\.map\(\(item: any\) => Number\(toNum\(item\?\.itemId\)\)\)/,
        'scheduler 的 usableIds 必须用 Number(toNum(...)) 归一化');
});
