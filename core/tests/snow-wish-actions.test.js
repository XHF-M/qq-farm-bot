const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const {
    createSnowWishAutomation,
    isSnowWishAutomationEnabled,
    snowWishAutoConfigChanged,
    SNOW_WISH_AUTOMATION_KEYS,
    SNOW_WISH_CHECK_INTERVAL_MS,
} = require('../dist/services/snow-wish-auto');
const {
    DEFAULT_ACCOUNT_CONFIG,
    normalizeAccountConfig,
} = require('../dist/models/store/shared-state');
const {
    SNOW_WISH_ACTIVITY_BEGIN_SEC,
    SNOW_WISH_ACTIVITY_END_SEC,
    isSnowWishActivityActive,
    normalizeSnowWishSwitches,
} = require('../dist/config/snow-wish-activity-window');

// 雪乡围炉写动作回归锁：
// - 自动任务只在不消耗货币的动作上默认开启，自动单抽必须显式打开且受券数/每日上限约束；
// - 有福同享 cmd 70/71/74 必须落在 AutumnOperateRequest 的 153/154/157 字段；
// - 活动结束后配置开关必须归一化为关闭。

const SERVER_TIME = 1798600000; // 2026-12-30 12:26 UTC，落在活动窗口内
const SHIFT_SEC = 8 * 3600;

function state(overrides = {}) {
    return {
        active: true,
        tickets: 0,
        dailyWishCount: 0,
        dailyWishLimit: 300,
        singleCost: 10,
        ticketMall: { available: true, exhausted: false },
        ...overrides,
    };
}

function harness(initial, options = {}) {
    const calls = [];
    const logs = [];
    let current = initial;
    // 有福同享是独立活动（2026122204），自动化通过 getShareState/share-reward 服务读写
    let shareState = options.shareState || { active: true, canShare: true, canClaimDaily: true, canClaimMilestones: false };
    const automation = createSnowWishAutomation({
        getState: async () => {
            calls.push('getState');
            return current;
        },
        claimTicket: async () => {
            calls.push('claimTicket');
            current = { ...current, tickets: current.tickets + 1, ticketMall: { available: false, exhausted: true } };
            return { claimed: true, rewards: [{ id: 1056, name: '祈愿券', count: 1 }], state: current };
        },
        getShareState: async () => {
            calls.push('getShareState');
            return shareState;
        },
        share: async () => {
            calls.push('share');
            return { result: { granted_score: '5' }, rewards: [] };
        },
        claimDaily: async () => {
            calls.push('claimDaily');
            return { rewards: [{ id: 1055, name: '星尘', count: 1 }] };
        },
        claimMilestones: async () => {
            calls.push('claimMilestones');
            return { rewards: [] };
        },
        doWish: async (count) => {
            calls.push(`doWish:${count}`);
            if (options.wishThrows) throw new Error('扣费失败');
            current = { ...current, tickets: current.tickets - count * 10, dailyWishCount: current.dailyWishCount + count };
            return {
                count,
                normalRewards: [{ goodsId: 1, isNew: true, items: [{ id: 9001, name: '雪乡摆件', count: 1 }] }],
                specialRewards: [],
                dropRewards: [],
                costs: [],
            };
        },
        getServerTimeSec: () => SERVER_TIME,
        log: (module, message, meta) => logs.push({ module, message, meta }),
        sleep: async () => {},
    });
    return { automation, calls, logs, getStateNow: () => current };
}

test('snow wish automation claims free ticket and share rewards, skips wish by default', async () => {
    const { automation, calls, logs } = harness(state({ tickets: 30 }), {
        shareState: { active: true, canShare: true, canClaimDaily: true, canClaimMilestones: true },
    });
    const summary = await automation.run({ claimTicket: true, shareReward: true, autoWish: false });

    assert.equal(summary.claimTicket?.claimed, true);
    assert.ok(summary.share);
    assert.equal(summary.wish, null);
    assert.deepEqual(
        calls.filter(c => c !== 'getState'),
        ['claimTicket', 'getShareState', 'share', 'claimDaily', 'claimMilestones'],
    );
    assert.ok(logs.some(entry => entry.message.includes('每日祈愿券')));
    assert.ok(logs.some(entry => entry.message.includes('有福同享分享成功')));
    assert.equal(logs.some(entry => entry.message.includes('自动单抽')), false);
});

