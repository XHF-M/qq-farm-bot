const assert = require('node:assert/strict');
const test = require('node:test');

const { createRestaurantAutomation } = require('../dist/services/restaurant/auto');
const share = require('../dist/services/restaurant/share');

/**
 * 餐厅每日分享（F-16）回归锁：
 *   share_id=204 / Share.share_type=201 / 奖励 80041:1，真机抓包用的 doc_id 是 3005
 *   （tools/capture-20261230/README.md 第③节，帧 #233 `08cc0120bd17`）。
 *   ShareService 是全局服务，不切场景，所以自动化把它排在第一件事做掉，
 *   且失败只记日志、绝不能挡住后面的补货/结算等步骤。
 */

test('餐厅每日分享：share_id 与 doc_id 用真机抓包的口径', () => {
    assert.equal(share.SHARE_ID, 204);
    // 3001–3007 都在 ShareDoc 的 201 文案里，但真机上报用的是 3005，默认值别退回 3001。
    assert.equal(share.DEFAULT_DOC_ID, 3005);
});

function makeHarness(snapshot, options = {}) {
    const calls = [];
    const logs = [];
    const fail = new Set(options.fail || []);
    const track = (name, result = { ok: true }) => async () => {
        calls.push(name);
        if (fail.has(name)) throw new Error(`${name} failed`);
        return typeof result === 'function' ? result() : result;
    };
    const automation = createRestaurantAutomation({
        getSnapshot: async () => snapshot,
        processOrders: track('processOrders'),
        restockAll: track('restockAll'),
        cleanTrash: track('cleanTrash'),
        claimWage: track('claimWage'),
        claimOffline: track('claimOffline'),
        dailyShareState: () => options.dailyShareState,
        claimDailyShare: track('claimDailyShare', options.claimResult || {
            skipped: false,
            reported: true,
            rewards: [{ id: '80041', name: '餐厅外卖', count: '1' }],
        }),
        log: (module, message, meta) => logs.push({ module, message, meta }),
        sleep: async () => {},
    });
    return { automation, calls, logs };
}

test('餐厅每日分享：没领过就领，日志带上真实奖励', async () => {
    const { automation, calls, logs } = makeHarness(
        { created: true, readyOrderCount: 0, trashCount: 0, staffCount: 0 },
        { dailyShareState: { claimed: false, shared: false, shareCount: '0' } },
    );
    await automation.run({ dailyShare: true });
    assert.deepEqual(calls, ['claimDailyShare']);
    const row = logs.find(item => item.message.includes('餐厅自动 每日分享'));
    assert.ok(row, '应该有一条成功日志');
    assert.match(row.message, /餐厅外卖×1/);
    assert.equal(row.meta.reported, true);
});

test('餐厅每日分享：今天已领就跳过，不发 RPC', async () => {
    const { automation, calls, logs } = makeHarness(
        { created: true, readyOrderCount: 0, trashCount: 0, staffCount: 0 },
        { dailyShareState: { claimed: true, shared: true, shareCount: '2' } },
    );
    await automation.run({ dailyShare: true });
    assert.deepEqual(calls, []);
    assert.ok(logs.some(item => item.message.includes('今日餐厅分享礼包已领取')));
});

test('餐厅每日分享：服务层返回 skipped 时按跳过记，不算成功', async () => {
    const { automation, calls, logs } = makeHarness(
        { created: true, readyOrderCount: 0, trashCount: 0, staffCount: 0 },
        {
            dailyShareState: null,
            claimResult: { skipped: true, reason: '今日餐厅分享礼包已领取' },
        },
    );
    await automation.run({ dailyShare: true });
    assert.deepEqual(calls, ['claimDailyShare']);
    assert.ok(logs.some(item => item.message.includes('餐厅自动跳过 每日分享')));
});

test('餐厅每日分享：失败只记日志，后面的补货照常执行', async () => {
    const { automation, calls, logs } = makeHarness(
        { created: true, readyOrderCount: 0, trashCount: 0, staffCount: 0, restockSlotCount: 2 },
        { dailyShareState: null, fail: ['claimDailyShare'] },
    );
    await automation.run({ dailyShare: true, restock: true });
    // 分享失败不能短路后续步骤
    assert.deepEqual(calls, ['claimDailyShare', 'restockAll']);
    assert.ok(logs.some(item => item.message.includes('餐厅自动 每日分享 失败')));
});

test('餐厅每日分享：开关关着就完全不动', async () => {
    const { automation, calls } = makeHarness(
        { created: true, readyOrderCount: 0, trashCount: 0, staffCount: 0 },
        { dailyShareState: { claimed: false } },
    );
    await automation.run({ dailyShare: false, restock: false });
    assert.deepEqual(calls, []);
});
