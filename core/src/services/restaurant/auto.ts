export {};

/**
 * 餐厅自动任务（常驻玩法，2026-12-28 上线）。
 *
 * 一轮做五件事，彼此独立、失败不重试；每个动作执行前先用快照判断「有没有必要」，
 * 没必要就记一条跳过日志（同一天同一动作只记一次），不发无意义的 RPC：
 *   1. 领离线收益（没有独立领取 RPC，靠 ProcessOrders 带 timestamp 触发入账）
 *   2. 结算到点订单（ProcessOrders 是唯一真正落金币/经验的入口）
 *   3. 全部补货（RestockDish all=true）—— 所有已上架槽位都满仓就跳过
 *   4. 清垃圾（CleanTrash，拿奖励）
 *   5. 领工资（ClaimWage，employment_ids 空表示领全部可领）—— 没有可领工资就跳过
 *
 * 注意：不再模拟顾客落座（「招待顾客」/ auto seat 已下线）。餐厅收益走离线结算：
 * 服务端按营业预测在离线期间自动卖菜，回归时在 GetRestaurant.offline_settlement 给出结算。
 *
 * 巡查间隔是随机区间：每轮结束在 [restaurant_check_minutes, restaurant_check_max_minutes]
 * 内随机取下一次间隔（分钟），由 worker.ts 的定时器重排实现，见 config/restaurant-automation.ts。
 *
 * 全部开关默认关闭：餐厅是真实经济玩法，金币/经验/工资都进账号资产，让用户自己开。
 */
const {
    restaurantCheckIntervalMinutes,
    restaurantCheckIntervalMs,
    STUDY_FAST_SCAN_BUDGET_MS,
} = require('../../config/restaurant-automation');
const { isGatewayYieldError } = require('../../utils/low-priority-gate');

const RESTAURANT_AUTOMATION_KEYS = [
    'restaurant_auto_daily_share',
    'restaurant_auto_claim_offline',
    'restaurant_auto_process_orders',
    'restaurant_auto_restock',
    'restaurant_auto_clean_trash',
    'restaurant_auto_gift_decor',
    'restaurant_auto_claim_wage',
    'restaurant_auto_research',
    'restaurant_auto_list_dish',
    'restaurant_auto_select_dish',
    'restaurant_auto_study_recall',
    'restaurant_auto_study_tuition',
    'restaurant_auto_study_expose',
    'restaurant_auto_study_dispatch',
    'restaurant_auto_study_fast',
    'restaurant_auto_hire',
] as const;

/** 首跑延后 240 秒，避开登录后农场主循环与其它活动首轮同步。 */
const RESTAURANT_FIRST_RUN_DELAY_MS = 240 * 1000;
/** 步骤之间留间隔，避免同一连接连发多个 RPC 被服务端限流。 */
const RESTAURANT_STEP_SPACER_MS = 900;

/**
 * 领取类动作（F-39）：只「拿」，不「花」。
 * 通知补领轮只跑这几步 —— 补货/雇佣/研发/送花/偷学要么花金币或道具、要么改经营状态，通知轮一律不碰。
 */
const RESTAURANT_CLAIM_FLAG_KEYS = [
    'claimTasks', 'dailyShare', 'claimOffline', 'processOrders', 'cleanTrash', 'claimWage',
] as const;

/**
 * 这些动作要靠餐厅快照判断「要不要做」。
 * 只跑领取时若开着的动作一个都不在这里（比如只领餐厅任务），就不必为一次通知多发一轮读请求。
 */
const RESTAURANT_SNAPSHOT_FLAG_KEYS = [
    'claimOffline', 'processOrders', 'cleanTrash', 'claimWage',
    'restock', 'giftDecor', 'hire', 'research', 'listDish', 'selectDish',
    'studyRecall', 'studyTuition', 'studyExpose', 'studyDispatch', 'studyFast',
] as const;

/**
 * 两次通知补领之间的最小间隔（毫秒）：服务端刚推过的数据没必要立刻重读，
 * 也避免任务通知几十秒一条时把补领排成一条长队（上游 39a7a279 的 CLAIM_PASS_MIN_INTERVAL_MS 同口径）。
 */
const RESTAURANT_CLAIM_PASS_MIN_INTERVAL_MS = 60 * 1000;

interface RunOptions { claimsOnly?: boolean }

