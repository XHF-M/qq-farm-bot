export {};
/**
 * 子进程 Worker - 负责运行单个账号的挂机逻辑
 */
const { parentPort, workerData } = require('node:worker_threads');

const { CONFIG, updateRuntimeConfig } = require('../config/config');
const { getLevelExpProgress, loadConfigs } = require('../config/gameConfig');
const { getAutomation, getPreferredSeed, getConfigSnapshot, applyConfigSnapshot } = require('../models/store');
const { checkAndClaimEmails, configureEmailClaim, getEmailDailyState } = require('../services/email');
const { checkFarm, startFarmCheckLoop, stopFarmCheckLoop, refreshFarmCheckLoop, getLandsDetail, getAvailableSeeds, purchaseSeed, runFarmOperation, runFertilizerByConfig, fertilizeOwnLand } = require('../services/farm');
const { checkFriends, startFriendCheckLoop, stopFriendCheckLoop, refreshFriendCheckLoop, getFriendsList, getFriendsListCacheOnly, isFriendsListPartial, getFriendLandsDetail, doFriendOperation, deleteFriend } = require('../services/friend');
const { getInteractRecords } = require('../services/interact');
const { processInviteCodes } = require('../services/invite');
const { autoBuyFertilizer, checkAndBuyFertilizerBoth, buyFreeGifts, getFreeGiftDailyState } = require('../services/mall');
const { performDailyMonthCardGift, getMonthCardDailyState } = require('../services/monthcard');
const { performDailyVipGift, getVipDailyState } = require('../services/qqvip');
const { runExclusiveAutomationTask } = require('../services/automation-lock');
const ranchAutomation = require('../services/ranch/automation');
const { isRanchMarketEnabled, RANCH_MARKET_SWITCH_BY_CURRENCY, ranchCheckIntervalMinutes } = require('../config/ranch-automation');
const { STUDY_WAKE_BUFFER_MS, STUDY_FAST_COOLDOWN_MS } = require('../config/restaurant-automation');
const { createScheduler, getSchedulerRegistrySnapshot } = require('../services/scheduler');
const { checkDailyShareStatus, getShareDailyState } = require('../services/share');
const { refreshActivityWindows } = require('../services/activity-windows');
const { startTravelTimer } = require('../services/travel-auto');
const { createQingMeiAutomation, isQingMeiAutomationEnabled, QINGMEI_CHECK_INTERVAL_MS } = require('../services/qingmei-auto');
const { startPetCareTimer } = require('../services/pet-care-auto');
const { resetSessionGains, recordOperation, initStatsWithPersistence, saveStats } = require('../services/stats');
const { initStatusBar, setStatusPlatform, statusData } = require('../services/status');
const { setRecordGoldExpHook } = require('../services/status');
const { cleanupTaskSystem, checkAndClaimTasks, getTaskClaimDailyState, getTaskDailyStateLikeApp, getGrowthTaskStateLikeApp } = require('../services/task');
const {
    sellAllFruits,
    getBag,
    getBagItems,
    openFertilizerGiftPacksSilently,
    openCharitySettlementGiftPacksSilently,
} = require('../services/warehouse');
const { checkAndClaimDogSkillGifts } = require('../services/dog-skill-gifts');
const { isGatewayHealthyForBusiness, isGatewayIdleForLowPriority, nextBusinessBackoffMs } = require('../utils/low-priority-gate');
const { connect, cleanup, configureHostedSession, activateHostedSession, detachHostedSession, getWs, getUserState, networkEvents, getGatewayLoad } = require('../utils/network');
const { loadProto } = require('../utils/proto');
const { runWithRequestClass } = require('../utils/request-context');
const { setLogHook, log, logWarn, toNum, getSystemDateKey, formatSystemDateTime24 } = require('../utils/utils');

// Extend CONFIG with the unified friend-task interval used by this worker.
interface WorkerRuntimeConfig {
    friendCheckIntervalMin: number;
    friendCheckIntervalMax: number;
    [key: string]: any;
}

const workerConfig = CONFIG as WorkerRuntimeConfig;

// 商店检查的相位偏移：把 2h / 30min 这类整数倍节拍错开，避免同秒挤满互斥队列。
// 餐厅面板只读接口：场景切换由服务内部自己进互斥队列，这里给它们前台优先级 + 排队预算，
// 免得后台巡田/好友任务把队列占满，面板一直转圈或加载状态卡住。
const RESTAURANT_READ_METHODS: ReadonlySet<string> = new Set([
    'getRestaurantActivity', 'getRestaurantRecipes', 'getRestaurantStaff', 'getRestaurantBuild',
    'getRestaurantAutomationSnapshot', 'getRestaurantActivities', 'getRestaurantMall',
    'getRestaurantStudy', 'getRestaurantFriends', 'getRestaurantStudyCandidates', 'getRestaurantTasks',
    'getRestaurantCareer',
]);

const MYSTERY_SHOP_CHECK_PHASE_MS = 37 * 60 * 1000;
const RARE_SHOP_CHECK_PHASE_MS = 7 * 60 * 1000;

if (parentPort && workerData && workerData.accountId && !process.env.FARM_ACCOUNT_ID) {
    process.env.FARM_ACCOUNT_ID = String(workerData.accountId);
}

function sendToMaster(payload: Record<string, any>): void {
    if (process.send) {
        if (process.connected) process.send(payload);
        return;
    }
    if (parentPort) {
        parentPort.postMessage(payload);
    }
}

function onMasterMessage(handler: (msg: any) => void): void {
    if (process.send) {
        process.on('message', handler);
    }
    if (parentPort) {
        parentPort.on('message', handler);
    }
}

function exitWorker(code: number = 0): void {
    if (parentPort) {
        try {
            parentPort.close();
        } catch {}
        return;
    }
    process.exit(code);
}

// 捕获日志发送给主进程
setLogHook((tag: string, msg: string, isWarn: boolean, meta: any) => {
    sendToMaster({
        type: 'log',
        data: {
            time: formatSystemDateTime24(),
            tag,
            msg,
            isWarn,
            meta: meta || {},
        }
    });
});

// 捕获金币经验变化
setRecordGoldExpHook((gold: number, exp: number) => {
    // 更新内部统计
    const { recordGoldExp } = require('../services/stats');
    recordGoldExp(gold, exp);

    // 发送给主进程
    sendToMaster({ type: 'stat_update', data: { gold, exp } });
});

let isRunning: boolean = false;
let loginReady: boolean = false;
let appliedConfigRevision: number = 0;
let unifiedSchedulerRunning: boolean = false;
let unifiedTickGeneration: number | null = null;
let farmTaskRunning: boolean = false;
let nextFarmRunAt: number = 0;
let nextFarmTotalMs: number = 0;
// 农场轮次的开始时间，用来识别「跑飞了没返回」（见 FARM_STUCK_MS）。
let farmTaskStartedAt: number = 0;
let friendTaskRunning: boolean = false;
let nextFriendRunAt: number = 0;
let nextFriendTotalMs: number = 0;
// 好友轮次的开始时间，用来识别「跑飞了没返回」的情况（见 FRIEND_STUCK_MS）。
let friendTaskStartedAt: number = 0;
// 网关卡住时各定时任务的退避时长（毫秒），0 表示按正常间隔跑
const businessBackoffMs: Record<string, number> = { farm: 0, friend: 0, ranch: 0 };
// 牧场 overdue 超过这个时长就不再为农场/好友让路、也不再等网关「完全空闲」。
// 农场轮次间隔只有 12-15 秒，网关几乎不会出现 isGatewayIdleForLowPriority 为真的窗口。
const RANCH_STARVE_MS: number = 2 * 60_000;
// 好友轮次正常几十秒内结束；超过这个时长还在 running，就认为它卡住了（请求不回包），
// 不能让它把牧场无限期拖死。
const FRIEND_STUCK_MS: number = 3 * 60_000;
// 农场轮次同理：runFarmTick 卡在某个不回包的请求上时，farmTaskRunning 会永久为 true。
const FARM_STUCK_MS: number = 3 * 60_000;
// runUnifiedTick 里 await 农场轮次的上限：超过就先去跑牧场/好友，避免整个统一调度器停摆。
const FARM_TICK_AWAIT_MAX_MS: number = 60_000;
let lastStatusHash: string = '';
let lastStatusSentAt: number = 0;
let onSellGain: ((deltaGold: any) => void) | null = null;
let onFarmHarvested: (() => Promise<void>) | null = null;
let onDogSkillGiftPending: ((count: any) => void) | null = null;
let harvestSellRunning: boolean = false;
let onWsError: ((payload: any) => void) | null = null;
let onDisconnected: ((payload: any) => void) | null = null;
let wsErrorHandledAt: number = 0;
let shutdownStarted: boolean = false;
let runtimeGeneration: number = 0;
let lastDailyRunDate: string = '';
let ranchRoutineQueued = false;
let initialFarmCheckDone = false;
let ranchDeferredUntil = 0;

function friendTaskStuck(): boolean {
    return friendTaskRunning && Date.now() - friendTaskStartedAt >= FRIEND_STUCK_MS;
}

function farmTaskStuck(): boolean {
    return farmTaskRunning && Date.now() - farmTaskStartedAt >= FARM_STUCK_MS;
}

function ranchNextRunAt(): number {
    // 首轮农场巡查先完成；长好友轮次的访问间隔也不插入场景切换。
    // 这里只依赖「农场首轮完成」，不再依赖好友首轮：好友轮次只要一次没跑完（网关卡住），
    // 那个标记就永远是 false，牧场会被无限期锁死。牧场不需要好友跑完也能独立进场景。
    // 两个 running 标记都要有上限：请求不回包时它们会一直为 true，把牧场拖死。
    if (!unifiedSchedulerRunning || ranchRoutineQueued
        || (farmTaskRunning && !farmTaskStuck())
        || (friendTaskRunning && !friendTaskStuck())
        || !initialFarmCheckDone) return Infinity;
    const state = ranchAutomation.getRoutineState();
    return Math.max(state.nextCheckAt, ranchDeferredUntil);
}

function wakeRanchMarketExchange({ id }: { id: 7002 | 1008 }): void {
    if (!loginReady) return;
    const auto = getAutomation();
    // 同一种货币可能对应多个货架开关（松果既换化肥也换金券），任一开启就值得再看一次集市。
    const keys: readonly string[] = RANCH_MARKET_SWITCH_BY_CURRENCY[id] ?? [];
    if (!keys.some(key => (auto[key] ?? auto.ranch_market_organic) === true)) return;
    ranchAutomation.requestMarketCheck();
    scheduleUnifiedNextTick();
}

function onRanchMarketVisitChanged(rotation: any): void {
    if (!loginReady || !isRanchMarketEnabled(getAutomation())) return;
    if (ranchAutomation.noteMarketVisit(rotation)) scheduleUnifiedNextTick();
}

function onRanchBookReward(kind: 'normal' | 'giant', available: boolean): void {
    if (ranchAutomation.noteBookReward(kind, available) && loginReady && getAutomation().ranch_illustrated) scheduleUnifiedNextTick();
}

function onRanchFacilitiesChanged(facilities: any[]): void {
    if (!loginReady || !getAutomation().ranch_activate_shed) return;
    if (ranchAutomation.noteRanchFacilities(facilities)) scheduleUnifiedNextTick();
}

let lastRanchGateTraceAt = 0;
/**
 * 牧场调度诊断（「牧场这一个轮次卡在哪道闸门」）。
 *
 * 默认完全关闭：正常每轮都会走到某个分支（没到点 / 没待办 / 让路农场），
 * 开着会按 30 秒一条一直刷，属于噪音。
 * 排「牧场不跑」时用 `FARM_DEBUG_SCHED=1` 启动即可打开，30 秒限流一条。
 */
function traceRanchGate(step: string, extra: Record<string, any> = {}): void {
    if (process.env.FARM_DEBUG_SCHED !== '1') return;
    if (Date.now() - lastRanchGateTraceAt < 30000) return;
    lastRanchGateTraceAt = Date.now();
    log('牧场', `[牧场闸门] ${step}`, {
        module: 'ranch', event: 'ranch_gate_trace', result: 'debug',
        farmRunning: farmTaskRunning, friendRunning: friendTaskRunning, friendStuck: friendTaskStuck(),
        farmInitial: initialFarmCheckDone, queued: ranchRoutineQueued, loginReady,
        deferredInSec: Math.round((ranchDeferredUntil - Date.now()) / 1000),
        ...extra,
    });
}

function runRanchRoutine(detached = false): Promise<void> {
    if (!loginReady || Date.now() < ranchNextRunAt()) return Promise.resolve();
    const generation = runtimeGeneration;
    ranchRoutineQueued = true;
    return runExclusiveAutomationTask('ranch_routine', async () => {
        if (!loginReady || generation !== runtimeGeneration) return;
        // 排队期间农场可能已到期，拿到锁后重新判断，避免空切一次牧场。
        if (farmTaskRunning && !farmTaskStuck() || friendTaskRunning && !friendTaskStuck()) { traceRanchGate('skip-busy'); return; }
        const state = ranchAutomation.getRoutineState();
        if (state.doneToday) { traceRanchGate('skip-doneToday'); return; }
        // 牧场 overdue 多久。nextCheckAt 为 0 表示本轮排期还没开始（刚登录），
        // 这时算「已饿很久」，不要再给农场/好友的临时占用无限让路。
        const overdueMs = Date.now() - Number(state.nextCheckAt || 0);
        const starving = overdueMs >= RANCH_STARVE_MS;
        // 农场/好友刚好到期：正常情况下让路，避免空切一次牧场；饿太久则照跑。
        if (!starving && Date.now() >= Math.min(nextFarmRunAt, nextFriendRunAt)) { traceRanchGate('skip-yield-due'); return; }
        const deferMs = nextBusinessTickDeferMs('ranch');
        if (deferMs > 0) {
            ranchDeferredUntil = Date.now() + deferMs;
            traceRanchGate('skip-backoff', { deferMs });
            return;
        }
        // 低优先级只在网关完全空闲时才跑，但「完全空闲」在农场高频轮次里可能永远不出现，
        // 所以饿过 STARVE_MS 就退化到「只要业务健康就跑」，否则牧场会被永久饿死。
        if (!starving && !isGatewayIdleForLowPriority(getGatewayLoad())) {
            ranchDeferredUntil = Date.now() + 1000;
            traceRanchGate('skip-not-idle');
            return;
        }
        if (!isGatewayHealthyForBusiness(getGatewayLoad())) {
            ranchDeferredUntil = Date.now() + 5000;
            traceRanchGate('skip-unhealthy');
            return;
        }
        if (Date.now() < state.nextCheckAt) return;
        // 真的进场景了才记一条，5 分钟一轮最多一条，用于确认牧场确实在跑。
        traceRanchGate('run', { starving });
        await runWithRequestClass('friend', () => ranchAutomation.run({
            // 好友卡住时不能再把 deadline 设成「现在」，否则牧场每一轮都会立刻让路。
            farmDeadline: () => Math.min(nextFarmRunAt, friendTaskRunning && !friendTaskStuck() ? Date.now() : nextFriendRunAt),
            canContinue: () => loginReady && generation === runtimeGeneration && isGatewayHealthyForBusiness(getGatewayLoad()),
        }));
    }, { detached }).finally(() => {
        ranchRoutineQueued = false;
        scheduleUnifiedNextTick();
    });
}
const workerScheduler = createScheduler('worker');
/**
 * 餐厅巡查间隔的两个配置键。保存配置时只有这两键变了才重排餐厅定时器；
 * 其余键（含餐厅其它开关以外的农场/牧场/好友设置）同步不得打断正在倒数的巡查。
 */
