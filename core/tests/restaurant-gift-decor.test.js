const assert = require('node:assert/strict');
const test = require('node:test');

const { types, loadProto } = require('../dist/utils/proto');

/**
 * 指定好友送花（F-24）回归锁。
 *
 * 送花链路（tools/capture-20261230/README.md §⑤）：
 *   VisitService.EnterScene{host_gid, global_scene_id=3, reason=2, host_type=0}
 *   → ItemService.Use{item:{id, uid?, count:1}, target:{host_gid, use_config_id}}
 *   → VisitService.LeaveScene
 * 每束前查 CheckIntimacyWeeklyLimit：余量 0 跳过；查不到（普通好友可能不在密友服务里）
 * 仍照送，由 Use 回包裁决（1054003 摆满 / 1005030 亲密满）。
 * 摆放成功的判据看 UseReply：used_items 有量，或 restaurant(restaurantpb.RestaurantItemUseResult)
 * 的 social_items / remaining_capacity（该字段是「剩余摆放次数」，不是菜品份量）。
 */

// 打桩 transport：被测模块只通过 inScene/send 碰网络。必须先塞 require.cache 再 require 被测模块。
const transportPath = require.resolve('../dist/services/restaurant/transport');
const rpcCalls = [];
let useReplyFor = () => ({ used: true, remainingCapacity: 5 });
let useErrorFor = null;
let enterErrorFor = null;
require.cache[transportPath] = {
    id: transportPath,
    filename: transportPath,
    loaded: true,
    exports: {
        RESTAURANT_SCENE: 3,
        inScene: async (run) => run(null),
        send: async (service, method, payload) => {
            const call = { service, method, payload: Buffer.from(payload || Buffer.alloc(0)) };
            rpcCalls.push(call);
            if (method === 'EnterScene' && enterErrorFor) throw enterErrorFor(call);
            if (method === 'Use') {
                const error = useErrorFor ? useErrorFor(call) : null;
                if (error) throw error;
                const plan = useReplyFor(call);
                const body = { };
                if (plan.used) body.used_items = [{ id: '6021', count: '1' }];
                if (plan.socialItems || (plan.remainingCapacity !== undefined && plan.remainingCapacity !== null)) {
                    body.restaurant = types.RestaurantItemUseResult.fromObject({
                        social_items: plan.socialItems || [],
                        remaining_capacity: plan.remainingCapacity === undefined ? 0 : plan.remainingCapacity,
                    });
                }
                return { body: Buffer.from(types.UseReply.encode(types.UseReply.fromObject(body)).finish()) };
            }
            return { body: Buffer.alloc(0) };
        },
    },
};

// 自己的 gid：模块用它把自己从好友名单里剔掉。
const network = require('../dist/utils/network');
network.getUserState = () => ({ gid: '100000000000000001', globalSceneId: 3 });

const config = require('../dist/config/restaurant-automation');
const { runGiftDecor, giftTargets, giftStacks } = require('../dist/services/restaurant/auto-social');

test.before(async () => { await loadProto(); });

function reset() {
    rpcCalls.length = 0;
    useReplyFor = () => ({ used: true, remainingCapacity: 5 });
    useErrorFor = null;
    enterErrorFor = null;
}

function bagOf(entries) {
    return { item_bag: { items: entries.map(([id, count, uid, extra]) => ({ id, count, uid, ...extra })) } };
}

/** 一键造 deps：背包 + 周亲密度查询 + 日志收集。 */
function deps(bag, weekly = async () => ({ remaining: 350 })) {
    const logs = [];
    return {
        logs,
        deps: {
            getBag: async () => bag,
            fetchWeeklyIntimacy: weekly,
            log: (module, message) => logs.push({ module, message }),
        },
    };
}

test('送花配置：三个餐厅装饰花的 use_config_id 与每轮上限锁死', () => {
    assert.deepEqual(config.RESTAURANT_DECOR_GIFT_ITEMS, {
        6021: { name: '大麦', useConfigId: 602106 },
        6022: { name: '满堂红', useConfigId: 602206 },
        6023: { name: '彩蝶迎宾', useConfigId: 602306 },
    });
    assert.equal(config.MAX_DECOR_GIFTS_PER_ROUND, 3);
    assert.equal(config.MAX_DECOR_GIFT_GIDS, 100);
    assert.deepEqual(config.RESTAURANT_DECOR_GIFT_ITEM_NAMES, ['大麦', '满堂红', '彩蝶迎宾']);
});

