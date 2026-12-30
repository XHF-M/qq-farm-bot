// 本测试文件覆盖以下源文件（供契约测试追踪）：
// core/src/services/restaurant/index.ts
// core/src/services/restaurant/auto-social.ts
//
// F-38 挂载：autoDispatchRestaurantStudy 不再用内存冷却 Map 盲扫，而是
// 「先按本地档案 plan → 逐位尝试 → 把结论写回档案」。
// 这里用真的 createRestaurantService + 假 sender，锁住三件容易改坏的事：
//   1) 派遣顺序听档案的（已知可学优先、上一轮偷过的那位垫底、学完/没开放的被剪掉）；
//   2) 读到可学菜 / 没有可学空间 / 偷师未开放 三种结论都要落进档案；
//   3) 派学硬失败写 busyUntil，下一轮不再白问一遍。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'restaurant-study-dispatch-'));
process.env.FARM_DATA_DIR = DATA_DIR;

const SELF_GID = '88880001';
const network = require('../dist/utils/network');
network.getUserState = () => ({ gid: SELF_GID, level: 30 });

const MARKS_PATH = path.join(DATA_DIR, `restaurant-study-${SELF_GID}.json`);

// 真实菜谱 id：1901001 = 菜系 1 主餐、餐厅等级 1 解锁；1901003 = 菜系 1 主餐、等级 5 解锁。
const DISH_LOW = '1901001';
const DISH_MID = '1901003';

async function buildTypes() {
    const root = new protobuf.Root();
    await root.load(['restaurantpb.proto', 'itempb.proto'].map(name => path.join(__dirname, '../src/proto', name)), { keepCase: true });
    const types = {};
    for (const [name, def] of Object.entries(root.lookup('gamepb.restaurantpb').nested || {})) {
        if (def instanceof protobuf.Type) types[`Restaurant${name}`] = def;
    }
    return types;
}

// 方法名在 rpc() 里会首字母大写后发出（GetAllRecipeProgress / GetStudyCandidates / DispatchStudy）。
const REPLY_TYPES = {
    GetAllRecipeProgress: 'RestaurantRecipeProgressOverview',
    GetStudyCandidates: 'RestaurantGetStudyCandidatesReply',
    DispatchStudy: 'RestaurantDispatchStudyReply',
};

function studyError(code, message) {
    return Object.assign(new Error(message || `code=${code}`), { code });
}

async function createService() {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const calls = [];
    /** host gid → 该 host 的可学菜；默认给一道等级 1 的主餐。 */
    const candidatesByHost = new Map();
    const dispatchErrorByHost = new Map();
    const readErrorByHost = new Map();
    const service = createRestaurantService({
        types,
        inScene: run => run(null),
        serializeMutation: fn => fn(),
        businessError: studyError,
        int64String: v => (v == null ? '0' : String(v)),
        int64Number: v => Number(v || 0),
        itemDto: item => ({ id: String(item?.id ?? ''), count: String(item?.count ?? '0'), name: '', image: '' }),
        getBag: async () => ({}),
        getBagItems: () => [],
        getServerTimeSec: () => 1798500000,
        send: async (svc, method, payload) => {
            const entry = REPLY_TYPES[method];
            if (!entry) throw new Error(`未预期的 RPC: ${svc}.${method}`);
            const decoded = types[`Restaurant${method}Request`].decode(payload);
            calls.push({ method, hostGid: decoded.host_gid == null ? '' : String(decoded.host_gid), dishId: decoded.dish_id == null ? '' : String(decoded.dish_id) });
            if (method === 'GetAllRecipeProgress') return { body: encode(types, entry, { recipes: {} }) };
            const host = String(decoded.host_gid || '');
            if (method === 'GetStudyCandidates') {
                const readError = readErrorByHost.get(host);
                if (readError) throw readError;
                const dishes = candidatesByHost.get(host) ?? [{ dish_id: DISH_LOW, total_proficiency: 10, proficiency_cap: 100, is_my_cuisine: true }];
                return { body: encode(types, entry, { candidates: dishes }) };
            }
            const dispatchError = dispatchErrorByHost.get(host);
            if (dispatchError) throw dispatchError;
            return { body: encode(types, entry, { dispatch_id: '77', protection_end_at: 1798500600, recall_ready_at: 1798501200 }) };
        },
    });
    return {
        service,
        calls,
        setCandidates: (host, dishes) => candidatesByHost.set(String(host), dishes),
        failDispatch: (host, error) => dispatchErrorByHost.set(String(host), error),
        failRead: (host, error) => readErrorByHost.set(String(host), error),
        candidateReads: () => calls.filter(c => c.method === 'GetStudyCandidates').map(c => c.hostGid),
    };
}

function encode(types, typeName, object) {
    return Buffer.from(types[typeName].encode(types[typeName].fromObject(object)).finish());
}

