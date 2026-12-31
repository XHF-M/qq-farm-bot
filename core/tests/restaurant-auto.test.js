const assert = require('node:assert/strict');
const test = require('node:test');

const {
    isRestaurantAutomationEnabled,
    restaurantAutoConfigChanged,
    createRestaurantAutomation,
} = require('../dist/services/restaurant/auto');

/** 造一个只记录调用顺序的假 deps。 */
function makeHarness(snapshot, overrides = {}) {
    const calls = [];
    const logs = [];
    const fail = new Set(overrides.fail || []);
    const track = (name, result = { ok: true }) => async () => {
        calls.push(name);
        if (fail.has(name)) throw new Error(`${name} failed`);
        return result;
    };
    const automation = createRestaurantAutomation({
        getSnapshot: async () => snapshot,
        processOrders: track('processOrders'),
        restockAll: track('restockAll'),
        cleanTrash: track('cleanTrash'),
        claimWage: track('claimWage'),
        claimOffline: track('claimOffline'),
        log: (module, message, meta) => logs.push({ module, message, meta }),
        sleep: async () => {},
    });
    return { automation, calls, logs };
}

test('餐厅自动化：开关全关时不做任何 RPC', async () => {
    const { automation, calls } = makeHarness({ created: true, readyOrderCount: 3, trashCount: 1, staffCount: 2 });
    await automation.run({});
    await automation.run({ claimOffline: false, processOrders: false, restock: false, cleanTrash: false, claimWage: false });
    assert.deepEqual(calls, []);
});

test('餐厅自动化：未开业直接跳过，不调用任何动作', async () => {
    const { automation, calls, logs } = makeHarness({ created: false });
    await automation.run({ processOrders: true, restock: true, cleanTrash: true, claimWage: true });
    assert.deepEqual(calls, []);
    assert.ok(logs.some(row => row.message.includes('还没开餐厅')));
});

test('餐厅自动化：有到点订单才结算，无订单不空转', async () => {
    const busy = makeHarness({ created: true, readyOrderCount: 2, trashCount: 0, staffCount: 1 });
    await busy.automation.run({ processOrders: true });
    assert.deepEqual(busy.calls, ['processOrders']);

    const idle = makeHarness({ created: true, readyOrderCount: 0, trashCount: 0, staffCount: 1 });
    await idle.automation.run({ processOrders: true, cleanTrash: true });
    assert.deepEqual(idle.calls, []);
});

test('餐厅自动化：领离线收益后同一轮不再重复结算订单', async () => {
    const { automation, calls } = makeHarness({
        created: true, hasOfflineSettlement: true, readyOrderCount: 4, trashCount: 0, staffCount: 0,
    });
    await automation.run({ claimOffline: true, processOrders: true });
    assert.deepEqual(calls, ['claimOffline']);
});

test('餐厅自动化：单步失败只记日志，后续步骤继续执行', async () => {
    const { automation, calls, logs } = makeHarness(
        { created: true, readyOrderCount: 1, trashCount: 2, staffCount: 1 },
        { fail: ['processOrders'] },
    );
    await automation.run({ processOrders: true, restock: true, cleanTrash: true, claimWage: true });
    assert.deepEqual(calls, ['processOrders', 'restockAll', 'cleanTrash', 'claimWage']);
    assert.ok(logs.some(row => row.meta?.result === 'fail' && row.meta?.action === '结算订单'));
});

test('餐厅自动化：并发 run 被丢弃，不会重入', async () => {
    let entered = 0;
    const automation = createRestaurantAutomation({
        getSnapshot: async () => {
            entered += 1;
            return { created: true, readyOrderCount: 1, trashCount: 0, staffCount: 0 };
        },
        processOrders: async () => ({ ok: true }),
        restockAll: async () => ({ ok: true }),
        cleanTrash: async () => ({ ok: true }),
        claimWage: async () => ({ ok: true }),
        claimOffline: async () => ({ ok: true }),
        log: () => {},
        sleep: async () => {},
    });
    await Promise.all([automation.run({ processOrders: true }), automation.run({ processOrders: true })]);
    assert.equal(entered, 1);
});

