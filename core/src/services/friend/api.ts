/**
 * 好友 API 底层操作 (protobuf 发送/接收)
 */

const { CONFIG } = require('../../config/config');
const { sendMsgAsync, getUserState, networkEvents, GatewayError } = require('../../utils/network');
const { getAmbientRequestClass } = require('../../utils/request-context');
const { types } = require('../../utils/proto');
const { toLong, toNum, log, logWarn, sleep, randomDelay } = require('../../utils/utils');
const { getFarmingSkillGiftCount } = require('../dog-skill-gifts');
const { recordFriendDogFromEnterReply } = require('./pet-cache');
const {
    syncKnownFriendGidsFromRecentVisitors,
    fetchQqFriendsByKnownGids,
    syncKnownFriendGidsFromFriends,
    getEffectiveKnownQqFriendGids,
    isInvalidFriendAccessError,
    fetchQqFriendsByLegacyMethod,
    dedupeFriendsByGid,
    buildFriendReply,
} = require('./gid-manager');

// 延迟引用 scheduler 模块，避免循环依赖
let _scheduler: any = null;
function schedulerRef(): any {
    if (!_scheduler) _scheduler = require('./scheduler');
    return _scheduler;
}

/**
 * 好友线流水归因声明（账本见 services/currency-ledger.ts）。
 *
 * 好友线的写请求里只有偷菜会动四币：偷取本身不掉钱，唯一可能出现的是被好友护主犬看护成功后的金币扣款，
 * 所以标 `direction: 'out'`；帮浇水/帮干活/放虫放草/用社交道具的收益是经验与道具，一律声明
 * `direction: 'none'`（不产生四币变动），免得账本把这些请求当成旁边那笔余额变化的原因。
 *
 * 键是 `域.来源.动作`：有环境班次（后台定时任务）记 auto，没有（面板/HTTP 入口）记 manual；
 * 账本读取时会把两种来源折叠成 `steal.harvest` / `help.harvest` 分组，所以两边都要能对上。
 */
export function friendLedgerAttribution(
    domain: string,
    action: string,
    detail: string,
    summaryAction: string,
    direction?: 'in' | 'out' | 'none',
    method?: string,
): any {
    const mode: string = getAmbientRequestClass() ? 'auto' : 'manual';
    const hint: any = {
        key: `${domain}.${mode}.${action}`,
        label: `好友农场 ${detail}`,
        summary: `好友农场 ${summaryAction}`,
    };
    if (method) hint.method = method;
    if (direction) hint.direction = direction;
    return hint;
}

let allFriendsRequests: Partial<Record<'low' | 'normal' | 'sync', Promise<any>>> = {};
networkEvents.on('disconnected', () => { allFriendsRequests = {}; });

