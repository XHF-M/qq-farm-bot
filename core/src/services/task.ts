export {};
/**
 * 任务系统 - 自动领取任务奖励
 */

const { isAutomationOn } = require('../models/store');
const { sendMsgAsync, networkEvents } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, toNum, log, logWarn, sleep, getSystemDateKey } = require('../utils/utils');
const { createScheduler } = require('./scheduler');
const { recordOperation } = require('./stats');

let checking: boolean = false;
let taskClaimDoneDateKey: string = '';
let taskClaimLastAt: number = 0;
/**
 * 主动轮询任务列表的最小间隔。
 *
 * 任务领取挂在农场班次上（默认 3~5 秒一轮），不节流等于每几秒打一次 TaskInfo；
 * 真正实时的通路是服务器推送的 taskInfoNotify（onTaskInfoNotify 里会立刻领），
 * 主动轮询只是兜住推送丢失，60 秒足够。
 */
const TASK_POLL_MIN_INTERVAL_MS: number = 60 * 1000;
/** 农场腿与餐厅腿各有一个计时器，互不吃对方的节流额度。 */
let lastFarmTaskPollAt: number = 0;
let lastRestaurantTaskPollAt: number = 0;
const taskScheduler: any = createScheduler('task');

// ============ 任务 API ============

/**
 * 拉任务列表。
 *
 * `global_scene_id` 决定服务器返哪一套任务，跟 Task.json 里的六种 task_type 一一对应：
 *   不传 / 0 → 农场（成长任务 90001+、每日任务 200001+）
 *   2        → 牧场（家园成长任务 300001+、家园每日任务 400001+）
 *   3        → 餐厅（餐厅成长任务 500001+、餐厅每日任务 600001+）
 * 原来是空请求，永远只能拿到农场那一套。
 */
async function getTaskInfo(globalSceneId: number = 0): Promise<any> {
    const sceneId: number = Math.max(0, Math.trunc(Number(globalSceneId) || 0));
    const body: Uint8Array = types.TaskInfoRequest.encode(types.TaskInfoRequest.create(
        sceneId > 0 ? { global_scene_id: sceneId } : {},
    )).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.taskpb.TaskService', 'TaskInfo', body);
    return types.TaskInfoReply.decode(replyBody);
}

/**
 * 任务分享（share_id=201）：`share_multiple > 1` 的成长任务要先上报一次分享再 claim，
 * 否则 do_shared=true 拿不到翻倍。
 *
 * 真机顺序（tools/capture-20261230/README.md §①，帧 #513 → #521）：
 *   ReportShare{share_id:201, params:["500074"], doc_id:3003}
 *   → ClaimTaskReward{id:500074, do_shared:true} → 实发恰为 TaskInfo.rewards 的 2 倍。
 * `params` 里的任务 ID 是服务端认「哪条任务的分享」的依据（F-29）。
 *
 * 分享失败不阻断领奖：仍按调用方给的 do_shared 去 claim，最差只拿 1 倍，
 * 不能因为一次上报失败把本来能领的奖励卡住。
 */
const TASK_SHARE_ID: number = 201;
const TASK_SHARE_DOC_ID: number = 3003;
async function reportTaskShare(taskId: number): Promise<boolean> {
    try {
        const body: Uint8Array = types.ReportShareRequest.encode(types.ReportShareRequest.create({
            share_id: TASK_SHARE_ID,
            params: [toLong(taskId)],
            doc_id: TASK_SHARE_DOC_ID,
        })).finish();
        await sendMsgAsync('gamepb.sharepb.ShareService', 'ReportShare', body);
        return true;
    } catch (error: any) {
        logWarn('任务分享上报失败，按未分享领取', { taskId, error: String(error?.message || error) });
        return false;
    }
}

