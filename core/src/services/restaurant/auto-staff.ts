export {};

/**
 * 自动雇佣（F-23）：按「空岗位 + 候选特长品阶 + 岗位对口」挑单次最优雇佣。
 *
 * 上游 7563ff1e 把这块做成了 auto-staff.ts 里的 selectBestHirePlan/autoHire，我们这边
 * 原来是「面板拉候选人、人工点雇佣」，一步自动雇佣都没有，所以按我们的数据结构重写：
 * 只认 `staffDto` / `staffCandidateDto` 的驼峰字段（服务端字段 snake，DTO 已归一化）。
 *
 * 三个必须记住的口径：
 *   1. `StaffQuota.max === 0` 表示该岗位**无单岗上限**，只受 `max_staffs` 总人数限制；
 *      只有 `max > 0`（如安保 max=1）才受单岗配额限制。上游旧实现把 0 当「没有位置」，
 *      导致厨师/服务员永远招不满。
 *   2. 候选人分两类来源：`source=1` 系统 NPC（按 cfg_id 认人，`target.gid=0`）、
 *      `source=2` 好友（没有 cfg_id，按 `target.gid` 认人，`working_job` 允许 0 = 未定）。
 *   3. 特长（Buff）打分只看**增益**：同 type 已有更高等级 = 无增益；同 type 同等级但
 *      effectValue 更高 = 半档增益；全新 type = 整档增益。岗位对口（scopeRole 命中）优先。
 */

export const STAFF_ROLE_NAMES: Record<number, string> = {
    1: '厨师',
    2: '服务员',
    3: '保安',
};

/** 服务端雇佣档位就是时长档：1=6h / 2=12h / 3=24h，`hire_costs[].hire_sec` 与之对应。 */
export const STAFF_HIRE_HOURS_OPTIONS = [6, 12, 24];

export interface StaffBuffView {
    type: number;
    grade: number;
    effectValue: number;
    scopeRole: number;
    scopeKind: number;
    name: string;
}

export interface StaffView {
    job: number;
    cfgId: string;
    gid: string;
    source: number;
    name: string;
    endAt: string;
    buffs: StaffBuffView[];
}

export interface StaffQuotaView {
    job: number;
    count: number;
    max: number;
}

export interface HireCostView {
    tierId: number;
    hireSec: number;
    count: number;
}

export interface HireCandidateView {
    source: number;
    gid: string;
    cfgId: string;
    job: number;
    hireState: number;
    employerShop: boolean;
    name: string;
    buffs: StaffBuffView[];
    hireCosts: HireCostView[];
}

export interface HirePlan {
    source: 1 | 2;
    role: number;
    roleName: string;
    roleCount: number;
    seat: string;
    cfgId: number;
    targetId: string;
    name: string;
    tierId: number;
    wage: number;
    hours: number;
    gradeGain: number;
    newTypeCount: number;
    peakGrade: number;
    exactRoleMatch: number;
    roleSpecialistCompetition: number;
    hasMatchingBuff: number;
    backupGrade: number;
    specialty: string;
}

function positive(value: unknown): boolean {
    const n = Number(value);
    return Number.isFinite(n) && n > 0;
}

function buffValue(buff: any, camel: string, snake: string): number {
    return Number(buff?.[camel] ?? buff?.[snake]) || 0;
}

/** 特长是否对该岗位生效：岗位通用（scopeRole=0）或 kind=1（通用类）一律生效。 */
export function staffBuffMatchesRole(buff: any, role: number): boolean {
    if (!positive(buff?.type)) return false;
    const scopeRole = buffValue(buff, 'scopeRole', 'scope_role');
    const scopeKind = buffValue(buff, 'scopeKind', 'scope_kind');
    if (scopeKind === 1 || scopeRole === 0) return true;
    return scopeRole === Number(role);
}

/** 特长是否「专岗」特长（scopeRole 明确指向该岗位、且不是通用类）。 */
export function staffBuffIsRoleSpecific(buff: any, role: number): boolean {
    const scopeRole = buffValue(buff, 'scopeRole', 'scope_role');
    const scopeKind = buffValue(buff, 'scopeKind', 'scope_kind');
    return scopeKind !== 1 && scopeRole > 0 && scopeRole === Number(role);
}

