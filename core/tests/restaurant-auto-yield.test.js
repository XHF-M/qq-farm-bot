const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

// F-37：负载高时让路。上游 72e8c207 的两处：
//   1. worker.ts 的餐厅巡查改成只在网关空闲时发送，并整轮跑在 background 班次里
//      （手动餐厅操作不经过这里，仍是前台）。
//   2. 让路错误（已让路 / stage=queued / 连接未打开…）不算业务失败：本轮提前收尾，
//      剩下的活留给下一轮，不在没余量的单连接上继续打请求。
// 本仓没有 upstrem 的 services/restaurant/round.ts，所以「整轮让路」直接落在 auto.ts 的
// step() 上（yielded 标记），不做 currentRound().reason 那套。

const noop = () => {};

function createWorkerHarness(options = {}) {
    const tasks = new Map();
    const started = [];
    const runs = [];
    const classes = [];
    const state = { idle: options.idle !== false };
    const scheduler = {
        clear(name) { tasks.delete(name); },
        setTimeoutTask(name, ms, fn) { started.push({ name, ms }); tasks.set(name, { kind: 'timeout', ms, fn }); },
        setIntervalTask(name, ms, fn) { started.push({ name, ms }); tasks.set(name, { kind: 'interval', ms, fn }); },
    };
    const restaurant = {};
    for (const name of [
        'getRestaurantAutomationSnapshot', 'placeRestaurantOrders', 'processRestaurantOrders', 'restockRestaurantDish',
        'cleanRestaurantTrash', 'claimRestaurantWage', 'claimRestaurantOffline', 'getDailyShareState', 'claimDailyShare',
        'researchRestaurantDish', 'autoListRestaurantDish', 'recallRestaurantStudy', 'payRestaurantStudyTuition',
        'exposeRestaurantLearner', 'autoDispatchRestaurantStudy', 'getRestaurantEmployerState',
        'getRestaurantHireCandidates', 'operateRestaurantAction',
    ]) restaurant[name] = async () => ({});
    const modules = {
        'node:worker_threads': {},
        '../config/config': { CONFIG: {}, updateRuntimeConfig: noop },
        '../config/restaurant-automation': { STUDY_WAKE_BUFFER_MS: 5000, STUDY_FAST_COOLDOWN_MS: 30000 },
        '../models/store': {
            getAutomation: () => state.automation || {},
            applyConfigSnapshot(snapshot) {
                state.automation = snapshot.automation;
                return snapshot;
            },
        },
        '../services/email': { configureEmailClaim: noop },
        '../services/status': { setRecordGoldExpHook: noop },
        '../services/scheduler': { createScheduler: () => scheduler },
        '../services/automation-lock': { runExclusiveAutomationTask: (_name, fn) => fn() },
        '../services/restaurant/auto': {
            isRestaurantAutomationEnabled: () => true,
            restaurantAutoConfigChanged: () => true,
            restaurantCheckIntervalMs: () => 600000,
            restaurantCheckIntervalMinutes: () => 10,
            RESTAURANT_FIRST_RUN_DELAY_MS: 240000,
            createRestaurantAutomation: () => ({ run: async (flags) => { runs.push(flags); } }),
        },
        '../services/restaurant': restaurant,
        '../services/restaurant/auto-social': { runGiftDecor: async () => ({}) },
        '../services/restaurant/auto-staff': { autoHireStaff: async () => ({}) },
        '../utils/request-context': {
            runWithRequestClass: (requestClass, fn) => { classes.push(requestClass); return fn(); },
        },
        '../utils/low-priority-gate': {
            isGatewayIdleForLowPriority: () => state.idle,
            isGatewayHealthyForBusiness: () => true,
            nextBusinessBackoffMs: () => 0,
            isGatewayYieldError: require('../dist/utils/low-priority-gate').isGatewayYieldError,
        },
        '../utils/network': { getGatewayLoad: () => ({ blockingQueued: 0 }), getUserState: () => ({ gid: '1' }) },
        '../services/farm': { refreshFarmCheckLoop: noop },
        '../services/friend': { refreshFriendCheckLoop: noop },
        '../services/solar-terms-auto': { isSolarTermsAutoEnabled: () => false, solarTermsAutoConfigChanged: () => false },
        '../services/ranch/automation': { getRoutineState: () => ({ nextCheckAt: 0 }) },
        '../services/qingmei-auto': { isQingMeiAutomationEnabled: () => false },
        '../services/travel-auto': { startTravelTimer: noop },
        '../services/pet-care-auto': { startPetCareTimer: noop },
        '../services/rare-shop-auto': require('../dist/services/rare-shop-auto'),
        '../services/mystery-shop-auto': require('../dist/services/mystery-shop-auto'),
        '../services/close-friend-auto': require('../dist/services/close-friend-auto'),
        '../services/snow-wish-auto': require('../dist/services/snow-wish-auto'),
        '../utils/utils': { setLogHook: noop },
    };
    const filename = path.resolve(__dirname, '../dist/core/worker.js');
    const api = vm.runInNewContext(`${fs.readFileSync(filename, 'utf8')}
        ;loginReady = true; ({ configure: applyRuntimeConfig })`, {
        exports: {},
        process: { env: {}, on: noop, once: noop, send: noop },
        require: key => modules[key] || {},
    }, { filename });
    // 和 restaurant-timer-reconfig.test.js 一样：走一次配置下发把餐厅定时器真正排上。
    api.configure({ automation: {
        restaurant_auto_process_orders: true,
        restaurant_check_minutes: 10,
        restaurant_check_max_minutes: 20,
    } });
    return { api, tasks, started, runs, classes, state };
}