async function claimTaskReward(taskId: number, doShared: boolean = false): Promise<any> {
    if (doShared) await reportTaskShare(taskId);
    const body: Uint8Array = types.ClaimTaskRewardRequest.encode(types.ClaimTaskRewardRequest.create({
        id: toLong(taskId),
        do_shared: doShared,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.taskpb.TaskService', 'ClaimTaskReward', body);
    return types.ClaimTaskRewardReply.decode(replyBody);
}

async function claimDailyReward(type: number, pointIds: number[]): Promise<any> {
    if (!types.ClaimDailyRewardRequest || !types.ClaimDailyRewardReply) {
        return { items: [] };
    }
    const body: Uint8Array = types.ClaimDailyRewardRequest.encode(types.ClaimDailyRewardRequest.create({
        type: Number(type) || 0,
        point_ids: (pointIds || []).map((id: number) => toLong(id)),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.taskpb.TaskService', 'ClaimDailyReward', body);
    return types.ClaimDailyRewardReply.decode(replyBody);
}

async function reportClientProgress(taskId: number, progress: number): Promise<any> {
    if (!types.ClientReportProgressRequest || !types.ClientReportProgressReply) {
        return null;
    }
    const body: Uint8Array = types.ClientReportProgressRequest.encode(types.ClientReportProgressRequest.create({
        task_id: toLong(taskId),
        progress: toLong(progress),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.taskpb.TaskService', 'ClientReportProgress', body);
    return types.ClientReportProgressReply.decode(replyBody);
}

async function claimAllIllustratedRewards(): Promise<any> {
    if (!types.ClaimAllRewardsV2Request || !types.ClaimAllRewardsV2Reply) {
        return { items: [], bonus_items: [] };
    }
    const body: Uint8Array = types.ClaimAllRewardsV2Request.encode(types.ClaimAllRewardsV2Request.create({
        type: 1,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.illustratedpb.IllustratedService', 'ClaimAllRewardsV2', body);
    return types.ClaimAllRewardsV2Reply.decode(replyBody);
}

async function getTicketBalanceFromBag(): Promise<number> {
    try {
        const { getBag, getBagItems } = require('./warehouse');
        const rep: any = await getBag();
        const items: any[] = getBagItems(rep);
        for (const it of (items || [])) {
            if (toNum(it && it.id) === 1002) return Math.max(0, toNum(it && it.count));
        }
        return 0;
    } catch {
        return 0;
    }
}

// ============ 任务分析 ============

/**
 * `sceneId` 跟着任务行走：领完成长任务要重新拉列表，拉的是同一个场景，
 * 否则餐厅任务领完会跑去刷新农场场景（默认 0 = 农场）。
 */
function formatTask(t: any, category: string = 'main', sceneId: number = 0): any {
    return {
        id: toNum(t.id),
        desc: t.desc || `任务#${toNum(t.id)}`,
        category,
        sceneId: Math.max(0, Math.trunc(toNum(sceneId))),
        progress: toNum(t.progress),
        totalProgress: toNum(t.total_progress),
        /** 任务结构化参数（餐厅定向偷师任务里带好友 gid / 菜谱 id）。 */
        params: Array.isArray(t.params) ? t.params.map((value: any) => String(value)).filter(Boolean) : [],
        isClaimed: t.is_claimed,
        isUnlocked: t.is_unlocked,
        shareMultiple: toNum(t.share_multiple),
        rewards: (t.rewards || []).map((r: any) => ({ id: toNum(r.id), count: toNum(r.count) })),
        canClaim: t.is_unlocked && !t.is_claimed && toNum(t.progress) >= toNum(t.total_progress) && toNum(t.total_progress) > 0
    };
}

/**
 * 分析任务列表，找出可领取的任务
 */
function analyzeTaskList(tasks: any[], category: string = 'main'): any[] {
    const claimable: any[] = [];
    for (const task of tasks) {
        const t: any = formatTask(task, category);
        if (t.id > 0 && t.canClaim) {
            claimable.push(t);
        }
    }
    return claimable;
}

/**
 * 计算奖励摘要
 */
function getRewardSummary(items: any[]): string {
    const summary: string[] = [];
    for (const item of items) {
        const id: number = toNum(item.id);
        const count: number = toNum(item.count);
        if (id === 1 || id === 1001) summary.push(`金币${count}`);
        else if (id === 2 || id === 1101) summary.push(`经验${count}`);
        else if (id === 1002) summary.push(`点券${count}`);
        else summary.push(`物品#${id}x${count}`);
    }
    return summary.join('/');
}

interface NormalizedTaskInfo {
    growthTasks: any[];
    dailyTasks: any[];
    otherTasks: any[];
    actives: any[];
}

function normalizeTaskInfo(taskInfo: any): NormalizedTaskInfo {
    const source: any = taskInfo && typeof taskInfo === 'object' ? taskInfo : {};
    const growthTasks: any[] = [];
    const dailyTasks: any[] = [];
    const otherTasks: any[] = [];
    const seenIds = new Set<number>();

    const append = (task: any, target: any[]): void => {
        if (!task || typeof task !== 'object') return;
        // 4/5/6 为家园任务，7/8/9 为餐厅任务，均由各自空间独立处理，农场自动做任务不代领。
        if ([4, 5, 6, 7, 8, 9].includes(toNum(task.task_type))) return;
        const id: number = toNum(task.id);
        if (id > 0) {
            if (seenIds.has(id)) return;
            seenIds.add(id);
        }
        target.push(task);
    };

    for (const task of (Array.isArray(source.tasks) ? source.tasks : [])) {
        const taskType: number = toNum(task && task.task_type);
        if ([4, 5, 6, 7, 8, 9].includes(taskType)) continue;
        if (taskType === 1) append(task, growthTasks);
        else if (taskType === 2) append(task, dailyTasks);
        else append(task, otherTasks);
    }
    for (const task of (Array.isArray(source.growth_tasks) ? source.growth_tasks : [])) {
        append(task, growthTasks);
    }
    for (const task of (Array.isArray(source.daily_tasks) ? source.daily_tasks : [])) {
        append(task, dailyTasks);
    }

    return {
        growthTasks,
        dailyTasks,
        otherTasks,
        actives: Array.isArray(source.actives) ? source.actives : [],
    };
}

async function checkAndClaimActives(actives: any[]): Promise<{ scanned: number; claimed: number; errors: number }> {
    const list: any[] = Array.isArray(actives) ? actives : [];
    let scanned: number = 0;
    let claimed: number = 0;
    let errors: number = 0;
    for (const active of list) {
        const activeType: number = toNum(active.type);
        const rewards: any[] = active.rewards || [];
        const claimable: any[] = rewards.filter((r: any) => toNum(r.status) === 2);
        if (!claimable.length) continue;
        scanned += claimable.length;
        const pointIds: number[] = claimable.map((r: any) => toNum(r.point_id)).filter((n: number) => n > 0);
        if (!pointIds.length) continue;
        const typeName: string = activeType === 1 ? '日活跃' : (activeType === 2 ? '周活跃' : `活跃${activeType}`);
        try {
            log('活跃', `${typeName} 发现 ${pointIds.length} 个可领取奖励`, {
                module: 'task', event: '扫描活跃奖励', result: 'ok', activeType, count: pointIds.length
            });
            const reply: any = await claimDailyReward(activeType, pointIds);
            const items: any[] = reply.items || [];
            if (items.length > 0) {
                log('活跃', `${typeName} 领取: ${getRewardSummary(items)}`, {
                    module: 'task', event: '领取活跃奖励', result: 'ok', activeType, count: items.length
                });
            }
            claimed += pointIds.length;
            await sleep(300);
        } catch (e: any) {
            errors += 1;
            log('活跃', `${typeName} 领取失败: ${e.message}`, {
                module: 'task', event: '领取活跃奖励', result: 'error', activeType
            });
        }
    }
    return { scanned, claimed, errors };
}

async function checkAndClaimIllustratedRewards(): Promise<boolean> {
    try {
        const beforeTicket: number = await getTicketBalanceFromBag();
        const reply: any = await claimAllIllustratedRewards();
        const items: any[] = [
            ...(Array.isArray(reply && reply.total_rewards) ? reply.total_rewards : []),
        ];
        const afterTicket: number = await getTicketBalanceFromBag();
        const gainTicket: number = Math.max(0, afterTicket - beforeTicket);
        if (gainTicket < 200) return false;

        log('任务', `领取成功: 点券${gainTicket}`, {
            module: 'task',
            event: '图鉴奖励',
            result: 'ok',
            scope: 'illustrated',
            count: items.length,
        });
        taskClaimDoneDateKey = getSystemDateKey();
        taskClaimLastAt = Date.now();
        recordOperation('taskClaim', 1);
        return true;
    } catch {
        return false;
    }
}

// ============ 客户端上报类成长任务 ============

const CLIENT_REPORT_COND_TYPES: Set<number> = new Set([15, 25]);

function pickClientReportedTasks(tasks: any[]): any[] {
    const picked: any[] = [];
    for (const task of (Array.isArray(tasks) ? tasks : [])) {
        const taskId: number = toNum(task && task.id);
        const totalProgress: number = toNum(task && task.total_progress);
        if (taskId <= 0 || !CLIENT_REPORT_COND_TYPES.has(toNum(task && task.cond_type))) continue;
        if (!task.is_unlocked || task.is_claimed || totalProgress <= 0) continue;
        if (toNum(task.progress) >= totalProgress) continue;
        picked.push(task);
    }
    return picked;
}

async function completeClientReportedTasks(growthTasks: any[]): Promise<boolean> {
    let advanced: boolean = false;
    for (const task of pickClientReportedTasks(growthTasks)) {
        const taskId: number = toNum(task.id);
        const totalProgress: number = Math.max(1, toNum(task.total_progress));
        const desc: string = task.desc || `成长任务#${taskId}`;
        try {
            const reply: any = await reportClientProgress(taskId, totalProgress);
            const updated: any = normalizeTaskInfo(reply && reply.task_info)
                .growthTasks.find((t: any) => toNum(t.id) === taskId);
            if (toNum(updated && updated.progress) >= totalProgress) {
                advanced = true;
                log('任务', `成长任务进度已补齐: ${desc} (${totalProgress}/${totalProgress})`, {
                    module: 'task', event: '上报成长任务', result: 'ok', taskId, totalProgress
                });
            } else {
                logWarn('任务', `成长任务进度上报未生效: ${desc}`, {
                    module: 'task', event: '上报成长任务', result: 'ignored', taskId
                });
            }
        } catch (e: any) {
            logWarn('任务', `成长任务进度上报失败: ${desc} - ${e.message}`, {
                module: 'task', event: '上报成长任务', result: 'error', taskId
            });
        }
    }
    return advanced;
}

// ============ 餐厅任务（global_scene_id = 3） ============

/** 餐厅是全局场景 3（1 农场 / 2 牧场 / 3 餐厅）。 */
const RESTAURANT_SCENE_ID: number = 3;
/**
 * 餐厅任务 id 段：500001–500426 成长任务，600001–600003 每日任务。
 * 依据 100 包 allconfig/Task.json 的 task_type 分组（餐厅成长任务 / 餐厅每日任务）。
 * 分类用 id 段而不是 task_type 数值：服务器下发的 6/7 没有官方枚举佐证，id 段更硬。
 */
const RESTAURANT_TASK_ID_MIN: number = 500000;
const RESTAURANT_TASK_ID_MAX: number = 700000;
const RESTAURANT_DAILY_TASK_ID_MIN: number = 600000;

function isRestaurantTaskId(id: number): boolean {
    return id >= RESTAURANT_TASK_ID_MIN && id < RESTAURANT_TASK_ID_MAX;
}

function isRestaurantDailyTaskId(id: number): boolean {
    return id >= RESTAURANT_DAILY_TASK_ID_MIN && id < RESTAURANT_TASK_ID_MAX;
}

/** 三个列表合并去重：服务器把任务放哪个桶不固定，统一收一遍再按 id 分段。 */
function collectSceneTasks(taskInfo: any): any[] {
    const source: any = taskInfo && typeof taskInfo === 'object' ? taskInfo : {};
    const merged: any[] = [];
    const seen = new Set<number>();
    for (const task of [
        ...(Array.isArray(source.growth_tasks) ? source.growth_tasks : []),
        ...(Array.isArray(source.daily_tasks) ? source.daily_tasks : []),
        ...(Array.isArray(source.tasks) ? source.tasks : []),
    ]) {
        const id: number = toNum(task && task.id);
        if (id <= 0 || seen.has(id)) continue;
        seen.add(id);
        merged.push(task);
    }
    return merged;
}

function toRestaurantTaskRow(task: any, category: 'growth' | 'daily'): any {
    const formatted: any = formatTask(task, category, RESTAURANT_SCENE_ID);
    return {
        ...formatted,
        taskType: toNum(task && task.task_type),
        condType: toNum(task && task.cond_type),
    };
}

/**
 * 餐厅任务快照：给餐厅空间「我的任务」页和自动领取共用。
 * 只保留餐厅 id 段 —— 农场主线（如 101046 等级提升至138级）和牧场任务一律不带出来。
 */
async function getRestaurantTaskSnapshot(): Promise<any> {
    const reply: any = await getTaskInfo(RESTAURANT_SCENE_ID);
    const rows: any[] = collectSceneTasks(reply && reply.task_info)
        .filter((task: any) => isRestaurantTaskId(toNum(task.id)));
    const growth: any[] = rows.filter((task: any) => !isRestaurantDailyTaskId(toNum(task.id)))
        .map((task: any) => toRestaurantTaskRow(task, 'growth'));
    const daily: any[] = rows.filter((task: any) => isRestaurantDailyTaskId(toNum(task.id)))
        .map((task: any) => toRestaurantTaskRow(task, 'daily'));
    const active: any = growth.find((task: any) => task.isUnlocked && !task.isClaimed) || growth[0] || null;
    return {
        growth,
        daily,
        currentTask: active,
        claimable: [...growth, ...daily].filter((task: any) => task.canClaim),
        doneToday: daily.length > 0 && daily.every((task: any) => task.isClaimed),
        completedDailyCount: daily.filter((task: any) => task.isClaimed).length,
        totalDailyCount: daily.length,
        /** 探针口径：服务器真实下发的 task_type 集合，便于核对 6/7 是不是餐厅 */
        rawTaskTypes: [...new Set(rows.map((task: any) => toNum(task.task_type)))].sort((a: number, b: number) => a - b),
        total: rows.length,
    };
}

/**
 * 餐厅任务自动领取。
 * 成长链（500001+）和每日（600001+）各受一个开关控制，都只在餐厅 id 段里挑，不会碰农场主线。
 * `force=true` 供面板手动「一键领取」用：开关关着也照领，不受自动化策略约束。
 */
async function claimRestaurantTasks(force: boolean = false): Promise<{ growth: number, daily: number, skipped: boolean }> {
    const growthOn: boolean = force || isAutomationOn('restaurant_auto_task_growth');
    const dailyOn: boolean = force || isAutomationOn('restaurant_auto_task_daily');
    if (!growthOn && !dailyOn) return { growth: 0, daily: 0, skipped: true };
    const snapshot: any = await getRestaurantTaskSnapshot();
    const picked: any[] = (snapshot.claimable || []).filter((task: any) => (
        task.category === 'daily' ? dailyOn : growthOn
    ));
    if (!picked.length) return { growth: 0, daily: 0, skipped: false };
    let growth: number = 0;
    let daily: number = 0;
    for (const task of picked) {
        const ok: boolean = await doClaim(task);
        if (!ok) continue;
        if (task.category === 'daily') daily += 1;
        else growth += 1;
    }
    if (growth || daily) {
        log('餐厅', `领取餐厅任务 ${growth + daily} 项（成长 ${growth} / 每日 ${daily}）`, {
            module: 'restaurant', event: 'restaurant_task_claim', result: 'ok',
            growth, daily,
        });
    }
    return { growth, daily, skipped: false };
}

// ============ 自动领取 ============

/** 成长任务链是串行单条：记下上次打印过的进度，只在变化时打日志，避免每次巡查刷屏。 */
let lastGrowthProgressKey = '';

/**
 * 主线任务进度可视化。
 * 服务器一次只暴露一条成长任务（当前是「等级提升至138级 137/138」这类），
 * 这类任务没法靠 RPC「做完」，只能靠正常玩法把进度顶上去，自动化在这里的价值是
 * 一有可领就领 + 把当前进度写进日志，方便回溯「到底卡在哪一条」。
 */
function logGrowthProgress(growthTasks: any[]): void {
    const list: any[] = Array.isArray(growthTasks) ? growthTasks : [];
    const current: any = list.find((t: any) => !!t.is_unlocked && !t.is_claimed) || list[0] || null;
    if (!current) return;
    const progress: number = Math.max(0, toNum(current.progress));
    const totalProgress: number = Math.max(0, toNum(current.total_progress));
    const key: string = `${toNum(current.id)}:${progress}/${totalProgress}`;
    if (key === lastGrowthProgressKey) return;
    lastGrowthProgressKey = key;
    log('任务', `主线任务：${current.desc || `成长任务#${toNum(current.id)}`} ${progress}/${totalProgress}`, {
        module: 'task', event: '扫描任务', result: 'ok', scope: 'growth',
        taskId: toNum(current.id), progress, totalProgress,
    });
}

async function checkAndClaimTasks(): Promise<void> {
    if (checking) return;
    // 两条腿各管各的：
    //   农场/牧场 = task（每日/活跃/图鉴）+ growth_task（成长链、客户端上报补齐）
    //   餐厅     = restaurant_auto_task_growth / restaurant_auto_task_daily（只碰 500001+/600001+）
    const farmOn: boolean = isAutomationOn('task') || isAutomationOn('growth_task');
    const restaurantOn: boolean = isAutomationOn('restaurant_auto_task_growth')
        || isAutomationOn('restaurant_auto_task_daily');
    if (!farmOn && !restaurantOn) return;
    // 主动轮询节流：农场班次几秒一轮，靠推送 trigger 才是实时通路。
    // 两条腿各自计时，否则餐厅任务会被农场的 20 秒班次把节流额度吃光。
    const nowMs: number = Date.now();
    const farmDue: boolean = farmOn && nowMs - lastFarmTaskPollAt >= TASK_POLL_MIN_INTERVAL_MS;
    const restaurantDue: boolean = restaurantOn && nowMs - lastRestaurantTaskPollAt >= TASK_POLL_MIN_INTERVAL_MS;
    if (!farmDue && !restaurantDue) return;
    checking = true;
    try {
        if (farmDue) {
            lastFarmTaskPollAt = nowMs;
            await runFarmTaskLeg();
        }
        if (restaurantDue) {
            lastRestaurantTaskPollAt = nowMs;
            await runRestaurantTaskLeg();
        }
    } catch (e: any) {
        logWarn('任务', `检查任务失败: ${e.message}`, {
            module: 'task', event: '扫描任务', result: 'error'
        });
    } finally {
        checking = false;
    }
}

/**
 * 农场 / 牧场任务这一段（成长任务 90001+、每日任务 200001+、活跃奖励、图鉴奖励）。
 * 成长链另外受 `growth_task` 控制，每日/活跃归 `task` —— 跟以前一样两个开关分开。
 */
async function runFarmTaskLeg(): Promise<void> {
    const dailyOn: boolean = isAutomationOn('task');
    const growthOn: boolean = isAutomationOn('growth_task');
    const reply: any = await getTaskInfo();
    if (!reply.task_info) return;

    let normalized: NormalizedTaskInfo = normalizeTaskInfo(reply.task_info);

    // 客户端上报类成长任务（cond_type 15/25）只能靠上报补齐
    if (growthOn && await completeClientReportedTasks(normalized.growthTasks)) {
        const refreshed: any = await getTaskInfo();
        if (refreshed && refreshed.task_info) normalized = normalizeTaskInfo(refreshed.task_info);
    }

    const dailyClaimable: any[] = dailyOn ? analyzeTaskList(normalized.dailyTasks, 'daily') : [];
    const growthClaimable: any[] = growthOn ? analyzeTaskList(normalized.growthTasks, 'growth') : [];
    const mainClaimable: any[] = growthOn ? analyzeTaskList(normalized.otherTasks, 'main') : [];
    const claimable: any[] = [...dailyClaimable, ...growthClaimable, ...mainClaimable];
    if (claimable.length > 0) {
        log('任务', `发现 ${claimable.length} 个可领取任务`, {
            module: 'task', event: '扫描任务', result: 'ok', count: claimable.length
        });
        if (dailyClaimable.length > 0) {
            log('任务', `每日任务可领取: ${dailyClaimable.map((t: any) => t.desc).join('，')}`, {
                module: 'task', event: '扫描任务', result: 'ok', count: dailyClaimable.length, scope: 'daily'
            });
        }
        let dailyClaimSuccess: number = 0;
        for (const task of claimable) {
            const ok: boolean = await doClaim(task);
            if (task.category === 'daily' && ok) dailyClaimSuccess += 1;
        }
        if (dailyClaimable.length > 0 && dailyClaimSuccess === 0) {
            log('任务', '每日任务本次未领取成功', {
                module: 'task', event: '领取任务', result: 'none', scope: 'daily'
            });
        }
    }
    logGrowthProgress(growthOn ? normalized.growthTasks : []);
    if (dailyOn) await checkAndClaimActives(normalized.actives);
}

/** 餐厅任务这一段：只碰餐厅 id 段，农场主线（101046 等级提升至138级）不会被带进来。 */
async function runRestaurantTaskLeg(): Promise<void> {
    try {
        await claimRestaurantTasks();
    } catch (e: any) {
        logWarn('餐厅', `检查餐厅任务失败: ${e.message}`, {
            module: 'restaurant', event: 'restaurant_task_scan', result: 'error',
        });
    }
}

async function doClaim(task: any): Promise<boolean> {
    try {
        const useShare: boolean = task.shareMultiple > 1;
        const multipleStr: string = useShare ? ` (${task.shareMultiple}倍)` : '';

        const claimReply: any = await claimTaskReward(task.id, useShare);
        const items: any[] = claimReply.items || [];
        const rewardStr: string = items.length > 0 ? getRewardSummary(items) : '无';

        const categoryName: string = task.category === 'daily' ? '每日任务' : (task.category === 'growth' ? '成长任务' : '任务');
        log('任务', `领取(${categoryName}): ${task.desc}${multipleStr} → ${rewardStr}`, {
            module: 'task', event: '领取任务', result: 'ok', taskId: task.id, shared: useShare
        });
        taskClaimDoneDateKey = getSystemDateKey();
        taskClaimLastAt = Date.now();
        recordOperation('taskClaim', 1);
        await sleep(300);
        if (task.category === 'growth') {
            // The server exposes one growth task at a time. Fetching again after a
            // successful claim makes the next task visible immediately.
            // 场景必须跟任务走，否则领完餐厅成长任务会去刷农场那套列表。
            await getTaskInfo(toNum(task.sceneId));
        }
        return true;
    } catch {
        // 领取失败静默处理
        return false;
    }
}

function onTaskInfoNotify(taskInfo: any, context?: { globalSceneId?: number }): void {
    if (!taskInfo) return;
    if (context?.globalSceneId === 2) {
        if (isAutomationOn('ranch_task') && require('./ranch/state').taskList({ task_info: taskInfo }).some((task: any) => task.canClaim)) {
            require('./ranch/daily').markTasksChanged();
            require('./ranch/automation').resetSchedule();
        }
        return;
    }
    if (context?.globalSceneId === 3) {
        // 餐厅任务（task_type 7/8/9，id 段 500001+/600001+）由餐厅空间的定时轮次与
        // getRestaurantTaskSnapshot 处理，农场通知不代领，也不做成长链日志。
        return;
    }
    const dailyOn: boolean = isAutomationOn('task');
    const growthOn: boolean = isAutomationOn('growth_task');
    if (!dailyOn && !growthOn) return;

    const normalized: NormalizedTaskInfo = normalizeTaskInfo(taskInfo);
    const claimable: any[] = [
        ...(dailyOn ? analyzeTaskList(normalized.dailyTasks, 'daily') : []),
        ...(growthOn ? analyzeTaskList(normalized.growthTasks, 'growth') : []),
        ...(growthOn ? analyzeTaskList(normalized.otherTasks, 'main') : []),
    ];
    const actives: any[] = dailyOn ? normalized.actives : [];
    if (growthOn) logGrowthProgress(normalized.growthTasks);
    const hasClaimable: boolean = claimable.length > 0;
    if (!hasClaimable && actives.length === 0) return;
    if (hasClaimable) log('任务', `有 ${claimable.length} 个任务可领取，准备自动领取...`, {
        module: 'task', event: '领取任务', result: 'plan', count: claimable.length
    });
    taskScheduler.setTimeoutTask('task_claim_debounce', 1000, () => require('./automation-lock').runExclusiveAutomationTask('task_claim_notify', async () => {
        if (hasClaimable) await claimTasksFromList(claimable);
        await checkAndClaimActives(actives);
    }, { detached: true }));
}

async function claimTasksFromList(claimable: any[]): Promise<void> {
    if (!isAutomationOn('task') && !isAutomationOn('growth_task')) return;
    for (const task of claimable) {
        await doClaim(task);
    }
}

// ============ 初始化 ============

function initTaskSystem(): void {
    cleanupTaskSystem();
    networkEvents.on('taskInfoNotify', onTaskInfoNotify);
    taskScheduler.setTimeoutTask('task_init_bootstrap', 4000, () => require('./automation-lock').runExclusiveAutomationTask('task_init', async () => {
        await checkAndClaimTasks();
        if (isAutomationOn('task')) await checkAndClaimIllustratedRewards();
    }, { detached: true }));
}

function cleanupTaskSystem(): void {
    networkEvents.off('taskInfoNotify', onTaskInfoNotify);
    taskScheduler.clearAll();
    checking = false;
}

module.exports = {
    checkAndClaimTasks,
    /** 餐厅「我的任务」页数据源：只含餐厅 id 段（500001+ / 600001+）。 */
    getRestaurantTaskSnapshot,
    claimRestaurantTasks,
    /** 仅供测试：清掉主动轮询节流计时，让连续调用都能真跑。 */
    resetTaskPollClockForTest: () => {
        lastFarmTaskPollAt = 0;
        lastRestaurantTaskPollAt = 0;
    },
    initTaskSystem,
    cleanupTaskSystem,
    claimTaskReward,
    doClaim, // 供手动领取使用
    normalizeTaskInfo,
    getTaskClaimDailyState: () => ({
        key: 'task_claim',
        doneToday: taskClaimDoneDateKey === getSystemDateKey(),
        lastClaimAt: taskClaimLastAt,
    }),
    getTaskDailyStateLikeApp: async (propagateErrors: boolean = false) => {
        try {
            const reply: any = await getTaskInfo();
            const ti: any = reply && reply.task_info ? reply.task_info : {};
            const dailyAll: any[] = normalizeTaskInfo(ti).dailyTasks;
            const completedDaily: any[] = dailyAll.filter((t: any) => {
                const progress: number = toNum(t && t.progress);
                const totalProgress: number = toNum(t && t.total_progress);
                return totalProgress > 0 && progress >= totalProgress;
            });
            const completedCount: number = Math.min(3, completedDaily.length);
            const pendingDaily: any[] = dailyAll.filter((t: any) => {
                const isUnlocked: boolean = !!(t && t.is_unlocked);
                const isClaimed: boolean = !!(t && t.is_claimed);
                const totalProgress: number = toNum(t && t.total_progress);
                return isUnlocked && !isClaimed && totalProgress > 0;
            });
            const dailyClaimable: any[] = analyzeTaskList(dailyAll, 'daily');
            return {
                key: 'task_claim',
                // 每日任务总数按 3 计算，完成口径为 progress >= total_progress
                doneToday: completedCount >= 3,
                lastClaimAt: taskClaimLastAt,
                claimableCount: dailyClaimable.length,
                pendingCount: pendingDaily.length,
                completedCount,
                totalCount: 3,
            };
        } catch (error) {
            if (propagateErrors) throw error;
            return {
                key: 'task_claim',
                doneToday: false,
                lastClaimAt: taskClaimLastAt,
                claimableCount: 0,
                pendingCount: 0,
                completedCount: 0,
                totalCount: 3,
            };
        }
    },
    getGrowthTaskStateLikeApp: async (propagateErrors: boolean = false) => {
        try {
            const reply: any = await getTaskInfo();
            const ti: any = reply && reply.task_info ? reply.task_info : {};
            const growthList: any[] = normalizeTaskInfo(ti).growthTasks;
            const tasks: any[] = growthList.map((t: any) => {
                const progress: number = Math.max(0, toNum(t && t.progress));
                const totalProgress: number = Math.max(0, toNum(t && t.total_progress));
                const isClaimed: boolean = !!(t && t.is_claimed);
                const isUnlocked: boolean = !!(t && t.is_unlocked);
                const isCompleted: boolean = totalProgress > 0 && progress >= totalProgress;
                return {
                    id: toNum(t && t.id),
                    desc: (t && t.desc) || `成长任务#${toNum(t && t.id)}`,
                    progress,
                    totalProgress,
                    isClaimed,
                    isUnlocked,
                    isCompleted,
                };
            });
            const activeTasks: any[] = tasks.filter((t: any) => t.isUnlocked && !t.isClaimed);
            const currentTask: any | null = activeTasks[0] || tasks[0] || null;
            return {
                key: 'growth_task',
                // Growth tasks are a chain, not a daily checklist. An empty server
                // list means the chain is complete; a completed current task is
                // claimable and will be replaced by the next task after claiming.
                doneToday: false,
                completedCount: currentTask ? Math.min(currentTask.progress, currentTask.totalProgress) : 0,
                totalCount: currentTask ? currentTask.totalProgress : 0,
                currentTask,
                tasks,
            };
        } catch (error) {
            if (propagateErrors) throw error;
            return {
                key: 'growth_task',
                doneToday: false,
                completedCount: 0,
                totalCount: 0,
                tasks: [],
            };
        }
    },
};
