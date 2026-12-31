const assert = require('node:assert/strict');
const test = require('node:test');
const {
    staffVacancy,
    staffBuffMatchesRole,
    staffBuffIsRoleSpecific,
    collectActiveStaffBuffs,
    evaluateStaffBuffsForRole,
    selectBestHirePlan,
    autoHireStaff,
    countStoves,
    computeRoleTargets,
    computeRebalanceTargets,
    planRoleRebalance,
    autoClaimWage,
    isNoClaimableWageError,
    STAFF_HIRE_HOURS_OPTIONS,
    HIRE_MAX_ROUNDS_PER_TICK,
} = require('../dist/services/restaurant/auto-staff');

/**
 * F-23 自动雇佣回归：core/src/services/restaurant/auto-staff.ts
 *
 * 三条最容易写错的口径（文件头注释第 1-3 条）：
 *   1. `StaffQuota.max === 0` = 该岗位**无单岗上限**，只受 total capacity 限制；
 *      把它当「没有位置」会让厨师/服务员永远招不满（上游旧实现的 bug）。
 *   2. source=1 系统 NPC 按 cfg_id 认人且 target.gid 必须是 0/空；source=2 好友按 gid 认人。
 *   3. 特长打分只看净增益：同 type 更高等级 = 0，同 type 同等级但 effectValue 更高 = 0.5。
 */

const NPC_SEAT = (cfgId, buffs = [], extra = {}) => ({
    source: 1,
    gid: '0',
    cfgId,
    job: 1,
    hireState: 1,
    employerShop: false,
    name: `员工 ${cfgId}`,
    buffs,
    hireCosts: [{ tierId: 1, hireSec: 12 * 3600, count: 100 }],
    ...extra,
});

const FRIEND = (gid, extra = {}) => ({
    source: 2,
    gid,
    cfgId: '0',
    job: 0,
    hireState: 1,
    employerShop: false,
    name: `好友 ${gid}`,
    buffs: [],
    hireCosts: [{ tierId: 1, hireSec: 12 * 3600, count: 100 }],
    ...extra,
});

function planInput(overrides = {}) {
    return {
        staffs: [],
        capacity: 4,
        quotas: [
            { job: 1, count: 0, max: 0 },
            { job: 2, count: 0, max: 0 },
            { job: 3, count: 0, max: 1 },
        ],
        candidates: [],
        activeByType: new Map(),
        roles: [1],
        hours: 12,
        coinLimit: 0,
        availableCoins: 1000,
        ...overrides,
    };
}

test('自动雇佣：StaffQuota.max=0 表示该岗位无单岗上限，只受总人数限制（不能当没有位置）', () => {
    const staffs = [{ job: 1, cfgId: '1', source: 1 }];
    // max=0 + 已雇 1 个厨师：仍然有空位（旧实现把 0 当上限 0，这里会 false）
    assert.equal(staffVacancy(staffs, 4, [{ job: 1, count: 1, max: 0 }], 1), true);
    // 总人数满了才算没位置
    assert.equal(staffVacancy(staffs, 1, [{ job: 1, count: 1, max: 0 }], 1), false);
    // 有上限的岗位（安保 max=1）招满即无位
    assert.equal(staffVacancy([{ job: 3 }], 4, [{ job: 3, count: 1, max: 1 }], 3), false);
    assert.equal(staffVacancy([], 4, [{ job: 3, count: 0, max: 1 }], 3), true);
});

test('自动雇佣：岗位配额与本岗在岗数不一致（服务端快照不同步）时不按空岗处理', () => {
    const staffs = [{ job: 1 }, { job: 1 }];
    // 配额说只有 1 人、实际在岗 2 人：快照不可信，宁可这轮不招
    assert.equal(staffVacancy(staffs, 8, [{ job: 1, count: 1, max: 0 }], 1), false);
    // 同一个岗位返回了两行配额：口径不明，同样跳过
    assert.equal(staffVacancy(staffs, 8, [{ job: 1, count: 2, max: 0 }, { job: 1, count: 2, max: 0 }], 1), false);
    // 没有该岗位的配额行：不招
    assert.equal(staffVacancy(staffs, 8, [{ job: 2, count: 0, max: 0 }], 1), false);
});

