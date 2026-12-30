const assert = require('node:assert/strict');
const test = require('node:test');

const {
    createRestaurantClaimPass,
    hasClaimableTaskNotify,
    claimPassFlags,
    RESTAURANT_TASK_NOTIFY_DELAY_MS,
} = require('../dist/services/restaurant/auto-claim.js');
const { RESTAURANT_CLAIM_PASS_MIN_INTERVAL_MS, RESTAURANT_CLAIM_FLAG_KEYS } = require('../dist/services/restaurant/auto.js');
const { createRestaurantAutomation } = require('../dist/services/restaurant/auto.js');

// F-39：餐厅通知补领调度（依据上游 39a7a279）。验收口径：
//   1. 服务端推「有任务可领」只排一轮补领，多条通知合并；没有可领任务的进度通知不排。
//   2. 补领轮只带领取类 flags + claimsOnly，走 background 班次与 restaurant.claim 互斥任务。
//   3. 两次补领至少隔 60s，且补领轮进行中不再排。
//   4. 只开「花」的动作（补货/研发等）时通知不触发补领；网关忙时整轮不发请求。

function buildPass(overrides = {}) {
    const calls = { executed: [], exclusive: [], background: 0, logs: [] };
    let automation = overrides.automation || {
        restaurant_auto_task_growth: true,
        restaurant_auto_task_daily: false,
        restaurant_auto_claim_offline: false,
        restaurant_auto_restock: true,
    };
    let clock = 1_000_000;
    let summary = overrides.summary || { claims: 2, failed: 0 };
    const pass = createRestaurantClaimPass({
        execute: async (flags, options) => {
            calls.executed.push({ flags, options });
            if (overrides.execute) return overrides.execute(flags, options);
            return summary;
        },
        getAutomation: () => automation,
        isReady: () => overrides.ready !== false,
        runExclusive: async (name, fn, options) => {
            calls.exclusive.push({ name, options });
            return fn();
        },
        runInBackground: async (fn) => {
            calls.background += 1;
            return fn();
        },
        isGatewayIdle: () => overrides.idle !== false,
        now: () => clock,
        log: (...args) => calls.logs.push(args),
    });
    return {
        pass,
        calls,
        setAutomation: (next) => { automation = next; },
        setSummary: (next) => { summary = next; },
        advance: (ms) => { clock += ms; },
    };
}

function task(overrides = {}) {
    return {
        id: 500001,
        progress: 5,
        total_progress: 5,
        is_unlocked: true,
        is_claimed: false,
        ...overrides,
    };
}

test('只有「已解锁 + 未领取 + 进度满」的任务通知才算有可领内容', () => {
    assert.equal(hasClaimableTaskNotify({ growth_tasks: [task()] }), true);
    assert.equal(hasClaimableTaskNotify({ task_info: { daily_tasks: [task({ id: 600001 })] } }), true);
    // 进度没满（服务端推得最多的就是这种）不排补领轮。
    assert.equal(hasClaimableTaskNotify({ growth_tasks: [task({ progress: 3 })] }), false);
    assert.equal(hasClaimableTaskNotify({ growth_tasks: [task({ is_unlocked: false })] }), false);
    assert.equal(hasClaimableTaskNotify({ growth_tasks: [task({ is_claimed: true })] }), false);
    assert.equal(hasClaimableTaskNotify({ growth_tasks: [task({ total_progress: 0 })] }), false);
    assert.equal(hasClaimableTaskNotify({}), false);
    assert.equal(hasClaimableTaskNotify(null), false);
});

test('补领 flags 只收领取类动作，不含补货/研发/雇佣这类「花」的动作', () => {
    const flags = claimPassFlags({
        restaurant_auto_task_growth: true,
        restaurant_auto_daily_share: true,
        restaurant_auto_claim_offline: true,
        restaurant_auto_process_orders: true,
        restaurant_auto_clean_trash: true,
        restaurant_auto_claim_wage: true,
        restaurant_auto_restock: true,
        restaurant_auto_research: true,
        restaurant_auto_hire: true,
        restaurant_auto_gift_decor: true,
        restaurant_auto_study_dispatch: true,
    });
    assert.deepEqual(Object.keys(flags).sort(), [...RESTAURANT_CLAIM_FLAG_KEYS].sort());
    for (const key of ['restock', 'research', 'hire', 'giftDecor', 'studyDispatch']) {
        assert.equal(key in flags, false, `${key} 不该出现在补领 flags 里`);
    }
});