/**
 * 已在岗（含今日激活）的各 type 特长最高档：
 * 同 type 取 grade 更大的，grade 相同取 effectValue 更大的。
 */
export function collectActiveStaffBuffs(
    staffs: any[],
    todayBuffs: any[] = [],
): Map<number, { grade: number, effectValue: number }> {
    const active = new Map<number, { grade: number, effectValue: number }>();
    const record = (buff: any) => {
        if (!positive(buff?.type)) return;
        const type = Number(buff.type);
        const grade = Math.max(0, Number(buff.grade) || 0);
        const effectValue = Math.max(0, buffValue(buff, 'effectValue', 'effect_value'));
        const prev = active.get(type);
        if (!prev || grade > prev.grade || (grade === prev.grade && effectValue > prev.effectValue)) {
            active.set(type, { grade, effectValue });
        }
    };
    for (const buff of Array.isArray(todayBuffs) ? todayBuffs : []) record(buff);
    for (const staff of Array.isArray(staffs) ? staffs : []) {
        const role = Number(staff?.job ?? staff?.role);
        for (const buff of Array.isArray(staff?.buffs) ? staff.buffs : []) {
            if (staffBuffMatchesRole(buff, role)) record(buff);
        }
    }
    return active;
}

/** 某个岗位的「空位」判定：情报口径见文件头第 1 条。 */
export function staffVacancy(staffs: any[], capacity: number, quotas: any[], role: number): boolean {
    if (!positive(capacity) || !Array.isArray(staffs) || staffs.length >= Number(capacity)) return false;
    if (!Array.isArray(quotas)) return false;
    const rows = quotas.filter((quota: any) => Number(quota?.job ?? quota?.role) === Number(role));
    if (rows.length !== 1) return false;
    const count = Number(rows[0].count);
    const employed = staffs.filter((staff: any) => Number(staff?.job ?? staff?.role) === Number(role)).length;
    if (!Number.isSafeInteger(count) || count < 0 || count !== employed) return false;
    const rawMax = Number(rows[0].max ?? rows[0].field3);
    if (!Number.isSafeInteger(rawMax) || rawMax < 0) return false;
    // max=0：该岗位无单岗上限，只受总人数 capacity 限制（上面已判过）。
    return rawMax === 0 || count < rawMax;
}

/**
 * 给某个岗位的候选人特长打分。
 * `gradeGain` 是「这次雇佣能带来的净增益」，为 0 说明纯重复；`exactRoleMatch` 是专岗命中。
 */
export function evaluateStaffBuffsForRole(
    buffs: any[],
    role: number,
    activeByType: Map<number, { grade: number, effectValue: number }>,
) {
    let gradeGain = 0;
    let newTypeCount = 0;
    let peakGrade = 0;
    let exactRoleMatch = 0;
    let hasMatchingBuff = 0;
    let backupGrade = 0;
    const matchedNames: string[] = [];

    for (const buff of Array.isArray(buffs) ? buffs : []) {
        if (!staffBuffMatchesRole(buff, role)) continue;
        hasMatchingBuff = 1;
        const type = Number(buff.type);
        const grade = Math.max(1, Number(buff.grade) || 1);
        const effectValue = Math.max(0, buffValue(buff, 'effectValue', 'effect_value'));
        if (grade > backupGrade) backupGrade = grade;
        if (buff.name) matchedNames.push(String(buff.name));

        const current = activeByType.get(type);
        if (!current) {
            gradeGain += grade;
            newTypeCount += 1;
            if (grade > peakGrade) peakGrade = grade;
            if (staffBuffIsRoleSpecific(buff, role)) exactRoleMatch = 1;
        } else if (grade > current.grade) {
            gradeGain += grade - current.grade;
            if (grade > peakGrade) peakGrade = grade;
            if (staffBuffIsRoleSpecific(buff, role)) exactRoleMatch = 1;
        } else if (grade === current.grade && effectValue > current.effectValue) {
            gradeGain += 0.5;
            if (grade > peakGrade) peakGrade = grade;
            if (staffBuffIsRoleSpecific(buff, role)) exactRoleMatch = 1;
        }
    }

    return {
        gradeGain,
        newTypeCount,
        peakGrade,
        exactRoleMatch,
        hasMatchingBuff,
        backupGrade,
        specialty: matchedNames.join('、'),
    };
}

