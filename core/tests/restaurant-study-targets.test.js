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
        path.join(__dirname, '../src/proto/friendpb.proto'),
        path.join(__dirname, '../src/proto/visitpb.proto'),
    ], { keepCase: true });
    const ns = root.lookup('gamepb.restaurantpb');
    const types = {};
    for (const [name, def] of Object.entries(ns.nested || {})) {
        if (def instanceof protobuf.Type) types[`Restaurant${name}`] = def;
    }
    const friendNs = root.lookup('gamepb.friendpb');
    types.GetAllFriendsRequest = friendNs.lookupType('GetAllRequest');
    types.GetAllFriendsReply = friendNs.lookupType('GetAllReply');
    types.VisitEnterSceneRequest = root.lookupType('gamepb.visitpb.EnterSceneRequest');
    types.VisitEnterSceneReply = root.lookupType('gamepb.visitpb.EnterSceneReply');
    types.VisitLeaveSceneRequest = root.lookupType('gamepb.visitpb.LeaveSceneRequest');
    types.VisitLeaveSceneReply = root.lookupType('gamepb.visitpb.LeaveSceneReply');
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
    const calls = { candidates: [], dispatched: [], visits: [], scene: [] };
    const service = require('../dist/services/restaurant').createRestaurantService(createDeps(types, async (_service, method, payload) => {
        const decode = typeName => types[typeName].decode(payload);
        if (method === 'GetAll') {
            const rows = typeof plan.scene3Friends === 'function' ? plan.scene3Friends() : (plan.scene3Friends || []);
            return { body: encode(types, 'GetAllFriendsReply', { game_friends: rows }) };
        }
        if (method === 'EnterScene' || method === 'LeaveScene') {
            const request = decode(method === 'EnterScene' ? 'VisitEnterSceneRequest' : 'VisitLeaveSceneRequest');
            calls.scene.push({
                method,
                host: String(request.host_gid ?? ''),
                hostType: Number(request.host_type ?? 0),
                sceneId: Number(request.global_scene_id ?? 0),
            });
            return { body: encode(types, method === 'EnterScene' ? 'VisitEnterSceneReply' : 'VisitLeaveSceneReply', {}) };
        }
        if (method === 'GetRestaurantVisitorView') {
            const request = decode('RestaurantGetRestaurantVisitorViewRequest');
            const host = String(request.host_gid ?? '');
            const hostType = Number(request.host_type ?? 0);
            calls.visits.push({ host, hostType });
            const view = typeof plan.visitView === 'function' ? plan.visitView(host, hostType) : null;
            if (view && view.throwCode) {
                throw Object.assign(new Error(`visit 错误: code=${view.throwCode}`), { code: view.throwCode });
            }
            if (!view) throw Object.assign(new Error(`visit 错误: code=1005030`), { code: 1005030 });
            return { body: encode(types, 'RestaurantGetRestaurantVisitorViewReply', { restaurant: view }) };
        }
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

test('自动派学：scene3 好友里 host_type=1 的系统 NPC 直走 BOT 口径，不再先打 host_type=0', async () => {
    const { service, calls } = await createStudyService({
        candidates: (host, hostType) => (host === '21393' && hostType === 1 ? [candidate('1902014')] : []),
        scene3Friends: [{ gid: '21393', open_id: '21393', name: '阿芹', host_type: 1 }],
    });
    const result = await service.autoDispatchRestaurantStudy([], { fast: false });
    assert.equal(result.dispatched, true);
    assert.equal(result.hostGid, '21393');
    assert.deepEqual(calls.candidates, [{ host: '21393', hostType: 1 }], 'NPC 一次就按 host_type=1 问，不该先打 host_type=0');
    assert.deepEqual(calls.dispatched, [{ hostGid: '21393', dishId: '1902014', hostType: 1 }]);
});

test('自动派学：系统 NPC 按 BOT 口径查询失败时不再回退 host_type=0', async () => {
    const { service, calls } = await createStudyService({
        candidates: (_host, hostType) => (hostType === 1 ? { throwCode: 1005030 } : [candidate('1902014')]),
        scene3Friends: [{ gid: '27770', open_id: '27770', name: '小汤', host_type: 1 }],
    });
    const result = await service.autoDispatchRestaurantStudy([]);
    assert.equal(result.dispatched, false);
    assert.deepEqual(calls.candidates, [{ host: '27770', hostType: 1 }], 'BOT 失败后不应再回退真人查询');
    assert.match(result.reason, /系统 NPC/);
});

test('好友餐厅一览：scene3 里 host_type=1 的 NPC 直接走 BOT 口径读取，不先打真人口径', async () => {
    const { service, calls } = await createStudyService({
        scene3Friends: () => [{ gid: '21393', open_id: '21393', name: '阿芹', host_type: 1 }],
        visitView: (_host, hostType) => (hostType === 1 ? { brief: { name: '阿芹的餐厅', level: '23' } } : null),
    });
    const res = await service.getRestaurantFriends(true);
    const row = res.friends.find(f => f.gid === '21393');
    assert.ok(row && row.restaurant, 'NPC 餐厅应能读到');
    assert.equal(row.hostType, 1);
    assert.deepEqual(calls.visits.filter(v => v.host === '21393'), [{ host: '21393', hostType: 1 }], '只打一次 host_type=1');
    assert.deepEqual(calls.scene.filter(s => s.host === '21393').map(s => `${s.method}:${s.hostType}:${s.sceneId}`), [
        'EnterScene:1:3',
        'LeaveScene:1:3',
    ], 'NPC 访客视图要先进它的餐厅场景（host_type=1），读完退出');
});

test('好友餐厅一览：老口径把 NPC 当真人读撞 1005029 后，自动改走 BOT 进场重读', async () => {
    const { service, calls } = await createStudyService({
        // GetAll 没标 host_type（旧协议/旧回包）→ 先按真人 0 读
        scene3Friends: () => [{ gid: '27770', open_id: '27770', name: '小汤' }],
        visitView: (_host, hostType) => {
            if (hostType !== 1) return { throwCode: 1005029 };
            return { brief: { name: '小汤的餐厅', level: '30' } };
        },
    });
    const res = await service.getRestaurantFriends(true);
    const row = res.friends.find(f => f.gid === '27770');
    assert.ok(row && row.restaurant, 'NPC 餐厅应能回退读到');
    assert.equal(row.hostType, 1);
    assert.equal(row.restaurant.name, '小汤的餐厅');
    assert.equal(row.unavailableCode, 0);
    assert.deepEqual(calls.visits.filter(v => v.host === '27770').map(v => v.hostType), [0, 1], '先 0 撞 1005029，再 1 重读');
    assert.deepEqual(calls.scene.filter(s => s.host === '27770').map(s => s.method), ['EnterScene', 'LeaveScene']);
});

test('好友餐厅一览：NPC 按 BOT 进场重读仍失败时保留 1005029 与可读原因', async () => {
    const { service } = await createStudyService({
        scene3Friends: () => [{ gid: '27770', open_id: '27770', name: '小汤', host_type: 1 }],
        visitView: () => ({ throwCode: 1005029 }),
    });
    const res = await service.getRestaurantFriends(true);
    const row = res.friends.find(f => f.gid === '27770');
    assert.equal(row.restaurant, null);
    assert.equal(row.unavailableCode, 1005029);
    assert.match(row.unavailableReason, /同玩互动已关闭/);
});

test('好友餐厅一览：真人好友直读一次，不切场景', async () => {
    const { service, calls } = await createStudyService({
        scene3Friends: () => [{ gid: '1222627783', open_id: '1222627783', name: '🔔', host_type: 0 }],
        visitView: (_host, hostType) => (hostType === 0 ? { brief: { name: '捉过绿蓝', level: '27' } } : null),
    });
    const res = await service.getRestaurantFriends(true);
    const row = res.friends.find(f => f.gid === '1222627783');
    assert.ok(row && row.restaurant);
    assert.equal(row.hostType, 0);
    assert.deepEqual(calls.visits.filter(v => v.host === '1222627783').map(v => v.hostType), [0]);
    assert.equal(calls.scene.filter(s => s.host === '1222627783').length, 0, '真人不进好友场景');
});
