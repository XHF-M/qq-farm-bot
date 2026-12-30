const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const {
    STUDY_WAKE_BUFFER_MS,
    STUDY_FAST_COOLDOWN_MS,
} = require('../dist/config/restaurant-automation');

/**
 * F-22 极速偷师：worker.ts 的准点唤醒排期（scheduleRestaurantStudyWake，worker.ts:917-937）。
 *
 * 桩的写法沿用 core/tests/restaurant-timer-reconfig.test.js：VM 里跑 dist/core/worker.js，
 * require 走 `key => modules[key] || {}`，append 的脚本与 worker 同作用域，因此能直接拿到
 * 私有的 scheduleRestaurantStudyWake / restaurantStudyWakeAt / restaurantLastStudyWakeAt。
 *
 * 口径：target = max(now+2000, endAtMs + STUDY_WAKE_BUFFER_MS(5000))；
 * 上次唤醒后 STUDY_FAST_COOLDOWN_MS(5min) 内的未来唤醒要推到防抖窗之后；
 * 已经排了更早的就不再往后改；没开 restaurant_auto_study_fast 一律不排。
 */
function createWorkerHarness() {
    const tasks = new Map();
    const started = [];
    const noop = () => {};
    let automation = { restaurant_auto_study_fast: true };
    const scheduler = {
        clear(name) {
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
        // worker.ts 在排唤醒时才 require 这两个常量，缺了就是 undefined → 排期变 NaN。
        '../config/restaurant-automation': require('../dist/config/restaurant-automation'),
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
    const api = vm.runInNewContext(`${fs.readFileSync(filename, 'utf8')}
        ;loginReady = true;
        ({
            scheduleStudyWake: endAtMs => scheduleRestaurantStudyWake(endAtMs),
            wakeAt: () => restaurantStudyWakeAt,
            setLastWakeAt: value => { restaurantLastStudyWakeAt = value; },
            setAutomation: next => { automationOverride = next; },
        })`.replace('automationOverride = next;', ''),
        {
            exports: {},
            process: { env: {}, on: noop, once: noop, send: noop },
            require: key => modules[key] || {},
        }, { filename });
    return {
        api,
        tasks,
        started,
        setAutomation(next) { automation = next; },
    };
}

test('极速偷师：准点唤醒排在「最早结束时间 + 5 秒缓冲」之后', () => {
    const harness = createWorkerHarness();
    const now = Date.now();
    const endAtMs = now + 600000;
    harness.api.scheduleStudyWake(endAtMs);
    const task = harness.tasks.get('restaurant_study_wake');
    assert.ok(task, '应排出 restaurant_study_wake 任务');
    const target = harness.api.wakeAt();
    const expected = endAtMs + STUDY_WAKE_BUFFER_MS;
    assert.ok(Math.abs(target - expected) < 2000, `唤醒时间应约等于 endAt+缓冲，实得 ${target} vs ${expected}`);
    assert.ok(task.ms > 0 && task.ms <= expected - now + 2000);
});

test('极速偷师：结束时间已在眼前时至少延后 2 秒，不会立刻在服务端翻态前抢跑', () => {
    const harness = createWorkerHarness();
    const now = Date.now();
    harness.api.scheduleStudyWake(now - 10000);
    const target = harness.api.wakeAt();
    assert.ok(target >= now + 2000, `已过期的结束时间也要留 2 秒余量，实得 +${target - now}ms`);
    assert.ok(target <= now + STUDY_WAKE_BUFFER_MS + 2000, '但也不能拖过缓冲窗口');
});

test('极速偷师：上次唤醒后 5 分钟内的未来唤醒被推到防抖窗之后', () => {
    const harness = createWorkerHarness();
    const now = Date.now();
    harness.api.setLastWakeAt(now - 30000);
    harness.api.scheduleStudyWake(now + 60000);
    const target = harness.api.wakeAt();
    assert.ok(target >= now - 30000 + STUDY_FAST_COOLDOWN_MS,
        `应推到上次唤醒 + 5 分钟之后，实得 target-now=${target - now}`);
});

test('极速偷师：已排了更早的唤醒就不再往后改；没开极速开关一律不排', () => {
    const harness = createWorkerHarness();
    const now = Date.now();
    harness.api.scheduleStudyWake(now + 60000);
    const first = harness.api.wakeAt();
    harness.api.scheduleStudyWake(now + 600000);
    assert.equal(harness.api.wakeAt(), first, '后来的（更晚的）唤醒不能覆盖已排的更早唤醒');

    // 更早的可以覆盖
    harness.api.scheduleStudyWake(now + 50000);
    assert.ok(harness.api.wakeAt() < first, '更早的唤醒应覆盖原排期');

    const off = createWorkerHarness();
    off.setAutomation({ restaurant_auto_study_fast: false });
    off.api.scheduleStudyWake(Date.now() + 600000);
    assert.equal(off.tasks.get('restaurant_study_wake'), undefined, '没开极速偷师就不排任务');
    assert.equal(off.api.wakeAt(), 0);

    // 非法入参（NaN/0/负数）直接忽略，别把定时器排到 1970
    const bad = createWorkerHarness();
    bad.api.scheduleStudyWake(0);
    bad.api.scheduleStudyWake(Number.NaN);
    bad.api.scheduleStudyWake(-1);
    assert.equal(bad.tasks.get('restaurant_study_wake'), undefined);
});
