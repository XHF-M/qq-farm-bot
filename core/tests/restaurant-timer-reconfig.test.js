const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const {
    RESTAURANT_FIRST_RUN_DELAY_MS,
} = require('../dist/services/restaurant/auto');

/**
 * W14 回归：core/src/core/worker.ts 的 applyRuntimeConfig 里，餐厅巡查定时器只在
 * 「开关集合变化（restaurantAutoConfigChanged）」或「restaurant_check_minutes /
 * restaurant_check_max_minutes 变化」时重排（worker.ts:1136-1139）。
 *
 * 修之前的 bug：startRestaurantTimer() 无条件调用，它第一句就是 stopRestaurantTimer()，
 * 于是保存任意配置（农场、牧场、好友、餐厅其它键）都会把正在倒数的 restaurant_interval 清掉、
 * restaurantNextCheckAt 重排到 240 秒后，表现为「开关开着但巡查迟迟不跑」。
 *
 * 桩的写法沿用 core/tests/restaurant-queue.test.js：VM 里跑 dist/core/worker.js，
 * require 走 `key => modules[key] || {}`，所以不能给 worker 加新的模块依赖——本文件只喂
 * 已经在用的那些模块名，restaurant/auto 用真实模块（开关判定与首跑延时都按真口径）。
 */
function createWorkerHarness() {
    const tasks = new Map();
    const started = [];
    const cleared = [];
    const noop = () => {};
    let automation = {};
    const scheduler = {
        clear(name) {
            cleared.push(name);
            tasks.delete(name);
        },
        setTimeoutTask(name, ms, fn) {
            started.push({ name, ms });
            tasks.set(name, { kind: 'timeout', ms, fn });
        },
        setIntervalTask(name, ms, fn, options) {
            started.push({ name, ms, options });
            tasks.set(name, { kind: 'interval', ms, fn, options });
        },
    };
    const modules = {
        'node:worker_threads': {},
        '../config/config': { CONFIG: {}, updateRuntimeConfig: noop },
        '../models/store': {
            getAutomation: () => automation,
            applyConfigSnapshot(snapshot) {
                automation = snapshot.automation;
                return snapshot;
            },
        },
        '../services/email': { configureEmailClaim: noop },
        '../services/status': { setRecordGoldExpHook: noop },
        '../services/scheduler': { createScheduler: () => scheduler },
        '../services/rare-shop-auto': require('../dist/services/rare-shop-auto'),
        '../services/mystery-shop-auto': require('../dist/services/mystery-shop-auto'),
        '../services/close-friend-auto': require('../dist/services/close-friend-auto'),
        '../services/snow-wish-auto': require('../dist/services/snow-wish-auto'),
        '../services/restaurant/auto': require('../dist/services/restaurant/auto'),
        '../services/solar-terms-auto': { isSolarTermsAutoEnabled: () => false, solarTermsAutoConfigChanged: () => false },
        '../services/ranch/automation': { getRoutineState: () => ({ nextCheckAt: 0 }) },
        '../services/qingmei-auto': { isQingMeiAutomationEnabled: () => false },
        '../services/travel-auto': { startTravelTimer: noop },
        '../services/pet-care-auto': { startPetCareTimer: noop },
        '../services/farm': { refreshFarmCheckLoop: noop },
        '../services/friend': { refreshFriendCheckLoop: noop },
        '../utils/utils': { setLogHook: noop },
    };
    const filename = path.resolve(__dirname, '../dist/core/worker.js');
    // loginReady 是 worker 的模块级变量（worker.ts:125），append 的脚本在同一作用域里置位。
    const api = vm.runInNewContext(`${fs.readFileSync(filename, 'utf8')}
        ;loginReady = true; ({ configure: applyRuntimeConfig, nextCheckAt: () => restaurantNextCheckAt })`, {
        exports: {},
        process: { env: {}, on: noop, once: noop, send: noop },
        require: key => modules[key] || {},
    }, { filename });
    return { api, tasks, started, cleared };
}

/** 排过几轮 restaurant_first_run（每次 startRestaurantTimer 都会重排一次）。 */
function firstRunStarts(harness) {
    return harness.started.filter(item => item.name === 'restaurant_first_run').length;
}

const ENABLED_BASE = {
    // 招待顾客已下线（方案 A 只靠离线结算），用自动补货当「有一个餐厅开关开着」的样本
    restaurant_auto_restock: true,
    restaurant_check_minutes: 10,
    restaurant_check_max_minutes: 20,
};

