export {};

/**
 * 餐厅通知补领调度（F-39，依据上游 39a7a279「统一通知领取调度并隔离账号消费」）。
 *
 * 为什么需要它：本仓没有上游的 auto-claim / round 分层，能被「通知」触发领取的地方原来只有
 * services/task.ts 的 onTaskInfoNotify —— 而它对餐厅通知（globalSceneId === 3）是直接 return 的，
 * 于是服务端推「有任务可领」只会被丢掉，要等下一次固定巡查（默认 10–20 分钟）才领。
 * 这里补上唯一入口：
 *
 *   networkEvents('taskInfoNotify', scene 3) ─→ 合并定时 ─→ 同账号互斥 + 60s 最小间隔 ─→ 补领轮
 *
 * 三条硬约束（F-39 验收口径）：
 *   1. 单一入口 + 同账号互斥：通知再多也只排一轮；补领轮整体跑在 automation-lock 的
 *      `restaurant.claim` 任务里，和整轮巡查（`restaurant`）、手动操作（`api:*`）共用一条队列，
 *      所以同一账号不会并发领。每账号一个 worker 进程，模块级状态天然只作用于本账号。
 *   2. 只领不花：flags 交给 auto.ts 的 claimsOnly 模式，只跑领取类动作（餐厅任务 / 每日分享 /
 *      离线收益 / 结算订单 / 清垃圾 / 领工资）；补货、雇佣、研发、上架、送花、偷学一律不碰。
 *   3. 省请求：两次补领至少隔 RESTAURANT_CLAIM_PASS_MIN_INTERVAL_MS（60s），任务通知几十秒一条时
 *      不会排成长队；开着的动作里没有需要餐厅快照的（只开餐厅任务领取就是这种情况），auto.ts
 *      会跳过那一轮读请求。
 *
 * 与上游的差异（有意为之）：上游还在 `activitiesChanged` 上排补领，用来领活跃度奖励；
 * 本仓没有任何自动化开关会领活跃度/开业/战令奖励，挂上去只会白发一轮读请求，因此不监听它。
 * 活跃度奖励留给面板手动操作。
 */
const { networkEvents } = require('../../utils/network');
const { log } = require('../../utils/utils');
const { RESTAURANT_SCENE } = require('./transport');
const {
    RESTAURANT_CLAIM_PASS_MIN_INTERVAL_MS,
    isRestaurantAutomationEnabled,
    restaurantTaskClaimEnabled,
} = require('./auto');

/** 任务通知后的合并窗口：一次操作往往连推两三条 TaskInfoNotify，攒一下只补领一轮。 */
const RESTAURANT_TASK_NOTIFY_DELAY_MS = 1000;

interface ClaimPassSummary { claims: number, failed: number, skipped?: string | null }

interface ClaimPassDeps {
    /** 跑一轮补领（auto.ts 的 claimsOnly 模式）。 */
    execute: (flags: Record<string, boolean>, options: { claimsOnly: true }) => Promise<{ claims: number, failed: number }>;
    /** 账号设置里的 automation 对象；默认取 models/store 的当前账号配置。 */
    getAutomation?: () => any;
    /** 账号是否已就绪（登录完成）。默认看 network 的 userState.gid。 */
    isReady?: () => boolean;
    /** 互斥执行；默认 automation-lock。 */
    runExclusive?: (name: string, fn: () => Promise<any>, options?: any) => Promise<any>;
    /** 请求班次包装；默认 request-context 的 background 班次（网关一忙就在队列里让路）。 */
    runInBackground?: (fn: () => Promise<any>) => Promise<any>;
    /** 网关是否空闲到可以跑后台任务；默认 low-priority-gate 的判定。 */
    isGatewayIdle?: () => boolean;
    now?: () => number;
    log?: (arg1: string, arg2: string, arg3?: any) => void;
}

/**
 * 通知里是否真的「有东西可领」。
 *
 * 判据与 task.ts 的 canClaim 同口径：已解锁、未领取、总进度 > 0 且进度已满。
 * 不满足就别排补领轮 —— 任务进度通知（比如「做了 3/10」）远多于可领取通知，
 * 每来一条都发一轮读请求等于把通知当成轮询用。
 */
function hasClaimableTaskNotify(taskInfo: any): boolean {
    const info = taskInfo && taskInfo.task_info ? taskInfo.task_info : taskInfo;
    if (!info) return false;
    const tasks: any[] = [].concat(
        Array.isArray(info.growth_tasks) ? info.growth_tasks : [],
        Array.isArray(info.daily_tasks) ? info.daily_tasks : [],
        Array.isArray(info.tasks) ? info.tasks : [],
    );
    return tasks.some((task: any) => {
        const total = Number(task && task.total_progress);
        if (!(total > 0)) return false;
        return task.is_unlocked === true && task.is_claimed !== true && Number(task.progress) >= total;
    });
}