test('自动雇佣：特长打分只看净增益——重复同档=0，同档更高 effectValue=0.5，全新 type=整档', () => {
    const active = new Map([[1, { grade: 2, effectValue: 5 }]]);
    const repeat = evaluateStaffBuffsForRole(
        [{ type: 1, grade: 2, effectValue: 5, scopeRole: 1, scopeKind: 0, name: '刀工' }], 1, active,
    );
    assert.equal(repeat.gradeGain, 0);
    assert.equal(repeat.hasMatchingBuff, 1);
    assert.equal(repeat.backupGrade, 2);

    const halfTier = evaluateStaffBuffsForRole(
        [{ type: 1, grade: 2, effectValue: 9, scopeRole: 1, scopeKind: 0, name: '刀工' }], 1, active,
    );
    assert.equal(halfTier.gradeGain, 0.5);

    const upgrade = evaluateStaffBuffsForRole(
        [{ type: 1, grade: 4, effectValue: 5, scopeRole: 1, scopeKind: 0, name: '刀工' }], 1, active,
    );
    assert.equal(upgrade.gradeGain, 2);

    const brandNew = evaluateStaffBuffsForRole([
        { type: 7, grade: 3, effectValue: 0, scopeRole: 1, scopeKind: 0, name: '火候' },
        { type: 8, grade: 1, effectValue: 0, scopeRole: 0, scopeKind: 1, name: '通用' },
    ], 1, active);
    assert.equal(brandNew.gradeGain, 4);
    assert.equal(brandNew.newTypeCount, 2);
    assert.equal(brandNew.peakGrade, 3);
    // type8 是通用类（scopeKind=1），不算专岗命中
    assert.equal(brandNew.exactRoleMatch, 1);
});

test('自动雇佣：NPC 候选要求 cfg_id 有效、target.gid 为 0、且不是已雇或别人店里的员工', () => {
    const base = planInput();
    // gid 非 0 → 视为别人店里的员工，跳过
    assert.equal(selectBestHirePlan({ ...base, candidates: [NPC_SEAT(11, [], { gid: '777' })] }), null);
    // 已雇同一个 cfg_id：不再招第二个
    assert.equal(selectBestHirePlan({
        ...base,
        staffs: [{ job: 1, cfgId: '11', source: 1 }],
        quotas: [{ job: 1, count: 1, max: 0 }],
        candidates: [NPC_SEAT(11)],
    }), null);
    // employer_shop=true（已经在别人店里干活）、hireState!=1（不可雇）都跳过
    assert.equal(selectBestHirePlan({ ...base, candidates: [NPC_SEAT(11, [], { employerShop: true })] }), null);
    assert.equal(selectBestHirePlan({ ...base, candidates: [NPC_SEAT(11, [], { hireState: 2 })] }), null);
    // 正常 NPC：按 cfg_id 派工
    const plan = selectBestHirePlan({ ...base, candidates: [NPC_SEAT(11)] });
    assert.equal(plan.source, 1);
    assert.equal(plan.cfgId, 11);
    assert.equal(plan.targetId, '');
    assert.equal(plan.role, 1);
});

test('自动雇佣：好友候选要 allowFriend 且不能是自己/黑名单/已在岗，working_job=0 可按空岗自由安排', () => {
    const base = planInput();
    // 没开「允许雇好友」：source=2 一概不选
    assert.equal(selectBestHirePlan({ ...base, candidates: [FRIEND('9001')] }), null);
    const allow = { ...base, allowFriend: true };
    assert.equal(selectBestHirePlan({ ...allow, candidates: [FRIEND('0')] }), null);
    assert.equal(selectBestHirePlan({ ...allow, blockedGids: new Set(['9001']), candidates: [FRIEND('9001')] }), null);
    assert.equal(selectBestHirePlan({
        ...allow,
        staffs: [{ job: 1, cfgId: '0', gid: '9001', source: 2 }],
        quotas: [{ job: 1, count: 1, max: 0 }, { job: 2, count: 0, max: 0 }, { job: 3, count: 0, max: 1 }],
        candidates: [FRIEND('9001')],
    }), null);
    // working_job 只是默认岗位，雇用时可以改工种：job=0 或指向别的岗位都能按空岗派工
    const plan = selectBestHirePlan({ ...allow, candidates: [FRIEND('9001', { job: 0 })] });
    assert.equal(plan.source, 2);
    assert.equal(plan.targetId, '9001');
    const reassigned = selectBestHirePlan({ ...allow, candidates: [FRIEND('9002', { job: 3 })] });
    assert.equal(reassigned.source, 2);
    assert.equal(reassigned.targetId, '9002');
    assert.equal(reassigned.role, 1, '好友默认保安也能雇成厨师（岗位可自由改）');
});

