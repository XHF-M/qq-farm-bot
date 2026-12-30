const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

// 偷学「还在学」判定的回归锁（F-08）。
//   症状：餐厅 4 个偷学开关全开，巡查日志连续三天只写「偷学派学: 已经有偷学在进行」，零偷学动作。
//   根因：GetStudyDispatches 会把已结算/已中断的历史记录一起返回，旧代码用 !canRecall 反推「还在学」，
//         而这类记录（learned_sec < plan_study_sec 且 recall_ready_at = 0）永远 !canRecall，
//         于是永久算作「有偷学在进行」，自动派学被永久挡住。
//   口径：按 StudyState（DONE=2 / SETTLED=3）与 StudyEndReason > 0 判定结束，与面板 isStudyFinished 一致。
//   另有「卡住的历史记录」：学时早就过完仍没学满（start_at + plan_study_sec 已过宽限），
//   服务端不会推进它，也不能让它永久占住派学名额。

async function buildTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/restaurantpb.proto'),
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/shoppb.proto'),
    ], { keepCase: true });
    const ns = root.lookup('gamepb.restaurantpb');
    const types = {};
    for (const [name, def] of Object.entries(ns.nested || {})) {
        if (def instanceof protobuf.Type) types[`Restaurant${name}`] = def;
    }
    return types;
}