const RESTAURANT_CHECK_SETTING_KEYS = ['restaurant_check_minutes', 'restaurant_check_max_minutes'] as const;

async function runDailyRoutines(force: boolean = false): Promise<void> {
    if (!loginReady) return;
    try {
        await checkAndClaimEmails();
        await openCharitySettlementGiftPacksSilently();
        await checkDailyShareStatus(force);
        await performDailyMonthCardGift(force);
        await buyFreeGifts(force);
        await performDailyVipGift(force);
    } catch (e: any) {
        log('系统', `每日任务调度失败: ${e.message}`, { module: 'system', event: '每日任务', result: 'error' });
    }
}

function stopDailyRoutineTimer(): void {
    workerScheduler.clear('daily_routine_interval');
}

function startDailyRoutineTimer(runImmediately: boolean = true): void {
    stopDailyRoutineTimer();
    lastDailyRunDate = getSystemDateKey();
    // 登录时检查日常任务，邮箱仍遵守配置的领取时间。
    if (runImmediately) queuePeriodicCheck('daily_routines', () => runDailyRoutines(true));
    workerScheduler.setIntervalTask('daily_routine_interval', 30 * 1000, () => {
        if (!loginReady) return;
        const today = getSystemDateKey();
        if (today === lastDailyRunDate) {
            const email = getEmailDailyState();
            if (!email.doneToday && email.result !== 'running' && Date.now() >= email.nextCheckAt) {
                queuePeriodicCheck('email_claim', async () => {
                    if (loginReady) await checkAndClaimEmails();
                });
            }
            return;
        }
        lastDailyRunDate = today;
        queuePeriodicCheck('daily_routines', () => runDailyRoutines(true));
    });
}

function normalizeIntervalRangeSec(minSec: any, maxSec: any, fallbackSec: any): { min: number; max: number } {
    const fallback = Math.max(1, Number.parseInt(fallbackSec, 10) || 1);
    let min = Math.max(1, Number.parseInt(minSec, 10) || fallback);
    let max = Math.max(1, Number.parseInt(maxSec, 10) || fallback);
    if (min > max) [min, max] = [max, min];
    return { min, max };
}

function applyIntervalsToRuntime(intervals: any): void {
    const data = (intervals && typeof intervals === 'object') ? intervals : {};

    const farmLegacy = Math.max(1, Number.parseInt(data.farm, 10) || 2);
    const farmRange = normalizeIntervalRangeSec(data.farmMin, data.farmMax, farmLegacy);
    CONFIG.farmCheckIntervalMin = farmRange.min * 1000;
    CONFIG.farmCheckIntervalMax = farmRange.max * 1000;
    CONFIG.farmCheckInterval = CONFIG.farmCheckIntervalMin;

    // 好友帮助、偷菜、放虫放草共用一个好友任务间隔。
    const helpMin = Number.parseInt(data.helpMin, 10) || 12;
    const helpMax = Number.parseInt(data.helpMax, 10) || 15;
    const stealMin = Number.parseInt(data.stealMin, 10) || 12;
    const stealMax = Number.parseInt(data.stealMax, 10) || 15;
    const friendMin = data.friendMin ?? Math.min(helpMin, stealMin);
    const friendMax = data.friendMax ?? Math.min(helpMax, stealMax);
    const friendRange = normalizeIntervalRangeSec(friendMin, friendMax, 12);
    workerConfig.friendCheckIntervalMin = friendRange.min * 1000;
    workerConfig.friendCheckIntervalMax = friendRange.max * 1000;
}

function randomIntervalMs(minMs: number, maxMs: number): number {
    const minSec = Math.max(1, Math.floor(Math.max(1000, Number(minMs) || 1000) / 1000));
    const maxSec = Math.max(minSec, Math.floor(Math.max(1000, Number(maxMs) || minSec * 1000) / 1000));
    if (maxSec === minSec) return minSec * 1000;
    const sec = minSec + Math.floor(Math.random() * (maxSec - minSec + 1));
    return sec * 1000;
}

function setNextFarmSchedule(delayMs: number, now: number = Date.now()): void {
    const normalizedDelayMs = Math.max(1000, Math.round(Number(delayMs) || 1000));
    nextFarmTotalMs = normalizedDelayMs;
    nextFarmRunAt = now + normalizedDelayMs;
}

function setNextFriendSchedule(delayMs: number, now: number = Date.now()): void {
    const normalizedDelayMs = Math.max(1000, Math.round(Number(delayMs) || 1000));
    nextFriendTotalMs = normalizedDelayMs;
    nextFriendRunAt = now + normalizedDelayMs;
}

function resetUnifiedSchedule(options: { farm?: boolean; friend?: boolean } = {}): void {
    const resetFarm = options.farm !== false;
    const resetFriend = options.friend !== false;
    const now = Date.now();
    // 正在执行中的班次不能被配置同步提前填上未来倒计时，否则结束后 finally 会二次重排导致圆环跳回 100%。
    if (resetFarm && !farmTaskRunning) {
        const farmMs = randomIntervalMs(
            CONFIG.farmCheckIntervalMin || CONFIG.farmCheckInterval || 2000,
            CONFIG.farmCheckIntervalMax || CONFIG.farmCheckInterval || 2000
        );
        setNextFarmSchedule(farmMs, now);
        businessBackoffMs.farm = 0;
    }
    if (resetFriend && !friendTaskRunning) {
        const friendMs = randomIntervalMs(
            workerConfig.friendCheckIntervalMin || 12000,
            workerConfig.friendCheckIntervalMax || 15000
        );
        setNextFriendSchedule(friendMs, now);
        businessBackoffMs.friend = 0;
    }
}

const BUSINESS_TICK_LABEL: Record<string, string> = { farm: '农场定时任务', friend: '好友定时任务', ranch: '牧场定时任务' };

function describeGatewayStall(load: any): string {
    const parts: string[] = [];
    const misses = Number(load && load.heartbeatMisses) || 0;
    const oldest = Number(load && load.oldestPendingAgeMs) || 0;
    if (misses > 0) parts.push(`心跳漏 ${misses} 次`);
    if (oldest > 0) parts.push(`最老在途 ${(oldest / 1000).toFixed(1)}s`);
    parts.push(`pending=${Number(load && load.pending) || 0}`);
    parts.push(`queued=${Number(load && load.queued) || 0}`);
    return parts.join(', ');
}

/**
 * 网关卡住（心跳漏拍或有在途请求超过 5 秒没回包）时定时任务整轮让路，把连接留给心跳和 ACE 上报。
 * 返回本轮需要推迟的毫秒数，0 表示可以正常跑。日志只在进入/退出退避时各打一次，避免刷屏。
 */
function nextBusinessTickDeferMs(kind: string): number {
    const load = getGatewayLoad();
    if (isGatewayHealthyForBusiness(load)) {
        if (businessBackoffMs[kind] > 0) {
            businessBackoffMs[kind] = 0;
            log('系统', `网关已恢复，${BUSINESS_TICK_LABEL[kind]}回到正常间隔`, {
                module: 'system',
                event: '网关退避',
                result: 'resume',
                requestClass: kind,
            });
        }
        return 0;
    }

    const firstDefer = businessBackoffMs[kind] === 0;
    const backoffMs = nextBusinessBackoffMs(businessBackoffMs[kind]);
    businessBackoffMs[kind] = backoffMs;
    if (firstDefer) {
        logWarn('系统', `网关无回包，${BUSINESS_TICK_LABEL[kind]}退避 ${Math.round(backoffMs / 1000)}s (${describeGatewayStall(load)})`, {
            module: 'system',
            event: '网关退避',
            result: 'defer',
            requestClass: kind,
            backoffMs,
        });
    }
    return backoffMs;
}

async function runFarmTick(auto: any): Promise<void> {
    if (farmTaskRunning) return;
    const generation = runtimeGeneration;
    const farmDeferMs = nextBusinessTickDeferMs('farm');
    if (farmDeferMs > 0) {
        setNextFarmSchedule(farmDeferMs);
        return;
    }
    farmTaskRunning = true;
    farmTaskStartedAt = Date.now();
    try {
        // 自己农场的定时任务统一挂在 farm 班次：优先级高于好友任务，低于用户前台操作。
        await runWithRequestClass('farm', async () => {
            if (auto.farm) await checkFarm();
            if (auto.task || auto.growth_task) await checkAndClaimTasks();
            if (auto.email !== false) await openCharitySettlementGiftPacksSilently();
            if (auto.fertilizer_gift) await openFertilizerGiftPacksSilently();
        });
    } catch {
        // ignore
    } finally {
        if (generation === runtimeGeneration) {
            // 在本轮结束时现算下次间隔，确保巡查中途修改的时间配置立刻生效。
            const farmMs = randomIntervalMs(
                CONFIG.farmCheckIntervalMin || CONFIG.farmCheckInterval || 2000,
                CONFIG.farmCheckIntervalMax || CONFIG.farmCheckInterval || 2000
            );
            setNextFarmSchedule(farmMs);
            farmTaskRunning = false;
            farmTaskStartedAt = 0;
            initialFarmCheckDone = true;
            syncStatus();
        }
    }
}

// ============ 好友统一任务：偷菜、帮助、放虫放草 ============
async function runFriendTick(auto: any): Promise<void> {
    if (friendTaskRunning) return;
    const generation = runtimeGeneration;
    const nextFriendIntervalMs = () => randomIntervalMs(
        workerConfig.friendCheckIntervalMin || 12000,
        workerConfig.friendCheckIntervalMax || 15000
    );
    // friend 总开关仍控制好友任务总入口；关闭时也要推进到期时间，避免调度器每秒空转。
    if (!auto.friend) {
        setNextFriendSchedule(nextFriendIntervalMs());
        return;
    }

    const friendDeferMs = nextBusinessTickDeferMs('friend');
    if (friendDeferMs > 0) {
        setNextFriendSchedule(friendDeferMs);
        return;
    }

    friendTaskRunning = true;
    friendTaskStartedAt = Date.now();
    // 好友轮次卡住（请求不回包）时至少留一条可观测日志，牧场会按 FRIEND_STUCK_MS 自行绕过。
    const stuckTimer = setTimeout(() => {
        if (!friendTaskRunning) return;
        logWarn('系统', `好友巡查已运行 ${Math.round((Date.now() - friendTaskStartedAt) / 1000)}s 仍未结束，牧场先绕过它`, {
            module: 'system', event: '好友任务超时', result: 'stalled',
        });
    }, FRIEND_STUCK_MS);
    stuckTimer.unref?.();
    try {
        // checkFriends 内部保留各自开关、经验上限、黑名单和每日捣乱次数判断。
        // 好友农场任务排在自己农场之后，前台操作永远优先于它。
        await runWithRequestClass('friend', () => checkFriends());
    } catch (e: any) {
        log('系统', `好友统一任务执行失败: ${e.message}`, { module: 'system', event: '好友统一任务', result: 'error' });
    } finally {
        clearTimeout(stuckTimer);
        if (generation === runtimeGeneration) {
            friendTaskStartedAt = 0;
            setNextFriendSchedule(nextFriendIntervalMs());
            friendTaskRunning = false;
            scheduleUnifiedNextTick();
            syncStatus();
        }
    }
}

async function runUnifiedTick(): Promise<void> {
    if (!unifiedSchedulerRunning || !loginReady) { traceRanchGate('tick-skip-pre', { unifiedSchedulerRunning }); return; }
    const generation = runtimeGeneration;
    const now = Date.now();
    const dueFarm = now >= nextFarmRunAt;
    const dueFriend = now >= nextFriendRunAt;
    if (!dueFarm && !dueFriend && now < ranchNextRunAt()) return;

    const auto = getAutomation();
    // 好友按单次访问持锁，等待间隔不阻塞后续农场巡查。
    // 农场轮次卡在无回包的请求上时，不能让这个 await 把统一调度器一起卡死（那样牧场/好友全停），
    // 所以最多等 FARM_TICK_AWAIT_MAX_MS，超时就先继续往下跑。
    if (dueFarm) {
        const farmTick = runExclusiveAutomationTask('farm_tick', () => runFarmTick(auto));
        farmTick.catch(() => undefined);
        await Promise.race([
            farmTick,
            new Promise<void>((resolve) => {
                const timer = setTimeout(resolve, FARM_TICK_AWAIT_MAX_MS);
                timer.unref?.();
            }),
        ]);
    }
    if (!unifiedSchedulerRunning || !loginReady || generation !== runtimeGeneration) { traceRanchGate('tick-skip-after-farm', { generationChanged: generation !== runtimeGeneration }); return; }
    if (dueFriend && !friendTaskRunning) void runFriendTick(auto);
    void runRanchRoutine(true).catch((error: any) => logWarn('牧场', `牧场例程失败：${error.message}`));
}

function scheduleUnifiedNextTick(): void {
    if (!unifiedSchedulerRunning) return;
    // 牧场离场可提前唤醒，但正在等待连接的农场巡查不能再排一轮。
    if (unifiedTickGeneration === runtimeGeneration) return;
    workerScheduler.clear('unified_next_tick');
    if (!loginReady) return;

    const now = Date.now();
    const nextAt = Math.min(
        farmTaskRunning ? Number.POSITIVE_INFINITY : (Number(nextFarmRunAt) || (now + 1000)),
        friendTaskRunning ? Number.POSITIVE_INFINITY : (Number(nextFriendRunAt) || (now + 1000)),
        ranchNextRunAt(),
    );
    if (!Number.isFinite(nextAt)) return;
    const delayMs = Math.max(1000, nextAt - now); // 最低 1 秒

    const generation = runtimeGeneration;
    workerScheduler.setTimeoutTask('unified_next_tick', delayMs, async () => {
        if (generation !== runtimeGeneration || !unifiedSchedulerRunning || unifiedTickGeneration === generation) return;
        unifiedTickGeneration = generation;
        try {
            await runUnifiedTick();
        } finally {
            if (unifiedTickGeneration === generation) unifiedTickGeneration = null;
            if (generation === runtimeGeneration) scheduleUnifiedNextTick();
        }
    });
}

