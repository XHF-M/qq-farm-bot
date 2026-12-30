const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

// 分享上报字段名的回归锁（F-32 / F-29）。
//   背景：F-30 把 core/src/proto/sharepb.proto 的 ReportShareRequest 从猜测的
//         {field_1, field_4} 改成真机的 {share_id(1), params(2), channel(3), doc_id(4)}，
//         回包从 bytes result=1 改成 map<int64, ShareInfo> share_infos=1。
//   症状：改完之后旧的 create({field_1, field_4}) 会 encode 出 **0 字节**，服务端当成
//         「没传 share_id」——每日分享礼包、活动分享、雪愿 1065 的 share_only 全部静默失效，
//         没有任何报错可看。所以这里直接把「旧写法 0 字节 / 新写法解得出」钉成用例。

async function buildShareNs() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/sharepb.proto'),
        path.join(__dirname, '../src/proto/userpb.proto'),
        path.join(__dirname, '../src/proto/corepb.proto'),
    ], { keepCase: true });
    return root.lookup('gamepb.sharepb');
}

test('ReportShareRequest：旧字段名 field_1/field_4 已失效（encode 出 0 字节），必须用 share_id/doc_id', async () => {
    const ns = await buildShareNs();
    const Req = ns.lookupType('ReportShareRequest');

    const legacy = Req.encode(Req.create({ field_1: 1, field_4: 42 })).finish();
    assert.equal(
        Buffer.from(legacy).length, 0,
        '旧字段名在新定义上会 encode 成 0 字节；如果这条失败了，说明 proto 又退回猜测版本',
    );

    const current = Req.encode(Req.create({ share_id: 1, doc_id: 42 })).finish();
    assert.ok(Buffer.from(current).length > 0, 'share_id/doc_id 必须能编进字节流');
    const decoded = Req.decode(current);
    assert.equal(String(decoded.share_id), '1');
    assert.equal(String(decoded.doc_id), '42');
});

test('任务分享：真机帧 #513 的字节 08c9011203eac21e20bb17 能解出 share_id=201 / params=[500074] / doc_id=3003', async () => {
    const ns = await buildShareNs();
    const Req = ns.lookupType('ReportShareRequest');
    const wire = Buffer.from('08c9011203eac21e20bb17', 'hex');

    const decoded = Req.decode(wire);
    assert.equal(String(decoded.share_id), '201', '201 = 任务分享，与餐厅每日分享 204 是两条');
    assert.deepEqual(decoded.params.map(String), ['500074'], 'params 里的任务 ID 是服务端认哪条任务分享的依据（F-29）');
    assert.equal(String(decoded.doc_id), '3003');

    const reencoded = Buffer.from(Req.encode(Req.create({
        share_id: 201, params: [500074], doc_id: 3003,
    })).finish());
    assert.equal(reencoded.toString('hex'), '08c9011203eac21e20bb17', '上报侧要能编出与真机一致的字节');
});

test('ReportShareReply：回包是 map<int64, ShareInfo> share_infos，能解出多条（不是只留最后一条的 bytes）', async () => {
    const ns = await buildShareNs();
    const Reply = ns.lookupType('ReportShareReply');
    // 同一份字节：真机 204 回包是全量快照（204/1/102/28 四条）。
    const fields = Reply.fieldsArray.map(field => field.name);
    assert.ok(fields.includes('share_infos'), `ReportShareReply 应有 share_infos，实际字段：${fields.join(',')}`);

    // 用新定义自编一条两键的 map，验证不是「只留最后一条」。
    const encoded = Buffer.from(Reply.encode(Reply.create({
        share_infos: {
            1: { share_count: 2, is_claimed: true },
            204: { share_count: 1, is_claimed: false },
        },
    })).finish());
    const decoded = Reply.decode(encoded);
    assert.equal(Object.keys(decoded.share_infos || {}).length, 2, 'map 里的多条必须都留着');
});
