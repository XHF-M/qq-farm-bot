const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..', '..');
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8');

// illustrated.ts / rare-shop.ts 都是模块加载时 `const { sendMsgAsync } = require('../utils/network')`，
// 引用在 require 那一刻固定，所以 mock 必须在 require 这两个模块之前替换。
const network = require('../dist/utils/network');
const utils = require('../dist/utils/utils');
const calls = [];
network.sendMsgAsync = async (service, method, body, options) => {
    calls.push({ service, method, options });
    return { body: Buffer.alloc(0) };
};

const { loadProto } = require('../dist/utils/proto');
const illustrated = require('../dist/services/illustrated');
const rareShop = require('../dist/services/rare-shop');
const rareAuto = require('../dist/services/rare-shop-auto');

// proto 定义是异步加载的，用例里要显式 await loadProto() 后 types 才有 encode/decode。
test.before(async () => { await loadProto(); });

// 依据上游 b9dead2c（70b90385 合并）：未解锁/功能未开是预期状态，不是故障。
// 判据三条：① 未解锁码进 expectedErrorCodes，网络层不落 warn；② 调用方不落 warn 不刷日志；
// ③ 轮询路径同账号同一天只记一次。

test('图鉴 1013002（功能未解锁）走 expectedErrorCodes，网络层不落 warn', async () => {
    calls.length = 0;
    await illustrated.getIllustratedSnapshot();
    const illustratedCalls = calls.filter(c => c.method.startsWith('GetIllustrated'));
    const methods = illustratedCalls.map(c => c.method).sort();
    assert.deepEqual(methods, ['GetIllustratedLevelListV2', 'GetIllustratedLevelListV2', 'GetIllustratedListV2', 'GetIllustratedListV2']);
    for (const call of illustratedCalls) {
        assert.ok(Array.isArray(call.options?.expectedErrorCodes), `${call.method} 未传 expectedErrorCodes`);
        assert.ok(call.options.expectedErrorCodes.includes(1013002), `${call.method} 未把 1013002 列为预期错误码`);
    }
});

test('稀有商店 RefreshShopInfo 把 1004015（未开放）列为预期错误码', async () => {
    calls.length = 0;
    await rareShop.getShopInfo();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'RefreshShopInfo');
    assert.ok(calls[0].options?.expectedErrorCodes?.includes(1004015), 'RefreshShopInfo 未把 1004015 列为预期错误码');
});

test('网络层对 expectedErrorCodes 内的错误码不写 warn 日志（源码判据）', () => {
    const src = read('core/src/utils/network.ts');
    assert.match(src, /const expectedError = !!pending && pending\.expectedErrorCodes\.has\(errorCode\);/);
    assert.match(src, /if \(errorCode !== 0 && !expectedError\) \{\s*logWarn\('错误'/);
});

test('稀有商店未开放：按 not_open 静默跳过，不落 warn，同账号同一天只记一条日志', async () => {
    const os = require('node:os');
    const logs = [];
    utils.setLogHook((tag, msg, isWarn, meta) => logs.push({ tag, msg, isWarn, meta }));
    try {
        const filePath = path.join(os.tmpdir(), `unlock-silence-${Date.now()}.json`);
        const err = Object.assign(
            new Error('gamepb.shoppb.ShopService.RefreshShopInfo 错误: code=1004015 刷新商店未开放'),
            { code: 1004015 },
        );
        const opts = {
            filePath,
            accountId: 'acc-unlock-silence',
            automation: { rare_shop_auto_buy: true, rare_shop_allow_gold: true },
            getShop: async () => { throw err; },
        };
        const first = await rareAuto.checkRareShopTick(opts);
        const second = await rareAuto.checkRareShopTick(opts);
        assert.equal(first.skipped, 'not_open');
        assert.equal(second.skipped, 'not_open');
        assert.deepEqual(first.bought, []);
        assert.deepEqual(second.bought, []);
        assert.equal(logs.filter(l => l.isWarn).length, 0, '未开放不应产生 warn 日志');
        const notOpenLogs = logs.filter(l => l.meta && l.meta.result === 'not_open');
        assert.equal(notOpenLogs.length, 1, '同账号同一天只应记一条 not_open 日志');
        fs.rmSync(filePath, { force: true });
    } finally {
        utils.setLogHook(() => {});
    }
});

test('稀有商店读取失败（非未开放码）仍按 error 落 warn，静默只对 1004015 生效', async () => {
    const os = require('node:os');
    const logs = [];
    utils.setLogHook((tag, msg, isWarn, meta) => logs.push({ tag, msg, isWarn, meta }));
    try {
        const filePath = path.join(os.tmpdir(), `unlock-silence-err-${Date.now()}.json`);
        const result = await rareAuto.checkRareShopTick({
            filePath,
            accountId: 'acc-unlock-silence-err',
            automation: { rare_shop_auto_buy: true, rare_shop_allow_gold: true },
            getShop: async () => { throw Object.assign(new Error('boom code=1002000'), { code: 1002000 }); },
        });
        assert.equal(result.skipped, 'error');
        assert.equal(logs.filter(l => l.isWarn).length, 1, '非未开放错误应保留 warn 日志');
        fs.rmSync(filePath, { force: true });
    } finally {
        utils.setLogHook(() => {});
    }
});