function startUnifiedScheduler(): void {
    if (unifiedSchedulerRunning) return;
    initialFarmCheckDone = false;
    ranchDeferredUntil = 0;
    businessBackoffMs.ranch = 0;
    unifiedSchedulerRunning = true;
    resetUnifiedSchedule();
    scheduleUnifiedNextTick();
    syncStatus();
}

function stopUnifiedScheduler(): void {
    unifiedSchedulerRunning = false;
    farmTaskRunning = false;
    friendTaskRunning = false;
    nextFarmRunAt = 0;
    nextFarmTotalMs = 0;
    nextFriendRunAt = 0;
    nextFriendTotalMs = 0;
    workerScheduler.clear('unified_next_tick');
}

// 周期检查只保留一个待执行项，执行时再读取配置。注册定时器时可能仍处于登录任务内。
function queuePeriodicCheck(name: string, check: () => Promise<void>): void {
    runExclusiveAutomationTask(name, check, { detached: true, coalesce: true }).catch(() => null);
}

function stopMysteryShopTimer(): void {
    workerScheduler.clear('mystery_shop_initial');
    workerScheduler.clear('mystery_shop_interval');
    workerScheduler.clear('mystery_shop_after_save');
}


/**
 * 登录完成后的启动序列。
 *
 * 以前这里是四个错峰定时器（2s / 8s / 45s / 60s），结果每日礼包和任务要等到登录一分钟后
 * 才领，而且那时农场和好友循环已经在跑，几件事叠在一起反而把连接打满。
 * 现在改成登录动作一结束就**串行**跑完：串行意味着同一时刻只有一个业务请求在飞，
 * 既领得及时，也不会和心跳抢连接。
 */
async function runStartupSequence(canContinue: () => boolean = () => loginReady): Promise<void> {
    if (!loginReady || !canContinue()) return;

    // 这个序列跑在登录初始化的 await 链上（心跳和 ACE 此时已经启动），
    // 抛出去会被 network.ts 当成「登录初始化失败」直接掐掉连接，所以整段自己兜住异常。
    try {
        // 登录期要领的东西按 farm 班次串行跑完：邮件 / 每日分享 / 月卡 / 免费礼包 / VIP → 任务。
        await runWithRequestClass('farm', async () => {
            if (!loginReady || !canContinue()) return;
            await runExclusiveAutomationTask('daily_routines', () => runDailyRoutines(true));

            if (!loginReady || !canContinue()) return;
            try {
                await checkAndClaimTasks();
            } catch (e: any) {
                log('系统', `登录后领取任务失败: ${e.message}`, { module: 'system', event: '启动序列', result: 'error' });
            }
        });

        if (!loginReady || !canContinue()) return;
        // 登录串行部分跑完，才挂上主循环和后续周期性定时器，避免启动期任务叠跑。
        startBusinessLoops();
    } catch (e: any) {
        log('系统', `登录启动序列执行失败: ${e.message}`, { module: 'system', event: '启动序列', result: 'error' });
    }
}

function startBusinessLoops(): void {
    startFarmCheckLoop({ externalScheduler: true });
    startFriendCheckLoop({ externalScheduler: true });
    startUnifiedScheduler();
    startDailyRoutineTimer(false);
    startMysteryShopTimer();
    startRareShopTimer();
    startSolarTermsTimer();
    startCloseFriendTimer();
    startTravelTimer(workerScheduler, () => loginReady);
    startPetCareTimer(workerScheduler, () => loginReady);
    startQingMeiTimer();
    startSnowWishTimer();
    startRestaurantTimer();
}

function runMysteryShopTick(): Promise<void> {
    if (!loginReady) return Promise.resolve();
    const {
        isMysteryShopWatchEnabled,
        checkMysteryShopTick,
    } = require('../services/mystery-shop-auto');
    if (!isMysteryShopWatchEnabled(getAutomation())) return Promise.resolve();
    return checkMysteryShopTick().then((result: any) => {
        if (result.notifications?.length) {
            sendToMaster({ type: 'push_notify', candidates: result.notifications });
        }
    });
}

function startMysteryShopTimer(): void {
    const {
        isMysteryShopWatchEnabled,
        AUTO_BUY_CHECK_INTERVAL_MS,
    } = require('../services/mystery-shop-auto');
    stopMysteryShopTimer();
    if (!loginReady || !isMysteryShopWatchEnabled(getAutomation())) return;
    // 登录或商店配置变化时立即检查，避免等到下一周期时商人已离开。
    // 检查走互斥队列，不会与农场/好友任务并发。
    workerScheduler.setIntervalTask('mystery_shop_interval', AUTO_BUY_CHECK_INTERVAL_MS, () => {
        queuePeriodicCheck('mystery_shop', runMysteryShopTick);
    }, { runImmediately: true, phaseMs: MYSTERY_SHOP_CHECK_PHASE_MS });
}

// 稀有商店每日自动购买：不含看广告刷新（协议端做不到），只读当前货架 + 买可负担的格子。
function runRareShopTick(): Promise<void> {
    if (!loginReady) return Promise.resolve();
    const { isRareShopAutomationEnabled, checkRareShopTick } = require('../services/rare-shop-auto');
    if (!isRareShopAutomationEnabled(getAutomation())) return Promise.resolve();
    return checkRareShopTick().then((result: any) => {
        if (result.push) {
            sendToMaster({ type: 'push_notify', candidates: [result.push] });
        }
    });
}

function startRareShopTimer(): void {
    const { isRareShopAutomationEnabled, RARE_SHOP_CHECK_INTERVAL_MS } = require('../services/rare-shop-auto');
    workerScheduler.clear('rare_shop_interval');
    workerScheduler.clear('rare_shop_after_save');
    if (!loginReady || !isRareShopAutomationEnabled(getAutomation())) return;
    workerScheduler.setIntervalTask('rare_shop_interval', RARE_SHOP_CHECK_INTERVAL_MS, () => {
        queuePeriodicCheck('rare_shop', runRareShopTick);
    }, { runImmediately: true, phaseMs: RARE_SHOP_CHECK_PHASE_MS });
}

// 节令自动答题 / 领取：答题一天只有一次机会，缺题库答案时跳过而不是猜，跳过原因按节令去重只提示一次。
const solarTermsSkipNotified = new Set<string>();

function runSolarTermsTick(): Promise<void> {
    if (!loginReady) return Promise.resolve();
    const { isSolarTermsAutoEnabled, runSolarTermsAutoTick } = require('../services/solar-terms-auto');
    if (!isSolarTermsAutoEnabled(getAutomation())) return Promise.resolve();
    return runSolarTermsAutoTick().then((result: any) => {
        const answered: any[] = Array.isArray(result?.answered) ? result.answered : [];
        const claimed: any[] = Array.isArray(result?.claimed) ? result.claimed : [];
        const skipped: any[] = Array.isArray(result?.skipped) ? result.skipped : [];
        const failed: any[] = Array.isArray(result?.failed) ? result.failed : [];
        if (answered.length) {
            const names = answered.map((item: any) => item.name || `节令${item.id}`).join(' / ');
            log('活动', `节令自动答题 ${answered.length} 题 · ${names}`, {
                module: 'activity', event: '节令自动答题', result: 'success', stage: 'answer',
                terms: answered.map((item: any) => item.id),
            });
        }
        if (claimed.length) {
            const names = claimed.map((item: any) => item.name || `节令${item.id}`).join(' / ');
            log('活动', `节令自动领取 ${claimed.length} 个 · ${names}`, {
                module: 'activity', event: '节令自动领取', result: 'success', stage: 'claim',
                terms: claimed.map((item: any) => item.id),
            });
        }
        for (const item of skipped) {
            const key = `${item.id}:${item.reason}`;
            if (solarTermsSkipNotified.has(key)) continue;
            solarTermsSkipNotified.add(key);
            logWarn('活动', `节令答题跳过 · ${item.name || `节令${item.id}`} · ${item.reason}`, {
                module: 'activity', event: '节令自动答题', result: 'skip', stage: 'answer', termId: item.id,
            });
        }
        for (const item of failed) {
            const stage = item.stage === 'answer' ? '答题' : '领取';
            logWarn('活动', `节令自动${stage}失败 · ${item.name || `节令${item.id}`} · ${item.reason || '未知原因'}`, {
                module: 'activity', event: '节令自动处理', result: 'error', stage: item.stage || 'claim', termId: item.id,
            });
        }
    }).catch((e: any) => {
        logWarn('活动', `节令自动处理失败: ${e.message}`, {
            module: 'activity', event: '节令自动处理', result: 'error',
        });
    });
}

function stopSolarTermsTimer(): void {
    workerScheduler.clear('solar_terms_interval');
    workerScheduler.clear('solar_terms_first_run');
    workerScheduler.clear('solar_terms_after_save');
}

function startSolarTermsTimer(): void {
    const { isSolarTermsAutoEnabled, SOLAR_TERMS_AUTO_INTERVAL_MS, SOLAR_TERMS_AUTO_FIRST_RUN_DELAY_MS } = require('../services/solar-terms-auto');
    stopSolarTermsTimer();
    if (!loginReady || !isSolarTermsAutoEnabled(getAutomation())) return;
    // 窗口通常 6~7 天，半小时查一次足够；登录后先等 20 秒让场景稳定。
    workerScheduler.setTimeoutTask('solar_terms_first_run', SOLAR_TERMS_AUTO_FIRST_RUN_DELAY_MS, () => {
        queuePeriodicCheck('solar_terms', runSolarTermsTick);
    });
    workerScheduler.setIntervalTask('solar_terms_interval', SOLAR_TERMS_AUTO_INTERVAL_MS, () => {
        queuePeriodicCheck('solar_terms', runSolarTermsTick);
    });
}

// 琼酿换万金 10 分钟一轮，首跑 260 秒避开登录后节令/旅行等首轮同步。
let qingMeiAutomation: any = null;

async function runQingMeiTick(): Promise<void> {
    if (!loginReady) return;
    const automation = getAutomation() || {};
    if (!isQingMeiAutomationEnabled(automation)) return;
    if (!qingMeiAutomation) {
        const {
            getCurrentQingMeiActivity,
            claimQingMeiDailySeed,
            purchaseQingMeiMallOffer,
            startQingMeiBrew,
            continueQingMeiBrew,
            settleQingMeiBrew,
        } = require('../services/activity-center');
        const { getServerTimeSec } = require('../utils/utils');
        qingMeiAutomation = createQingMeiAutomation({
            getActivity: getCurrentQingMeiActivity,
            claimSeed: claimQingMeiDailySeed,
            purchaseMallOffer: (kind: 'coupon' | 'diamond') => purchaseQingMeiMallOffer(kind),
            startBrew: (ingredients: Array<{ uid: string, count: number }>) => startQingMeiBrew(ingredients),
            continueBrew: continueQingMeiBrew,
            settleBrew: settleQingMeiBrew,
            getServerTimeSec,
            log,
        });
    }
    try {
        await qingMeiAutomation.runQingMeiAutomation({
            claimSeed: automation.qingmei_auto_claim_seed === true,
            brewSell: automation.qingmei_auto_brew_sell === true,
            buyCoupon: automation.qingmei_auto_buy_coupon === true,
            buyDiamond: automation.qingmei_auto_buy_diamond === true,
        });
    } catch (e: any) {
        log('活动', `琼酿换万金自动任务失败: ${e.message}`, {
            module: 'activity', event: '琼酿换万金自动', result: 'error',
        });
    }
}

function stopQingMeiTimer(): void {
    workerScheduler.clear('qingmei_initial');
    workerScheduler.clear('qingmei_interval');
}

function startQingMeiTimer(): void {
    stopQingMeiTimer();
    if (!loginReady || !isQingMeiAutomationEnabled(getAutomation())) return;
    workerScheduler.setTimeoutTask('qingmei_initial', 260000, () => {
        queuePeriodicCheck('qingmei', runQingMeiTick);
    });
    workerScheduler.setIntervalTask('qingmei_interval', QINGMEI_CHECK_INTERVAL_MS, () => {
        queuePeriodicCheck('qingmei', runQingMeiTick);
    });
}

// 雪乡围炉：领免费祈愿券 + 有福同享，可选自动单抽（15 分钟一轮，首跑 210 秒）。
let snowWishAutomation: any = null;

function runSnowWishTick(): Promise<void> {
    if (!loginReady) return Promise.resolve();
    const automation = getAutomation() || {};
    const { isSnowWishAutomationEnabled, createSnowWishAutomation } = require('../services/snow-wish-auto');
    if (!isSnowWishAutomationEnabled(automation)) return Promise.resolve();
    if (!snowWishAutomation) {
        const snowWish = require('../services/snow-wish');
        const shareReward = require('../services/share-reward-activity');
        const { getServerTimeSec } = require('../utils/utils');
        // 有福同享（2026122204）是独立活动，复用通用 share-reward-activity 服务
        const SHARE_REWARD_ACTIVITY_ID = '2026122204';
        snowWishAutomation = createSnowWishAutomation({
            getState: snowWish.getSnowWishState,
            claimTicket: snowWish.claimDailyTicket,
            getShareState: () => shareReward.getShareRewardActivity(SHARE_REWARD_ACTIVITY_ID),
            share: () => shareReward.operateShareRewardActivity(SHARE_REWARD_ACTIVITY_ID, 'share'),
            claimDaily: () => shareReward.operateShareRewardActivity(SHARE_REWARD_ACTIVITY_ID, 'daily'),
            claimMilestones: () => shareReward.operateShareRewardActivity(SHARE_REWARD_ACTIVITY_ID, 'milestones'),
            doWish: (count: number) => snowWish.doWish(count),
            getServerTimeSec,
            log,
        });
    }
    return snowWishAutomation.run({
        claimTicket: automation.snow_wish_auto_claim_ticket === true,
        shareReward: automation.snow_wish_auto_share_reward === true,
        autoWish: automation.snow_wish_auto_wish === true,
    }).then(() => undefined);
}

function stopSnowWishTimer(): void {
    workerScheduler.clear('snow_wish_first_run');
    workerScheduler.clear('snow_wish_interval');
    workerScheduler.clear('snow_wish_after_save');
}

function startSnowWishTimer(): void {
    const {
        isSnowWishAutomationEnabled,
        SNOW_WISH_CHECK_INTERVAL_MS,
        SNOW_WISH_FIRST_RUN_DELAY_MS,
    } = require('../services/snow-wish-auto');
    stopSnowWishTimer();
    if (!loginReady || !isSnowWishAutomationEnabled(getAutomation())) return;
    workerScheduler.setTimeoutTask('snow_wish_first_run', SNOW_WISH_FIRST_RUN_DELAY_MS, () => {
        queuePeriodicCheck('snow_wish', runSnowWishTick);
    });
    workerScheduler.setIntervalTask('snow_wish_interval', SNOW_WISH_CHECK_INTERVAL_MS, () => {
        queuePeriodicCheck('snow_wish', runSnowWishTick);
    });
}

