const assert = require('node:assert/strict');
const test = require('node:test');

const { verifyFeedReceipt } = require('../dist/services/ranch/feed-receipt');

// 牧场喂养回执复核（F-19）。四种坑各一条用例：
//   ① used===0 是「什么都没做」而不是失败；② 回包余量不可信时用即时回读兜底；
//   ③ 背包缺桶 ≠ 余额 0；④ op_results 必须落在本次目标动物上。

const plan = {
    bucketId: 7003,
    costItems: [{ id: 7003, count: '7200' }],
    payload: { target: 0, targets: [{ ranch_inst_id: '11', animal_inst_id: 9001 }, { ranch_inst_id: '11', animal_inst_id: 9002 }] },
    count: 2,
};

function bag(seconds) {
    return { physical_items: [], virtual_items: [{ id: 7003, count: String(seconds) }] };
}

function before(seconds) {
    return { bag: bag(seconds), cells: { facilities: [] } };
}

test('正常回执：扣 1800 秒、余量 5400、结果命中目标动物 → 以回包为准', () => {
    const reply = {
        deduct_secs: 1800,
        bucket_remain_secs: 5400,
        op_results: [{ kind: 1, facility_inst_id: '11', target_id: 9001 }],
    };
    const receipt = verifyFeedReceipt(plan, reply, before(7200), null);
    assert.equal(receipt.ok, true, receipt.reason);
    assert.equal(receipt.used, 1800n);
    assert.equal(receipt.remaining, 5400n);
    assert.equal(receipt.nothingFed, false);
    assert.equal(receipt.source, 'reply');
});

test('背包里没有这个桶时不能当余额 0：直接判无法核对，而不是「0-0 匹配」', () => {
    const reply = { deduct_secs: 0, bucket_remain_secs: 0, op_results: [] };
    const empty = { bag: { physical_items: [], virtual_items: [] }, cells: { facilities: [] } };
    const receipt = verifyFeedReceipt(plan, reply, empty, null);
    assert.equal(receipt.ok, false);
    assert.match(receipt.reason, /没有罐头桶 7003/);
});

test('回包余量少报（字段没填）时用同场景即时回读兜底，实读为准', () => {
    const reply = {
        deduct_secs: 1800,
        bucket_remain_secs: 0,
        op_results: [{ kind: 1, facility_inst_id: '11', target_id: 9002 }],
    };
    const receipt = verifyFeedReceipt(plan, reply, before(7200), { bag: bag(5400) });
    assert.equal(receipt.ok, true, receipt.reason);
    assert.equal(receipt.remaining, 5400n);
    assert.equal(receipt.source, 'bag');
});

test('回包与实读都不符 → unknown，并标记需要回读（供上层决定是否再读一次）', () => {
    const reply = {
        deduct_secs: 1800,
        bucket_remain_secs: 999,
        op_results: [{ kind: 1, facility_inst_id: '11', target_id: 9001 }],
    };
    const receipt = verifyFeedReceipt(plan, reply, before(7200), { bag: bag(4100) });
    assert.equal(receipt.ok, false);
    assert.equal(receipt.needsLiveBag, true);
    assert.match(receipt.reason, /罐头消耗与余量不匹配/);
});

test('used===0 且没有结果、余量未变 → 合法 skipped（不是失败）', () => {
    const reply = { deduct_secs: 0, bucket_remain_secs: 7200, op_results: [] };
    const receipt = verifyFeedReceipt(plan, reply, before(7200), null);
    assert.equal(receipt.ok, true, receipt.reason);
    assert.equal(receipt.nothingFed, true);
    assert.equal(receipt.used, 0n);
    assert.equal(receipt.remaining, 7200n);
});

test('used===0 却带了操作结果 → 判失败', () => {
    const reply = { deduct_secs: 0, bucket_remain_secs: 7200, op_results: [{ kind: 1, facility_inst_id: '11', target_id: 9001 }] };
    const receipt = verifyFeedReceipt(plan, reply, before(7200), null);
    assert.equal(receipt.ok, false);
    assert.match(receipt.reason, /没有扣罐头却带了操作结果/);
});

test('扣秒超过本轮上限、或扣了罐头却没有结果 → 判失败', () => {
    const overCap = verifyFeedReceipt(plan, { deduct_secs: 7201, bucket_remain_secs: 0, op_results: [{ kind: 1, facility_inst_id: '11', target_id: 9001 }] }, before(9000), null);
    assert.equal(overCap.ok, false);
    assert.match(overCap.reason, /超过本轮可用/);

    const noResults = verifyFeedReceipt(plan, { deduct_secs: 1800, bucket_remain_secs: 5400, op_results: [] }, before(7200), null);
    assert.equal(noResults.ok, false);
    assert.match(noResults.reason, /扣了罐头却没有喂养结果/);
});

test('op_results 指向不在本次目标里的动物 → 判失败（否则喂完自动生产会喂错对象）', () => {
    const reply = {
        deduct_secs: 1800,
        bucket_remain_secs: 5400,
        op_results: [{ kind: 1, facility_inst_id: '12', target_id: 9003 }],
    };
    const receipt = verifyFeedReceipt(plan, reply, before(7200), null);
    assert.equal(receipt.ok, false);
    assert.match(receipt.reason, /不在本次目标里/);

    const wrongKind = verifyFeedReceipt(plan, {
        deduct_secs: 1800, bucket_remain_secs: 5400,
        op_results: [{ kind: 3, facility_inst_id: '11', target_id: 9001 }],
    }, before(7200), null);
    assert.equal(wrongKind.ok, false);
    assert.match(wrongKind.reason, /类型不是动物操作/);
});

test('扣量、余量、目标三者同时不一致 → 一律 unknown，且先报最硬的扣量超限', () => {
    const reply = {
        deduct_secs: 99999,                       // 超过本轮可用 7200
        bucket_remain_secs: 1,
        op_results: [{ kind: 1, facility_inst_id: '99', target_id: 7777 }],  // 也不在目标里
    };
    const receipt = verifyFeedReceipt(plan, reply, before(7200), { bag: bag(5) });
    assert.equal(receipt.ok, false);
    assert.match(receipt.reason, /超过本轮可用/);
    assert.notEqual(receipt.needsLiveBag, true, '扣量本身就不合法，不该再去回读背包兜底');
});

test('喂养前读不到背包 → 直接 unknown，不拿「回执自报余量」当证据', () => {
    const reply = { deduct_secs: 1800, bucket_remain_secs: 5400, op_results: [{ kind: 1, facility_inst_id: '11', target_id: 9001 }] };
    for (const missing of [null, undefined, {}, { bag: null }]) {
        const receipt = verifyFeedReceipt(plan, reply, missing, { bag: bag(5400) });
        assert.equal(receipt.ok, false);
        assert.match(receipt.reason, /喂养前的背包未能读到/);
    }
});
