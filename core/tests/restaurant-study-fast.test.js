const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

/**
 * F-22 极速偷师回归：core/src/services/restaurant/index.ts（autoDispatchRestaurantStudy / studyActiveEndMs）
 * 与 core/src/services/restaurant/auto.ts（准点唤醒请求）。
 *
 * 口径：
 *   1. 普通模式：遇到第一位「有可学菜」的好友就派，单轮最多试 STUDY_SCAN_LIMIT(4) 个 host。
 *   2. 极速模式（restaurant_auto_study_fast）：最多扫 STUDY_FAST_SCAN_LIMIT(8) 个 host，
 *      跨好友按「等级高 → 熟练度高 → 学费低」择优再派。
 *   3. 扫到「菜品解锁等级已到自身上限」的候选立刻派（趁在场，不再扫后面对手）；
 *      剩余单轮时长不足 STUDY_DISPATCH_RESERVE_MS(4500) 时提前落袋已比出的最优。
 *   4. 偷师未开放（1054101）按跳过计数，不记失败、不触发 30 分钟 host 冷却。
 *   5. studyEndAtMs 三态：state=2 → now；state=1 未来结束 → start_at+plan_study_sec；
 *      state=1 但计划学时已过 → now + STUDY_PENDING_FLIP_RETRY_MS(10000)。
 */

async function buildTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/restaurantpb.proto'),
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/shoppb.proto'),
    ], { keepCase: true });
    const ns = root.lookup('gamepb.restaurantpb');
    const types = {};
    for (const [name, def] of Object.entries(ns.nested || {})) {
        if (def instanceof protobuf.Type) types[`Restaurant${name}`] = def;
    }
    return types;
}

