const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

// 餐厅统一动作入口 operate(action, input) 的协议口径锁（2026-12-29）：
//   对标上游 63359ed 的 actions.ts，补上开业/试做/揭示配方/雇佣/装修保存/商城/活动领奖/拜访好友。
//   这些动作全走 POST /api/restaurant/action，这里按「请求发对了没 → 回包解对了没」逐个锁死。

const RESTAURANT_SERVICE = 'gamepb.restaurantpb.RestaurantService';
const RECIPE_SERVICE = 'gamepb.restaurantpb.RestaurantRecipeService';
const STAFF_SERVICE = 'gamepb.restaurantpb.RestaurantStaffService';
const BUILD_SERVICE = 'gamepb.restaurantpb.RestaurantBuildService';
const STUDY_SERVICE = 'gamepb.restaurantpb.RestaurantStudyService';
const MALL_SERVICE = 'gamepb.mallpb.MallService';
const ACTIVITY_SERVICE = 'gamepb.activitypb.ActivityService';

async function buildTypes() {
    const root = new protobuf.Root();
    await root.load([
        'restaurantpb.proto', 'activitypb.proto', 'mallpb.proto', 'visitpb.proto', 'itempb.proto', 'taskpb.proto',
    ].map(name => path.join(__dirname, '../src/proto', name)), { keepCase: true });
    const types = {};
    const rns = root.lookup('gamepb.restaurantpb').nested || {};
    for (const [name, def] of Object.entries(rns)) {
        if (def instanceof protobuf.Type) types[`Restaurant${name}`] = def;
    }
    for (const full of [
        'gamepb.activitypb.ActivityListRequest',
        'gamepb.activitypb.ActivityListReply',
        'gamepb.activitypb.RestaurantActivityOperateRequest',
        'gamepb.activitypb.ActivityOperateReply',
        'gamepb.mallpb.GetMallListBySlotTypeRequest',
        'gamepb.mallpb.GetMallListBySlotTypeResponse',
        'gamepb.mallpb.PurchaseRequest',
        'gamepb.mallpb.PurchaseResponse',
    ]) {
        types[full.split('.').pop()] = root.lookupType(full);
    }
    for (const [pkg, names] of [
        ['itempb', ['UseRequest', 'UseReply', 'BagRequest', 'BagReply']],
        ['taskpb', ['ClaimDailyRewardRequest', 'ClaimDailyRewardReply']],
    ]) {
        for (const name of names) types[name] = root.lookupType(`gamepb.${pkg}.${name}`);
    }
    types.VisitEnterSceneRequest = root.lookupType('gamepb.visitpb.EnterSceneRequest');
    types.VisitEnterSceneReply = root.lookupType('gamepb.visitpb.EnterSceneReply');
    types.VisitLeaveSceneRequest = root.lookupType('gamepb.visitpb.LeaveSceneRequest');
    types.VisitLeaveSceneReply = root.lookupType('gamepb.visitpb.LeaveSceneReply');
    return types;
}

function encode(types, typeName, object) {
    const type = types[typeName];
    if (!type) throw new Error(`协议类型缺失: ${typeName}`);
    return Buffer.from(type.encode(type.fromObject(object)).finish());
}