test('餐厅自动化：开关判定与变更检测只看这 5 个 key', () => {
    assert.equal(isRestaurantAutomationEnabled({}), false);
    assert.equal(isRestaurantAutomationEnabled({ snow_wish_auto_wish: true }), false);
    assert.equal(isRestaurantAutomationEnabled({ restaurant_auto_restock: true }), true);
    assert.equal(restaurantAutoConfigChanged({}, { restaurant_auto_claim_wage: true }), true);
    assert.equal(restaurantAutoConfigChanged({ restaurant_auto_claim_wage: true }, { restaurant_auto_claim_wage: true }), false);
    assert.equal(restaurantAutoConfigChanged({ snow_wish_auto_wish: false }, { snow_wish_auto_wish: true }), false);
});

test('餐厅自动化：补货前先看槽位库存，全满则跳过 RestockDish', async () => {
    const full = makeHarness({ created: true, restockSlotCount: 0, restockSlots: [], staffCount: 1 });
    await full.automation.run({ restock: true });
    assert.deepEqual(full.calls, []);
    assert.ok(full.logs.some(row => row.meta?.result === 'skip' && row.meta?.action === '全部补货'));

    const need = makeHarness({ created: true, restockSlotCount: 2, staffCount: 1 });
    await need.automation.run({ restock: true });
    assert.deepEqual(need.calls, ['restockAll']);
});

test('餐厅自动化：没有可领工资时跳过 ClaimWage，工资未知时照常尝试', async () => {
    const zero = makeHarness({ created: true, staffCount: 2, unclaimedWage: '0' });
    await zero.automation.run({ claimWage: true });
    assert.deepEqual(zero.calls, []);
    assert.ok(zero.logs.some(row => row.meta?.result === 'skip' && row.meta?.action === '领工资'));

    const paid = makeHarness({ created: true, staffCount: 2, unclaimedWage: '1200' });
    await paid.automation.run({ claimWage: true });
    assert.deepEqual(paid.calls, ['claimWage']);

    const unknown = makeHarness({ created: true, staffCount: 2, unclaimedWage: null });
    await unknown.automation.run({ claimWage: true });
    assert.deepEqual(unknown.calls, ['claimWage']);
});

test('餐厅巡查间隔：区间内随机，上限小于下限时按固定间隔', () => {
    const { restaurantCheckIntervalMinutes, restaurantCheckIntervalMs } = require('../dist/services/restaurant/auto');
    assert.equal(restaurantCheckIntervalMinutes({ restaurant_check_minutes: 10, restaurant_check_max_minutes: 10 }, () => 0.99), 10);
    assert.equal(restaurantCheckIntervalMinutes({ restaurant_check_minutes: 10, restaurant_check_max_minutes: 5 }, () => 0.5), 10);
    assert.equal(restaurantCheckIntervalMinutes({ restaurant_check_minutes: 5, restaurant_check_max_minutes: 15 }, () => 0), 5);
    assert.equal(restaurantCheckIntervalMinutes({ restaurant_check_minutes: 5, restaurant_check_max_minutes: 15 }, () => 0.9999), 15);
    assert.equal(restaurantCheckIntervalMinutes({ restaurant_check_minutes: 5, restaurant_check_max_minutes: 15 }, () => 0.5), 10);
    assert.equal(restaurantCheckIntervalMinutes({}, () => 0.5), 15);
    assert.equal(restaurantCheckIntervalMs({ restaurant_check_minutes: 7, restaurant_check_max_minutes: 7 }), 7 * 60_000);
});

test('餐厅巡查间隔：保存时校验 1–60 的整数分钟', () => {
    const { normalizeRestaurantSetting } = require('../dist/config/restaurant-automation');
    assert.equal(normalizeRestaurantSetting('restaurant_check_minutes', 15), 15);
    assert.equal(normalizeRestaurantSetting('restaurant_check_max_minutes', 60), 60);
    assert.throws(() => normalizeRestaurantSetting('restaurant_check_minutes', 0));
    assert.throws(() => normalizeRestaurantSetting('restaurant_check_max_minutes', 61));
    assert.throws(() => normalizeRestaurantSetting('restaurant_check_minutes', 5.5));
});

