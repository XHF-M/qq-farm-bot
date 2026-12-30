const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const { createTravelService } = require('../dist/services/activity-center/travel');

const TYPE_NAMES = [
    'TravelData', 'GetTravelInfoReply', 'GetDiariesRequest', 'GetDiariesReply',
    'GetMapRequest', 'GetMapReply',
    'ListSentInvitesReply', 'ListReceivedInvitesReply',
];

async function loadTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/travelpb.proto'),
        path.join(__dirname, '../src/proto/dogpb.proto'),
        path.join(__dirname, '../src/proto/cardbookpb.proto'),
    ], { keep_case: true });
    const types = {};
    for (const name of TYPE_NAMES) types[`Travel${name}`] = root.lookupType(`gamepb.travelpb.${name}`);
    types.GetDogInfoRequest = root.lookupType('gamepb.dogpb.GetDogInfoRequest');
    types.GetDogInfoReply = root.lookupType('gamepb.dogpb.GetDogInfoReply');
    for (const name of ['GetCardBookReply', 'GetDailyQuotaRequest', 'GetDailyQuotaReply'])
        types[`CardBook${name}`] = root.lookupType(`gamepb.cardbookpb.${name}`);
    return types;
}

/**
 * 只读探针：记录每次 sendMsgAsync 的在途峰值与调用顺序。
 * 每个回包给空 body（proto3 空消息全部走默认值分支），JSON 无法表达的部分都按「没数据」处理。
 */
function buildHarness(types, holdMs = 5) {
    const calls = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const service = createTravelService({
        types,
        invitesRetryDelays: [0, 0, 0],
        sendMsgAsync: async (serviceName, method) => {
            inFlight += 1;
            maxInFlight = Math.max(maxInFlight, inFlight);
            calls.push(method);
            try {
                await new Promise(resolve => setTimeout(resolve, holdMs));
                return { body: Buffer.alloc(0), meta: { error_code: 0 } };
            } finally {
                inFlight -= 1;
            }
        },
        getBag: async () => ({ items: [] }),
        getBagItems: (bag) => bag.items || [],
        getServerTimeSec: () => 1796960000,
        int64String: (value) => (value == null ? '0' : String(value)),
        int64Number: (value) => Number(value || 0),
        itemDto: (item) => ({ id: String(item?.id ?? '0'), count: String(item?.count ?? '0'), name: '', image: '', rarity: 0 }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: (operation) => operation(),
    });
    return {
        service,
        calls,
        maxInFlight: () => maxInFlight,
    };
}

test('首屏 7 个只读 RPC 逐条串行发出，在途峰值恒为 1', async () => {
    const types = await loadTypes();
    const harness = buildHarness(types);
    await harness.service.getTravelActivity();

    // 一次 'all' 首屏 = GetTravelInfo + GetDogInfo + GetDailyQuota + GetDiaries + GetCardBook
    // + GetMap + ListSentInvites + ListReceivedInvites
    assert.deepEqual(harness.calls, [
        'GetTravelInfo',
        'GetDogInfo',
        'GetDailyQuota',
        'GetDiaries',
        'GetCardBook',
        'GetMap',
        'ListSentInvites',
        'ListReceivedInvites',
    ]);
    // 关键断言：并发数从 7 降到 1（并发压满网关会让心跳连续 miss 5 次后 forced offline）
    assert.equal(harness.maxInFlight(), 1, '只读 RPC 不允许并发');
});

test('两个分区刷新同时进来也只发一条 RPC，不与对方交错', async () => {
    const types = await loadTypes();
    const harness = buildHarness(types, 3);
    await Promise.all([
        harness.service.getTravelActivity(),
        harness.service.getTravelMemory(),
        harness.service.getTravelTrip(),
    ]);
    assert.equal(harness.maxInFlight(), 1, '跨调用的读请求必须排在同一个串行队列上');
});

test('trip 分区不读日记/卡册/地图', async () => {
    const types = await loadTypes();
    const harness = buildHarness(types, 1);
    await harness.service.getTravelTrip();
    assert.deepEqual(harness.calls, [
        'GetTravelInfo',
        'GetDogInfo',
        'ListSentInvites',
        'ListReceivedInvites',
    ]);
    assert.equal(harness.maxInFlight(), 1);
});