// 餐厅：领离线收益 / 结算订单 / 补货 / 清垃圾 / 领工资。
// 巡查间隔是随机区间（[restaurant_check_minutes, restaurant_check_max_minutes] 分钟），
// 每轮结束后按区间随机重排下一轮，所以用 setTimeout 链而不是固定 setInterval；首跑延后 240 秒。
let restaurantAutomation: any = null;
/** 下一次餐厅巡查的时间戳（ms）；0 表示当前没有排期。状态上报用它算倒计时。 */
let restaurantNextCheckAt = 0;
/** 极速偷师的准点唤醒定时器（F-22）：学完/召回了立刻补一轮，不再等固定巡查间隔。 */
let restaurantStudyWakeAt = 0;
/** 上一次准点唤醒真正触发的时刻，用于 STUDY_FAST_COOLDOWN_MS 防抖。 */
let restaurantLastStudyWakeAt = 0;

/**
 * 排一次「准点唤醒」：在 endAtMs（最早结束时间）+ STUDY_WAKE_BUFFER_MS 之后补跑一轮餐厅巡查。
 * - 立即唤醒（endAtMs 就在 2 秒内，比如召回成功后传 now+2000）：endAtMs 本身就是调用方给的延迟，
 *   不再叠加 STUDY_WAKE_BUFFER_MS（否则会变成 +7s），排 now+2000 之后，不受防抖影响；
 * - 未来唤醒：endAtMs + 缓冲；已排了更早的就不动；落在上次唤醒后 STUDY_FAST_COOLDOWN_MS 防抖窗内的，推到窗后。
 */
function scheduleRestaurantStudyWake(endAtMs: number): void {
    const automation = getAutomation() || {};
    if (!loginReady || automation.restaurant_auto_study_fast !== true) return;
    if (!Number.isFinite(endAtMs) || endAtMs <= 0) return;
    const now = Date.now();
    // 立即分支边界取 2 秒：召回后补一轮传 now+2000、或已过期时间戳都算；
    // 真正的「学完再唤醒」传的是未来时间（过期翻态重试也是 now+STUDY_PENDING_FLIP_RETRY_MS=10s），不会误入。
    const immediate = endAtMs <= now + 2000;
    let target = immediate ? Math.max(now + 2000, endAtMs) : endAtMs + STUDY_WAKE_BUFFER_MS;
    if (!immediate && restaurantLastStudyWakeAt > 0) {
        const floor = restaurantLastStudyWakeAt + STUDY_FAST_COOLDOWN_MS;
        if (target < floor) target = floor;
    }
    // 配置常量缺失时 target 会是 NaN：宁可不排期，也别把 NaN 写进排期（那样会变成立即触发）。
    if (!Number.isFinite(target)) return;
    if (restaurantStudyWakeAt > 0 && target >= restaurantStudyWakeAt) return;
    restaurantStudyWakeAt = target;
    workerScheduler.setTimeoutTask('restaurant_study_wake', Math.max(0, target - now), async () => {
        restaurantStudyWakeAt = 0;
        restaurantLastStudyWakeAt = Date.now();
        try {
            await runExclusiveAutomationTask('restaurant', runRestaurantTick).catch(() => null);
        } catch { /* 准点唤醒失败不影响固定巡查 */ }
    });
}

/**
 * 餐厅巡查入口。
 *
 * @param gateIdle 网关有业务流量时是否整轮让路。定时巡查传 true（错过就等下一轮），
 *   偷学准点唤醒传 false（时间敏感，让 background 班次在队列里自己让位）。
 */
function runRestaurantTick(gateIdle = false): Promise<void> {
    if (!loginReady) return Promise.resolve();
    // 巡查是低优先级长轮次，和宠物补数一样只在网关空闲时发送：网关有业务请求在排队/在飞时
    // 整轮让路，别在共用的单连接上抢农场主循环的槽位（上游 72e8c207 同口径）。
    if (gateIdle && !isGatewayIdleForLowPriority(getGatewayLoad())) return Promise.resolve();
    // 整轮跑在 background 班次里，内部所有请求自动继承低优先级：网关一忙就在队列里让路，
    // 而不是排到超时把 pending 拉满。手动餐厅操作不经过这里，仍按前台处理。
    return runWithRequestClass('background', runRestaurantTickBody);
}

function runRestaurantTickBody(): Promise<void> {
    const automation = getAutomation() || {};
    const { isRestaurantAutomationEnabled, createRestaurantAutomation } = require('../services/restaurant/auto');
    if (!isRestaurantAutomationEnabled(automation)) return Promise.resolve();
    if (!restaurantAutomation) {
        // 餐厅已从活动中心独立（services/restaurant，全局场景 3），这里不能再从
        // activity-center 取函数 —— 那 12 个导出早就删了，拿到的是 undefined。
        const restaurant = require('../services/restaurant');
        restaurantAutomation = createRestaurantAutomation({
            getSnapshot: (options?: any) => restaurant.getRestaurantAutomationSnapshot(options),
            processOrders: restaurant.processRestaurantOrders,
            restockAll: () => restaurant.restockRestaurantDish(undefined, true),
            cleanTrash: restaurant.cleanRestaurantTrash,
            claimWage: () => require('../services/restaurant/auto-staff').autoClaimWage(),
            claimOffline: restaurant.claimRestaurantOffline,
            // 每日分享（share_id=204）走全局 ShareService，不切场景；状态读的是登录/上报回包
            // 缓存下来的 share_infos，不发 RPC。
            dailyShareState: () => restaurant.getDailyShareState(),
            claimDailyShare: (force?: boolean) => restaurant.claimDailyShare(force),
            // 送花（F-24）：模块在 auto-social.ts，自己管目标好友/背包/周亲密度余量。
            // 传 automation 进去是因为目标 gid 列表就在 automation.restaurant_decor_gift_gids 里。
            giftDecor: (snapshot: any) => require('../services/restaurant/auto-social').runGiftDecor(snapshot, automation),
            researchDish: (dishId: any) => restaurant.researchRestaurantDish(dishId),
            listDish: (dishId?: any) => restaurant.autoListRestaurantDish(dishId),
            // 策略换菜（二期）：按选菜策略换主餐/配餐售价最低的已售罄槽；等售完登记由 restaurant 服务自己管。
            selectDish: (options?: any) => restaurant.autoSelectRestaurantDishes(options),
            clearSelectWaiting: () => restaurant.clearRestaurantSelectWaiting(),
            recallStudy: (dispatchId: any) => restaurant.recallRestaurantStudy(dispatchId),
            payStudyTuition: (dispatchId: any) => restaurant.payRestaurantStudyTuition(dispatchId),
            exposeLearner: (hostGid: any, learnerGid: any, dispatchId: any) => (
                restaurant.exposeRestaurantLearner(hostGid, learnerGid, dispatchId)
            ),
            dispatchStudy: (options?: any) => restaurant.autoDispatchRestaurantStudy(undefined, options),
            scheduleStudyWake: (endAtMs: number) => scheduleRestaurantStudyWake(endAtMs),
            // 自动雇佣（F-23）：席位/配额/候选都在 auto-staff.ts 里算，这里只注入 RPC。
            // availableCoins 直接用本轮巡查快照的 coin（不再为查余额多发一次协议）。
            autoHire: async (snapshot: any) => {
                const {
                    autoHireStaff,
                } = require('../services/restaurant/auto-staff');
                const {
                    restaurantHireRoles, restaurantHireHours, restaurantHireLimit,
                } = require('../config/restaurant-automation');
                return autoHireStaff({
                    readEmployState: () => restaurant.getRestaurantEmployerState(),
                    readCandidates: () => restaurant.getRestaurantHireCandidates(),
                    availableCoins: async () => Number(snapshot?.coin) || 0,
                    hire: (plan: any) => restaurant.operateRestaurantAction('hire', {
                        source: plan.source,
                        job: plan.role,
                        tierId: plan.tierId,
                        cfgId: plan.source === 1 ? plan.cfgId : undefined,
                        targetId: plan.source === 2 ? plan.targetId : undefined,
                    }),
                    // 自动调岗：按灶台配比把在岗员工调到合适岗位（与手动「按灶台配比调整」同一动作）。
                    rebalance: (roles: number[]) => restaurant.operateRestaurantAction('rebalanceStaffJobs', { roles }),
                    log,
                }, {
                    roles: restaurantHireRoles(automation.restaurant_hire_roles),
                    hours: restaurantHireHours(automation.restaurant_hire_hours),
                    coinLimit: restaurantHireLimit(automation.restaurant_hire_limit),
                    allowFriend: automation.restaurant_hire_friend === true,
                    // 自己不能雇自己（服务端也拒），顺手挡在候选筛选之前。
                    blockedGids: [String((getUserState() || {}).gid || '0')],
                    // 灶台配比/自动调岗用本轮巡查快照里已经读到的布局，不额外发协议。
                    layout: snapshot?.layout || [],
                });
            },
            log,
        });
    }
    return restaurantAutomation.run({
        dailyShare: automation.restaurant_auto_daily_share === true,
        claimOffline: automation.restaurant_auto_claim_offline === true,
        processOrders: automation.restaurant_auto_process_orders === true,
        restock: automation.restaurant_auto_restock === true,
        cleanTrash: automation.restaurant_auto_clean_trash === true,
        giftDecor: automation.restaurant_auto_gift_decor === true,
        claimWage: automation.restaurant_auto_claim_wage === true,
        research: automation.restaurant_auto_research === true,
        listDish: automation.restaurant_auto_list_dish === true,
        selectDish: automation.restaurant_auto_select_dish === true,
        dishStrategy: automation.restaurant_dish_strategy,
        fallbackStrategy: automation.restaurant_fallback_strategy,
        mainDish: automation.restaurant_main_dish,
        sideDish: automation.restaurant_side_dish,
        studyRecall: automation.restaurant_auto_study_recall === true,
        studyTuition: automation.restaurant_auto_study_tuition === true,
        studyExpose: automation.restaurant_auto_study_expose === true,
        studyDispatch: automation.restaurant_auto_study_dispatch === true,
        studyFast: automation.restaurant_auto_study_fast === true,
        hire: automation.restaurant_auto_hire === true,
    }).then(() => undefined);
}

/** 排下一轮餐厅巡查：间隔在当前配置的随机区间里取一个整数分钟。 */
function scheduleRestaurantNextTick(): void {
    const { restaurantCheckIntervalMs } = require('../services/restaurant/auto');
    const delay = restaurantCheckIntervalMs(getAutomation() || {});
    restaurantNextCheckAt = Date.now() + delay;
    workerScheduler.setTimeoutTask('restaurant_interval', delay, async () => {
        restaurantNextCheckAt = 0;
        try {
            await runExclusiveAutomationTask('restaurant', () => runRestaurantTick(true)).catch(() => null);
        } finally {
            const { isRestaurantAutomationEnabled } = require('../services/restaurant/auto');
            if (loginReady && isRestaurantAutomationEnabled(getAutomation())) scheduleRestaurantNextTick();
        }
    });
}

function stopRestaurantTimer(): void {
    workerScheduler.clear('restaurant_first_run');
    workerScheduler.clear('restaurant_interval');
    workerScheduler.clear('restaurant_after_save');
    workerScheduler.clear('restaurant_study_wake');
    restaurantStudyWakeAt = 0;
    restaurantNextCheckAt = 0;
}

function startRestaurantTimer(): void {
    const {
        isRestaurantAutomationEnabled,
        RESTAURANT_FIRST_RUN_DELAY_MS,
    } = require('../services/restaurant/auto');
    stopRestaurantTimer();
    if (!loginReady || !isRestaurantAutomationEnabled(getAutomation())) return;
    restaurantNextCheckAt = Date.now() + RESTAURANT_FIRST_RUN_DELAY_MS;
    workerScheduler.setTimeoutTask('restaurant_first_run', RESTAURANT_FIRST_RUN_DELAY_MS, async () => {
        restaurantNextCheckAt = 0;
        try {
            await runExclusiveAutomationTask('restaurant', () => runRestaurantTick(true)).catch(() => null);
        } finally {
            const { isRestaurantAutomationEnabled } = require('../services/restaurant/auto');
            if (loginReady && isRestaurantAutomationEnabled(getAutomation())) scheduleRestaurantNextTick();
        }
    });
}

// 密友互动自动化：首跑延后 2.5 分钟，登录后先让农场主循环跑完一轮，
// 再进好友农场放道具，避免刚上线就多个场景切换互相打断。
const CLOSE_FRIEND_FIRST_RUN_DELAY_MS = 150 * 1000;

function stopCloseFriendTimer(): void {
    workerScheduler.clear('close_friend_interval');
    workerScheduler.clear('close_friend_first_run');
    workerScheduler.clear('close_friend_after_save');
}

function runCloseFriendTick(): Promise<void> {
    if (!loginReady) return Promise.resolve();
    const automation = getAutomation();
    const { checkCloseFriendTick, isCloseFriendAutomationEnabled } = require('../services/close-friend-auto');
    if (!isCloseFriendAutomationEnabled(automation)) return Promise.resolve();
    return checkCloseFriendTick(automation).then(() => undefined);
}

function startCloseFriendTimer(): void {
    const { closeFriendAutoIntervalMs, isCloseFriendAutomationEnabled } = require('../services/close-friend-auto');
    stopCloseFriendTimer();
    if (!loginReady || !isCloseFriendAutomationEnabled(getAutomation())) return;
    const intervalMs = closeFriendAutoIntervalMs(getAutomation());
    workerScheduler.setTimeoutTask('close_friend_first_run', CLOSE_FRIEND_FIRST_RUN_DELAY_MS, () => {
        queuePeriodicCheck('close_friend', runCloseFriendTick);
    });
    workerScheduler.setIntervalTask('close_friend_interval', intervalMs, () => {
        queuePeriodicCheck('close_friend', runCloseFriendTick);
    });
}

