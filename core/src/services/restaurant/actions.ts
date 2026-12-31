export {};

/**
 * 餐厅动作统一入口：operate(action, input)。
 *
 * 对标上游 63359ed 的 core/src/services/restaurant/actions.ts —— 面板上一个动作只打一次
 * `/api/restaurant/action`，统一返回 `{ action, notice, costs, rewards, ... }`，不用每个
 * 动作单开一条路由。老动作（补货 / 上架 / 研发 / 清垃圾 / 结算订单 / 偷学 / 分享）仍走各自
 * 的方法与路由，这里只补「上游有、我方还没有」的 13 个：
 *   create / trial / revealRecipe / hire / previewLayout / saveLayout / buyMallGoods /
 *   claimOpeningTask|claimOpeningTier|claimOpeningAll / claimBattlePass|claimBattlePassAll /
 *   visitFriend / markRecipeViewed / markResearchableRedDot / markResearchPopupViewed
 *
 * 场景切换由 index.ts 的 sceneRun 统一负责（调用方不要自己再切）。
 */

const RPC_STEP_GAP_MS = 180;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const { logWarn } = require('../../utils/utils');
const { decodeReplyIsolated } = require('./transport');
const { activeStudyTaskTargets } = require('./study-targets');

const RECIPE_SERVICE = 'gamepb.restaurantpb.RestaurantRecipeService';
const RESTAURANT_SERVICE = 'gamepb.restaurantpb.RestaurantService';
const BUILD_SERVICE = 'gamepb.restaurantpb.RestaurantBuildService';
const STAFF_SERVICE = 'gamepb.restaurantpb.RestaurantStaffService';
const STUDY_SERVICE = 'gamepb.restaurantpb.RestaurantStudyService';
const MALL_SERVICE = 'gamepb.mallpb.MallService';
const ACTIVITY_SERVICE = 'gamepb.activitypb.ActivityService';
const SOCIAL_SERVICE = 'gamepb.restaurantpb.RestaurantSocialService';
const TASK_SERVICE = 'gamepb.taskpb.TaskService';
const ITEM_SERVICE = 'gamepb.itempb.ItemService';

/** 餐厅商城页签：8=餐厅礼包商店，9=餐厅限时商店（见 mallpb.proto）。 */
const MALL_SLOTS = [8, 9];
const MALL_SLOT_NAMES: Record<number, string> = { 8: '餐厅礼包商店', 9: '餐厅限时商店' };

/** 活动 operate_type（activitypb.ActivityService.Operate）。 */
const OPERATE_OPENING_TASK_CLAIM = 82;
const OPERATE_OPENING_TIER_CLAIM = 83;
const OPERATE_BATTLE_PASS_CLAIM = 76;

/**
 * 雇佣时长档：协议 `HireStaffRequest` 没有独立时长字段，时长就是 `HireTarget.tier_id`
 * （1=6 小时 / 2=12 小时 / 3=24 小时，以活动数据 `staff_tiers[].hireSec` 为准）。
 * 手动雇佣传 `hours`（6/12/24）时由这里换算成 tier_id；不传则沿用原来的 tierId 口径。
 */
