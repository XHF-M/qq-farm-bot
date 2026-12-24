const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

// 雪乡围炉 · 祈愿（活动 2026122201）协议回归锁。
// 字段号来自 98 版客户端 game.js 内嵌 protobuf 静态代码；
// 以下字节期望值来自 2026-12-24 Reqable 实机抓包（.capture/wish-capture2）。

async function loadRoot() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/activitypb.proto'),
        path.join(__dirname, '../src/proto/snow-wish.proto'),
        path.join(__dirname, '../src/proto/autumn-activities.proto'),
        path.join(__dirname, '../src/proto/milk-tea.proto'),
        path.join(__dirname, '../src/proto/pet-diary.proto'),
        path.join(__dirname, '../src/proto/corepb.proto'),
    ], { keepCase: true });
    return root;
}

test('snow wish requests reproduce the capture-verified Operate envelopes', async () => {
    const root = await loadRoot();
    const T = root.lookupType('gamepb.activitypb.WishOperateRequest');
    const encode = (payload) => Buffer.from(T.encode(T.create({ activity_id: 2026122201, ...payload })).finish()).toString('hex');

    // cmd 108 开启跳过动画（抓包 0129_C2S 原样）
    assert.equal(encode({ operate_type: 108, wish_set_skip_anim: { skip_anim: true } }), '08d9d790c607106cca0e020801');
    // cmd 108 关闭跳过动画（抓包 0125_C2S 原样）
    assert.equal(encode({ operate_type: 108, wish_set_skip_anim: { skip_anim: false } }), '08d9d790c607106cca0e020800');
    // cmd 107 查历史（抓包 0228_C2S 原样）
    assert.equal(encode({ operate_type: 107, wish_get_history: {} }), '08d9d790c607106bc20e00');
    // cmd 106 单抽：字段 231 -> tag 1850 = ba 0e，WishDoReq{count=1} = 08 01
    assert.equal(encode({ operate_type: 106, wish_do: { count: 1 } }), '08d9d790c607106aba0e020801');
});

test('snow wish reply decodes ActivityBodyWish (field 133) and wish_set_skip_anim echo', async () => {
    const root = await loadRoot();
    const Reply = root.lookupType('gamepb.activitypb.ActivityOperateReply');
    // 抓包 0130_S2C：cmd 108 回包（含 data.wish.sign_anim=true 与顶层 233 回显）
    const body = Buffer.from('08d9d790c607106c1a3c0a3508d9d790c60710d8d790c6071824220ce99baae4b9a1e59bb4e7828930a0f9b1d90638ffbe9eda0640d301a00101c001ffd58eda06aa08022001ca0e00', 'hex');
    const obj = Reply.toObject(Reply.decode(body), { longs: String, bytes: String });
    assert.equal(obj.activity_id, '2026122201');
    assert.equal(obj.operate_type, '108');
    assert.deepEqual(obj.wish_set_skip_anim, {});
    assert.equal(obj.data.wish.skip_anim, true);
});
