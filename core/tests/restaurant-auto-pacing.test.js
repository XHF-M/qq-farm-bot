const assert = require('node:assert/strict');
const test = require('node:test');

// 餐厅自动巡查的节流与日志去重口径（2026-12-30，F-01 顺手收口）：
//   1. claimWage 也是真 RPC，之前它后面没有 sleep，紧接着的研发/加速会贴着它连发；
//      现在每一步真 RPC 之后都占一格 RESTAURANT_STEP_SPACER_MS(900ms)。
//   2. skip() 的「一天只记一次」之前用 toISOString()（UTC），北京时间 08:00 就翻页；
//      现在用本地日期，跨过北京时间零点才重置。

const { createRestaurantAutomation } = require('../dist/services/restaurant/auto');

function makeHarness(snapshot, overrides = {}) {
    const calls = [];
    const logs = [];
    const sleeps = [];
    const fail = new Set(overrides.fail || []);
    const track = (name) => async () => {
        calls.push(name);
        if (fail.has(name)) throw new Error(`${name} failed`);
        return { ok: true };
    };
    const automation = createRestaurantAutomation({
        getSnapshot: async () => snapshot,
        processOrders: track('processOrders'),
        restockAll: track('restockAll'),
        cleanTrash: track('cleanTrash'),
        claimWage: track('claimWage'),
        claimOffline: track('claimOffline'),
        log: (module, message, meta) => logs.push({ module, message, meta }),
        sleep: async (ms) => { sleeps.push(ms); },
    });
    return { automation, calls, logs, sleeps };
}

test('餐厅自动化：领工资成功后同样占一格 900ms 限速', async () => {
    const { automation, calls, sleeps } = makeHarness({ created: true, staffCount: 1, unclaimedWage: '300' });
    await automation.run({ claimWage: true });
    assert.deepEqual(calls, ['claimWage']);
    assert.deepEqual(sleeps, [900]);
});

test('餐厅自动化：没有可领工资时跳过，不发 RPC 也不占限速位', async () => {
    const { automation, calls, sleeps, logs } = makeHarness({ created: true, staffCount: 1, unclaimedWage: '0' });
    await automation.run({ claimWage: true });
    assert.deepEqual(calls, []);
    assert.deepEqual(sleeps, []);
    assert.ok(logs.some(row => row.meta?.result === 'skip' && row.meta?.action === '领工资'));
});

test('餐厅自动化：同一跳过原因当天只记一条，跨天（本地日期变化）再记一条', async () => {
    const first = makeHarness({ created: true, staffCount: 0, trashCount: 0 });
    await first.automation.run({ claimWage: true });
    await first.automation.run({ claimWage: true });
    const skipLogs = () => first.logs.filter(row => row.meta?.result === 'skip' && row.meta?.action === '领工资');
    assert.equal(skipLogs().length, 1);

    // 伪造「本地日期已翻页」：skip 的去重键必须带本地日期，且不能是 UTC 生成的那串。
    const realDate = global.Date;
    const shifted = new realDate(Date.now() + 24 * 60 * 60 * 1000);
    global.Date = class extends realDate {
        constructor(...args) {
            super(...(args.length ? args : [shifted.getTime()]));
        }
    };
    try {
        await first.automation.run({ claimWage: true });
    } finally {
        global.Date = realDate;
    }
    assert.equal(skipLogs().length, 2);
});

test('餐厅自动化：同一天内 UTC 与本地日期不同的时段不会重复记 skip', async () => {
    const { automation, logs } = makeHarness({ created: true, staffCount: 0 });
    const realDate = global.Date;
    // 北京时间 2026-12-30 01:00 = UTC 2026-12-29 17:00：UTC 日期比本地少一天，
    // 旧实现会在本地跨 UTC 零点（北京 08:00）时把「当天已记过」判成新的一天。
    const localMorning = new realDate(2026, 11, 30, 1, 0, 0).getTime();
    const localNoon = new realDate(2026, 11, 30, 12, 0, 0).getTime();
    const fake = (ms) => class extends realDate {
        constructor(...args) {
            super(...(args.length ? args : [ms]));
        }
    };
    try {
        global.Date = fake(localMorning);
        await automation.run({ claimWage: true });
        global.Date = fake(localNoon);
        await automation.run({ claimWage: true });
    } finally {
        global.Date = realDate;
    }
    const skips = logs.filter(row => row.meta?.result === 'skip' && row.meta?.action === '领工资');
    assert.equal(skips.length, 1);
});