test('补领轮带 claimsOnly + background 班次 + restaurant.claim 互斥任务', async () => {
    const { pass, calls } = buildPass();
    const result = await pass.runPass();
    assert.deepEqual(result, { claims: 2, failed: 0, skipped: null });
    assert.equal(calls.executed.length, 1);
    assert.deepEqual(calls.executed[0].options, { claimsOnly: true });
    assert.equal(calls.executed[0].flags.claimTasks, true);
    assert.equal(calls.executed[0].flags.restock, undefined);
    assert.equal(calls.background, 1);
    assert.equal(calls.exclusive.length, 1);
    assert.equal(calls.exclusive[0].name, 'restaurant.claim');
    assert.equal(calls.exclusive[0].options.detached, true);
    // 有产出才写一条汇总日志，避免每次通知刷屏。
    assert.equal(calls.logs.length, 1);
    assert.match(String(calls.logs[0][1]), /领取 2 项/);
});

test('只开补货/研发这类动作时，任务通知不触发补领轮', async () => {
    const { pass, calls } = buildPass({
        automation: { restaurant_auto_restock: true, restaurant_auto_research: true },
    });
    assert.equal(pass.hasClaimWork({ restaurant_auto_restock: true }), false);
    assert.equal(pass.schedule(0), false);
    assert.deepEqual(await pass.runPass(), { claims: 0, failed: 0, skipped: 'disabled' });
    assert.equal(calls.executed.length, 0);
});

test('任务通知合并成一轮：先排的时间点不被后来的通知往后推', () => {
    const { pass } = buildPass();
    assert.equal(pass.schedule(RESTAURANT_TASK_NOTIFY_DELAY_MS), true);
    const first = pass.nextRunAt();
    assert.equal(first, pass.nextRunAt());
    // 第二条通知要求更早，补领被提前（取最早的时间点），不会往后推。
    assert.equal(pass.schedule(200), true);
    assert.ok(pass.nextRunAt() < first);
    const earlier = pass.nextRunAt();
    // 第三条通知更晚，维持已排的时间点。
    assert.equal(pass.schedule(900), false);
    assert.equal(pass.nextRunAt(), earlier);
    pass.cleanup();
    assert.equal(pass.nextRunAt(), Infinity);
});

test('两次补领之间至少隔 60s', async () => {
    const { pass, calls, advance } = buildPass();
    await pass.runPass();
    assert.equal(calls.executed.length, 1);
    const lastAt = pass.lastPassAt();
    assert.ok(lastAt > 0);
    // 刚跑完，通知又来：只能排到 lastPassAt + 60s。
    assert.equal(pass.schedule(RESTAURANT_TASK_NOTIFY_DELAY_MS), true);
    assert.equal(pass.nextRunAt(), lastAt + RESTAURANT_CLAIM_PASS_MIN_INTERVAL_MS);
    // 已排到 60s 闸口之后的新通知：闸口前不会被提前，仍等那一次。
    advance(RESTAURANT_CLAIM_PASS_MIN_INTERVAL_MS);
    assert.equal(pass.schedule(RESTAURANT_TASK_NOTIFY_DELAY_MS), false);
    assert.equal(pass.nextRunAt(), lastAt + RESTAURANT_CLAIM_PASS_MIN_INTERVAL_MS);
    pass.cleanup();
});

test('补领轮进行中不再排新的一轮（同账号互斥）', async () => {
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    const { pass, calls } = buildPass({
        execute: async () => {
            await gate;
            return { claims: 1, failed: 0 };
        },
    });
    const running = pass.runPass();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(pass.schedule(0), false);
    assert.deepEqual(await pass.runPass(), { claims: 0, failed: 0, skipped: 'running' });
    release();
    assert.deepEqual(await running, { claims: 1, failed: 0, skipped: null });
    assert.equal(calls.executed.length, 1);
});

test('网关繁忙时整轮不发请求，只记一条 skip', async () => {
    const { pass, calls } = buildPass({ idle: false });
    assert.deepEqual(await pass.runPass(), { claims: 0, failed: 0, skipped: 'gateway-busy' });
    assert.equal(calls.executed.length, 0);
    assert.equal(calls.logs.length, 1);
    const meta = calls.logs[0][2];
    assert.equal(meta.result, 'skip');
    assert.equal(meta.reason, 'gateway-busy');
});

test('未登录时不排补领轮', async () => {
    const { pass } = buildPass({ ready: false });
    assert.equal(pass.schedule(0), false);
    assert.deepEqual(await pass.runPass(), { claims: 0, failed: 0, skipped: 'not-ready' });
});

