const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');
const { activeStudyTaskTargets } = require('../dist/services/restaurant/study-targets');

/**
 * 定向偷师任务（依据上游 a6fccf10 / study-targets.ts）：
 *   1. 从餐厅任务里识别「去好友 X 的餐厅偷师 Y 菜」，优先读 Task.params，旧回包再从描述识别；
 *   2. 自动派学把定向任务排在最前，用 host_type=1 访问机器人餐厅，并且只派任务指定的那道菜；
 *   3. 已完成/已领取/未解锁的任务不算目标。
 */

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

function createDeps(types, send) {
    return {
        types,
        send,
        inScene: run => run(null),
        getBag: async () => ({}),
        getBagItems: () => [],
        getServerTimeSec: () => Math.floor(Date.now() / 1000),
        int64String: v => (v == null ? '0' : String(v)),
        int64Number: v => Number(v || 0),
        itemDto: item => ({ id: String(item?.id ?? ''), count: String(item?.count ?? '0'), name: String(item?.id ?? ''), image: '' }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: fn => fn(),
        sleep: async () => {},
        log: () => {},
        logWarn: () => {},
    };
}

function encode(types, typeName, object) {
    const type = types[typeName];
    if (!type) throw new Error(`协议类型缺失: ${typeName}`);
    return Buffer.from(type.encode(type.fromObject(object)).finish());
}

function candidate(dishId, extra = {}) {
    return { dish_id: dishId, total_proficiency: 0, proficiency_cap: 100, is_my_cuisine: false, ...extra };
}

async function createStudyService(plan) {
    const types = await buildTypes();
    const calls = { candidates: [], dispatched: [] };
    const service = require('../dist/services/restaurant').createRestaurantService(createDeps(types, async (_service, method, payload) => {
        const decode = typeName => types[typeName].decode(payload);
        if (method === 'GetStudyCandidates') {
            const request = decode('RestaurantGetStudyCandidatesRequest');
            const host = String(request.host_gid ?? '');
            const hostType = Number(request.host_type ?? 0);
            calls.candidates.push({ host, hostType });
            const result = plan.candidates(host, hostType);
            if (result && result.throwCode) {
                throw Object.assign(new Error(`GetStudyCandidates 错误: code=${result.throwCode}`), { code: result.throwCode });
            }
            return { body: encode(types, 'RestaurantGetStudyCandidatesReply', { candidates: result || [] }) };
        }
        if (method === 'DispatchStudy') {
            const request = decode('RestaurantDispatchStudyRequest');
            calls.dispatched.push({
                hostGid: String(request.host_gid ?? ''),
                dishId: String(request.dish_id ?? ''),
                hostType: Number(request.host_type ?? 0),
            });
            return { body: encode(types, 'RestaurantDispatchStudyReply', { dispatch_id: '1' }) };
        }
        throw new Error(`unexpected method ${method}`);
    }));
    return { service, calls };
}

test('定向任务识别：优先读 params，缺 params 时从描述里的好友 GID + 菜名识别', () => {
    const fromParams = activeStudyTaskTargets([{
        desc: '在好友 29309 的餐厅偷师「糖醋里脊」',
        params: ['29309', '1902017'],
        progress: 0, totalProgress: 1, isClaimed: false, isUnlocked: true,
    }]);
    assert.deepEqual(fromParams, [{ gid: '29309', recipeId: 1902017 }]);

    const fromDesc = activeStudyTaskTargets([{
        desc: '去好友 GID:29309 的餐厅偷师「糖醋里脊」',
        progress: 0, totalProgress: 1, isClaimed: false, isUnlocked: true,
    }]);
    assert.deepEqual(fromDesc, [{ gid: '29309', recipeId: 1902017 }]);
});

test('定向任务识别：已领取/已完成/未解锁/非偷师任务都跳过', () => {
    const tasks = [
        { desc: '在好友 29309 的餐厅偷师「糖醋里脊」', params: ['29309', '1902017'], progress: 1, totalProgress: 1, isClaimed: false, isUnlocked: true },
        { desc: '在好友 29309 的餐厅偷师「糖醋里脊」', params: ['29309', '1902017'], progress: 0, totalProgress: 1, isClaimed: true, isUnlocked: true },
        { desc: '在好友 29309 的餐厅偷师「糖醋里脊」', params: ['29309', '1902017'], progress: 0, totalProgress: 1, isClaimed: false, isUnlocked: false },
        { desc: '场景内摆放4套桌椅', params: ['29309'], progress: 0, totalProgress: 4, isClaimed: false, isUnlocked: true },
    ];
    assert.deepEqual(activeStudyTaskTargets(tasks), []);
});

test('自动派学：定向任务排最前，用 host_type=1 且只派任务指定的菜（极速模式也不被更高级好友抢走）', async () => {
    const tasks = [{
        desc: '在好友 88888 的餐厅偷师「冰水」',
        params: ['88888', '1900402'],
        progress: 0, totalProgress: 1, isClaimed: false, isUnlocked: true,
    }];
    const { service, calls } = await createStudyService({
        candidates: (host) => (host === '88888' ? [candidate('1900402')] : [candidate('1900404')]),
    });
    const result = await service.autoDispatchRestaurantStudy(['9001'], { fast: true, tasks });
    assert.equal(result.dispatched, true);
    assert.equal(result.hostGid, '88888');
    assert.equal(result.dishId, '1900402');
    assert.deepEqual(calls.candidates, [{ host: '88888', hostType: 1 }], '定向任务先访问机器人餐厅，host_type=1');
    assert.deepEqual(calls.dispatched, [{ hostGid: '88888', dishId: '1900402', hostType: 1 }]);
});

test('自动派学：任务指定的菜在目标餐厅不可学时跳过该目标，不派别的菜', async () => {
    const tasks = [{
        desc: '在好友 88888 的餐厅偷师「冰水」',
        params: ['88888', '1900402'],
        progress: 0, totalProgress: 1, isClaimed: false, isUnlocked: true,
    }];
    const { service, calls } = await createStudyService({
        candidates: () => [candidate('1900404')],
    });
    const result = await service.autoDispatchRestaurantStudy([], { fast: false, tasks });
    assert.equal(result.dispatched, false);
    assert.equal(result.taskTargets, 1);
    assert.equal(calls.dispatched.length, 0);
});