test('自动雇佣：档位按时长匹配（hire_sec = hours*3600），工资超上限或余额不足都不选', () => {
    const base = planInput();
    // 档位是 12h 的，但这次要雇 6h：没有可用档位
    assert.equal(selectBestHirePlan({ ...base, hours: 6, candidates: [NPC_SEAT(11)] }), null);
    // hours 不是 6/12/24 时自动雇佣入口直接拒绝
    assert.deepEqual(STAFF_HIRE_HOURS_OPTIONS, [6, 12, 24]);
    // 单次工资上限 50 < 档位 100
    assert.equal(selectBestHirePlan({ ...base, coinLimit: 50, candidates: [NPC_SEAT(11)] }), null);
    // 余额不足
    assert.equal(selectBestHirePlan({ ...base, availableCoins: 10, candidates: [NPC_SEAT(11)] }), null);
    // 免费档位（count=0）不受余额限制
    const free = selectBestHirePlan({
        ...base,
        availableCoins: 0,
        coinLimit: 10,
        candidates: [NPC_SEAT(11, [], { hireCosts: [{ tierId: 1, hireSec: 12 * 3600, count: 0 }] })],
    });
    assert.equal(free.wage, 0);
});

test('自动雇佣：排序为「有净增益 > 增益大 > 新 type 多 > 专岗命中 > 便宜」', () => {
    const base = planInput({ capacity: 8, roles: [1], quotas: [{ job: 1, count: 0, max: 0 }] });
    const active = new Map([[1, { grade: 2, effectValue: 5 }]]);
    // 有增益的胜过纯重复（gradeGain=0）
    const plan = selectBestHirePlan({
        ...base,
        activeByType: active,
        candidates: [
            NPC_SEAT(11, [{ type: 1, grade: 2, effectValue: 5, scopeRole: 1, scopeKind: 0, name: '刀工' }]),
            NPC_SEAT(12, [{ type: 5, grade: 1, effectValue: 0, scopeRole: 1, scopeKind: 0, name: '火候' }]),
        ],
    });
    assert.equal(plan.cfgId, 12);

    // 增益相同时：新 type 更多者优先
    const tieGain = selectBestHirePlan({
        ...base,
        candidates: [
            NPC_SEAT(21, [{ type: 3, grade: 3, effectValue: 0, scopeRole: 1, scopeKind: 0, name: '甲' }]),
            NPC_SEAT(22, [
                { type: 3, grade: 2, effectValue: 0, scopeRole: 0, scopeKind: 1, name: '甲' },
                { type: 4, grade: 1, effectValue: 0, scopeRole: 0, scopeKind: 1, name: '乙' },
            ]),
        ],
    });
    assert.equal(tieGain.cfgId, 22);
    assert.equal(tieGain.newTypeCount, 2);

    // 两者都无特长（同增益 0）：便宜的优先
    const cheap = selectBestHirePlan({
        ...base,
        candidates: [
            NPC_SEAT(31, [], { hireCosts: [{ tierId: 1, hireSec: 12 * 3600, count: 300 }] }),
            NPC_SEAT(32, [], { hireCosts: [{ tierId: 1, hireSec: 12 * 3600, count: 80 }] }),
        ],
    });
    assert.equal(cheap.cfgId, 32);
    assert.equal(cheap.wage, 80);
});

test('自动雇佣：本轮已雇过的座位不再重复派，避免同一空位来回换人', () => {
    const base = planInput();
    const plan = selectBestHirePlan({
        ...base,
        lockedSeats: { 'seat:1:0': Date.now() },
        candidates: [NPC_SEAT(11)],
    });
    // 厨师当前 0 人 → 座位 seat:1:0 已锁 → 该岗不再参与，返回 null
    assert.equal(plan, null);
});