const STAFF_HIRE_HOURS: number[] = [6, 12, 24];
const STAFF_TIERS: Array<{ id: number; hireSec: number }> = (() => {
    try {
        const list = require('../../activity-data/restaurant-2026122801.json').staff_tiers;
        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
})();

/** 时长（小时）→ 档位 id；档位表里找不到返回 0，由调用方报错（绝不静默落到 6 小时）。 */
function staffTierIdByHours(hours: number): number {
    const tier = STAFF_TIERS.find(t => Number(t.hireSec) === hours * 3600);
    return tier ? Number(tier.id) : 0;
}

/** 档位 id → 时长（小时），回包给面板确认用；未知档位返回 0。 */
function staffHoursByTierId(tierId: number): number {
    const tier = STAFF_TIERS.find(t => Number(t.id) === tierId);
    return tier ? Math.round(Number(tier.hireSec) / 3600) : 0;
}

const LABELS: Record<string, string> = {
    create: '餐厅开张',
    trial: '菜品试做',
    revealRecipe: '查看试做配方',
    hire: '雇佣员工',
    changeStaffJob: '调整员工岗位',
    rebalanceStaffJobs: '按灶台配比调整员工岗位',
    previewLayout: '预览装修布局',
    saveLayout: '保存装修布局',
    buyMallGoods: '购买餐厅商城商品',
    claimOpeningTask: '领取开业大吉任务奖励',
    claimOpeningTier: '领取开业大吉阶段奖励',
    claimOpeningAll: '一键领取开业大吉奖励',
    claimBattlePass: '领取爆单计划奖励',
    claimBattlePassAll: '一键领取爆单计划奖励',
    visitFriend: '查看好友餐厅',
    markRecipeViewed: '查看菜谱',
    markResearchableRedDot: '清除研发红点',
    markResearchPopupViewed: '关闭研发弹窗',
    // fb611edd 拆件：资料/兼职/社交互动/活跃度礼包/道具使用
    rename: '修改餐厅名称',
    previewResign: '预览辞职损失',
    resign: '兼职辞职',
    claimWage: '领取兼职工资',
    trustCheckStart: '发起员工互动',
    trustCheckDecide: '回应员工互动',
    trustCheckMarkViewed: '标记互动已读',
    cleanSocialItems: '清理餐厅社交物品',
    claimDailyReward: '领取每日活跃度礼包',
    useItem: '使用餐厅道具',
};

function tsMs(value: any): number {
    const n = Number(value) || 0;
    if (!n) return 0;
    return n > 1e12 ? n : n * 1000;
}

function createRestaurantActions(ctx: any) {
    const {
        types, rpc, sender, readRestaurant, str, num, itemDto, fail, serializeMutation,
        dishById, ingredientById, ingredientDto,
        enterHostScene, leaveHostScene, openRestaurantVisit, summarizeVisitorView,
        readRestaurantTasks,
    } = ctx;

    function intValue(value: any, label: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
        const n = Number(value);
        if (!Number.isSafeInteger(n) || n < min || n > max) fail(`${label}无效`, 'RESTAURANT_INVALID_INPUT');
        return n;
    }

    function gidValue(value: any): string {
        const gid = String(value ?? '').trim();
        if (!gid || !/^\d{1,20}$/.test(gid)) fail('好友 GID 无效', 'RESTAURANT_INVALID_INPUT');
        return gid;
    }

    /** 非餐厅命名空间的协议（activitypb / mallpb）：自己编码解码，不吃 rpc 的 Restaurant 前缀。 */
    async function rawRpc(service: string, method: string, requestType: string, replyType: string, input: any = {}): Promise<any> {
        const reqType = types[requestType];
        if (!reqType) fail(`协议类型缺失: ${requestType}`, 'RESTAURANT_PROTO_MISSING');
        const respType = types[replyType];
        if (!respType) fail(`协议类型缺失: ${replyType}`, 'RESTAURANT_PROTO_MISSING');
        const payload = Buffer.from(reqType.encode(reqType.fromObject(input || {})).finish());
        const { body } = await sender(service, method, payload);
        try {
            return respType.decode(body);
        } catch {
            // 服务端某个子字段换了 wire type 会让整包 decode 抛错（F-33），
            // 别把整个餐厅活动列表/商城回包丢掉，逐字段降级解出来。
            return decodeReplyIsolated(respType, body, `${service}.${method}`);
        }
    }

    function mergeRewards(list: any[]): any[] {
        const map = new Map<string, any>();
        for (const item of list) {
            if (!item || !item.id) continue;
            const prev = map.get(item.id);
            if (prev) prev.count = String(Number(prev.count || 0) + Number(item.count || 0));
            else map.set(item.id, { ...item });
        }
        return [...map.values()];
    }

    // ==================== 开业 ====================

    async function createRestaurant(payload: any) {
        return serializeMutation(async () => {
            const name = String(payload.name || '').trim();
            if (!name) fail('请填写餐厅名称', 'RESTAURANT_INVALID_INPUT');
            if (name.length > 20) fail('餐厅名称不能超过 20 个字', 'RESTAURANT_INVALID_INPUT');
            const cuisineId = intValue(payload.cuisineId ?? payload.cuisine_id, '菜系', 1, 99);
            const characterId = intValue(payload.characterId ?? payload.character_id ?? payload.avatar ?? 1, '餐厅形象', 1, 99);
            // 先检测：已开业就别再发 CreateRestaurant
            const existing = await readRestaurant();
            if (existing) {
                return { action: 'create', skipped: true, reason: '餐厅已开业，无需重复创建', notice: '餐厅已开业' };
            }
            await rpc(RESTAURANT_SERVICE, 'createRestaurant', 'CreateRestaurantRequest', 'CreateRestaurantReply', {
                name, cuisine_id: cuisineId, character_id: characterId,
            });
            return { action: 'create', skipped: false, name, cuisineId: String(cuisineId), notice: `餐厅「${name}」开张成功` };
        });
    }

    // ==================== 菜谱：试做 / 揭示配方 / 已读 ====================

    /** 试做本体（不包串行器）：研发流程已在串行器里时要直接调它，嵌套 serializeMutation 会死锁。 */
    async function doTrialRecipe(payload: any) {
        const dishId = intValue(payload.dishId ?? payload.dish_id ?? payload.recipeId ?? payload.recipe_id, '菜谱', 1);
        const raw = Array.isArray(payload.ingredientIds ?? payload.ingredient_ids)
            ? (payload.ingredientIds ?? payload.ingredient_ids)
            : String(payload.ingredientIds ?? payload.ingredient_ids ?? '').split(/[\s,，]+/).filter(Boolean);
        const ingredientIds = (raw as any[]).map(id => intValue(id, '食材 ID', 1, 2147483647));
        if (!ingredientIds.length) fail('请先选择要试做的食材', 'RESTAURANT_INVALID_INPUT');
        const reply = await rpc(RECIPE_SERVICE, 'trialRecipe', 'TrialRecipeRequest', 'TrialRecipeReply', {
            dish_id: dishId, ingredient_ids: ingredientIds,
        });
        const matched = !!reply?.matched;
        const slots = (reply?.slots || []).map((slot: any) => {
            const id = str(slot.ingredient_id);
            return { ingredientId: id, name: ingredientById.get(id)?.name || `食材 #${id}`, match: !!slot.match };
        });
        const progress = reply?.trial_progress || null;
        const trial = progress ? { failCount: num(progress.fail_count), canReveal: !!progress.can_reveal } : null;
        return {
            action: 'trial',
            dishId: String(dishId),
            matched,
            slots,
            researchCost: (reply?.research_cost || []).map(itemDto),
            trial,
            notice: matched
                ? '试做成功，配方匹配'
                : `试做未匹配（已失败 ${trial?.failCount ?? 0} 次${trial?.canReveal ? '，可以查看配方了' : ''}）`,
        };
    }

    async function trialRecipe(payload: any) {
        return serializeMutation(() => doTrialRecipe(payload));
    }

    /** 揭示配方本体（不包串行器），同上供研发流程复用。 */
    async function doRevealRecipe(payload: any) {
        const dishId = intValue(payload.dishId ?? payload.dish_id ?? payload.recipeId ?? payload.recipe_id, '菜谱', 1);
        const reply = await rpc(RECIPE_SERVICE, 'revealRecipe', 'RevealRecipeRequest', 'RevealRecipeReply', { dish_id: dishId });
        const ingredientIds = (reply?.ingredient_ids || []).map(str);
        return {
            action: 'revealRecipe',
            dishId: String(dishId),
            ingredientIds,
            ingredients: ingredientIds.map((id: string) => ingredientDto(id)),
            costs: (reply?.costs || []).map(itemDto),
            notice: `已揭示配方：${ingredientIds.map((id: string) => ingredientById.get(id)?.name || `#${id}`).join('、') || '无'}`,
        };
    }

    async function revealRecipe(payload: any) {
        return serializeMutation(() => doRevealRecipe(payload));
    }

    /** 纯标记动作（已读 / 红点 / 弹窗），不落经济，不需要 serializeMutation。 */
    async function markRecipeViewed(payload: any) {
        const dishId = intValue(payload.dishId ?? payload.dish_id ?? payload.recipeId ?? payload.recipe_id, '菜谱', 1);
        await rpc(RECIPE_SERVICE, 'markRecipeViewed', 'MarkRecipeViewedRequest', 'MarkRecipeViewedReply', { dish_ids: [dishId] });
        return { action: 'markRecipeViewed', dishId: String(dishId), notice: '' };
    }

    async function markResearchableRedDot(payload: any) {
        const ids = Array.isArray(payload.dishIds ?? payload.dish_ids)
            ? (payload.dishIds ?? payload.dish_ids).map((id: any) => intValue(id, '菜谱', 1))
            : [];
        await rpc(RECIPE_SERVICE, 'markResearchableRedDot', 'MarkResearchableRedDotRequest', 'MarkResearchableRedDotReply', { dish_ids: ids });
        return { action: 'markResearchableRedDot', notice: '' };
    }

    async function markResearchPopupViewed(payload: any) {
        const dishId = intValue(payload.dishId ?? payload.dish_id ?? payload.recipeId ?? payload.recipe_id, '菜谱', 1);
        await rpc(RECIPE_SERVICE, 'markResearchPopupViewed', 'MarkResearchPopupViewedRequest', 'MarkResearchPopupViewedReply', { dish_id: dishId });
        return { action: 'markResearchPopupViewed', dishId: String(dishId), notice: '' };
    }

    // ==================== 雇员：雇佣 ====================

    async function hireStaff(payload: any) {
        return serializeMutation(async () => {
            // 手动雇佣时长（F-60）：payload.hours ∈ {6,12,24} → 换算成时长档 tier_id（协议里时长就是档位）。
            // 不传 hours 时完全沿用旧口径（tierId/optionId/tier_id，默认 1 = 6 小时），老调用点零回归。
            const rawHours = payload.hours ?? payload.hireHours ?? payload.hire_hours;
            const hoursGiven = rawHours !== undefined && rawHours !== null && rawHours !== '';
            const rawTier = payload.tierId ?? payload.optionId ?? payload.tier_id;
            let tierId: number;
            let hours = 0;
            if (hoursGiven) {
                const n = Number(rawHours);
                if (!STAFF_HIRE_HOURS.includes(n)) {
                    fail('雇佣时长只支持 6 / 12 / 24 小时', 'RESTAURANT_INVALID_INPUT');
                }
                hours = n;
                tierId = staffTierIdByHours(hours);
                if (!tierId) fail(`雇佣时长 ${hours} 小时没有对应档位`, 'RESTAURANT_INVALID_INPUT');
                if (rawTier !== undefined && rawTier !== null && rawTier !== '') {
                    const explicitTier = intValue(rawTier, '雇佣档位', 1, 99);
                    if (explicitTier !== tierId) {
                        fail(`雇佣时长 ${hours} 小时与档位 ${explicitTier} 不一致`, 'RESTAURANT_INVALID_INPUT');
                    }
                }
            } else {
                tierId = intValue(rawTier ?? 1, '雇佣档位', 1, 99);
                hours = staffHoursByTierId(tierId);
            }
            const job = intValue(payload.job ?? payload.role ?? 2, '职位', 1, 3);
            const source = intValue(payload.source ?? 1, '候选来源', 1, 3);
            const rawCfgId = payload.cfgId ?? payload.staffCfgId ?? payload.staff_cfg_id ?? payload.cfg_id;
            const rawTargetId = Number(payload.targetId ?? payload.target_id ?? payload.gid ?? 0);
            const targetId = Number.isSafeInteger(rawTargetId) && rawTargetId > 0 ? rawTargetId : 0;
            // source=1 是系统 NPC（按 cfg_id 认人，cfg_id 必须 ≥1）；
            // source=2 是好友（**没有 cfg_id**，只按 target.gid 认人）——原来这里对 cfgId 一律要求 ≥1，
            // 好友候选的 cfg_id 是 0，于是面板的「雇佣」按钮永远过不了校验（F-23 修的缺口）。
            if (source === 2 && !targetId) fail('雇佣好友需要候选 gid', 'RESTAURANT_BAD_REQUEST');
            const cfgId = source === 2
                ? Math.max(0, Number(rawCfgId) || 0)
                : intValue(rawCfgId, '员工编号', 1);
            const target: any = { source, tier_id: tierId, job, cfg_id: cfgId };
            if (targetId > 0) target.target_id = targetId;
            const reply = await rpc(STAFF_SERVICE, 'hireStaff', 'HireStaffRequest', 'HireStaffResponse', { targets: [target] });
            const result = (reply?.results || [])[0] || null;
            if (result && num(result.code) > 0) {
                const code = num(result.code);
                // 1054326 = RestaurantStaffCandidateCooldown（game.js 枚举）：候选处于雇佣冷却，
                // 对应候选 state=3（客户端文案「休息中」），冷却期内不可雇。
                const message = code === 1054326
                    ? '好友正在休息中（候选冷却），暂不可雇佣（错误码 1054326）'
                    : `雇佣失败（错误码 ${code}）`;
                fail(message, 'RESTAURANT_HIRE_FAILED');
            }
            const staff = result?.staff || null;
            const name = String(staff?.profile?.name || '')
                || (source === 2 ? `好友 ${targetId}` : `员工 ${cfgId}`);
            return {
                action: 'hire',
                hired: true,
                tierId,
                hours,
                staff: staff ? {
                    staffId: str(staff.staff_id),
                    cfgId: str(staff.cfg_id),
                    gid: str(staff.profile?.gid),
                    source: num(staff.profile?.source) || source,
                    job: num(staff.job),
                    name,
                } : null,
                totalCost: reply?.total_cost ? itemDto(reply.total_cost) : null,
                costs: reply?.total_cost ? [itemDto(reply.total_cost)] : [],
                notice: `已雇佣 ${name}`,
            };
        });
    }

    // ==================== 员工调岗（ChangeStaffJob） ====================

    function staffJobName(job: number): string {
        const staffAuto = require('./auto-staff');
        return staffAuto.STAFF_ROLE_NAMES[job] || `岗位 ${job}`;
    }

    function unconfirmedJobReplyError(): any {
        return Object.assign(new Error('员工岗位调整回执未确认，请核对在岗状态'), {
            code: 'RESTAURANT_STAFF_JOB_UNCONFIRMED',
            outcomeUnknown: true,
        });
    }

    /** 调岗前复核官方当前状态，避免对不可换岗、已离岗或目标岗位已满的员工提交请求。 */
    async function verifyStaffJobChange(staffId: string, job: number) {
        const staffAuto = require('./auto-staff');
        const overview = await rpc(STAFF_SERVICE, 'getEmployOverview', 'GetEmployOverviewRequest', 'GetEmployOverviewResponse', {});
        const employer = overview?.employer_state || {};
        const staffs = Array.isArray(employer?.staffs) ? employer.staffs : [];
        const staff = staffs.find((s: any) => staffAuto.employmentId(s?.employment_id ?? s?.employmentId) === staffId);
        if (!staff) fail('员工已不在岗，请刷新后重试', 'RESTAURANT_STAFF_JOB_INVALID');
        if (staff.can_change_job === false) fail('该员工当前不可调整岗位', 'RESTAURANT_STAFF_JOB_INVALID');
        const from = Number(staff.job ?? staff.role);
        if (![1, 2, 3].includes(from)) fail('员工当前岗位无法确认', 'RESTAURANT_STAFF_JOB_INVALID');
        if (from === job) fail(`员工已在${staffJobName(job)}岗位`, 'RESTAURANT_STAFF_JOB_INVALID');
        const quotas = Array.isArray(employer?.quotas) ? employer.quotas : [];
        const row = quotas.find((q: any) => Number(q?.job ?? q?.role) === job);
        if (row) {
            const rawMax = Number(row.max ?? row.field3 ?? 0);
            const count = staffs.filter((s: any) => Number(s.job ?? s.role) === job).length;
            if (Number.isSafeInteger(rawMax) && rawMax > 0 && count >= rawMax)
                fail(`${staffJobName(job)}岗位名额已满`, 'RESTAURANT_STAFF_JOB_FULL');
        }
        return { staff, from };
    }

    async function changeStaffJob(payload: any) {
        return serializeMutation(async () => {
            const staffAuto = require('./auto-staff');
            const staffId = staffAuto.employmentId(payload.employmentId ?? payload.employment_id);
            if (!staffId) fail('员工雇佣编号无效', 'RESTAURANT_INVALID_INPUT');
            const job = intValue(payload.job ?? payload.role, '岗位', 1, 3);
            const before = await verifyStaffJobChange(staffId, job);
            const reply = await rpc(STAFF_SERVICE, 'changeStaffJob', 'ChangeStaffJobRequest', 'ChangeStaffJobResponse', {
                employment_id: staffId,
                job,
            });
            const updated = reply?.staff;
            if (!updated
                || staffAuto.employmentId(updated.employment_id ?? updated.employmentId) !== staffId
                || Number(updated.job) !== job) {
                throw unconfirmedJobReplyError();
            }
            const name = String(updated?.profile?.name || before.staff?.profile?.name || `员工 ${staffId}`);
            return {
                action: 'changeStaffJob',
                completed: 1,
                employmentId: staffId,
                job,
                from: before.from,
                notice: `已将 ${name} 从${staffJobName(before.from)}调整为${staffJobName(job)}`,
            };
        });
    }

    async function rebalanceStaffJobs(payload: any) {
        return serializeMutation(async () => {
            const staffAuto = require('./auto-staff');
            const rawRoles = payload.roles ?? [1, 2, 3];
            const roles = [...new Set((Array.isArray(rawRoles) ? rawRoles : []).map(Number).filter((r: number) => [1, 2, 3].includes(r)))];
            if (!roles.length) fail('请至少选择一个岗位', 'RESTAURANT_INVALID_INPUT');

            const [getReply, overview] = await Promise.all([
                rpc(RESTAURANT_SERVICE, 'getRestaurant', 'GetRestaurantRequest', 'GetRestaurantReply'),
                rpc(STAFF_SERVICE, 'getEmployOverview', 'GetEmployOverviewRequest', 'GetEmployOverviewResponse', {}),
            ]);
            const restaurant = getReply?.restaurant;
            if (!restaurant || !restaurant?.profile?.name) fail('餐厅尚未创建', 'RESTAURANT_NOT_CREATED');
            const employer = overview?.employer_state;
            if (!employer || !num(employer?.max_staffs)) fail('员工岗位数据不可用', 'RESTAURANT_EMPLOYEE_UNKNOWN');
            const staffs = Array.isArray(employer?.staffs) ? employer.staffs : [];
            const layout = Array.isArray(restaurant?.layout?.furnitures)
                ? restaurant.layout.furnitures.map((f: any) => ({ instanceId: str(f?.instance_id), itemId: str(f?.item_id) }))
                : [];
            if (staffAuto.countStoves(layout) === null) {
                return { action: 'rebalanceStaffJobs', completed: 0, notice: '未读取到灶台布局，无法计算岗位配比' };
            }
            const plans = staffAuto.planRoleRebalance({
                staffs,
                capacity: num(employer?.max_staffs),
                quotas: (Array.isArray(employer?.quotas) ? employer.quotas : []).map((q: any) => ({
                    job: num(q?.job),
                    count: num(q?.count),
                    max: num(q?.max),
                })),
                layout,
            }, roles);
            if (!plans.length) {
                return { action: 'rebalanceStaffJobs', completed: 0, notice: '当前员工岗位已符合灶台配比' };
            }
            const details: string[] = [];
            const failures: string[] = [];
            let completed = 0;
            for (const plan of plans) {
                try {
                    const reply = await rpc(STAFF_SERVICE, 'changeStaffJob', 'ChangeStaffJobRequest', 'ChangeStaffJobResponse', {
                        employment_id: plan.employmentId,
                        job: plan.to,
                    });
                    const updated = reply?.staff;
                    if (!updated
                        || staffAuto.employmentId(updated.employment_id ?? updated.employmentId) !== plan.employmentId
                        || Number(updated.job) !== plan.to) {
                        throw unconfirmedJobReplyError();
                    }
                    const name = String(updated?.profile?.name || plan.name);
                    details.push(`已将 ${name} 从${staffJobName(plan.from)}调整为${staffJobName(plan.to)}`);
                    completed += 1;
                } catch (cause: any) {
                    if (cause?.outcomeUnknown) throw cause;
                    failures.push(`${plan.name}：${cause?.message || '调整失败'}`);
                }
            }
            if (!completed) fail(failures[0] || '员工岗位调整失败', 'RESTAURANT_STAFF_REBALANCE_FAILED');
            let notice = details.length === 1 ? details[0] : `已调整 ${completed} 名员工岗位：${details.join('；')}`;
            if (failures.length) notice += `；${failures.length} 项失败：${failures.join('；')}`;
            return { action: 'rebalanceStaffJobs', completed, notice };
        });
    }

    // ==================== 装修：预览 / 保存布局 ====================

    function normalizePlacements(raw: any): any[] {
        if (!Array.isArray(raw) || !raw.length) fail('请先选择要摆放的家具', 'RESTAURANT_INVALID_INPUT');
        if (raw.length > 80) fail('一次最多保存 80 个家具位置', 'RESTAURANT_INVALID_INPUT');
        return raw.map((item: any) => {
            const pos = item?.placement || item?.pos || item?.position || {};
            const instanceId = item?.instanceId ?? item?.instance_id;
            const itemId = item?.itemId ?? item?.item_id ?? item?.furnitureCfgId ?? item?.furnitureId ?? item?.furniture_id;
            const placement: any = {
                zone_id: intValue(pos.zone_id ?? pos.zoneId ?? item?.zoneId ?? 1, '区域', 1, 999),
                position_x: intValue(pos.position_x ?? pos.positionX ?? pos.x ?? 8, 'X 坐标', 0, 99),
                position_y: intValue(pos.position_y ?? pos.positionY ?? pos.y ?? 8, 'Y 坐标', 0, 99),
                direction: intValue(pos.direction ?? item?.direction ?? 1, '朝向', 0, 9),
            };
            const placed: any = { placement };
            if (instanceId !== undefined && instanceId !== null && instanceId !== '' && Number(instanceId) > 0) {
                placed.instance_id = intValue(instanceId, '家具实例', 1, 2147483647);
            } else {
                placed.item_id = intValue(itemId, '家具编号', 1);
            }
            return placed;
        });
    }

    async function previewLayout(payload: any) {
        const placements = normalizePlacements(payload.placements);
        const reply = await rpc(BUILD_SERVICE, 'previewSaveLayout', 'PreviewSaveLayoutRequest', 'PreviewSaveLayoutReply', {
            layout_id: num(payload.layoutId ?? payload.layout_id),
            change: { added: placements, updated: [], removed_instance_ids: [] },
        });
        const score = reply?.score_preview || null;
        return {
            action: 'previewLayout',
            placements: placements.length,
            costs: (reply?.costs || []).map(itemDto),
            score: score ? {
                beforeTotal: str(score.before_total),
                afterTotal: str(score.after_total),
                beforeBuildLevel: num(score.before_build_level),
                afterBuildLevel: num(score.after_build_level),
            } : null,
            notice: score
                ? `装修评分 ${str(score.before_total)} → ${str(score.after_total)}（等级 ${num(score.before_build_level)} → ${num(score.after_build_level)}）`
                : '已计算装修评分与消耗',
        };
    }

    async function saveLayout(payload: any) {
        return serializeMutation(async () => {
            const placements = normalizePlacements(payload.placements);
            const layoutId = num(payload.layoutId ?? payload.layout_id);
            const change = { added: placements, updated: [], removed_instance_ids: [] };
            // 官方 SaveLayout 要求服务端先存在与当前布局版本及本次变更一致的预览记录，
            // 未预览直接保存或预览过期/版本变更会报「缺少有效预览或版本不匹配，需重新预览后保存」。
            // 在同一场景会话内先执行一次 PreviewSaveLayout，再提交 SaveLayout。
            const previewReply = await rpc(BUILD_SERVICE, 'previewSaveLayout', 'PreviewSaveLayoutRequest', 'PreviewSaveLayoutReply', {
                layout_id: layoutId,
                change,
            });
            const previewCosts = (previewReply?.costs || []).map(itemDto);
            const diamondCost = previewCosts.reduce((sum: number, item: any) => (
                String(item?.id) === '1004' ? sum + Math.abs(Number(item?.count) || 0) : sum
            ), 0);
            if (diamondCost > 0 && payload.allowDiamond !== true) {
                fail(`本次装修需消耗钻石 ×${diamondCost}，请先预览确认后再保存`, 'RESTAURANT_DIAMOND_PROTECTED');
            }
            if (Array.isArray(payload.expectedCosts)) {
                const expectedMap = new Map<string, number>();
                for (const item of payload.expectedCosts) {
                    const id = String(item?.itemId ?? item?.id ?? '');
                    const amount = Math.abs(Number(item?.amount ?? item?.count ?? 0)) || 0;
                    if (id && id !== '0') expectedMap.set(id, (expectedMap.get(id) || 0) + amount);
                }
                for (const item of previewCosts) {
                    const id = String(item?.id || '');
                    const actual = Math.abs(Number(item?.count) || 0);
                    const expected = expectedMap.get(id) || 0;
                    if (id && actual > expected) {
                        fail(`装修消耗已变化（${item.name} ×${actual}），请重新预览后保存`, 'RESTAURANT_PRICE_CHANGED');
                    }
                }
            }
            const saveReq: any = { layout_id: layoutId, change };
            const layoutName = String(payload.name ?? '').trim();
            if (layoutName) saveReq.name = layoutName;
            const reply = await rpc(BUILD_SERVICE, 'saveLayout', 'SaveLayoutRequest', 'SaveLayoutReply', saveReq);
            const costs = (reply?.costs || []).map(itemDto);
            return {
                action: 'saveLayout',
                placements: placements.length,
                costs,
                layoutId: reply?.layout ? str(reply.layout.layout_id) : '',
                notice: `装修已保存，共摆放 ${placements.length} 件${costs.length ? `，消耗 ${costs.map((c: any) => `${c.name} ×${c.count}`).join('、')}` : ''}`,
            };
        });
    }

    // ==================== 商城（餐厅礼包商店 8 / 限时商店 9） ====================

    function mallProductDto(g: any, slotType: number) {
        const productId = str(g?.goods_id);
        const rewards = (g?.reward_items || []).map(itemDto);
        const priceItem = g?.price || {};
        const currencyId = str(priceItem.id);
        const unitPrice = num(priceItem.count);
        const isFree = !!g?.is_free;
        const limit = g?.purchase_limit || {};
        const limitType = num(limit.limit_type);
        const limitCurrent = num(limit.bought_count);
        const limitMax = num(limit.limit_count);
        const remaining = limitType && limitMax > 0 ? Math.max(0, limitMax - limitCurrent) : null;
        const discountPrice = num(g?.discount_price);
        const discountEndMs = tsMs(g?.discount_end_time);
        const hasDiscount = discountPrice > 0 && (discountEndMs === 0 || discountEndMs > Date.now());
        const priceCount = isFree ? 0 : (hasDiscount ? discountPrice : unitPrice);
        const isOwned = !!g?.is_owned;
        const adOnly = !!g?.ad_only;
        let unavailableReason = '';
        if (!g?.is_available) unavailableReason = '暂不可购买';
        else if (isOwned) unavailableReason = '已拥有';
        else if (adOnly) unavailableReason = '需通过广告获取';
        else if (remaining !== null && remaining <= 0) unavailableReason = '已达限购';
        const canBuy = !unavailableReason;
        return {
            productId,
            id: productId,
            slotType,
            slotName: MALL_SLOT_NAMES[slotType] || `商城 ${slotType}`,
            name: String(g?.name || '') || rewards.map((r: any) => r.name).join(' + ') || `商品 ${productId}`,
            rewards,
            price: {
                itemId: currencyId,
                name: currencyId === '0' ? '' : itemDto({ id: currencyId }).name,
                count: priceCount,
                unitPrice,
                isFree,
            },
            isFree,
            originalPrice: unitPrice,
            hasDiscount,
            discountPrice,
            limitType,
            limitCurrent,
            limitMax,
            remaining,
            restrictionText: limitType && limitMax > 0 ? `${limitCurrent}/${limitMax}` : (limitMax > 0 ? `${limitCurrent}/${limitMax}` : '不限购'),
            isOwned,
            adOnly,
            canBuy,
            unavailableReason,
            pic: String(g?.pic || ''),
        };
    }

    async function readMallTabs(slotTypes: number[] = MALL_SLOTS) {
        const tabs: any[] = [];
        for (const slotType of slotTypes) {
            const tab: any = { slotType, name: MALL_SLOT_NAMES[slotType] || `商城 ${slotType}`, products: [], error: '' };
            try {
                const reply = await rawRpc(MALL_SERVICE, 'GetMallListBySlotType', 'GetMallListBySlotTypeRequest', 'GetMallListBySlotTypeResponse', {
                    slot_type: slotType, is_manual_open: true, global_scene_id: 3,
                });
                tab.products = (reply?.goods_list || []).map((g: any) => mallProductDto(g, slotType)).filter((p: any) => p.productId !== '0');
                tab.refreshSec = str(reply?.refresh_countdown);
            } catch (error: any) {
                tab.error = String(error?.message || error || '读取失败');
            }
            tabs.push(tab);
            await sleep(RPC_STEP_GAP_MS);
        }
        return tabs;
    }

    async function getRestaurantMall() {
        const tabs = await readMallTabs(MALL_SLOTS);
        return { tabs };
    }

    async function buyMallGoods(payload: any) {
        return serializeMutation(async () => {
            const goodsId = intValue(payload.goodsId ?? payload.goods_id ?? payload.productId ?? payload.id, '商品', 1);
            let count = intValue(payload.count ?? payload.buyNum ?? payload.buy_num ?? 1, '购买数量', 1, 999);
            const slotHint = Number(payload.slotType ?? payload.slot_type ?? 0);
            const slots = Number.isSafeInteger(slotHint) && slotHint > 0 ? [slotHint] : MALL_SLOTS;
            let product: any = null;
            for (const slotType of slots) {
                let reply: any;
                try {
                    reply = await rawRpc(MALL_SERVICE, 'GetMallListBySlotType', 'GetMallListBySlotTypeRequest', 'GetMallListBySlotTypeResponse', {
                        slot_type: slotType, is_manual_open: true, global_scene_id: 3,
                    });
                } catch {
                    continue;
                }
                const found = (reply?.goods_list || [])
                    .map((g: any) => mallProductDto(g, slotType))
                    .find((p: any) => p.productId === String(goodsId));
                if (found) { product = found; break; }
                await sleep(RPC_STEP_GAP_MS);
            }
            if (!product) fail('餐厅商城没有这个商品或已下架', 'RESTAURANT_MALL_PRODUCT_NOT_FOUND');
            if (!product.canBuy) fail(product.unavailableReason || '商品当前不可购买', 'RESTAURANT_MALL_UNAVAILABLE');
            if (product.isFree) count = 1;
            if (product.remaining !== null && count > product.remaining) {
                fail(`该商品剩余可购 ${product.remaining} 份`, 'RESTAURANT_MALL_LIMIT');
            }
            const reply = await rawRpc(MALL_SERVICE, 'Purchase', 'PurchaseRequest', 'PurchaseResponse', {
                goods_id: goodsId, count,
            });
            if (reply?.success !== true) fail('商城未确认购买成功，请刷新核对', 'RESTAURANT_MALL_BUY_FAILED');
            const rewards = (Array.isArray(reply?.reward_items) && reply.reward_items.length
                ? reply.reward_items
                : product.rewards).map(itemDto);
            const costs = !product.isFree && product.price.itemId !== '0'
                ? [{
                    ...itemDto({ id: product.price.itemId, count: String(product.price.count * count) }),
                    count: String(product.price.count * count),
                }]
                : [];
            return {
                action: 'buyMallGoods',
                productId: product.productId,
                name: product.name,
                count,
                rewards,
                costs,
                notice: product.isFree
                    ? `已领取 ${product.name} ×${count}`
                    : `已购买 ${product.name} ×${count}，消耗 ${product.price.name} ×${product.price.count * count}`,
            };
        });
    }

    // ==================== 活动：开业大吉 / 爆单计划 ====================

    function flattenActivities(reply: any): any[] {
        const result: any[] = [];
        const walk = (entries: any[]) => {
            for (const entry of entries || []) {
                if (!entry) continue;
                result.push(entry);
                if (Array.isArray(entry.children)) walk(entry.children);
            }
        };
        walk(reply?.activities || []);
        return result;
    }

    function mapOpeningActivity(reply: any): any {
        const entry = flattenActivities(reply).find((e: any) => e?.task && ((e.task.tasks || []).length || (e.task.tiers || []).length));
        if (!entry) return null;
        const head = entry.activity || {};
        const body = entry.task || {};
        const tasks = (body.tasks || []).map((t: any) => {
            const status = num(t.status);
            return {
                taskId: str(t.task_id),
                progress: str(t.progress),
                target: str(t.target),
                status,
                desc: String(t.desc || ''),
                unlockDay: num(t.unlock_day),
                rewards: (t.reward || []).map(itemDto),
                canClaim: status === 2,
                claimed: status === 3,
                locked: status === 4,
            };
        });
        const tiers = (body.tiers || []).map((t: any) => {
            const status = num(t.status);
            return {
                tierId: str(t.tier_id),
                threshold: str(t.threshold),
                status,
                rewards: (t.reward || []).map(itemDto),
                canClaim: status === 2,
                claimed: status === 3,
                locked: status === 1,
            };
        });
        const beginSec = num(head.begin_time);
        const endSec = num(head.end_time);
        return {
            activityId: str(head.activity_id),
            title: String(head.name || '') || '开业大吉',
            beginSec: str(head.begin_time),
            endSec: str(head.end_time),
            beginMs: tsMs(beginSec),
            endMs: tsMs(endSec),
            tierPoints: str(body.tier_points),
            tasks,
            tiers,
            claimableTaskCount: tasks.filter((t: any) => t.canClaim).length,
            claimableTierCount: tiers.filter((t: any) => t.canClaim).length,
        };
    }

    function mapGrowthTier(t: any, context?: { groupId?: number, groupUnlocked?: boolean, fundUnlocked?: boolean }): any {
        const groupId = num(t.group_id) || num(context?.groupId);
        const state = num(t.state);
        const reached = !!t.reached || (state === 2 && !t.free_claimed && !t.paid_claimed);
        const freeClaimed = !!t.free_claimed;
        const paidClaimed = !!t.paid_claimed;
        const freeRewards = (t.free_reward || []).map(itemDto);
        const paidRewards = (t.reward || []).map(itemDto);
        // 付费进阶轨道未解锁（groupUnlocked === false）或免费档已领且付费未解锁时，
        // 服务端会返回 state=2、reached=true、claimable=false；不得误判为可领，避免反复空领。
        const groupLocked = context?.groupUnlocked === false;
        const claimedAllAvailable = freeClaimed && (paidClaimed || context?.fundUnlocked === false);
        const canClaim = !groupLocked && (!!t.claimable || (!claimedAllAvailable && state === 2 && reached));
        const conditions = (t.conditions || []).map((c: any) => ({
            type: str(c.type),
            current: num(c.current_value),
            target: num(c.target_value),
            reached: !!c.reached,
        }));
        return {
            tierId: num(t.tier_id),
            groupId,
            state,
            reached,
            freeClaimed,
            paidClaimed,
            freeRewards,
            paidRewards,
            claimable: canClaim,
            canClaim,
            freeCanClaim: canClaim && freeRewards.length > 0,
            paidCanClaim: canClaim && paidRewards.length > 0,
            serverClaimable: !!t.claimable,
            serverReached: !!t.reached,
            conditions,
            threshold: conditions[0]?.target || 0,
        };
    }

    /** 官方 groups 双轨结构：每个组的档位都用自己的 reward(3) 承载该轨道奖励（group 1 免费 / group 2 进阶）。 */
    function mapGrowthTrackTier(t: any, context: { groupId: number, groupUnlocked?: boolean, fundUnlocked?: boolean }): any {
        const groupId = num(t.group_id) || num(context.groupId);
        const freeTrack = groupId === 1 || groupId === 0;
        const state = num(t.state);
        const reached = !!t.reached || state === 2;
        const freeClaimed = !!t.free_claimed;
        const paidClaimed = !!t.paid_claimed;
        const rewardField = (t.reward || []).map(itemDto);
        const freeRewardField = (t.free_reward || []).map(itemDto);
        // 官方双轨页面：group 1/2 的档位都以 reward(3) 作为该轨道自己的奖励；
        // 免费轨道只在 reward 为空时兼容旧字段 free_reward(5)。
        const rewards = rewardField.length ? rewardField : freeTrack ? freeRewardField : [];
        // 官方组内档位以 paid_claimed 表示该轨道是否已领；免费轨道同时兼容 free_claimed。
        const claimed = freeTrack ? freeClaimed || paidClaimed : paidClaimed;
        const groupLocked = !freeTrack && (context.groupUnlocked === false || context.fundUnlocked === false);
        const canClaim = !groupLocked && reached && rewards.length > 0 && !claimed;
        const conditions = (t.conditions || []).map((c: any) => ({
            type: str(c.type),
            current: num(c.current_value),
            target: num(c.target_value),
            reached: !!c.reached,
        }));
        return {
            tierId: num(t.tier_id),
            groupId,
            track: freeTrack ? 'free' : 'paid',
            state,
            reached,
            freeClaimed,
            paidClaimed,
            claimed,
            reward: rewards,
            freeReward: freeRewardField,
            freeRewards: freeTrack ? rewards : [],
            paidRewards: freeTrack ? [] : rewards,
            claimable: canClaim,
            canClaim,
            freeCanClaim: freeTrack && canClaim,
            paidCanClaim: !freeTrack && canClaim,
            serverClaimable: !!t.claimable,
            serverReached: !!t.reached,
            conditions,
            threshold: conditions[0]?.target || 0,
        };
    }

    /** 把同一 tierId 的免费/进阶两条轨道合并成一行展示。 */
    function mergeGrowthTrackTiers(entries: any[]): any[] {
        const lanes = new Map<number, { free?: any, paid?: any }>();
        for (const entry of entries) {
            const tierId = num(entry.tierId);
            if (!tierId) continue;
            const pair: { free?: any, paid?: any } = lanes.get(tierId) || {};
            if (entry.track === 'paid') {
                if (!pair.paid) pair.paid = entry;
            } else if (!pair.free) {
                pair.free = entry;
            }
            lanes.set(tierId, pair);
        }
        return Array.from(lanes.entries()).map(([tierId, pair]) => {
            const free = pair.free;
            const paid = pair.paid;
            const ref = free || paid;
            const freeCanClaim = !!free?.canClaim;
            const paidCanClaim = !!paid?.canClaim;
            return {
                tierId,
                groupId: free?.groupId ?? paid?.groupId ?? 0,
                state: ref?.state ?? 0,
                reached: !!ref?.reached,
                freeClaimed: !!free?.claimed,
                paidClaimed: !!paid?.claimed,
                freeRewards: free?.reward || [],
                paidRewards: paid?.reward || [],
                freeCanClaim,
                paidCanClaim,
                claimable: freeCanClaim || paidCanClaim,
                canClaim: freeCanClaim || paidCanClaim,
                serverClaimable: !!(free?.serverClaimable || paid?.serverClaimable),
                serverReached: !!(free?.serverReached || paid?.serverReached),
                conditions: ref?.conditions || [],
                threshold: ref?.threshold || 0,
            };
        }).sort((a: any, b: any) => a.tierId - b.tierId);
    }

    function mapBattlePassActivity(reply: any): any {
        const entry = flattenActivities(reply).find((e: any) => e?.growth_fund
            && (num(e.growth_fund.score) > 0 || num(e.growth_fund.level) > 0
                || (e.growth_fund.tiers || []).length || (e.growth_fund.groups || []).length));
        if (!entry) return null;
        const head = entry.activity || {};
        const fund = entry.growth_fund || {};
        const fundUnlocked = !!fund.unlocked;
        const groupUnlockedById = new Map<number, boolean>();
        const groups = (fund.groups || []).map((g: any) => {
            const groupId = num(g.group_id);
            const unlocked = !!g.unlocked;
            if (groupId > 0) groupUnlockedById.set(groupId, unlocked);
            return {
                groupId,
                unlocked,
                level: num(g.level),
                hasClaimable: !!g.has_claimable_reward,
                tiers: (g.tiers || [])
                    .map((t: any) => mapGrowthTrackTier(t, { groupId, groupUnlocked: unlocked, fundUnlocked }))
                    .sort((a: any, b: any) => a.tierId - b.tierId),
            };
        });
        const trackTiers = groups.flatMap((g: any) => g.tiers);
        // 官方客户端按 group 展示双轨：group 1（免费档）的 tiers 决定等级列表，免费/进阶奖励分别取两组档位的 reward(3)。
        // 顶层 legacy tiers 只在服务端没有返回 groups 档位时兜底，不能覆盖 groups 中以 reward 承载的轨道奖励。
        const legacyTiers = (Array.isArray(fund.tiers) ? fund.tiers : []).map((t: any) => {
            const gid = num(t.group_id);
            return mapGrowthTier(t, {
                groupId: gid,
                groupUnlocked: groupUnlockedById.has(gid) ? groupUnlockedById.get(gid) : undefined,
                fundUnlocked,
            });
        }).sort((a: any, b: any) => a.groupId - b.groupId || a.tierId - b.tierId);
        const tiers = trackTiers.length
            ? mergeGrowthTrackTiers(trackTiers)
            : legacyTiers;
        const claimableTierIds = [...new Set<number>(tiers.filter((t: any) => t.canClaim).map((t: any) => t.tierId))];
        const beginSec = num(head.begin_time);
        const endSec = num(head.end_time);
        const scoreItemId = num(fund.score_item_id);
        const freeGroup = groups.find((g: any) => g.groupId === 1) || groups[0];
        const paidUnlocked = groups.some((g: any) => g.groupId !== 1 && g.groupId !== 0 && g.unlocked);
        return {
            activityId: str(head.activity_id),
            title: String(head.name || '') || '爆单计划',
            beginSec: str(head.begin_time),
            endSec: str(head.end_time),
            beginMs: tsMs(beginSec),
            endMs: tsMs(endSec),
            unlocked: fundUnlocked || paidUnlocked,
            level: freeGroup?.level || num(fund.level) || groups.find((g: any) => g.level > 0)?.level || 0,
            score: str(fund.score),
            passType: num(fund.pass_type),
            expPerDiamond: str(fund.exp_per_diamond),
            scoreItemId: String(scoreItemId || ''),
            scoreItemName: scoreItemId ? itemDto({ id: scoreItemId }).name : '',
            scoreItemIcon: scoreItemId ? itemDto({ id: scoreItemId }).image : '',
            unlockCost: (fund.unlock_cost || []).map(itemDto),
            groups,
            tiers,
            claimableTierIds,
            claimableCount: claimableTierIds.length,
        };
    }

    async function readActivityList(): Promise<any> {
        return rawRpc(ACTIVITY_SERVICE, 'List', 'ActivityListRequest', 'ActivityListReply', { game_scene_id: 3 });
    }

    async function getRestaurantActivities() {
        let list: any = null;
        try {
            list = await readActivityList();
        } catch (error: any) {
            return { opening: null, battlePass: null, error: String(error?.message || error || '读取失败') };
        }
        return { opening: mapOpeningActivity(list), battlePass: mapBattlePassActivity(list), error: '' };
    }

    async function claimOpening(action: string, payload: any) {
        return serializeMutation(async () => {
            const list = await readActivityList();
            const opening = mapOpeningActivity(list);
            if (!opening) fail('未找到开业大吉活动', 'RESTAURANT_ACTIVITY_NOT_FOUND');
            let targets: Array<{ kind: string, id: number }> = [];
            if (action === 'claimOpeningAll') {
                targets = [
                    ...opening.tasks.filter((t: any) => t.canClaim).map((t: any) => ({ kind: 'task', id: Number(t.taskId) })),
                    ...opening.tiers.filter((t: any) => t.canClaim).map((t: any) => ({ kind: 'tier', id: Number(t.tierId) })),
                ];
            } else if (action === 'claimOpeningTask') {
                targets = [{ kind: 'task', id: intValue(payload.taskId ?? payload.task_id, '任务', 1) }];
            } else {
                targets = [{ kind: 'tier', id: intValue(payload.tierId ?? payload.tier_id, '阶段奖励', 1) }];
            }
            if (!targets.length) fail('暂无可领取的开业大吉奖励', 'RESTAURANT_NOTHING_TO_CLAIM');
            const rewards: any[] = [];
            let claimed = 0;
            let lastError: any = null;
            for (const target of targets) {
                try {
                    const reply = target.kind === 'task'
                        ? await rawRpc(ACTIVITY_SERVICE, 'Operate', 'RestaurantActivityOperateRequest', 'ActivityOperateReply', {
                            activity_id: Number(opening.activityId),
                            operate_type: OPERATE_OPENING_TASK_CLAIM,
                            task_claim: { task_id: target.id },
                        })
                        : await rawRpc(ACTIVITY_SERVICE, 'Operate', 'RestaurantActivityOperateRequest', 'ActivityOperateReply', {
                            activity_id: Number(opening.activityId),
                            operate_type: OPERATE_OPENING_TIER_CLAIM,
                            task_tier_claim: { tier_id: target.id },
                        });
                    const awards = target.kind === 'task' ? reply?.task_claim?.awards : reply?.task_tier_claim?.awards;
                    rewards.push(...(awards || []).map(itemDto));
                    claimed += 1;
                } catch (error: any) {
                    lastError = error;
                    if (targets.length === 1) throw error;
                }
                await sleep(RPC_STEP_GAP_MS);
            }
            if (!claimed && lastError) throw lastError;
            const merged = mergeRewards(rewards);
            return {
                action,
                claimed,
                rewards: merged,
                notice: `已领取开业大吉奖励 ${claimed} 项${merged.length ? `，获得 ${merged.map((r: any) => `${r.name} ×${r.count}`).join('、')}` : ''}`,
            };
        });
    }

    async function claimBattlePass(action: string, payload: any) {
        return serializeMutation(async () => {
            const list = await readActivityList();
            const battlePass = mapBattlePassActivity(list);
            if (!battlePass) fail('未找到爆单计划活动', 'RESTAURANT_ACTIVITY_NOT_FOUND');
            // 合并后的档位里免费/进阶两条轨道各算一次：GrowthFundClaimReq 只有 tier_id 没有 group_id，
            // 服务端按 tier_id 逐条领取时两轨都可领要各发一次请求，不能按合并后的档位数只发一次。
            const trackCalls = (tiers: any[]): number[] => {
                const calls: number[] = [];
                for (const tier of tiers) {
                    const tracks = (tier.freeCanClaim ? 1 : 0) + (tier.paidCanClaim ? 1 : 0);
                    const times = Math.max(1, tracks);
                    for (let i = 0; i < times; i += 1) calls.push(Number(tier.tierId));
                }
                return calls;
            };
            const tierIds: number[] = action === 'claimBattlePassAll'
                ? trackCalls((battlePass.tiers || []).filter((t: any) => t.canClaim))
                : [intValue(payload.tierId ?? payload.tier_id, '奖励等级', 1)];
            if (!tierIds.length) fail('暂无可领取的爆单计划奖励', 'RESTAURANT_NOTHING_TO_CLAIM');
            const rewards: any[] = [];
            let claimed = 0;
            let lastError: any = null;
            const claimTier = async (tierId: number): Promise<void> => {
                const reply = await rawRpc(ACTIVITY_SERVICE, 'Operate', 'RestaurantActivityOperateRequest', 'ActivityOperateReply', {
                    activity_id: Number(battlePass.activityId),
                    operate_type: OPERATE_BATTLE_PASS_CLAIM,
                    growth_fund_claim: { tier_id: tierId },
                });
                const claim = reply?.growth_fund_claim || {};
                const awards = Array.isArray(claim.awards) ? claim.awards : [];
                const confirmed = (claim.claimed_tiers?.length || 0)
                    + (claim.claimed_tier_ids?.length || 0) + awards.length;
                rewards.push(...awards.map(itemDto));
                if (confirmed > 0) claimed += 1;
            };
            for (const tierId of tierIds) {
                try {
                    await claimTier(tierId);
                } catch (error: any) {
                    lastError = error;
                    if (tierIds.length === 1) throw error;
                }
                await sleep(RPC_STEP_GAP_MS);
            }
            let remainingClaimable: any[] = [];
            if (claimed <= 0) {
                // 整组领取回包没有可确认奖励时，先回读活动状态。若服务端已清掉可领标记，
                // 不再对旧快照中的档位逐个重试，避免过期/锁定档位空领并耗尽本轮动作额度。
                try {
                    const fresh = mapBattlePassActivity(await readActivityList());
                    remainingClaimable = fresh && fresh.activityId === battlePass.activityId
                        ? (fresh.tiers || []).filter((tier: any) => tier.canClaim)
                        : [];
                } catch (error: any) {
                    lastError = error;
                    remainingClaimable = [];
                }
                for (const tierId of trackCalls(remainingClaimable)) {
                    try {
                        await claimTier(tierId);
                    } catch (error: any) {
                        lastError = error;
                    }
                    await sleep(RPC_STEP_GAP_MS);
                }
            }
            if (!claimed && remainingClaimable.length) {
                // 判为可领却一档都没领到时，下一轮同样的档位仍会被判可领、再空领一遍；记下服务端原始标记以便核对可领判定。
                logWarn('餐厅', `爆单计划 ${remainingClaimable.length} 档判为可领但领取回包没有奖励`, {
                    module: 'restaurant',
                    event: 'restaurant_battle_pass_empty_claim',
                    fundUnlocked: battlePass.unlocked,
                    tiers: remainingClaimable.map((t: any) => ({
                        tierId: t.tierId,
                        groupId: t.groupId,
                        state: t.state,
                        freeClaimed: t.freeClaimed,
                        paidClaimed: t.paidClaimed,
                        freeCanClaim: t.freeCanClaim,
                        paidCanClaim: t.paidCanClaim,
                        claimable: t.claimable,
                        reached: t.reached,
                    })),
                });
            }
            if (!claimed && lastError) throw lastError;
            const merged = mergeRewards(rewards);
            return {
                action,
                claimed,
                rewards: merged,
                notice: `已领取爆单计划奖励 ${claimed} 档${merged.length ? `，获得 ${merged.map((r: any) => `${r.name} ×${r.count}`).join('、')}` : ''}`,
            };
        });
    }

    // ==================== 拜访好友餐厅 ====================

    function hostTypeValue(value: any): number {
        const n = Number(value ?? 0);
        return Number.isSafeInteger(n) && n >= 0 && n <= 10 ? n : 0;
    }

    /** 手动查看任务机器人时，即使调用方未显式传 host_type，也从当前餐厅任务识别。 */
    async function resolveVisitHostType(payload: any, gid: string): Promise<number> {
        if (Object.hasOwn(payload, 'hostType') || Object.hasOwn(payload, 'host_type'))
            return hostTypeValue(payload.hostType ?? payload.host_type);
        try {
            if (typeof readRestaurantTasks === 'function') {
                const tasks = await readRestaurantTasks();
                if (activeStudyTaskTargets(tasks).some((target: any) => target.gid === gid)) return 1;
            }
        } catch { /* 任务读取失败不阻断普通好友查看 */ }
        return 0;
    }

    async function visitFriend(payload: any) {
        const gid = gidValue(payload.gid ?? payload.hostGid ?? payload.host_gid);
        const hostType = await resolveVisitHostType(payload, gid);
        await enterHostScene(gid, hostType);
        let view: any = null;
        let candidates: any[] = [];
        try {
            view = await openRestaurantVisit(gid, hostType);
            try {
                const reply = await rpc(STUDY_SERVICE, 'getStudyCandidates', 'GetStudyCandidatesRequest', 'GetStudyCandidatesReply', {
                    host_gid: gid, host_type: hostType,
                });
                candidates = (reply?.candidates || []).map((raw: any) => {
                    const dishId = str(raw?.dish_id);
                    const preview = raw?.preview || null;
                    return {
                        dishId,
                        dishName: dishById.get(dishId)?.name || '',
                        totalProficiency: str(raw?.total_proficiency),
                        proficiencyCap: str(raw?.proficiency_cap),
                        isMyCuisine: !!raw?.is_my_cuisine,
                        savedCost: raw?.saved_cost ? itemDto(raw.saved_cost) : null,
                        preview: preview ? {
                            planStudySec: str(preview.plan_study_sec),
                            expectedProficiency: str(preview.expected_proficiency),
                            maxTuition: preview.max_tuition ? itemDto(preview.max_tuition) : null,
                        } : null,
                    };
                });
            } catch {
                /* 好友可能没开放偷学或没有可学菜谱 */
            }
        } finally {
            await leaveHostScene(gid, hostType);
        }
        return {
            action: 'visitFriend',
            visit: {
                gid,
                hostType,
                restaurant: summarizeVisitorView(view),
                studyCandidates: candidates,
            },
            notice: '已读取好友餐厅',
        };
    }

    // ==================== 资料 / 兼职 / 社交 / 道具（fb611edd 拆件移植） ====================

    async function renameRestaurant(payload: any) {
        return serializeMutation(async () => {
            const name = String(payload.name ?? '').trim();
            if (!name) fail('请填写餐厅名称', 'RESTAURANT_INVALID_INPUT');
            if (name.length > 20) fail('餐厅名称不能超过 20 个字', 'RESTAURANT_INVALID_INPUT');
            const before = String((await readRestaurant())?.profile?.name || '');
            const reply = await rpc(RESTAURANT_SERVICE, 'renameRestaurant', 'RenameRestaurantRequest', 'RenameRestaurantReply', { name });
            const after = String(reply?.profile?.name || name);
            return {
                action: 'rename', name: after,
                notice: before && before !== after ? `餐厅已改名为「${after}」` : `餐厅名称已设为「${after}」`,
            };
        });
    }

    async function previewResignEmployment(payload: any) {
        const employmentId = intValue(payload.employmentId ?? payload.employment_id, '兼职编号', 1);
        const reply = await rpc(STAFF_SERVICE, 'previewResignEmployment', 'PreviewResignEmploymentRequest', 'PreviewResignEmploymentResponse', {
            employment_id: str(employmentId),
        });
        const lostWage = num(reply?.lost_wage);
        return {
            action: 'previewResign', employmentId: String(employmentId), lostWage,
            notice: `提前辞职将损失 ${lostWage} 工资`,
        };
    }

    async function resignEmployment(payload: any) {
        return serializeMutation(async () => {
            const employmentId = intValue(payload.employmentId ?? payload.employment_id, '兼职编号', 1);
            const reply = await rpc(STAFF_SERVICE, 'resignEmployment', 'ResignEmploymentRequest', 'ResignEmploymentResponse', {
                employment_id: str(employmentId),
            });
            const wage = reply?.wage ? itemDto(reply.wage) : null;
            return {
                action: 'resign', employmentId: String(employmentId), rewards: wage ? [wage] : [],
                notice: wage ? `已辞去兼职，结算 ${wage.name} ×${wage.count}` : '已辞去兼职',
            };
        });
    }

    async function claimWageAction(payload: any) {
        return serializeMutation(async () => {
            const raw = Array.isArray(payload.employmentIds ?? payload.employment_ids)
                ? (payload.employmentIds ?? payload.employment_ids)
                : [payload.employmentId ?? payload.employment_id];
            const ids = raw.map((v: any) => intValue(v, '兼职编号', 1));
            if (!ids.length) fail('请提供兼职编号', 'RESTAURANT_INVALID_INPUT');
            const reply = await rpc(STAFF_SERVICE, 'claimWage', 'ClaimWageRequest', 'ClaimWageResponse', {
                employment_ids: ids.map(str),
            });
            const rewards = reply?.wage ? [itemDto(reply.wage)] : [];
            return {
                action: 'claimWage', completed: ids.length, rewards,
                notice: `已领取工资${rewards.length ? ` ${rewards.map((r: any) => `${r.name} ×${r.count}`).join('、')}` : ''}`,
            };
        });
    }

    function trustCheckDto(raw: any): any {
        if (!raw || typeof raw !== 'object') return null;
        return {
            checkId: str(raw.check_id),
            startedAt: str(raw.started_at),
            deadlineAt: str(raw.deadline_at),
            senderOption: num(raw.sender_option),
            receiverOption: num(raw.receiver_option),
            nextAction: num(raw.next_action),
            byTimeout: !!raw.by_timeout,
            hasUnreadResult: !!raw.has_unread_result,
        };
    }

    /** 员工互动三连：发起 / 回应 / 标记已读，都是同一组 TrustCheck* RPC。 */
    async function handleTrustCheck(action: string, payload: any) {
        return serializeMutation(async () => {
            const employmentId = intValue(payload.employmentId ?? payload.employment_id, '雇佣编号', 1);
            const option = intValue(payload.option ?? 1, '互动选项', 1, 9);
            if (action === 'trustCheckStart') {
                const reply = await rpc(SOCIAL_SERVICE, 'trustCheckStart', 'TrustCheckStartRequest', 'TrustCheckStartReply', {
                    employment_id: str(employmentId), option,
                });
                return { action, trustCheck: trustCheckDto(reply?.trust_check), notice: `已发起互动（选项 ${option}）` };
            }
            const checkId = intValue(payload.checkId ?? payload.check_id, '互动编号', 1);
            if (action === 'trustCheckDecide') {
                const reply = await rpc(SOCIAL_SERVICE, 'trustCheckDecide', 'TrustCheckDecideRequest', 'TrustCheckDecideReply', {
                    employment_id: str(employmentId), check_id: str(checkId), option,
                });
                return { action, trustCheck: trustCheckDto(reply?.trust_check), notice: `已回应互动（选项 ${option}）` };
            }
            await rpc(SOCIAL_SERVICE, 'trustCheckMarkViewed', 'TrustCheckMarkViewedRequest', 'TrustCheckMarkViewedReply', {
                employment_id: str(employmentId), check_id: str(checkId),
            });
            return { action, notice: '已标记互动结果已读' };
        });
    }

    async function cleanSocialItems(payload: any) {
        return serializeMutation(async () => {
            const gidText = String(payload.gid ?? payload.hostGid ?? payload.host_gid ?? payload.ownerGid ?? '').trim();
            if (gidText && !/^\d{1,20}$/.test(gidText)) fail('好友 GID 无效', 'RESTAURANT_INVALID_INPUT');
            const raw = Array.isArray(payload.instanceIds ?? payload.instance_ids)
                ? (payload.instanceIds ?? payload.instance_ids) : [];
            const instanceIds = raw.map((v: any) => intValue(v, '社交物品编号', 1));
            const input: any = instanceIds.length ? { instance_ids: instanceIds.map(str) } : {};
            const run = () => rpc(SOCIAL_SERVICE, 'cleanSocialItems', 'CleanSocialItemsRequest', 'CleanSocialItemsReply', input);
            const hostType = num(payload.hostType ?? payload.host_type ?? 0);
            let reply: any;
            if (gidText) {
                // 清理别人餐厅里的社交物品，必须先切进对方餐厅场景。
                await enterHostScene(gidText, hostType);
                try { reply = await run(); }
                finally { await leaveHostScene(gidText, hostType); }
            } else {
                reply = await run();
            }
            const cleaned = num(reply?.cleaned_count);
            const socialItems = (reply?.social_items || []).map((item: any) => ({
                instanceId: str(item?.instance_id), itemId: str(item?.item_id),
                placerGid: str(item?.placer_gid), expiresAt: str(item?.expires_at),
            }));
            return { action: 'cleanSocialItems', cleaned, socialItems, notice: `已清理餐厅社交物品 ${cleaned} 件` };
        });
    }

    async function claimDailyReward(payload: any) {
        return serializeMutation(async () => {
            const type = intValue(payload.type, '活跃度类型', 1, 99);
            const raw = Array.isArray(payload.pointIds ?? payload.point_ids) ? (payload.pointIds ?? payload.point_ids) : [];
            const pointIds = raw.map((v: any) => intValue(v, '奖励档位', 1))
                .filter((v: number, i: number, arr: number[]) => arr.indexOf(v) === i);
            if (!pointIds.length) fail('请选择要领取的活跃度档位', 'RESTAURANT_INVALID_INPUT');
            const reply = await rawRpc(TASK_SERVICE, 'ClaimDailyReward', 'ClaimDailyRewardRequest', 'ClaimDailyRewardReply', {
                type, point_ids: pointIds.map(str),
            });
            const rewards = mergeRewards((reply?.items || []).map(itemDto));
            return {
                action: 'claimDailyReward', completed: pointIds.length, rewards,
                notice: `活跃度礼包已领取${rewards.length ? `，获得 ${rewards.map((r: any) => `${r.name} ×${r.count}`).join('、')}` : ''}`,
            };
        });
    }

    /** 外卖道具（80041/42/43）在场景背包里带 uid，Use 还要对应 use_config_id。 */
    const TAKEOUT_ITEM_IDS = [80041, 80042, 80043];

    async function useItem(payload: any) {
        return serializeMutation(async () => {
            const itemId = intValue(payload.itemId ?? payload.item_id, '道具 ID', 1);
            const count = intValue(payload.count ?? 1, '使用数量', 1, 9999);
            const baseItem: any = { id: str(itemId), count: str(count) };
            const explicitUid = payload.uid ?? payload.itemUid;
            if (explicitUid != null && /^\d{1,20}$/.test(String(explicitUid).trim()))
                baseItem.uid = String(explicitUid).trim();
            if (!baseItem.uid && TAKEOUT_ITEM_IDS.includes(itemId)) {
                try {
                    const bag = await rawRpc(ITEM_SERVICE, 'GetBag', 'RestaurantGetBagRequest', 'RestaurantGetBagReply', { global_scene_id: 3 });
                    const stack = [...(bag?.physical_items || []), ...(bag?.virtual_items || [])]
                        .find((x: any) => num(x?.id ?? x?.item_id) === itemId);
                    if (stack?.uid != null && String(stack.uid).trim()) baseItem.uid = String(stack.uid).trim();
                } catch {
                    /* 场景背包读不到就按下面的候选组合兜底 */
                }
            }
            const selfGid = String(require('../../utils/network').getUserState()?.gid || '');
            const useConfigId = itemId === 80041 ? 27 : itemId === 80042 ? 28 : itemId === 80043 ? 29 : 0;
            // host_gid 是 int64：空字符串会让 protobufjs 编解码直接抛错，没拿到自己 GID 就别带这个字段。
            const selfTarget: any = { use_config_id: useConfigId };
            if (selfGid) selfTarget.host_gid = selfGid;
            const candidates: any[] = [];
            if (TAKEOUT_ITEM_IDS.includes(itemId)) {
                // 服务端对 uid / host_gid / use_config_id 的组合校验存在多个版本，逐个试到通过为止。
                candidates.push(
                    ...(baseItem.uid ? [
                        { item: { ...baseItem }, target: { ...selfTarget } },
                        { item: { ...baseItem }, target: { use_config_id: useConfigId } },
                    ] : []),
                    { item: { id: str(itemId), uid: str(itemId), count: str(count) }, target: { ...selfTarget } },
                    { item: { id: str(itemId), count: str(count) }, target: { ...selfTarget } },
                );
            } else {
                const target: any = {};
                const hostGid = payload.hostGid ?? payload.host_gid;
                if (hostGid != null && String(hostGid).trim()) target.host_gid = String(hostGid).trim();
                const cfg = payload.useConfigId ?? payload.use_config_id;
                if (cfg != null && String(cfg).trim()) target.use_config_id = intValue(cfg, '使用配置', 1);
                const useInput: any = { item: baseItem };
                if (Object.keys(target).length) useInput.target = target;
                candidates.push(useInput);
            }
            let reply: any = null;
            let lastError: any = null;
            for (const candidate of candidates) {
                try {
                    reply = await rawRpc(ITEM_SERVICE, 'Use', 'UseRequest', 'UseReply', candidate);
                    break;
                } catch (error: any) {
                    lastError = error;
                    const message = String(error?.message || error || '');
                    if (!message.includes('1000020') && !message.includes('1000019')) throw error;
                }
            }
            if (!reply) throw lastError || new Error('道具使用失败');
            const takeout = reply?.takeout || null;
            const restaurantUse = reply?.restaurant || null;
            const used = (reply?.used_items || []).reduce((sum: number, it: any) => sum + num(it?.count), 0);
            const takeoutUsed = (takeout?.used_items || []).reduce((sum: number, it: any) => sum + num(it?.count), 0);
            const confirmed = used + takeoutUsed > 0 || !!(reply?.items || []).length
                || !!(takeout?.items || []).length || !!(reply?.random_pack?.packs || []).length
                || !!restaurantUse;
            if (!confirmed)
                fail('道具使用回包未确认消耗', 'RESTAURANT_ITEM_USE_UNCONFIRMED');
            const rewards = mergeRewards([...(reply?.items || []), ...(takeout?.items || [])].map(itemDto));
            const done = Math.max(used + takeoutUsed, count);
            const result: any = {
                action: 'useItem', itemId, used: done, rewards,
                notice: `已使用道具 #${itemId} ×${done}${rewards.length ? `，获得 ${rewards.map((r: any) => `${r.name} ×${r.count}`).join('、')}` : ''}`,
            };
            if (takeout) {
                result.takeout = {
                    completed: num(takeout.completed),
                    items: (takeout.items || []).map(itemDto),
                };
            }
            if (restaurantUse) {
                result.restaurant = {
                    trashes: (restaurantUse.trashes || []).length,
                    socialItems: (restaurantUse.social_items || []).length,
                    remainingThrowTimes: str(restaurantUse.remaining_throw_times),
                    remainingCapacity: str(restaurantUse.remaining_capacity),
                };
            }
            return result;
        });
    }

    // ==================== 统一入口 ====================

    async function operate(action: string, input: any = {}): Promise<any> {
        const payload = input && typeof input === 'object' ? input : {};
        if (!LABELS[action]) {
            fail(`不支持的餐厅操作：${action}（${Object.keys(LABELS).join('/')}）`, 'RESTAURANT_UNKNOWN_ACTION');
        }
        switch (action) {
        case 'create': return createRestaurant(payload);
        case 'trial': return trialRecipe(payload);
        case 'revealRecipe': return revealRecipe(payload);
        case 'hire': return hireStaff(payload);
        case 'changeStaffJob': return changeStaffJob(payload);
        case 'rebalanceStaffJobs': return rebalanceStaffJobs(payload);
        case 'previewLayout': return previewLayout(payload);
        case 'saveLayout': return saveLayout(payload);
        case 'buyMallGoods': return buyMallGoods(payload);
        case 'claimOpeningTask':
        case 'claimOpeningTier':
        case 'claimOpeningAll':
            return claimOpening(action, payload);
        case 'claimBattlePass':
        case 'claimBattlePassAll':
            return claimBattlePass(action, payload);
        case 'visitFriend': return visitFriend(payload);
        case 'markRecipeViewed': return markRecipeViewed(payload);
        case 'markResearchableRedDot': return markResearchableRedDot(payload);
        case 'markResearchPopupViewed': return markResearchPopupViewed(payload);
        case 'rename': return renameRestaurant(payload);
        case 'previewResign': return previewResignEmployment(payload);
        case 'resign': return resignEmployment(payload);
        case 'claimWage': return claimWageAction(payload);
        case 'trustCheckStart':
        case 'trustCheckDecide':
        case 'trustCheckMarkViewed':
            return handleTrustCheck(action, payload);
        case 'cleanSocialItems': return cleanSocialItems(payload);
        case 'claimDailyReward': return claimDailyReward(payload);
        case 'useItem': return useItem(payload);
        default:
            return fail(`不支持的餐厅操作：${action}`, 'RESTAURANT_UNKNOWN_ACTION');
        }
    }

    return {
        operate,
        getRestaurantActivities,
        getRestaurantMall,
        /** 给研发流程复用（researchRestaurantDish 在串行器内，不能调包了串行器的 trialRecipe/revealRecipe）。 */
        doTrialRecipe,
        doRevealRecipe,
        LABELS,
    };
}

module.exports = { createRestaurantActions, LABELS };
