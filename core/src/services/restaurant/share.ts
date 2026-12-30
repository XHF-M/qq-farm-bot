export {};

/**
 * 餐厅「每日分享」：Share.json share_id=204（share_type=201），奖励 80041:1（餐厅外卖 ×1）。
 *
 * 跟牧场 daily-share.ts 一个套路：先 ReportShare(share_id, doc_id) 上报分享，
 * 再 ClaimShareReward(share_id) 领奖。ShareService 是全局服务，不切场景，直接走 network
 * （牧场、雪乡也是这么发的）。
 *
 * doc_id 必须取 ShareDoc.json 里 type == Share.share_type(201) 的文案，这批 id 是
 * 3001–3007。真机抓包（tools/capture-20261230/README.md 第③节，帧 #233
 * `08cc0120bd17` = `{share_id:204, doc_id:3005}`）用的是 3005，所以默认值取 3005；
 * 服务端不认文案时会回错误，probeDailyShare 可以再验。
 */

const network = require('../../utils/network');
const { types } = require('../../utils/proto');
const { itemDto, businessError } = require('./deps');

const SHARE_ID = 204;
const SHARE_SERVICE = 'gamepb.sharepb.ShareService';
const DEFAULT_DOC_ID = 3005;

/** 分享上报后的状态来自登录回包 / 上报回包里的 share_infos（applyShareInfos 缓存）。 */
function getDailyShareState(): any {
    const info = network.getDailyShareInfo(SHARE_ID);
    return { ...info, shared: Number(info.shareCount) > 0 };
}

/**
 * 上报一次分享。消息体用 ranchpb 里那份精确字段（share_id/params/channel/doc_id）——
 * sharepb.proto 里的 field_1/field_4 是早期抓包的猜测，别混用。
 */
async function reportShare(docId: number = DEFAULT_DOC_ID): Promise<any> {
    const reqType = types.RanchReportShareRequest;
    if (!reqType) throw businessError('RESTAURANT_PROTO_MISSING', '协议类型缺失: RanchReportShareRequest');
    const payload = reqType.encode(reqType.fromObject({
        share_id: SHARE_ID,
        params: [],
        channel: 0,
        doc_id: docId,
    })).finish();
    const { body } = await network.sendMsgAsync(SHARE_SERVICE, 'ReportShare', Buffer.from(payload));
    const reply = types.RanchReportShareReply.decode(body);
    if (reply?.share_infos) network.applyShareInfos(reply.share_infos);
    return reply;
}

/** 领每日分享礼包（80041:1）。 */
async function claimShareReward(): Promise<any> {
    const reqType = types.RanchClaimShareRewardRequest;
    if (!reqType) throw businessError('RESTAURANT_PROTO_MISSING', '协议类型缺失: RanchClaimShareRewardRequest');
    const payload = reqType.encode(reqType.fromObject({ share_id: SHARE_ID })).finish();
    const { body } = await network.sendMsgAsync(SHARE_SERVICE, 'ClaimShareReward', Buffer.from(payload));
    const reply = types.RanchClaimShareRewardReply.decode(body);
    if (reply?.share_infos) network.applyShareInfos(reply.share_infos);
    return reply;
}

/**
 * 只发 ReportShare、不领奖 —— 用来确认 doc_id 对不对（回包里带着 share_infos 就说明
 * 服务端认这个 doc_id，并且会把 204 标成「今日已分享」）。
 */
async function probeDailyShare(docId: unknown): Promise<any> {
    const id = Number(docId) > 0 ? Number(docId) : DEFAULT_DOC_ID;
    const before = getDailyShareState();
    const reply = await reportShare(id);
    return {
        shareId: SHARE_ID,
        docId: id,
        before,
        after: getDailyShareState(),
        shareInfoKeys: Object.keys(reply?.share_infos || {}),
    };
}

/** 自动/手动领餐厅每日分享礼包：已领就跳过，没有分享过先补上报。 */
async function claimDailyShare(force: boolean = false): Promise<any> {
    const before = getDailyShareState();
    if (before.claimed && !force) {
        return { skipped: true, reason: '今日餐厅分享礼包已领取', state: before };
    }
    const needsReport = force === true || !before.shared;
    if (needsReport) await reportShare();
    const reply = await claimShareReward();
    const rewards = (reply?.rewards || []).map(itemDto);
    return {
        skipped: false,
        reported: needsReport,
        rewards,
        state: getDailyShareState(),
    };
}

module.exports = {
    SHARE_ID,
    DEFAULT_DOC_ID,
    getDailyShareState,
    reportShare,
    claimShareReward,
    probeDailyShare,
    claimDailyShare,
};