function applyRuntimeConfig(snapshot: any, syncNow: boolean = false): number {
    const rev = Number((snapshot || {}).__revision || 0);
    if (rev > 0 && rev < appliedConfigRevision) {
        if (syncNow) syncStatus();
        return appliedConfigRevision;
    }

    const prevAuto = getAutomation();
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    if (snapshot && snapshot.systemTimeZone !== undefined) {
        updateRuntimeConfig({ timeZone: snapshot.systemTimeZone });
    }
    if (!loginReady && snapshot && snapshot.systemServerUrl !== undefined) {
        updateRuntimeConfig({ serverUrl: String(snapshot.systemServerUrl || '') });
    }
    if (!loginReady && snapshot?.systemDeviceInfo) {
        updateRuntimeConfig({ deviceInfo: snapshot.systemDeviceInfo });
    }
    if (!loginReady && snapshot?.systemWxClientVersion !== undefined) {
        updateRuntimeConfig({ wxClientVersion: String(snapshot.systemWxClientVersion || '') });
    }
    if (!loginReady && snapshot && snapshot.systemClientVersion !== undefined) {
        updateRuntimeConfig({ clientVersion: String(snapshot.systemClientVersion || '') });
    }
    const appliedSnapshot = applyConfigSnapshot(snapshot || {}, { persist: false, accountId });
    configureEmailClaim({ hour: appliedSnapshot.emailClaimHour, accountId });
    const nextRanchAuto = getAutomation();
    const ranchChanged = Object.keys(nextRanchAuto).some(key => key.startsWith('ranch_')
        && JSON.stringify(nextRanchAuto[key]) !== JSON.stringify(prevAuto[key]));
    if (ranchChanged) ranchAutomation.resetSchedule();
    if (rev > appliedConfigRevision) appliedConfigRevision = rev;

    // 优先使用本次下发的间隔，避免 worker 内部 store 漂移导致回退默认值
    const prevFarmIntervalMin = CONFIG.farmCheckIntervalMin;
    const prevFarmIntervalMax = CONFIG.farmCheckIntervalMax;
    const prevFriendIntervalMin = workerConfig.friendCheckIntervalMin;
    const prevFriendIntervalMax = workerConfig.friendCheckIntervalMax;
    const incomingIntervals = (snapshot && snapshot.intervals && typeof snapshot.intervals === 'object')
        ? snapshot.intervals
        : null;
    if (incomingIntervals) {
        applyIntervalsToRuntime(incomingIntervals);
    }
    const farmIntervalChanged = CONFIG.farmCheckIntervalMin !== prevFarmIntervalMin
        || CONFIG.farmCheckIntervalMax !== prevFarmIntervalMax;
    const friendIntervalChanged = workerConfig.friendCheckIntervalMin !== prevFriendIntervalMin
        || workerConfig.friendCheckIntervalMax !== prevFriendIntervalMax;

    if (loginReady) {
        refreshFarmCheckLoop(200);
        refreshFriendCheckLoop(200);
        if (unifiedSchedulerRunning) {
            const nextAutoForSchedule = getAutomation();
            const farmJustEnabled = prevAuto?.farm === false && nextAutoForSchedule?.farm !== false;
            const friendJustEnabled = prevAuto?.friend === false && nextAutoForSchedule?.friend !== false;
            const helpJustEnabled = prevAuto?.friend_help === false && nextAutoForSchedule?.friend_help !== false;
            const stealJustEnabled = prevAuto?.friend_steal === false && nextAutoForSchedule?.friend_steal !== false;
            // 无关配置同步（如好友列表 GID 同步、黑名单、餐厅/牧场开关）不得重置正在倒数的巡查圆环；
            // 只有对应巡查间隔变化、开关刚开启或尚未排期时才重排该班次。
            const shouldResetFarm = farmIntervalChanged || farmJustEnabled || nextFarmRunAt <= 0;
            const shouldResetFriend = friendIntervalChanged || friendJustEnabled || helpJustEnabled || stealJustEnabled || nextFriendRunAt <= 0;
            if (shouldResetFarm || shouldResetFriend) {
                resetUnifiedSchedule({ farm: shouldResetFarm, friend: shouldResetFriend });
            }
            scheduleUnifiedNextTick();
        }

        const hasAutomationPayload = !!(snapshot && snapshot.automation && typeof snapshot.automation === 'object');
        if (hasAutomationPayload) {
            const nextAuto = getAutomation();

            const prevFertilizerMode = String(prevAuto && prevAuto.fertilizer ? prevAuto.fertilizer : '').toLowerCase();
            const nextFertilizerMode = String(nextAuto && nextAuto.fertilizer ? nextAuto.fertilizer : '').toLowerCase();
            const fertilizerChanged = prevFertilizerMode !== nextFertilizerMode;
            if (fertilizerChanged && (nextFertilizerMode === 'both' || nextFertilizerMode === 'organic' || nextFertilizerMode === 'smart')) {
                workerScheduler.setTimeoutTask('fertilizer_immediate_after_save', 600, async () => {
                    if (!loginReady) return;
                    try {
                        await runExclusiveAutomationTask('fertilizer_immediate', () => runFertilizerByConfig([], { skipNormal: true }));
                    } catch (e: any) {
                        log('施肥', `保存配置后立即施肥失败: ${e.message}`, {
                            module: 'farm',
                            event: '施肥',
                            result: 'error',
                        });
                    }
                });
            }

            // 这两个定时器注册后会立即检查，普通配置同步不能触发首跑或重置周期。
            if (require('../services/mystery-shop-auto').mysteryShopConfigChanged(prevAuto, nextAuto))
                startMysteryShopTimer();
            if (require('../services/rare-shop-auto').rareShopConfigChanged(prevAuto, nextAuto))
                startRareShopTimer();
            startSolarTermsTimer();
            // 节令窗口只有几天，刚打开开关就给一次立即执行的机会，不等半小时间隔。
            const { solarTermsAutoConfigChanged } = require('../services/solar-terms-auto');
            if (solarTermsAutoConfigChanged(prevAuto, nextAuto)) {
                workerScheduler.setTimeoutTask('solar_terms_after_save', 800, () => {
                    if (!loginReady) return;
                    if (!require('../services/solar-terms-auto').isSolarTermsAutoEnabled(getAutomation())) return;
                    queuePeriodicCheck('solar_terms', runSolarTermsTick);
                });
            }
            startCloseFriendTimer();
            startQingMeiTimer();
            startSnowWishTimer();
            // 餐厅定时器只在「开关集合变化」或「巡查间隔变化」时重排：startRestaurantTimer 第一句就
            // stopRestaurantTimer 并把下一轮推迟到 240 秒首跑，所以保存任何无关配置（农场/牧场/好友、
            // 乃至餐厅的其它键）都不该把正在倒数的巡查清掉。其余定时器同理由各自的 *ConfigChanged 守卫。
            // 两侧都取自 getAutomation()，同一套归一化口径，直接比原值即可。
            const restaurantIntervalChanged = RESTAURANT_CHECK_SETTING_KEYS
                .some(key => JSON.stringify(nextAuto?.[key]) !== JSON.stringify(prevAuto?.[key]));
            if (require('../services/restaurant/auto').restaurantAutoConfigChanged(prevAuto, nextAuto) || restaurantIntervalChanged)
                startRestaurantTimer();
            // 雪乡围炉开关刚改动时立即跑一次，不用等 15 分钟；关掉全部开关则只清理定时器。
            if (require('../services/snow-wish-auto').snowWishAutoConfigChanged(prevAuto, nextAuto)) {
                workerScheduler.setTimeoutTask('snow_wish_after_save', 800, () => {
                    if (!loginReady) return;
                    if (!require('../services/snow-wish-auto').isSnowWishAutomationEnabled(getAutomation())) return;
                    queuePeriodicCheck('snow_wish', runSnowWishTick);
                });
            }
            // 餐厅开关刚改动时立即跑一次，不用等 10 分钟。
            if (require('../services/restaurant/auto').restaurantAutoConfigChanged(prevAuto, nextAuto)) {
                workerScheduler.setTimeoutTask('restaurant_after_save', 900, () => {
                    if (!loginReady) return;
                    if (!require('../services/restaurant/auto').isRestaurantAutomationEnabled(getAutomation())) return;
                    queuePeriodicCheck('restaurant', runRestaurantTick);
                });
            }
            // 刚保存配置就给一次立即执行的机会，避免开了开关还要等满一个间隔。
            if (require('../services/close-friend-auto').closeFriendAutoConfigChanged(prevAuto, nextAuto)) {
                workerScheduler.setTimeoutTask('close_friend_after_save', 800, () => {
                    if (!loginReady) return;
                    if (!require('../services/close-friend-auto').isCloseFriendAutomationEnabled(getAutomation())) return;
                    queuePeriodicCheck('close_friend', runCloseFriendTick);
                });
            }
            // 稀有商店开关变化由 startRareShopTimer 的 runImmediately 立即跑一次，不再另排队。
            startTravelTimer(workerScheduler, () => loginReady);
            startPetCareTimer(workerScheduler, () => loginReady);
        }
    }

    if (syncNow) syncStatus();
    return appliedConfigRevision;
}

// 接收主进程指令
onMasterMessage(async (msg: any) => {
    try {
        if (msg.type === 'start') {
            await startBot(msg.config);
        } else if (msg.type === 'stop' || msg.type === 'detach') {
            await stopBot(msg.type === 'detach');
        } else if (msg.type === 'api_call') {
            handleApiCall(msg);
        } else if (msg.type === 'config_sync') {
            applyRuntimeConfig(msg.config || {}, true);
        } else if (msg.type === 'reload_config') {
            if (typeof loadConfigs === 'function') loadConfigs();
        }
    } catch (e: any) {
        sendToMaster({
            type: 'error',
            error: {
                message: String(e?.message || e || 'Worker error'),
                code: e?.code,
                errorMessage: e?.errorMessage ?? e?.error_message,
                name: String(e?.name || 'Error'),
            },
        });
    }
});

async function startBot(config: any): Promise<void> {
    if (isRunning) return;
    isRunning = true;
    shutdownStarted = false;
    runtimeGeneration += 1;

    const { code, platform, systemTimeZone, systemServerUrl, systemClientVersion, systemWxClientVersion, systemDeviceInfo } = config;

    if (systemTimeZone !== undefined) updateRuntimeConfig({ timeZone: systemTimeZone });
    if (systemServerUrl !== undefined) updateRuntimeConfig({ serverUrl: String(systemServerUrl || '') });
    if (systemDeviceInfo) updateRuntimeConfig({ deviceInfo: systemDeviceInfo });
    if (systemWxClientVersion !== undefined) updateRuntimeConfig({ wxClientVersion: String(systemWxClientVersion || '') });
    if (systemClientVersion !== undefined) updateRuntimeConfig({ clientVersion: String(systemClientVersion || '') });
    CONFIG.platform = platform || 'qq';
    // 注意：间隔配置由 applyIntervalsToRuntime 统一处理，不要在这里覆盖

    await loadProto();

    log('系统', '正在连接服务器...');

    // 加载保存的配置
    applyRuntimeConfig(getConfigSnapshot(), false);

    initStatusBar();
    setStatusPlatform(CONFIG.platform);

    if (onWsError) {
        networkEvents.off('ws_error', onWsError);
        onWsError = null;
    }
    onWsError = (payload: any) => {
        if ((Number(payload?.code) || 0) !== 400) return;
        const now = Date.now();
        if (now - wsErrorHandledAt < 4000) return;
        wsErrorHandledAt = now;
        log('系统', '连接被拒绝，可能需要更新 Code');
        sendToMaster({
            type: 'ws_error',
            code: 400,
            message: payload?.message || '',
        });
        if (isRunning) {
            handleTerminalDisconnect({
                source: 'ws_error',
                code: 400,
                reason: payload?.message || '连接被拒绝',
                phase: 'connecting',
            });
        }
    };
    networkEvents.on('ws_error', onWsError);

    if (onDisconnected) {
        networkEvents.off('disconnected', onDisconnected);
    }
    onDisconnected = (payload: any) => {
        handleTerminalDisconnect(payload);
    };
    networkEvents.on('disconnected', onDisconnected);
    networkEvents.on('kickout', onKickout);
    networkEvents.off('ranchBookReward', onRanchBookReward);
    networkEvents.on('ranchBookReward', onRanchBookReward);
    networkEvents.off('ranchFacilitiesChanged', onRanchFacilitiesChanged);
    networkEvents.on('ranchFacilitiesChanged', onRanchFacilitiesChanged);

    const generation = runtimeGeneration;
    const canContinueLogin = (): boolean => isRunning && !shutdownStarted && generation === runtimeGeneration;
    const onLoginSuccess = async (): Promise<void> => {
        if (!canContinueLogin() || loginReady) return;
        loginReady = true;
        ranchAutomation.resetSchedule();
        if (onSellGain) {
            networkEvents.off('sell', onSellGain);
        }
        onSellGain = (deltaGold: any) => {
            const delta = Number(deltaGold || 0);
            if (!Number.isFinite(delta) || delta <= 0) return;
            recordOperation('sell', 1);
        };
        networkEvents.on('sell', onSellGain);

        if (onFarmHarvested) {
            networkEvents.off('farmHarvested', onFarmHarvested);
        }
        onFarmHarvested = async () => {
            if (harvestSellRunning) return;
            if (!getAutomation().sell) return;
            harvestSellRunning = true;
            try {
                await runExclusiveAutomationTask('harvest_sell', sellAllFruits);
            } catch (e: any) {
                log('仓库', `收获后自动出售失败: ${e.message}`, { module: 'warehouse', event: '收获后出售', result: 'error' });
            } finally {
                harvestSellRunning = false;
            }
        };
        networkEvents.on('farmHarvested', onFarmHarvested);

        networkEvents.off('ranchMarketStockReady', wakeRanchMarketExchange);
        networkEvents.on('ranchMarketStockReady', wakeRanchMarketExchange);
        networkEvents.off('ranchMarketVisitChanged', onRanchMarketVisitChanged);
        networkEvents.on('ranchMarketVisitChanged', onRanchMarketVisitChanged);

        if (onDogSkillGiftPending) {
            networkEvents.off('dogSkillGiftPending', onDogSkillGiftPending);
        }
        onDogSkillGiftPending = (count: any) => {
            const pendingCount = Math.max(0, toNum(count));
            if (pendingCount <= 0 || !loginReady) return;
            runExclusiveAutomationTask('dog_skill_gifts', () => checkAndClaimDogSkillGifts(pendingCount)).catch(() => null);
        };
        networkEvents.on('dogSkillGiftPending', onDogSkillGiftPending);

        try {
            await runExclusiveAutomationTask('activity_windows_refresh', refreshActivityWindows);
        } catch (e: any) {
            logWarn('仓库', `活动时间初始化失败: ${e?.message || e}`);
        }
        if (!canContinueLogin()) return;

        // 登录后只拉一次背包，同时初始化点券（1002）和金豆豆（1005）
        try {
            const bagReply = await runExclusiveAutomationTask('login_bag_init', getBag);
            const items = getBagItems(bagReply);
            let coupon = 0;
            let goldBean = 0;
            for (const it of (items || [])) {
                const id = toNum(it && it.id);
                if (id === 1002) {
                    coupon = toNum(it.count);
                } else if (id === 1005) {
                    goldBean = toNum(it.count);
                }
            }
            const state = getUserState();
            state.coupon = Math.max(0, coupon);
            state.goldBean = Math.max(0, goldBean);
        } catch {
            // ignore
        }
        // 登录成功后，以当前金币/经验/点券作为统计基线，并清空会话增量
        const latest = getUserState();
        const accountId = process.env.FARM_ACCOUNT_ID || '';
        initStatsWithPersistence(accountId, Number(latest.gold || 0), Number(latest.exp || 0), Number(latest.coupon || 0));
        if (!canContinueLogin()) return;
        if (config.sessionId) {
            startBusinessLoops();
            syncStatus();
            await activateHostedSession();
            return;
        }
        resetSessionGains();
        await activateHostedSession();

        // 登录成功后启动各模块
        await runExclusiveAutomationTask('invite_codes', processInviteCodes);
        if (!canContinueLogin()) return;
        if (getAutomation().fertilizer_gift) {
            await runExclusiveAutomationTask('fertilizer_gifts_login', openFertilizerGiftPacksSilently).catch(() => 0);
            if (!canContinueLogin()) return;
        }

        if (!canContinueLogin()) return;
        // 立即发送一次状态，再串行跑启动序列（不阻塞状态上报）
        syncStatus();
        await runExclusiveAutomationTask('startup_sequence', () => runStartupSequence(canContinueLogin));
    };

    configureHostedSession(config);
    connect(code, onLoginSuccess);

    // 启动定时状态同步
    workerScheduler.setIntervalTask('status_sync', 3000, syncStatus, { preventOverlap: true });
}