/** 补领轮只带这些 flags（auto.ts 的 RESTAURANT_CLAIM_FLAG_KEYS）。 */
function claimPassFlags(automation: any = {}): Record<string, boolean> {
    return {
        claimTasks: restaurantTaskClaimEnabled(automation),
        dailyShare: automation.restaurant_auto_daily_share === true,
        claimOffline: automation.restaurant_auto_claim_offline === true,
        processOrders: automation.restaurant_auto_process_orders === true,
        cleanTrash: automation.restaurant_auto_clean_trash === true,
        claimWage: automation.restaurant_auto_claim_wage === true,
    };
}

function createRestaurantClaimPass(deps: ClaimPassDeps) {
    const now = deps.now || (() => Date.now());
    const writeLog = deps.log || log;
    const getAutomation = deps.getAutomation || (() => require('../../models/store').getAutomation());
    const isReady = deps.isReady || (() => Boolean((require('../../utils/network').getUserState() || {}).gid));
    const runExclusive = deps.runExclusive || ((name: string, fn: () => Promise<any>, options?: any) => (
        require('../automation-lock').runExclusiveAutomationTask(name, fn, options)
    ));
    const runInBackground = deps.runInBackground || ((fn: () => Promise<any>) => (
        require('../../utils/request-context').runWithRequestClass('background', fn)
    ));
    const isGatewayIdle = deps.isGatewayIdle || (() => {
        const { isGatewayIdleForLowPriority } = require('../../utils/low-priority-gate');
        const { getGatewayLoad } = require('../../utils/network');
        return isGatewayIdleForLowPriority(getGatewayLoad());
    });

    let installed = false;
    /** 补领轮互斥：本账号同一时刻只跑一轮，通知在轮次中到达时直接丢弃（下一次通知或固定巡查会补）。 */
    let running = false;
    let timer: any = null;
    let scheduledAt = Infinity;
    let lastPassAt = 0;

    function automationSnapshot(): any {
        try {
            return getAutomation() || {};
        } catch {
            return {};
        }
    }

    /** 有没有任何「领取类」开关开着；只开补货/研发这类「花」的动作时通知补领轮没有意义。 */
    function hasClaimWork(automation: any): boolean {
        if (!isRestaurantAutomationEnabled(automation)) return false;
        return Object.values(claimPassFlags(automation)).some(Boolean);
    }

    function nextRunAt(delayMs: number): number {
        const base = now() + Math.max(0, Number(delayMs) || 0);
        // 最小间隔只约束「已经补领过」之后：首次通知不该被 lastPassAt=0 的假值推迟。
        return lastPassAt ? Math.max(base, lastPassAt + RESTAURANT_CLAIM_PASS_MIN_INTERVAL_MS) : base;
    }

    /**
     * 排一轮补领。
     *
     * 多条通知指向同一轮：取「最早的那个时间点」。已经排得更早时保持不动（不往后推），
     * 后来的通知只会把它提前、不会把它推后 —— 否则任务通知几十秒一条就能让补领永远排不上。
     *
     * @returns 时间点是否被改动（false = 已有一次更早或同期的补领在等）。
     */
    function schedule(delayMs: number = RESTAURANT_TASK_NOTIFY_DELAY_MS): boolean {
        if (running) return false;
        if (!isReady()) return false;
        if (!hasClaimWork(automationSnapshot())) return false;
        const at = nextRunAt(delayMs);
        const target = Number.isFinite(scheduledAt) ? Math.min(scheduledAt, at) : at;
        if (timer && target === scheduledAt) return false;
        if (timer) clearTimeout(timer);
        scheduledAt = target;
        timer = setTimeout(() => {
            timer = null;
            scheduledAt = Infinity;
            runPass().catch(() => null);
        }, Math.max(0, target - now()));
        // 定时器不该把进程钉死（与 scheduler 里其它补领定时器同口径）。
        if (timer && typeof timer.unref === 'function') timer.unref();
        return true;
    }

    /** 跑一轮通知补领。可被面板/测试直接调用（跳过节流，但仍受互斥与开关约束）。 */
    async function runPass(): Promise<ClaimPassSummary> {
        if (running) return { claims: 0, failed: 0, skipped: 'running' };
        if (!isReady()) return { claims: 0, failed: 0, skipped: 'not-ready' };
        const automation = automationSnapshot();
        const flags = claimPassFlags(automation);
        if (!Object.values(flags).some(Boolean)) return { claims: 0, failed: 0, skipped: 'disabled' };
        if (!isGatewayIdle()) {
            writeLog('餐厅', '通知补领遇到网关繁忙，本轮不补领（等下一次通知或固定巡查）', {
                module: 'restaurant', event: '餐厅通知补领', result: 'skip', reason: 'gateway-busy',
            });
            return { claims: 0, failed: 0, skipped: 'gateway-busy' };
        }
        running = true;
        try {
            const summary = await runExclusive(
                'restaurant.claim',
                () => runInBackground(() => deps.execute(flags, { claimsOnly: true })),
                { detached: true },
            ) || { claims: 0, failed: 0 };
            lastPassAt = now();
            const claims = Number(summary.claims) || 0;
            const failed = Number(summary.failed) || 0;
            if (claims || failed) {
                writeLog('餐厅', `通知补领完成：领取 ${claims} 项${failed ? `，失败 ${failed} 项` : ''}`, {
                    module: 'restaurant', event: '餐厅通知补领', result: failed ? 'fail' : 'ok', claims, failed,
                });
            }
            return { claims, failed, skipped: null };
        } catch (error: any) {
            // 网关让路在 auto.ts 里已经记成 skip 并计入本轮结果；走到这里说明是排队超时之类的调度层错误。
            writeLog('餐厅', `通知补领失败：${(error && error.message) || error}`, {
                module: 'restaurant', event: '餐厅通知补领', result: 'fail',
            });
            lastPassAt = now();
            return { claims: 0, failed: 1, skipped: 'error' };
        } finally {
            running = false;
        }
    }

    function onTaskInfoNotify(taskInfo: any, context: any): void {
        if (Number(context && context.globalSceneId) !== RESTAURANT_SCENE) return;
        if (!hasClaimableTaskNotify(taskInfo)) return;
        schedule(RESTAURANT_TASK_NOTIFY_DELAY_MS);
    }

    /** 安装监听（幂等）。 */
    function install(): void {
        if (installed) return;
        installed = true;
        networkEvents.on('taskInfoNotify', onTaskInfoNotify);
    }

    /** 卸载监听并清掉待跑定时器（关机/换账号/测试用）。 */
    function cleanup(): void {
        if (installed) networkEvents.off('taskInfoNotify', onTaskInfoNotify);
        installed = false;
        if (timer) clearTimeout(timer);
        timer = null;
        scheduledAt = Infinity;
    }

    return {
        install,
        cleanup,
        schedule,
        runPass,
        hasClaimWork,
        /** 已排定的补领时间点（Infinity 表示没排），测试与日志用。 */
        nextRunAt: () => scheduledAt,
        lastPassAt: () => lastPassAt,
    };
}

