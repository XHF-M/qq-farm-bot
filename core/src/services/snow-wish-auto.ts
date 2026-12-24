export {};

/**
 * 雪乡围炉自动任务（限时活动 2026-12-24 ~ 2027-01-10）：
 * - 每日免费祈愿券：商城 1065「雪乡分享有礼」（先上报分享再 0 元购买，限购 1/天）
 * - 有福同享 2026122204（独立活动，走 share-reward-activity）：分享礼包、领每日快乐值、领达标档位奖励
 * - 可选自动单抽：攒够 10 张券、且未达每日上限时单抽 1 次；默认关闭，涉及真实消耗祈愿券
 * 所有写操作在各自服务内部串行，本文件只在步骤之间留间隔，失败不盲目重试。
 */
const SNOW_WISH_AUTOMATION_KEYS = [
    'snow_wish_auto_claim_ticket',
    'snow_wish_auto_share_reward',
    'snow_wish_auto_wish',
] as const;

const SNOW_WISH_TASK_SPACER_MS = 900;
/** 15 分钟一轮：券/快乐值都是日更，抽奖要攒券，不需要更密。 */
const SNOW_WISH_CHECK_INTERVAL_MS = 15 * 60 * 1000;
/** 首跑延后 210 秒，避开登录后日常任务与节令/旅行首轮同步。 */
const SNOW_WISH_FIRST_RUN_DELAY_MS = 210 * 1000;

function isSnowWishAutomationEnabled(automation: any = {}): boolean {
    return SNOW_WISH_AUTOMATION_KEYS.some(key => automation[key] === true);
}

function snowWishAutoConfigChanged(prev: any = {}, next: any = {}): boolean {
    return SNOW_WISH_AUTOMATION_KEYS.some(key => prev[key] !== next[key]);
}