export interface HirePlanInput {
    staffs: StaffView[];
    capacity: number;
    quotas: StaffQuotaView[];
    candidates: HireCandidateView[];
    /** 在岗 + 今日激活的特长（collectActiveStaffBuffs 的结果）。 */
    activeByType: Map<number, { grade: number, effectValue: number }>;
    roles: number[];
    hours: number;
    /** 单次工资上限（0 = 不限）。 */
    coinLimit: number;
    /** 当前可用美食金币。 */
    availableCoins: number;
    /** 本轮已经雇过的岗位座位（`seat:<role>:<count>` → 结束时间），避免同座反复。 */
    lockedSeats?: Record<string, number>;
    /** 本次雇佣禁止的好友 gid（自己 + 显式黑名单）。 */
    blockedGids?: Set<string>;
    /** 是否允许雇好友（source=2）。 */
    allowFriend?: boolean;
}

/** 选单次最优雇佣方案；没有可雇的返回 null。 */
export function selectBestHirePlan(input: HirePlanInput): HirePlan | null {
    const {
        staffs, capacity, quotas, candidates, activeByType, roles, hours, coinLimit, availableCoins,
    } = input;
    const lockedSeats = input.lockedSeats || {};
    const blockedGids = input.blockedGids || new Set<string>();
    const allowFriend = input.allowFriend === true;
    if (!Number.isFinite(hours) || !staffs) return null;

    const openRoles: Array<{ role: number, count: number, seat: string }> = [];
    for (const role of [...new Set(roles)]) {
        if (![1, 2, 3].includes(Number(role))) continue;
        if (!staffVacancy(staffs, capacity, quotas, Number(role))) continue;
        const count = staffs.filter((staff: any) => Number(staff?.job ?? staff?.role) === Number(role)).length;
        const seat = `seat:${role}:${count}`;
        if (lockedSeats[seat]) continue;
        openRoles.push({ role: Number(role), count, seat });
    }
    if (!openRoles.length) return null;

    const employedCfgIds = new Set(staffs.map((staff: any) => Number(staff.cfgId)).filter(positive));
    const employedFriendGids = new Set(
        staffs.filter((staff: any) => Number(staff.source) === 2)
            .map((staff: any) => String(staff.gid || ''))
            .filter((gid: string) => gid && gid !== '0'),
    );

    const rawChoices: HirePlan[] = [];
    for (const candidate of candidates) {
        if (Number(candidate.hireState) !== 1) continue;
        const source = Number(candidate.source);
        let cfgId = 0;
        let targetId = '';
        if (source === 1) {
            if (candidate.employerShop || !positive(candidate.cfgId) || employedCfgIds.has(Number(candidate.cfgId))) continue;
            // NPC 候选的 target.gid 必须是 0/空，否则是别人店里的员工
            if (candidate.gid && candidate.gid !== '0') continue;
            cfgId = Number(candidate.cfgId);
        } else if (source === 2) {
            if (!allowFriend) continue;
            const friendGid = String(candidate.gid || '');
            if (!friendGid || friendGid === '0' || blockedGids.has(friendGid) || employedFriendGids.has(friendGid)) continue;
            if (candidate.employerShop) continue;
            targetId = friendGid;
        } else {
            continue;
        }

        const tiers = (candidate.hireCosts || []).filter((tier: any) => {
            if (!positive(tier?.tierId) || Number(tier?.hireSec) !== Number(hours) * 3600) return false;
            const wage = Number(tier?.count) || 0;
            if (wage === 0) return true;
            if (!positive(wage)) return false;
            if (positive(coinLimit) && wage > Number(coinLimit)) return false;
            return wage <= Number(availableCoins || 0);
        });
        if (!tiers.length) continue;

        for (const open of openRoles) {
            const workingJob = Number(candidate.job) || 0;
            // NPC 必须正好缺这个岗；好友的 working_job 允许 0（未定），按岗位自由安排。
            if (source === 1 && workingJob !== open.role) continue;
            if (source === 2 && workingJob > 0 && workingJob !== open.role) continue;
            const score = evaluateStaffBuffsForRole(candidate.buffs, open.role, activeByType);
            for (const tier of tiers) {
                rawChoices.push({
                    source: source as 1 | 2,
                    role: open.role,
                    roleName: STAFF_ROLE_NAMES[open.role] || `岗位 ${open.role}`,
                    roleCount: open.count,
                    seat: open.seat,
                    cfgId,
                    targetId,
                    name: String(candidate.name || (cfgId > 0 ? `员工 ${cfgId}` : `好友 ${targetId}`)),
                    tierId: Number(tier.tierId),
                    wage: Number(tier.count) || 0,
                    hours: Number(hours),
                    gradeGain: score.gradeGain,
                    newTypeCount: score.newTypeCount,
                    peakGrade: score.peakGrade,
                    exactRoleMatch: score.exactRoleMatch,
                    roleSpecialistCompetition: 0,
                    hasMatchingBuff: score.hasMatchingBuff,
                    backupGrade: score.backupGrade,
                    specialty: score.specialty,
                });
            }
        }
    }
    if (!rawChoices.length) return null;

    // 需要把「通用特长」塞进多个空岗之一时，优先塞给缺少专岗候选的岗位，把专岗留给专才。
    const specialistsPerRole = new Map<number, Set<string>>();
    for (const choice of rawChoices) {
        if (choice.exactRoleMatch && choice.gradeGain > 0) {
            let set = specialistsPerRole.get(choice.role);
            if (!set) {
                set = new Set<string>();
                specialistsPerRole.set(choice.role, set);
            }
            set.add(choice.source === 2 ? `f:${choice.targetId}` : `n:${choice.cfgId}`);
        }
    }
    for (const choice of rawChoices) {
        if (!choice.exactRoleMatch && choice.hasMatchingBuff) {
            choice.roleSpecialistCompetition = specialistsPerRole.get(choice.role)?.size || 0;
        }
    }

    rawChoices.sort((a, b) =>
        (b.gradeGain > 0 ? 1 : 0) - (a.gradeGain > 0 ? 1 : 0)
        || b.gradeGain - a.gradeGain
        || b.newTypeCount - a.newTypeCount
        || b.peakGrade - a.peakGrade
        || b.exactRoleMatch - a.exactRoleMatch
        || a.roleSpecialistCompetition - b.roleSpecialistCompetition
        || b.hasMatchingBuff - a.hasMatchingBuff
        || b.backupGrade - a.backupGrade
        || a.roleCount - b.roleCount
        || a.wage - b.wage,
    );
    return rawChoices[0] || null;
}