/** 本轮结果：领取到的条目数 + 业务失败数（网关让路不算失败）。 */
interface RunSummary { claims: number, failed: number }

function isRestaurantAutomationEnabled(automation: any = {}): boolean {
    return RESTAURANT_AUTOMATION_KEYS.some(key => automation[key] === true);
}

function restaurantAutoConfigChanged(prev: any = {}, next: any = {}): boolean {
    // 只认开关：改巡查区间由 startRestaurantTimer 重排定时器生效，不该顺带触发一次立即执行。
    return RESTAURANT_AUTOMATION_KEYS.some(key => prev[key] !== next[key]);
}

/**
 * 餐厅任务领取是否开启（F-39）。
 *
 * 这两个开关（restaurant_auto_task_growth / restaurant_auto_task_daily）不在这 16 个巡查开关里，
 * 因为它们由 services/task.ts 的 claimRestaurantTasks 自己判断，只用来决定通知补领轮要不要带上
 * 「领取餐厅任务」这一步 —— 两个都关时通知补领轮根本不该发 TaskInfo 读请求。
 */
function restaurantTaskClaimEnabled(automation: any = {}): boolean {
    return automation.restaurant_auto_task_growth === true || automation.restaurant_auto_task_daily === true;
}

/** 偷学类开关（都是真实经济/社交动作，默认全关）。注意这里用的是 run() 的 flags 键名，不是 settings 键名。 */
const RESTAURANT_STUDY_FLAG_KEYS = ['studyRecall', 'studyTuition', 'studyExpose', 'studyDispatch', 'studyFast'] as const;

