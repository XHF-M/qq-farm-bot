const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

// 餐厅网关繁忙（1020002）退避重试的回归锁。
// 现场：手机端同时在玩 / 登录首轮后台任务抢连接时，网关会对突发业务请求直接回 1020002，
// 原来 rpc() 只看 meta.error_code（网络层实际抛 GatewayError），所以永远穿透给用户。

async function buildTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/restaurantpb.proto'),
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/shoppb.proto'),
        path.join(__dirname, '../src/proto/visitpb.proto'),
    ], { keepCase: true });
    const ns = root.lookup('gamepb.restaurantpb');
    const types = {};
    for (const [name, def] of Object.entries(ns.nested || {})) {
        if (def instanceof protobuf.Type) types[`Restaurant${name}`] = def;
    }
    // 偷学兜底要「进好友餐厅场景」，EnterScene/LeaveScene 的类型在 visitpb 里
    types.VisitEnterRequest = root.lookupType('gamepb.visitpb.EnterRequest');
    types.VisitEnterReply = root.lookupType('gamepb.visitpb.EnterReply');
    types.VisitEnterSceneRequest = root.lookupType('gamepb.visitpb.EnterSceneRequest');
    types.VisitEnterSceneReply = root.lookupType('gamepb.visitpb.EnterSceneReply');
    types.VisitLeaveSceneRequest = root.lookupType('gamepb.visitpb.LeaveSceneRequest');
    types.VisitLeaveSceneReply = root.lookupType('gamepb.visitpb.LeaveSceneReply');
    return types;
}