test('snow wish automation draws once only when tickets reach the single cost', async () => {
    const pool = harness(state({ tickets: 9 }));
    const notEnough = await pool.automation.run({ claimTicket: false, shareReward: false, autoWish: true });
    assert.equal(notEnough.wish, null);
    assert.equal(pool.calls.includes('doWish:1'), false);

    const ready = harness(state({ tickets: 10 }));
    const result = await ready.automation.run({ claimTicket: false, shareReward: false, autoWish: true });
    assert.equal(result.wish?.count, 1);
    assert.deepEqual(ready.calls.filter(c => c !== 'getState'), ['doWish:1']);
    assert.equal(ready.getStateNow().tickets, 0);
    assert.ok(ready.logs.some(entry => entry.message.includes('雪乡摆件')));
});

test('snow wish automation stops drawing at the daily cap and survives a failed draw', async () => {
    const capped = harness(state({ tickets: 100, dailyWishCount: 300 }));
    const result = await capped.automation.run({ claimTicket: false, shareReward: false, autoWish: true });
    assert.equal(result.wish, null);
    assert.equal(capped.calls.includes('doWish:1'), false);
    assert.ok(capped.logs.some(entry => entry.message.includes('已达上限')));

    const failing = harness(state({ tickets: 40 }), { wishThrows: true });
    const failed = await failing.automation.run({ claimTicket: false, shareReward: false, autoWish: true });
    assert.equal(failed.wish, null);
    assert.ok(failing.logs.some(entry => entry.meta?.result === 'error' && String(entry.message).includes('扣费失败')));
});

test('snow wish automation skips every action once the activity is over', async () => {
    const { automation, calls, logs } = harness(state({ active: false, tickets: 200 }));
    const summary = await automation.run({ claimTicket: true, shareReward: true, autoWish: true });
    assert.deepEqual(summary, { claimTicket: null, share: null, claimDaily: null, claimMilestones: null, wish: null });
    assert.deepEqual(calls, ['getState']);
    assert.ok(logs.some(entry => entry.meta?.action === 'inactive'));
});

test('snow wish automation switches are wired into config defaults and normalization', () => {
    for (const key of SNOW_WISH_AUTOMATION_KEYS) {
        assert.equal(Object.hasOwn(DEFAULT_ACCOUNT_CONFIG.automation, key), true, `missing default ${key}`);
    }
    // 免费动作默认开，消耗祈愿券的自动单抽默认关。
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.snow_wish_auto_claim_ticket, true);
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.snow_wish_auto_share_reward, true);
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.snow_wish_auto_wish, false);

    const enabled = isSnowWishAutomationEnabled({ snow_wish_auto_claim_ticket: true });
    assert.equal(enabled, true);
    assert.equal(isSnowWishAutomationEnabled({ snow_wish_auto_wish: false }), false);
    assert.equal(snowWishAutoConfigChanged({ snow_wish_auto_wish: false }, { snow_wish_auto_wish: true }), true);
    assert.equal(snowWishAutoConfigChanged({ snow_wish_auto_wish: true }, { snow_wish_auto_wish: true }), false);

    const normalized = normalizeAccountConfig({
        automation: { snow_wish_auto_claim_ticket: false, snow_wish_auto_wish: true },
    });
    assert.equal(normalized.automation.snow_wish_auto_claim_ticket, false);
    assert.equal(normalized.automation.snow_wish_auto_wish, true);
    assert.ok(SNOW_WISH_CHECK_INTERVAL_MS > 0);
});

test('snow wish switches are forced off after the activity window closes', () => {
    assert.equal(isSnowWishActivityActive(SNOW_WISH_ACTIVITY_BEGIN_SEC), true);
    assert.equal(isSnowWishActivityActive(SNOW_WISH_ACTIVITY_END_SEC), true);
    assert.equal(isSnowWishActivityActive(SNOW_WISH_ACTIVITY_BEGIN_SEC - 1), false);
    assert.equal(isSnowWishActivityActive(SNOW_WISH_ACTIVITY_END_SEC + 1), false);

    const inWindow = { snow_wish_auto_claim_ticket: true, snow_wish_auto_wish: true };
    normalizeSnowWishSwitches(inWindow, SNOW_WISH_ACTIVITY_BEGIN_SEC + 60);
    assert.deepEqual(inWindow, { snow_wish_auto_claim_ticket: true, snow_wish_auto_wish: true });

    const after = { snow_wish_auto_claim_ticket: true, snow_wish_auto_wish: true };
    normalizeSnowWishSwitches(after, SNOW_WISH_ACTIVITY_END_SEC + 60);
    assert.deepEqual(after, { snow_wish_auto_claim_ticket: false, snow_wish_auto_wish: false });
});

