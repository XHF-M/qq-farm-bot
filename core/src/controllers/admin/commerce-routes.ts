import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

const { getAccId, sendApiErrorCode } = require('./middleware');
const store = require('../../models/store');

const ERROR_MESSAGES: Record<string, string> = {
    INVALID_GOODS_ID: '商品信息无效，请刷新商城后重试',
    INVALID_PURCHASE_COUNT: '购买数量必须是有效的正整数',
    GOODS_NOT_FOUND: '商品已不在当前商城中，请刷新后重试',
    GOODS_UNAVAILABLE: '商品当前不可购买',
    PURCHASE_LIMIT_EXCEEDED: '购买数量超过剩余限购数量',
    INSUFFICIENT_BALANCE: '货币余额不足，无法完成购买',
    INVALID_MYSTERY_NPC_ID: '神秘商人信息无效，请刷新后重试',
    MYSTERY_OFFER_STALE: '神秘商人货品已变化，请刷新后重试',
    MYSTERY_PURCHASE_NOT_CONFIRMED: '购买结果未确认，请刷新后查看',
    INVALID_RARE_SHOP_SLOT: '货架位无效，请重新读取后重试',
    INVALID_RARE_SHOP_COUNT: '购买数量必须是有效的正整数',
    RARE_SHOP_SLOT_STALE: '稀有种子已变化，请重新读取后重试',
    RARE_SHOP_SLOT_UNAVAILABLE: '该稀有种子当前不可购买',
    RARE_SHOP_PRICE_CHANGED: '价格或币种已变化，请重新读取后确认',
    RARE_SHOP_BALANCE_UNAVAILABLE: '货币余额未确认，请重新读取后重试',
    RARE_SHOP_LIMIT_EXCEEDED: '超过该稀有种子剩余可买数量',
    RARE_SHOP_SOLD_OUT: '该稀有种子已售罄',
    RARE_SHOP_SLOT_INVALID: '货架数据不完整，请重新读取后重试',
    RARE_SHOP_BUY_MISMATCH: '购买结果与货架不符，请打开背包确认',
    SNOW_WISH_ENDED: '雪乡围炉活动尚未开放或已经结束',
    SNOW_WISH_TICKET_NOT_ENOUGH: '祈愿券不足，无法祈愿',
    SNOW_WISH_DAILY_LIMIT: '今日祈愿次数已达上限，请明天再来',
    SNOW_WISH_TICKET_UNAVAILABLE: '每日祈愿券当前不可领取，请稍后重试',
    SNOW_WISH_RESPONSE_INVALID: '操作回包不完整，请刷新确认结果',
    INVALID_SNOW_WISH_ACTION: '未知的雪乡围炉操作',
    INVALID_SNOW_WISH_COUNT: '祈愿次数只能是 1 次或 10 次',
};

function friendlyError(error: any): { code: string; message: string } {
    const raw = String(error?.message || error || '操作失败');
    const code = String(error?.code || raw.match(/\bcode=(\d+)\b/)?.[1] || 'COMMERCE_OPERATION_FAILED');
    if (ERROR_MESSAGES[code]) return { code, message: ERROR_MESSAGES[code] };
    const protocolMessage = String(error?.errorMessage || '').trim()
        || raw.match(/\bcode=\d+\b(.*)$/)?.[1]?.trim();
    if (protocolMessage) return { code, message: protocolMessage };
    if (raw.includes('账号未运行') || raw.includes('账号已离线') || raw.includes('连接未打开') || raw.includes('账号尚未登录')) {
        return { code: 'ACCOUNT_OFFLINE', message: '当前账号尚未运行，请启动账号后重试' };
    }
    if (raw.includes('请求超时') || raw === 'API Timeout') {
        return { code: 'COMMERCE_TIMEOUT', message: '游戏服务响应超时，请稍后重试' };
    }
    return { code, message: raw || '操作失败，请刷新后重试' };
}

