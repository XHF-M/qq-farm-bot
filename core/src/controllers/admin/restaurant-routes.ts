import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

/**
 * 餐厅（常驻玩法，2026-12-28 上线）。
 *
 * 餐厅和牧场、农场一样是「全局场景」，不是活动中心的子玩法：
 * 协议见 core/src/proto/restaurantpb.proto，场景切换见 core/src/services/restaurant/transport.ts。
 * 开业战令 2026122801 / 成长基金 2026123001 / 2026123101 仍然在活动目录里，这里只管餐厅本体。
 */

const { createAuthRequired, getAccId, handleApiError, sendApiErrorCode } = require('./middleware');
const { getRestaurantLevels } = require('./restaurant-levels');

function mountRestaurantRoutes(app: Application, ctx: AdminContext): void {
    const authRequired = createAuthRequired(ctx);

    const mountGet = (path: string, providerMethod: string) => {
        app.get(path, authRequired, async (req: Request, res: Response) => {
            const id = getAccId(ctx, req);
            if (!id) return sendApiErrorCode(res, 400, 'MISSING_ACCOUNT_ID', 'Missing x-account-id');
            try {
                const data = await (ctx.provider as any)[providerMethod](id);
                res.json({ ok: true, data });
            } catch (e: any) {
                handleApiError(res, e);
            }
        });
    };

    mountGet('/api/restaurant', 'getRestaurantActivity');
    mountGet('/api/restaurant/recipes', 'getRestaurantRecipes');
    mountGet('/api/restaurant/staff', 'getRestaurantStaff');
    mountGet('/api/restaurant/build', 'getRestaurantBuild');
    // 快照里偷学/可研发这两块各要额外读 1~2 个 RPC，所以默认不读，由前端按需带 ?study=1 / ?research=1。
    // 取值写错直接 400：拼错的参数如果静默返回"少一块数据"的快照，前端只会以为没东西可做。
    const FLAG_TRUE = ['1', 'true', 'yes', 'on'];
    const FLAG_FALSE = ['0', 'false', 'no', 'off'];
    const parseFlag = (value: unknown, name: string): boolean => {
        const raw = String(value ?? '').trim().toLowerCase();
        if (!raw) return false;
        if (FLAG_TRUE.includes(raw)) return true;
        if (FLAG_FALSE.includes(raw)) return false;
        const err: any = new Error(`${name} 取值无效：${raw}（可用 1/0）`);
        err.httpStatus = 400;
        throw err;
    };
    const sendSnapshot = async (
        req: Request,
        res: Response,
        preset: { research?: boolean } = {},
    ): Promise<void> => {
        const id = getAccId(ctx, req);
        if (!id) {
            sendApiErrorCode(res, 400, 'MISSING_ACCOUNT_ID', 'Missing x-account-id');
            return;
        }
        let options: { study?: boolean, research?: boolean };
        try {
            options = {
                study: parseFlag(req.query.study, 'study'),
                // preset.research=true 的路由（可研发清单）固定读菜谱，其余按 ?research=1。
                research: preset.research === true ? true : parseFlag(req.query.research, 'research'),
            };
        } catch (e: any) {
            sendApiErrorCode(res, 400, 'INVALID_ARGUMENT', e.message);
            return;
        }
        try {
            const data = await ctx.provider.getRestaurantAutomationSnapshot(id, options);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    };
    app.get('/api/restaurant/automation', authRequired, (req: Request, res: Response) => (
        sendSnapshot(req, res)
    ));
    // 餐厅生涯（CareerInfoGet global_scene_id=3），Worker 内切场景后查官方 RestaurantCareerInfo。
    mountGet('/api/restaurant/career', 'getRestaurantCareer');
    // 自动化页的「可研发」清单：这条路由本身就是"要可研发清单"，research 固定为 true
    // （多读一次 GetAllRecipeProgress），study 可叠 ?study=1。
    // 只要基础项就别走这条，用 /api/restaurant/automation（不传参数即为基础快照）。
    app.get('/api/restaurant/automation/researchable', authRequired, (req: Request, res: Response) => (
        sendSnapshot(req, res, { research: true })
    ));
    mountGet('/api/restaurant/study', 'getRestaurantStudy');
    // 餐厅任务：taskpb + global_scene_id=3，只含 500001+（成长）/ 600001+（每日）。
    // 农场主线（101046 等级提升至138级）不会出现在这里。
    mountGet('/api/restaurant/tasks', 'getRestaurantTasks');
    // 餐厅活动：开业大吉（operate_type 82/83）+ 爆单计划（76），activityList game_scene_id=3
    mountGet('/api/restaurant/activities', 'getRestaurantActivities');
    // 餐厅商城：slot 8=礼包商店 / 9=限时商店（mallpb，global_scene_id=3）
    mountGet('/api/restaurant/mall', 'getRestaurantMall');

    // 装修房间的展示几何（F-51）：zone 规则/房间矩形/栅格投影/家具占格，纯静态常量，
    // 不经过 provider、不唤醒 worker、不占账号队列。数据一次给全，供 F-46 的装修房间可视化用。
    app.get('/api/restaurant/levels', authRequired, (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return sendApiErrorCode(res, 400, 'MISSING_ACCOUNT_ID', 'Missing x-account-id');
        try {
            res.json({ ok: true, data: getRestaurantLevels() });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // 好友餐厅一览：?force=1 跳过 60 秒缓存强制重拉（好友页的「刷新」用它）。
    app.get('/api/restaurant/friends', authRequired, async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return sendApiErrorCode(res, 400, 'MISSING_ACCOUNT_ID', 'Missing x-account-id');
        try {
            const force = ['1', 'true', 'yes'].includes(String(req.query.force || '').toLowerCase());
            const data = await ctx.provider.getRestaurantFriends(id, force);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    const post = (path: string, handler: (accountId: string, req: Request) => Promise<any>) => {
        app.post(path, authRequired, async (req: Request, res: Response) => {
            const id = getAccId(ctx, req);
            if (!id) return sendApiErrorCode(res, 400, 'MISSING_ACCOUNT_ID', 'Missing x-account-id');
            try {
                const data = await handler(id, req);
                res.json({ ok: true, data });
            } catch (e: any) {
                handleApiError(res, e);
            }
        });
    };

    // 餐厅每日分享（share_id=204，奖励外卖道具 80041:1）：只发一次 ReportShare 确认 doc_id
    post('/api/restaurant/share/probe', (accountId, req) => (
        ctx.provider.probeRestaurantDailyShare(accountId, req.body?.docId)
    ));
    // 领餐厅每日分享礼包：已分享则直接领，未分享先补上报
    post('/api/restaurant/share/claim', (accountId, req) => (
        ctx.provider.claimRestaurantDailyShare(accountId, req.body?.force === true)
    ));
    // 统一动作入口：body = { action, ...payload }
    //   create / trial / revealRecipe / hire / previewLayout / saveLayout / buyMallGoods /
    //   claimOpeningTask|claimOpeningTier|claimOpeningAll / claimBattlePass|claimBattlePassAll /
    //   visitFriend / markRecipeViewed / markResearchableRedDot / markResearchPopupViewed
    post('/api/restaurant/action', (accountId, req) => {
        const { action, ...input } = req.body || {};
        return ctx.provider.operateRestaurantAction(accountId, action, input);
    });
    // 模拟顾客落座：ProcessOrders { orders: [{ place_id, client_order_id }] }，body 可给 count。
    post('/api/restaurant/orders/place', (accountId, req) => (
        ctx.provider.placeRestaurantOrders(accountId, req.body?.payload || req.body)
    ));
    // 结算入座顾客：ProcessOrders 是唯一真正落金币/经验的入口。
    post('/api/restaurant/orders/process', (accountId, req) => (
        ctx.provider.processRestaurantOrders(accountId, req.body?.payload)
    ));
    // 补货：body 给 slot，或 all=true 全部补。
    post('/api/restaurant/dish/restock', (accountId, req) => (
        ctx.provider.restockRestaurantDish(accountId, req.body?.slot, req.body?.all)
    ));
    // 上架：slotId + dishId（ReplaceDish）。
    post('/api/restaurant/dish/replace', (accountId, req) => (
        ctx.provider.replaceRestaurantDish(accountId, req.body?.slotId, req.body?.dishId)
    ));
    // 回收：slotId + dishId + count（RecycleDish）。
    post('/api/restaurant/dish/recycle', (accountId, req) => (
        ctx.provider.recycleRestaurantDish(accountId, req.body?.slotId, req.body?.dishId, req.body?.count)
    ));
    // 开始研发一道菜：body 给 dishId（ResearchRecipe）。已学会/研发中/不可研发会直接 skipped。
    post('/api/restaurant/dish/research', (accountId, req) => (
        ctx.provider.researchRestaurantDish(accountId, req.body?.dishId)
    ));
    // 加速研发：body 给 dishId + count（消耗时钟道具 1035 的个数），走 SpeedUpRecipeResearch。
    post('/api/restaurant/dish/research/speed-up', (accountId, req) => (
        ctx.provider.speedUpRestaurantResearch(accountId, req.body?.dishId, req.body?.count)
    ));
    // 自动上架：把已学会但未上架的菜摆到同类型槽位（空槽优先，否则只替换更弱的菜）；body 可给 dishId 限定一道。
    post('/api/restaurant/dish/auto-list', (accountId, req) => (
        ctx.provider.autoListRestaurantDish(accountId, req.body?.dishId)
    ));
    // 清垃圾（CleanTrash）。
    post('/api/restaurant/trash/clean', accountId => ctx.provider.cleanRestaurantTrash(accountId));
    // 领工资：employmentIds 为空表示领全部可领。
    post('/api/restaurant/wage/claim', (accountId, req) => (
        ctx.provider.claimRestaurantWage(accountId, req.body?.employmentIds)
    ));
    // 领离线结算：离线收益靠 ProcessOrders 入账，这里做前置校验再调结算。
    post('/api/restaurant/offline/claim', accountId => ctx.provider.claimRestaurantOffline(accountId));
    // 手动领餐厅任务：force=true 时绕过自动化开关（手点即意图）
    post('/api/restaurant/tasks/claim', accountId => ctx.provider.claimRestaurantTasks(accountId, true));
    // ---- 偷学（RestaurantStudyService）----
    // 看某好友有哪些菜可以学：{hostGid, hostType?}
    post('/api/restaurant/study/candidates', (accountId, req) => (
        ctx.provider.getRestaurantStudyCandidates(accountId, req.body?.hostGid, req.body?.hostType)
    ));
    // 派学：{hostGid, dishId, hostType?}
    post('/api/restaurant/study/dispatch', (accountId, req) => (
        ctx.provider.dispatchRestaurantStudy(accountId, req.body?.hostGid, req.body?.dishId, req.body?.hostType)
    ));
    // 召回：{dispatchId}
    post('/api/restaurant/study/recall', (accountId, req) => (
        ctx.provider.recallRestaurantStudy(accountId, req.body?.dispatchId)
    ));
    // 交学费（结算 pending 熟练度）：{dispatchId}
    post('/api/restaurant/study/tuition', (accountId, req) => (
        ctx.provider.payRestaurantStudyTuition(accountId, req.body?.dispatchId)
    ));
    // 曝光偷学者：{hostGid, learnerGid, dispatchId}
    post('/api/restaurant/study/expose', (accountId, req) => (
        ctx.provider.exposeRestaurantLearner(accountId, req.body?.hostGid, req.body?.learnerGid, req.body?.dispatchId)
    ));
}

module.exports = { mountRestaurantRoutes };