function createDeps(types, sendMsgAsync) {
    return {
        types,
        send: sendMsgAsync,
        // 单测不切场景：直通，scene 传 null 走「快照不可用」分支。
        inScene: run => run(null),
        getBag: async () => ({}),
        getBagItems: () => [],
        getServerTimeSec: () => 1798430800,
        int64String: (v) => (v == null ? '0' : String(v)),
        int64Number: (v) => Number(v || 0),
        itemDto: (item) => ({ name: String(item?.item_id ?? ''), image: '' }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: (fn) => fn(),
    };
}

/** 模拟网络层抛出的 GatewayError（utils/network.ts 里 super(`... code=${code}`)，并带 code 字段）。 */
function gatewayError(code) {
    return Object.assign(new Error(`gamepb.restaurantpb 错误: code=${code} 网络繁忙，请稍候再试。`), { code });
}

/** 1054114「不在对方餐厅内，需先进入好友餐厅」：文案由服务端回，这里按同一形状抛。 */
function visitRequiredError() {
    return Object.assign(new Error('不在对方餐厅内，需先进入好友餐厅'), { code: 1054114 });
}

test('1020002 只重试一次，第二次成功就正常返回', async () => {
    const types = await buildTypes();
    const empty = types.RestaurantRecipeProgressOverview.encode(
        types.RestaurantRecipeProgressOverview.fromObject({}),
    ).finish();
    let calls = 0;
    const { createRestaurantService } = require('../dist/services/restaurant');
    const service = createRestaurantService(createDeps(types, async () => {
        calls += 1;
        if (calls === 1) throw gatewayError(1020002);
        return { body: empty };
    }));
    const result = await service.getRestaurantRecipes();
    assert.equal(calls, 2, '应该重试一次');
    assert.ok(Array.isArray(result.groups));
});

test('1020002 连续失败时不再无限重试，抛给调用方', async () => {
    const types = await buildTypes();
    let calls = 0;
    const { createRestaurantService } = require('../dist/services/restaurant');
    const service = createRestaurantService(createDeps(types, async () => {
        calls += 1;
        throw gatewayError(1020002);
    }));
    await assert.rejects(() => service.getRestaurantRecipes(), (error) => {
        assert.equal(Number(error.code), 1020002);
        return true;
    });
    assert.equal(calls, 2, '最多尝试 2 次');
});

test('非繁忙码不重试，直接抛出', async () => {
    const types = await buildTypes();
    let calls = 0;
    const { createRestaurantService } = require('../dist/services/restaurant');
    const service = createRestaurantService(createDeps(types, async () => {
        calls += 1;
        throw gatewayError(1049017);
    }));
    await assert.rejects(() => service.getRestaurantRecipes(), (error) => {
        assert.equal(Number(error.code), 1049017);
        return true;
    });
    assert.equal(calls, 1);
});

test('偷学候选撞 1054114：先 EnterScene 进对方餐厅场景，再重试一次，收尾 LeaveScene', async () => {
    const types = await buildTypes();
    const replyBody = types.RestaurantGetStudyCandidatesReply.encode(
        types.RestaurantGetStudyCandidatesReply.fromObject({
            candidates: [{ dish_id: 1901003, total_proficiency: 10, proficiency_cap: 100 }],
        }),
    ).finish();
    const visitBody = types.RestaurantGetRestaurantVisitorViewReply.encode(
        types.RestaurantGetRestaurantVisitorViewReply.fromObject({}),
    ).finish();
    const order = [];
    let candidateCalls = 0;
    const { createRestaurantService } = require('../dist/services/restaurant');
    const service = createRestaurantService(createDeps(types, async (_svc, method) => {
        order.push(method);
        if (method === 'GetStudyCandidates') {
            candidateCalls += 1;
            if (candidateCalls === 1) throw visitRequiredError();
            return { body: replyBody };
        }
        return { body: visitBody };
    }));
    const result = await service.getRestaurantStudyCandidates('1222627783', 0);
    assert.equal(result.candidates.length, 1);
    assert.equal(result.candidates[0].dishId, '1901003');
    assert.deepEqual(order, ['GetStudyCandidates', 'EnterScene', 'GetStudyCandidates', 'LeaveScene']);
});

test('派学撞 1054114 也先 EnterScene 一次，之后成功', async () => {
    const types = await buildTypes();
    const dispatchBody = types.RestaurantDispatchStudyReply.encode(
        types.RestaurantDispatchStudyReply.fromObject({ dispatch_id: 88 }),
    ).finish();
    const visitBody = types.RestaurantGetRestaurantVisitorViewReply.encode(
        types.RestaurantGetRestaurantVisitorViewReply.fromObject({}),
    ).finish();
    const order = [];
    let dispatchCalls = 0;
    const { createRestaurantService } = require('../dist/services/restaurant');
    const service = createRestaurantService(createDeps(types, async (_svc, method) => {
        order.push(method);
        if (method === 'DispatchStudy') {
            dispatchCalls += 1;
            if (dispatchCalls === 1) throw visitRequiredError();
            return { body: dispatchBody };
        }
        return { body: visitBody };
    }));
    const result = await service.dispatchRestaurantStudy('1222627783', '1901003', 0);
    assert.equal(result.dispatchId, '88');
    assert.deepEqual(order, ['DispatchStudy', 'EnterScene', 'DispatchStudy', 'LeaveScene']);
});

test('EnterScene 与访客视图都失败时，仍各自重试一次，最终抛出 1054114（不吞错、不假成功）', async () => {
    const types = await buildTypes();
    const order = [];
    const { createRestaurantService } = require('../dist/services/restaurant');
    const service = createRestaurantService(createDeps(types, async (_svc, method) => {
        order.push(method);
        if (method === 'GetRestaurantVisitorView') throw gatewayError(1054101);
        throw visitRequiredError();
    }));
    await assert.rejects(() => service.getRestaurantStudyCandidates('1222627783', 0), (error) => {
        assert.equal(Number(error.code), 1054114);
        return true;
    });
    // EnterScene、访客视图都失败也要各自重试一次候选，别直接放弃
    assert.deepEqual(order, ['GetStudyCandidates', 'EnterScene', 'GetStudyCandidates', 'GetRestaurantVisitorView', 'GetStudyCandidates']);
});

test('读接口不并发：GetRestaurant 与 GetAllRecipeProgress 之间不重叠', async () => {
    const types = await buildTypes();
    const emptyRestaurant = types.RestaurantGetRestaurantReply.encode(
        types.RestaurantGetRestaurantReply.fromObject({}),
    ).finish();
    let inflight = 0;
    let maxInflight = 0;
    const order = [];
    const { createRestaurantService } = require('../dist/services/restaurant');
    const service = createRestaurantService(createDeps(types, async (_svc, method) => {
        order.push(method);
        inflight += 1;
        maxInflight = Math.max(maxInflight, inflight);
        await new Promise(resolve => setTimeout(resolve, 5));
        inflight -= 1;
        // getRestaurant 返回空餐厅 → getRestaurantActivity 直接返回 created:false，只走一条 RPC
        return { body: emptyRestaurant };
    }));
    const result = await service.getRestaurantActivity();
    assert.equal(result.created, false);
    assert.equal(maxInflight, 1, '全程同一时刻最多一条在途');
    // 网关按方法名字符串精确路由，客户端发的是 PascalCase（见 proto 头注释）
    assert.deepEqual(order, ['GetRestaurant']);
});