function createRestaurantAutomation(deps: {
    getSnapshot: (options?: { study?: boolean, research?: boolean, hire?: boolean }) => Promise<any>;
    processOrders: () => Promise<any>;
    restockAll: () => Promise<any>;
    cleanTrash: () => Promise<any>;
    claimWage: () => Promise<any>;
    /**
     * 自动雇佣（F-23，实现在 ./auto-staff.ts）：按岗位配额 + 候选人特长品阶挑最优的一单，
     * 单轮最多雇 HIRE_MAX_ROUNDS_PER_TICK 个。模块自己处理「没岗位 / 钱不够 / 没候选人」，
     * 只回 { changed, detail }，不抛错。
     */
    autoHire?: (snapshot: any) => Promise<{ changed: boolean, detail: string }>;
    claimOffline: () => Promise<any>;
    /**
     * 餐厅任务领取（F-39，实现在 ../task.ts 的 claimRestaurantTasks）：只碰 500001+/600001+ 两个 id 段，
     * 开关是 restaurant_auto_task_growth / restaurant_auto_task_daily。
     * 通知补领轮最先跑它 —— 这条腿只要任务列表，不需要餐厅快照。
     */
    claimTasks?: () => Promise<{ growth?: number, daily?: number, skipped?: boolean }>;
    /** 每日分享状态（share_id=204 的本地缓存快照，不发 RPC）。缺省时按「未知 → 照常尝试」处理。 */
    dailyShareState?: () => any;
    /** 自动领餐厅每日分享礼包（80041:1 外卖道具）；已分享过会先补 ReportShare。 */
    claimDailyShare?: (force?: boolean) => Promise<any>;
    /**
     * 给显式配置的好友送餐厅装饰花（F-24，实现在 ./auto-social.ts）。
     * 模块内部自己处理「没配好友 / 背包没花 / 本周亲密度满了」这些跳过条件，
     * 只回 { changed, detail }，不抛错也不在这里判断目标。
     */
    giftDecor?: (snapshot: any) => Promise<{ changed: boolean, detail: string }>;
    /** 自动研发：快照里的可研发列表逐个开研（不满足条件会 skipped，不再发包；服务端要求先试配时自动揭示配方 + 试配）。 */
    researchDish?: (dishId: string) => Promise<any>;
    /** 自动上架：把已学会但未上架的菜摆到同类型槽位（空槽优先，否则只替换更弱的菜）。 */
    listDish?: (dishId?: string) => Promise<any>;
    /**
     * 策略换菜（二期）：按选菜策略（level/exp/profit/preferred）每轮对主餐、配餐各换一个
     * 售价最低的槽；库存护栏下旧菜没售完时只登记等待、不换。策略参数由调用方随 run 的 flags 传入。
     */
    selectDish?: (options?: { strategy?: string, fallbackStrategy?: string, mainDish?: number, sideDish?: number }) => Promise<any>;
    /** 关闭策略换菜时清掉「等旧菜售完」登记，恢复自动补货。 */
    clearSelectWaiting?: () => void;
    recallStudy?: (dispatchId: string) => Promise<any>;
    payStudyTuition?: (dispatchId: string) => Promise<any>;
    exposeLearner?: (hostGid: string, learnerGid: string, dispatchId: string) => Promise<any>;
    /** 自动派学；fast=true 为极速偷师（跨好友择优），myLevel 是自家餐厅等级（命中即派）。 */
    dispatchStudy?: (options?: { fast?: boolean, deadline?: number, myLevel?: number }) => Promise<any>;
    /** 极速偷师的准点唤醒：学完（或召回了）之后请调度侧在指定时间再跑一轮（F-22）。 */
    scheduleStudyWake?: (endAtMs: number) => void;
    log: (module: string, message: string, meta?: any) => void;
    sleep?: (ms: number) => Promise<void>;
}) {
    const {
        getSnapshot, restockAll, cleanTrash, claimWage, claimOffline, processOrders,
        researchDish, listDish, selectDish, clearSelectWaiting, recallStudy, payStudyTuition, exposeLearner, dispatchStudy, log,
        dailyShareState, claimDailyShare, giftDecor, scheduleStudyWake, autoHire, claimTasks,
    } = deps;
    const sleep = deps.sleep || ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)));
    /** 同一原因一天只记一次日志，避免每轮刷屏。 */
    const skipLoggedOn = new Map<string, string>();
    let running = false;
    /** 本轮领取条目数与业务失败数（让路不计失败），see RunSummary。 */
    let claims = 0;
    let failed = 0;
    /** 本轮汇总计数与失败步骤摘要（汇总日志标明失败步骤，上游 3cddaded）。 */
    let completedSteps = 0;
    let skippedSteps = 0;
    let failedDetails: string[] = [];
    const summary = (): RunSummary => ({ claims, failed });

    function failedStepBrief(label: string, cause: any): string {
        const text = String(cause?.message || cause || '').replace(/\s+/g, ' ').trim();
        const numericCode = Number(cause?.code);
        const code = Number.isSafeInteger(numericCode) && numericCode > 0
            ? String(numericCode)
            : text.match(/\bcode=(\d+)\b/)?.[1];
        if (code) return `${label} code=${code}`;
        if (!text) return label;
        return `${label}：${text.length > 24 ? `${text.slice(0, 24)}…` : text}`;
    }

    function todayKey(): string {
        // 用本地日期：toISOString() 是 UTC，「一天只记一次」会在北京时间 08:00 提前翻页。
        const now = new Date();
        const pad = (value: number) => String(value).padStart(2, '0');
        return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    }

    function skip(action: string, text: string): void {
        skippedSteps += 1;
        const key = `${todayKey()}:${action}`;
        if (skipLoggedOn.get(action) === key) return;
        skipLoggedOn.set(action, key);
        log('餐厅', `餐厅自动跳过 ${action}: ${text}`, {
            module: 'restaurant', event: '餐厅自动', result: 'skip', action,
        });
    }

    function done(action: string, text: string, meta: any = {}): void {
        completedSteps += 1;
        log('餐厅', `餐厅自动 ${action} ${text}`, {
            module: 'restaurant', event: '餐厅自动', result: 'ok', action, ...meta,
        });
    }

    // 网关让路（队列里让位、连接断开等）不是业务失败：这一轮到此为止，剩下的活留给下一轮，
    // 别在一条已经没余量的单连接上继续打请求（上游 72e8c207 同口径）。
    let yielded = false;

    async function step(action: string, fn: () => Promise<any>): Promise<boolean> {
        if (yielded) return false;
        try {
            await fn();
            return true;
        } catch (error: any) {
            if (isGatewayYieldError(error)) {
                yielded = true;
                log('餐厅', `餐厅自动 ${action} 网关繁忙，本轮让路：${error?.message || error}`, {
                    module: 'restaurant', event: '餐厅自动', result: 'skip', action, reason: 'gateway-busy',
                });
                return false;
            }
            failed += 1;
            failedDetails.push(failedStepBrief(action, error));
            log('餐厅', `餐厅自动 ${action} 失败：${error?.message || error}`, {
                module: 'restaurant', event: '餐厅自动', result: 'fail', action,
            });
            return false;
        }
    }

    /**
     * 跑一轮餐厅自动化。
     *
     * @param rawFlags 本轮要跑的动作（settings 开关映射后的 flags 键名）。
     * @param options options.claimsOnly 为通知补领模式（F-39）：只跑 RESTAURANT_CLAIM_FLAG_KEYS 里的
     *   领取类动作，购买/补货/雇佣/研发/送花/偷学一律跳过；只领任务这类不需要快照的补领还会省掉那一轮读请求。
     */
    async function run(rawFlags: Record<string, any>, options: RunOptions = {}): Promise<RunSummary> {
        if (running) return summary();
        const claimsOnly = options.claimsOnly === true;
        // 补领轮只保留领取类 flag：调用方就算把整张开关表丢进来，也不会漏出补货/雇佣/研发这类动作。
        const flags: Record<string, any> = claimsOnly
            ? Object.fromEntries(RESTAURANT_CLAIM_FLAG_KEYS
                .filter(key => rawFlags[key] === true)
                .map(key => [key, true]))
            : rawFlags;
        const active = Object.keys(flags).filter(key => flags[key] === true);
        if (!active.length) return summary();
        const studyEnabled = !claimsOnly && RESTAURANT_STUDY_FLAG_KEYS.some(key => flags[key] === true);
        // 自动上架/策略换菜也依赖快照里的菜谱数据（learned 但未上架的清单），所以跟研发共用 research 快照选项。
        const researchEnabled = !claimsOnly && (flags.research === true || flags.listDish === true || flags.selectDish === true);
        const needSnapshot = RESTAURANT_SNAPSHOT_FLAG_KEYS.some(key => flags[key] === true);
        const snapshotOptions: { study?: boolean, research?: boolean, hire?: boolean } = {};
        if (studyEnabled) snapshotOptions.study = true;
        if (researchEnabled) snapshotOptions.research = true;
        // 自动雇佣要用快照里的美食金币预算（快照读背包）；开了雇佣才让快照顺手读。
        if (!claimsOnly && flags.hire === true) snapshotOptions.hire = true;
        claims = 0;
        failed = 0;
        completedSteps = 0;
        skippedSteps = 0;
        failedDetails = [];
        running = true;
        try {
            let snapshot: any = null;
            if (needSnapshot) {
                snapshot = await getSnapshot(Object.keys(snapshotOptions).length ? snapshotOptions : undefined).catch((error: any) => {
                    if (isGatewayYieldError(error)) {
                        yielded = true;
                        log('餐厅', `餐厅自动读取快照网关繁忙，本轮让路：${error?.message || error}`, {
                            module: 'restaurant', event: '餐厅自动', result: 'skip', action: 'snapshot', reason: 'gateway-busy',
                        });
                        return null;
                    }
                    failed += 1;
                    log('餐厅', `餐厅自动读取快照失败：${error?.message || error}`, {
                        module: 'restaurant', event: '餐厅自动', result: 'fail', action: 'snapshot',
                    });
                    return null;
                });
                if (!snapshot) return summary();
                if (!snapshot.created) {
                    skip('未开业', '当前账号还没开餐厅');
                    return summary();
                }
            }

            let ordersHandled = false;

            // ---------- 每日分享 ----------
            // ShareService 是全局服务、不切场景，第一件事就做掉：它跟餐厅场景数据无关，
            // 就算后面的步骤失败也不该连带把每天一次的礼包丢掉。
            // 失败只记日志（step 已兜住），绝不阻断后续步骤。
            if (flags.dailyShare && claimDailyShare) {
                let state: any = null;
                try {
                    state = dailyShareState ? dailyShareState() : null;
                } catch {
                    // 读本地缓存失败不该影响领奖，按未知处理
                    state = null;
                }
                if (state && state.claimed === true) {
                    skip('每日分享', '今日餐厅分享礼包已领取');
                } else {
                    let result: any = null;
                    if (await step('每日分享', async () => { result = await claimDailyShare(); })) {
                        if (result?.skipped) {
                            skip('每日分享', result.reason || '今日已经分享过');
                        } else {
                            const rewards = Array.isArray(result?.rewards) ? result.rewards : [];
                            const text = rewards
                                .map((item: any) => `${item.name || item.id}×${item.count}`)
                                .join('、');
                            done('每日分享', text || '完成', { reported: result?.reported === true });
                            claims += 1;
                        }
                        await sleep(RESTAURANT_STEP_SPACER_MS);
                    }
                }
            }

            // ---------- 餐厅任务（F-39） ----------
            // 任务领取的实现在 services/task.ts（成长 500001+ / 每日 600001+，开关 restaurant_auto_task_growth /
            // restaurant_auto_task_daily）。它是通知补领的唯一触发者：服务器推「有任务可领」时先领它，
            // 而且这条腿只要任务列表、不需要餐厅快照，所以排在快照依赖步骤之前。
            if (flags.claimTasks && claimTasks) {
                let result: any = null;
                if (await step('领取餐厅任务', async () => { result = await claimTasks(); })) {
                    const growth = Number(result?.growth) || 0;
                    const daily = Number(result?.daily) || 0;
                    const count = growth + daily;
                    if (result?.skipped) {
                        skip('领取餐厅任务', '餐厅任务自动领取开关未开启');
                    } else if (count > 0) {
                        done('领取餐厅任务', `${count} 项（成长 ${growth} / 每日 ${daily}）`);
                        claims += count;
                    } else {
                        skip('领取餐厅任务', '没有可领取的餐厅任务');
                    }
                }
            }

            // 剩下的领取步骤（离线收益 / 结算 / 清垃圾 / 工资）都要靠快照判断要不要发请求。
            if (!snapshot) return summary();

            if (flags.claimOffline && snapshot.hasOfflineSettlement) {
                if (await step('领离线收益', claimOffline)) {
                    done('领离线收益', '完成');
                    claims += 1;
                    // 离线收益走 ProcessOrders 入账，顺带把到点订单一起结了
                    ordersHandled = true;
                }
                await sleep(RESTAURANT_STEP_SPACER_MS);
            }

            // 顾客模拟已下线（方案 A：只靠离线结算，不再上报 PlaceOrder 落座）。
            if (flags.processOrders && !ordersHandled) {
                if (Number(snapshot.readyOrderCount) > 0) {
                    if (await step('结算订单', processOrders)) done('结算订单', `${snapshot.readyOrderCount} 单`);
                    claims += 1;
                    await sleep(RESTAURANT_STEP_SPACER_MS);
                } else {
                    skip('结算订单', '没有到点订单');
                }
            }

            if (flags.restock) {
                // restockSlotCount 由快照按补货阈值算好；老快照没有这个字段时按「需要补货」处理，不做静默跳过。
                const needRestock = snapshot.restockSlotCount;
                if (needRestock === undefined || Number(needRestock) > 0) {
                    if (await step('全部补货', restockAll)) {
                        done('全部补货', needRestock === undefined ? '完成' : `${needRestock} 个槽位`);
                    }
                    await sleep(RESTAURANT_STEP_SPACER_MS);
                } else {
                    // 阈值生效后「不用补」有两种原因（满仓 / 都还没降到阈值），日志必须能区分，
                    // 所以把生效阈值和每个槽位的库存百分比都写出来（skip 一天只记一次，不刷屏）。
                    const threshold = Number(snapshot.restockThresholdPercent) || 0;
                    const fills = Array.isArray(snapshot.dishSlotFills) ? snapshot.dishSlotFills : [];
                    const detail = fills
                        .map((slot: any) => `${slot.name || slot.slotId} ${slot.percent == null ? '?' : slot.percent}%(${slot.remaining}/${slot.capacity})${slot.paused ? '·等售完换菜' : ''}`)
                        .join('、');
                    const hasPaused = fills.some((slot: any) => slot.paused === true);
                    skip('全部补货', threshold > 0
                        ? `没有槽位降到补货阈值 ${threshold}% 以下${detail ? `：${detail}` : ''}`
                        : hasPaused
                            ? `其余槽位都已满仓，等售完换菜的槽位不补货${detail ? `：${detail}` : ''}`
                            : `所有槽位都已满仓${detail ? `：${detail}` : ''}`);
                }
            }

            if (flags.cleanTrash) {
                if (Number(snapshot.trashCount) > 0) {
                    if (await step('清垃圾', cleanTrash)) done('清垃圾', `${snapshot.trashCount} 个`);
                    claims += 1;
                    await sleep(RESTAURANT_STEP_SPACER_MS);
                } else {
                    skip('清垃圾', '没有垃圾');
                }
            }

            // ---------- 送花（社交线，F-24） ----------
            // 目标只来自用户显式配置的 gid（restaurant_decor_gift_gids），模块自己负责查背包、
            // 查每周亲密度余量、每轮最多送 3 束；这里只关心「这一轮有没有真的送出去」。
            // 「未配置好友 / 背包没花」这类常态也走 skip（一天只记一次，不刷屏）。
            if (flags.giftDecor && giftDecor) {
                let giftResult: any = null;
                if (await step('送花给好友', async () => { giftResult = await giftDecor(snapshot); })) {
                    if (giftResult?.changed) done('送花给好友', giftResult.detail);
                    else skip('送花给好友', giftResult?.detail || '本轮未送出');
                }
                await sleep(RESTAURANT_STEP_SPACER_MS);
            }

            if (flags.claimWage) {
                if (Number(snapshot.staffCount) <= 0) {
                    // 没有雇员时不禁用自动雇佣：自动雇佣本身就是为了招到第一个雇员。
                    skip('领工资', '没有雇员');
                } else {
                    // unclaimedWage 为 null/undefined 表示快照拿不到工资概览，按「可领」照常尝试；
                    // 明确为 0 才跳过，避免每轮都发一个注定没有产出的 ClaimWage。
                    const unclaimed = snapshot.unclaimedWage;
                    const hasWage = unclaimed === undefined || unclaimed === null || Number(unclaimed) > 0;
                    if (hasWage) {
                        let wageResult: any = null;
                        if (await step('领工资', async () => { wageResult = await claimWage(); })) {
                            if (wageResult?.changed === false) {
                                skip('领工资', wageResult?.detail || '没有可领工资');
                            } else {
                                done('领工资', wageResult?.detail || '完成');
                                claims += 1;
                                // 领工资也是真 RPC，要占一格限速位；否则紧接的研发/加速会贴着它连发。
                                await sleep(RESTAURANT_STEP_SPACER_MS);
                            }
                        }
                    } else {
                        skip('领工资', '没有可领工资');
                    }
                }
            }

            // ---------- 自动雇佣（F-23） ----------
            // 放在领工资之后：先把能领的工资领了，再用金币去雇人。
            // 不按快照的 staffCount/canHire 预判（快照的 employeeLimit 来自等级配置，
            // 服务端真正卡的是 max_staffs + StaffQuota，只能在 GetEmployOverview 里看到），
            // 由 auto-staff 自己按配额判定空位；本轮没有空位它会回 detail 说明。
            if (flags.hire && autoHire) {
                let hireResult: any = null;
                if (await step('自动雇佣', async () => { hireResult = await autoHire(snapshot); })) {
                    if (hireResult?.changed) done('自动雇佣', hireResult.detail);
                    else skip('自动雇佣', hireResult?.detail || '本轮没有可雇佣对象');
                }
                await sleep(RESTAURANT_STEP_SPACER_MS);
            }

            // ---------- 自动研发 ----------
            // 研发资格来自快照的 researchable（未学会、不在研发中、配置有 research_cost，
            // 且 state===RESEARCHABLE(1) 或 state===0 但属于当前菜系）。
            // 每轮只开一道：研发消耗 food coin 且研发槽有限，连开多道容易撞「槽位已满」；
            // 下一轮快照会带上新的研发中记录，可研发数量自动减少。
            if (flags.research && researchDish) {
                const researchable = Array.isArray(snapshot.researchable) ? snapshot.researchable : [];
                if (Number(snapshot.researchingCount) > 0) {
                    skip('自动研发', '已有菜品在研发中');
                } else if (researchable.length > 0) {
                    const target = researchable[0];
                    let result: any = null;
                    if (await step('自动研发', async () => { result = await researchDish(target.dishId); })) {
                        if (result?.skipped) {
                            skip('自动研发', result.reason || '当前不可研发');
                        } else {
                            done('自动研发', `${target.name || target.dishId}`);
                        }
                        await sleep(RESTAURANT_STEP_SPACER_MS);
                    }
                } else {
                    skip('自动研发', '没有可研发的菜品');
                }
            }

            // ---------- 自动上架 ----------
            // 研发学会的菜（learned）如果还没上架，自动摆到同类型空槽位；没有空槽位时只替换更弱的菜
            // （库存护栏：旧菜还有库存的槽不换，等售完再换）。
            if (flags.listDish && listDish) {
                const listable = Array.isArray(snapshot.listable) ? snapshot.listable : [];
                if (listable.length > 0) {
                    let result: any = null;
                    if (await step('自动上架', async () => { result = await listDish(); })) {
                        if (result?.skipped) {
                            skip('自动上架', result.reason || '没有合适槽位');
                        } else {
                            const replaced = result?.replacedName ? `（替换 ${result.replacedName}）` : '';
                            done('自动上架', `${result?.name || result?.dishId} → 槽位 ${result?.slotId}${replaced}`);
                        }
                        await sleep(RESTAURANT_STEP_SPACER_MS);
                    }
                } else {
                    skip('自动上架', '没有已学会但未上架的菜');
                }
            }

            // ---------- 策略换菜（二期） ----------
            // 按选菜策略对主餐、配餐各换一个售价最低的槽（有已解锁空槽先填空槽）。
            // 库存护栏：旧菜有库存时不换，只登记「等售完」，自动补货会同时跳过那个槽。
            if (flags.selectDish && selectDish) {
                const listable = Array.isArray(snapshot.listable) ? snapshot.listable : [];
                if (listable.length > 0) {
                    let result: any = null;
                    const selectOptions = {
                        strategy: flags.dishStrategy,
                        fallbackStrategy: flags.fallbackStrategy,
                        mainDish: flags.mainDish,
                        sideDish: flags.sideDish,
                    };
                    if (await step('策略换菜', async () => { result = await selectDish(selectOptions); })) {
                        if (result?.changed) done('策略换菜', result.detail || '完成');
                        else skip('策略换菜', result?.detail || '没有更合适的已掌握菜品可换');
                    }
                    await sleep(RESTAURANT_STEP_SPACER_MS);
                } else {
                    skip('策略换菜', '没有已学会但未上架的菜');
                }
            } else if (!flags.selectDish && clearSelectWaiting) {
                // 关掉策略换菜后清掉「等售完」登记，别让这些槽位一直不补货。
                clearSelectWaiting();
            }

            // ---------- 偷学 ----------
            if (studyEnabled) {
                const study = snapshot.study;
                if (!study) {
                    skip('偷学', '没读到偷学状态');
                } else {
                    // 极速偷师（F-22）：有进行中/待结算的派驻时，请调度侧在最早结束时间准点唤醒，
                    // 不再干等下一次固定巡查。
                    if (flags.studyFast && scheduleStudyWake && Number(study.studyEndAtMs) > 0) {
                        scheduleStudyWake(Number(study.studyEndAtMs));
                    }
                    let recalledAny = false;
                    if (flags.studyRecall && recallStudy) {
                        if (Number(study.recallingCount) > 0) {
                            for (const record of study.recalling || []) {
                                if (await step('偷学召回', () => recallStudy(record.dispatchId))) {
                                    done('偷学召回', record.dishName || record.dishId);
                                    recalledAny = true;
                                }
                                await sleep(RESTAURANT_STEP_SPACER_MS);
                            }
                        } else if (Number(study.tuitionBlockedCount) > 0) {
                            // F-35：有记录卡在「待缴学费结不清」的阻塞态，快照已经把它们摘出召回清单。
                            // 这里必须把原因写进日志，否则面板只会看到「没有到召回点的偷学」，用户不知道要手动结清。
                            const reasons = (study.tuitionBlocked || [])
                                .map((row: any) => row?.reason)
                                .filter(Boolean)
                                .join('；');
                            skip('偷学召回', reasons || '有待缴学费未结清，请进游戏结清后再召回');
                        } else {
                            skip('偷学召回', '没有到召回点的偷学');
                        }
                    }
                    // 召回后 2 秒内可再派：这一轮的快照还是旧的（仍显示在学），请调度侧马上补一轮拿新快照。
                    if (recalledAny && flags.studyFast && scheduleStudyWake) {
                        scheduleStudyWake(Date.now() + 2000);
                    }

                    if (flags.studyTuition && payStudyTuition) {
                        // payable 是「我在学的 dispatch 里 pending_proficiency > 0 且召回不掉的」（见 index.ts studyTuitionDue）；
                        // 召回得到点的那些会先在 studyRecall 里结算，结算后 pending 清零，不再进这张单子。
                        if (Number(study.payableCount) > 0) {
                            for (const record of study.payable || []) {
                                if (await step('偷学交学费', () => payStudyTuition(record.dispatchId))) {
                                    done('偷学交学费', record.dishName || record.dispatchId);
                                }
                                await sleep(RESTAURANT_STEP_SPACER_MS);
                            }
                        } else {
                            skip('偷学交学费', '没有待交学费的偷学记录');
                        }
                    }

                    if (flags.studyExpose && exposeLearner) {
                        if (Number(study.exposableCount) > 0) {
                            for (const record of study.exposable || []) {
                                const expose = () => exposeLearner(record.hostGid, record.learnerGid, record.dispatchId);
                                if (await step('偷学曝光', expose)) {
                                    done('偷学曝光', record.learnerName || record.dishName || record.dispatchId);
                                }
                                await sleep(RESTAURANT_STEP_SPACER_MS);
                            }
                        } else {
                            skip('偷学曝光', '没有可曝光的偷学者');
                        }
                    }

                    if (flags.studyDispatch && dispatchStudy) {
                        // 还在学就不要再派：服务端一般限制同时学习数，硬派也是报错。
                        // studyingCount 只算「真在学」的派遣，已结算/已中断的历史记录不计（见 index.ts isStudyDispatchStudying）。
                        if (Number(study.studyingCount) > 0) {
                            const notes = [];
                            if (Number(study.finishedCount) > 0) notes.push(`已学过 ${study.finishedCount} 条不计`);
                            if (Number(study.staleCount) > 0) notes.push(`卡住 ${study.staleCount} 条不计`);
                            const suffix = notes.length ? `，${notes.join('、')}` : '';
                            skip('偷学派学', `已经有偷学在进行（${study.studyingCount} 条${suffix}）`);
                        } else {
                            let result: any = null;
                            const ok = await step('偷学派学', async () => {
                                result = await dispatchStudy({
                                    fast: flags.studyFast === true,
                                    myLevel: Number(snapshot.level) || 0,
                                    ...(flags.studyFast ? { deadline: Date.now() + STUDY_FAST_SCAN_BUDGET_MS } : {}),
                                });
                            });
                            if (ok && result?.dispatched) {
                                done('偷学派学', `${result.dishName || result.dishId}（host ${result.hostGid}）`);
                            } else if (ok) {
                                // 派学没成时要给出真实原因（好友都在冷却 / 无学空间 / 报错），不能一律说「没有可派学的好友菜」。
                                skip('偷学派学', result?.reason || '没有可派学的好友菜');
                            }
                            await sleep(RESTAURANT_STEP_SPACER_MS);
                        }
                    }
                }
            }
            const failSuffix = failedDetails.length ? `（${failedDetails.join('、')}）` : '';
            log('餐厅', `餐厅自动化本轮结束：执行 ${completedSteps} 项，跳过 ${skippedSteps} 项，失败 ${failed} 项${failSuffix}`, {
                module: 'restaurant', event: '餐厅自动', result: failed ? 'fail' : 'ok',
                completed: completedSteps, skipped: skippedSteps, failed,
                ...(failedDetails.length ? { failedStepsDetail: failedDetails } : {}),
            });
            return summary();
        } finally {
            running = false;
        }
    }

    return { run };
}

module.exports = {
    RESTAURANT_AUTOMATION_KEYS,
    RESTAURANT_STUDY_FLAG_KEYS,
    RESTAURANT_CLAIM_FLAG_KEYS,
    RESTAURANT_SNAPSHOT_FLAG_KEYS,
    RESTAURANT_CLAIM_PASS_MIN_INTERVAL_MS,
    RESTAURANT_FIRST_RUN_DELAY_MS,
    RESTAURANT_STEP_SPACER_MS,
    restaurantCheckIntervalMinutes,
    restaurantCheckIntervalMs,
    isRestaurantAutomationEnabled,
    restaurantTaskClaimEnabled,
    restaurantAutoConfigChanged,
    createRestaurantAutomation,
};