test('送花配置：好友 gid 归一化丢掉非法项、去重、截到 100 个', () => {
    assert.deepEqual(config.restaurantDecorGiftGids(['1220537209', ' 1224669173 ', '1220537209']), ['1220537209', '1224669173']);
    // 0 开头、非数字、0 本身、超过 19 位都不是合法 gid
    assert.deepEqual(config.restaurantDecorGiftGids(['0122053', 'abc', 0, '12345678901234567890', '']), []);
    // 字符串按逗号/空白拆（面板手填更省事）
    assert.deepEqual(config.restaurantDecorGiftGids('1220537209, 1224669173 1221111111'), ['1220537209', '1224669173', '1221111111']);
    const many = Array.from({ length: 130 }, (_, i) => String(2000000000 + i));
    assert.equal(config.restaurantDecorGiftGids(many).length, 100);
    // 保存面板表单时走同一条归一化，非法 gid 不整单失败
    assert.deepEqual(config.normalizeRestaurantSetting('restaurant_decor_gift_gids', ['1220537209', 'x']), ['1220537209']);
});

test('送花目标：剔除自己和黑名单，名单为空就一个人都不送', () => {
    assert.deepEqual(giftTargets({ restaurant_decor_gift_gids: [] }), []);
    assert.deepEqual(
        giftTargets({ restaurant_decor_gift_gids: ['100000000000000001', '1220537209', '1224669173'] }, ['1224669173']),
        ['1220537209'],
    );
});

test('送花道具：只认 6021/6022/6023，跳过锁定与空堆，数量多的先送', () => {
    const stacks = giftStacks(bagOf([
        [6021, 2, 11],
        [6022, 9, 12],
        [6023, 1, 13, { locked: true }],
        [6024, 5, 14],
        [6021, 0, 15],
    ]));
    assert.deepEqual(stacks, [
        { itemId: 6022, uid: 12, count: 9 },
        { itemId: 6021, uid: 11, count: 2 },
    ]);
});

test('送花：没配好友时直接返回，一个 RPC 都不发', async () => {
    reset();
    const { deps: d } = deps(bagOf([[6021, 3, 11]]));
    const result = await runGiftDecor({}, {}, d);
    assert.deepEqual(result, { changed: false, detail: '未配置送花好友' });
    assert.equal(rpcCalls.length, 0);
});

test('送花：包里没有装饰花就跳过', async () => {
    reset();
    const { deps: d } = deps(bagOf([[6024, 5, 14]]));
    const result = await runGiftDecor({}, { restaurant_decor_gift_gids: ['1220537209'] }, d);
    assert.deepEqual(result, { changed: false, detail: '没有可送的装饰花' });
    assert.equal(rpcCalls.length, 0);
});

test('送花：本周亲密度已满就不进好友餐厅、不消耗道具', async () => {
    reset();
    const { deps: d, logs } = deps(bagOf([[6021, 3, 11]]), async () => ({ remaining: 0 }));
    const result = await runGiftDecor({}, { restaurant_decor_gift_gids: ['1220537209'] }, d);
    assert.equal(result.changed, false);
    assert.match(result.detail, /亲密度已满/);
    assert.equal(rpcCalls.filter(call => call.method === 'EnterScene').length, 0);
    assert.equal(rpcCalls.filter(call => call.method === 'Use').length, 0);
    assert.ok(logs.some(row => row.message.includes('本周大麦亲密度已满')));
});

/**
 * F-65：装饰花（6021/6022/6023）的 CheckIntimacyWeeklyLimit 回包**没有 remaining 字段**
 * （2026-12-31 真机抓包：只有 uid/period_start/period_end/flag；只有 6011 这类农场互动道具才有
 * remaining）。缺字段 = 这个道具没有周限额，绝不能当成 0，否则送花永远走「已满跳过」。
 */
test('送花：回包没有 remaining 字段（该道具无周限额）必须照常送，不能当成 0', async () => {
    reset();
    const { deps: d, logs } = deps(bagOf([[6021, 3, 11]]), async () => ({ uid: '1256214995', remaining: null, hasRemaining: false }));
    const result = await runGiftDecor({}, { restaurant_decor_gift_gids: ['1220537209'] }, d);
    assert.deepEqual(result, { changed: true, detail: '送出 1 束' });
    assert.deepEqual(rpcCalls.map(call => call.method), ['EnterScene', 'Use', 'LeaveScene']);
    // 没有限额不是「查不到」：不能打「查不到余量」的 warn 去误导排查
    assert.equal(logs.some(row => row.message.includes('查不到')), false);
});

