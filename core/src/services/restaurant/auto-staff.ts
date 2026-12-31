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
 *      `source=2` 好友（没有 cfg_id，按 `target.gid` 认人）。候选的 `working_job` 只是
 *      **默认岗位**：游戏里雇用时可以自由改工种（手动弹窗常驻 厨师/服务员/保安 选择，
 *      HireStaffRequest.job 传哪个就落哪个），所以自动雇佣按空缺岗位自由派工，
 *      不能拿 working_job 把候选挡在其它岗位外面（否则 NPC 全默认厨师，服务员/保安空缺永远补不上）。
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
    /** 以下两个字段来自 staffDto，调岗计划要用（旧调用方可不传）。 */
    employmentId?: string;
    canChangeJob?: boolean;
    expired?: boolean;
}

/** 雇佣编号归一化：服务端是 int64，允许字符串或安全整数，非法一律返回空串。 */
export function employmentId(value: unknown): string {
    if (typeof value === 'number' && !Number.isSafeInteger(value)) return '';
    const text = String(value ?? '').trim();
    return /^[1-9]\d{0,18}$/.test(text) && BigInt(text) <= 9223372036854775807n ? text : '';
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

export interface RoleTargets {
    1: number;
    2: number;
    3: number;
    stoveCount: number;
}

export interface RoleTargetState {
    staffs?: any[];
    employees?: any[];
    capacity?: number;
    quotas?: any[];
    employ?: { capacity?: number; slots?: any[] };
    /** 餐厅布局：可直接传 placements 数组，或 `{ placements }` / `{ furnitures }`。 */
    layout?: any;
}

function quotaMaxOf(quotas: any[], role: number): number {
    if (!Array.isArray(quotas)) return 0;
    const row = quotas.find((q: any) => Number(q?.job ?? q?.role) === Number(role));
    if (!row) return 0;
    const raw = Object.hasOwn(row, 'field3') ? Number(row.field3) : Number(row.max);
    return Number.isSafeInteger(raw) && raw > 0 ? raw : 0;
}

function layoutPlacements(layout: any): any[] | null {
    if (Array.isArray(layout)) return layout;
    if (Array.isArray(layout?.placements)) return layout.placements;
    if (Array.isArray(layout?.furnitures)) return layout.furnitures;
    return null;
}

/** 统计餐厅当前布局里已摆放的灶台数量；未读取到布局时返回 null。 */
export function countStoves(layout: any): number | null {
    const placements = layoutPlacements(layout);
    if (!placements || !placements.length) return null;
    let count = 0;
    for (const p of placements) {
        const typeCode = Number(p?.furnitureTypeCode ?? p?.furniture_type_code ?? 0);
        const typeName = String(p?.furnitureType ?? p?.furniture_type ?? '');
        const baseId = String(
            p?.baseId ?? p?.base_id ?? p?.itemId ?? p?.item_id
            ?? p?.furnitureCfgId ?? p?.furniture_cfg_id ?? '',
        );
        if (typeCode === 2 || typeName === '灶台' || baseId === '18020001' || baseId.startsWith('18020001')) {
            count += 1;
        }
    }
    return count > 0 ? count : null;
}

/**
 * 按餐厅灶台数计算自动雇佣的各岗位目标人数：
 * - 厨师（1）= 灶台数量（不超过总容量及服务端单岗上限）
 * - 保安（3）= 1 人（允许雇佣保安且总容量 >= 2 时）
 * - 服务员（2）= 剩余全部名额（同时预留厨师和保安的空位，避免服务员占满或全员厨师）
 * 布局未读到（或没有灶台）时返回 null，调用方退回旧的「有空位就雇」行为。
 */
export function computeRoleTargets(state: RoleTargetState, roles: number[]): RoleTargets | null {
    const capacity = Number(state?.employ?.capacity ?? state?.capacity ?? 0);
    if (!positive(capacity)) return null;
    const stoveCount = countStoves(state?.layout);
    if (stoveCount === null) return null;

    const allowed = new Set((Array.isArray(roles) ? roles : []).map(Number).filter(r => [1, 2, 3].includes(r)));
    if (!allowed.size) return null;
    const employees = Array.isArray(state?.employees)
        ? state.employees
        : (Array.isArray(state?.staffs) ? state.staffs : []);
    const quotas = Array.isArray(state?.employ?.slots)
        ? state.employ.slots
        : (Array.isArray(state?.quotas) ? state.quotas : []);
    const curChef = employees.filter((s: any) => Number(s?.role ?? s?.job) === 1).length;
    const curGuard = employees.filter((s: any) => Number(s?.role ?? s?.job) === 3).length;

    const guardMax = quotaMaxOf(quotas, 3);
    const guardTarget = allowed.has(3) && capacity >= 2
        ? (guardMax > 0 ? Math.min(1, guardMax) : 1)
        : 0;
    const reservedGuard = Math.max(curGuard, guardTarget);

    const chefMax = quotaMaxOf(quotas, 1);
    const chefCapByCapacity = Math.max(0, capacity - reservedGuard);
    let chefTarget = 0;
    if (allowed.has(1)) {
        chefTarget = Math.min(stoveCount, chefCapByCapacity);
        if (chefMax > 0) chefTarget = Math.min(chefTarget, chefMax);
    }
    const reservedChef = Math.max(curChef, chefTarget);

    const waiterMax = quotaMaxOf(quotas, 2);
    let waiterTarget = allowed.has(2)
        ? Math.max(0, capacity - reservedChef - reservedGuard)
        : 0;
    if (waiterMax > 0) waiterTarget = Math.min(waiterTarget, waiterMax);

    return { 1: chefTarget, 2: waiterTarget, 3: guardTarget, stoveCount };
}

/**
 * 计算在岗员工切换岗位时应达到的最终人数（调岗用，不是雇佣目标）。
 * 按完整容量计算最终配比；未勾选的岗位保留现有员工，只在勾选岗位之间重新分配剩余容量。
 */
export function computeRebalanceTargets(state: RoleTargetState, roles: number[]): RoleTargets | null {
    const capacity = Number(state?.employ?.capacity ?? state?.capacity ?? 0);
    if (!positive(capacity)) return null;
    const stoveCount = countStoves(state?.layout);
    if (stoveCount === null) return null;

    const allowed = new Set((Array.isArray(roles) ? roles : []).map(Number).filter(r => [1, 2, 3].includes(r)));
    if (!allowed.size) return null;
    const employees = Array.isArray(state?.employees)
        ? state.employees
        : (Array.isArray(state?.staffs) ? state.staffs : []);
    const quotas = Array.isArray(state?.employ?.slots)
        ? state.employ.slots
        : (Array.isArray(state?.quotas) ? state.quotas : []);
    const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
    for (const employee of employees) {
        const role = Number(employee?.role ?? employee?.job);
        if ([1, 2, 3].includes(role)) counts[role] += 1;
    }
    const fixedCount = [1, 2, 3]
        .filter(role => !allowed.has(role))
        .reduce((sum, role) => sum + counts[role], 0);
    const remaining = Math.max(0, capacity - fixedCount);

    const guardMax = quotaMaxOf(quotas, 3);
    const guardTarget = allowed.has(3) && remaining >= 2
        ? (guardMax > 0 ? Math.min(1, guardMax) : 1)
        : 0;

    const chefMax = quotaMaxOf(quotas, 1);
    let chefTarget = allowed.has(1)
        ? Math.min(stoveCount, Math.max(0, remaining - guardTarget))
        : 0;
    if (chefMax > 0) chefTarget = Math.min(chefTarget, chefMax);

    const waiterMax = quotaMaxOf(quotas, 2);
    let waiterTarget = allowed.has(2)
        ? Math.max(0, remaining - chefTarget - guardTarget)
        : 0;
    if (waiterMax > 0) waiterTarget = Math.min(waiterTarget, waiterMax);

    return { 1: chefTarget, 2: waiterTarget, 3: guardTarget, stoveCount };
}

function roleBuffScore(buffs: any[], role: number): number {
    let score = 0;
    for (const b of Array.isArray(buffs) ? buffs : []) {
        if (!staffBuffIsRoleSpecific(b, role)) continue;
        const grade = Math.max(1, Number(b?.grade) || 1);
        const effectValue = Math.max(0, buffValue(b, 'effectValue', 'effect_value'));
        score += grade * 1_000_000 + Math.min(effectValue, 999_999);
    }
    return score;
}

export interface RoleChangePlan {
    employmentId: string;
    name: string;
    from: number;
    to: number;
}

/**
 * 为当前在岗员工生成可执行的换岗计划：
 * 1. 先消除超出灶台配比上限的岗位，把人调到仍有缺口的岗位；
 * 2. 再在不突破目标人数的前提下，把岗位特长更对口的人换到对应岗位；
 * 3. 只调整可换岗（有雇佣编号且 canChangeJob !== false）且属于允许岗位的员工；
 * 4. 按目标岗位配额模拟排序，避免目标岗位满员时先调入后调出。
 */
export function planRoleRebalance(state: RoleTargetState, roles: number[]): RoleChangePlan[] {
    const targets = computeRebalanceTargets(state, roles);
    if (!targets) return [];
    const allowed = new Set<number>((Array.isArray(roles) ? roles : []).map(Number).filter(r => [1, 2, 3].includes(r)));
    if (!allowed.size) return [];
    const employees = Array.isArray(state?.employees)
        ? state.employees
        : (Array.isArray(state?.staffs) ? state.staffs : []);
    if (!employees.length) return [];
    const quotas = Array.isArray(state?.employ?.slots)
        ? state.employ.slots
        : (Array.isArray(state?.quotas) ? state.quotas : []);

    interface Item {
        employmentId: string;
        name: string;
        original: number;
        assigned: number;
        movable: boolean;
        scores: Record<number, number>;
    }
    const items: Item[] = [];
    const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
    for (const employee of employees) {
        const role = Number(employee?.role ?? employee?.job);
        if (![1, 2, 3].includes(role)) continue;
        counts[role] += 1;
        const id = employmentId(employee?.employmentId ?? employee?.employment_id);
        const rawCanChange = employee?.canChangeJob ?? employee?.can_change_job;
        items.push({
            employmentId: id,
            name: String(employee?.name || employee?.profile?.name || `员工 ${id || STAFF_ROLE_NAMES[role]}`),
            original: role,
            assigned: role,
            movable: !!id && rawCanChange !== false && employee?.expired !== true && allowed.has(role),
            scores: {
                1: roleBuffScore(employee?.buffs, 1),
                2: roleBuffScore(employee?.buffs, 2),
                3: roleBuffScore(employee?.buffs, 3),
            },
        });
    }
    if (!items.some(item => item.movable)) return [];
    const initialCounts = { ...counts };

    for (let guard = 0; guard < 64; guard++) {
        let best: { item: Item; from: number; to: number; gain: number; deficit: number } | null = null;
        for (const item of items) {
            if (!item.movable) continue;
            const from = item.assigned;
            if (counts[from] <= targets[from as 1 | 2 | 3]) continue;
            for (const to of [1, 2, 3]) {
                if (!allowed.has(to) || to === from || counts[to] >= targets[to as 1 | 2 | 3]) continue;
                const gain = item.scores[to] - item.scores[from];
                const deficit = targets[to as 1 | 2 | 3] - counts[to];
                if (!best
                    || gain > best.gain
                    || (gain === best.gain && deficit > best.deficit)
                    || (gain === best.gain && deficit === best.deficit && item.employmentId < best.item.employmentId)) {
                    best = { item, from, to, gain, deficit };
                }
            }
        }
        if (!best) break;
        counts[best.from] -= 1;
        counts[best.to] += 1;
        best.item.assigned = best.to;
    }

    const maxOptimizeSteps = Math.max(64, items.length * items.length * 2);
    for (let guard = 0; guard < maxOptimizeSteps; guard++) {
        let bestMove: { item: Item; from: number; to: number; gain: number } | null = null;
        for (const item of items) {
            if (!item.movable) continue;
            const from = item.assigned;
            for (const to of [1, 2, 3]) {
                if (!allowed.has(to) || to === from || counts[to] >= targets[to as 1 | 2 | 3]) continue;
                const gain = item.scores[to] - item.scores[from];
                if (gain > 0 && (!bestMove || gain > bestMove.gain
                    || (gain === bestMove.gain && item.employmentId < bestMove.item.employmentId))) {
                    bestMove = { item, from, to, gain };
                }
            }
        }
        let bestSwap: { a: Item; b: Item; gain: number } | null = null;
        for (let i = 0; i < items.length; i++) {
            const a = items[i];
            if (!a.movable) continue;
            for (let j = i + 1; j < items.length; j++) {
                const b = items[j];
                if (!b.movable || a.assigned === b.assigned) continue;
                const ra = a.assigned;
                const rb = b.assigned;
                if (!allowed.has(ra) || !allowed.has(rb)) continue;
                const gain = (a.scores[rb] + b.scores[ra]) - (a.scores[ra] + b.scores[rb]);
                if (gain > 0 && (!bestSwap || gain > bestSwap.gain)) bestSwap = { a, b, gain };
            }
        }
        if (bestSwap && (!bestMove || bestSwap.gain > bestMove.gain)) {
            const fromA = bestSwap.a.assigned;
            const fromB = bestSwap.b.assigned;
            bestSwap.a.assigned = fromB;
            bestSwap.b.assigned = fromA;
        } else if (bestMove) {
            counts[bestMove.from] -= 1;
            counts[bestMove.to] += 1;
            bestMove.item.assigned = bestMove.to;
        } else {
            break;
        }
    }

    const pending = items
        .filter(item => item.movable && item.assigned !== item.original)
        .map(item => ({ item, from: item.original, to: item.assigned }));
    if (!pending.length) return [];

    const sim = { ...initialCounts };
    const ordered: RoleChangePlan[] = [];
    while (pending.length) {
        const index = pending.findIndex(move => {
            const max = quotaMaxOf(quotas, move.to);
            return max === 0 || sim[move.to] < max;
        });
        if (index < 0) break;
        const [move] = pending.splice(index, 1);
        sim[move.from] -= 1;
        sim[move.to] += 1;
        ordered.push({
            employmentId: move.item.employmentId,
            name: move.item.name,
            from: move.from,
            to: move.to,
        });
    }
    return ordered;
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
    /** 餐厅布局（灶台配比用）；不传或读不到灶台时退回旧的「有空位就雇」。 */
    layout?: any;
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

    const targets = computeRoleTargets({ staffs, capacity, quotas, layout: input.layout }, roles);
    const openRoles: Array<{ role: number, count: number, seat: string }> = [];
    for (const role of [...new Set(roles)]) {
        if (![1, 2, 3].includes(Number(role))) continue;
        if (!staffVacancy(staffs, capacity, quotas, Number(role))) continue;
        const count = staffs.filter((staff: any) => Number(staff?.job ?? staff?.role) === Number(role)).length;
        // 灶台配比封顶：厨师最多等于灶台数，服务员/保安按预留后的目标人数，避免全雇厨师白付工资。
        if (targets && count >= targets[Number(role) as 1 | 2 | 3]) continue;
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
            // working_job 只是候选的默认岗位，雇用时可以自由改工种（见文件头第 2 条）：
            // NPC 和好友都按空缺岗位派工，不再用 working_job 过滤。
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
    /** 调岗执行器（可选）：不传时只做雇佣，不调整在岗员工。 */
    rebalance?: (roles: number[]) => Promise<{ completed?: number, notice?: string }>;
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
    /** 餐厅布局（灶台配比与自动调岗用）。 */
    layout?: any;
    maxRounds?: number;
}

export interface AutoHireResult {
    changed: boolean;
    detail: string;
    hired: Array<{ name: string, role: number, roleName: string, wage: number, specialty: string }>;
    /** 本轮自动调岗结果文案（没有调岗时不出现）。 */
    rebalanced?: string[];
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
    const rebalanceNotices: string[] = [];
    let rebalanced = false;
    let lastSkip = '没有符合岗位、时长和费用限制的可雇佣对象';

    for (let round = 0; round < maxRounds; round++) {
        let employ: Awaited<ReturnType<AutoHireDeps['readEmployState']>>;
        let candidates: HireCandidateView[];
        try {
            employ = await deps.readEmployState();
            // 雇人前先按灶台配比把在岗员工调到合适岗位（每轮巡查只做一次，失败不挡雇佣）。
            if (!rebalanced) {
                rebalanced = true;
                const plans = planRoleRebalance({
                    staffs: employ?.staffs || [],
                    capacity: Number(employ?.capacity) || 0,
                    quotas: employ?.quotas || [],
                    layout: options.layout,
                }, roles);
                if (plans.length && deps.rebalance) {
                    try {
                        const reb = await deps.rebalance(roles);
                        if (reb?.notice) rebalanceNotices.push(String(reb.notice));
                        if (Number(reb?.completed) > 0) {
                            result.changed = true;
                            employ = await deps.readEmployState();
                        }
                    } catch (error: any) {
                        deps.log('餐厅', `餐厅自动调岗失败：${error?.message || error}`, {
                            module: 'restaurant', event: '餐厅自动', result: 'fail', action: 'rebalance',
                        });
                    }
                }
            }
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
            layout: options.layout,
        });
        if (!plan) {
            if (!result.hired.length && !rebalanceNotices.length) {
                const staffs = employ?.staffs || [];
                const capacity = Number(employ?.capacity) || 0;
                const quotas = employ?.quotas || [];
                const targets = computeRoleTargets({ staffs, capacity, quotas, layout: options.layout }, roles);
                const openRoles = [...new Set(roles)].filter((role: number) => {
                    if (!staffVacancy(staffs, capacity, quotas, role)) return false;
                    const count = staffs.filter((s: any) => Number(s?.job ?? s?.role) === role).length;
                    return !targets || count < targets[role as 1 | 2 | 3];
                });
                const curChef = staffs.filter((s: any) => Number(s?.job ?? s?.role) === 1).length;
                if (!openRoles.length) {
                    lastSkip = targets && curChef > targets[1]
                        ? `当前厨师 ${curChef} 人已超过灶台数（${targets.stoveCount}），已停止继续雇佣厨师`
                        : '没有空缺岗位（按灶台配比与岗位配额已满）';
                } else {
                    // 有空岗但没选出人：把「钱不够」和「没有可用候选/时长档」分开说，别再糊成一句。
                    // 岗位可自由改工种，所以不再按候选 working_job 过滤。
                    const matching = (candidates || []).filter((c: any) => Number(c.hireState) === 1
                        && (Number(c.source) === 1 || (options.allowFriend === true && Number(c.source) === 2)));
                    let minShortWage = 0;
                    for (const c of matching) {
                        for (const tier of c.hireCosts || []) {
                            if (!positive(tier?.tierId) || Number(tier?.hireSec) !== Number(hours) * 3600) continue;
                            const wage = Number(tier?.count) || 0;
                            if (!positive(wage)) continue;
                            if (positive(options.coinLimit) && wage > Number(options.coinLimit)) continue;
                            if (wage > availableCoins && (!minShortWage || wage < minShortWage)) minShortWage = wage;
                        }
                    }
                    const roleText = openRoles.map((role: number) => STAFF_ROLE_NAMES[role] || `岗位 ${role}`).join('/');
                    lastSkip = minShortWage > 0
                        ? `美食金币不足：${roleText} 候选最低 ${minShortWage} 金币，当前可用 ${availableCoins}`
                        : `空缺岗位（${roleText}）暂无可用候选或缺少 ${hours} 小时档位`;
                }
            }
            break;
        }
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

    const hiredText = result.hired.length
        ? result.hired.map(row => `${row.roleName} ${row.name}${row.specialty ? `（${row.specialty}）` : ''}`).join('；')
        : '';
    const detailParts = [...rebalanceNotices, ...(hiredText ? [hiredText] : [])];
    result.detail = detailParts.length ? detailParts.join('；') : lastSkip;
    if (rebalanceNotices.length) result.rebalanced = rebalanceNotices;
    return result;
}

// ==================== 自动领兼职工资（含 1054321 退避，上游 3cddaded） ====================

const WEEK = 7 * 86400_000;
const WAGE_NO_CLAIMABLE_CODE = 1054321;
/** 员工结束后等 60s 再领：服务端工资结算是异步落账的，刚结束立刻领容易撞 1054321。 */
const WAGE_SETTLE_BUFFER_MS = 60_000;
/** 第一次撞 1054321 先冷却 30 分钟复查一次，不每轮巡查都刷同一个错。 */
const WAGE_RETRY_COOLDOWN_MS = 30 * 60_000;
/** 结束超过 2 小时仍然 1054321，视为该记录永远没有可领工资，直接标记跳过一周。 */
const WAGE_TERMINAL_AFTER_END_MS = 2 * 3600_000;

export function isNoClaimableWageError(cause: any): boolean {
    if (cause?.outcomeUnknown) return false;
    const numericCode = Number(cause?.code);
    if (numericCode === WAGE_NO_CLAIMABLE_CODE) return true;
    const msg = String(cause?.message || cause || '');
    return /\bcode=1054321\b/.test(msg) || msg.includes('无待领工资');
}

function wageLog(deps: AutoClaimWageDeps, message: string, extra: Record<string, any> = {}): void {
    const writer = deps.log || ((module: string, text: string, meta?: any) => {
        try {
            require('../../utils/utils').log?.(module, text, meta);
        } catch { /* 日志失败不影响自动化 */ }
    });
    try {
        writer('餐厅', message, {
            module: 'restaurant', event: 'restaurant_auto_claim_reward', result: 'skip', ...extra,
        });
    } catch { /* 日志失败不影响自动化 */ }
}

/**
 * 工资领取历史（跟餐厅其它自动化状态一样按账号落盘）。
 *   wage:<id>       已领取 / 已确认无待领（保留一周）
 *   wage_cool:<id>  首次 1054321 后的 30 分钟冷却
 *   wage_seen:<id>  已见过一次 1054321（冷却结束后再撞就转终态）
 */
function defaultWageHistory(): { data: Record<string, number>, save: () => void } {
    const { getUserState } = require('../../utils/network');
    const gid = employmentId(getUserState()?.gid);
    if (!gid) throw new Error('餐厅账号未确认');
    const { getDataFile } = require('../../config/runtime-paths');
    const { readJsonFileStrict, writeJsonFileAtomic } = require('../json-db');
    const { getServerTimeSec } = require('../../utils/utils');
    const file = getDataFile(`restaurant-staff-${gid}.json`);
    const data: Record<string, number> = readJsonFileStrict(file, () => ({}));
    if (!data || Array.isArray(data) || typeof data !== 'object' || !Object.values(data).every(positive)) {
        throw new Error('餐厅工资记录无效，请核对');
    }
    const now = getServerTimeSec() * 1000;
    for (const [key, expires] of Object.entries(data)) {
        if (expires <= now || expires > now + WEEK) delete data[key];
    }
    return { data, save: () => writeJsonFileAtomic(file, data) };
}

function wageClaimDetail(result: any, employmentIdValue: string): string {
    if (result?.notice) return String(result.notice);
    const row = (Array.isArray(result?.claimed) ? result.claimed : [])
        .find((item: any) => employmentId(item?.employmentId ?? item?.employment_id) === employmentIdValue);
    const rewards = Array.isArray(row?.rewards) ? row.rewards : [];
    const rewardText = rewards
        .map((item: any) => `${item.name || item.id}×${item.count}`)
        .filter(Boolean)
        .join('、');
    if (rewardText) return `领取兼职工资 ${rewardText}`;
    if (row?.wage && positive(row.wage)) return `领取兼职工资 ${row.wage}`;
    return '已领取兼职工资';
}

export interface AutoClaimWageDeps {
    /** 读雇佣记录；默认走 index.getRestaurantEmploymentRecords()。 */
    readRecords?: () => Promise<{ records?: any[], pendingRewards?: any[] }>;
    /** 按雇佣编号领工资；默认走 index.claimRestaurantWage(ids)。 */
    claimWage?: (employmentIds?: string[]) => Promise<any>;
    log?: (module: string, message: string, meta?: any) => void;
    nowMs?: () => number;
    /** 测试可注入；默认读写 restaurant-staff-<gid>.json。 */
    history?: () => { data: Record<string, number>, save: () => void };
}

/**
 * 自动领取兼职工资：逐条核对可领奖励，遇到 1054321（无待领工资）按
 * 「首次冷却 30 分钟复查一次 → 再次命中或结束已超 2 小时 → 跳过后续自动领取」退避。
 *
 * 返回 `{ changed: false, detail }` 时 auto.ts 记 skip 而不是失败，也不会每轮重复打 RPC。
 */
export async function autoClaimWage(deps: AutoClaimWageDeps = {}): Promise<{ changed: boolean, detail: string }> {
    const readRecords = deps.readRecords || (() => require('./index').getRestaurantEmploymentRecords());
    const claimWage = deps.claimWage || ((ids?: string[]) => require('./index').claimRestaurantWage(ids));
    const nowMs = deps.nowMs || (() => {
        const { getServerTimeSec } = require('../../utils/utils');
        return getServerTimeSec() * 1000;
    });
    const state = await readRecords();
    const records = Array.isArray(state?.records) ? state.records : [];
    if (!records.length) return { changed: false, detail: '暂无兼职工资记录' };
    const hasPendingRewards = (Array.isArray(state?.pendingRewards) ? state.pendingRewards : [])
        .some((reward: any) => positive(reward?.itemId) && positive(reward?.amount));
    if (!hasPendingRewards) return { changed: false, detail: '暂无待领取的兼职工资' };
    const { data, save } = (deps.history || defaultWageHistory)();
    const now = nowMs();
    let skippedNoWage = 0;
    for (const record of records) {
        const id = employmentId(record?.employmentId ?? record?.employment_id);
        const claimable = Array.isArray(record?.claimableRewards)
            ? record.claimableRewards
            : (Array.isArray(record?.claimable_rewards) ? record.claimable_rewards : []);
        const endMs = Number(record?.endMs ?? record?.end_ms) || 0;
        const claimedAt = Number(record?.claimedAt ?? record?.claimed_at) || 0;
        const wageDone = Number(data[`wage:${id}`]) || 0;
        const wageCool = Number(data[`wage_cool:${id}`]) || 0;
        if (!id || wageDone > now || wageCool > now || claimedAt !== 0 || !positive(endMs)
            || endMs + WAGE_SETTLE_BUFFER_MS > now || claimable.length !== 1) continue;
        const [reward] = claimable;
        const rewardId = reward?.itemId ?? reward?.item_id ?? reward?.id;
        const rewardAmount = reward?.amount ?? reward?.count;
        if (!positive(rewardId) || !positive(rewardAmount)) continue;
        let result: any;
        try {
            result = await claimWage([id]);
        } catch (cause: any) {
            const { isGatewayYieldError } = require('../../utils/low-priority-gate');
            if (isGatewayYieldError(cause)) throw cause;
            if (!isNoClaimableWageError(cause)) throw cause;
            skippedNoWage += 1;
            const seenAt = Number(data[`wage_seen:${id}`]) || 0;
            const retriedBefore = seenAt > now;
            const pastSettleWindow = now - endMs >= WAGE_TERMINAL_AFTER_END_MS;
            const reason = record?.reason || 0;
            const endAt = record?.endAt ?? record?.end_at ?? 0;
            if (retriedBefore || pastSettleWindow) {
                data[`wage:${id}`] = now + WEEK;
                delete data[`wage_cool:${id}`];
                delete data[`wage_seen:${id}`];
                save();
                wageLog(deps, `兼职记录 #${id} 无待领工资（code=1054321，reason=${reason}），已跳过后续自动领取`, {
                    employmentId: id, reason, endAt,
                });
            } else {
                data[`wage_cool:${id}`] = now + WAGE_RETRY_COOLDOWN_MS;
                data[`wage_seen:${id}`] = now + WEEK;
                save();
                wageLog(deps, `兼职记录 #${id} 暂未结算或无待领工资（code=1054321，reason=${reason}），30 分钟后复查一次`, {
                    employmentId: id, reason, endAt,
                });
            }
            continue;
        }
        data[`wage:${id}`] = now + WEEK;
        delete data[`wage_cool:${id}`];
        delete data[`wage_seen:${id}`];
        save();
        return { changed: true, detail: wageClaimDetail(result, id) };
    }
    if (skippedNoWage > 0) return { changed: false, detail: '当前兼职记录暂无可领工资，已跳过或进入冷却' };
    return { changed: false, detail: '没有已结束且可领取的兼职工资' };
}
