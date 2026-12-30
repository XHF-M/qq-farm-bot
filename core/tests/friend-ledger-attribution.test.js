/**
 * 好友线流水归因声明（F-55）。
 *
 * 依据上游 a3d56a49：写请求要自己声明「这笔钱/这个物品是干什么的」，不能让货币账本按方法名猜。
 * 好友线只有偷菜会动四币（被好友护主犬看护成功后的扣款），所以偷取标 direction:'out'；
 * 帮浇水/帮干活/放虫放草/用社交道具都不动四币，标 direction:'none'（账本据此把它们排除在归因候选之外）。
 *
 * 服务模块在加载时就把 sendMsgAsync 解构走了，必须先替换 dist/utils/network 的导出再 require 服务模块。
 */
const test = require('node:test');
const assert = require('node:assert');

const network = require('../dist/utils/network');
const { runWithRequestClass } = require('../dist/utils/request-context');
const { types, loadProto } = require('../dist/utils/proto');

test.before(async () => { await loadProto(); });

// 好友 api 懒加载 scheduler（只在这里用到 updateOperationLimits 等少数接口），换成桩避免拉起整条好友链路。
const schedulerPath = require.resolve('../dist/services/friend/scheduler');
require.cache[schedulerPath] = {
    id: schedulerPath,
    filename: schedulerPath,
    loaded: true,
    exports: {
        updateOperationLimits() {},
        isBadOperationLimitReached: () => false,
        getRemainingBadOperationTimes: () => 99,
        markBadOperationLimitReached() {},
        autoDisableHelpByExpLimit() {},
    },
};

const originalSend = network.sendMsgAsync;
const sends = [];
network.sendMsgAsync = async (service, method, body, options) => {
    sends.push({ service, method, options: options || {} });
    return { body: Buffer.alloc(0), meta: {} };
};

const friendApi = require('../dist/services/friend/api');

function lastAttribution() {
    const last = sends[sends.length - 1];
    assert.ok(last, '应该发出过一条请求');
    return { send: last, hint: last.options.ledgerAttribution };
}

test('面板入口（无环境班次）偷菜声明 steal.manual.harvest 且只解释扣款', async () => {
    sends.length = 0;
    await friendApi.stealHarvest(123, [1, 2]);
    const { send, hint } = lastAttribution();
    assert.equal(send.method, 'Harvest');
    assert.equal(hint.key, 'steal.manual.harvest');
    assert.equal(hint.direction, 'out');
    assert.equal(hint.method, 'PlantService.Harvest');
    assert.match(hint.label, /^好友农场 偷取好友作物/);
    assert.match(hint.summary, /^好友农场 偷取好友作物/);
});

test('后台任务（有环境班次）偷菜声明 steal.auto.harvest，与读取侧折叠正则对得上', async () => {
    sends.length = 0;
    await runWithRequestClass('farm', () => friendApi.stealHarvest(456, [3]));
    const { hint } = lastAttribution();
    assert.equal(hint.key, 'steal.auto.harvest');
    // currency-ledger.ts 的 HARVEST_EXPLICIT_KEY 只认 auto/manual 两种来源
    assert.match(hint.key, /^(?:farm|steal)\.(?:auto|manual)\.harvest$/);
});

test('帮好友浇水/干活/放虫放草/用社交道具都声明不产生四币变动', async () => {
    sends.length = 0;
    await friendApi.helpWater(789, [11]);
    await friendApi.helpFarming(789, [12]);
    await friendApi.putInsects(789, [13]);
    await friendApi.putWeeds(789, [14]);
    await friendApi.putSocialItem(789, 15, 20001);

    assert.deepEqual(sends.map(s => s.method), ['WaterLand', 'Farming', 'PutInsects', 'PutWeeds', 'PutSocialItem']);
    for (const send of sends) {
        const hint = send.options.ledgerAttribution;
        assert.ok(hint, `${send.method} 必须带 ledgerAttribution`);
        assert.equal(hint.direction, 'none', `${send.method} 不应参与四币归因`);
        assert.equal(hint.method, `PlantService.${send.method}`);
        assert.match(hint.key, /^(?:help|social)\.(?:auto|manual)\./);
        assert.match(hint.label, /^好友农场 /);
        assert.ok(hint.summary, 'summary 用于汇总文案');
    }
    assert.equal(sends[0].options.ledgerAttribution.key.endsWith('.water'), true);
    assert.equal(sends[1].options.ledgerAttribution.key.endsWith('.farming'), true);
    assert.equal(sends[2].options.ledgerAttribution.key.endsWith('.put_insects'), true);
    assert.equal(sends[3].options.ledgerAttribution.key.endsWith('.put_weeds'), true);
    assert.equal(sends[4].options.ledgerAttribution.key.startsWith('social.'), true);
});

test('只读请求（好友列表/进出门）不声明归因，避免给账本制造假候选', async () => {
    sends.length = 0;
    assert.equal(typeof types.GetAllFriendsRequest.encode, 'function');
    await friendApi.enterFriendFarm(321, 'low');
    await friendApi.leaveFriendFarm(321, 'low');
    for (const send of sends) {
        assert.equal(send.options.ledgerAttribution, undefined, `${send.method} 不该带归因`);
    }
});

test('teardown: 还原 sendMsgAsync', () => {
    network.sendMsgAsync = originalSend;
    assert.equal(typeof network.sendMsgAsync, 'function');
});