test('share reward operate envelopes land on field 153/154/157 of AutumnOperateRequest', async () => {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/autumn-activities.proto'),
        path.join(__dirname, '../src/proto/activitypb.proto'),
        path.join(__dirname, '../src/proto/snow-wish.proto'),
        path.join(__dirname, '../src/proto/corepb.proto'),
    ], { keepCase: true });
    const T = root.lookupType('gamepb.activitypb.AutumnOperateRequest');
    const encode = (operateType, extra) => Buffer.from(T.encode(T.create({ activity_id: 2026122204, operate_type: operateType, ...extra })).finish()).toString('hex');

    // cmd 70 share -> 153 (tag = 153<<3|2 = 0x4ca = ca 09)
    assert.equal(encode(70, { share_reward_share: {} }), '08dcd790c6071046ca0900');
    // 分享必须带 item_uid(1)/item_id(2)，98 客户端 WishShareManager.reqShare 口径
    assert.equal(
        encode(70, { share_reward_share: { item_uid: '1234567890123456789', item_id: 1056 } }),
        '08dcd790c6071046ca090d' + '089582a6efc79e849111' + '10a008'
    );
    // cmd 71 milestones -> 154 (tag = d2 09)
    assert.equal(encode(71, { share_reward_claim_milestones: {} }), '08dcd790c6071047d20900');
    // cmd 74 daily -> 157 (tag = ea 09)
    assert.equal(encode(74, { share_reward_claim_daily: {} }), '08dcd790c607104aea0900');
});

test('snow wish routes expose the manual actions and worker plumbing exists', () => {
    const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    const routes = read('src/controllers/admin/commerce-routes.ts');
    // 祈愿面板只剩祈愿 + 每日免费券；有福同享走独立活动路由
    for (const action of ['claim-ticket', 'wish']) {
        assert.ok(routes.includes(`'${action}'`), `route whitelist missing ${action}`);
    }
    assert.match(routes, /app\.post\('\/api\/activities\/snow-wish\/:action'/);
    assert.match(routes, /operateSnowWishActivity\(accountId, action, req\.body/);
    assert.match(routes, /app\.get\('\/api\/activities\/share-reward\/:activityId'/);

    const provider = read('src/runtime/data-provider.ts');
    assert.match(provider, /operateSnowWishActivity:/);

    const worker = read('src/core/worker.ts');
    assert.match(worker, /case 'operateSnowWishActivity'/);
    assert.match(worker, /startSnowWishTimer\(\);/);
    assert.match(worker, /queuePeriodicCheck\('snow_wish', runSnowWishTick\)/);
    // 有福同享在自动化里通过 share-reward-activity 读写 2026122204
    assert.match(worker, /share-reward-activity/);
    assert.match(worker, /'2026122204'/);

    const service = read('src/services/snow-wish.ts');
    assert.match(service, /purchaseMallGoods\(TICKET_MALL_GOODS_ID, 1\)/);
    assert.match(service, /reportShareOnce\(view\.shareId, MALL_SHARE_SCENE\)/);
    assert.match(service, /sendWishOperate\(106, 'wish_do', \{ count: n \}\)/);
    assert.match(service, /SNOW_WISH_TICKET_NOT_ENOUGH/);
    // 有福同享已经拆出雪乡服务，避免两处实现漂移
    assert.equal(/shareSnowWish|claimShareDaily|claimShareMilestones/.test(service), false);
    assert.equal(/SHARE_ACTIVITY_ID/.test(service), false);
});

test('share reward item links drive the share request and fall back to an empty body', () => {
    const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    const service = read('src/services/share-reward-activity.ts');
    assert.match(service, /item_links/);
    assert.match(service, /item_uid: target\.itemUid/);
    assert.match(service, /item_id: target\.itemId/);
    // 服务端判参数错误（1034005）时退回空消息，兼容老活动口径
    assert.match(service, /1034005/);

    const instances = JSON.parse(read('src/activity-data/share-reward-instances.json'));
    const snow = instances.find(entry => entry.activityId === '2026122204');
    assert.ok(snow, '雪乡有福同享 2026122204 必须登记为独立活动实例');
    assert.equal(snow.groupId, '2026122200');
    // 雪乡分享必须带 item_uid/item_id；服务端 item_links 恒空时直接给明确文案，不撞 1034005
    assert.equal(snow.shareMode, 'item_link');
    assert.match(service, /SHARE_REWARD_NOTHING_TO_SHARE/);
    assert.match(service, /shareMode\(instance\) === 'item_link'[\s\S]{0,220}itemLinks\.some/);

    const registry = read('src/services/activity-gameplay-registry.ts');
    // 2026122204 归 happy（独立卡片），不再算雪乡祈愿的子活动
    assert.match(registry, /gameplayKey: 'happy'[\s\S]{0,160}2026122204/);
    assert.equal(/gameplayKey: 'snowwish'[\s\S]{0,200}2026122204/.test(registry), false);

    const directory = read('src/services/activity-center.ts');
    assert.match(directory, /withShareRewardWindows/);
});