/** 偷学专用 harness：多注入 4 个动作，并记录 getSnapshot 收到的参数。 */
function makeStudyHarness(snapshot, overrides = {}) {
    const calls = [];
    const logs = [];
    const snapshotArgs = [];
    const automation = createRestaurantAutomation({
        getSnapshot: async (options) => {
            snapshotArgs.push(options);
            return snapshot;
        },
        processOrders: async () => calls.push('processOrders'),
        restockAll: async () => calls.push('restockAll'),
        cleanTrash: async () => calls.push('cleanTrash'),
        claimWage: async () => calls.push('claimWage'),
        claimOffline: async () => calls.push('claimOffline'),
        recallStudy: async dispatchId => calls.push(`recall:${dispatchId}`),
        payStudyTuition: async dispatchId => calls.push(`tuition:${dispatchId}`),
        exposeLearner: async (hostGid, learnerGid, dispatchId) => calls.push(`expose:${learnerGid}:${dispatchId}`),
        dispatchStudy: async () => {
            calls.push('dispatch');
            return overrides.dispatchResult || { dispatched: false, tried: 3 };
        },
        log: (module, message, meta) => logs.push({ module, message, meta }),
        sleep: async () => {},
    });
    return { automation, calls, logs, snapshotArgs };
}

test('餐厅自动化：只有在开了偷学开关时才读偷学快照', async () => {
    const off = makeStudyHarness({ created: true });
    await off.automation.run({ processOrders: true });
    assert.deepEqual(off.snapshotArgs, [undefined], '没开偷学不带 study 选项');

    const on = makeStudyHarness({ created: true, study: { recallingCount: 0, payableCount: 0, exposableCount: 0, studyingCount: 0 } });
    await on.automation.run({ studyRecall: true });
    assert.deepEqual(on.snapshotArgs, [{ study: true }]);
});

test('餐厅自动化：偷学召回/交学费/曝光都按记录逐条执行', async () => {
    const { automation, calls } = makeStudyHarness({
        created: true,
        study: {
            recallingCount: 1,
            recalling: [{ dispatchId: '11', dishId: '1900402', dishName: '冰水' }],
            payableCount: 1,
            payable: [{ dispatchId: '21', learnerGid: '8001', dishName: '冰水' }],
            exposableCount: 1,
            exposable: [{ hostGid: '9001', learnerGid: '8002', dispatchId: '22', learnerName: '好友B' }],
            studyingCount: 0,
        },
    });
    await automation.run({ studyRecall: true, studyTuition: true, studyExpose: true });
    assert.deepEqual(calls, ['recall:11', 'tuition:21', 'expose:8002:22']);
});

test('餐厅自动化：没有对应偷学记录时不发 RPC，只记一次跳过', async () => {
    const { automation, calls, logs } = makeStudyHarness({
        created: true,
        study: { recallingCount: 0, payableCount: 0, exposableCount: 0, studyingCount: 0 },
    });
    await automation.run({ studyRecall: true, studyTuition: true, studyExpose: true, studyDispatch: true });
    assert.deepEqual(calls, ['dispatch'], '只有派学被调用（studyingCount=0 才派）');
    for (const action of ['偷学召回', '偷学交学费', '偷学曝光']) {
        assert.ok(logs.some(row => row.meta?.result === 'skip' && row.meta?.action === action), `${action} 应有跳过日志`);
    }
});