function mountCommerceRoutes(app: Application, ctx: AdminContext): void {
    const withAccount = (handler: (accountId: string, req: Request) => Promise<any>) => {
        return async (req: Request, res: Response) => {
            const accountId = getAccId(ctx, req);
            if (!accountId) return sendApiErrorCode(res, 400, 'MISSING_ACCOUNT_ID', 'Missing x-account-id');
            try {
                const data = await handler(accountId, req);
                return res.json({ ok: true, data });
            } catch (error: any) {
                const result = friendlyError(error);
                // 状态与文案不动：在既有 errorCode 旁边补同名值的 code（F-06 字段对齐）。
                return res.json({
                    ok: false,
                    error: result.message,
                    errorMessage: result.message,
                    code: result.code,
                    errorCode: result.code,
                });
            }
        };
    };

    app.get('/api/ranch/automation-options', (_req: Request, res: Response) => res.json({ ok: true, data: require('../../config/ranch-automation').RANCH_ANIMAL_OPTIONS }));
    app.get('/api/ranch', withAccount((accountId: string, req: Request) => ctx.provider.getRanchState(accountId, String(req.query.view || 'animals'), req.query.shopId === undefined ? undefined : Number(req.query.shopId), req.query.hostGid === undefined ? undefined : String(req.query.hostGid))));
    app.post('/api/ranch/illustrated/clear-new', withAccount((accountId: string) => ctx.provider.clearRanchIllustratedNew(accountId)));
    app.post('/api/ranch/:action/quote', withAccount((accountId: string, req: Request) => ctx.provider.prepareRanchAction(accountId, String(req.params.action), req.body)));
    app.post('/api/ranch/:action', withAccount((accountId: string, req: Request) => ctx.provider.operateRanch(accountId, String(req.params.action), req.body)));

    // 牧场拜访黑名单：非好友（服务端拒绝拜访）等不再巡查与展示。
    app.get('/api/ranch-friend-blacklist', withAccount(async (accountId: string) => ({ gids: store.getRanchFriendBlacklist(accountId) })));
    app.post('/api/ranch-friend-blacklist/toggle', withAccount(async (accountId: string, req: Request) => {
        const { gid: rawGid, blacklisted } = req.body || {};
        const gid = Number(rawGid);
        if (!Number.isSafeInteger(gid) || gid <= 0) throw Object.assign(new Error('缺少有效的 gid'), { code: 'MISSING_GID' });
        if (blacklisted !== undefined && typeof blacklisted !== 'boolean') {
            throw Object.assign(new Error('无效的黑名单状态'), { code: 'INVALID_ARGUMENT' });
        }
        const current = store.getRanchFriendBlacklist(accountId);
        const alreadyBlacklisted = current.includes(gid);
        const wanted = blacklisted ?? !alreadyBlacklisted;
        if (wanted === alreadyBlacklisted) return { gids: current, blacklisted: wanted };
        const next = store.setRanchFriendBlacklist(accountId, wanted ? [...current, gid] : current.filter((item: number) => item !== gid));
        if (ctx.provider && typeof ctx.provider.broadcastConfig === 'function') ctx.provider.broadcastConfig(accountId);
        return { gids: next, blacklisted: wanted };
    }));

    app.get('/api/solar-calendar', withAccount((accountId: string) => ctx.provider.getSolarCalendar(accountId)));
    app.post('/api/solar-calendar/:action', withAccount((accountId: string, req: Request) => ctx.provider.operateSolarCalendar(accountId, req.params.action, req.body)));
    app.post('/api/illustrated/claim', withAccount((accountId: string, req: Request) => ctx.provider.claimIllustratedRewards(accountId, req.body?.type)));
    app.post('/api/illustrated/clear-new', withAccount((accountId: string, req: Request) => ctx.provider.clearIllustratedNew(accountId, req.body?.fruitIds)));

    app.get('/api/activities/milk-tea', withAccount((accountId: string, req: Request) => ctx.provider.getMilkTeaActivity(accountId, req.query.page || 'shop', req.query)));
    app.get('/api/activities/muge', withAccount((accountId: string) => ctx.provider.getMugeActivity(accountId)));
    app.post('/api/activities/muge/:action', withAccount((accountId: string, req: Request) => ctx.provider.operateMugeActivity(accountId, req.params.action, req.body)));
    app.post('/api/activities/milk-tea/:action', withAccount((accountId: string, req: Request) => ctx.provider.operateMilkTeaActivity(accountId, req.params.action, req.body)));

    app.get('/api/activities/share-reward/:activityId', withAccount((accountId: string, req: Request) => (
        ctx.provider.getShareRewardActivity(accountId, req.params.activityId)
    )));
    app.post('/api/activities/share-reward/:activityId/:action', withAccount((accountId: string, req: Request) => (
        ctx.provider.operateShareRewardActivity(accountId, req.params.activityId, req.params.action, req.body)
    )));

    app.get('/api/activities/autumn/:key', withAccount((accountId: string, req: Request) => (
        ctx.provider.getAutumnActivity(accountId, req.params.key)
    )));
    app.post('/api/activities/autumn/:key/:action', withAccount((accountId: string, req: Request) => (
        ctx.provider.operateAutumnActivity(accountId, req.params.key, req.params.action, req.body)
    )));

    // 雪乡围炉 · 祈愿：只读状态 + 写动作（领每日券/有福同享/祈愿）
    // 写动作：claim-ticket 商城 1065 领每日券、share / claim-daily / claim-milestones 有福同享、
    // wish 真实消耗祈愿券（body {count:1|10}）。探测接口仅在 SNOW_WISH_PROBE=1 时挂载。
    // 祈愿面板只留祈愿与每日免费券；有福同享是独立活动，走 /api/activities/share-reward/2026122204
    const SNOW_WISH_ACTIONS = new Set(['claim-ticket', 'wish']);
    app.get('/api/activities/snow-wish', withAccount((accountId: string) => (
        ctx.provider.getSnowWishState(accountId)
    )));
    if (process.env.SNOW_WISH_PROBE === '1') {
        app.post('/api/activities/snow-wish/probe', withAccount((accountId: string) => (
            ctx.provider.probeSnowWishDo(accountId)
        )));
    }
    app.post('/api/activities/snow-wish/:action', withAccount((accountId: string, req: Request) => {
        const action = String(req.params.action || '');
        if (!SNOW_WISH_ACTIONS.has(action)) {
            throw Object.assign(new Error('未知的雪乡围炉操作'), { code: 'INVALID_SNOW_WISH_ACTION' });
        }
        return ctx.provider.operateSnowWishActivity(accountId, action, req.body || {});
    }));

    app.get('/api/props-shop', withAccount((accountId: string) => ctx.provider.getPropsShop(accountId)));
    app.post('/api/props-shop/purchase', withAccount((accountId: string, req: Request) => (
        ctx.provider.purchaseProps(accountId, req.body?.goodsId, req.body?.count, req.body?.expectedOffer)
    )));

    app.get('/api/game-mall', withAccount((accountId: string, req: Request) => (
        ctx.provider.getMallCatalog(accountId, req.query.slotType, req.query.subSlotType)
    )));

    app.post('/api/game-mall/purchase', withAccount((accountId: string, req: Request) => (
        ctx.provider.purchaseMallProduct(accountId, req.body?.goodsId, req.body?.count, req.body?.slotType, req.body?.expectedPrice)
    )));

    app.get('/api/mystery-shop', withAccount((accountId: string) => (
        ctx.provider.getMysteryShop(accountId)
    )));

    app.post('/api/mystery-shop/purchase', withAccount((accountId: string, req: Request) => (
        ctx.provider.purchaseMysteryOffer(accountId, req.body?.npcId)
    )));

    // 稀有商店（shop_id=8）：读取、看广告刷新、按位购买。
    // 刷新走 IaaService RequestAd → ReportAd，成功后等待 RefreshShopRefreshedNotify。
    app.get('/api/rare-shop', withAccount((accountId: string) => ctx.provider.getRareShop(accountId)));
    app.post('/api/rare-shop/refresh', withAccount((accountId: string) => ctx.provider.refreshRareShop(accountId)));
    app.post('/api/rare-shop/purchase', withAccount((accountId: string, req: Request) => (
        ctx.provider.purchaseRareShop(accountId, req.body?.index, req.body?.count, req.body?.expected)
    )));
}

module.exports = { mountCommerceRoutes };