test('自动雇佣：在岗+今日激活特长按 type 取最高档，通用类特长对任意岗位都生效', () => {
    const map = collectActiveStaffBuffs(
        [{ job: 1, buffs: [{ type: 1, grade: 2, effectValue: 3, scopeRole: 0, scopeKind: 1 }] }],
        [{ type: 1, grade: 2, effectValue: 9, scopeRole: 0, scopeKind: 1 }, { type: 2, grade: 3 }],
    );
    assert.deepEqual(map.get(1), { grade: 2, effectValue: 9 });
    assert.deepEqual(map.get(2), { grade: 3, effectValue: 0 });
    assert.equal(staffBuffMatchesRole({ type: 2, scopeRole: 0, scopeKind: 0 }, 3), true);
    assert.equal(staffBuffMatchesRole({ type: 2, scopeRole: 3, scopeKind: 0 }, 2), false);
    assert.equal(staffBuffIsRoleSpecific({ type: 2, scopeRole: 3, scopeKind: 0 }, 3), true);
    assert.equal(staffBuffIsRoleSpecific({ type: 2, scopeRole: 0, scopeKind: 1 }, 3), false);
});

test('自动雇佣主循环：每轮重读岗位与候选，雇到没人可雇即停，失败一次就收敛', async () => {
    const staffs = [];
    const candidates = [NPC_SEAT(11), NPC_SEAT(12), NPC_SEAT(13)];
    const hired = [];
    const logs = [];
    const deps = {
        readEmployState: async () => ({
            staffs: staffs.slice(),
            capacity: 8,
            quotas: [{ job: 1, count: staffs.length, max: 0 }],
            todayBuffs: [],
        }),
        readCandidates: async () => candidates.filter(row => !staffs.some(s => s.cfgId === String(row.cfgId))),
        availableCoins: async () => 5000,
        hire: async (plan) => {
            hired.push(plan);
            staffs.push({ job: plan.role, cfgId: String(plan.cfgId), source: plan.source });
            return { notice: '' };
        },
        log: (module, message, meta) => logs.push({ module, message, meta }),
        sleep: async () => {},
    };
    const options = { roles: [1], hours: 12, coinLimit: 0, allowFriend: false };

    const ok = await autoHireStaff(deps, options);
    assert.equal(ok.changed, true);
    assert.equal(ok.hired.length, 3);
    assert.match(ok.detail, /厨师 员工 11/);
    assert.deepEqual(hired.map(p => p.cfgId), [11, 12, 13]);

    // 没有选岗位：不发任何读请求
    let reads = 0;
    const idle = await autoHireStaff({
        ...deps,
        readEmployState: async () => { reads += 1; return { staffs: [], capacity: 8, quotas: [], todayBuffs: [] }; },
    }, { ...options, roles: [] });
    assert.equal(idle.changed, false);
    assert.equal(idle.detail, '没有选择要招的岗位');
    assert.equal(reads, 0);

    // 雇佣失败（服务端拒绝）：不再重试，detail 写清失败原因
    const failures = [];
    let hireCalls = 0;
    const failed = await autoHireStaff({
        ...deps,
        staffs: [],
        readEmployState: async () => ({ staffs: [], capacity: 8, quotas: [{ job: 1, count: 0, max: 0 }], todayBuffs: [] }),
        readCandidates: async () => [NPC_SEAT(21), NPC_SEAT(22)],
        hire: async () => { hireCalls += 1; throw new Error('金币不足'); },
        log: (module, message) => failures.push(message),
    }, options);
    assert.equal(hireCalls, 1);
    assert.equal(failed.changed, false);
    assert.match(failed.detail, /金币不足/);
    assert.ok(failures.some(m => /自动雇佣失败/.test(m)));
    assert.equal(HIRE_MAX_ROUNDS_PER_TICK, 3);
});

test('自动雇佣主循环：单轮最多雇 HIRE_MAX_ROUNDS_PER_TICK 个，不把连接打爆', async () => {
    const staffs = [];
    const candidates = [NPC_SEAT(31), NPC_SEAT(32), NPC_SEAT(33), NPC_SEAT(34), NPC_SEAT(35)];
    const hired = [];
    const result = await autoHireStaff({
        readEmployState: async () => ({
            staffs: staffs.slice(),
            capacity: 8,
            quotas: [{ job: 1, count: staffs.length, max: 0 }],
            todayBuffs: [],
        }),
        readCandidates: async () => candidates.filter(row => !staffs.some(s => s.cfgId === String(row.cfgId))),
        availableCoins: async () => 5000,
        hire: async (plan) => {
            hired.push(plan.cfgId);
            staffs.push({ job: plan.role, cfgId: String(plan.cfgId), source: plan.source });
            return {};
        },
        log: () => {},
        sleep: async () => {},
    }, { roles: [1], hours: 12, coinLimit: 0, allowFriend: false });
    assert.equal(result.hired.length, HIRE_MAX_ROUNDS_PER_TICK);
    assert.equal(hired.length, 3);
});