function createSnowWishAutomation(deps: {
    getState: () => Promise<any>;
    claimTicket: () => Promise<any>;
    getShareState: () => Promise<any>;
    share: () => Promise<any>;
    claimDaily: () => Promise<any>;
    claimMilestones: () => Promise<any>;
    doWish: (count: number) => Promise<any>;
    getServerTimeSec: () => number;
    log: (module: string, message: string, meta?: any) => void;
    sleep?: (ms: number) => Promise<void>;
}) {
    const { getState, claimTicket, getShareState, share, claimDaily, claimMilestones, doWish, getServerTimeSec, log } = deps;
    const sleep = deps.sleep || ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)));
    const skipLoggedOn = new Map<string, string>();
    let wishRoundLimitWarnedOn = '';

    function todayKey(): string {
        return new Date((getServerTimeSec() + 8 * 3600) * 1000).toISOString().slice(0, 10);
    }

    function skip(action: string, text: string): void {
        const key = `${todayKey()}:${action}`;
        if (skipLoggedOn.get(action) === key) return;
        skipLoggedOn.set(action, key);
        log('活动', `雪乡围炉自动跳过 ${action}: ${text}`, {
            module: 'activity', event: '雪乡围炉自动', result: 'skip', action,
        });
    }

    function rewardText(rewards: any[]): string {
        const rows = (Array.isArray(rewards) ? rewards : []).filter(Boolean);
        if (!rows.length) return '';
        return `，获得 ${rows.map((item: any) => `${item?.name || item?.id || ''}x${item?.count || 0}`).join('、')}`;
    }

    async function step(name: string, fn: () => Promise<any>): Promise<any> {
        try {
            return await fn();
        } catch (e: any) {
            log('活动', `雪乡围炉自动 ${name}失败: ${e?.message || e}`, {
                module: 'activity', event: '雪乡围炉自动', result: 'error', action: name,
            });
            return null;
        }
    }

    async function run(want: { claimTicket: boolean, shareReward: boolean, autoWish: boolean }): Promise<any> {
        const summary: any = { claimTicket: null, share: null, claimDaily: null, claimMilestones: null, wish: null };
        let state = await getState();
        if (!state?.active) {
            skip('inactive', '活动未开放或已结束');
            return summary;
        }

        if (want.claimTicket) {
            if (state.ticketMall && state.ticketMall.available === false) {
                skip('claim_ticket', state.ticketMall.exhausted ? '今日祈愿券已领取' : '每日祈愿券当前不可领取');
            } else {
                const result = await step('领每日祈愿券', claimTicket);
                summary.claimTicket = result;
                if (result?.claimed) {
                    log('活动', `雪乡围炉自动领取每日祈愿券${rewardText(result.rewards)}`, {
                        module: 'activity', event: '雪乡围炉自动', result: 'success', action: 'claim_ticket',
                    });
                    await sleep(SNOW_WISH_TASK_SPACER_MS);
                    if (result.state) state = result.state;
                } else if (result?.reason) {
                    skip('claim_ticket', String(result.reason));
                }
            }
        }

        if (want.shareReward) {
            let shareState: any = null;
            try { shareState = await getShareState(); } catch { shareState = null; }
            if (!shareState) {
                skip('share_reward', '有福同享进度未返回');
            } else if (!shareState.active) {
                skip('share_reward', '活动未开放或已结束');
            } else {
                if (shareState.canShare) {
                    const result = await step('分享礼包', share);
                    summary.share = result;
                    if (result) {
                        log('活动', `有福同享分享成功${toScore(result?.result?.granted_score) > 0 ? `，快乐值 +${toScore(result?.result?.granted_score)}` : ''}`, {
                            module: 'activity', event: '雪乡围炉自动', result: 'success', action: 'share',
                        });
                        await sleep(SNOW_WISH_TASK_SPACER_MS);
                    }
                } else if (shareState.shareMode === 'item_link' && !(shareState.itemLinks || []).length) {
                    // 雪乡分享必须带礼包；服务端 item_links 为空时请求只会撞 1034005，不必发
                    skip('share_reward', '当前没有可分享礼包，等祈愿获得道具后再分享');
                }
                if (shareState.canClaimDaily) {
                    const result = await step('领每日快乐值', claimDaily);
                    summary.claimDaily = result;
                    if (result) {
                        log('活动', `有福同享领取每日快乐值${rewardText(result.rewards)}`, {
                            module: 'activity', event: '雪乡围炉自动', result: 'success', action: 'claim_daily',
                        });
                        await sleep(SNOW_WISH_TASK_SPACER_MS);
                    }
                }
                if (shareState.canClaimMilestones) {
                    const result = await step('领档位奖励', claimMilestones);
                    summary.claimMilestones = result;
                    if (result) {
                        log('活动', `有福同享领取档位奖励${rewardText(result.rewards)}`, {
                            module: 'activity', event: '雪乡围炉自动', result: 'success', action: 'claim_milestones',
                        });
                        await sleep(SNOW_WISH_TASK_SPACER_MS);
                    }
                }
            }
        }

        if (want.autoWish) {
            // 前面的领取动作可能改了券数量，这里重新读一次权威状态再决定是否抽。
            try { state = await getState(); } catch { /* 用上次状态兜底 */ }
            const tickets = Number(state?.tickets) || 0;
            const dailyWishCount = Number(state?.dailyWishCount) || 0;
            const dailyLimit = Number(state?.dailyWishLimit) || 300;
            const singleCost = Number(state?.singleCost) || 10;
            if (state?.active === false) {
                skip('wish', '活动已结束');
            } else if (dailyWishCount >= dailyLimit) {
                if (wishRoundLimitWarnedOn !== todayKey()) {
                    wishRoundLimitWarnedOn = todayKey();
                    log('活动', `雪乡围炉今日祈愿已达上限（${dailyLimit}），自动抽奖暂停到今天结束`, {
                        module: 'activity', event: '雪乡围炉自动', result: 'skip', action: 'wish',
                    });
                }
            } else if (tickets < singleCost) {
                // 券不够是常态，不日志刷屏
            } else {
                const result = await step('自动单抽', () => doWish(1));
                summary.wish = result;
                if (result) {
                    const rewards = [
                        ...(result.normalRewards || []).flatMap((row: any) => row?.items || []),
                        ...(result.specialRewards || []).flatMap((row: any) => row?.items || []),
                        ...(result.dropRewards || []),
                    ];
                    log('活动', `雪乡围炉自动单抽完成（消耗 ${singleCost} 张券）${rewardText(rewards)}`, {
                        module: 'activity', event: '雪乡围炉自动', result: 'success', action: 'wish',
                    });
                }
            }
        }

        return summary;
    }

    return { run };
}

function toScore(value: any): number {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

module.exports = {
    SNOW_WISH_AUTOMATION_KEYS,
    SNOW_WISH_CHECK_INTERVAL_MS,
    SNOW_WISH_FIRST_RUN_DELAY_MS,
    isSnowWishAutomationEnabled,
    snowWishAutoConfigChanged,
    createSnowWishAutomation,
};
