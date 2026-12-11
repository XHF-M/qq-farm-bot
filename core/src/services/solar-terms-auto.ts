export {};
/**
 * 节令自动答题 / 自动领取。
 *
 * 与面板的「节令日历」共用同一个题库（activity-data/solar-calendar.json）和同一个服务端动作
 * （solar-calendar.operateSolarCalendar），不另起一套题库或协议。答题每天只有一次机会、答错当天作废，
 * 所以这里只在题库答案可靠时才提交：缺题、缺选项、缺答案、答案被服务端标错，一律跳过而不猜。
 */

const SOLAR_TERMS_AUTO_INTERVAL_MS = 30 * 60 * 1000;
const SOLAR_TERMS_AUTO_FIRST_RUN_DELAY_MS = 20 * 1000;

function isSolarTermsAutoEnabled(automation: any): boolean {
    return !!(automation && automation.solar_terms_auto_answer);
}

function solarTermsAutoConfigChanged(prev: any, next: any): boolean {
    return isSolarTermsAutoEnabled(prev) !== isSolarTermsAutoEnabled(next);
}

export interface SolarQuizTarget {
    id: number;
    name: string;
    question: string;
    optionIndex: number;
}

export interface SolarQuizSkip {
    id: number;
    name: string;
    reason: string;
}

/**
 * 从节令日历事件里挑出可以安全自动答题的目标。
 *
 * 借用现成 DTO 的口径：canAnswer 已含「窗口开放 + 今天没答过且没答错」，answerIndex 已校验为
 * 合法下标（否则为 null），wrongOptions 是服务端标错的选项。这里只做「能不能放心提交」的收敛。
 */
function pickSolarQuizTargets(events: any[] | null | undefined): { targets: SolarQuizTarget[]; skipped: SolarQuizSkip[] } {
    const targets: SolarQuizTarget[] = [];
    const skipped: SolarQuizSkip[] = [];
    for (const event of Array.isArray(events) ? events : []) {
        if (!event || event.canAnswer !== true) continue;
        const id = Number(event.id);
        const name = String(event.name || `节令${id}`);
        const question = String(event.question || '').trim();
        const options = Array.isArray(event.options) ? event.options : [];
        const answerIndex = event.answerIndex;
        const wrongOptions = Array.isArray(event.wrongOptions) ? event.wrongOptions : [];
        if (!question || options.length === 0) {
            skipped.push({ id, name, reason: '题库缺题或缺选项' });
            continue;
        }
        // 绝不能写 Number(answerIndex)：Number(null) 是 0，会把「题库没答案」误当成「选 A」，
        // 拿当天唯一一次机会去瞎答。DTO 已把非法下标收敛成 null，这里再守一道。
        if (typeof answerIndex !== 'number' || !Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex >= options.length) {
            skipped.push({ id, name, reason: '题库没有可靠答案' });
            continue;
        }
        if (wrongOptions.includes(answerIndex)) {
            skipped.push({ id, name, reason: '题库答案已被服务端标错' });
            continue;
        }
        targets.push({ id, name, question, optionIndex: answerIndex });
    }
    return { targets, skipped };
}

/**
 * 自动答题 + 自动领取一轮。
 *
 * 顺序上先答再领：答题本身带题奖，答完再读一次日历，领取的「可领取」判据才是最新的。
 * 每段各自兜住异常，单题答错或单条领取失败都不拖累其它条目，也不影响另一段。
 */
async function runSolarTermsAutoTick(): Promise<any> {
    const { getSolarCalendar, operateSolarCalendar } = require('./solar-calendar');

    const snapshot: any = await getSolarCalendar();
    const events: any[] = Array.isArray(snapshot?.events) ? snapshot.events : [];
    const { targets, skipped } = pickSolarQuizTargets(events);

    const answered: any[] = [];
    const failed: any[] = [];
    for (const target of targets) {
        try {
            const result: any = await operateSolarCalendar('answer', {
                id: target.id,
                optionIndex: target.optionIndex,
                // 题面一致性校验在服务端动作里再做一次；题面变了会失败，而不是消耗一次错误作答。
                expectedQuestion: target.question,
            });
            answered.push({
                id: target.id,
                name: target.name,
                correct: result?.correct !== false,
                rewards: Array.isArray(result?.rewards) ? result.rewards : [],
            });
        } catch (e: any) {
            failed.push({ stage: 'answer', id: target.id, name: target.name, reason: String(e?.message || e) });
        }
    }

    // 答完重新读日历；读不到就沿用旧快照，claim 动作内部仍会对着服务端复核可领取状态。
    let claimCalendar: any = snapshot;
    try {
        claimCalendar = await getSolarCalendar();
    } catch {
        // 保留旧快照，下面的领取动作自己会再校验一次，不会因为这次读失败而误领。
    }
    const claimable: any[] = (Array.isArray(claimCalendar?.events) ? claimCalendar.events : [])
        .filter((event: any) => event?.canClaim === true);
    const claimed: any[] = [];
    for (const term of claimable) {
        const id = Number(term.id);
        const name = String(term.name || `节令${id}`);
        try {
            const result: any = await operateSolarCalendar('claim', { id });
            claimed.push({ id, name, rewards: Array.isArray(result?.rewards) ? result.rewards : [] });
        } catch (e: any) {
            failed.push({ stage: 'claim', id, name, reason: String(e?.message || e) });
        }
    }

    return {
        answerableCount: targets.length,
        answered,
        claimableCount: claimable.length,
        claimed,
        skipped,
        failed,
    };
}

module.exports = {
    SOLAR_TERMS_AUTO_INTERVAL_MS,
    SOLAR_TERMS_AUTO_FIRST_RUN_DELAY_MS,
    isSolarTermsAutoEnabled,
    solarTermsAutoConfigChanged,
    pickSolarQuizTargets,
    runSolarTermsAutoTick,
};