function createDeps(types, send, nowSec) {
    return {
        types,
        send,
        inScene: run => run(null),
        getBag: async () => ({}),
        getBagItems: () => [],
        getServerTimeSec: () => nowSec,
        int64String: v => (v == null ? '0' : String(v)),
        int64Number: v => Number(v || 0),
        itemDto: item => ({
            id: String(item?.id ?? ''),
            count: String(item?.count ?? '0'),
            name: String(item?.id ?? ''),
            image: '',
        }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: fn => fn(),
    };
}

function encode(types, typeName, object) {
    const type = types[typeName];
    if (!type) throw new Error(`协议类型缺失: ${typeName}`);
    return Buffer.from(type.encode(type.fromObject(object)).finish());
}

const NOW_SEC = 1798430800;

/** 已结算：state=STUDY_STATE_SETTLED，学了一半就被结算（end_reason=RECALLED 3）。 */
const SETTLED_RECORD = {
    dispatch_id: 1001, host_gid: 9001, dish_id: 1900402,
    state: 3, end_reason: 3, start_at: NOW_SEC - 7200,
    learned_sec: 1200, plan_study_sec: 3600, recall_ready_at: 0,
};
/** 已中断：state=STUDY_STATE_LEARNING 但 end_reason=EVICTED(5)，学过一半被清退。 */
const EVICTED_RECORD = {
    dispatch_id: 1002, host_gid: 9002, dish_id: 1900403,
    state: 1, end_reason: 5, start_at: NOW_SEC - 600,
    learned_sec: 60, plan_study_sec: 3600, recall_ready_at: 0,
};
/** 真在学：state=STUDY_STATE_LEARNING，没到召回点也没结束。 */
const LEARNING_RECORD = {
    dispatch_id: 1003, host_gid: 9003, dish_id: 1900404,
    state: 1, end_reason: 0, start_at: NOW_SEC - 120,
    learned_sec: 120, plan_study_sec: 3600, recall_ready_at: 0,
};
/** 已到召回点：recall_ready_at 已过（state=STUDY_STATE_DONE）。 */
const RECALLABLE_RECORD = {
    dispatch_id: 1004, host_gid: 9004, dish_id: 1900405,
    state: 2, end_reason: 0, start_at: NOW_SEC - 7200,
    learned_sec: 3600, plan_study_sec: 3600, recall_ready_at: NOW_SEC - 60,
};
/** 卡住：state 还是 LEARNING、没结束标记，但学时早过（5 小时前开始、计划 1 小时）只学了 900 秒。 */
const STALLED_RECORD = {
    dispatch_id: 1005, host_gid: 9005, dish_id: 1900406,
    state: 1, end_reason: 0, start_at: NOW_SEC - 5 * 3600,
    learned_sec: 900, plan_study_sec: 3600, recall_ready_at: 0,
};

async function makeStudyService(records) {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const calls = [];
    const service = createRestaurantService(createDeps(types, async (_service, method) => {
        calls.push(method);
        if (method === 'GetRestaurant') {
            return { body: encode(types, 'RestaurantGetRestaurantReply', { restaurant: { status: 2 } }) };
        }
        if (method === 'GetStudyDispatches') {
            return { body: encode(types, 'RestaurantGetStudyDispatchesReply', { records }) };
        }
        if (method === 'GetHostLearners') {
            return { body: encode(types, 'RestaurantGetHostLearnersReply', { learners: [] }) };
        }
        return { body: Buffer.alloc(0) };
    }, NOW_SEC));
    return { service, calls, types };
}

test('偷学快照：已结算/已中断的历史记录不算「还在学」，真在学与到点可召回各算一条', async () => {
    const { service } = await makeStudyService([SETTLED_RECORD, EVICTED_RECORD, LEARNING_RECORD, RECALLABLE_RECORD]);
    const snapshot = await service.getRestaurantAutomationSnapshot({ study: true });

    assert.equal(snapshot.study.studyingCount, 1, '只有 state=LEARNING 且未结束的那条算在学（旧口径会数成 3 条）');
    assert.equal(snapshot.study.finishedCount, 2, '已结算 + 已中断两条算已学过');
    assert.equal(snapshot.study.staleCount, 0, '没有卡住记录');
    assert.equal(snapshot.study.recallingCount, 1, '到召回点的那条仍要算可召回');
});

test('偷学快照：全是历史/卡住记录时 studyingCount=0，自动派学不会再被「已经有偷学在进行」挡掉', async () => {
    const { service } = await makeStudyService([SETTLED_RECORD, EVICTED_RECORD, STALLED_RECORD]);
    const snapshot = await service.getRestaurantAutomationSnapshot({ study: true });
    assert.equal(snapshot.study.studyingCount, 0, '历史记录不该占住派学名额');
    assert.equal(snapshot.study.finishedCount, 2);
    assert.equal(snapshot.study.staleCount, 1, '学时过完没学满的那条算卡住');

    // 直接喂给自动化：只要 studyingCount 归零，就必须真的去派学（这是 F-08 的复现路径）。
    const { createRestaurantAutomation } = require('../dist/services/restaurant/auto');
    const calls = [];
    const logs = [];
    const automation = createRestaurantAutomation({
        getSnapshot: async () => snapshot,
        processOrders: async () => {},
        restockAll: async () => {},
        cleanTrash: async () => {},
        claimWage: async () => {},
        claimOffline: async () => {},
        dispatchStudy: async () => {
            calls.push('dispatch');
            return { dispatched: true, hostGid: '9001', dishId: '1900402', dishName: '冰水' };
        },
        log: (module, message, meta) => logs.push({ module, message, meta }),
        sleep: async () => {},
    });
    await automation.run({ studyDispatch: true });
    assert.deepEqual(calls, ['dispatch'], '无在学记录 → 必须发起派学');
    assert.ok(logs.some(row => row.meta?.result === 'ok' && row.meta?.action === '偷学派学'));
});

test('偷学快照：真在学时仍然不派学，跳过日志带上条数与历史记录说明', async () => {
    const { service } = await makeStudyService([LEARNING_RECORD, SETTLED_RECORD]);
    const snapshot = await service.getRestaurantAutomationSnapshot({ study: true });
    assert.equal(snapshot.study.studyingCount, 1);

    const { createRestaurantAutomation } = require('../dist/services/restaurant/auto');
    const calls = [];
    const logs = [];
    const automation = createRestaurantAutomation({
        getSnapshot: async () => snapshot,
        processOrders: async () => {},
        restockAll: async () => {},
        cleanTrash: async () => {},
        claimWage: async () => {},
        claimOffline: async () => {},
        dispatchStudy: async () => {
            calls.push('dispatch');
            return { dispatched: true };
        },
        log: (module, message, meta) => logs.push({ module, message, meta }),
        sleep: async () => {},
    });
    await automation.run({ studyDispatch: true });
    assert.deepEqual(calls, [], '真在学时不派学');
    const row = logs.find(item => item.meta?.result === 'skip' && item.meta?.action === '偷学派学');
    assert.ok(row, '应有跳过日志');
    assert.match(row.message, /1 条/, '日志要说明当前在学条数');
    assert.match(row.message, /已学过 1 条不计/, '日志要说明历史记录不计入');
});

test('偷学派学没成时，跳过日志要带真实原因（冷却/无学空间/报错），不能一律说没有可派学的好友菜', async () => {
    const { createRestaurantAutomation } = require('../dist/services/restaurant/auto');
    const logs = [];
    const automation = createRestaurantAutomation({
        getSnapshot: async () => ({
            created: true,
            study: { recallingCount: 0, payableCount: 0, exposableCount: 0, studyingCount: 0, finishedCount: 0 },
        }),
        processOrders: async () => {},
        restockAll: async () => {},
        cleanTrash: async () => {},
        claimWage: async () => {},
        claimOffline: async () => {},
        dispatchStudy: async () => ({ dispatched: false, tried: 0, reason: '可学的好友都在冷却中' }),
        log: (module, message, meta) => logs.push({ module, message, meta }),
        sleep: async () => {},
    });
    await automation.run({ studyDispatch: true });
    const row = logs.find(item => item.meta?.result === 'skip' && item.meta?.action === '偷学派学');
    assert.ok(row);
    assert.match(row.message, /可学的好友都在冷却中/);
});

// F-17：用户报「偷学已经学完，但不会自动交学费」。
//   根因：快照的 payable/payableCount 建在 GetHostLearners 的 learners[].payable_tuition 上（那是「待收学费」），
//         而 PayStudyTuition 只吃 dispatch_id，结算的是「我作为学习者待交的学费」—— 数据源取错，
//         已学完/待结算的 dispatch 永远不在清单里，自动交学费从不触发。
test('偷学快照：待交学费按 dispatch.pending_proficiency 算，learners 的待收学费不再冒充（F-17）', async () => {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    /** 还在学、但已经攒下 6 点待结算熟练度：只有这种才该交学费。 */
    const PENDING_RECORD = {
        dispatch_id: 2001, host_gid: 9006, dish_id: 1900407,
        state: 1, end_reason: 0, start_at: NOW_SEC - 120,
        learned_sec: 120, plan_study_sec: 3600, recall_ready_at: 0,
        pending_proficiency: 6,
    };
    const service = createRestaurantService(createDeps(types, async (_service, method) => {
        if (method === 'GetRestaurant') {
            return { body: encode(types, 'RestaurantGetRestaurantReply', { restaurant: { status: 2 } }) };
        }
        if (method === 'GetStudyDispatches') {
            return {
                body: encode(types, 'RestaurantGetStudyDispatchesReply', {
                    records: [LEARNING_RECORD, RECALLABLE_RECORD, PENDING_RECORD],
                }),
            };
        }
        if (method === 'GetHostLearners') {
            return {
                body: encode(types, 'RestaurantGetHostLearnersReply', {
                    learners: [{
                        learner: {
                            profile: { gid: 8101, name: '来学者' },
                            dispatch_id: 3001, dish_id: 1900402, learned_sec: 100, plan_study_sec: 3600,
                        },
                        payable_tuition: { id: '1034', count: '500' },
                    }],
                }),
            };
        }
        return { body: Buffer.alloc(0) };
    }, NOW_SEC));

    const snapshot = await service.getRestaurantAutomationSnapshot({ study: true });
    assert.equal(snapshot.study.payableCount, 1, '只有 dispatch 侧 pending_proficiency>0 的那条算待交学费');
    assert.equal(snapshot.study.payable[0].dispatchId, '2001');
    assert.equal(snapshot.study.payable[0].pendingProficiency, '6');
    assert.ok(!snapshot.study.payable.some((item) => item.learnerGid), '待收学费不能混进待交学费');
    assert.equal(snapshot.study.recallingCount, 1, '到召回点的那条仍走召回结算');

    const { createRestaurantAutomation } = require('../dist/services/restaurant/auto');
    const calls = [];
    const automation = createRestaurantAutomation({
        getSnapshot: async () => snapshot,
        processOrders: async () => {},
        restockAll: async () => {},
        cleanTrash: async () => {},
        claimWage: async () => {},
        claimOffline: async () => {},
        recallStudy: async (dispatchId) => { calls.push(`recall:${dispatchId}`); },
        payStudyTuition: async (dispatchId) => { calls.push(`tuition:${dispatchId}`); },
        log: () => {},
        sleep: async () => {},
    });
    await automation.run({ studyRecall: true, studyTuition: true });
    assert.deepEqual(calls, ['recall:1004', 'tuition:2001'], '先召回再交学费，且只付 dispatch 侧的待交');
});