test('餐厅自动化：还在学时不再派学，派学成功/失败各有结论', async () => {
    const busy = makeStudyHarness({
        created: true,
        study: { recallingCount: 0, payableCount: 0, exposableCount: 0, studyingCount: 1 },
    });
    await busy.automation.run({ studyDispatch: true });
    assert.deepEqual(busy.calls, []);
    assert.ok(busy.logs.some(row => row.meta?.result === 'skip' && row.meta?.action === '偷学派学'));

    const ok = makeStudyHarness(
        { created: true, study: { recallingCount: 0, payableCount: 0, exposableCount: 0, studyingCount: 0 } },
        { dispatchResult: { dispatched: true, hostGid: '9001', dishId: '1900402', dishName: '冰水' } },
    );
    await ok.automation.run({ studyDispatch: true });
    assert.deepEqual(ok.calls, ['dispatch']);
    assert.ok(ok.logs.some(row => row.meta?.result === 'ok' && row.meta?.action === '偷学派学'));

    const none = makeStudyHarness(
        { created: true, study: { recallingCount: 0, payableCount: 0, exposableCount: 0, studyingCount: 0 } },
        { dispatchResult: { dispatched: false, tried: 3 } },
    );
    await none.automation.run({ studyDispatch: true });
    assert.ok(none.logs.some(row => row.meta?.result === 'skip' && row.meta?.action === '偷学派学'));
});

test('餐厅自动化：偷学开关也参与开关判定与变更检测', () => {
    assert.equal(isRestaurantAutomationEnabled({ restaurant_auto_study_recall: true }), true);
    assert.equal(isRestaurantAutomationEnabled({ restaurant_auto_study_dispatch: true }), true);
    assert.equal(restaurantAutoConfigChanged({}, { restaurant_auto_study_expose: true }), true);
    assert.equal(
        restaurantAutoConfigChanged({ restaurant_auto_study_tuition: true }, { restaurant_auto_study_tuition: true }),
        false,
    );
});

// ---------- 自动研发 ----------
function makeResearchHarness(snapshot, overrides = {}) {
    const calls = [];
    const logs = [];
    const automation = createRestaurantAutomation({
        getSnapshot: async (options) => {
            calls.push(`snapshot:${JSON.stringify(options || null)}`);
            return snapshot;
        },
        researchDish: async (dishId) => {
            calls.push(`research:${dishId}`);
            return overrides.researchResult || { dishId, skipped: false, costs: [], research: { endAtMs: '1798434400000' } };
        },
        log: (module, message, meta) => logs.push({ module, message, meta }),
        sleep: async () => {},
    });
    return { automation, calls, logs };
}

test('餐厅自动化：自动研发开一道后记 ok；已有在研时跳过不调', async () => {
    const busy = makeResearchHarness({
        created: true, researchingCount: 2, researchable: [{ dishId: '1900404', name: '大麦茶', unlockLevel: 8 }],
    });
    await busy.automation.run({ research: true });
    assert.deepEqual(busy.calls, ['snapshot:{"research":true}']);
    assert.ok(busy.logs.some(row => row.meta?.result === 'skip' && row.meta?.action === '自动研发'));

    const idle = makeResearchHarness({
        created: true, researchingCount: 0, researchable: [{ dishId: '1900404', name: '大麦茶', unlockLevel: 8 }],
    });
    await idle.automation.run({ research: true });
    assert.deepEqual(idle.calls, ['snapshot:{"research":true}', 'research:1900404']);
    assert.ok(idle.logs.some(row => row.meta?.result === 'ok' && row.meta?.action === '自动研发'));
});

test('餐厅自动化：没有可研发菜品时不发 ResearchRecipe', async () => {
    const none = makeResearchHarness({ created: true, researchingCount: 0, researchable: [] });
    await none.automation.run({ research: true });
    assert.deepEqual(none.calls, ['snapshot:{"research":true}']);
    assert.ok(none.logs.some(row => row.meta?.result === 'skip' && row.meta?.action === '自动研发'));
});

test('餐厅自动化：服务端 skipped 的研发不当成功，记跳过', async () => {
    const skipped = makeResearchHarness({
        created: true, researchingCount: 0, researchable: [{ dishId: '1900404', name: '大麦茶', unlockLevel: 8 }],
    }, { researchResult: { dishId: '1900404', skipped: true, reason: '这道菜已经学会' } });
    await skipped.automation.run({ research: true });
    assert.deepEqual(skipped.calls, ['snapshot:{"research":true}', 'research:1900404']);
    assert.ok(skipped.logs.some(row => row.meta?.result === 'skip' && row.meta?.action === '自动研发'));
});