/**
 * 默认执行器：懒建一个「只干领取」的餐厅自动化实例。
 *
 * 不复用 worker.ts 里那个实例：那个实例的依赖包含雇佣/送花/偷学等本模块永远不会触发的能力，
 * 而且它的 `running` 互斥是「整轮巡查」语义。补领轮用独立实例 + automation-lock 的
 * `restaurant.claim` 任务，同样与整轮巡查互斥，但依赖面小得多。
 */
function createDefaultClaimExecute(): ClaimPassDeps['execute'] {
    let instance: any = null;
    return (flags, options) => {
        if (!instance) {
            const { createRestaurantAutomation } = require('./auto');
            // 懒加载：本模块由 index.ts 在文件末尾安装，运行时 index 一定已就绪，不会踩循环依赖。
            const restaurant = require('./index');
            const { claimRestaurantTasks } = require('../task');
            instance = createRestaurantAutomation({
                getSnapshot: (snapshotOptions?: any) => restaurant.getRestaurantAutomationSnapshot(snapshotOptions),
                placeOrders: restaurant.placeRestaurantOrders,
                processOrders: restaurant.processRestaurantOrders,
                restockAll: () => restaurant.restockRestaurantDish(undefined, true),
                cleanTrash: restaurant.cleanRestaurantTrash,
                claimWage: () => restaurant.claimRestaurantWage(undefined),
                claimOffline: restaurant.claimRestaurantOffline,
                dailyShareState: () => restaurant.getDailyShareState(),
                claimDailyShare: (force?: boolean) => restaurant.claimDailyShare(force),
                claimTasks: () => claimRestaurantTasks(),
                log,
            });
        }
        return instance.run(flags, options);
    };
}

/** 生产实例：由 services/restaurant/index.ts 在模块末尾安装（一处安装，全仓只有一个入口）。 */
const restaurantClaimPass = createRestaurantClaimPass({ execute: createDefaultClaimExecute() });

module.exports = {
    RESTAURANT_TASK_NOTIFY_DELAY_MS,
    RESTAURANT_CLAIM_PASS_MIN_INTERVAL_MS,
    hasClaimableTaskNotify,
    claimPassFlags,
    createRestaurantClaimPass,
    installRestaurantClaimPass: () => restaurantClaimPass.install(),
    cleanupRestaurantClaimPass: () => restaurantClaimPass.cleanup(),
    scheduleRestaurantClaimPass: (delayMs?: number) => restaurantClaimPass.schedule(delayMs),
    runRestaurantClaimPass: () => restaurantClaimPass.runPass(),
    restaurantClaimPassNextRunAt: () => restaurantClaimPass.nextRunAt(),
    restaurantClaimPassLastAt: () => restaurantClaimPass.lastPassAt(),
};