test('送花：只有 remaining 真正 <= 0 才算已满（hasRemaining 明确为真）', async () => {
    reset();
    const { deps: d, logs } = deps(bagOf([[6021, 3, 11]]), async () => ({ uid: '1256214995', remaining: 0, hasRemaining: true }));
    const result = await runGiftDecor({}, { restaurant_decor_gift_gids: ['1220537209'] }, d);
    assert.equal(result.changed, false);
    assert.match(result.detail, /亲密度已满/);
    assert.equal(rpcCalls.filter(call => call.method === 'Use').length, 0);
    assert.ok(logs.some(row => row.message.includes('本周大麦亲密度已满')));
});

test('送花：查不到余量仍照送，由 Use 回包判定（普通好友不在密友服务里）', async () => {
    reset();
    const { deps: d } = deps(bagOf([[6021, 3, 11]]), async () => { throw new Error('boom'); });
    const result = await runGiftDecor({}, { restaurant_decor_gift_gids: ['1220537209'] }, d);
    assert.deepEqual(result, { changed: true, detail: '送出 1 束' });
    const sequence = rpcCalls.map(call => call.method);
    assert.deepEqual(sequence, ['EnterScene', 'Use', 'LeaveScene']);
    assert.equal(Number(types.UseRequest.decode(rpcCalls[1].payload).target.use_config_id), 602106);
});

test('送花：没有余量查询函数（密友服务不可用）也照送', async () => {
    reset();
    const logs = [];
    const result = await runGiftDecor({}, { restaurant_decor_gift_gids: ['1220537209'] }, {
        getBag: async () => bagOf([[6021, 3, 11]]),
        fetchWeeklyIntimacy: null,
        log: (module, message) => logs.push({ module, message }),
    });
    assert.equal(result.changed, true);
    assert.equal(rpcCalls.filter(call => call.method === 'Use').length, 1);
});

test('送花：查不到余量照送时，服务端回 1005030（本周亲密度满）只跳过该好友', async () => {
    reset();
    useErrorFor = () => Object.assign(new Error('本周亲密度已满'), { code: 1005030 });
    const { deps: d, logs } = deps(bagOf([[6021, 3, 11]]), async () => { throw new Error('boom'); });
    const result = await runGiftDecor({}, { restaurant_decor_gift_gids: ['1220537209'] }, d);
    assert.equal(result.changed, false);
    assert.match(result.detail, /部分好友暂不可送/);
    assert.ok(logs.some(row => row.message.includes('仍尝试送花，由服务端判定')));
});

test('送花：进好友餐厅 → Use 带 use_config_id → 退场景，每轮最多 3 束', async () => {
    reset();
    const targets = ['1220537209', '1224669173', '1221111111', '1222222222'];
    const { deps: d } = deps(bagOf([[6021, 10, 11]]));
    const result = await runGiftDecor({}, { restaurant_decor_gift_gids: targets }, d);
    assert.deepEqual(result, { changed: true, detail: '送出 3 束' });
    const sequence = rpcCalls.map(call => call.method);
    assert.deepEqual(sequence, [
        'EnterScene', 'Use', 'LeaveScene',
        'EnterScene', 'Use', 'LeaveScene',
        'EnterScene', 'Use', 'LeaveScene',
    ]);
    const enter = types.VisitEnterSceneRequest.decode(rpcCalls[0].payload);
    assert.equal(String(enter.host_gid), targets[0]);
    assert.equal(enter.global_scene_id, 3);
    assert.equal(enter.reason, 2);
    const use = types.UseRequest.decode(rpcCalls[1].payload);
    assert.equal(Number(use.item.id), 6021);
    assert.equal(Number(use.item.count), 1);
    assert.equal(Number(use.item.uid), 11);
    assert.equal(Number(use.target.host_gid), Number(targets[0]));
    // 关键：好友餐厅里必须带 use_config_id，否则服务端回 1020001「网络繁忙」
    assert.equal(Number(use.target.use_config_id), 602106);
});

test('送花：回包 remaining_capacity=0 也不当跳过依据（语义未验证，能送就送）', async () => {
    reset();
    useReplyFor = () => ({ used: true, remainingCapacity: 0 });
    const { deps: d } = deps(bagOf([[6021, 10, 11]]));
    const result = await runGiftDecor({}, { restaurant_decor_gift_gids: ['1220537209', '1224669173'] }, d);
    assert.deepEqual(result, { changed: true, detail: '送出 2 束' });
    assert.equal(rpcCalls.filter(call => call.method === 'Use').length, 2);
});

test('送花：回包带 social_items（每餐厅每 placer 3 条）不影响扣花计数', async () => {
    reset();
    useReplyFor = () => ({
        used: true,
        remainingCapacity: 2,
        socialItems: [
            { instance_id: 1, item_id: 6021, placer_gid: '100000000000000001', use_config_id: 602106 },
        ],
    });
    const { deps: d } = deps(bagOf([[6021, 10, 11]]));
    const result = await runGiftDecor({}, { restaurant_decor_gift_gids: ['1220537209'] }, d);
    assert.deepEqual(result, { changed: true, detail: '送出 1 束' });
});

