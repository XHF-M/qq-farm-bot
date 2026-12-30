const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

// F-35：RecallStudy 抛 1054111（有待缴学费）时降级 PayStudyTuition 结清后继续。
//   依据上游 bdd1a070 / 7a15698c。口径：
//   1. 召回被 1054111 拒绝 → 用「派遣里的 tuition」确认学费币种，美食金币（1034）时自动结清并返回 gain，
//      返回值带 paidTuition=true，日志能说清这条是交完学费才结算的。
//   2. 学费是钻石（1004）→ 抛 RESTAURANT_DIAMOND_PROTECTED，不发 PayStudyTuition（钻石不能自动花）。
//   3. 结清失败 → 抛 RESTAURANT_STUDY_TUITION_BLOCKED，并把这条记进阻塞态：
//      快照的 recalling / studyEndAtMs 摘掉它，下一轮不再对同一条打 RPC（避免失败日志刷屏 + 准点唤醒空转）。
//   4. 不是学费类的错误照旧原样抛出，不能被吞成阻塞。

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
        log: () => {},
        logWarn: () => {},
    };
}

function encode(types, typeName, object) {
    const type = types[typeName];
    if (!type) throw new Error(`协议类型缺失: ${typeName}`);
    return Buffer.from(type.encode(type.fromObject(object)).finish());
}

const NOW_SEC = 1798430800;
const FOOD_COIN = 1034;
const DIAMOND = 1004;

/** 已到召回点、但手里还欠着学费的派遣（服务端 RecallStudy 会回 1054111）。 */
const TUITION_DUE_RECORD = {
    dispatch_id: 1004, host_gid: 9004, dish_id: 1900405,
    state: 2, end_reason: 0, start_at: NOW_SEC - 7200,
    learned_sec: 3600, plan_study_sec: 3600, recall_ready_at: NOW_SEC - 60,
    pending_proficiency: 4,
};

/**
 * 造一个只认偷学三个方法的 service。
 * plan.tuition：派遣里的 tuition 道具；plan.payError：PayStudyTuition 抛的错。
 */
async function makeService(plan = {}) {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const calls = [];
    const record = { ...TUITION_DUE_RECORD, tuition: plan.tuition };
    const service = createRestaurantService(createDeps(types, async (_service, method) => {
        calls.push(method);
        if (method === 'GetRestaurant') {
            return { body: encode(types, 'RestaurantGetRestaurantReply', { restaurant: { status: 2 } }) };
        }
        if (method === 'GetStudyDispatches') {
            return { body: encode(types, 'RestaurantGetStudyDispatchesReply', { records: [record] }) };
        }
        if (method === 'GetHostLearners') {
            return { body: encode(types, 'RestaurantGetHostLearnersReply', { learners: [] }) };
        }
        if (method === 'RecallStudy') {
            if (plan.recallError) throw plan.recallError;
            return {
                body: encode(types, 'RestaurantRecallStudyReply', {
                    end_reason: 3,
                    learned_sec: 3600,
                    gain_result: { gained_proficiency: 4, total_proficiency: 8 },
                }),
            };
        }
        if (method === 'PayStudyTuition') {
            if (plan.payError) throw plan.payError;
            return {
                body: encode(types, 'RestaurantPayStudyTuitionReply', {
                    cost: { id: FOOD_COIN, count: plan.payCost ?? 12 },
                    gain_result: { gained_proficiency: 4, total_proficiency: 8 },
                }),
            };
        }
        throw new Error(`unexpected method ${method}`);
    }, NOW_SEC));
    return { service, calls };
}

const tuitionDueError = () => Object.assign(new Error('RecallStudy 错误: code=1054111'), { code: 1054111 });

