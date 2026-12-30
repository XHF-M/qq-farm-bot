const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

// 场景背包（itempb.ItemService.GetBag / GetBagTab）协议回归锁。
// 字节取自 2026-12-30 17:33 真机抓包 1798623219401694-127-1-websocket.reqable 的帧 #65 / #183（286B）
// 与帧 #53（24B），解码方式见 tools/decode-reqable-capture.mjs。
//
// 为什么锁这两条：
//   1. itempb.ItemService 在 proto 里没声明 service，GetBag/GetBagTab 的请求回包只能靠同名启发解析；
//      而 GetBagReply / GetBagTabReply 在 ranchpb 与 restaurantpb 各有一份，全局唯一启发会失效。
//      真机回包每个条目都带 field 12 = 10，只有 ranchpb.Item 有这个字段（int64 tab_id = 12），
//      且与 GetBagTabReply 的 tab_id=10 对得上 —— 所以 ItemService.GetBag 用的是 ranchpb 那套消息。
//      谁要是把 ranchpb.Item.tab_id 挪号或删掉，这条用例就会红。
//   2. physical_items / virtual_items 的分界（field 1 / field 2）与 max_grid_num=3 / curr_grid_num=4 /
//      global_scene_id=5 是餐厅外卖取 uid 的依据（core/src/services/restaurant/actions.ts:949），
//      改号会让外卖道具拿不到背包 uid。

async function loadRoot() {
    const root = new protobuf.Root();
    const dir = path.join(__dirname, '../src/proto');
    await root.load(
        ['ranchpb.proto', 'restaurantpb.proto', 'corepb.proto', 'shoppb.proto', 'homesteadpb.proto', 'userpb.proto']
            .map(name => path.join(dir, name)),
        { keepCase: true },
    );
    root.resolveAll();
    return root;
}

// 帧 #65 / #183 同一份回包（两次会话各取一次，字节一致）
const GET_BAG_REPLY_HEX = '0a0d08842f100530ec53600aa206000a0e08a9f104106530e953600aa206000a1008aaf104100130ec553801600aa206000a0e08f2e617100230fd53600aa206000a1008f3e61710053088543801600aa206000a0e08f4e6171002308554600aa20600120b08cd0810eef7df15a20600120b08ce08109482fc02a20600120808f207102fa20600120a08f007108e9b11a206001209088b0810901ca20600120a08dc3610b3ba12a20600120b08ef0710b0fbe802a206001209088c0810ce18a20600120b08db3610cf869d01a20600120908ea0710e271a20600120b08e90710c9eb8337a20600120a08f30710fbaa3ea20600120a08f4071084960da20600120a088a0810d7d907a20600120a08ed0710a2c006a2060018d20120062803';

// 帧 #53（GetBagTab 回包，24B）
const GET_BAG_TAB_REPLY_HEX = '0a14080a120ce9a490e58e85e98193e585b7180620011003';

const toPlain = (type, hex) => type.toObject(type.decode(Buffer.from(hex, 'hex')), {
    longs: String, enums: String, bytes: String, defaults: false, arrays: true, objects: true,
});

test('ItemService.GetBag 回包用 ranchpb.GetBagReply 解：场景背包字段与条目都对得上真机', async () => {
    const root = await loadRoot();
    const reply = toPlain(root.lookupType('gamepb.ranchpb.GetBagReply'), GET_BAG_REPLY_HEX);

    // 真机：6 个实体道具 + 15 项货币/虚拟道具，背包 210 格已用 6 格，场景 3（餐厅）
    assert.deepEqual(reply.physical_items.map(item => String(item.id)), ['6020', '80041', '80042', '390002', '390003', '390004']);
    assert.equal(reply.physical_items.length, 6);
    assert.equal(reply.virtual_items.length, 15);
    assert.equal(String(reply.max_grid_num), '210');
    assert.equal(String(reply.curr_grid_num), '6');
    assert.equal(Number(reply.global_scene_id), 3);

    // 实体道具带 uid（外卖 80041/80042 靠它发 Use）与 tab_id=10（餐厅道具页）
    for (const item of reply.physical_items) {
        assert.match(String(item.uid), /^\d+$/, `道具 ${item.id} 缺 uid`);
        assert.equal(Number(item.tab_id), 10, `道具 ${item.id} 的 tab_id 应为 10`);
    }
    assert.equal(String(reply.physical_items[0].count), '5');
    assert.equal(reply.physical_items[2].is_new, true);
});

test('纪律：ItemService.GetBag 不能改用 restaurantpb.GetBagReply（corepb.Item 没有 tab_id）', async () => {
    const root = await loadRoot();
    const ranch = root.lookupType('gamepb.ranchpb.GetBagReply');
    const restaurant = root.lookupType('gamepb.restaurantpb.GetBagReply');

    // ranchpb.Item 有 field 12 = tab_id，corepb.Item 没有 —— 这是两者唯一的判别点，
    // 也是 tools/decode-reqable-capture.mjs 里 TYPE_ALIASES 选 ranchpb 的理由。
    assert.ok(ranch.fields.tab_id === undefined, 'GetBagReply 本身不该有 tab_id 字段');
    assert.equal(ranch.fields.physical_items.resolvedType.fields.tab_id.id, 12, 'ranchpb.Item.tab_id 必须是 field 12');
    assert.equal(ranch.fields.physical_items.resolvedType.fields.uid.id, 6);
    assert.equal(ranch.fields.physical_items.resolvedType.fields.is_new.id, 7);
    assert.equal(restaurant.fields.physical_items.resolvedType.fields.tab_id, undefined, 'corepb.Item 不该有 tab_id');
});

test('ItemService.GetBagTab 回包用 ranchpb.GetBagTabReply 解：餐厅道具页 tab_id=10', async () => {
    const root = await loadRoot();
    const reply = toPlain(root.lookupType('gamepb.ranchpb.GetBagTabReply'), GET_BAG_TAB_REPLY_HEX);

    assert.equal(reply.tabs.length, 1);
    assert.equal(String(reply.tabs[0].tab_id), '10');
    assert.equal(reply.tabs[0].tab_name, '餐厅道具');
    assert.equal(String(reply.tabs[0].item_count), '6', 'tab 里的 item_count 应与 GetBag 的 curr_grid_num 一致');
    assert.equal(reply.tabs[0].has_red_dot, true);
    assert.equal(Number(reply.global_scene_id), 3);
});