function createDeps(types, send) {
    return {
        types,
        send,
        inScene: run => run(null),
        getBag: async () => ({}),
        getBagItems: () => [],
        getServerTimeSec: () => Math.floor(Date.now() / 1000),
        int64String: v => (v == null ? '0' : String(v)),
        int64Number: v => Number(v || 0),
        itemDto: item => ({
            id: String(item?.id ?? ''),
            count: String(item?.count ?? '0'),
            name: String(item?.id ?? ''),
            image: '',
        }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: fn => fn(),
        sleep: async () => {},
        log: () => {},
        logWarn: () => {},
    };
}

function encode(types, typeName, object) {
    const type = types[typeName];
    if (!type) throw new Error(`协议类型缺失: ${typeName}`);
    return Buffer.from(type.encode(type.fromObject(object)).finish());
}

/** 可学菜候选：dish_id + 菜的解锁等级由 dishUnlockLevel 从配置表推（测试关心相对高低，用同一个假 id 池不现实）。 */
function candidate(dishId, extra = {}) {
    return { dish_id: dishId, total_proficiency: 0, proficiency_cap: 100, is_my_cuisine: false, ...extra };
}

/**
 * 造一个只认偷学两个方法的 service。
 * studyCandidates(hostGid) 返回候选数组，或抛错（模拟 1054101 / 其它失败）。
 */
async function createStudyService(plan) {
    const types = await buildTypes();
    const calls = { candidates: [], dispatched: [] };
    const service = require('../dist/services/restaurant').createRestaurantService(createDeps(types, async (_service, method, payload) => {
        // payload 是原始字节，要先按请求类型解出来才能拿到 host_gid（rpc() 传的是 encode 后的 Buffer）。
        const decode = (typeName) => types[typeName].decode(payload);
        if (method === 'GetStudyCandidates') {
            const host = String(decode('RestaurantGetStudyCandidatesRequest').host_gid ?? '');
            calls.candidates.push(host);
            const result = plan.candidates(host);
            if (result && result.throwCode) {
                throw Object.assign(new Error(`GetStudyCandidates 错误: code=${result.throwCode}`), { code: result.throwCode });
            }
            return { body: encode(types, 'RestaurantGetStudyCandidatesReply', { candidates: result || [] }) };
        }
        if (method === 'DispatchStudy') {
            const request = decode('RestaurantDispatchStudyRequest');
            calls.dispatched.push({ hostGid: String(request.host_gid ?? ''), dishId: String(request.dish_id ?? '') });
            return { body: encode(types, 'RestaurantDispatchStudyReply', { dispatch_id: '1' }) };
        }
        throw new Error(`unexpected method ${method}`);
    }));
    return { service, calls };
}

test('极速偷师：普通模式遇到第一位有可学菜的好友就派，不跨好友比等级', async () => {
    const { service, calls } = await createStudyService({
        candidates: host => (host === '9001' ? [candidate('1900402')] : [candidate('1900403')]),
    });
    const result = await service.autoDispatchRestaurantStudy(['9001', '9002'], { fast: false });
    assert.equal(result.dispatched, true);
    assert.deepEqual(calls.dispatched.map(row => row.hostGid), ['9001']);
    assert.deepEqual(calls.candidates, ['9001'], '普通模式派出去就不再扫后面的好友');
});

test('极速偷师：极速模式扫完好友再派等级最高的候选', async () => {
    // 等级从菜品配置表的 cond 推（餐厅等级:N）：1900402 冰水=4 级、1900404 大麦茶=8 级。
    // 第一位好友的菜更低级，极速模式要扫到第二位才派出高级菜。
    const { service, calls } = await createStudyService({
        candidates: host => (host === '9001' ? [candidate('1900402')] : [candidate('1900404')]),
    });
    const result = await service.autoDispatchRestaurantStudy(['9001', '9002'], { fast: true });
    assert.equal(result.dispatched, true);
    assert.deepEqual(calls.candidates, ['9001', '9002'], '极速模式要扫满好友才能比');
    assert.deepEqual(calls.dispatched.map(row => row.hostGid), ['9002'], '等级更高的菜应该被选中');
    assert.equal(calls.dispatched[0].dishId, '1900404');
});

test('极速偷师：单轮扫描上限——普通 4 个好友、极速 8 个好友，用完就落袋', async () => {
    const hosts = Array.from({ length: 12 }, (_, i) => `80${String(i).padStart(2, '0')}`);
    const normal = await createStudyService({ candidates: () => [] });
    const normalResult = await normal.service.autoDispatchRestaurantStudy(hosts, { fast: false });
    assert.equal(normalResult.dispatched, false);
    assert.equal(normal.calls.candidates.length, 4, '普通模式最多试 4 个 host');
    assert.equal(normalResult.tried, 4);

    const fast = await createStudyService({ candidates: () => [] });
    const fastResult = await fast.service.autoDispatchRestaurantStudy(hosts, { fast: true });
    assert.equal(fastResult.dispatched, false);
    assert.equal(fast.calls.candidates.length, 8, '极速模式最多扫 8 个 host');
    assert.equal(fastResult.tried, 8);
});

test('极速偷师：命中自身等级上限的主餐候选立刻派，不再扫后面的好友', async () => {
    // F-36 后「到上限就立刻派」只对主餐成立（满级配餐后面可能还有主餐，见下一条用例）。
    // 主餐：1901001 酸辣土豆丝=1 级、1901003 麻辣萝卜干=5 级。
    const { service, calls } = await createStudyService({
        candidates: host => (host === '9002' ? [candidate('1901003')] : [candidate('1901001')]),
    });
    // 自身等级 5：第一位好友的酸辣土豆丝是 1 级（还没到上限，继续扫），第二位麻辣萝卜干正好 5 级 → 立刻派，不再问第三位。
    const result = await service.autoDispatchRestaurantStudy(['9001', '9002', '9003'], { fast: true, myLevel: 5 });
    assert.equal(result.dispatched, true);
    assert.deepEqual(calls.candidates, ['9001', '9002'], '命中自身等级上限的主餐后不再扫后面的好友');
    assert.deepEqual(calls.dispatched.map(row => row.hostGid), ['9002']);

    // 反向：自身等级远高于所有候选 → 不提前派，扫满后按等级择优（大麦茶 8 级胜冰水 4 级）。
    const cap = await createStudyService({
        candidates: host => (host === '9003' ? [candidate('1900404')] : [candidate('1900402')]),
    });
    const capResult = await cap.service.autoDispatchRestaurantStudy(['9001', '9002', '9003'], { fast: true, myLevel: 99 });
    assert.equal(capResult.dispatched, true);
    assert.equal(cap.calls.candidates.length, 3, '没到上限就扫满已知好友再比');
    assert.deepEqual(cap.calls.dispatched.map(row => row.hostGid), ['9003']);
});

test('极速偷师优先主餐：等级更高的配餐让位给主餐（F-36）', async () => {
    // 9001 只有配餐 1900404 大麦茶（8 级），9002 有主餐 1901001 酸辣土豆丝（1 级）。
    // 极速模式 preferMain：主餐优先，即使等级低也选它。
    const fast = await createStudyService({
        candidates: host => (host === '9001' ? [candidate('1900404')] : [candidate('1901001')]),
    });
    const fastResult = await fast.service.autoDispatchRestaurantStudy(['9001', '9002'], { fast: true });
    assert.equal(fastResult.dispatched, true);
    assert.deepEqual(fast.calls.dispatched.map(row => row.hostGid), ['9002'], '主餐优先于等级更高的配餐');
    assert.equal(fast.calls.dispatched[0].dishId, '1901001');

    // 普通模式不受影响：仍然是「第一位有可学菜的好友」直接派（这里派 9001 的配餐）。
    const normal = await createStudyService({
        candidates: host => (host === '9001' ? [candidate('1900404')] : [candidate('1901001')]),
    });
    const normalResult = await normal.service.autoDispatchRestaurantStudy(['9001', '9002'], { fast: false });
    assert.equal(normalResult.dispatched, true);
    assert.deepEqual(normal.calls.dispatched.map(row => row.hostGid), ['9001'], '优先主餐只作用于极速模式');
    assert.equal(normal.calls.dispatched[0].dishId, '1900404');
});

test('极速偷师优先主餐：满级配餐不再提前落袋，继续扫后面的主餐（F-36）', async () => {
    // 9001 的配餐 1900404 已达到自身等级上限 8，但它是配餐 → 不短路；继续扫到 9002 的主餐。
    const { service, calls } = await createStudyService({
        candidates: host => (host === '9001' ? [candidate('1900404')] : [candidate('1901003')]),
    });
    const result = await service.autoDispatchRestaurantStudy(['9001', '9002'], { fast: true, myLevel: 8 });
    assert.equal(result.dispatched, true);
    assert.deepEqual(calls.candidates, ['9001', '9002'], '满级配餐不算优先上限命中，要扫到主餐');
    assert.deepEqual(calls.dispatched.map(row => row.hostGid), ['9002'], '主餐优先于满级配餐');
    assert.equal(calls.dispatched[0].dishId, '1901003');
});

test('极速偷师：剩余单轮时长不足预留时提前落袋已比出的最优候选', async () => {
    const { service, calls } = await createStudyService({
        candidates: host => (host === '9002'
            ? [candidate('1900402', { total_proficiency: 90 })]
            : [candidate('1900402', { total_proficiency: 10 })]),
    });
    const result = await service.autoDispatchRestaurantStudy(['9001', '9002', '9003'], {
        fast: true,
        deadline: Date.now() + 1000,
    });
    assert.equal(result.dispatched, true);
    assert.deepEqual(calls.candidates, ['9001'], '预算不足就只扫一个 host');
    assert.deepEqual(calls.dispatched.map(row => row.hostGid), ['9001']);
});

test('极速偷师：偷师未开放（1054101）按跳过计 locked，不记失败也不冷却该好友', async () => {
    const { service, calls } = await createStudyService({
        candidates: host => (host === '9001' ? { throwCode: 1054101 } : [candidate('1900402')]),
    });
    const result = await service.autoDispatchRestaurantStudy(['9001', '9002'], { fast: false });
    assert.equal(result.dispatched, true);
    assert.deepEqual(calls.candidates, ['9001', '9002'], '未开放的好友跳过，继续试下一个');
    assert.deepEqual(calls.dispatched.map(row => row.hostGid), ['9002'], '未开放不算失败，下一位好友照样派');

    // 全部未开放：dispatched=false，locked 计数 + 说明
    const allLocked = await createStudyService({ candidates: () => ({ throwCode: 1054101 }) });
    const lockedResult = await allLocked.service.autoDispatchRestaurantStudy(['9001'], { fast: false });
    assert.equal(lockedResult.dispatched, false);
    assert.equal(lockedResult.locked, 1);
    assert.match(lockedResult.reason, /偷师未开放|学不了/);
});

test('极速偷师：studyEndAtMs 覆盖「待结算 / 未来结束 / 计划学时已过」三态', async () => {
    const types = await buildTypes();
    const nowSec = Math.floor(Date.now() / 1000);
    const readService = (records) => require('../dist/services/restaurant').createRestaurantService(createDeps(types, async (_service, method) => {
        if (method === 'GetRestaurant') {
            return {
                body: encode(types, 'RestaurantGetRestaurantReply', {
                    restaurant: { status: 2, profile: { name: '测试餐厅', level: 10, exp: 0 } },
                }),
            };
        }
        if (method === 'GetStudyDispatches') {
            return { body: encode(types, 'RestaurantGetStudyDispatchesReply', { records }) };
        }
        if (method === 'GetHostLearners') {
            return { body: encode(types, 'RestaurantGetHostLearnersReply', {}) };
        }
        throw new Error(`unexpected method ${method}`);
    }));

    // ① 已学完待结算（state=2）：现在就能召回，唤醒时间 = 现在
    const doneSnapshot = await readService([{
        dispatch_id: '11', state: 2, dish_id: '1900402', start_at: nowSec - 3600, plan_study_sec: 3600,
    }]).getRestaurantAutomationSnapshot({ study: true });
    assert.ok(Math.abs(doneSnapshot.study.studyEndAtMs - Date.now()) < 3000, `state=2 应立刻可唤醒，实得 ${doneSnapshot.study.studyEndAtMs}`);

    // ② 真在学且还没学完：按 start_at + plan_study_sec 推算
    const learningSnapshot = await readService([{
        dispatch_id: '12', state: 1, dish_id: '1900402', start_at: nowSec, plan_study_sec: 600,
        learned_sec: 60, pending_proficiency: 0,
    }]).getRestaurantAutomationSnapshot({ study: true });
    const expected = (nowSec + 600) * 1000;
    assert.ok(Math.abs(learningSnapshot.study.studyEndAtMs - expected) < 5000,
        `state=1 未来结束应约等于 start+plan，实得 ${learningSnapshot.study.studyEndAtMs} vs ${expected}`);

    // ③ 计划学时已过但服务端没翻态：等 STUDY_PENDING_FLIP_RETRY_MS(10s) 再来
    const pendingSnapshot = await readService([{
        dispatch_id: '13', state: 1, dish_id: '1900402', start_at: nowSec - 600, plan_study_sec: 300,
        learned_sec: 100, pending_proficiency: 4,
    }]).getRestaurantAutomationSnapshot({ study: true });
    const delta = pendingSnapshot.study.studyEndAtMs - Date.now();
    assert.ok(delta > 7000 && delta < 13000, `计划学时已过应按 now+10s 重试，实得 +${delta}ms`);

    // ④ 没有进行中的派驻：0（不排唤醒）
    const idleSnapshot = await readService([]).getRestaurantAutomationSnapshot({ study: true });
    assert.equal(idleSnapshot.study.studyEndAtMs, 0);
});

/** auto.ts 侧的准点唤醒：只测「什么时候请调度侧补一轮」，worker 里的缓冲/防抖不在这一层。 */
function createWakeHarness(snapshot, recallOk = true) {
    const { createRestaurantAutomation } = require('../dist/services/restaurant/auto');
    const wakes = [];
    const automation = createRestaurantAutomation({
        getSnapshot: async () => snapshot,
        processOrders: async () => {},
        restockAll: async () => {},
        cleanTrash: async () => {},
        claimWage: async () => {},
        claimOffline: async () => {},
        recallStudy: async () => { if (!recallOk) throw new Error('召回失败'); return {}; },
        dispatchStudy: async () => ({ dispatched: false, tried: 0 }),
        scheduleStudyWake: endAtMs => wakes.push(endAtMs),
        log: () => {},
        sleep: async () => {},
    });
    return { automation, wakes };
}

test('极速偷师：开了极速开关才请调度侧按 studyEndAtMs 准点唤醒，召回成功后 2 秒再补一轮', async () => {
    const endAtMs = Date.now() + 600000;
    const on = createWakeHarness({
        created: true,
        study: { recallingCount: 0, payableCount: 0, exposableCount: 0, studyingCount: 0, studyEndAtMs: endAtMs },
    });
    await on.automation.run({ studyFast: true });
    assert.deepEqual(on.wakes, [endAtMs], '极速模式应把最早结束时间交给调度侧');

    const off = createWakeHarness({
        created: true,
        study: { recallingCount: 0, payableCount: 0, exposableCount: 0, studyingCount: 0, studyEndAtMs: endAtMs },
    });
    await off.automation.run({});
    assert.deepEqual(off.wakes, [], '没开极速偷师就不排准点唤醒');

    const idle = createWakeHarness({
        created: true,
        study: { recallingCount: 0, payableCount: 0, exposableCount: 0, studyingCount: 0, studyEndAtMs: 0 },
    });
    await idle.automation.run({ studyFast: true });
    assert.deepEqual(idle.wakes, [], '没有进行中的派驻就不排唤醒');

    // 召回成功后这一轮快照已经过期（仍显示在学），请调度侧 2 秒后补一轮
    const recalled = createWakeHarness({
        created: true,
        study: {
            recallingCount: 1,
            recalling: [{ dispatchId: '11', dishId: '1900402', dishName: '冰水' }],
            payableCount: 0,
            exposableCount: 0,
            studyingCount: 1,
            studyEndAtMs: 0,
        },
    });
    const before = Date.now();
    await recalled.automation.run({ studyFast: true, studyRecall: true });
    assert.equal(recalled.wakes.length, 1);
    const delta = recalled.wakes[0] - before;
    assert.ok(delta >= 1500 && delta <= 3000, `召回后应在 2 秒后补一轮，实得 +${delta}ms`);

    // 召回失败就不排：别拿失败当「已结算」去空跑
    const failed = createWakeHarness({
        created: true,
        study: {
            recallingCount: 1,
            recalling: [{ dispatchId: '11', dishId: '1900402', dishName: '冰水' }],
            payableCount: 0,
            exposableCount: 0,
            studyingCount: 1,
            studyEndAtMs: 0,
        },
    }, false);
    await failed.automation.run({ studyFast: true, studyRecall: true });
    assert.deepEqual(failed.wakes, []);
});