/** 单轮自动雇佣最多雇几个人（每次都要重读人才市场，别把连接打爆，本仓库节流）。 */
export const HIRE_MAX_ROUNDS_PER_TICK = 3;
/** 两次雇佣之间的间隔，避开同一条连接连发被服务端判突发。 */
const HIRE_STEP_GAP_MS = 900;

export interface AutoHireDeps {
    readEmployState: () => Promise<{
        staffs: StaffView[];
        capacity: number;
        quotas: StaffQuotaView[];
        todayBuffs?: StaffBuffView[];
    }>;
    readCandidates: () => Promise<HireCandidateView[]>;
    availableCoins: () => Promise<number>;
    hire: (plan: HirePlan) => Promise<{ notice?: string }>;
    log: (module: string, message: string, meta?: any) => void;
    sleep?: (ms: number) => Promise<void>;
}

export interface AutoHireOptions {
    roles: number[];
    hours: number;
    /** 单次工资上限（0 = 不限）。 */
    coinLimit: number;
    /** 是否允许雇好友（source=2）。 */
    allowFriend: boolean;
    /** 禁止雇佣的好友 gid（自己 + 黑名单）。 */
    blockedGids?: string[];
    maxRounds?: number;
}

export interface AutoHireResult {
    changed: boolean;
    detail: string;
    hired: Array<{ name: string, role: number, roleName: string, wage: number, specialty: string }>;
}