test('定时触发的补领轮真的执行一次', async () => {
    const { pass, calls } = buildPass();
    assert.equal(pass.schedule(0), true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(calls.executed.length, 1);
    assert.equal(pass.nextRunAt(), Infinity);
    pass.cleanup();
});

// ---------- auto.ts 的 claimsOnly 模式 ----------

function buildAutomation(overrides = {}) {
    const calls = { snapshot: 0, steps: [], logs: [] };
    const snapshot = {
        created: true,
        hasOfflineSettlement: false,
        readyOrderCount: 0,
        trashCount: 0,
        staffCount: 0,
        unclaimedWage: 0,
        ...overrides.snapshot,
    };
    const automation = createRestaurantAutomation({
        getSnapshot: async () => {
            calls.snapshot += 1;
            if (overrides.snapshotError) throw overrides.snapshotError;
            return snapshot;
        },
        placeOrders: async () => { calls.steps.push('placeOrders'); return {}; },
        processOrders: async () => { calls.steps.push('processOrders'); return {}; },
        restockAll: async () => { calls.steps.push('restockAll'); return {}; },
        cleanTrash: async () => { calls.steps.push('cleanTrash'); return {}; },
        claimWage: async () => { calls.steps.push('claimWage'); return {}; },
        claimOffline: async () => { calls.steps.push('claimOffline'); return {}; },
        dailyShareState: () => ({ shared: false }),
        claimDailyShare: async () => { calls.steps.push('claimDailyShare'); return {}; },
        claimTasks: async () => {
            calls.steps.push('claimTasks');
            if (overrides.claimTasksError) throw overrides.claimTasksError;
            return overrides.claimTasks || { growth: 1, daily: 0, skipped: false };
        },
        sleep: async () => {},
        log: (...args) => calls.logs.push(args),
    });
    return { automation, calls };
}

test('claimsOnly 只跑领取类动作，补货/雇佣/研发/上架/偷学一律不碰', async () => {
    const { automation, calls } = buildAutomation();
    const summary = await automation.run({
        claimTasks: true,
        dailyShare: true,
        claimOffline: true,
        processOrders: true,
        cleanTrash: true,
        claimWage: true,
        restock: true,
        research: true,
        listDish: true,
        hire: true,
        giftDecor: true,
        seatCustomers: true,
        studyDispatch: true,
    }, { claimsOnly: true });
    // 顺序跟 auto.ts 的步骤序一致（每日分享在任务之前）；补货/雇佣等一个都不该出现。
    assert.deepEqual(calls.steps, ['claimDailyShare', 'claimTasks']);
    assert.equal(summary.failed, 0);
    // 任务 1 项 + 每日分享 1 项
    assert.equal(summary.claims, 2);
});

test('只开餐厅任务领取时，补领轮不发餐厅快照读请求', async () => {
    const { automation, calls } = buildAutomation();
    const summary = await automation.run({ claimTasks: true }, { claimsOnly: true });
    assert.equal(calls.snapshot, 0, '没有需要快照的领取动作就不该读快照');
    assert.deepEqual(calls.steps, ['claimTasks']);
    assert.equal(summary.claims, 1);
});

test('开了需要快照的领取动作（离线收益/结算/垃圾/工资）才读一次快照', async () => {
    const { automation, calls } = buildAutomation({
        snapshot: { hasOfflineSettlement: true, readyOrderCount: 3, trashCount: 2, staffCount: 1, unclaimedWage: 100 },
    });
    const summary = await automation.run({
        claimOffline: true, processOrders: true, cleanTrash: true, claimWage: true,
    }, { claimsOnly: true });
    assert.equal(calls.snapshot, 1);
    // 领离线收益走 ProcessOrders 入账，会把到点订单一起结掉，所以 processOrders 这一步按设计跳过。
    assert.deepEqual(calls.steps, ['claimOffline', 'cleanTrash', 'claimWage']);
    assert.equal(summary.claims, 3);
    assert.equal(summary.failed, 0);
});

test('补领轮里网关让路不算失败，真实错误才算', async () => {
    const yielded = buildAutomation({
        claimTasksError: Object.assign(new Error('请求已让路：网关繁忙'), { name: 'GatewayBusyError' }),
    });
    const yieldedSummary = await yielded.automation.run({ claimTasks: true }, { claimsOnly: true });
    assert.deepEqual(yieldedSummary, { claims: 0, failed: 0 });
    assert.ok(yielded.calls.logs.some((entry) => entry[2] && entry[2].result === 'skip'));

    const failed = buildAutomation({ claimTasksError: new Error('请求超时: ClaimTaskReward stage=pending') });
    const failedSummary = await failed.automation.run({ claimTasks: true }, { claimsOnly: true });
    assert.deepEqual(failedSummary, { claims: 0, failed: 1 });
    assert.ok(failed.calls.logs.some((entry) => entry[2] && entry[2].result === 'fail'));
});
