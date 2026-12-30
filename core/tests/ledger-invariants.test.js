/**
 * 流水账本回归补齐（F-57）：
 * 1. 查询参数的夹取（limit 1..500、days 1..30）与游标失效语义；
 * 2. 历史「种植」扣款改名买种子时的「最近一条」匹配（20 秒窗内取时间最近的 buy_seed）；
 * 3. 显式收获键 HARVEST_EXPLICIT_KEY 是整串锚定（多一个字符就不算）；
 * 4. 经营口径与未归因的拆分恒等式，以及 direction:'none' 动作既不归因也不进候选；
 * 5. 网络层「刚完成请求保留 5 秒」窗口的关键常量与裁剪条件（该模块无可注入的测试缝，用源码断言兜住）。
 *
 * 现有 currency-ledger / ledger-export / ledger-routes / operation-ledger 四个用例文件已覆盖主路径，
 * 这里只补它们没有断言到的边界，避免重复。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-invariants-test-'));
process.env.FARM_DATA_DIR = tmpDir;

const {
    pickAttribution, readLedger, friendlyReason, resetLedgerWritersForTest,
} = require('../dist/services/currency-ledger');
const { appendEntry } = require('../dist/services/ledger-store');
const { mountAccountRoutes } = require('../dist/controllers/admin/account-routes');

const DAY_MS = 24 * 60 * 60 * 1000;
test.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

function writeCurrency(accountId, entry) {
    appendEntry('currency-ledger', accountId, entry.ts, entry);
}

function goldEntry(fields) {
    return {
        currency: 'gold', delta: 0, balanceBefore: 1000, balanceAfter: 1000,
        reasonKey: 'ItemService.Sell', reason: '出售', method: 'ItemService.Sell',
        ...fields,
    };
}

test('查询夹取：limit 超上限夹到 500、为 0 退到 1，days 夹在 1..30', () => {
    resetLedgerWritersForTest();
    const accountId = 'inv-clamp';
    const now = Date.now();
    for (let i = 0; i < 3; i += 1) {
        writeCurrency(accountId, goldEntry({
            id: `${now}-${i}`, ts: now - i * 1000, delta: -(i + 1), balanceAfter: 1000 - (i + 1),
        }));
    }

    const wide = readLedger(accountId, { days: 999, limit: 9999, now });
    assert.equal(wide.days, 30, 'days 上限是保留期 30 天');
    assert.equal(wide.matched, 3);
    assert.equal(wide.entries.length, 3, '3 条都在页内');

    const zeroLimit = readLedger(accountId, { limit: 0, now });
    assert.equal(zeroLimit.entries.length, 1, 'limit=0 被夹到最小值 1');

    const zeroDays = readLedger(accountId, { days: 0, now });
    assert.equal(zeroDays.days, 1, 'days=0 被夹到最小值 1');
});

test('时间范围外与游标失效分开：旧流水被时间窗切掉，坏游标返回空页并标记 cursorInvalid', () => {
    resetLedgerWritersForTest();
    const accountId = 'inv-window';
    const now = Date.now();
    writeCurrency(accountId, goldEntry({ id: `${now}-today`, ts: now, delta: 5, balanceAfter: 1005 }));
    writeCurrency(accountId, goldEntry({ id: `${now - 40 * DAY_MS}-old`, ts: now - 40 * DAY_MS, delta: 7, balanceAfter: 1012 }));

    const oneDay = readLedger(accountId, { days: 1, now });
    assert.equal(oneDay.matched, 1, '保留期外（40 天前）的流水不返回');
    assert.equal(oneDay.cursorInvalid, false);

    const badCursor = readLedger(accountId, { days: 1, now, before: 'no-such-id' });
    assert.equal(badCursor.cursorInvalid, true);
    assert.equal(badCursor.entries.length, 0);
    assert.equal(badCursor.nextCursor, '');
    assert.equal(badCursor.matched, 1, 'match 数仍反映筛选后的总量，不受游标影响');
});

test('历史「种植」扣款改名买种子：20 秒窗内取时间最近的一条，窗外保持原样', () => {
    resetLedgerWritersForTest();
    const accountId = 'inv-nearest';
    const now = Math.floor(Date.now() / 1000) * 1000;
    // 两笔同额买种子：8 秒前的「萝卜」和 2 秒前的「小麦」，扣款在 now —— 应匹配更近的「小麦」
    appendEntry('farm-ledger', accountId, now - 8000, {
        id: `${now - 8000}-a`, ts: now - 8000, op: 'buy_seed', seedId: 20100, seedName: '萝卜',
        count: 10, totalCost: 500, unitPrice: 50,
    });
    appendEntry('farm-ledger', accountId, now - 2000, {
        id: `${now - 2000}-b`, ts: now - 2000, op: 'buy_seed', seedId: 20101, seedName: '小麦',
        count: 10, totalCost: 500, unitPrice: 50,
    });
    writeCurrency(accountId, goldEntry({
        id: `${now}-plant`, ts: now, delta: -500, balanceAfter: 500,
        reasonKey: 'PlantService.Plant', reason: '种植', method: 'PlantService.Plant',
    }));
    const data = readLedger(accountId, { days: 1, now });
    assert.equal(data.entries.length, 1);
    assert.equal(data.entries[0].reasonKey, 'farm.buy_seed:20101', '取时间最近的那笔买种子');
    assert.match(data.entries[0].reason, /购买种子「小麦」×10/);

    // 窗外（25 秒前）：不匹配，仍显示「种植」
    const farAccount = 'inv-nearest-far';
    appendEntry('farm-ledger', farAccount, now - 25000, {
        id: `${now - 25000}-c`, ts: now - 25000, op: 'buy_seed', seedId: 20102, seedName: '玉米',
        count: 10, totalCost: 500, unitPrice: 50,
    });
    writeCurrency(farAccount, goldEntry({
        id: `${now}-plant2`, ts: now, delta: -500, balanceAfter: 500,
        reasonKey: 'PlantService.Plant', reason: '种植', method: 'PlantService.Plant',
    }));
    const far = readLedger(farAccount, { days: 1, now });
    assert.equal(far.entries[0].reasonKey, 'PlantService.Plant', '超过 20 秒窗不猜');
    assert.equal(far.entries[0].reason, '种植');
});

test('显式收获键是整串锚定：farm.auto.harvest 改回出售，多出字符的键不动', () => {
    const base = { ts: 1000, currency: 'gold', delta: 100, balanceBefore: 0, balanceAfter: 100 };
    const hit = friendlyReason({ ...base, id: '1', reasonKey: 'farm.auto.harvest', reason: '自动收获', summaryLabel: '收获' }, { saleProceeds: () => true });
    assert.equal(hit.reasonKey, 'ItemService.Sell');
    assert.equal(hit.reason, '出售');
    assert.equal(hit.summaryLabel, undefined);
    assert.equal(hit.method, 'ItemService.Sell');

    const stealHit = friendlyReason({ ...base, id: '2', reasonKey: 'steal.manual.harvest', reason: '偷取好友作物' }, { saleProceeds: () => true });
    assert.equal(stealHit.reasonKey, 'ItemService.Sell');

    for (const key of ['farm.auto.harvest.extra', 'prefixfarm.auto.harvest', 'farm.auto.harvestx', 'farm.harvest']) {
        const missed = friendlyReason({ ...base, id: '3', reasonKey: key, reason: '自动收获' }, { saleProceeds: () => true });
        assert.equal(missed.reasonKey, key, `${key} 不是显式收获键，不能改写成出售`);
    }
});

test('汇总恒等式：经营口径 + 未归因 = 全部，未归因三项不进经营原因列表', () => {
    resetLedgerWritersForTest();
    const accountId = 'inv-split';
    const now = Date.now();
    const rows = [
        { key: 'ItemService.Sell', reason: '出售', delta: 100 },
        { key: 'farm.buy_seed:20100', reason: '购买种子「萝卜」×10', delta: -40 },
        { key: 'login_sync', reason: '登录校准（离线期间的变化）', delta: 50 },
        { key: 'server_push', reason: '服务端推送（无对应请求）', delta: -20 },
        { key: 'balance_refresh', reason: '余额刷新（未收到推送的变化）', delta: 30 },
    ];
    rows.forEach((row, index) => {
        writeCurrency(accountId, goldEntry({
            id: `${now}-${index}`, ts: now - index * 1000, delta: row.delta,
            reasonKey: row.key, reason: row.reason, balanceAfter: 1000 + row.delta,
        }));
    });

    const gold = readLedger(accountId, { days: 1, now }).summary.gold;
    assert.equal(gold.net, 120, '100 - 40 + 50 - 20 + 30');
    assert.equal(gold.count, 5);
    assert.equal(gold.operating.net + gold.unattributed.net, gold.net);
    assert.equal(gold.operating.count + gold.unattributed.count, gold.count);
    assert.equal(gold.operating.net, 60, '只算经营：100 - 40');
    assert.equal(gold.unattributed.net, 60, '未归因：50 - 20 + 30');
    const operatingKeys = gold.operating.reasons.map(reason => reason.reasonKey);
    for (const key of ['login_sync', 'server_push', 'balance_refresh']) {
        assert.equal(operatingKeys.includes(key), false, `${key} 不能出现在经营口径里`);
    }
    assert.deepEqual(gold.unattributed.reasons.map(reason => reason.reasonKey).sort(), ['balance_refresh', 'login_sync', 'server_push']);
});

test("direction:'none' 的动作既不作为归因原因，也不出现在候选里", () => {
    const now = Date.now();
    const harvest = {
        serviceName: 'PlantService', methodName: 'Harvest', at: now,
        ledgerAttribution: { key: 'farm.auto.harvest', label: '自动收获', direction: 'none' },
    };
    const sell = { serviceName: 'ItemService', methodName: 'Sell', at: now - 100 };

    const chosen = pickAttribution([harvest, sell], [], now);
    assert.equal(chosen.key, 'ItemService.Sell', '不产生四币变动的动作不抢归因');
    assert.equal(chosen.candidates, undefined, '候选里也不该出现被排除的动作');

    const onlyNone = pickAttribution([harvest], [], now);
    assert.equal(onlyNone.key, 'server_push', '只有 none 动作时退回服务端推送');
    assert.equal(onlyNone.candidates, undefined);
});

test('路由层：limit 夹取与 cursorInvalid 原样透传', () => {
    resetLedgerWritersForTest();
    const accountId = 'inv-route';
    const now = Date.now();
    for (let i = 0; i < 3; i += 1) {
        writeCurrency(accountId, goldEntry({
            id: `${now}-${i}`, ts: now - i * 1000, delta: -(i + 1), balanceAfter: 999 - i,
        }));
    }
    const routes = new Map();
    const app = {
        get(route, ...handlers) { routes.set(route, handlers[handlers.length - 1]); },
        post() {}, put() {}, delete() {}, patch() {}, use() {},
    };
    mountAccountRoutes(app, {
        provider: {
            getAccounts: () => [{ id: accountId, name: '测试号' }],
            resolveAccountId: input => input,
        },
        tokens: new Set(['t']),
    });
    const invoke = (route, query) => {
        const res = {
            headers: {}, statusCode: 200, headersSent: false, body: null, buffer: null,
            setHeader(name, value) { this.headers[name.toLowerCase()] = value; return this; },
            status(code) { this.statusCode = code; return this; },
            json(body) { this.body = body; this.headersSent = true; return this; },
            send(body) { this.buffer = body; this.headersSent = true; return this; },
        };
        routes.get(route)({ query, headers: { 'x-account-id': accountId }, params: {}, body: {} }, res);
        return res;
    };

    const clamped = invoke('/api/currency-ledger', { limit: '9999', days: '999' }).body.data;
    assert.equal(clamped.days, 30);
    assert.equal(clamped.entries.length, 3);

    const invalid = invoke('/api/currency-ledger', { before: 'no-such-id', days: '1' }).body.data;
    assert.equal(invalid.cursorInvalid, true);
    assert.equal(invalid.entries.length, 0);
});

test('网络层刚完成请求窗口：保留 5 秒、最多 40 条，按 at 顺序裁掉超窗条目', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'utils', 'network.ts'), 'utf8');
    assert.match(source, /const RECENT_COMPLETED_MS = 5000;/, '归因窗口是 5 秒（余额推送常晚于回包）');
    assert.match(source, /const RECENT_COMPLETED_MAX = 40;/);
    assert.match(source, /now - recentCompletedRequests\[drop\]!\.at > RECENT_COMPLETED_MS/, '只裁掉严格超过 5 秒的条目');
    assert.match(source, /if \(!error && value\) rememberCompletedRequest\(request\);/, '只有真正拿到回包才进窗口');
});
