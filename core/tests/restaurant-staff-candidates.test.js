const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

// 餐厅候选雇员字段映射回归锁（2026-12-30）：
//   候选（StaffCandidate）跟在岗 Staff **不是一个形状**，proto 见 restaurantpb.proto:1042-1052：
//     Profile target=1 / RestaurantBrief shop=2 / repeated Buff buffs=3 / int32 state=4 /
//     int64 end_at=5 / RestaurantBrief employer_shop=6 / repeated HireCostPreview hire_costs=7 /
//     int32 working_job=8 / int64 cfg_id=9，HireCostPreview{tier_id,wage,hire_sec}。
//   以前按 staff_id / profile.name / profile.gid / profile.job / hire_state / hire_cost / tier_id
//   读，全是 undefined，而 int64String(undefined) 回 '0'，面板于是整列「0 / 未定 / 档位 0 / —」，
//   5 行候选的 :key 还全撞成 '0'。

async function buildTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/restaurantpb.proto'),
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/shoppb.proto'),
        path.join(__dirname, '../src/proto/itempb.proto'),
    ], { keepCase: true });
    const ns = root.lookup('gamepb.restaurantpb');
    const types = {};
    for (const [name, def] of Object.entries(ns.nested || {})) {
        if (def instanceof protobuf.Type) types[`Restaurant${name}`] = def;
    }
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
        getServerTimeSec: () => 1798430800,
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

const CANDIDATES = [
    {
        target: { gid: 10001, name: '阿福', avatar_url: 'https://x/a.png', avatar_id: 7, source: 2, character_id: 3 },
        state: 1,
        end_at: 1798434400,
        working_job: 1,
        cfg_id: 9001,
        // 服务端档位不一定按 tier_id 升序下发，这里故意打乱
        hire_costs: [
            { tier_id: 3, wage: 3600, hire_sec: 86400 },
            { tier_id: 1, wage: 1200, hire_sec: 21600 },
            { tier_id: 2, wage: 2400, hire_sec: 43200 },
        ],
    },
    {
        // 服务端没给费用预览的候选也要能正常显示，不能整行消失
        target: { gid: 10002, name: '小美', source: 1 },
        working_job: 2,
        cfg_id: 9002,
        hire_costs: [],
    },
];

async function createService() {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const calls = [];
    const service = createRestaurantService(createDeps(types, async (svc, method, payload) => {
        calls.push({ svc, method, payload });
        if (method === 'GetRestaurant') {
            return {
                body: encode(types, 'RestaurantGetRestaurantReply', {
                    restaurant: { status: 2, profile: { name: '测试餐厅', level: 12, exp: 0 } },
                }),
            };
        }
        if (method === 'GetStaffCandidates') {
            return { body: encode(types, 'RestaurantGetStaffCandidatesResponse', { candidates: CANDIDATES }) };
        }
        if (method === 'HireStaff') {
            return {
                body: encode(types, 'RestaurantHireStaffResponse', {
                    results: [{
                        source: 2,
                        gid: 10001,
                        code: 0,
                        staff: { staff_id: 21, cfg_id: 9001, job: 1, profile: { name: '阿福' } },
                    }],
                    total_cost: { id: 1034, count: 1200 },
                }),
            };
        }
        return { body: Buffer.alloc(0) };
    }));
    return { service, calls, types };
}

test('候选雇员：按 StaffCandidate 真实字段映射姓名/gid/岗位/档位/费用', async () => {
    const { service, calls } = await createService();
    const dto = await service.getRestaurantStaff();

    assert.equal(calls.some(call => call.method === 'GetStaffCandidates'), true, '候选要单独拉一次');
    assert.equal(dto.created, true);
    assert.equal(dto.candidates.length, 2);

    const [first, second] = dto.candidates;

    // 身份：gid + name 都来自 candidate.target(Profile)
    assert.equal(first.staffId, '10001', 'staffId 必须是 target.gid，不是不存在的 staff_id');
    assert.equal(first.gid, '10001');
    assert.equal(first.name, '阿福');
    assert.equal(first.avatarUrl, 'https://x/a.png');
    assert.equal(first.avatarId, 7);
    assert.equal(first.cfgId, '9001');
    assert.equal(first.source, 2, 'source 来自 target.source，HireStaff 要原样带回去');

    // 岗位：working_job（1 厨师 / 2 服务员 / 3 保安）
    assert.equal(first.job, 1);
    assert.equal(first.jobName, '厨师');

    // 状态 / 到期时间
    assert.equal(first.hireState, 1, 'hireState 读 candidate.state');
    assert.equal(first.endAt, '1798434400');

    // 档位：hire_costs[] 里最小 tier_id 当默认，名字查 staff_tiers 配置
    assert.equal(first.tierId, 1);
    assert.equal(first.tierName, '6小时');
    assert.equal(first.hireSec, 21600);
    assert.deepEqual(first.hireCost, { itemId: '1034', count: '1200' }, '默认取最便宜档，货币按美食金币 1034');
    assert.deepEqual(
        first.hireCosts.map(cost => [cost.tierId, cost.tierName, cost.count]),
        [[1, '6小时', '1200'], [2, '12小时', '2400'], [3, '24小时', '3600']],
        '三档费用都要带出去，按 tier_id 升序',
    );

    // 没有 hire_costs 的候选：档位/费用留空，但身份与岗位照常
    assert.equal(second.staffId, '10002');
    assert.equal(second.name, '小美');
    assert.equal(second.job, 2);
    assert.equal(second.jobName, '服务员');
    assert.equal(second.tierId, 0);
    assert.equal(second.tierName, '');
    assert.equal(second.hireCost, null);
    assert.deepEqual(second.hireCosts, []);

    assert.notEqual(first.staffId, second.staffId, '候选行的 :key 不能再撞');
});

test('候选雇员：前端 confirmHire 的 payload 能直接喂给 HireStaff，targets 字段对得上', async () => {
    const { service, calls, types } = await createService();
    const dto = await service.getRestaurantStaff();
    const target = dto.candidates[0];

    // 复刻 web/src/components/restaurant/RestaurantPanel.vue:2163-2180 confirmHire 的组装方式
    const payload = {
        cfgId: Number(target.cfgId),
        tierId: Number(target.tierId || 1),
        job: Number(target.job || 2),
        source: Number(target.source || 1),
    };
    const gid = Number(target.gid);
    if (Number.isSafeInteger(gid) && gid > 0) payload.targetId = gid;

    await service.operateRestaurantAction('hire', payload);

    const hireCall = calls.find(call => call.method === 'HireStaff');
    assert.ok(hireCall, '要发 HireStaff');
    const request = types.RestaurantHireStaffRequest.decode(hireCall.payload);
    assert.equal(request.targets.length, 1);
    const sent = request.targets[0];
    assert.equal(Number(sent.cfg_id), 9001);
    assert.equal(Number(sent.tier_id), 1);
    assert.equal(Number(sent.job), 1, '岗位不能再默认成 2');
    assert.equal(Number(sent.source), 2, '来源要带候选的 target.source');
    assert.equal(Number(sent.target_id), 10001, 'target_id 必须是候选的 gid');
});