test('餐厅自动化：自动研发开关参与开关判定与配置变更检测', () => {
    assert.equal(isRestaurantAutomationEnabled({ restaurant_auto_research: true }), true);
    assert.equal(restaurantAutoConfigChanged({}, { restaurant_auto_research: true }), true);
});

// ---------- 自动上架 ----------
function makeListHarness(snapshot, overrides = {}) {
    const calls = [];
    const logs = [];
    const automation = createRestaurantAutomation({
        getSnapshot: async (options) => {
            calls.push(`snapshot:${JSON.stringify(options || null)}`);
            return snapshot;
        },
        listDish: async (dishId) => {
            calls.push(`list:${dishId || ''}`);
            return overrides.listResult
                || { skipped: false, dishId: '1903009', name: '姜汁撞奶', slotId: '1', replacedName: '广式萝卜糕' };
        },
        log: (module, message, meta) => logs.push({ module, message, meta }),
        sleep: async () => {},
    });
    return { automation, calls, logs };
}

test('餐厅自动化：自动上架只对未上架的已学会菜触发；没有候选只记一次跳过', async () => {
    const has = makeListHarness({ created: true, listable: [{ dishId: '1903009', name: '姜汁撞奶' }] });
    await has.automation.run({ listDish: true });
    assert.deepEqual(has.calls, ['snapshot:{"research":true}', 'list:']);
    assert.ok(has.logs.some(row => row.meta?.result === 'ok' && row.meta?.action === '自动上架'));

    const none = makeListHarness({ created: true, listable: [] });
    await none.automation.run({ listDish: true });
    assert.deepEqual(none.calls, ['snapshot:{"research":true}']);
    assert.ok(none.logs.some(row => row.meta?.result === 'skip' && row.meta?.action === '自动上架'));
});

test('餐厅自动化：自动上架服务端 skipped 时记跳过不当成功', async () => {
    const skipped = makeListHarness(
        { created: true, listable: [{ dishId: '1903009', name: '姜汁撞奶' }] },
        { listResult: { skipped: true, reason: '同类型槽位都已被更强的菜占着，没有可替换的槽位' } },
    );
    await skipped.automation.run({ listDish: true });
    assert.deepEqual(skipped.calls, ['snapshot:{"research":true}', 'list:']);
    assert.ok(skipped.logs.some(row => row.meta?.result === 'skip' && row.meta?.action === '自动上架'));
});

test('餐厅自动化：自动上架开关参与开关判定与配置变更检测', () => {
    assert.equal(isRestaurantAutomationEnabled({ restaurant_auto_list_dish: true }), true);
    assert.equal(restaurantAutoConfigChanged({}, { restaurant_auto_list_dish: true }), true);
});

test('餐厅自动化：本轮汇总日志标明失败步骤（含错误码），并带 failedStepsDetail', async () => {
    const { automation, logs } = makeHarness(
        { created: true, readyOrderCount: 1, trashCount: 1, staffCount: 1 },
        { fail: ['processOrders', 'cleanTrash'] },
    );
    await automation.run({ processOrders: true, cleanTrash: true, claimWage: true });
    const summary = logs.find(row => /餐厅自动化本轮结束/.test(row.message));
    assert.ok(summary, '应有本轮汇总日志');
    assert.match(summary.message, /失败 2 项/);
    assert.match(summary.message, /结算订单/);
    assert.match(summary.message, /清垃圾/);
    assert.equal(summary.meta.result, 'fail');
    assert.ok(Array.isArray(summary.meta.failedStepsDetail));
    assert.equal(summary.meta.failedStepsDetail.length, 2);
});

