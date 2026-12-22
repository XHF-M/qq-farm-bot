const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const CORE = path.join(__dirname, '..');
const WEB = path.join(CORE, '../web');

test('闪耀礼包可被识别为可使用道具', () => {
    const state = require('../dist/services/ranch/state');
    const items = state.inventory({
        bag: {
            physical_items: [
                { id: 300001, uid: 37312, count: 7, tab_id: 8, show: { sells: [], sell_cond: [] } },
                { id: 5001, uid: 37313, count: 1, tab_id: 8, show: { sells: [], sell_cond: [] } },
            ],
        },
    });
    assert.equal(items[0].name, '闪耀礼包');
    assert.equal(items[0].canUse, true);
    assert.equal(items[1].canUse, false);
});

test('UseRequest/UseReply 可携带闪耀礼包批次并解析使用奖励', async () => {
    const root = new protobuf.Root();
    await root.load(path.join(__dirname, '../src/proto/itempb.proto'), { keepCase: true });
    const requestType = root.lookupType('gamepb.itempb.UseRequest');
    const replyType = root.lookupType('gamepb.itempb.UseReply');

    const request = requestType.encode(requestType.create({
        item: { id: 300001, uid: 37312, count: 2 },
    })).finish();
    const decodedRequest = requestType.decode(request);
    assert.equal(Number(decodedRequest.item.id), 300001);
    assert.equal(Number(decodedRequest.item.uid), 37312);
    assert.equal(Number(decodedRequest.item.count), 2);

    const reply = replyType.decode(replyType.encode(replyType.create({
        used_items: [{ id: 300001, count: 2 }],
        items: [{ id: 7001, count: 100 }, { id: 1002, count: 10 }],
    })).finish());
    assert.equal(Number(reply.used_items[0].id), 300001);
    assert.equal(Number(reply.used_items[0].count), 2);
    assert.deepEqual(reply.items.map(item => [Number(item.id), Number(item.count)]), [[7001, 100], [1002, 10]]);

    const contract = require('../dist/services/ranch/contract');
    assert.ok(contract.ACTIONS.includes('useItem'));
});

test('背包 useItem 路由与领取闪耀礼包方法名按抓包注册', async () => {
    const source = fs.readFileSync(path.join(CORE, 'src/services/ranch/transport.ts'), 'utf8');
    assert.match(source, /useItem: \['itempb\.ItemService', 'Use', 'Use', 'UseReply'\]/);
    // 方法名与消息名以抓包为准：ClaimDecorRewards（复数）。
    assert.match(source, /claimDecorReward: \['ranchdecorpb\.RanchDecorService', 'ClaimDecorRewards', 'RanchClaimDecorRewards'\]/);

    const proto = require('../dist/utils/proto');
    await proto.loadProto();
    assert.ok(proto.types.UseRequest, 'UseRequest 未注册');
    assert.ok(proto.types.UseReply, 'UseReply 未注册');
    assert.ok(proto.types.RanchClaimDecorRewardsRequest, 'RanchClaimDecorRewardsRequest 未注册');
    assert.ok(proto.types.RanchClaimDecorRewardsReply, 'RanchClaimDecorRewardsReply 未注册');
});

test('前端动作白名单与背包面板已接上 useItem', () => {
    const ranchUtils = fs.readFileSync(path.join(WEB, 'src/utils/ranch.ts'), 'utf8');
    assert.match(ranchUtils, /^\s*'useItem',$/m);
    assert.match(ranchUtils, /useItem: \['uid', 'count'\]/);
    assert.match(ranchUtils, /useItem: \[\['uid', 'count'\]\]/);
    assert.match(ranchUtils, /canUse: item\.canUse === true/);

    const panel = fs.readFileSync(path.join(WEB, 'src/components/ranch/RanchBagPanel.vue'), 'utf8');
    assert.match(panel, /'useCan' \| 'useItem' \| 'place' \| 'sell'/);
    assert.match(panel, /else if \(item\.canUse\)/);
    assert.match(panel, /key: 'useItem', label: '使用'/);

    const actions = fs.readFileSync(path.join(CORE, 'src/services/ranch/actions.ts'), 'utf8');
    assert.match(actions, /action === 'useItem'/);
    assert.match(actions, /plan\.route = 'useItem'/);
});