function readMarks() {
    if (!fs.existsSync(MARKS_PATH)) return {};
    return JSON.parse(fs.readFileSync(MARKS_PATH, 'utf8')).hosts || {};
}

function writeMarks(hosts) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(MARKS_PATH, JSON.stringify({ version: 1, hosts }), 'utf8');
}

test.after(() => {
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('派遣顺序听档案：已知可学优先、上一轮偷过的那位垫底', async () => {
    fs.rmSync(MARKS_PATH, { force: true });
    const { service, calls, setCandidates, candidateReads } = await createService();
    setCandidates('1001', []);
    setCandidates('1002', [{ dish_id: DISH_LOW, total_proficiency: 10, proficiency_cap: 100, is_my_cuisine: true }]);

    const first = await service.autoDispatchRestaurantStudy(['1001', '1002', '1003'], { myLevel: 10 });
    assert.equal(first.dispatched, true);
    assert.equal(first.hostGid, '1002', '1001 没有可学菜，应该继续问到 1002 并派出');
    assert.deepEqual(candidateReads(), ['1001', '1002'], '派出去就停，不该再问 1003');

    let marks = readMarks();
    assert.equal(marks['1001'].status, 'exhausted', '没有可学空间的好友要记成 exhausted');
    assert.equal(marks['1002'].status, 'learnable');
    assert.equal(marks['1002'].learnableDishes[0].recipeId, Number(DISH_LOW));

    // 第二轮（同一个服务，才带得住「上一轮偷过谁」）：1001 已被剪掉，
    // 1002 是上一轮刚偷过的那位要垫底，没扫过的 1003 先跑。
    const round2 = await service.autoDispatchRestaurantStudy(['1001', '1002', '1003'], { myLevel: 10 });
    assert.equal(round2.dispatched, true);
    assert.equal(round2.hostGid, '1003', '上一轮刚偷过的 1002 应该垫底，先试没扫过的 1003');
    assert.deepEqual(candidateReads().slice(2), ['1003'], '1001 学完、1002 垫底，本轮只该问 1003');
    assert.ok(calls.length > 0);
});

test('读到的候选写进档案后，下一轮直接按档案直奔已知可学的好友', async () => {
    writeMarks({
        '2001': { status: 'exhausted', checkedAt: Date.now(), myLevel: 10 },
        '2002': {
            status: 'learnable',
            checkedAt: Date.now(),
            myLevel: 10,
            cuisineId: 1,
            learnableDishes: [{ recipeId: Number(DISH_LOW), level: 1, isMain: true }],
            maxDishLevel: 1,
        },
    });
    const { service, candidateReads } = await createService();
    const result = await service.autoDispatchRestaurantStudy(['2001', '2002'], { myLevel: 10 });
    assert.equal(result.dispatched, true);
    assert.equal(result.hostGid, '2002');
    assert.deepEqual(candidateReads(), ['2002'], 'exhausted 的 2001 不该再被问一次');
});

test('偷师未开放记 locked，硬失败记 busyUntil，下一轮都不再白问', async () => {
    fs.rmSync(MARKS_PATH, { force: true });
    const { service, failRead, failDispatch, candidateReads } = await createService();
    failRead('3001', studyError(1054101, '偷师未开放'));
    failDispatch('3002', studyError(500, '派学炸了'));

    const result = await service.autoDispatchRestaurantStudy(['3001', '3002', '3003'], { myLevel: 10 });
    assert.equal(result.dispatched, true);
    assert.equal(result.hostGid, '3003', '前两位都失败后要继续往下问');
    assert.equal(result.locked, 1);

    const marks = readMarks();
    assert.equal(marks['3001'].status, 'locked');
    assert.equal(marks['3001'].lastCode, 1054101);
    assert.ok(Number(marks['3002'].busyUntil) > Date.now(), '派学硬失败要压到 busyUntil 之后');

    const next = await createService();
    next.failRead('3001', studyError(1054101, '偷师未开放'));
    const round2 = await next.service.autoDispatchRestaurantStudy(['3001', '3002'], { myLevel: 10 });
    assert.equal(round2.dispatched, false);
    assert.deepEqual(next.candidateReads(), [], 'locked 与 busy 的宿主都不该再被问');
    assert.match(round2.reason, /档案跳过/);
    assert.equal(round2.skipped.locked, 1);
    assert.ok(candidateReads().length > 0);
});

test('菜谱进度每十分钟只读一次，不因剪枝给每轮加一次 RPC', async () => {
    fs.rmSync(MARKS_PATH, { force: true });
    const { service, calls } = await createService();
    const result = await service.autoDispatchRestaurantStudy(['4001'], { myLevel: 10 });
    assert.equal(result.dispatched, true);
    assert.equal(result.hostGid, '4001');
    await service.autoDispatchRestaurantStudy(['4002'], { myLevel: 10 });
    assert.equal(calls.filter(c => c.method === 'GetAllRecipeProgress').length, 1, '同一份菜谱进度要复用，别每轮都读');
});