// ============ 好友 API ============
async function fetchAllFriends(forceSync: boolean, priority: 'low' | 'normal'): Promise<any> {
    const isQQ: boolean = CONFIG.platform === 'qq';
    if (isQQ) {
        await syncKnownFriendGidsFromRecentVisitors(forceSync, priority);
        const { friends, partial } = await fetchQqFriendsByKnownGids(priority, forceSync);
        if (friends.length || partial) {
            return { ...buildFriendReply(friends), partial };
        }

        try {
            const legacyFriends: any[] = dedupeFriendsByGid(await fetchQqFriendsByLegacyMethod(priority));
            if (legacyFriends.length > 0) {
                syncKnownFriendGidsFromFriends(legacyFriends);
            } else if (getEffectiveKnownQqFriendGids().length === 0) {
                logWarn('好友', 'QQ 好友列表为空；若近期接口已切到 GetGameFriends，请先在好友页维护已知好友 GID 列表', {
                    module: 'friend',
                    event: '好友列表接口',
                    result: 'empty',
                });
            }
            return buildFriendReply(legacyFriends);
        } catch (e: any) {
            if (getEffectiveKnownQqFriendGids().length === 0) {
                if (e?.name === 'GatewayError' || typeof e?.errorMessage === 'string') throw e;
                throw new Error(`QQ 好友列表获取失败，请先在好友页维护已知好友 GID 列表。${e.message}`);
            }
            throw e;
        }
    }

    const body: Uint8Array = types.GetAllFriendsRequest.encode(types.GetAllFriendsRequest.create({ global_scene_id: 1 })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.friendpb.FriendService', 'GetAll', body, { priority });
    return types.GetAllFriendsReply.decode(replyBody);
}

export async function getAllFriends(forceSync: boolean = false, priority: 'low' | 'normal' = 'normal'): Promise<any> {
    // 同优先级好友列表请求合并，避免页面刷新、巡田和后台同步同时重复拉取。
    // 低优先级请求不会阻塞普通请求；反过来低优先级可以复用正在执行的普通请求。
    const requests = allFriendsRequests;
    const key = forceSync && CONFIG.platform === 'qq' ? 'sync' : priority;
    if (requests.sync) return requests.sync;
    if (key === 'low' && requests.normal) return requests.normal;
    const current = requests[key];
    if (current) return current;

    const request = (async () => {
        if (key === 'sync') await Promise.allSettled(Object.values(requests));
        if (requests !== allFriendsRequests) throw new Error('好友读取中断，账号已断开连接');
        const reply = await fetchAllFriends(forceSync, priority);
        if (requests !== allFriendsRequests) throw new Error('好友读取中断，账号已断开连接');
        return reply;
    })();
    requests[key] = request;
    try {
        return await request;
    } finally {
        if (requests[key] === request) delete requests[key];
    }
}

export async function acceptFriends(gids: number[]): Promise<any> {
    const body: Uint8Array = types.AcceptFriendsRequest.encode(types.AcceptFriendsRequest.create({
        friend_gids: gids.map((g: number) => toLong(g)),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.friendpb.FriendService', 'AcceptFriends', body);
    return types.AcceptFriendsReply.decode(replyBody);
}

export async function rejectFriends(gids: number[]): Promise<any> {
    const body: Uint8Array = types.RejectFriendsRequest.encode(types.RejectFriendsRequest.create({
        friend_gids: gids.map((g: number) => toLong(g)),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.friendpb.FriendService', 'RejectFriends', body);
    return types.RejectFriendsReply.decode(replyBody);
}

export async function getApplications(): Promise<any> {
    const body: Uint8Array = types.GetApplicationsRequest.encode(types.GetApplicationsRequest.create({})).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.friendpb.FriendService', 'GetApplications', body);
    return types.GetApplicationsReply.decode(replyBody);
}

export async function delFriend(gid: number): Promise<any> {
    const numericGid: number = toNum(gid);
    if (!numericGid) throw new Error('无效的好友 GID');
    if (!types.DelFriendRequest || !types.DelFriendReply) {
        throw new Error('DelFriend 接口类型未加载');
    }

    const body: Uint8Array = types.DelFriendRequest.encode(types.DelFriendRequest.create({
        friend_gid: toLong(numericGid),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.friendpb.FriendService', 'DelFriend', body);
    return types.DelFriendReply.decode(replyBody);
}

export async function enterFriendFarm(friendGid: number, priority: 'low' | 'normal' = 'normal'): Promise<any> {
    const body: Uint8Array = types.VisitEnterRequest.encode(types.VisitEnterRequest.create({
        host_gid: toLong(friendGid),
        reason: 2,  // ENTER_REASON_FRIEND
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.visitpb.VisitService', 'Enter', body, { priority });
    const reply: any = types.VisitEnterReply.decode(replyBody);
    // Enter 回包是护主犬信息的唯一来源；所有进好友农场的调用都在这里顺手写缓存，不额外花 RPC。
    recordFriendDogFromEnterReply(friendGid, reply);
    return reply;
}

export async function leaveFriendFarm(friendGid: number, priority: 'low' | 'normal' = 'normal'): Promise<void> {
    const body: Uint8Array = types.VisitLeaveRequest.encode(types.VisitLeaveRequest.create({
        host_gid: toLong(friendGid),
    })).finish();
    try {
        await sendMsgAsync('gamepb.visitpb.VisitService', 'Leave', body, { priority });
    } catch { /* 离开失败不影响主流程 */ }
}

export async function helpWater(friendGid: number, landIds: number[], stopWhenExpLimit: boolean = false): Promise<any> {
    const beforeExp: number = toNum((getUserState() || {}).exp);
    const body: Uint8Array = types.WaterLandRequest.encode(types.WaterLandRequest.create({
        land_ids: landIds,
        host_gid: toLong(friendGid),
    })).finish();
    // 帮浇水不产生四币变动：显式声明，避免被账本当成旁边那笔余额变化的原因。
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'WaterLand', body, {
        ledgerAttribution: friendLedgerAttribution('help', 'water', '帮好友浇水', '帮好友浇水', 'none', 'PlantService.WaterLand'),
    });
    const reply: any = types.WaterLandReply.decode(replyBody);
    schedulerRef().updateOperationLimits(reply.operation_limits);
    if (stopWhenExpLimit) {
        await sleep(200);
        const afterExp: number = toNum((getUserState() || {}).exp);
        if (afterExp <= beforeExp) schedulerRef().autoDisableHelpByExpLimit();
    }
    return reply;
}

export interface HelpFarmingOutcome {
    effect: 'confirmed' | 'noop' | 'uncertain';
    operationCount: number;
    landCount: number;
    landIds: number[];
    operationLimits: any[];
    dogSkillGiftCount: number;
    code?: number;
    raw?: any;
}

export async function helpFarming(friendGid: number, landIds: number[], stopWhenExpLimit: boolean = false): Promise<HelpFarmingOutcome> {
    const targetIds: number[] = [...new Set<number>((landIds || []).map((id: any) => toNum(id)).filter((id: number) => id > 0))];
    if (targetIds.length === 0) {
        return { effect: 'noop', operationCount: 0, landCount: 0, landIds: [], operationLimits: [], dogSkillGiftCount: 0 };
    }

    const beforeExp: number = toNum((getUserState() || {}).exp);
    const body: Uint8Array = types.FarmingRequest.encode(types.FarmingRequest.create({
        land_ids: targetIds,
        host_gid: toLong(friendGid),
        field_3: 0,
        field_4: 2,
    })).finish();

    try {
        const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Farming', body, {
            expectedErrorCodes: [1001057],
            // 帮好友干活只给经验（护主犬「同气连枝」给的是礼包），不动四币。
            ledgerAttribution: friendLedgerAttribution('help', 'farming', '帮好友干活', '帮好友干活', 'none', 'PlantService.Farming'),
        });
        const reply: any = types.FarmingReply.decode(replyBody);
        const results: any[] = Array.isArray(reply.results) ? reply.results : [];
        const confirmedLandIds: number[] = [...new Set(results.map((result: any) => toNum(result && result.land_id)).filter((id: number) => id > 0))];
        const operationLimits: any[] = Array.isArray(reply.operation_limits) ? reply.operation_limits : [];
        const dogSkillGiftCount: number = getFarmingSkillGiftCount(reply);
        schedulerRef().updateOperationLimits(operationLimits);
        if (stopWhenExpLimit && results.length > 0) {
            await sleep(200);
            const afterExp: number = toNum((getUserState() || {}).exp);
            if (afterExp <= beforeExp) schedulerRef().autoDisableHelpByExpLimit();
        }
        if (dogSkillGiftCount > 0) {
            log('好友', `帮助好友触发护主犬“同气连枝”，自动获得礼包 x${dogSkillGiftCount}`, {
                module: 'friend',
                event: '同气连枝礼包',
                result: 'ok',
                friendGid,
                count: dogSkillGiftCount,
            });
        }
        return {
            effect: results.length > 0 ? 'confirmed' : 'uncertain',
            operationCount: results.length,
            landCount: confirmedLandIds.length,
            landIds: confirmedLandIds,
            operationLimits,
            dogSkillGiftCount,
            raw: reply,
        };
    } catch (e: any) {
        if (e instanceof GatewayError && e.code === 1001057) {
            return {
                effect: 'noop',
                operationCount: 0,
                landCount: 0,
                landIds: [],
                operationLimits: [],
                dogSkillGiftCount: 0,
                code: e.code,
            };
        }
        throw e;
    }
}

export async function stealHarvest(friendGid: number, landIds: number[]): Promise<any> {
    const body: Uint8Array = types.HarvestRequest.encode(types.HarvestRequest.create({
        land_ids: landIds,
        host_gid: toLong(friendGid),
        is_all: true,
    })).finish();
    // 偷菜走的是同一个 PlantService.Harvest，不声明会被账本记成自家「收获」；
    // 偷取本身不扣金币，唯一会出现的金币变动是好友护主犬看护成功后的扣款，所以只声明扣款方向。
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Harvest', body, {
        ledgerAttribution: friendLedgerAttribution('steal', 'harvest', '偷取好友作物（被护主犬看护扣款）', '偷取好友作物', 'out', 'PlantService.Harvest'),
    });
    const reply: any = types.HarvestReply.decode(replyBody);
    schedulerRef().updateOperationLimits(reply.operation_limits);
    return reply;
}

export async function putPlantItems(friendGid: number, landIds: number[], RequestType: any, ReplyType: any, method: string, propagateErrors: boolean = false): Promise<number> {
    const result = await putPlantItemsDetailed(friendGid, landIds, RequestType, ReplyType, method, propagateErrors);
    if (result.failed.length > 0 && !result.limitReached) {
        log('好友', `放虫/放草部分失败: ${result.failed[0].reason}`, {
            module: 'friend',
            event: '放虫放草失败',
            method,
            failedCount: result.failed.length,
        });
    }
    return result.ok;
}

export async function putPlantItemsDetailed(friendGid: number, landIds: number[], RequestType: any, ReplyType: any, method: string, propagateErrors: boolean = false): Promise<{ ok: number; failed: any[]; limitReached?: boolean }> {
    const ids: number[] = [...new Set<number>((Array.isArray(landIds) ? landIds : [])
        .map((id: any) => toNum(id))
        .filter((id: number) => id > 0))];
    if (ids.length === 0) return { ok: 0, failed: [] };
    if (schedulerRef().isBadOperationLimitReached()) {
        return {
            ok: 0,
            limitReached: true,
            failed: ids.map((id: number) => ({ landId: id, reason: '今日放虫/放草次数已达上限' })),
        };
    }

    let ok: number = 0;
    const failed: any[] = [];
    for (let index: number = 0; index < ids.length; index++) {
        const landId: number = ids[index];
        if (schedulerRef().isBadOperationLimitReached() || schedulerRef().getRemainingBadOperationTimes() <= 0) {
            schedulerRef().markBadOperationLimitReached('operation_limit');
            failed.push(...ids.slice(index).map((id: number) => ({ landId: id, reason: '今日放虫/放草次数已达上限' })));
            break;
        }

        try {
            // The game client sends one PutWeeds/PutInsects request per land.
            const body: Uint8Array = RequestType.encode(RequestType.create({
                land_ids: [toLong(landId)],
                host_gid: toLong(friendGid),
            })).finish();
            const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', method, body, {
                expectedErrorCodes: [1001046],
                // 放虫/放草消耗的是背包道具，不动四币。
                ledgerAttribution: friendLedgerAttribution('help', method === 'PutInsects' ? 'put_insects' : 'put_weeds', '给好友放虫/放草', '给好友放虫/放草', 'none', `PlantService.${method}`),
            });
            const reply: any = ReplyType.decode(replyBody);
            schedulerRef().updateOperationLimits(reply.operation_limits);
            const confirmed: boolean = (Array.isArray(reply.land) ? reply.land : [])
                .some((land: any) => toNum(land && land.id) === landId);
            if (confirmed) ok++;
            else failed.push({ landId, reason: '土地状态未更新，请稍后重试' });
        } catch (e: any) {
            const limitReached: boolean = e instanceof GatewayError && e.code === 1001046;
            if (limitReached) {
                schedulerRef().markBadOperationLimitReached(method);
                failed.push(...ids.slice(index).map((id: number) => ({ landId: id, reason: '今日放虫/放草次数已达上限' })));
                break;
            }
            failed.push({ landId, reason: e && e.message ? e.message : '未知错误' });
            if (propagateErrors || isInvalidFriendAccessError(e, true)) throw e;
        }

        if (index < ids.length - 1 && !schedulerRef().isBadOperationLimitReached()) {
            await randomDelay(80, 160);
        }
    }

    const limitReached: boolean = schedulerRef().isBadOperationLimitReached();
    return { ok, failed, ...(limitReached ? { limitReached: true } : {}) };
}

export async function putInsects(friendGid: number, landIds: number[], propagateErrors: boolean = false): Promise<number> {
    return putPlantItems(friendGid, landIds, types.PutInsectsRequest, types.PutInsectsReply, 'PutInsects', propagateErrors);
}

export async function putWeeds(friendGid: number, landIds: number[], propagateErrors: boolean = false): Promise<number> {
    return putPlantItems(friendGid, landIds, types.PutWeedsRequest, types.PutWeedsReply, 'PutWeeds', propagateErrors);
}

export async function putInsectsDetailed(friendGid: number, landIds: number[], propagateErrors: boolean = false): Promise<{ ok: number; failed: any[]; limitReached?: boolean }> {
    return putPlantItemsDetailed(friendGid, landIds, types.PutInsectsRequest, types.PutInsectsReply, 'PutInsects', propagateErrors);
}

export async function putWeedsDetailed(friendGid: number, landIds: number[], propagateErrors: boolean = false): Promise<{ ok: number; failed: any[]; limitReached?: boolean }> {
    return putPlantItemsDetailed(friendGid, landIds, types.PutWeedsRequest, types.PutWeedsReply, 'PutWeeds', propagateErrors);
}

// 使用社交道具（如友谊果实）
export async function putSocialItem(friendGid: number, landId: number, itemId: number): Promise<any> {
    const body: Uint8Array = types.PutSocialItemRequest.encode(types.PutSocialItemRequest.create({
        host_gid: toLong(friendGid),
        land_id: toLong(landId),
        item_id: toLong(itemId),
    })).finish();
    // 对好友使用社交道具，消耗背包道具、不动四币。
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'PutSocialItem', body, {
        ledgerAttribution: friendLedgerAttribution('social', 'put_item', '对好友使用社交道具', '对好友使用社交道具', 'none', 'PlantService.PutSocialItem'),
    });
    return types.PutSocialItemReply.decode(replyBody);
}
