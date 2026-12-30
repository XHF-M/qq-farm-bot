const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

// 餐厅活动 122 子字段的 protobuf 回归锁（F-28）。
//
// 实机形态：ActivityBodyGrowthFund.pending_gifts[0] 的 wire 是 msg(1:2,5:0,6:2,7:0,8:0,9:0)——
// field 1 实际是 string（wire type 2）。core/src/proto/milk-tea.proto:485-498 的
// GrowthFundPendingGift.gift_id 早已按 string 声明；一旦有人把它改回 int64，
// 解码器会把字符串长度字节当 tag 继续解，抛 `invalid wire type 7 at offset 3`，
// 整个 growth_fund 子字段被判为坏帧而丢弃（pending_gifts 丢失，面板上看不到待领礼）。
//
// 本文件专门锁这条：正向用仓库 schema 解实机形态字节必须直接成功；反向用临时 int64 schema
// 解同一份字节必须仍然抛错——反向断言是核心，没有它正向断言对 schema 退化不敏感。
// 依据：上游 muyuewang/qq-farm-bot-404 d3dfc1c7（同一实机抓包样本）。

const PROTO_DIR = path.join(__dirname, '../src/proto');

async function loadRoot() {
    const root = new protobuf.Root();
    await root.load([
        path.join(PROTO_DIR, 'milk-tea.proto'),
        path.join(PROTO_DIR, 'corepb.proto'),
    ], { keepCase: true });
    return root;
}

function buildFixture() {
    // 复现实机形态：f1 是带 'f'(0x66 -> 伪 wire type 6/7) 的字符串，f5/f7/f8/f9 是数值，
    // f6 是 schema 里没有的 string 字段（未知字段不得影响解码）。
    const pendingGiftBytes = protobuf.Writer.create()
        .uint32((1 << 3) | 2).string('gift_6f1234567890abcdef1234567890')
        .uint32((5 << 3) | 0).int64(1798650000)
        .uint32((6 << 3) | 2).string('note')
        .uint32((7 << 3) | 0).int32(1)
        .uint32((8 << 3) | 0).int32(1)
        .uint32((9 << 3) | 0).int64(1220537209)
        .finish();
    // 外层 ActivityBodyGrowthFund：unlocked=1(bool)、level=5、pending_gifts=12(重复消息)
    const fundBytes = protobuf.Writer.create()
        .uint32((1 << 3) | 0).bool(true)
        .uint32((5 << 3) | 0).int32(8)
        .uint32((12 << 3) | 2).bytes(pendingGiftBytes)
        .finish();
    return { pendingGiftBytes, fundBytes };
}

const INT64_PENDING_GIFT_SCHEMA = `
    syntax = "proto3";
    message GrowthFundPendingGift {
        int64 gift_id = 1;
        int64 confirm_deadline_at = 5;
        int32 gift_rule_id = 7;
        int32 state = 8;
        int64 receiver_gid = 9;
    }
`;

test('milk-tea.proto GrowthFundPendingGift.gift_id 是 string，实机 f12 形态解 ActivityBodyGrowthFund 不降级（F-28）', async () => {
    const root = await loadRoot();
    const pendingGiftType = root.lookupType('gamepb.activitypb.GrowthFundPendingGift');
    // schema 直接锁类型：改回 int64 时这里先红，比等到解码才发现更直白
    assert.equal(pendingGiftType.fields.gift_id.type, 'string');
    assert.equal(pendingGiftType.fields.gift_id.id, 1);
    assert.equal(pendingGiftType.fields.confirm_deadline_at.id, 5);
    assert.equal(pendingGiftType.fields.gift_rule_id.id, 7);
    assert.equal(pendingGiftType.fields.state.id, 8);
    assert.equal(pendingGiftType.fields.receiver_gid.id, 9);

    const { fundBytes } = buildFixture();
    const decoded = root.lookupType('gamepb.activitypb.ActivityBodyGrowthFund').decode(fundBytes);
    assert.equal(decoded.level, 8);
    assert.equal(decoded.pending_gifts.length, 1);
    const gift = decoded.pending_gifts[0];
    assert.equal(typeof gift.gift_id, 'string');
    assert.equal(gift.gift_id, 'gift_6f1234567890abcdef1234567890');
    assert.equal(Number(gift.confirm_deadline_at), 1798650000);
    assert.equal(gift.gift_rule_id, 1);
    assert.equal(gift.state, 1);
    assert.equal(Number(gift.receiver_gid), 1220537209);
    // f6 是 schema 里没声明的字段（sender_name 是 f3）：解码不中断，也不会把它错认成别的已知字段
    assert.equal(gift.sender_name, '');
    assert.equal(gift.sender_avatar_url, '');
});

test('同一份实机字节用 int64 schema 解仍在 field 1 抛 invalid wire type（F-28 反向断言）', async () => {
    const { pendingGiftBytes, fundBytes } = buildFixture();
    const badRoot = protobuf.parse(INT64_PENDING_GIFT_SCHEMA).root;
    const badPendingGift = badRoot.lookupType('GrowthFundPendingGift');

    // ① 单条 pending gift：field 1 的 tag(0x0a) 之后是长度 0x21，再后面第一字节 'g'=0x67，低位 7 -> wire type 7
    assert.throws(() => badPendingGift.decode(pendingGiftBytes), /^Error: invalid wire type 7 at offset 3$/);

    // ② 整份 ActivityBodyGrowthFund：多嵌套一层，偏移随之前移为 9（这就是实机上「整个 122 子字段降级」的形态）
    const badRoot2 = protobuf.parse(`${INT64_PENDING_GIFT_SCHEMA}
        message ActivityBodyGrowthFund {
            bool unlocked = 1;
            int32 level = 5;
            repeated GrowthFundPendingGift pending_gifts = 12;
        }
    `).root;
    assert.throws(
        () => badRoot2.lookupType('ActivityBodyGrowthFund').decode(fundBytes),
        /^Error: invalid wire type 7 at offset 9$/,
    );
});