test('保存 118 条无关配置不重建餐厅巡查定时器，也不清掉倒计时（W14）', () => {
    const harness = createWorkerHarness();
    harness.api.configure({ automation: { ...ENABLED_BASE } });
    const firstRunTask = harness.tasks.get('restaurant_first_run');
    assert.equal(firstRunTask.kind, 'timeout');
    assert.equal(firstRunTask.ms, RESTAURANT_FIRST_RUN_DELAY_MS);
    assert.equal(firstRunStarts(harness), 1);
    const nextCheckAt = harness.api.nextCheckAt();
    assert.ok(nextCheckAt > 0);
    const clearedAfterFirstSave = harness.cleared.length;

    // 农场/牧场/好友类无关键 + 餐厅侧但不属于那 13 个开关、也不是两个间隔键的键。
    // 这里原来举的例子是 restaurant_auto_daily_share，F-16 把它变成了真开关（每日分享），
    // 所以换成补货阈值：它只影响补货判定，跟定时器无关。
    for (let i = 0; i < 118; i++)
        harness.api.configure({ automation: { ...ENABLED_BASE, [`key${i}`]: true } });
    harness.api.configure({ automation: { ...ENABLED_BASE, restaurant_restock_threshold_percent: 30, restaurant_step_spacer_ms: 500 } });

    assert.equal(firstRunStarts(harness), 1, '无关配置不得重排首跑定时器');
    assert.strictEqual(harness.tasks.get('restaurant_first_run'), firstRunTask, 'restaurant_first_run 必须是同一个任务');
    assert.deepEqual(
        harness.cleared.slice(clearedAfterFirstSave).filter(name => name.startsWith('restaurant_')),
        [],
        '无关配置不得清掉 restaurant_* 定时器',
    );
    assert.equal(harness.api.nextCheckAt(), nextCheckAt, 'restaurantNextCheckAt 不得被推迟');
});

test('只有 restaurant_check_minutes / restaurant_check_max_minutes 变化才重排餐厅定时器（W14）', () => {
    const harness = createWorkerHarness();
    harness.api.configure({ automation: { ...ENABLED_BASE } });
    const firstRunTask = harness.tasks.get('restaurant_first_run');

    harness.api.configure({ automation: { ...ENABLED_BASE, restaurant_check_minutes: 30 } });
    assert.equal(firstRunStarts(harness), 2, '改 min 间隔要重排');
    assert.notStrictEqual(harness.tasks.get('restaurant_first_run'), firstRunTask);

    harness.api.configure({ automation: { ...ENABLED_BASE, restaurant_check_minutes: 30, restaurant_check_max_minutes: 45 } });
    assert.equal(firstRunStarts(harness), 3, '改 max 间隔要重排');

    // 同一份值反复下发（值相等）不重排
    harness.api.configure({ automation: { ...ENABLED_BASE, restaurant_check_minutes: 30, restaurant_check_max_minutes: 45 } });
    assert.equal(firstRunStarts(harness), 3, '值未变化不得重排');
    // 间隔键被删除（回到默认）也算变化
    harness.api.configure({ automation: { ...ENABLED_BASE, restaurant_check_max_minutes: 45 } });
    assert.equal(firstRunStarts(harness), 4, '间隔键消失要重排');
});

test('餐厅开关集合变化重排定时器，全关后清空且不排首跑（W14）', () => {
    const harness = createWorkerHarness();
    harness.api.configure({ automation: { ...ENABLED_BASE } });
    assert.equal(firstRunStarts(harness), 1);

    harness.api.configure({ automation: { ...ENABLED_BASE, restaurant_auto_clean_trash: true } });
    assert.equal(firstRunStarts(harness), 2, '开关集合变化要重排');
    assert.ok(harness.tasks.has('restaurant_after_save'), '开关变化仍应排 900ms 立即执行');
    assert.equal(harness.tasks.get('restaurant_after_save').ms, 900);

    harness.api.configure({
        automation: {
            restaurant_auto_clean_trash: false,
            restaurant_auto_restock: false,
            restaurant_check_minutes: 10,
            restaurant_check_max_minutes: 20,
        },
    });
    assert.equal(harness.tasks.has('restaurant_first_run'), false, '全关后不得留首跑定时器');
    assert.equal(harness.tasks.has('restaurant_interval'), false);
    assert.equal(harness.api.nextCheckAt(), 0);
});

test('餐厅未启用时改间隔键不会凭空排出首跑（W14）', () => {
    const harness = createWorkerHarness();
    harness.api.configure({ automation: { restaurant_check_minutes: 10 } });
    assert.equal(firstRunStarts(harness), 0, '开关全关时 startRestaurantTimer 只清理不排期');
    assert.equal(harness.api.nextCheckAt(), 0);

    harness.api.configure({ automation: { restaurant_check_minutes: 25 } });
    assert.equal(firstRunStarts(harness), 0);
    assert.equal(harness.api.nextCheckAt(), 0);

    harness.api.configure({ automation: { restaurant_check_minutes: 25, restaurant_auto_clean_trash: true } });
    assert.equal(firstRunStarts(harness), 1, '开出开关才排首跑');
    assert.ok(harness.api.nextCheckAt() > 0);
});
