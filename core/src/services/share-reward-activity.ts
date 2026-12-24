import instances from '../activity-data/share-reward-instances.json';

export {};

const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { getServerTimeSec, toNum } = require('../utils/utils');
const { getItemById, getItemImageById } = require('../config/gameConfig');

// Operation numbers belong to the client protocol, not to an activity instance.
// Verified against the 1.15.0.1_20261001 official encoder.
const OPERATIONS = {
    share: { cmd: 70, field: 'share_reward_share' },
    milestones: { cmd: 71, field: 'share_reward_claim_milestones' },
    logs: { cmd: 72, field: 'share_reward_get_logs' },
    daily: { cmd: 74, field: 'share_reward_claim_daily' },
} as const;

// Module state is scoped to one account worker. Reads before writes are serialized.
let mutationTail: Promise<any> = Promise.resolve();

function fail(code: string, message: string): never {
    throw Object.assign(new Error(message), { code });
}

function instanceFor(activityId: unknown) {
    const instance = instances.find(entry => entry.activityId === String(activityId));
    return instance || fail('INVALID_SHARE_REWARD_ACTIVITY', '未知的快乐不独享活动');
}

// 分享参数口径：item_link（雪乡）必须带 item_uid/item_id；默认老活动发空消息。
function shareMode(instance: any): 'item_link' | 'plain' {
    return instance?.shareMode === 'item_link' ? 'item_link' : 'plain';
}

function reward(item: any) {
    const id = toNum(item.id);
    const info = getItemById(id);
    return { id, count: toNum(item.count), name: info?.name || `物品 #${id}`, image: getItemImageById(id), description: info?.desc || '' };
}

// int64 字段 protobufjs 默认给 Long 对象；转字符串保住精度（item_uid 会到 19 位十进制）
function toIdStr(value: any): string {
    if (value === null || value === undefined) return '0';
    if (typeof value === 'string') return value;
    if (typeof value === 'number') return String(Math.trunc(value));
    try { return String(value.toString()); } catch { return '0'; }
}

// 可分享礼包：新版有福同享（如雪乡 2026122204）分享必须带 item_uid/item_id
function shareLinkView(link: any) {
    const itemId = toNum(link?.item_id);
    const claimed = toNum(link?.claimed_count);
    const limit = toNum(link?.claim_limit);
    const info = getItemById(itemId);
    return {
        itemId,
        itemUid: toIdStr(link?.item_uid),
        claimedCount: claimed,
        claimLimit: limit,
        claimable: claimed < limit,
        name: info?.name || `物品 #${itemId}`,
        image: getItemImageById(itemId),
    };
}

function findEntry(entry: any, id: string): any {
    if (String(entry?.activity?.activity_id) === id) return entry;
    for (const child of entry?.children || []) {
        const found = findEntry(child, id);
        if (found) return found;
    }
    return null;
}

async function getShareRewardActivity(activityId: unknown) {
    const instance = instanceFor(activityId);
    const body = types.GetGroupRequest.encode({ group_id: instance.groupId }).finish();
    const response = await sendMsgAsync('gamepb.activitypb.ActivityService', 'GetGroup', body);
    const entry = findEntry(types.GetGroupReply.decode(response.body).group, instance.activityId);
    const shareBody = entry?.share_reward;
    const summary = shareBody?.summary;
    if (!summary?.daily) fail('SHARE_REWARD_STATE_UNAVAILABLE', '活动进度未返回，请稍后刷新');
    const itemLinks = (shareBody?.item_links || []).map(shareLinkView);
    const head = entry.activity;
    const now = getServerTimeSec();
    const startTime = toNum(head.begin_time);
    const endTime = toNum(head.end_time);
    const active = startTime <= now && endTime > now;
    let rules: string[] = [];
    try { rules = JSON.parse(Buffer.from(head.extra || []).toString('utf8')).tips.txt.filter((v: any) => typeof v === 'string').map((v: string) => v.replace(/<[^>]+>/g, '')); } catch {}
    return {
        id: instance.activityId, title: instance.title, icon: instance.icon,
        serverTime: now * 1000, startTime: startTime * 1000, endTime: endTime * 1000, active, rules,
        score: toNum(summary.current_score), scoreItemId: toNum(summary.score_item_id),
        dailyReward: toNum(summary.daily_reward), firstShareReward: toNum(summary.first_share_reward),
        claimedCount: toNum(summary.daily.claimed_count), claimLimit: toNum(summary.daily.claim_limit),
        poolClaimedCount: toNum(summary.my_pool?.claimed_count), poolClaimLimit: toNum(summary.my_pool?.claim_limit),
        canClaimDaily: active && !summary.daily.daily_reward_claimed,
        itemLinks,
        shareMode: shareMode(instance),
        // 新版（shareMode=item_link，如雪乡）必须挑一件可领礼包；item_links 为空就是没得分享。
        // 老活动（快乐不独享）没下发 item_links，退回「首次分享未领」。
        canShare: active && (shareMode(instance) === 'item_link'
            ? itemLinks.some((v) => v.claimable)
            : (itemLinks.length ? itemLinks.some((v) => v.claimable) : !summary.daily.first_share_awarded)),
        firstShareAwarded: !!summary.daily.first_share_awarded,
        canClaimMilestones: active && (summary.milestones || []).some((v: any) => toNum(v.state) === 2),
        milestones: (summary.milestones || []).map((v: any) => ({ id: String(v.tier_id), threshold: toNum(v.threshold), state: toNum(v.state), rewards: (v.rewards || []).map(reward) })),
    };
}