/**
 * 自动雇佣主循环：每轮重读「在岗 + 岗位配额 + 候选」，挑最优的一单雇掉，直到没人可雇、
 * 钱不够、或达到单轮上限。任何一次雇佣失败都直接收敛（服务端已拒绝，重试只会重复扣费风险）。
 */
export async function autoHireStaff(deps: AutoHireDeps, options: AutoHireOptions): Promise<AutoHireResult> {
    const sleep = deps.sleep || ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
    const roles = (Array.isArray(options.roles) ? options.roles : []).map(Number).filter((role: number) => [1, 2, 3].includes(role));
    const hours = Number(options.hours);
    const maxRounds = Math.max(1, Number(options.maxRounds) || HIRE_MAX_ROUNDS_PER_TICK);
    const result: AutoHireResult = { changed: false, detail: '', hired: [] };
    if (!roles.length) return { ...result, detail: '没有选择要招的岗位' };
    if (!STAFF_HIRE_HOURS_OPTIONS.includes(hours)) return { ...result, detail: `雇佣时长 ${options.hours} 不是 6/12/24 小时` };

    const blocked = new Set<string>((options.blockedGids || []).map((gid: string) => String(gid)).filter((gid: string) => gid && gid !== '0'));
    const lockedSeats: Record<string, number> = {};
    let lastSkip = '没有符合岗位、时长和费用限制的可雇佣对象';

    for (let round = 0; round < maxRounds; round++) {
        let employ: Awaited<ReturnType<AutoHireDeps['readEmployState']>>;
        let candidates: HireCandidateView[];
        try {
            employ = await deps.readEmployState();
            await sleep(HIRE_STEP_GAP_MS);
            candidates = await deps.readCandidates();
        } catch (error: any) {
            if (result.hired.length) break;
            return { ...result, detail: `人才市场或岗位数据不可用：${error?.message || error}` };
        }
        const availableCoins = await deps.availableCoins().catch(() => 0);
        const plan = selectBestHirePlan({
            staffs: employ?.staffs || [],
            capacity: Number(employ?.capacity) || 0,
            quotas: employ?.quotas || [],
            candidates: candidates || [],
            activeByType: collectActiveStaffBuffs(employ?.staffs || [], employ?.todayBuffs || []),
            roles,
            hours,
            coinLimit: Number(options.coinLimit) || 0,
            availableCoins,
            lockedSeats,
            blockedGids: blocked,
            allowFriend: options.allowFriend === true,
        });
        if (!plan) break;
        try {
            const reply = await deps.hire(plan);
            result.changed = true;
            result.hired.push({
                name: plan.name,
                role: plan.role,
                roleName: plan.roleName,
                wage: plan.wage,
                specialty: plan.specialty,
            });
            lockedSeats[plan.seat] = Date.now();
            deps.log('餐厅', `餐厅自动雇佣 ${plan.roleName} ${plan.name}`
                + `${plan.specialty ? `（${plan.specialty}）` : ''}${reply?.notice ? `：${reply.notice}` : ''}`, {
                module: 'restaurant', event: '餐厅自动', result: 'ok', action: 'hire',
                role: plan.role, source: plan.source, wage: plan.wage,
            });
        } catch (error: any) {
            lastSkip = `雇佣 ${plan.roleName} ${plan.name} 失败：${error?.message || error}`;
            deps.log('餐厅', `餐厅自动雇佣失败：${lastSkip}`, {
                module: 'restaurant', event: '餐厅自动', result: 'fail', action: 'hire',
            });
            break;
        }
        await sleep(HIRE_STEP_GAP_MS);
    }

    result.detail = result.hired.length
        ? result.hired.map(row => `${row.roleName} ${row.name}${row.specialty ? `（${row.specialty}）` : ''}`).join('；')
        : lastSkip;
    return result;
}
