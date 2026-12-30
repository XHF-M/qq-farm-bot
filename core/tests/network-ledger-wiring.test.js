// 网络层与流水账本的接线单测：账本只有拿到推送里的权威余额才记得住，
// 这些调用点一旦被重构掉，面板会静默变成「没有流水」，所以用源码断言 + 一次真实记账来锁。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '../..');
const NETWORK = fs.readFileSync(path.join(ROOT, 'core/src/utils/network.ts'), 'utf8');

test('网络层把四种货币的推送交给账本记账', () => {
    assert.match(NETWORK, /const currencyLedger = require\('\.\.\/services\/currency-ledger'\)/, '要引入账本');
    // ItemNotify：金币 / 点券 / 金豆
    assert.match(NETWORK, /recordLedgerItemChange\('gold', count, delta, previousGold\)/);
    assert.match(NETWORK, /recordLedgerItemChange\('coupon', count, delta, previousCoupon\)/);
    assert.match(NETWORK, /recordLedgerItemChange\('goldBean', count, delta, previousGoldBean\)/);
    // BasicNotify 金币与 RechargeInfoNotify 钻石是权威余额
    assert.match(NETWORK, /recordLedgerBalance\('gold', nextGold,/);
    assert.match(NETWORK, /recordLedgerBalance\('diamond', toNum\(notify\.info\.balance\)\)/);
});

test('变化方向按 update 前的旧余额推断，供归因按方向过滤', () => {
    assert.match(NETWORK, /const previousGold = Number\(userState\.gold \|\| 0\);/, 'ItemNotify 金币要先取旧值');
    assert.match(NETWORK, /nextGold > previousGold \? 'in' : nextGold < previousGold \? 'out' : undefined/);
    assert.match(NETWORK, /let direction: 'in' \| 'out' \| undefined = delta > 0 \? 'in' : delta < 0 \? 'out' : undefined;/);
    assert.match(NETWORK, /pickAttribution\(pending, recentCompletedRequests, performance\.now\(\), direction\)/);
});

test('归因声明随请求穿过队列与在途表，回包后进入「刚完成」窗口', () => {
    assert.match(NETWORK, /ledgerAttribution\?: LedgerAttributionHint;/);
    assert.match(NETWORK, /ledgerAttribution: options\.ledgerAttribution,/);
    assert.match(NETWORK, /ledgerAttribution: request\.ledgerAttribution,/);
    assert.match(NETWORK, /if \(!error && value\) rememberCompletedRequest\(request\);/);
    assert.match(NETWORK, /const RECENT_COMPLETED_MS = 5000;/);
});

test('推送记账端到端：FARM_ACCOUNT_ID 存在时金币变化落到账本文件', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'net-ledger-'));
    process.env.FARM_DATA_DIR = dir;
    process.env.FARM_ACCOUNT_ID = 'wiring-test';
    const { observeBalance, observeDelta, readLedger, resetLedgerWritersForTest } = require('../dist/services/currency-ledger');
    resetLedgerWritersForTest();
    const now = Date.now();
    // 首次观测只建基线，第二次才是流水：与 network.ts 里 recordLedgerItemChange 的两次调用同构
    observeBalance('wiring-test', 'gold', 1000, null, now);
    observeDelta('wiring-test', 'gold', -40, { key: 'ShopService.BuyGoods', label: '商店购买' }, now + 5);
    const data = readLedger('wiring-test', { currency: 'gold', limit: 10 });
    assert.equal(data.entries.length, 1);
    assert.equal(data.entries[0].delta, -40);
    assert.equal(data.entries[0].reason, '商店购买');
    assert.equal(data.summary.gold.operating.expense, 40);
    fs.rmSync(dir, { recursive: true, force: true });
    delete process.env.FARM_ACCOUNT_ID;
});