function detachRuntimeListeners(): void {
    networkEvents.off('kickout', onKickout);
    if (onDisconnected) {
        networkEvents.off('disconnected', onDisconnected);
        onDisconnected = null;
    }
    if (onWsError) {
        networkEvents.off('ws_error', onWsError);
        onWsError = null;
    }
    if (onSellGain) {
        networkEvents.off('sell', onSellGain);
        onSellGain = null;
    }
    if (onFarmHarvested) {
        networkEvents.off('farmHarvested', onFarmHarvested);
        onFarmHarvested = null;
    }
    networkEvents.off('ranchMarketStockReady', wakeRanchMarketExchange);
    networkEvents.off('ranchMarketVisitChanged', onRanchMarketVisitChanged);
    networkEvents.off('ranchBookReward', onRanchBookReward);
    networkEvents.off('ranchFacilitiesChanged', onRanchFacilitiesChanged);
    if (onDogSkillGiftPending) {
        networkEvents.off('dogSkillGiftPending', onDogSkillGiftPending);
        onDogSkillGiftPending = null;
    }
}

function quiesceBot(reason: string, detach = false): void | Promise<void> {
    shutdownStarted = true;
    runtimeGeneration += 1;
    isRunning = false;
    loginReady = false;
    stopUnifiedScheduler();
    stopFarmCheckLoop();
    stopFriendCheckLoop();
    stopDailyRoutineTimer();
    cleanupTaskSystem();
    workerScheduler.clearAll();
    detachRuntimeListeners();
    const done = detach ? detachHostedSession() : cleanup(reason);
    syncStatus(true);
    return done;
}

if (process.send) process.once('disconnect', () => { void stopBot(true); });

async function stopBot(detach = false): Promise<void> {
    if (!shutdownStarted) {
        saveStats();
        try { await quiesceBot(detach ? '后端更新' : '主动停止', detach); }
        finally { exitWorker(0); }
        return;
    }
    exitWorker(0);
}

function handleTerminalDisconnect(payload: any): void {
    if (shutdownStarted) return;
    const source = String(payload?.source || 'ws_close');
    const code = Number(payload?.code) || 0;
    const reason = String(payload?.reason || '连接已断开');
    const phase = String(payload?.phase || 'unknown');
    log('系统', `连接已断开，不再使用旧 Code 重连 (source=${source}, code=${code}, phase=${phase})`, {
        source, disconnectCode: code, reason, phase, diagnostics: payload?.diagnostics || null,
    });
    saveStats();
    void Promise.resolve(quiesceBot(`连接断开: ${source}`, true)).catch((err: Error) => logWarn('连接', err.message));
    sendToMaster({
        type: 'account_disconnected',
        source,
        code,
        reason,
        phase,
        connectionId: Number(payload?.connectionId) || 0,
        diagnostics: payload?.diagnostics || null,
        at: Number(payload?.at) || Date.now(),
    });
    setTimeout(exitWorker, 300, 0);
}

function onKickout(payload: any): void {
    if (shutdownStarted) return;
    const reason = payload && payload.reason ? payload.reason : '未知';
    const reasonCode = Number(payload?.reasonCode) || 0;
    const diagnostics = payload?.diagnostics || null;
    log('系统', `检测到踢下线，准备自动停止账号。原因: ${reason} (${reasonCode})`, { reasonCode, diagnostics });
    saveStats();
    void Promise.resolve(quiesceBot(`踢下线: ${reason}`)).catch((err: Error) => logWarn('连接', err.message));
    sendToMaster({ type: 'account_kicked', reason, reasonCode, diagnostics });
    setTimeout(exitWorker, 300, 0);
}