async function sendOperation(instance: { activityId: string }, operation: { cmd: number; field: string }, params: any) {
    const body = types.AutumnOperateRequest.encode({ activity_id: instance.activityId, operate_type: operation.cmd, [operation.field]: params }).finish();
    const response = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', body);
    const reply = types.ActivityOperateReply.decode(response.body);
    if (String(reply.activity_id) !== instance.activityId || toNum(reply.operate_type) !== operation.cmd || !reply[operation.field]) {
        fail('SHARE_REWARD_RESPONSE_INVALID', '操作回包不完整，请刷新确认结果，勿重复提交');
    }
    return reply;
}

async function performOperation(activityId: unknown, action: string, input: any) {
    const instance = instanceFor(activityId);
    const operation = Object.hasOwn(OPERATIONS, action) ? OPERATIONS[action as keyof typeof OPERATIONS] : null;
    if (!operation) fail('INVALID_SHARE_REWARD_OPERATION', '未知活动操作');
    const state = await getShareRewardActivity(instance.activityId);
    if (!state.active) fail('SHARE_REWARD_ENDED', '活动尚未开放或已经结束');
    if (action === 'daily' && !state.canClaimDaily) fail('HAPPY_DAILY_CLAIMED', '今日快乐值已领取');
    if (action === 'share' && !state.canShare) {
        // 雪乡（item_link）没礼包就压根发不出分享请求，撞服务端只会得到 1034005 活动参数错误
        if (state.shareMode === 'item_link' && !(state.itemLinks || []).some((v: any) => v.claimable))
            fail('SHARE_REWARD_NOTHING_TO_SHARE', '当前没有可分享礼包：雪乡分享礼包需在祈愿中获得道具后才会生成');
        fail('HAPPY_SHARE_CLAIMED', '今日分享奖励已领取');
    }
    if (action === 'milestones' && !state.canClaimMilestones) fail('HAPPY_MILESTONE_UNAVAILABLE', '当前没有可领取的档位奖励');
    const params = action === 'logs' ? { page: -1, page_size: 100, tab: input?.tab === 0 ? 0 : 1 } : {};
    let reply: any = null;
    if (action === 'share') {
        const target = (state.itemLinks || []).find((v: any) => v.claimable);
        if (state.shareMode === 'item_link') {
            const link = target || fail('SHARE_REWARD_NOTHING_TO_SHARE', '当前没有可分享礼包：雪乡分享礼包需在祈愿中获得道具后才会生成');
            reply = await sendOperation(instance, operation, { item_uid: link.itemUid, item_id: link.itemId });
        } else {
            // 老活动（快乐不独享）要空消息。先试带参，服务端判参数错误时退回空参。
            const attempts: any[] = [];
            if (target) attempts.push({ item_uid: target.itemUid, item_id: target.itemId });
            attempts.push({});
            for (let index = 0; index < attempts.length; index++) {
                try {
                    reply = await sendOperation(instance, operation, attempts[index]);
                    break;
                } catch (error: any) {
                    const paramError = Number(error?.code) === 1034005 || /活动参数错误/.test(`${error?.message || ''}`);
                    if (!paramError || index === attempts.length - 1) throw error;
                }
            }
        }
    } else {
        reply = await sendOperation(instance, operation, params);
    }
    let result = types.ActivityOperateReply.toObject(reply, { longs: String, bytes: String })[operation.field];
    // Share credentials are never exposed to the browser or used to send messages.
    if (action === 'share') result = { granted_score: result.granted_score || '0' };
    if (action === 'logs') result = {
        total: result.total || 0,
        logs: (result.logs || []).map((entry: any) => ({
            seq: entry.seq, kind: entry.kind, score: entry.score, created_at: entry.created_at,
            actor: entry.actor ? { name: entry.actor.name } : undefined,
        })),
    };
    const rewards = (reply[operation.field].awards || reply[operation.field].rewards || []).map(reward);
    try { return { activity: await getShareRewardActivity(instance.activityId), result, rewards }; }
    catch { return { activity: null, result, rewards, refreshRequired: true }; }
}

function operateShareRewardActivity(activityId: unknown, action: string, input: any = {}) {
    const result = mutationTail.then(() => performOperation(activityId, action, input));
    mutationTail = result.catch(() => {});
    return result;
}

module.exports = { getShareRewardActivity, operateShareRewardActivity };