// ===== 灶台配比（依据上游 f7bb69b6）与调岗（718bdba7） =====

const LAYOUT_STOVES = (count) => Array.from({ length: count }, (_, i) => ({ instanceId: String(i + 1), itemId: '18020001' }));

test('灶台统计：按 itemId 前缀 18020001 计数，未读布局返回 null', () => {
    assert.equal(countStoves(undefined), null);
    assert.equal(countStoves([]), null);
    assert.equal(countStoves({ placements: [{ furnitureTypeCode: 2 }, { furnitureTypeCode: 1 }] }), 1);
    assert.equal(countStoves({ placements: [{ furnitureType: '灶台' }, { itemId: 18010001 }] }), 1);
    assert.equal(countStoves(LAYOUT_STOVES(3)), 3);
});

test('岗位目标：厨师=灶台数（预留保安 1 人），其余服务员；容量不足时不超总人数', () => {
    const base = {
        capacity: 5,
        quotas: [{ job: 1, count: 0, max: 0 }, { job: 2, count: 0, max: 0 }, { job: 3, count: 0, max: 1 }],
        layout: LAYOUT_STOVES(2),
    };
    assert.deepEqual(computeRoleTargets(base, [1, 2, 3]), { 1: 2, 2: 2, 3: 1, stoveCount: 2 });
    // 容量 2：保安 1 人先预留，只剩 1 个厨师位
    assert.deepEqual(computeRoleTargets({ ...base, capacity: 2 }, [1, 2, 3]), { 1: 1, 2: 0, 3: 1, stoveCount: 2 });
    // 只勾厨师：不预留保安/服务员
    assert.deepEqual(computeRoleTargets({ ...base, capacity: 4 }, [1]), { 1: 2, 2: 0, 3: 0, stoveCount: 2 });
    // 没布局：退回旧行为（null）
    assert.equal(computeRoleTargets({ ...base, layout: [] }, [1, 2, 3]), null);
});

test('自动雇佣封顶：灶台 2 个时已有 2 名厨师就不再雇第 3 个；没布局时照旧', () => {
    const base = planInput({
        capacity: 4,
        staffs: [{ job: 1, cfgId: '1', source: 1 }, { job: 1, cfgId: '2', source: 1 }],
        quotas: [{ job: 1, count: 2, max: 0 }],
        candidates: [NPC_SEAT(31), NPC_SEAT(32)],
        roles: [1],
        layout: LAYOUT_STOVES(2),
    });
    assert.equal(selectBestHirePlan(base), null, '厨师已达灶台数，不应再雇');
    const withoutLayout = selectBestHirePlan({ ...base, layout: undefined });
    assert.ok(withoutLayout, '没有布局信息时保持旧的「有空位就雇」');
});

test('自动雇佣封顶：灶台 2 个、只有 1 个厨师时还能再雇 1 个，雇满后停', () => {
    const input = planInput({
        capacity: 4,
        staffs: [{ job: 1, cfgId: '1', source: 1 }],
        quotas: [{ job: 1, count: 1, max: 0 }],
        candidates: [NPC_SEAT(31), NPC_SEAT(32)],
        roles: [1],
        layout: LAYOUT_STOVES(2),
    });
    const plan = selectBestHirePlan(input);
    assert.ok(plan);
    assert.equal(plan.role, 1);
    const after = selectBestHirePlan({
        ...input,
        staffs: [...input.staffs, { job: 1, cfgId: String(plan.cfgId), source: 1 }],
        quotas: [{ job: 1, count: 2, max: 0 }],
    });
    assert.equal(after, null);
});

test('调岗目标：按完整容量算最终配比，未勾选岗位保留现有员工', () => {
    const state = {
        capacity: 4,
        quotas: [{ job: 1, count: 0, max: 0 }, { job: 2, count: 0, max: 0 }, { job: 3, count: 0, max: 1 }],
        layout: LAYOUT_STOVES(2),
        staffs: [{ job: 2 }, { job: 2 }, { job: 3 }],
    };
    // 全选：remaining=4，保安 1，厨师 2，服务员 1
    assert.deepEqual(computeRebalanceTargets(state, [1, 2, 3]), { 1: 2, 2: 1, 3: 1, stoveCount: 2 });
    // 只选厨师/服务员：保安固定 1 人，remaining=3，厨师 2，服务员 1
    assert.deepEqual(computeRebalanceTargets(state, [1, 2]), { 1: 2, 2: 1, 3: 0, stoveCount: 2 });
});