// 处理来自 Admin 面板的直接调用请求 (如: 购买种子、开关设置等)
async function handleApiCall(msg: any): Promise<void> {
    const { id, method, args } = msg;
    let result: any = null;
    let error: { message: string; code?: string | number; errorMessage?: string; name?: string } | string | null = null;

    try {
        if (method === 'applyRuntimeConfigSnapshot') {
            const appliedRevision = applyRuntimeConfig((args && args[0]) || {}, true);
            result = { appliedRevision };
        } else {
            if (!isRunning || shutdownStarted || !loginReady) {
                throw new Error('账号未连接');
            }
            await runExclusiveAutomationTask(`api:${method}`, async () => {
                if (!loginReady || shutdownStarted) throw new Error('账号未连接');
                // 只读面板查询优先出队并带排队预算，超时直接回 AUTOMATION_QUEUE_TIMEOUT。
                switch (method) {
                case 'getRanchState':
                    // 打包版的 fork 使用 JSON IPC，会把缺省的好友 GID 编码成 null。
                    result = await require('../services/ranch').getRanchState(args[0], args[1], args[2] ?? undefined);
                    break;
                case 'clearRanchIllustratedNew':
                    result = await require('../services/ranch/book').clearGiantBookNew();
                    break;
                case 'prepareRanchAction':
                    result = await require('../services/ranch').prepareRanchAction(args[0], args[1]);
                    break;
                case 'operateRanch':
                    result = await require('../services/ranch').operateRanch(args[0], args[1]);
                    break;
                case 'getLands':
                    result = await getLandsDetail(args[0] === true);
                    break;
                case 'getIllustratedSnapshot':
                    result = await require('../services/illustrated').getIllustratedSnapshot();
                    break;
                case 'getCollectionsSnapshot':
                    result = await require('../services/collections').getCollectionsSnapshot();
                    break;
                case 'operateCollections':
                    result = await require('../services/collections').operateCollections(args[0], args[1]);
                    break;
                case 'claimIllustratedRewards':
                    result = await require('../services/illustrated').claimIllustratedRewards(args[0]);
                    break;
                case 'clearIllustratedNew':
                    result = await require('../services/illustrated').clearIllustratedNew(args[0]);
                    break;
                case 'getSolarCalendar':
                    result = await require('../services/solar-calendar').getSolarCalendar();
                    break;
                case 'operateSolarCalendar':
                    result = await require('../services/solar-calendar').operateSolarCalendar(args[0], args[1]);
                    break;
                case 'getFriends':
                    result = await getFriendsList(args[0] === true, 'normal', args[1] === true);
                    if (args[2]) result = { data: result, partial: isFriendsListPartial() };
                    break;
                case 'getFriendsCache':
                    result = getFriendsListCacheOnly();
                    if (args[0]) result = { data: result, partial: isFriendsListPartial() };
                    break;
                case 'clearFriendsCache':
                    require('../services/friend').clearFriendsListCache();
                    result = { ok: true };
                    break;
                case 'getInteractRecords':
                    result = await getInteractRecords();
                    break;
                case 'getFriendLands':
                    result = await getFriendLandsDetail(args[0], args[1] === true);
                    break;
                case 'getFriendInteractionItems':
                    result = await require('../services/friend-interaction-items').getFriendInteractionItems(args[0] === true);
                    break;
                case 'useFriendInteractionItemBatch':
                    result = await require('../services/friend-interaction-items').useFriendInteractionItemBatch(args[0], args[1], args[2], args[3] === true);
                    break;
                case 'useFriendFarmInteractionItem':
                    result = await require('../services/friend-interaction-items').useFriendFarmInteractionItem(args[0], args[1], args[2] === true);
                    break;
                case 'getSelfInteractionItems':
                    result = await require('../services/friend-interaction-items').getSelfInteractionItems(args[0] === true);
                    break;
                case 'useSelfInteractionItemBatch':
                    result = await require('../services/friend-interaction-items').useSelfInteractionItemBatch(args[0], args[1], args[2] === true);
                    break;
                // 农场级放置道具：无需选地块，直接放到自己农场；撞同时存在上限时可先清理或自动重试。
                case 'useSelfFarmPlacementItem':
                    result = await require('../services/friend-interaction-items').useSelfFarmPlacementItem(args[0], args[1] === true, args[2] || {});
                    break;
                case 'cleanOwnFarmPlacementItems':
                    result = await require('../services/friend-interaction-items').cleanOwnFarmPlacementItems(args[0]);
                    break;
                // 密友（CloseFriendService）：读走 30s 缓存概览，写各自串行。
                case 'getCloseFriendOverview':
                    result = await require('../services/close-friend').getCloseFriendOverview({ force: args[0] === true });
                    break;
                case 'applyCloseFriend':
                    result = await require('../services/close-friend').applyCloseFriend(args[0], args[1]);
                    break;
                case 'acceptCloseFriend':
                    result = await require('../services/close-friend').acceptCloseFriend(args[0]);
                    break;
                case 'rejectCloseFriend':
                    result = await require('../services/close-friend').rejectCloseFriend(args[0]);
                    break;
                case 'dissolveCloseFriend':
                    result = await require('../services/close-friend').dissolveCloseFriend(args[0]);
                    break;
                case 'setCloseFriendRemark':
                    result = await require('../services/close-friend').setCloseFriendRemark(args[0], args[1]);
                    break;
                case 'claimCloseFriendReward':
                    result = await require('../services/close-friend').claimCloseFriendReward(args[0], args[1]);
                    break;
                case 'markCloseFriendInteractionsViewed':
                    result = await require('../services/close-friend').markInteractionsViewed(args[0]);
                    break;
                case 'markCloseFriendApplicationsViewed':
                    result = await require('../services/close-friend').markApplicationsViewed(args[0]);
                    break;
                case 'getCloseFriendOptions':
                    result = require('../config/closeFriendOptions').getCloseFriendOptions();
                    break;
                case 'doFriendOp':
                    result = await doFriendOperation(args[0], args[1], args[2] === true);
                    break;
                case 'delFriend':
                    result = await deleteFriend(args[0]);
                    break;
                case 'getSeeds':
                    result = await getAvailableSeeds(args[0] === true);
                    break;
                case 'purchaseSeed':
                    result = await purchaseSeed(args[0], args[1]);
                    break;
                case 'getBag':
                    result = await require('../services/warehouse').getBagDetail();
                    break;
                case 'getBagSeeds':
                    result = await require('../services/warehouse').getBagSeeds();
                    break;
                case 'getDiamondBalance':
                    result = await require('../services/pay').getDiamondBalance();
                    break;
                case 'useItem': {
                    const { useItem: _useItem } = require('../services/warehouse');
                    const itemId = Number(args[0]) || 0;
                    const count = Math.max(1, Number(args[1]) || 1);
                    const uid = Number(args[2]) || 0;
                    result = await _useItem(itemId, count, [], uid);
                    break;
                }
                case 'sellItems': {
                    const { sellItems: _sell } = require('../services/warehouse');
                    const sellList = Array.isArray(args[0]) ? args[0] : [];
                    result = await _sell(sellList.map((it: any) => ({
                        id: it.id,
                        count: it.count,
                        uid: it.uid || 0,
                        expire_time: it.expireTime ?? it.expire_time,
                    })));
                    break;
                }
                case 'setItemsLocked':
                    result = await require('../services/warehouse').setItemsLocked(args[0], args[1] === true);
                    break;
                case 'getDogSkillGiftStatus': {
                    const dogGifts = require('../services/dog-skill-gifts');
                    const info = await dogGifts.getDogInfo();
                    result = { pendingCount: dogGifts.getPendingGiftCount(info) };
                    break;
                }
                case 'claimDogSkillGifts':
                    result = await require('../services/dog-skill-gifts').checkAndClaimDogSkillGifts(undefined, true);
                    break;
                case 'getPetInfo':
                    result = await require('../services/pets').getPetInfo();
                    break;
                case 'getPetPurchaseOffers':
                    result = await require('../services/pets').getPetPurchaseOffers();
                    break;
                case 'purchasePet':
                    result = await require('../services/pets').purchasePet(args[0], args[1], args[2]);
                    break;
                case 'activateDog':
                    result = await require('../services/pets').activateDog(args[0]);
                    break;
                case 'deployDog':
                    result = await require('../services/pets').deployDog(args[0]);
                    break;
                case 'withdrawDog':
                    result = await require('../services/pets').withdrawDog();
                    break;
                case 'useDogFood':
                    result = await require('../services/pets').useDogFood(args[0], args[1], args[2]);
                    break;
                case 'getPetProtectLogs':
                    result = await require('../services/pets').getProtectLogs();
                    break;
                case 'setAutomation': {
                    const payload = args && args[0] ? args[0] : {};
                    applyRuntimeConfig({ automation: { [payload.key]: payload.value } }, true);
                    result = getAutomation();
                    break;
                }
                case 'doFarmOp':
                    result = await runFarmOperation(args[0], args[1], args[2] === true); // opType, optional targetLandId
                    break;
                case 'fertilizeOwnLand':
                    result = await fertilizeOwnLand(args[0], args[1]);
                    break;
                case 'fertilizeAllOwnLands':
                    result = await require('../services/farm').fertilizeAllOwnLands(args[0], args[1]);
                    break;
                case 'buyFertilizer': {
                    const fertilizerType = args[0] || 'organic';
                    const fertilizerCount = Number(args[1]) || 0;
                    result = await autoBuyFertilizer(true, fertilizerType, fertilizerCount, args[2] === true);
                    break;
                }
                case 'checkAndBuyFertilizer': {
                    const options = args[0] || {};
                    result = await checkAndBuyFertilizerBoth(options, args[1] === true);
                    break;
                }
                case 'getAnalytics': {
                    const { getPlantRankings } = require('../services/analytics');
                    result = getPlantRankings(args[0]); // sortBy
                    break;
                }
                case 'getDailyGiftOverview':
                    result = await getDailyGiftOverview(args[0] === true);
                    break;
                case 'getRanchActivityDirectorySnapshot':
                    result = await require('../services/activity-center').getRanchActivityDirectorySnapshot();
                    break;
                case 'getActivityDirectorySnapshot':
                    result = await require('../services/activity-center').getActivityDirectorySnapshot();
                    break;
                case 'getActivityCenterSnapshot':
                    result = await require('../services/activity-center').getActivityCenterSnapshot();
                    break;
                case 'getCurrentSeasonEvent':
                    result = await require('../services/activity-center').getCurrentSeasonEvent();
                    break;
                case 'getCurrentStellarActivity':
                    result = await require('../services/activity-center').getCurrentStellarActivity();
                    break;
                case 'getCurrentStarSandShop':
                    result = await require('../services/activity-center').getCurrentStarSandShop();
                    break;
                case 'getCurrentSolarTerms':
                    result = await require('../services/activity-center').getCurrentSolarTerms();
                    break;
                case 'getCurrentQixiActivity':
                    result = await require('../services/activity-center').getCurrentQixiActivity();
                    break;
                case 'getCurrentCharityRedFlowerActivity':
                    result = await require('../services/activity-center').getCurrentCharityRedFlowerActivity();
                    break;
                case 'getPetDiary':
                    result = await require('../services/activity-center').getPetDiary();
                    break;
                case 'operatePetDiary':
                    result = await require('../services/activity-center').operatePetDiary(args[0], args[1]);
                    break;
                case 'getPetDiaryRecords':
                    result = await require('../services/activity-center').getPetDiaryRecords(args[0]);
                    break;
                case 'getPetDiaryFriend':
                    result = await require('../services/activity-center').getPetDiaryFriend(args[0]);
                    break;
                case 'claimCharityRedFlowerSeeds':
                    result = await require('../services/activity-center').claimCharityRedFlowerSeeds();
                    break;
                case 'donateCharityRedFlowerLove':
                    result = await require('../services/activity-center').donateCharityRedFlowerLove();
                    break;
                case 'claimCharityRedFlowerDailyGift':
                    result = await require('../services/activity-center').claimCharityRedFlowerDailyGift();
                    break;
                case 'claimCharityRedFlowerProgressReward':
                    result = await require('../services/activity-center').claimCharityRedFlowerProgressReward(args[0]);
                    break;
                case 'getCurrentWeatherActivity':
                    result = await require('../services/activity-center').getCurrentWeatherActivity();
                    break;
                case 'buyWeatherBottle':
                    result = await require('../services/activity-center').buyWeatherBottle(args[0]);
                    break;
                case 'collectWeatherBottle':
                    result = await require('../services/activity-center').collectWeatherBottle(args[0]);
                    break;
                case 'lightWeatherResearch':
                    result = await require('../services/activity-center').lightWeatherResearch(args[0]);
                    break;
                case 'summonWeatherRain':
                    result = await require('../services/activity-center').summonWeatherRain();
                    break;
                case 'claimBattlePassRewards':
                    result = await require('../services/activity-center').claimBattlePassRewards();
                    break;
                case 'exchangeStarSandGoods':
                    result = await require('../services/activity-center').exchangeStarSandGoods(args[0], args[1]);
                    break;
                case 'lightConstellation':
                    result = await require('../services/activity-center').lightConstellation();
                    break;
                case 'claimSolarTerm':
                    result = await require('../services/activity-center').claimSolarTerm(String(args[0] || ''));
                    break;
                case 'getCurrentQingMeiActivity':
                    result = await require('../services/activity-center').getCurrentQingMeiActivity();
                    break;
                case 'claimQingMeiDailySeed':
                    result = await require('../services/activity-center').claimQingMeiDailySeed();
                    break;
                case 'purchaseQingMeiMallOffer':
                    result = await require('../services/activity-center').purchaseQingMeiMallOffer(args[0]);
                    break;
                case 'startQingMeiBrew':
                    result = await require('../services/activity-center').startQingMeiBrew(args[0]);
                    break;
                case 'continueQingMeiBrew':
                    result = await require('../services/activity-center').continueQingMeiBrew();
                    break;
                case 'settleQingMeiBrew':
                    result = await require('../services/activity-center').settleQingMeiBrew();
                    break;
                case 'getCurrentYishuHuanfuActivity':
                    result = await require('../services/activity-center').getCurrentYishuHuanfuActivity();
                    break;
                case 'queryYishuHuanfuCatalog':
                    result = await require('../services/activity-center').queryYishuHuanfuCatalog();
                    break;
                case 'queryYishuHuanfuRecords':
                    result = await require('../services/activity-center').queryYishuHuanfuRecords();
                    break;
                case 'claimYishuHuanfuCommission':
                    result = await require('../services/activity-center').claimYishuHuanfuCommission();
                    break;
                case 'claimYishuHuanfuSeeds':
                    result = await require('../services/activity-center').claimYishuHuanfuSeeds();
                    break;
                case 'sellYishuHuanfuSweetPotato':
                    result = await require('../services/activity-center').sellYishuHuanfuSweetPotato(args[0], args[1]);
                    break;
                case 'queryYishuHuanfuShop':
                    result = await require('../services/activity-center').queryYishuHuanfuShop(args[0]);
                    break;
                case 'scanYishuHuanfuFriendShops':
                    result = await require('../services/activity-center').scanYishuHuanfuFriendShops(args[0]);
                    break;
                case 'exchangeYishuHuanfuGoods':
                    result = await require('../services/activity-center').exchangeYishuHuanfuGoods(args[0], args[1]);
                    break;
                case 'refreshYishuHuanfuQuote':
                    result = await require('../services/activity-center').refreshYishuHuanfuQuote();
                    break;
                case 'shareYishuHuanfuShop':
                    result = await require('../services/activity-center').shareYishuHuanfuShop();
                    break;
                case 'importYishuHuanfuShareKey':
                    result = await require('../services/activity-center').importYishuHuanfuShareKey(args[0], args[1]);
                    break;
                case 'forgetYishuHuanfuShareKey':
                    result = await require('../services/activity-center').forgetYishuHuanfuShareKey(args[0]);
                    break;
                // 川蜀纪行 · 宠物旅行：服务层签名首参为 accountId 占位，worker 侧传 undefined。
                case 'getTravelActivity':
                    result = await require('../services/activity-center').getTravelActivity();
                    break;
                case 'getTravelMap':
                    result = await require('../services/activity-center').getTravelMap();
                    break;
                case 'getTravelDiaries':
                    result = await require('../services/activity-center').getTravelDiaries();
                    break;
                case 'getTravelPass':
                    result = await require('../services/activity-center').getTravelPass();
                    break;
                case 'getTravelCardHolders':
                    result = await require('../services/activity-center').getTravelCardHolders(args[0]);
                    break;
                case 'claimTravelPass':
                    result = await require('../services/activity-center').claimTravelPass();
                    break;
                case 'placeTravelItem':
                    result = await require('../services/activity-center').placeTravelItem(undefined, args[0]);
                    break;
                case 'sendTravelInvite':
                    result = await require('../services/activity-center').sendTravelInvite(undefined, args[0]);
                    break;
                case 'refuseTravelInvite':
                    result = await require('../services/activity-center').refuseTravelInvite(undefined, args[0]);
                    break;
                case 'claimTravelInitialItem':
                    result = await require('../services/activity-center').claimTravelInitialItem();
                    break;
                case 'claimTravelLetter':
                    result = await require('../services/activity-center').claimTravelLetter();
                    break;
                case 'claimTravelSettle':
                    result = await require('../services/activity-center').claimTravelSettle();
                    break;
                case 'buyTravelFood':
                    result = await require('../services/activity-center').buyTravelFood(undefined, args[0], args[1]);
                    break;
                case 'unlockTravelCard':
                    result = await require('../services/activity-center').unlockTravelCard(undefined, args[0]);
                    break;
                case 'withdrawTravelDog':
                    result = await require('../services/activity-center').withdrawTravelDog();
                    break;
                case 'deployTravelDog':
                    result = await require('../services/activity-center').deployTravelDog(undefined, args[0]);
                    break;
                // 明信片社交：行程/纪念只读，赠卡 / 求卡 / 收取 / 同意 / 谢绝 / 标已读
                case 'getTravelTrip':
                    result = await require('../services/activity-center').getTravelTrip();
                    break;
                case 'getTravelMemory':
                    result = await require('../services/activity-center').getTravelMemory();
                    break;
                case 'getTravelInvites':
                    result = await require('../services/activity-center').getTravelInvites();
                    break;
                case 'getTravelCardInbox':
                    result = await require('../services/activity-center').getTravelCardInbox();
                    break;
                case 'giftTravelCard':
                    result = await require('../services/activity-center').giftTravelCard(undefined, args[0], args[1]);
                    break;
                case 'requestTravelCard':
                    result = await require('../services/activity-center').requestTravelCard(undefined, args[0], args[1]);
                    break;
                case 'claimTravelCardGift':
                    result = await require('../services/activity-center').claimTravelCardGift(undefined, args[0]);
                    break;
                case 'agreeTravelCardRequest':
                    result = await require('../services/activity-center').agreeTravelCardRequest(undefined, args[0]);
                    break;
                case 'declineTravelCardRequest':
                    result = await require('../services/activity-center').declineTravelCardRequest(undefined, args[0]);
                    break;
                case 'markTravelCardsRead':
                    result = await require('../services/activity-center').markTravelCardsRead(undefined, args[0]);
                    break;
                case 'claimBookProgressReward':
                    result = await require('../services/activity-center').claimBookProgressReward(undefined, args[0]);
                    break;
                case 'claimQixiBridgeRewards':
                    result = await require('../services/activity-center').claimQixiBridgeRewards();
                    break;
                // 餐厅：独立玩法（全局场景 3），服务层不接 accountId，worker 直接转发。
                case 'getRestaurantActivity':
                    result = await require('../services/restaurant').getRestaurantActivity(msg.queueDeadline);
                    break;
                case 'getRestaurantRecipes':
                    result = await require('../services/restaurant').getRestaurantRecipes(msg.queueDeadline);
                    break;
                case 'getRestaurantStaff':
                    result = await require('../services/restaurant').getRestaurantStaff(msg.queueDeadline);
                    break;
                case 'getRestaurantBuild':
                    result = await require('../services/restaurant').getRestaurantBuild(msg.queueDeadline);
                    break;
                case 'getRestaurantAutomationSnapshot':
                    result = await require('../services/restaurant').getRestaurantAutomationSnapshot(args[0], msg.queueDeadline);
                    break;
                case 'getRestaurantCareer':
                    // 餐厅生涯（CareerInfoGet global_scene_id=3）要在餐厅场景内查询。
                    result = await require('../services/restaurant/transport').inScene(async () => (
                        require('../services/career').getRestaurantCareerInfo(getUserState().gid)
                    ), msg.queueDeadline ? { deadline: msg.queueDeadline } : undefined);
                    break;
                case 'probeRestaurantDailyShare':
                    // 只发一次 ReportShare(share_id=204) 确认 doc_id，不领奖
                    result = await require('../services/restaurant').probeDailyShare(args[0]);
                    break;
                case 'claimRestaurantDailyShare':
                    result = await require('../services/restaurant').claimDailyShare(args[0] === true);
                    break;
                case 'operateRestaurantAction':
                    // 统一动作入口：开业/试做/揭示配方/雇佣/装修保存/商城/活动领奖/拜访好友/已读标记
                    result = await require('../services/restaurant').operateRestaurantAction(args[0], args[1]);
                    break;
                case 'getRestaurantActivities':
                    result = await require('../services/restaurant').getRestaurantActivities(msg.queueDeadline);
                    break;
                case 'getRestaurantMall':
                    result = await require('../services/restaurant').getRestaurantMall(msg.queueDeadline);
                    break;
                case 'placeRestaurantOrders':
                    result = await require('../services/restaurant').placeRestaurantOrders(args[0]);
                    break;
                case 'processRestaurantOrders':
                    result = await require('../services/restaurant').processRestaurantOrders(args[0]);
                    break;
                case 'restockRestaurantDish':
                    result = await require('../services/restaurant').restockRestaurantDish(args[0], args[1]);
                    break;
                case 'replaceRestaurantDish':
                    result = await require('../services/restaurant').replaceRestaurantDish(args[0], args[1]);
                    break;
                case 'recycleRestaurantDish':
                    result = await require('../services/restaurant').recycleRestaurantDish(args[0], args[1], args[2]);
                    break;
                case 'researchRestaurantDish':
                    result = await require('../services/restaurant').researchRestaurantDish(args[0]);
                    break;
                case 'speedUpRestaurantResearch':
                    result = await require('../services/restaurant').speedUpRestaurantResearch(args[0], args[1]);
                    break;
                case 'autoListRestaurantDish':
                    result = await require('../services/restaurant').autoListRestaurantDish(args[0]);
                    break;
                case 'cleanRestaurantTrash':
                    result = await require('../services/restaurant').cleanRestaurantTrash();
                    break;
                case 'claimRestaurantWage':
                    result = await require('../services/restaurant').claimRestaurantWage(args[0]);
                    break;
                case 'claimRestaurantOffline':
                    result = await require('../services/restaurant').claimRestaurantOffline();
                    break;
                case 'getRestaurantStudy':
                    result = await require('../services/restaurant').getRestaurantStudy(msg.queueDeadline);
                    break;
                case 'getRestaurantFriends':
                    result = await require('../services/restaurant').getRestaurantFriends(args[0], msg.queueDeadline);
                    break;
                case 'getRestaurantStudyCandidates':
                    result = await require('../services/restaurant').getRestaurantStudyCandidates(args[0], args[1], msg.queueDeadline);
                    break;
                case 'getRestaurantTasks':
                    // 餐厅任务（global_scene_id=3）只含 500001+ / 600001+，不含农场主线
                    result = await require('../services/task').getRestaurantTaskSnapshot();
                    break;
                case 'claimRestaurantTasks':
                    result = await require('../services/task').claimRestaurantTasks(args[0] === true);
                    break;
                case 'dispatchRestaurantStudy':
                    result = await require('../services/restaurant').dispatchRestaurantStudy(args[0], args[1], args[2]);
                    break;
                case 'recallRestaurantStudy':
                    result = await require('../services/restaurant').recallRestaurantStudy(args[0]);
                    break;
                case 'payRestaurantStudyTuition':
                    result = await require('../services/restaurant').payRestaurantStudyTuition(args[0]);
                    break;
                case 'exposeRestaurantLearner':
                    result = await require('../services/restaurant').exposeRestaurantLearner(args[0], args[1], args[2]);
                    break;
                case 'giftQixiSachet':
                    result = await require('../services/activity-center').giftQixiSachet(args[0], args[1]);
                    break;
                case 'redeemGiftCode':
                    result = await require('../services/giftcode').redeemGiftCode(args[0]);
                    break;
                case 'exchangeWeatherCollectorBottle':
                    result = await require('../services/activity-center').exchangeWeatherCollectorBottle();
                    break;
                case 'getWeatherFriends':
                    result = await require('../services/activity-center').getWeatherFriends();
                    break;
                case 'scanWeatherFriends':
                    result = await require('../services/activity-center').scanWeatherFriends(args[0]);
                    break;
                case 'useWeatherCollectorBottle':
                    result = await require('../services/activity-center').useWeatherCollectorBottle(args[0]);
                    break;
                case 'useWeatherSummonBottle':
                    result = await require('../services/activity-center').useWeatherSummonBottle();
                    break;
                case 'useWeatherFrogBottle':
                    result = await require('../services/activity-center').useWeatherFrogBottle(args[0]);
                    break;
                case 'useWeatherCloudBottle':
                    result = await require('../services/activity-center').useWeatherCloudBottle(args[0], args[1]);
                    break;
                case 'advanceWeatherResearch':
                    result = await require('../services/activity-center').advanceWeatherResearch(args[0]);
                    break;
                case 'getAutumnActivity':
                    result = await require('../services/autumn-activities').getAutumnActivity(args[0]);
                    break;
                case 'getSnowWishState':
                    result = await require('../services/snow-wish').getSnowWishState();
                    break;
                case 'probeSnowWishDo':
                    result = await require('../services/snow-wish').probeSnowWishDo();
                    break;
                case 'operateSnowWishActivity':
                    result = await require('../services/snow-wish').operateSnowWishActivity(args[0], args[1]);
                    break;
                case 'getMugeActivity':
                    result = await require('../services/muge-activity').getMugeActivity();
                    break;
                case 'operateMugeActivity':
                    result = await require('../services/muge-activity').operateMugeActivity(args[0], args[1]);
                    break;
                case 'getMilkTeaActivity':
                    result = await require('../services/milk-tea').getMilkTeaActivity(args[0], args[1]);
                    break;
                case 'operateMilkTeaActivity':
                    result = await require('../services/milk-tea').operateMilkTeaActivity(args[0], args[1]);
                    break;
                case 'getShareRewardActivity':
                    result = await require('../services/share-reward-activity').getShareRewardActivity(args[0]);
                    break;
                case 'operateShareRewardActivity':
                    result = await require('../services/share-reward-activity').operateShareRewardActivity(args[0], args[1], args[2]);
                    break;
                case 'operateAutumnActivity':
                    result = await require('../services/autumn-activities').operateAutumnActivity(args[0], args[1], args[2]);
                    break;
                case 'getPropsShop':
                    result = await require('../services/commerce').getPropsShop();
                    break;
                case 'purchaseProps':
                    result = await require('../services/commerce').purchaseProps(args[0], args[1], args[2]);
                    break;
                case 'getMallCatalog':
                    result = await require('../services/commerce').getMallCatalog(args[0], args[1]);
                    break;
                case 'purchaseMallProduct':
                    result = await require('../services/commerce').purchaseMallProduct(args[0], args[1], args[2], args[3]);
                    break;
                case 'getMysteryShop':
                    result = await require('../services/commerce').getMysteryShop();
                    break;
                case 'purchaseMysteryOffer':
                    result = await require('../services/commerce').purchaseMysteryOffer(args[0]);
                    break;
                case 'getRareShop':
                    result = await require('../services/commerce').getRareShop();
                    break;
                case 'refreshRareShop':
                    result = await require('../services/commerce').refreshRareShop();
                    break;
                case 'purchaseRareShop':
                    result = await require('../services/commerce').purchaseRareShop(args[0], args[1], args[2]);
                    break;
                case 'getSchedulers':
                    result = getSchedulerRegistrySnapshot();
                    break;
                default:
                    error = 'Unknown method';
                }
            }, {
                skipGap: true,
                ...(RESTAURANT_READ_METHODS.has(method) ? { interactive: true, deadline: msg.queueDeadline } : {}),
            });
        }
    } catch (e: any) {
        error = {
            message: String(e?.message || e || 'Worker API error'),
            code: e?.code,
            errorMessage: e?.errorMessage ?? e?.error_message,
            name: String(e?.name || 'Error'),
        };
    }

    sendToMaster({ type: 'api_response', id, result, error });
}