test('送花：1054003 这类业务错误只跳过该好友，接着送下一个（已进场就要离场）', async () => {
    reset();
    useErrorFor = (call) => {
        const use = types.UseRequest.decode(call.payload);
        if (String(use.target.host_gid) === '1220537209') {
            return Object.assign(new Error('网络繁忙'), { code: 1054003 });
        }
        return null;
    };
    const { deps: d } = deps(bagOf([[6021, 10, 11]]));
    const result = await runGiftDecor({}, { restaurant_decor_gift_gids: ['1220537209', '1224669173'] }, d);
    assert.equal(result.changed, true);
    assert.match(result.detail, /送出 1 束/);
    // 失败那次也要退场景，不能把账号留在别人家
    assert.equal(rpcCalls.filter(call => call.method === 'EnterScene').length, 2);
    assert.equal(rpcCalls.filter(call => call.method === 'LeaveScene').length, 2);
});

test('送花：回包证明不了消耗就不算成功（避免下轮重复扣花）', async () => {
    reset();
    useReplyFor = () => ({ used: false });
    const { deps: d } = deps(bagOf([[6021, 10, 11]]));
    const result = await runGiftDecor({}, { restaurant_decor_gift_gids: ['1220537209'] }, d);
    assert.equal(result.changed, false);
    assert.match(result.detail, /送花回包未确认消耗/);
});

test('送花：Use 回 1000020 跳过该好友，不换参数重试（上游 ceaabbcc 口径）', async () => {
    reset();
    useErrorFor = () => Object.assign(new Error('参数错误'), { code: 1000020 });
    const { deps: d, logs } = deps(bagOf([[6022, 4, 12]]));
    const result = await runGiftDecor({}, { restaurant_decor_gift_gids: ['1220537209'] }, d);
    assert.equal(result.changed, false);
    assert.match(result.detail, /部分好友暂不可送/);
    // 1000020 不在 RETRY_USE_CODES 里：只发一次 Use，不再拿不带 uid 的候选重试
    assert.equal(rpcCalls.filter(call => call.method === 'Use').length, 1);
    // 这一次是进了场景才失败的，离场照发，别把账号留在别人家
    assert.equal(rpcCalls.filter(call => call.method === 'LeaveScene').length, 1);
    assert.ok(logs.some(row => row.message.includes('跳过')));
});

test('送花：进场直接被拒（1000020）按跳过处理，且不补发 LeaveScene', async () => {
    reset();
    enterErrorFor = () => Object.assign(new Error('目标玩家不在场景里'), { code: 1000020 });
    const { deps: d } = deps(bagOf([[6021, 3, 11]]));
    const result = await runGiftDecor({}, { restaurant_decor_gift_gids: ['1220537209', '1224669173'] }, d);
    assert.equal(result.changed, false);
    assert.match(result.detail, /部分好友暂不可送/);
    assert.equal(rpcCalls.filter(call => call.method === 'Use').length, 0);
    // 没进场就没有离场可发：两个好友各被拒一次，LeaveScene 必须是 0
    assert.equal(rpcCalls.filter(call => call.method === 'EnterScene').length, 2);
    assert.equal(rpcCalls.filter(call => call.method === 'LeaveScene').length, 0);
});

test('送花：进场超时（无错误码）保守补一次离场，仍按失败上报', async () => {
    reset();
    enterErrorFor = () => new Error('EnterScene timeout');
    const { deps: d } = deps(bagOf([[6021, 3, 11]]));
    const result = await runGiftDecor({}, { restaurant_decor_gift_gids: ['1220537209'] }, d);
    assert.equal(result.changed, false);
    assert.match(result.detail, /送花失败/);
    assert.equal(rpcCalls.filter(call => call.method === 'EnterScene').length, 1);
    assert.equal(rpcCalls.filter(call => call.method === 'LeaveScene').length, 1);
});

test('送花：多个好友共用一束花库存，送完就停', async () => {
    reset();
    const { deps: d } = deps(bagOf([[6023, 2, 13]]));
    const result = await runGiftDecor({}, { restaurant_decor_gift_gids: ['1220537209', '1224669173', '1221111111'] }, d);
    assert.deepEqual(result, { changed: true, detail: '送出 2 束' });
    assert.equal(rpcCalls.filter(call => call.method === 'Use').length, 2);
    for (const call of rpcCalls.filter(item => item.method === 'Use')) {
        assert.equal(Number(types.UseRequest.decode(call.payload).target.use_config_id), 602306);
    }
});