test('调岗计划：多出的服务员调到缺口的厨师/保安；不可调岗的员工不动', () => {
    const state = {
        capacity: 3,
        quotas: [{ job: 1, count: 1, max: 0 }, { job: 2, count: 2, max: 0 }, { job: 3, count: 0, max: 1 }],
        layout: LAYOUT_STOVES(2),
        staffs: [
            { employmentId: '11', job: 2, canChangeJob: true, name: '小甲', buffs: [] },
            { employmentId: '12', job: 2, canChangeJob: true, name: '小乙', buffs: [] },
            { employmentId: '13', job: 1, canChangeJob: true, name: '小丙', buffs: [] },
        ],
    };
    const plans = planRoleRebalance(state, [1, 2, 3]);
    assert.equal(plans.length, 2);
    assert.deepEqual(plans.map(p => p.to).sort(), [1, 3]);
    assert.ok(plans.every(p => p.from === 2));

    const locked = planRoleRebalance({
        ...state,
        staffs: state.staffs.map((s, i) => (i === 0 ? { ...s, canChangeJob: false } : s)),
    }, [1, 2, 3]);
    assert.ok(locked.every(p => p.employmentId !== '11'), '不可调岗的员工不能被列入计划');
});

test('自动雇佣主循环：雇人前先自动调岗一次，调岗后重读在岗状态再雇', async () => {
    let employCalls = 0;
    const rebalanceCalls = [];
    const result = await autoHireStaff({
        readEmployState: async () => {
            employCalls += 1;
            if (employCalls === 1) {
                return {
                    staffs: [
                        { employmentId: '11', job: 2, canChangeJob: true, name: '小甲', buffs: [] },
                        { employmentId: '12', job: 2, canChangeJob: true, name: '小乙', buffs: [] },
                        { employmentId: '13', job: 1, canChangeJob: true, name: '小丙', buffs: [] },
                    ],
                    capacity: 3,
                    quotas: [{ job: 1, count: 1, max: 0 }, { job: 2, count: 2, max: 0 }, { job: 3, count: 0, max: 1 }],
                };
            }
            // 调岗后满员（2 厨师 1 保安）
            return {
                staffs: [
                    { employmentId: '13', job: 1, canChangeJob: true, name: '小丙', buffs: [] },
                    { employmentId: '11', job: 1, canChangeJob: true, name: '小甲', buffs: [] },
                    { employmentId: '12', job: 3, canChangeJob: true, name: '小乙', buffs: [] },
                ],
                capacity: 3,
                quotas: [{ job: 1, count: 2, max: 0 }, { job: 2, count: 0, max: 0 }, { job: 3, count: 1, max: 1 }],
            };
        },
        readCandidates: async () => [],
        availableCoins: async () => 1000,
        hire: async () => ({}),
        rebalance: async (roles) => {
            rebalanceCalls.push(roles);
            return { completed: 2, notice: '已调整 2 名员工岗位' };
        },
        log: () => {},
        sleep: async () => {},
    }, {
        roles: [1, 2, 3], hours: 12, coinLimit: 0, allowFriend: false, layout: LAYOUT_STOVES(2),
    });
    assert.deepEqual(rebalanceCalls, [[1, 2, 3]]);
    assert.equal(result.changed, true);
    assert.match(result.detail, /已调整 2 名员工岗位/);
    assert.equal(result.hired.length, 0);
    assert.ok(employCalls >= 2, '调岗成功后应重读在岗状态');
});

// ==================== 自动领兼职工资退避（上游 3cddaded） ====================