test('偷师召回：1054111 有待缴学费时自动结清（美食金币）并返回结算结果（F-35）', async () => {
    const { service, calls } = await makeService({
        recallError: tuitionDueError(),
        tuition: { id: FOOD_COIN, count: 12 },
        payCost: 12,
    });
    const result = await service.recallRestaurantStudy(1004);

    assert.equal(result.paidTuition, true, '这条是交完学费才结算的，必须能被调用方识别');
    assert.equal(result.gain.gainedProficiency, '4');
    assert.equal(result.gain.totalProficiency, '8');
    assert.equal(result.cost.id, String(FOOD_COIN));
    assert.equal(calls.filter(name => name === 'PayStudyTuition').length, 1, '降级只结清一次');
});

test('偷师召回：学费是钻石时不自动结清，抛 RESTAURANT_DIAMOND_PROTECTED 且不再重复打 RPC（F-35）', async () => {
    const { service, calls } = await makeService({
        recallError: tuitionDueError(),
        tuition: { id: DIAMOND, count: 30 },
    });
    await assert.rejects(
        () => service.recallRestaurantStudy(1004),
        error => error.code === 'RESTAURANT_DIAMOND_PROTECTED' && /钻石 ×30/.test(error.message),
    );
    assert.equal(calls.filter(name => name === 'PayStudyTuition').length, 0, '钻石不在自动结清范围');

    // 已进入阻塞态：第二次召回直接失败，不再发 RecallStudy / GetStudyDispatches。
    const before = calls.length;
    await assert.rejects(
        () => service.recallRestaurantStudy(1004),
        error => error.code === 'RESTAURANT_STUDY_TUITION_BLOCKED',
    );
    assert.equal(calls.length, before, '阻塞态下不再对同一条派遣打 RPC（日志不刷屏）');
});

test('偷师召回：结清失败进阻塞态，快照把这条摘出召回清单并给出原因（F-35）', async () => {
    const { service } = await makeService({
        recallError: tuitionDueError(),
        tuition: { id: FOOD_COIN, count: 12 },
        payError: Object.assign(new Error('PayStudyTuition 错误: code=1000020'), { code: 1000020 }),
    });
    await assert.rejects(
        () => service.recallRestaurantStudy(1004),
        error => error.code === 'RESTAURANT_STUDY_TUITION_BLOCKED' && /结清失败/.test(error.message),
    );

    const snapshot = await service.getRestaurantAutomationSnapshot({ study: true });
    assert.equal(snapshot.study.recallingCount, 0, '结不清学费的记录不再进自动召回清单');
    assert.equal(snapshot.study.studyEndAtMs, 0, '也不再驱动极速模式的准点唤醒');
    assert.equal(snapshot.study.tuitionBlockedCount, 1);
    assert.equal(snapshot.study.tuitionBlocked[0].dispatchId, '1004');
    assert.match(snapshot.study.tuitionBlocked[0].reason, /结清失败/);

    // 用户手动结清后清空阻塞态：同一条派遣可以重新尝试召回。
    service.clearStudyTuitionBlock(1004);
    const next = await service.recallRestaurantStudy(1004).catch(error => error);
    assert.equal(next.code, 'RESTAURANT_STUDY_TUITION_BLOCKED', '清理后重新尝试，仍按当前 RPC 结果失败而不是被缓存挡住');
});

test('偷师召回：非学费类错误原样抛出，不会被当成阻塞（F-35）', async () => {
    const { service, calls } = await makeService({
        recallError: Object.assign(new Error('RecallStudy 错误: code=1054105'), { code: 1054105 }),
    });
    await assert.rejects(
        () => service.recallRestaurantStudy(1004),
        error => error.code === 1054105,
    );
    assert.equal(calls.filter(name => name === 'PayStudyTuition').length, 0, '非学费错误不触发结清');
    const snapshot = await service.getRestaurantAutomationSnapshot({ study: true });
    assert.equal(snapshot.study.tuitionBlockedCount, 0, '不是学费错误就不该留阻塞态');
    assert.equal(snapshot.study.recallingCount, 1, '这条仍然算可召回，下一轮继续试');
});