test('餐厅自动化：领工资返回 changed=false 时记跳过、不计失败也不占限速位', async () => {
    const calls = [];
    const logs = [];
    const sleeps = [];
    const automation = createRestaurantAutomation({
        getSnapshot: async () => ({ created: true, staffCount: 1, unclaimedWage: '300' }),
        processOrders: async () => ({}),
        restockAll: async () => ({}),
        cleanTrash: async () => ({}),
        claimWage: async () => {
            calls.push('claimWage');
            return { changed: false, detail: '当前兼职记录暂无可领工资，已跳过或进入冷却' };
        },
        claimOffline: async () => ({}),
        log: (module, message, meta) => logs.push({ module, message, meta }),
        sleep: async (ms) => { sleeps.push(ms); },
    });
    const result = await automation.run({ claimWage: true });
    assert.deepEqual(calls, ['claimWage']);
    assert.deepEqual(sleeps, []);
    assert.equal(result.claims, 0);
    assert.equal(result.failed, 0);
    assert.ok(logs.some(row => row.meta?.result === 'skip' && row.meta?.action === '领工资'));
    assert.ok(!logs.some(row => row.meta?.result === 'fail'));
});

test('餐厅自动化：策略换菜有可上架菜时带策略参数调 selectDish；无候选时跳过', async () => {
    const options = [];
    const logs = [];
    const automation = createRestaurantAutomation({
        getSnapshot: async () => ({ created: true, listable: [{ dishId: '1903009' }], trashCount: 0 }),
        processOrders: async () => ({}),
        restockAll: async () => ({}),
        cleanTrash: async () => ({}),
        claimWage: async () => ({}),
        claimOffline: async () => ({}),
        selectDish: async (opts) => {
            options.push(opts);
            return { changed: true, detail: '主餐槽位1 四川泡菜 → 麻辣白菜（等级优先）' };
        },
        log: (_module, message) => logs.push(String(message)),
        sleep: async () => {},
    });
    await automation.run({
        selectDish: true,
        dishStrategy: 'exp',
        fallbackStrategy: 'none',
        mainDish: 0,
        sideDish: 0,
    });
    assert.deepEqual(options, [{ strategy: 'exp', fallbackStrategy: 'none', mainDish: 0, sideDish: 0 }]);
    assert.ok(logs.some(row => row.includes('策略换菜')));

    // 没有已学会未上架的菜：不调 selectDish
    const idle = [];
    const noCandidate = createRestaurantAutomation({
        getSnapshot: async () => ({ created: true, listable: [], trashCount: 0 }),
        processOrders: async () => ({}),
        restockAll: async () => ({}),
        cleanTrash: async () => ({}),
        claimWage: async () => ({}),
        claimOffline: async () => ({}),
        selectDish: async () => { idle.push('called'); return { changed: false }; },
        log: () => {},
        sleep: async () => {},
    });
    await noCandidate.run({ selectDish: true });
    assert.deepEqual(idle, []);
});

test('餐厅自动化：关闭策略换菜时清掉「等售完」登记', async () => {
    let cleared = 0;
    const automation = createRestaurantAutomation({
        getSnapshot: async () => ({ created: true, trashCount: 0, readyOrderCount: 0, staffCount: 0 }),
        processOrders: async () => ({}),
        restockAll: async () => ({}),
        cleanTrash: async () => ({}),
        claimWage: async () => ({}),
        claimOffline: async () => ({}),
        selectDish: async () => ({ changed: false }),
        clearSelectWaiting: () => { cleared += 1; },
        log: () => {},
        sleep: async () => {},
    });
    await automation.run({ selectDish: false, cleanTrash: true });
    assert.equal(cleared, 1);
});

test('餐厅自动化：开了自动雇佣时快照带 hire 选项（用于读背包美食金币预算）', async () => {
    const optionsSeen = [];
    const automation = createRestaurantAutomation({
        getSnapshot: async (options) => {
            optionsSeen.push(options);
            return { created: true, coin: '996714', staffCount: 1 };
        },
        processOrders: async () => ({}),
        restockAll: async () => ({}),
        cleanTrash: async () => ({}),
        claimWage: async () => ({}),
        claimOffline: async () => ({}),
        autoHire: async () => ({ changed: false, detail: '没有空缺岗位' }),
        log: () => {},
        sleep: async () => {},
    });
    await automation.run({ hire: true });
    assert.deepEqual(optionsSeen, [{ hire: true }]);

    // 没开雇佣：快照不带 hire 选项，不白读背包
    optionsSeen.length = 0;
    await automation.run({ hire: false, cleanTrash: true });
    assert.deepEqual(optionsSeen, [undefined]);
});