function wageHarness(options = {}) {
    const logs = [];
    const claimCalls = [];
    const store = {};
    let now = 1_800_000_000_000;
    const history = () => ({ data: store, save: () => {} });
    const deps = {
        readRecords: async () => options.state || {
            records: [{
                employmentId: '11', job: 2, endMs: now - 10 * 60_000, endAt: String((now - 10 * 60_000) / 1000),
                reason: 1, claimedAt: 0, claimableRewards: [{ itemId: '1034', amount: '300', name: '美食金币', count: '300' }],
            }],
            pendingRewards: [{ itemId: '1034', amount: '300' }],
        },
        claimWage: async (ids) => {
            claimCalls.push(ids);
            if (options.claim) return options.claim(ids);
            return { claimed: [{ employmentId: ids[0], wage: '300', rewards: [{ name: '美食金币', id: '1034', count: '300' }] }], totalWage: '300' };
        },
        log: (module, message, meta) => logs.push({ module, message, meta }),
        nowMs: () => now,
        history,
    };
    return {
        deps, logs, claimCalls, store,
        advance: ms => { now += ms; },
        now: () => now,
    };
}

test('自动领工资：逐条领可领记录，成功后记一周并清冷却', async () => {
    const h = wageHarness();
    const result = await autoClaimWage(h.deps);
    assert.equal(result.changed, true);
    assert.match(result.detail, /美食金币/);
    assert.deepEqual(h.claimCalls, [['11']]);
    assert.ok(h.store['wage:11'] > h.now());
    assert.equal(h.store['wage_cool:11'], undefined);
});

test('自动领工资：没有待结算奖励时跳过，不发 ClaimWage', async () => {
    const h = wageHarness({
        state: { records: [{ employmentId: '11', endMs: 1_700_000_000_000, claimedAt: 0, claimableRewards: [] }], pendingRewards: [] },
    });
    const result = await autoClaimWage(h.deps);
    assert.equal(result.changed, false);
    assert.match(result.detail, /暂无待领取/);
    assert.equal(h.claimCalls.length, 0);
});

test('自动领工资：首次 1054321 冷却 30 分钟，冷却期内不再打 RPC', async () => {
    const h = wageHarness({
        claim: () => { throw Object.assign(new Error('无待领工资'), { code: 1054321 }); },
    });
    const first = await autoClaimWage(h.deps);
    assert.equal(first.changed, false);
    assert.match(first.detail, /已跳过或进入冷却/);
    assert.equal(h.claimCalls.length, 1);
    assert.ok(h.store['wage_cool:11'] > h.now());
    assert.ok(h.store['wage_seen:11'] > h.now());
    assert.ok(h.logs.some(row => row.meta?.result === 'skip' && /30 分钟后复查/.test(row.message)));

    h.advance(10 * 60_000);
    const second = await autoClaimWage(h.deps);
    assert.equal(second.changed, false);
    assert.equal(h.claimCalls.length, 1, '冷却期内不应再次领');
});

test('自动领工资：冷却结束再次 1054321 转终态，之后不再尝试', async () => {
    const h = wageHarness({
        claim: () => { throw Object.assign(new Error('无待领工资'), { code: 1054321 }); },
    });
    await autoClaimWage(h.deps);
    h.advance(31 * 60_000);
    const second = await autoClaimWage(h.deps);
    assert.equal(second.changed, false);
    assert.equal(h.claimCalls.length, 2);
    assert.ok(h.store['wage:11'] > h.now());
    assert.equal(h.store['wage_cool:11'], undefined);
    assert.equal(h.store['wage_seen:11'], undefined);
    assert.ok(h.logs.some(row => /已跳过后续自动领取/.test(row.message)));

    h.advance(60 * 60_000);
    await autoClaimWage(h.deps);
    assert.equal(h.claimCalls.length, 2, '终态标记后不再重复领');
});

test('自动领工资：结束超过 2 小时首次 1054321 直接转终态', async () => {
    const old = 1_800_000_000_000 - 3 * 3600_000;
    const h = wageHarness({
        state: {
            records: [{
                employmentId: '11', job: 2, endMs: old, endAt: String(old / 1000), reason: 1, claimedAt: 0,
                claimableRewards: [{ itemId: '1034', amount: '300' }],
            }],
            pendingRewards: [{ itemId: '1034', amount: '300' }],
        },
        claim: () => { throw Object.assign(new Error('code=1054321'), { code: '1054321' }); },
    });
    const result = await autoClaimWage(h.deps);
    assert.equal(result.changed, false);
    assert.equal(h.claimCalls.length, 1);
    assert.ok(h.store['wage:11'] > h.now());
    assert.equal(h.store['wage_seen:11'], undefined);
});