function createDeps(types, send) {
    return {
        types,
        send,
        inScene: run => run(null),
        getBag: async () => ({}),
        getBagItems: () => [],
        getServerTimeSec: () => 1798500000,
        int64String: v => (v == null ? '0' : String(v)),
        int64Number: v => Number(v || 0),
        itemDto: item => ({
            id: String(item?.id ?? ''),
            count: String(item?.count ?? '0'),
            name: `物品${String(item?.id ?? '')}`,
            image: '',
        }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: fn => fn(),
    };
}

/** 造一个服务：handlers 是 `方法名 -> (reqDecoded) => replyObject`；未命中的方法直接抛错。 */
async function createService(handlers) {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const calls = [];
    const service = createRestaurantService(createDeps(types, async (svc, method, payload) => {
        calls.push({ svc, method, payload });
        const handler = handlers[method];
        if (!handler) throw new Error(`未预期的 RPC: ${svc}.${method}`);
        const entry = REQUEST_TYPES[method];
        const decoded = entry ? types[entry].decode(payload) : null;
        const reply = await handler(decoded, payload);
        return { body: encode(types, REPLY_TYPES[method], reply) };
    }));
    return { service, calls, types };
}

// 每个方法对应的请求/回包类型名（restaurantpb 的自动带 Restaurant 前缀）
const REQUEST_TYPES = {
    TrialRecipe: 'RestaurantTrialRecipeRequest',
    RevealRecipe: 'RestaurantRevealRecipeRequest',
    HireStaff: 'RestaurantHireStaffRequest',
    GetEmployOverview: 'RestaurantGetEmployOverviewRequest',
    ChangeStaffJob: 'RestaurantChangeStaffJobRequest',
    CreateRestaurant: 'RestaurantCreateRestaurantRequest',
    GetRestaurant: 'RestaurantGetRestaurantRequest',
    PreviewSaveLayout: 'RestaurantPreviewSaveLayoutRequest',
    SaveLayout: 'RestaurantSaveLayoutRequest',
    GetMallListBySlotType: 'GetMallListBySlotTypeRequest',
    Purchase: 'PurchaseRequest',
    List: 'ActivityListRequest',
    Operate: 'RestaurantActivityOperateRequest',
    EnterScene: 'VisitEnterSceneRequest',
    LeaveScene: 'VisitLeaveSceneRequest',
    GetRestaurantVisitorView: 'RestaurantGetRestaurantVisitorViewRequest',
    GetStudyCandidates: 'RestaurantGetStudyCandidatesRequest',
    ProcessOrders: 'RestaurantProcessOrdersRequest',
    RenameRestaurant: 'RestaurantRenameRestaurantRequest',
    PreviewResignEmployment: 'RestaurantPreviewResignEmploymentRequest',
    ResignEmployment: 'RestaurantResignEmploymentRequest',
    ClaimWage: 'RestaurantClaimWageRequest',
    GetEmploymentRecords: 'RestaurantGetEmploymentRecordsRequest',
    TrustCheckStart: 'RestaurantTrustCheckStartRequest',
    TrustCheckDecide: 'RestaurantTrustCheckDecideRequest',
    TrustCheckMarkViewed: 'RestaurantTrustCheckMarkViewedRequest',
    CleanSocialItems: 'RestaurantCleanSocialItemsRequest',
    RestockDish: 'RestaurantRestockDishRequest',
    GetBag: 'RestaurantGetBagRequest',
    Use: 'UseRequest',
    ClaimDailyReward: 'ClaimDailyRewardRequest',
};

const REPLY_TYPES = {
    TrialRecipe: 'RestaurantTrialRecipeReply',
    RevealRecipe: 'RestaurantRevealRecipeReply',
    HireStaff: 'RestaurantHireStaffResponse',
    GetEmployOverview: 'RestaurantGetEmployOverviewResponse',
    ChangeStaffJob: 'RestaurantChangeStaffJobResponse',
    CreateRestaurant: 'RestaurantCreateRestaurantReply',
    GetRestaurant: 'RestaurantGetRestaurantReply',
    PreviewSaveLayout: 'RestaurantPreviewSaveLayoutReply',
    SaveLayout: 'RestaurantSaveLayoutReply',
    GetMallListBySlotType: 'GetMallListBySlotTypeResponse',
    Purchase: 'PurchaseResponse',
    List: 'ActivityListReply',
    Operate: 'ActivityOperateReply',
    EnterScene: 'VisitEnterSceneReply',
    LeaveScene: 'VisitLeaveSceneReply',
    GetRestaurantVisitorView: 'RestaurantGetRestaurantVisitorViewReply',
    GetStudyCandidates: 'RestaurantGetStudyCandidatesReply',
    ProcessOrders: 'RestaurantProcessOrdersReply',
    RenameRestaurant: 'RestaurantRenameRestaurantReply',
    PreviewResignEmployment: 'RestaurantPreviewResignEmploymentResponse',
    ResignEmployment: 'RestaurantResignEmploymentResponse',
    ClaimWage: 'RestaurantClaimWageResponse',
    GetEmploymentRecords: 'RestaurantGetEmploymentRecordsResponse',
    TrustCheckStart: 'RestaurantTrustCheckStartReply',
    TrustCheckDecide: 'RestaurantTrustCheckDecideReply',
    TrustCheckMarkViewed: 'RestaurantTrustCheckMarkViewedReply',
    CleanSocialItems: 'RestaurantCleanSocialItemsReply',
    RestockDish: 'RestaurantRestockDishReply',
    GetBag: 'RestaurantGetBagReply',
    Use: 'UseReply',
    ClaimDailyReward: 'ClaimDailyRewardReply',
};

test('trial：发 TrialRecipe，回包解出 matched / slots / trial_progress', async () => {
    const { service, calls } = await createService({
        TrialRecipe: () => ({
            matched: false,
            slots: [{ ingredient_id: 20001, match: true }, { ingredient_id: 20002, match: false }],
            research_cost: [{ id: 1034, count: 120 }],
            trial_progress: { fail_count: 2, can_reveal: true },
        }),
    });
    const result = await service.operateRestaurantAction('trial', { dishId: 1900402, ingredientIds: [20001, 20002] });
    const sent = calls[0];
    assert.equal(sent.method, 'TrialRecipe');
    assert.equal(sent.svc, RECIPE_SERVICE);
    assert.equal(result.action, 'trial');
    assert.equal(result.matched, false);
    assert.equal(result.slots.length, 2);
    assert.equal(result.slots[0].match, true);
    assert.equal(result.trial.failCount, 2);
    assert.equal(result.trial.canReveal, true);
    assert.equal(result.researchCost[0].id, '1034');
});

test('trial：没给食材直接报参数错误，不发请求', async () => {
    const { service, calls } = await createService({});
    await assert.rejects(
        () => service.operateRestaurantAction('trial', { dishId: 1900402, ingredientIds: [] }),
        err => err.code === 'RESTAURANT_INVALID_INPUT',
    );
    assert.equal(calls.length, 0);
});

test('revealRecipe：发 RevealRecipe，回包 ingredient_ids 映射成食材 DTO', async () => {
    const { service, calls } = await createService({
        RevealRecipe: () => ({ ingredient_ids: [20001, 20002], costs: [{ id: 1034, count: 50 }] }),
    });
    const result = await service.operateRestaurantAction('revealRecipe', { dishId: 1900402 });
    assert.equal(calls[0].method, 'RevealRecipe');
    assert.deepEqual(result.ingredientIds, ['20001', '20002']);
    assert.equal(result.costs[0].id, '1034');
});

test('hire：HireStaff 请求带 source/tier_id/job/cfg_id，回包取 staff 与 total_cost', async () => {
    const { service, calls, types } = await createService({
        HireStaff: () => ({
            results: [{ source: 1, code: 0, staff: { staff_id: 11, cfg_id: 9001, job: 2, profile: { name: '小美' } } }],
            total_cost: { id: 1034, count: 800 },
        }),
    });
    const result = await service.operateRestaurantAction('hire', { cfgId: 9001, tierId: 2, job: 2, source: 1 });
    assert.equal(calls[0].method, 'HireStaff');
    assert.equal(calls[0].svc, STAFF_SERVICE);
    assert.equal(result.hired, true);
    assert.equal(result.staff.name, '小美');
    assert.equal(result.costs[0].id, '1034');
});

test('hire：回包 code>0 抛 RESTAURANT_HIRE_FAILED', async () => {
    const { service } = await createService({
        HireStaff: () => ({ results: [{ code: 1054099 }] }),
    });
    await assert.rejects(
        () => service.operateRestaurantAction('hire', { cfgId: 9001, tierId: 2, job: 2 }),
        err => err.code === 'RESTAURANT_HIRE_FAILED',
    );
});

// 1054326：实网雇休息中的好友（StaffCandidate.state=3）被服务端拒，文案要能直接看懂
test('hire：1054326 映射为好友休息中文案', async () => {
    const { service } = await createService({
        HireStaff: () => ({ results: [{ code: 1054326 }] }),
    });
    await assert.rejects(
        () => service.operateRestaurantAction('hire', { hours: 6, job: 1, source: 2, targetId: 1214550783 }),
        err => err.code === 'RESTAURANT_HIRE_FAILED' && /休息中/.test(err.message) && /1054326/.test(err.message),
    );
});

// F-60 手动雇佣可选时长：协议 HireStaffRequest 没有时长字段，时长就是 HireTarget.tier_id
// （staff_tiers：1=6h / 2=12h / 3=24h）。hours ∈ {6,12,24} 换算成 tier_id，其余值直接报错。
/** 解出某次 HireStaff 调用的请求体，返回 targets（calls[i].payload 是原始 Buffer；int64 解出来是 Long，这里转成 number）。 */
function hireTargets(types, call) {
    return types.RestaurantHireStaffRequest.decode(call.payload).targets.map(t => ({
        ...t,
        tier_id: Number(t.tier_id || 0),
        target_id: Number(t.target_id || 0),
        cfg_id: Number(t.cfg_id || 0),
        job: Number(t.job || 0),
        source: Number(t.source || 0),
    }));
}

test('hire：hours=12 时请求体 tier_id=2（12 小时档），回包带 tierId/hours', async () => {
    const { service, calls, types } = await createService({
        HireStaff: () => ({
            results: [{ source: 1, code: 0, staff: { staff_id: 11, cfg_id: 9001, job: 2, profile: { name: '小美' } } }],
            total_cost: { id: 1034, count: 800 },
        }),
    });
    const result = await service.operateRestaurantAction('hire', { cfgId: 9001, hours: 12, job: 2, source: 1 });
    const targets = hireTargets(types, calls[0]);
    assert.equal(targets.length, 1);
    assert.equal(targets[0].tier_id, 2);
    assert.equal(targets[0].cfg_id, 9001);
    assert.equal(result.hired, true);
    assert.equal(result.tierId, 2);
    assert.equal(result.hours, 12);
});

test('hire：hours 6/24 分别落 tier_id=1/3；snake_case hire_hours 也认', async () => {
    for (const [hours, tier] of [[6, 1], [24, 3]]) {
        const { service, calls, types } = await createService({
            HireStaff: () => ({ results: [{ code: 0, staff: { staff_id: 12, cfg_id: 9002, job: 2, profile: { name: '小刚' } } }] }),
        });
        const result = await service.operateRestaurantAction('hire', { cfgId: 9002, hours });
        assert.equal(hireTargets(types, calls[0])[0].tier_id, tier, `hours=${hours} 应映射到档位 ${tier}`);
        assert.equal(result.hours, hours);
    }
    const { service, calls, types } = await createService({
        HireStaff: () => ({ results: [{ code: 0, staff: { staff_id: 13, cfg_id: 9003, job: 2, profile: { name: '阿珍' } } }] }),
    });
    await service.operateRestaurantAction('hire', { cfgId: 9003, hire_hours: 12 });
    assert.equal(hireTargets(types, calls[0])[0].tier_id, 2);
});

test('hire：不传 hours 行为保持原样（默认档位 1 = 6 小时；显式 tierId 原样透传）', async () => {
    const { service, calls, types } = await createService({
        HireStaff: () => ({ results: [{ code: 0, staff: { staff_id: 11, cfg_id: 9001, job: 2, profile: { name: '小美' } } }] }),
    });
    const def = await service.operateRestaurantAction('hire', { cfgId: 9001 });
    assert.equal(hireTargets(types, calls[0])[0].tier_id, 1);
    assert.equal(def.tierId, 1);
    assert.equal(def.hours, 6);

    const { service: s2, calls: c2, types: t2 } = await createService({
        HireStaff: () => ({ results: [{ code: 0, staff: { staff_id: 11, cfg_id: 9001, job: 2, profile: { name: '小美' } } }] }),
    });
    const explicit = await s2.operateRestaurantAction('hire', { cfgId: 9001, tierId: 2 });
    assert.equal(hireTargets(t2, c2[0])[0].tier_id, 2);
    assert.equal(explicit.hours, 12);
});

test('hire：非法 hours（0/8/"abc"）报 RESTAURANT_INVALID_INPUT，且不发 RPC', async () => {
    for (const bad of [0, 8, 'abc', 3.5, -6]) {
        const { service, calls } = await createService({
            HireStaff: () => ({ results: [{ code: 0 }] }),
        });
        await assert.rejects(
            () => service.operateRestaurantAction('hire', { cfgId: 9001, hours: bad }),
            err => err.code === 'RESTAURANT_INVALID_INPUT',
            `hours=${JSON.stringify(bad)} 应被拒绝`,
        );
        assert.equal(calls.length, 0, `hours=${JSON.stringify(bad)} 不应发出 HireStaff`);
    }
});

test('hire：hours 与 tierId 同时给且不一致报错，一致则放行', async () => {
    const { service, calls, types } = await createService({
        HireStaff: () => ({ results: [{ code: 0, staff: { staff_id: 11, cfg_id: 9001, job: 2, profile: { name: '小美' } } }] }),
    });
    await assert.rejects(
        () => service.operateRestaurantAction('hire', { cfgId: 9001, hours: 12, tierId: 3 }),
        err => err.code === 'RESTAURANT_INVALID_INPUT',
    );
    assert.equal(calls.length, 0);
    await service.operateRestaurantAction('hire', { cfgId: 9001, hours: 12, tierId: 2 });
    assert.equal(hireTargets(types, calls[0])[0].tier_id, 2);
});

test('hire：好友候选（source=2）也能带 hours，tier_id 与 target_id 同包', async () => {
    const { service, calls, types } = await createService({
        HireStaff: () => ({ results: [{ source: 2, code: 0, staff: { staff_id: 21, cfg_id: 0, job: 2, profile: { name: '好友A' } } }] }),
    });
    const result = await service.operateRestaurantAction('hire', { source: 2, targetId: 88888, hours: 24, job: 2 });
    assert.equal(hireTargets(types, calls[0])[0].tier_id, 3);
    assert.equal(hireTargets(types, calls[0])[0].target_id, 88888);
    assert.equal(result.hours, 24);
});

test('create：已开业直接 skipped，不发 CreateRestaurant', async () => {
    const { service, calls } = await createService({
        GetRestaurant: () => ({ restaurant: { profile: { name: '阿马的店', level: 3 } } }),
    });
    const result = await service.operateRestaurantAction('create', { name: '阿马的店', cuisineId: 1 });
    assert.equal(result.skipped, true);
    assert.equal(calls.some(c => c.method === 'CreateRestaurant'), false);
});

test('create：未开业发 CreateRestaurant', async () => {
    const { service, calls } = await createService({
        GetRestaurant: () => ({}),
        CreateRestaurant: () => ({ restaurant: { profile: { name: '阿马的店' } } }),
    });
    const result = await service.operateRestaurantAction('create', { name: '阿马的店', cuisineId: 1 });
    assert.equal(result.skipped, false);
    assert.equal(result.name, '阿马的店');
    assert.equal(calls.filter(c => c.method === 'CreateRestaurant').length, 1);
});

test('saveLayout：先发 PreviewSaveLayout 再 SaveLayout，把 placements 归一成 LayoutChange.added', async () => {
    const { service, calls } = await createService({
        PreviewSaveLayout: () => ({ costs: [{ id: 1034, count: 30 }] }),
        SaveLayout: () => ({ costs: [{ id: 1034, count: 30 }], layout: { layout_id: 1 } }),
    });
    const result = await service.operateRestaurantAction('saveLayout', {
        placements: [{ instanceId: 7, placement: { zone_id: 2, position_x: 3, position_y: 4, direction: 1 } }],
    });
    assert.deepEqual(calls.map(c => c.method), ['PreviewSaveLayout', 'SaveLayout']);
    assert.equal(calls[0].svc, BUILD_SERVICE);
    assert.equal(calls[1].svc, BUILD_SERVICE);
    assert.equal(result.placements, 1);
    assert.equal(result.layoutId, '1');
});

test('saveLayout：预览要扣钻石且没显式 allowDiamond 时拒绝保存，不发 SaveLayout', async () => {
    const { service, calls } = await createService({
        PreviewSaveLayout: () => ({ costs: [{ id: 1004, count: 15 }] }),
        SaveLayout: () => ({ costs: [], layout: { layout_id: 1 } }),
    });
    await assert.rejects(
        () => service.operateRestaurantAction('saveLayout', {
            placements: [{ instanceId: 7, placement: { zone_id: 2, position_x: 3, position_y: 4, direction: 1 } }],
        }),
        err => err.code === 'RESTAURANT_DIAMOND_PROTECTED',
    );
    assert.deepEqual(calls.map(c => c.method), ['PreviewSaveLayout']);
    calls.length = 0;
    const result = await service.operateRestaurantAction('saveLayout', {
        allowDiamond: true,
        placements: [{ instanceId: 7, placement: { zone_id: 2, position_x: 3, position_y: 4, direction: 1 } }],
    });
    assert.equal(result.action, 'saveLayout');
    assert.deepEqual(calls.map(c => c.method), ['PreviewSaveLayout', 'SaveLayout']);
});

test('saveLayout：实际消耗高于预览时拒绝保存（RESTAURANT_PRICE_CHANGED）', async () => {
    const { service, calls } = await createService({
        PreviewSaveLayout: () => ({ costs: [{ id: 1034, count: 40 }] }),
        SaveLayout: () => ({ costs: [], layout: { layout_id: 1 } }),
    });
    await assert.rejects(
        () => service.operateRestaurantAction('saveLayout', {
            expectedCosts: [{ itemId: 1034, amount: 30 }],
            placements: [{ instanceId: 7, placement: { zone_id: 2, position_x: 3, position_y: 4, direction: 1 } }],
        }),
        err => err.code === 'RESTAURANT_PRICE_CHANGED',
    );
    assert.deepEqual(calls.map(c => c.method), ['PreviewSaveLayout']);
});

test('changeStaffJob：复核在岗状态后发 ChangeStaffJob，回执确认岗位', async () => {
    const { service, calls } = await createService({
        GetEmployOverview: () => ({
            employer_state: {
                max_staffs: 4,
                staffs: [{ employment_id: 77, job: 1, can_change_job: true, profile: { name: '阿珍' } }],
                quotas: [{ job: 1, count: 1, max: 0 }, { job: 2, count: 0, max: 0 }],
            },
        }),
        ChangeStaffJob: (req) => ({
            staff: { employment_id: req.employment_id, job: req.job, profile: { name: '阿珍' } },
        }),
    });
    const result = await service.operateRestaurantAction('changeStaffJob', { employmentId: 77, job: 2 });
    assert.equal(result.completed, 1);
    assert.equal(result.from, 1);
    assert.equal(result.job, 2);
    assert.match(result.notice, /阿珍/);
    assert.match(result.notice, /厨师.*服务员/);
    const call = calls.find(c => c.method === 'ChangeStaffJob');
    assert.ok(call);
    assert.equal(call.svc, STAFF_SERVICE);
});

test('changeStaffJob：不可调岗/同岗位/目标岗位满员都在发 RPC 前拒绝', async () => {
    const base = {
        GetEmployOverview: () => ({
            employer_state: {
                max_staffs: 4,
                staffs: [
                    { employment_id: 77, job: 1, can_change_job: false, profile: { name: '阿珍' } },
                    { employment_id: 78, job: 1, can_change_job: true, profile: { name: '小蔡' } },
                    { employment_id: 79, job: 3, can_change_job: true, profile: { name: '保安' } },
                ],
                quotas: [{ job: 1, count: 2, max: 0 }, { job: 2, count: 0, max: 0 }, { job: 3, count: 1, max: 1 }],
            },
        }),
        ChangeStaffJob: () => ({ staff: { employment_id: 78, job: 2 } }),
    };
    const { service, calls } = await createService(base);
    await assert.rejects(
        () => service.operateRestaurantAction('changeStaffJob', { employmentId: 77, job: 2 }),
        err => err.code === 'RESTAURANT_STAFF_JOB_INVALID',
    );
    await assert.rejects(
        () => service.operateRestaurantAction('changeStaffJob', { employmentId: 78, job: 1 }),
        err => err.code === 'RESTAURANT_STAFF_JOB_INVALID',
    );
    await assert.rejects(
        () => service.operateRestaurantAction('changeStaffJob', { employmentId: 79, job: 3 }),
        err => err.code === 'RESTAURANT_STAFF_JOB_INVALID',
    );
    await assert.rejects(
        () => service.operateRestaurantAction('changeStaffJob', { employmentId: 78, job: 3 }),
        err => err.code === 'RESTAURANT_STAFF_JOB_FULL',
    );
    assert.equal(calls.some(c => c.method === 'ChangeStaffJob'), false);
});

test('rebalanceStaffJobs：按灶台数调岗，回执逐个确认并汇总文案', async () => {
    const { service, calls } = await createService({
        GetRestaurant: () => ({
            restaurant: {
                profile: { name: '阿马的店', level: 3 },
                layout: {
                    furnitures: [
                        { instance_id: 1, item_id: 18020001, level: 1 },
                        { instance_id: 2, item_id: 18020001, level: 1 },
                    ],
                },
            },
        }),
        GetEmployOverview: () => ({
            employer_state: {
                max_staffs: 3,
                staffs: [
                    { employment_id: 11, job: 2, can_change_job: true, profile: { name: '小甲' } },
                    { employment_id: 12, job: 2, can_change_job: true, profile: { name: '小乙' } },
                    { employment_id: 13, job: 1, can_change_job: true, profile: { name: '小丙' } },
                ],
                quotas: [{ job: 1, count: 1, max: 0 }, { job: 2, count: 2, max: 0 }, { job: 3, count: 0, max: 1 }],
            },
        }),
        ChangeStaffJob: req => ({
            staff: { employment_id: req.employment_id, job: req.job, profile: { name: `员工${req.employment_id}` } },
        }),
    });
    const result = await service.operateRestaurantAction('rebalanceStaffJobs', { roles: [1, 2, 3] });
    assert.equal(result.action, 'rebalanceStaffJobs');
    assert.equal(result.completed, 2);
    assert.match(result.notice, /已调整 2 名员工岗位/);
    assert.equal(calls.filter(c => c.method === 'ChangeStaffJob').length, 2);
});

test('rebalanceStaffJobs：没有灶台布局时不发 ChangeStaffJob，提示无法计算配比', async () => {
    const { service, calls } = await createService({
        GetRestaurant: () => ({ restaurant: { profile: { name: '阿马的店' }, layout: { furnitures: [] } } }),
        GetEmployOverview: () => ({
            employer_state: { max_staffs: 3, staffs: [{ employment_id: 11, job: 2, can_change_job: true }], quotas: [] },
        }),
    });
    const result = await service.operateRestaurantAction('rebalanceStaffJobs', { roles: [1, 2, 3] });
    assert.equal(result.completed, 0);
    assert.match(result.notice, /未读取到灶台布局/);
    assert.equal(calls.some(c => c.method === 'ChangeStaffJob'), false);
});

test('saveLayout：没给家具报参数错误', async () => {
    const { service } = await createService({});
    await assert.rejects(
        () => service.operateRestaurantAction('saveLayout', { placements: [] }),
        err => err.code === 'RESTAURANT_INVALID_INPUT',
    );
});

test('buyMallGoods：先读商城列表找到商品，再 Purchase', async () => {
    const { service, calls } = await createService({
        GetMallListBySlotType: () => ({
            goods_list: [{
                goods_id: 4001, name: '每日福利', is_available: true, is_free: true,
                reward_items: [{ id: 80041, count: 1 }],
                purchase_limit: { limit_type: 1, bought_count: 0, limit_count: 1 },
            }],
        }),
        Purchase: () => ({ goods_id: 4001, success: true, reward_items: [{ id: 80041, count: 1 }] }),
    });
    const result = await service.operateRestaurantAction('buyMallGoods', { goodsId: 4001 });
    assert.equal(calls[0].method, 'GetMallListBySlotType');
    assert.equal(calls[0].svc, MALL_SERVICE);
    assert.equal(calls.some(c => c.method === 'Purchase'), true);
    assert.equal(result.productId, '4001');
    assert.equal(result.rewards[0].id, '80041');
});

test('buyMallGoods：商城没有该商品抛 RESTAURANT_MALL_PRODUCT_NOT_FOUND', async () => {
    const { service } = await createService({
        GetMallListBySlotType: () => ({ goods_list: [] }),
    });
    await assert.rejects(
        () => service.operateRestaurantAction('buyMallGoods', { goodsId: 9999 }),
        err => err.code === 'RESTAURANT_MALL_PRODUCT_NOT_FOUND',
    );
});

test('claimOpeningAll：按 canClaim 逐个发 Operate（82 任务 / 83 阶段）', async () => {
    const { service, calls } = await createService({
        List: () => ({
            activities: [{
                activity: { activity_id: 2026122801, name: '开业大吉', begin_time: 1798400000, end_time: 1799000000 },
                task: {
                    tier_points: 30,
                    tasks: [
                        { task_id: 1, status: 2, progress: 1, target: 1, reward: [{ id: 1034, count: 100 }] },
                        { task_id: 2, status: 2, progress: 1, target: 1, reward: [{ id: 1034, count: 200 }] },
                        { task_id: 3, status: 1, progress: 0, target: 1 },
                    ],
                    tiers: [{ tier_id: 10, threshold: 10, status: 2, reward: [{ id: 80041, count: 2 }] }],
                },
            }],
        }),
        Operate: req => {
            const operateType = Number(req.operate_type);
            if (operateType === 82) {
                return { activity_id: req.activity_id, operate_type: 82, task_claim: { claimed_task_ids: [Number(req.task_claim.task_id)], awards: [{ id: 1034, count: 100 }] } };
            }
            return { activity_id: req.activity_id, operate_type: 83, task_tier_claim: { claimed_tier_ids: [Number(req.task_tier_claim.tier_id)], awards: [{ id: 80041, count: 2 }] } };
        },
    });
    const result = await service.operateRestaurantAction('claimOpeningAll', {});
    const operateCalls = calls.filter(c => c.method === 'Operate');
    assert.equal(operateCalls.length, 3);
    assert.equal(operateCalls.every(c => c.svc === ACTIVITY_SERVICE), true);
    assert.equal(result.claimed, 3);
    // 合并同类奖励：1034 两笔 100 合成 200，80041 一笔 2
    const byId = Object.fromEntries(result.rewards.map(r => [r.id, r.count]));
    assert.equal(byId['1034'], '200');
    assert.equal(byId['80041'], '2');
});

test('claimBattlePassAll：没有可领档位直接报错', async () => {
    const { service } = await createService({
        List: () => ({
            activities: [{
                activity: { activity_id: 2026123001, name: '爆单计划', begin_time: 1798400000, end_time: 1799000000 },
                growth_fund: { unlocked: true, level: 2, score: 50, tiers: [{ tier_id: 1, group_id: 1, state: 3, reached: true, free_claimed: true, paid_claimed: true }] },
            }],
        }),
    });
    await assert.rejects(
        () => service.operateRestaurantAction('claimBattlePassAll', {}),
        err => err.code === 'RESTAURANT_NOTHING_TO_CLAIM',
    );
});

test('claimBattlePassAll：未解锁档位组的 claimable 预览不触发领取', async () => {
    const { service, calls } = await createService({
        List: () => ({
            activities: [{
                activity: { activity_id: 2026123001, name: '爆单计划', begin_time: 1798400000, end_time: 1799000000 },
                growth_fund: {
                    unlocked: true, level: 8, score: 1800,
                    groups: [
                        { group_id: 1, unlocked: true, level: 8, has_claimable_reward: false,
                          tiers: [{ tier_id: 1, group_id: 1, state: 3, reached: true, free_claimed: false, paid_claimed: true }] },
                        { group_id: 2, unlocked: false, level: 8, has_claimable_reward: false,
                          tiers: [{ tier_id: 1, group_id: 2, state: 2, reached: true, claimable: true }] },
                    ],
                },
            }],
        }),
    });
    const activities = await service.getRestaurantActivities();
    assert.equal(activities.battlePass.claimableCount, 0);
    // 双轨合并后同一 tierId 只剩一行：免费轨道已领（paid_claimed 记该轨道已领），进阶组未解锁不误判可领
    assert.equal(activities.battlePass.tiers.length, 1);
    assert.equal(activities.battlePass.tiers[0].freeCanClaim, false);
    assert.equal(activities.battlePass.tiers[0].paidCanClaim, false);
    assert.equal(activities.battlePass.tiers[0].canClaim, false);
    await assert.rejects(
        () => service.operateRestaurantAction('claimBattlePassAll', {}),
        err => err.code === 'RESTAURANT_NOTHING_TO_CLAIM',
    );
    assert.deepEqual(calls.map(c => c.method), ['List', 'List']);
});

test('爆单计划：按 groups 双轨读 reward、同档合并，计划等级取免费组，阈值取 conditions.target', async () => {
    const { service } = await createService({
        List: () => ({
            activities: [{
                activity: { activity_id: 2026123002, name: '爆单计划', begin_time: 1798400000, end_time: 1799000000 },
                growth_fund: {
                    unlocked: false,
                    level: 0,
                    score: 30,
                    // 顶层 legacy tiers 只带普通档奖励，且同样放在 reward 字段；旧实现会把它误当进阶奖励展示。
                    tiers: [
                        { tier_id: 1, group_id: 1, state: 2, reached: true, reward: [{ id: 1036, count: 50 }] },
                        { tier_id: 2, group_id: 1, state: 2, reached: true, reward: [{ id: 80041, count: 1 }] },
                        { tier_id: 3, group_id: 1, state: 2, reached: true, reward: [{ id: 6021, count: 1 }] },
                    ],
                    groups: [
                        {
                            group_id: 1, unlocked: true, level: 3,
                            tiers: [
                                {
                                    tier_id: 1, group_id: 1, state: 2, reached: true, reward: [{ id: 1036, count: 50 }],
                                    conditions: [{ type: 'score', current_value: 10, target_value: 10, reached: true }],
                                },
                                { tier_id: 2, group_id: 1, state: 2, reached: true, reward: [{ id: 80041, count: 1 }] },
                                { tier_id: 3, group_id: 1, state: 2, reached: true, reward: [{ id: 6021, count: 1 }] },
                            ],
                        },
                        {
                            group_id: 2, unlocked: false,
                            tiers: [
                                { tier_id: 1, group_id: 2, state: 1, reward: [{ id: 101673, count: 1 }] },
                                { tier_id: 2, group_id: 2, state: 1, reward: [{ id: 6022, count: 1 }] },
                                { tier_id: 3, group_id: 2, state: 1, reward: [{ id: 1036, count: 50 }] },
                            ],
                        },
                    ],
                },
            }],
        }),
    });
    const activities = await service.getRestaurantActivities();
    const bp = activities.battlePass;
    assert.ok(bp);
    assert.equal(bp.level, 3, '计划等级取免费组 level，而不是顶层恒为 0 的 level');
    assert.equal(bp.unlocked, false, '仅免费组解锁时整体不算已解锁进阶');
    assert.equal(bp.tiers.length, 3, '同一等级的免费/进阶轨道合并为一行');
    assert.deepEqual(bp.tiers.map(t => t.freeRewards.map(r => [r.id, r.count])), [
        [['1036', '50']],
        [['80041', '1']],
        [['6021', '1']],
    ]);
    assert.deepEqual(bp.tiers.map(t => t.paidRewards.map(r => [r.id, r.count])), [
        [['101673', '1']],
        [['6022', '1']],
        [['1036', '50']],
    ]);
    assert.ok(bp.tiers.every(t => t.freeCanClaim && !t.paidCanClaim));
    assert.equal(bp.claimableCount, 3);
    assert.equal(bp.tiers[0].threshold, 10);
});

test('爆单计划：免费档已领、进阶组已解锁时只看进阶轨道可领', async () => {
    const { service } = await createService({
        List: () => ({
            activities: [{
                activity: { activity_id: 2026123003, name: '爆单计划' },
                growth_fund: {
                    unlocked: true,
                    groups: [
                        {
                            group_id: 1, unlocked: true, level: 1,
                            tiers: [{ tier_id: 1, group_id: 1, state: 3, reached: true, free_claimed: true, reward: [{ id: 1036, count: 50 }] }],
                        },
                        {
                            group_id: 2, unlocked: true, level: 1,
                            tiers: [{ tier_id: 1, group_id: 2, state: 2, reached: true, reward: [{ id: 101673, count: 1 }] }],
                        },
                    ],
                },
            }],
        }),
    });
    const activities = await service.getRestaurantActivities();
    const bp = activities.battlePass;
    assert.equal(bp.unlocked, true);
    assert.equal(bp.level, 1);
    assert.equal(bp.tiers.length, 1);
    assert.equal(bp.tiers[0].freeClaimed, true);
    assert.equal(bp.tiers[0].paidClaimed, false);
    assert.equal(bp.tiers[0].freeCanClaim, false);
    assert.equal(bp.tiers[0].paidCanClaim, true);
    assert.equal(bp.tiers[0].canClaim, true);
    assert.equal(bp.claimableCount, 1);
});

test('claimBattlePassAll：同档免费/进阶两轨都可领时按轨道各发一次领取请求', async () => {
    const requestedTierIds = [];
    const { service, calls } = await createService({
        List: () => ({
            activities: [{
                activity: { activity_id: 2026123004, name: '爆单计划', begin_time: 1798400000, end_time: 1799000000 },
                growth_fund: {
                    unlocked: true,
                    groups: [
                        {
                            group_id: 1, unlocked: true, level: 1,
                            tiers: [{ tier_id: 1, group_id: 1, state: 2, reached: true, reward: [{ id: 1036, count: 50 }] }],
                        },
                        {
                            group_id: 2, unlocked: true, level: 1,
                            tiers: [{ tier_id: 1, group_id: 2, state: 2, reached: true, reward: [{ id: 101673, count: 1 }] }],
                        },
                    ],
                },
            }],
        }),
        Operate: (req) => {
            const tierId = Number(req.growth_fund_claim?.tier_id);
            requestedTierIds.push(tierId);
            return {
                activity_id: req.activity_id,
                operate_type: 76,
                growth_fund_claim: {
                    claimed_tiers: [{ group_id: 1, tier_id: tierId }],
                    awards: [{ id: 1036, count: 1 }],
                },
            };
        },
    });
    const result = await service.operateRestaurantAction('claimBattlePassAll', {});
    const operateCalls = calls.filter(c => c.method === 'Operate');
    assert.equal(operateCalls.length, 2, '合并后的单档里免费+进阶两条轨道都要各发一次领取请求');
    assert.deepEqual(requestedTierIds, [1, 1]);
    assert.equal(result.claimed, 2);
});

test('visitFriend：EnterScene → 访客视图 → 学菜候选 → LeaveScene', async () => {
    const { service, calls } = await createService({
        EnterScene: () => ({ global_scene_id: 3 }),
        GetRestaurantVisitorView: () => ({
            restaurant: {
                brief: { name: '好友的店', level: 5, cuisine_id: 2, coin: 100 },
                dish_slots: { main_slot: [{ dish_id: 1900402, unlocked: true }] },
            },
        }),
        GetStudyCandidates: () => ({ candidates: [{ dish_id: 1900402, total_proficiency: 10, proficiency_cap: 100, is_my_cuisine: true }] }),
        LeaveScene: () => ({}),
    });
    const result = await service.operateRestaurantAction('visitFriend', { gid: '123456' });
    assert.deepEqual(calls.map(c => c.method), ['EnterScene', 'GetRestaurantVisitorView', 'GetStudyCandidates', 'LeaveScene']);
    assert.equal(calls[2].svc, STUDY_SERVICE);
    assert.equal(result.visit.gid, '123456');
    assert.equal(result.visit.restaurant.name, '好友的店');
    assert.equal(result.visit.studyCandidates.length, 1);
});

test('visitFriend：GID 非法直接报错', async () => {
    const { service, calls } = await createService({});
    await assert.rejects(
        () => service.operateRestaurantAction('visitFriend', { gid: 'abc' }),
        err => err.code === 'RESTAURANT_INVALID_INPUT',
    );
    assert.equal(calls.length, 0);
});

test('未知动作抛 RESTAURANT_UNKNOWN_ACTION', async () => {
    const { service } = await createService({});
    await assert.rejects(
        () => service.operateRestaurantAction('nope', {}),
        err => err.code === 'RESTAURANT_UNKNOWN_ACTION',
    );
});

test('placeRestaurantOrders：按空闲桌椅上报落座订单，client_order_id 唯一', async () => {
    const { service, calls } = await createService({
        GetRestaurant: () => ({
            restaurant: {
                profile: { restaurant_level: 5 },
                layout: {
                    furnitures: [
                        { instance_id: 101, item_id: 18010001 },
                        { instance_id: 102, item_id: 18010001 },
                        { instance_id: 103, item_id: 18010001 },
                        { instance_id: 201, item_id: 18020001 },
                    ],
                },
                open_orders: [{ order_id: 1, place_id: 101, checkout_at_ms: 1798500010000 }],
            },
        }),
        ProcessOrders: (req) => {
            const orders = (req.orders || []).map(o => ({
                placeId: Number(o.place_id),
                clientOrderId: Number(o.client_order_id),
            }));
            assert.equal(orders.length, 2);
            assert.deepEqual(orders.map(o => o.placeId), [102, 103]);
            assert.notEqual(orders[0].clientOrderId, orders[1].clientOrderId);
            assert.ok(Number(req.timestamp) > 0);
            return {
                accepted_orders: [
                    { order_id: 2, place_id: 102, client_order_id: orders[0].clientOrderId },
                    { order_id: 3, place_id: 103, client_order_id: orders[1].clientOrderId },
                ],
                flow_control: { token_window: 10, max_speedup_rate: 2, speedup_threshold: 3 },
            };
        },
    });
    const result = await service.placeRestaurantOrders({ count: 3 });
    assert.deepEqual(calls.map(c => c.method), ['GetRestaurant', 'ProcessOrders']);
    assert.equal(result.placed, 2);
    assert.equal(result.freePlaces, 2);
    assert.equal(result.flowControl.tokenWindow, '10');
    assert.equal(result.accepted.length, 2);
});

test('placeRestaurantOrders：没有空闲桌椅直接跳过，不发 ProcessOrders', async () => {
    const { service, calls } = await createService({
        GetRestaurant: () => ({
            restaurant: {
                layout: { furnitures: [{ instance_id: 101, item_id: 18010001 }] },
                open_orders: [{ order_id: 1, place_id: 101 }],
            },
        }),
    });
    const result = await service.placeRestaurantOrders();
    assert.deepEqual(calls.map(c => c.method), ['GetRestaurant']);
    assert.equal(result.placed, 0);
    assert.equal(result.skipped, true);
});

// ===== fb611edd 拆件：资料 / 兼职 / 社交 / 道具 / 逐槽位补货 =====

test('rename：先读旧名再发 RenameRestaurant，回包新 profile', async () => {
    const { service, calls } = await createService({
        GetRestaurant: () => ({ restaurant: { profile: { name: '老店' } } }),
        RenameRestaurant: req => ({ profile: { name: req.name } }),
    });
    const result = await service.operateRestaurantAction('rename', { name: '新店' });
    assert.deepEqual(calls.map(c => c.method), ['GetRestaurant', 'RenameRestaurant']);
    assert.equal(result.name, '新店');
    assert.match(result.notice, /已改名为「新店」/);
});

test('兼职三连：预览辞职 / 辞职结算 / 领取工资都带 employment_id', async () => {
    const { service, calls } = await createService({
        PreviewResignEmployment: req => ({ employment_id: req.employment_id, lost_wage: 120 }),
        ResignEmployment: () => ({ wage: { id: 1001, count: 300 } }),
        ClaimWage: req => ({ employment_ids: req.employment_ids, wage: { id: 1001, count: 500 } }),
    });
    const preview = await service.operateRestaurantAction('previewResign', { employmentId: 42 });
    assert.equal(preview.lostWage, 120);
    const resign = await service.operateRestaurantAction('resign', { employment_id: 42 });
    assert.equal(resign.rewards[0].count, '300');
    const wage = await service.operateRestaurantAction('claimWage', { employmentIds: [42, 43] });
    assert.equal(wage.completed, 2);
    assert.equal(wage.rewards[0].count, '500');
    assert.deepEqual(calls.map(c => c.method), [
        'PreviewResignEmployment', 'ResignEmployment', 'ClaimWage',
    ]);
});

test('员工互动：Start / Decide / MarkViewed 各走对应 TrustCheck RPC', async () => {
    const { service, calls } = await createService({
        TrustCheckStart: req => ({ trust_check: { check_id: 7, next_action: 2, sender_option: req.option } }),
        TrustCheckDecide: req => ({ trust_check: { check_id: req.check_id, next_action: 3 } }),
        TrustCheckMarkViewed: () => ({}),
    });
    const start = await service.operateRestaurantAction('trustCheckStart', { employmentId: 9, option: 3 });
    assert.equal(start.trustCheck.checkId, '7');
    const decide = await service.operateRestaurantAction('trustCheckDecide', { employmentId: 9, checkId: 7, option: 2 });
    assert.equal(decide.trustCheck.nextAction, 3);
    const viewed = await service.operateRestaurantAction('trustCheckMarkViewed', { employmentId: 9, checkId: 7 });
    assert.match(viewed.notice, /已读/);
    assert.deepEqual(calls.map(c => c.method), [
        'TrustCheckStart', 'TrustCheckDecide', 'TrustCheckMarkViewed',
    ]);
});

test('cleanSocialItems：带好友 GID 时先 EnterScene 再清理，最后 LeaveScene', async () => {
    const { service, calls } = await createService({
        EnterScene: () => ({ global_scene_id: 3 }),
        CleanSocialItems: () => ({ cleaned_count: 3, social_items: [{ instance_id: 11, item_id: 390001 }] }),
        LeaveScene: () => ({}),
    });
    const result = await service.operateRestaurantAction('cleanSocialItems', { hostGid: '123456' });
    assert.equal(result.cleaned, 3);
    assert.equal(result.socialItems[0].itemId, '390001');
    assert.deepEqual(calls.map(c => c.method), ['EnterScene', 'CleanSocialItems', 'LeaveScene']);
});

test('claimDailyReward：档位去重后 point_ids 编码进 ClaimDailyReward', async () => {
    const { service, calls } = await createService({
        ClaimDailyReward: req => ({ items: [{ id: 1036, count: 5 }] }),
    });
    const result = await service.operateRestaurantAction('claimDailyReward', { type: 1, pointIds: [3, 3, 5] });
    assert.equal(result.completed, 2);
    assert.equal(result.rewards[0].count, '5');
    assert.deepEqual(calls.map(c => c.method), ['ClaimDailyReward']);
});

test('useItem：外卖道具先读场景背包拿 uid，再带 use_config_id 发 Use', async () => {
    const { service, calls } = await createService({
        GetBag: () => ({ physical_items: [{ id: 80041, count: 2, uid: '9988' }] }),
        Use: () => ({ used_items: [{ id: 80041, count: 1 }], items: [{ id: 1036, count: 2 }] }),
    });
    const result = await service.operateRestaurantAction('useItem', { itemId: 80041, count: 1 });
    assert.deepEqual(calls.map(c => c.method), ['GetBag', 'Use']);
    assert.equal(result.used, 1);
    assert.equal(result.rewards[0].count, '2');
});

test('一键补货：all=true 不再发 all，而是按缺口逐槽位 RestockDish', async () => {
    const { service, calls } = await createService({
        GetRestaurant: () => ({
            restaurant: {
                profile: { level: 20 },
                dish_slots: {
                    main_slot: [
                        { slot_id: 1, slot_type: 1, dish_id: 1901001, remaining: 2, capacity: 10, unlocked: true },
                        { slot_id: 2, slot_type: 1, dish_id: 1901002, remaining: 10, capacity: 10, unlocked: true },
                    ],
                    side_slot: [
                        { slot_id: 3, slot_type: 2, dish_id: 1900401, remaining: 0, capacity: 8, unlocked: true },
                    ],
                },
            },
        }),
        RestockDish: req => ({ slots: [{ slot_id: req.slot.slot_id, dish_id: req.slot.dish_id, remaining: 10, capacity: 10 }] }),
    });
    const result = await service.restockRestaurantDish(undefined, true);
    assert.equal(result.completed, 2);
    assert.deepEqual(result.failures, []);
    assert.deepEqual(calls.map(c => c.method), ['GetRestaurant', 'RestockDish', 'RestockDish']);
});

test('getRestaurantEmploymentRecords：映射雇佣记录与待结算奖励，供自动领工资退避判定', async () => {
    const { service, calls } = await createService({
        GetEmploymentRecords: () => ({
            records: [{
                employment_id: 11, job: 2, end_at: 1800000000, reason: 1, claimed_at: 0,
                claimable_rewards: [{ id: 1034, count: 300 }],
            }],
            pending_rewards: [{ id: 1034, count: 300 }],
        }),
    });
    const result = await service.getRestaurantEmploymentRecords();
    assert.equal(calls[0].method, 'GetEmploymentRecords');
    assert.equal(result.records.length, 1);
    assert.equal(result.records[0].employmentId, '11');
    assert.equal(result.records[0].endMs, 1800000000000);
    assert.equal(result.records[0].claimableRewards[0].itemId, '1034');
    assert.equal(result.records[0].claimableRewards[0].amount, '300');
    assert.equal(result.pendingRewards[0].itemId, '1034');
    assert.equal(result.pendingRewards[0].amount, '300');
});

// ---- 2026-12-31：离线收益领取修复（没有到点订单也要发 ProcessOrders） ----

test('claimRestaurantOffline：有离线结算时即使没有到点订单也发 ProcessOrders，不再被 skipped 拦下', async () => {
    let reads = 0;
    const { service, calls } = await createService({
        GetRestaurant: () => {
            reads += 1;
            if (reads === 1) {
                return {
                    restaurant: {
                        status: 2,
                        profile: { level: 5 },
                        offline_settlement: {
                            offline_seconds: 600,
                            started_at_ms: 1798430000000,
                            main_sold_count: 5,
                            side_sold_count: 3,
                            coin: 1200,
                            exp: 30,
                        },
                    },
                };
            }
            return { restaurant: { status: 2, profile: { level: 5 } } };
        },
        ProcessOrders: (req) => {
            assert.equal((req.orders || []).length, 0, '不模拟顾客落座');
            assert.equal((req.checkout_order_ids || []).length, 0, '没有到点订单也要发');
            assert.ok(Number(req.timestamp) > 0, '必须带毫秒 timestamp');
            return { receipts: [] };
        },
    });
    const result = await service.claimRestaurantOffline();
    assert.equal(result.claimed, true);
    assert.equal(result.skipped, undefined, '不能再被 processRestaurantOrders 的 skipped 短路');
    assert.equal(result.coin, '1200');
    assert.equal(result.exp, '30');
    assert.equal(result.offlineSeconds, 600);
    assert.equal(result.mainSoldCount, 5);
    assert.equal(result.sideSoldCount, 3);
    assert.equal(result.cleared, true, '回读后 offline_settlement 已清');
    assert.deepEqual(calls.map(c => c.method), ['GetRestaurant', 'GetRestaurant', 'ProcessOrders', 'GetRestaurant']);
});

test('claimRestaurantOffline：没有离线结算（或全 0 空壳）不发 ProcessOrders', async () => {
    const { service, calls } = await createService({
        GetRestaurant: () => ({
            restaurant: {
                status: 2,
                profile: { level: 5 },
                offline_settlement: { offline_seconds: 0, main_sold_count: 0, side_sold_count: 0, coin: 0, exp: 0 },
            },
        }),
    });
    const result = await service.claimRestaurantOffline();
    assert.equal(result.claimed, false);
    assert.equal(result.reason, 'empty-settlement');
    assert.deepEqual(calls.map(c => c.method), ['GetRestaurant']);
});

test('processRestaurantOrders：默认没有到点订单仍然 skipped，不误发请求', async () => {
    const { service, calls } = await createService({
        GetRestaurant: () => ({ restaurant: { status: 2, profile: { level: 5 } } }),
    });
    const result = await service.processRestaurantOrders();
    assert.equal(result.skipped, true);
    assert.deepEqual(calls.map(c => c.method), ['GetRestaurant']);
});
