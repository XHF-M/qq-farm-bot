const assert = require('node:assert/strict');
const test = require('node:test');

const { refreshStatusNextChecks } = require('../dist/runtime/runtime-state');

const baseStatus = {
    connection: { connected: true },
    nextChecks: {
        farmRemainSec: 60,
        farmRemainMs: 60_000,
        farmTotalSec: 120,
        farmTotalMs: 120_000,
        farmNextRunAt: 1_060_000,
        friendRemainSec: 300,
        friendRemainMs: 300_000,
        friendTotalSec: 300,
        friendTotalMs: 300_000,
        friendNextRunAt: 1_300_000,
        helpRemainSec: -1,
        helpRemainMs: -1,
        helpDisabled: true,
        stealRemainSec: 300,
        stealRemainMs: 300_000,
        stealDisabled: false,
    },
};

test('refreshStatusNextChecks 按当前时刻重算剩余时间，不原地修改缓存对象', () => {
    const refreshed = refreshStatusNextChecks(baseStatus, 1_002_600);
    assert.equal(refreshed.nextChecks.farmRemainMs, 57_400);
    assert.equal(refreshed.nextChecks.farmRemainSec, 58);
    assert.equal(refreshed.nextChecks.farmTotalSec, 120);
    assert.equal(refreshed.nextChecks.friendRemainMs, 297_400);
    assert.equal(refreshed.nextChecks.friendRemainSec, 298);
    assert.equal(refreshed.nextChecks.helpRemainSec, -1);
    assert.equal(refreshed.nextChecks.helpRemainMs, -1);
    assert.equal(refreshed.nextChecks.stealRemainSec, 298);
    assert.equal(refreshed.nextChecks.stealRemainMs, 297_400);
    // 原始缓存对象不得被原地修改
    assert.equal(baseStatus.nextChecks.farmRemainSec, 60);
});

test('离线或缺少 nextRunAt 时不篡改 nextChecks', () => {
    const offline = { ...baseStatus, connection: { connected: false } };
    assert.strictEqual(refreshStatusNextChecks(offline, 1_050_000), offline);

    const legacy = {
        connection: { connected: true },
        nextChecks: { farmRemainSec: 60, friendRemainSec: 300 },
    };
    assert.strictEqual(refreshStatusNextChecks(legacy, 1_050_000), legacy);
});