async function getDailyGiftOverview(propagateErrors: boolean = false): Promise<any> {
    const auto = getAutomation() || {};
    const task = getTaskDailyStateLikeApp
        ? await getTaskDailyStateLikeApp(propagateErrors)
        : (getTaskClaimDailyState ? getTaskClaimDailyState() : { doneToday: false, lastClaimAt: 0 });
    const growthTask = getGrowthTaskStateLikeApp
        ? await getGrowthTaskStateLikeApp(propagateErrors)
        : { doneToday: false, completedCount: 0, totalCount: 0, tasks: [] };
    const email = getEmailDailyState ? getEmailDailyState() : { doneToday: false, lastCheckAt: 0 };
    const free = getFreeGiftDailyState ? getFreeGiftDailyState() : { doneToday: false, lastClaimAt: 0 };
    const share = getShareDailyState ? getShareDailyState() : { doneToday: false, lastClaimAt: 0 };
    const vip = getVipDailyState ? getVipDailyState() : { doneToday: false, lastClaimAt: 0 };
    const month = getMonthCardDailyState ? getMonthCardDailyState() : { doneToday: false, lastClaimAt: 0 };

    return {
        date: getSystemDateKey(),
        timeZone: CONFIG.timeZone,
        growth: {
            key: 'growth_task',
            label: '主线任务',
            // 与每日任务分开控制：growth_task 开关只管成长任务链（含客户端上报补齐）
            enabled: !!auto.growth_task,
            doneToday: !!growthTask.doneToday,
            completedCount: Number(growthTask.completedCount || 0),
            totalCount: Number(growthTask.totalCount || 0),
            currentTask: growthTask.currentTask || null,
            tasks: Array.isArray(growthTask.tasks) ? growthTask.tasks : [],
        },
        ranch: require('../services/ranch/daily').getOverview(!!auto.ranch_task, !!auto.ranch_share, !!auto.ranch_daily_benefit),
        gifts: [
            {
                key: 'task_claim',
                label: '每日任务',
                enabled: !!auto.task,
                doneToday: !!task.doneToday,
                lastAt: Number(task.lastClaimAt || 0),
                completedCount: Number(task.completedCount || 0),
                totalCount: Number(task.totalCount || 3),
            },
            // 以下功能默认启用，enabled 固定为 true
            {
                key: 'email_rewards',
                label: '邮箱奖励',
                enabled: true,
                doneToday: email.doneToday,
                lastAt: email.lastCheckAt,
                nextAt: email.nextCheckAt,
                scheduledHour: email.scheduledHour,
                result: email.result,
                lastError: email.lastError,
            },
            { key: 'mall_free_gifts', label: '商城免费礼包', enabled: true, doneToday: !!free.doneToday, lastAt: Number(free.lastClaimAt || 0) },
            {
                key: 'daily_share',
                label: '分享礼包',
                enabled: true,
                mode: 'auto_claim',
                doneToday: !!share.doneToday,
                checkedToday: !!share.checkedToday,
                checkStatus: String(share.checkStatus || 'unchecked'),
                canShare: typeof share.canShare === 'boolean' ? share.canShare : null,
                lastAt: Number(share.lastClaimAt || share.lastCheckAt || 0),
            },
            {
                key: 'vip_daily_gift',
                label: '会员礼包',
                enabled: true,
                doneToday: !!vip.doneToday,
                lastAt: Math.max(Number(vip.lastClaimAt || 0), Number(vip.lastCheckAt || 0)),
                isVip: typeof vip.isVip === 'boolean' ? vip.isVip : null,
                hasGift: typeof vip.hasGift === 'boolean' ? vip.hasGift : null,
                canClaim: typeof vip.canClaim === 'boolean' ? vip.canClaim : null,
                result: vip.result || '',
                lastError: vip.lastError || '',
            },
            {
                key: 'month_card_gift',
                label: '月卡礼包',
                enabled: true,
                doneToday: !!month.doneToday,
                lastAt: Number(month.lastClaimAt || month.lastCheckAt || 0),
                hasCard: Object.hasOwn(month, 'hasCard') ? !!month.hasCard : undefined,
                hasClaimable: Object.hasOwn(month, 'hasClaimable') ? !!month.hasClaimable : undefined,
                result: month.result || '',
            },
        ],
    };
}

function syncStatus(force: boolean = false): void {
    if (!process.send && !parentPort) return;

    const userState = getUserState();
    const ws = getWs();
    const connected = !!(loginReady && ws && ws.readyState === 1);

    let expProgress: any = null;
    const level = (userState.level ?? statusData.level ?? 0);
    const exp = (userState.exp ?? statusData.exp ?? 0);

    if (level > 0 && exp >= 0) {
        expProgress = getLevelExpProgress(level, exp);
    }

    const limits = require('../services/friend').getOperationLimits();
    const fullStats = require('../services/stats').getStats(statusData, userState, connected, limits);
    const nowMs = Date.now();
    const farmRemainMs = farmTaskRunning ? 0 : Math.max(0, Number(nextFarmRunAt || 0) - nowMs);
    const friendRemainMs = friendTaskRunning ? 0 : Math.max(0, Number(nextFriendRunAt || 0) - nowMs);
    const farmRemainSec = Math.max(0, Math.ceil(farmRemainMs / 1000));
    const friendRemainSec = Math.max(0, Math.ceil(friendRemainMs / 1000));
    const farmTotalMs = nextFarmTotalMs > 0 ? Math.max(farmRemainMs, nextFarmTotalMs) : Math.max(1000, farmRemainMs);
    const friendTotalMs = nextFriendTotalMs > 0 ? Math.max(friendRemainMs, nextFriendTotalMs) : Math.max(1000, friendRemainMs);
    const farmTotalSec = Math.max(1, Math.ceil(farmTotalMs / 1000));
    const friendTotalSec = Math.max(1, Math.ceil(friendTotalMs / 1000));
    const visitStrategy = require('../services/friend/visit-strategy');
    const friendQuiet = !!visitStrategy.inFriendQuietHours();
    const farmQuiet = !!visitStrategy.inFarmQuietHours();
    const auto = getAutomation();
    // 偷菜、帮助关掉以后好友班次仍然在跑（放虫放草、密友互动还挂在同一轮），
    // 但首页不该继续给一个「马上要检查」的倒计时——关闭态统一用 -1 下发，并带显式布尔。
    const friendOff = auto.friend === false;
    const helpOff = friendOff || auto.friend_help === false;
    const stealOff = friendOff || auto.friend_steal === false;
    // 牧场是独立的低频轮次（区间 [ranch_check_minutes, ranch_check_max_minutes] 内随机），
    // 牧场概览用它显示巡查倒计时。这里只做展示、任何异常都不能影响状态上报；
    // 兜底倒计时取区间下限（固定值），否则每次上报重新随机会让倒计时来回跳。
    let ranchRoutine: any = null;
    try { ranchRoutine = ranchAutomation.getRoutineState(); } catch { ranchRoutine = null; }
    const ranchNextCheckAt = Number(ranchRoutine?.nextCheckAt);
    const ranchIntervalSec = Math.max(60, ranchCheckIntervalMinutes({
        ranch_check_minutes: getAutomation().ranch_check_minutes,
        ranch_check_max_minutes: getAutomation().ranch_check_minutes,
    }) * 60);
    let ranchRemainSec: number | null;
    if (Number.isFinite(ranchNextCheckAt) && ranchNextCheckAt > 0) {
        // 真实排期：本轮起点 + 间隔，或动物关键时间点，按原值上报。
        ranchRemainSec = Math.max(0, Math.ceil((ranchNextCheckAt - nowMs) / 1000));
    } else if (ranchNextCheckAt === 0) {
        // 账号刚登录、首轮还没排期（resetSchedule 把 nextCheckAt 置 0）。
        // 用配置间隔算一个「本周期内下次巡查」的展示值，避免概览一直停在「待巡查」。
        // 用绝对时间取模对齐，服务端每 3 秒校准时数值连续，不会跳回整周期。
        ranchRemainSec = ranchIntervalSec - Math.floor((nowMs / 1000) % ranchIntervalSec);
    } else {
        // Infinity / NaN：本轮确实没有待办，交给前端显示「暂无待办」。
        ranchRemainSec = null;
    }
    // 餐厅巡查是随机区间的 setTimeout 链，排期时间戳在 restaurantNextCheckAt；
    // 0 表示当前没排期（未登录 / 开关全关 / 正在跑本轮），交给前端显示「未排期」。
    let restaurantRemainSec: number | null = null;
    try {
        if (restaurantNextCheckAt > 0) {
            restaurantRemainSec = Math.max(0, Math.ceil((restaurantNextCheckAt - nowMs) / 1000));
        }
    } catch {
        restaurantRemainSec = null;
    }
    fullStats.nextChecks = {
        farmRemainSec,
        farmRemainMs,
        farmTotalSec,
        farmTotalMs,
        farmNextRunAt: farmTaskRunning ? 0 : Number(nextFarmRunAt || 0),
        helpRemainSec: helpOff ? -1 : friendRemainSec,
        helpRemainMs: helpOff ? -1 : friendRemainMs,
        helpTotalSec: friendTotalSec,
        helpTotalMs: friendTotalMs,
        helpDisabled: helpOff,
        stealRemainSec: stealOff ? -1 : friendRemainSec,
        stealRemainMs: stealOff ? -1 : friendRemainMs,
        stealTotalSec: friendTotalSec,
        stealTotalMs: friendTotalMs,
        stealDisabled: stealOff,
        friendRemainSec,
        friendRemainMs,
        friendTotalSec,
        friendTotalMs,
        friendNextRunAt: friendTaskRunning ? 0 : Number(nextFriendRunAt || 0),
        farmQuiet,
        friendQuiet,
        helpQuiet: helpOff ? false : friendQuiet,
        stealQuiet: stealOff ? false : friendQuiet,
        ranchRemainSec,
        ranchIdle: !!ranchRoutine?.doneToday,
        restaurantRemainSec,
    };

    fullStats.automation = auto;
    fullStats.preferredSeed = getPreferredSeed();
    fullStats.levelProgress = expProgress;
    fullStats.levelForecast = require('../services/level-forecast').getLevelForecast(
        userState, expProgress, fullStats, fullStats.automation, farmQuiet,
    );
    fullStats.configRevision = appliedConfigRevision;
    const hash = JSON.stringify(fullStats);
    const now = Date.now();
    if (force || hash !== lastStatusHash || now - lastStatusSentAt > 8000) {
        lastStatusHash = hash;
        lastStatusSentAt = now;
        sendToMaster({ type: 'status_sync', data: fullStats });
    }
}