test('负载高时餐厅巡查整轮让路：网关不空闲就一个请求都不发（F-37）', async () => {
    const harness = createWorkerHarness({ idle: false });
    const firstRun = harness.tasks.get('restaurant_first_run');
    assert.ok(firstRun, '首跑定时器要在注册时就排上');
    await firstRun.fn();
    assert.deepEqual(harness.runs, [], '网关不空闲时不得进入自动化主体');
    assert.deepEqual(harness.classes, [], '连班次都不该标记，直接让路');
});

test('网关空闲时餐厅巡查跑在 background 班次，内部请求自动继承低优先级（F-37）', async () => {
    const harness = createWorkerHarness();
    await harness.tasks.get('restaurant_first_run').fn();
    assert.equal(harness.runs.length, 1, '空闲时正常跑一轮');
    assert.deepEqual(harness.classes, ['background'], '整轮必须是 background 班次');
});

test('让路不计业务失败：第一个动作让路后本轮收尾，不再发后续动作（F-37）', async () => {
    const { createRestaurantAutomation } = require('../dist/services/restaurant/auto');
    const calls = [];
    const logs = [];
    const automation = createRestaurantAutomation({
        getSnapshot: async () => ({ created: true, hasOfflineSettlement: true, readyOrderCount: 3, trashCount: 1, staffCount: 0 }),
        claimOffline: async () => {
            calls.push('claimOffline');
            throw new Error('餐厅请求已让路（网关繁忙）');
        },
        processOrders: async () => { calls.push('processOrders'); },
        restockAll: async () => { calls.push('restockAll'); },
        cleanTrash: async () => { calls.push('cleanTrash'); },
        claimWage: async () => { calls.push('claimWage'); },
        log: (module, message, meta) => logs.push({ module, message, meta }),
        sleep: async () => {},
    });
    await automation.run({ claimOffline: true, processOrders: true, restock: true, cleanTrash: true, claimWage: true });

    assert.deepEqual(calls, ['claimOffline'], '让路后不得继续打后续请求');
    const yieldLogs = logs.filter(row => row.meta?.reason === 'gateway-busy');
    assert.equal(yieldLogs.length, 1, '整轮只记一条让路日志，不刷屏');
    assert.equal(yieldLogs[0].meta.result, 'skip', '让路是跳过，不是失败');
    assert.ok(!logs.some(row => row.meta?.result === 'fail'), '让路不得计成业务失败');
});

test('业务错误仍按失败记录，且不整轮收尾（F-37 回归对照）', async () => {
    const { createRestaurantAutomation } = require('../dist/services/restaurant/auto');
    const calls = [];
    const logs = [];
    const automation = createRestaurantAutomation({
        getSnapshot: async () => ({ created: true, readyOrderCount: 0, trashCount: 1, staffCount: 1 }),
        cleanTrash: async () => {
            calls.push('cleanTrash');
            throw Object.assign(new Error('CleanTrash 错误: code=1000020'), { code: 1000020 });
        },
        claimWage: async () => { calls.push('claimWage'); },
        log: (module, message, meta) => logs.push({ module, message, meta }),
        sleep: async () => {},
    });
    await automation.run({ cleanTrash: true, claimWage: true });

    assert.deepEqual(calls, ['cleanTrash', 'claimWage'], '普通错误只跳过这一项，后面照跑');
    assert.ok(logs.some(row => row.meta?.result === 'fail' && row.meta?.action === '清垃圾'), '普通错误要记成失败');
    assert.ok(!logs.some(row => row.meta?.reason === 'gateway-busy'), '普通错误不得被当成让路');
});