test('自动领工资：网关让路错误原样抛出，不当成 1054321 退避', async () => {
    const yieldError = Object.assign(new Error('请求已让路：网关繁忙'), { name: 'GatewayBusyError' });
    const h = wageHarness({ claim: () => { throw yieldError; } });
    await assert.rejects(() => autoClaimWage(h.deps), err => err === yieldError);
    assert.equal(h.store['wage_cool:11'], undefined);
    assert.equal(isNoClaimableWageError(yieldError), false);
});

test('自动雇佣跳过原因：有空岗但金币不足时写清最低工资与当前可用金币', async () => {
    const staffs = [{ job: 1, source: 1, cfgId: '1', name: '小树', buffs: [] }];
    const candidates = [NPC_SEAT(41, [], { hireCosts: [{ tierId: 1, hireSec: 6 * 3600, count: 5430 }] })];
    const result = await autoHireStaff({
        readEmployState: async () => ({
            staffs: staffs.slice(),
            capacity: 7,
            quotas: [
                { job: 1, count: 1, max: 0 },
                { job: 2, count: 0, max: 0 },
                { job: 3, count: 0, max: 0 },
            ],
            todayBuffs: [],
        }),
        readCandidates: async () => candidates,
        availableCoins: async () => 0,
        hire: async () => { throw new Error('should not hire'); },
        log: () => {},
        sleep: async () => {},
    }, { roles: [1, 2, 3], hours: 6, coinLimit: 0, allowFriend: false, layout: LAYOUT_STOVES(3) });
    assert.equal(result.changed, false);
    assert.match(result.detail, /美食金币不足/);
    assert.match(result.detail, /5430/);
    assert.match(result.detail, /当前可用 0/);
});

test('自动雇佣：NPC 默认岗位是厨师，服务员/保安有空缺时也能改工种补上', async () => {
    // 复现：3 灶台目标 厨师 3 / 服务员 3 / 保安 1，在岗 3 厨师 + 1 服务员；
    // 人才市场 NPC 候选全是 working_job=1（厨师），旧逻辑按 working_job 过滤导致永远补不上服务员/保安。
    const staffs = [
        { job: 1, source: 1, cfgId: '1', name: '厨师甲', buffs: [] },
        { job: 1, source: 1, cfgId: '2', name: '厨师乙', buffs: [] },
        { job: 1, source: 1, cfgId: '3', name: '厨师丙', buffs: [] },
        { job: 2, source: 1, cfgId: '4', name: '服务甲', buffs: [] },
    ];
    const candidates = [NPC_SEAT(42, [], { hireCosts: [{ tierId: 1, hireSec: 6 * 3600, count: 5430 }] })];

    const plan = selectBestHirePlan({
        staffs,
        capacity: 7,
        quotas: [
            { job: 1, count: 3, max: 0 },
            { job: 2, count: 1, max: 0 },
            { job: 3, count: 0, max: 0 },
        ],
        candidates,
        activeByType: new Map(),
        roles: [1, 2, 3],
        hours: 6,
        coinLimit: 0,
        availableCoins: 999999,
        layout: LAYOUT_STOVES(3),
    });
    assert.ok(plan, '厨师岗已满但有服务员/保安空岗，NPC 应能被派去补缺');
    assert.equal(plan.cfgId, 42);
    assert.equal(plan.role, 3, '保安 0 人空缺优先于服务员（同分按岗位人数少的先补）');
    assert.equal(plan.roleName, '保安');

    const hired = [];
    const result = await autoHireStaff({
        readEmployState: async () => ({
            staffs: staffs.slice(),
            capacity: 7,
            quotas: [
                { job: 1, count: 3, max: 0 },
                { job: 2, count: 1, max: 0 },
                { job: 3, count: 0, max: 0 },
            ],
            todayBuffs: [],
        }),
        readCandidates: async () => candidates.filter(row => !staffs.some(s => String(s.cfgId) === String(row.cfgId))),
        availableCoins: async () => 999999,
        hire: async (p) => {
            hired.push(p);
            staffs.push({ job: p.role, source: p.source, cfgId: String(p.cfgId), buffs: [] });
            return { notice: '' };
        },
        log: () => {},
        sleep: async () => {},
    }, { roles: [1, 2, 3], hours: 6, coinLimit: 0, allowFriend: false, layout: LAYOUT_STOVES(3) });
    assert.equal(result.changed, true);
    assert.equal(hired.length, 1);
    assert.equal(hired[0].role, 3);
    assert.match(result.detail, /保安/);
});
