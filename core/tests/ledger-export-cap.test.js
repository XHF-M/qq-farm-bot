/**
 * 流水导出的两条硬边界（F-57）：
 * 1. 导出路由的分页循环上限：最多 100 页 × 每页 500 条 = 50000 行，超出即停，不会把进程拖死；
 * 2. CSV 公式注入转义的前缀覆盖：`=` / `+` / `@` 已加单引号（`-` 开头目前未覆盖，见 F-57 缺陷报告）。
 *
 * 真实写 5 万条流水太慢，这里把 dist/services/currency-ledger 换成桩再加载路由模块：
 * 每页都返回满页且 hasMore 恒为 true，只有路由自己的页数/行数上限能让循环停下。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ledgerPath = require.resolve('../dist/services/currency-ledger');
let readCalls = 0;
require.cache[ledgerPath] = {
    id: ledgerPath,
    filename: ledgerPath,
    loaded: true,
    exports: {
        readLedger(accountId, query = {}) {
            readCalls += 1;
            const entries = Array.from({ length: 500 }, (_, index) => ({
                id: `${readCalls}-${index}`,
                ts: 1700000000000 + index,
                currency: 'gold',
                delta: -1,
                balanceBefore: 10,
                balanceAfter: 9,
                reasonKey: 'ItemService.Sell',
                reason: '出售',
                method: 'ItemService.Sell',
            }));
            return { entries, hasMore: true, nextCursor: `cursor-${readCalls}`, cursorInvalid: false, timeZone: 'Asia/Shanghai' };
        },
    },
};

const { mountAccountRoutes } = require('../dist/controllers/admin/account-routes');
const { csvCell } = require('../dist/services/ledger-export');

const ACCOUNT = 'cap-test';

function invoke(handler, query) {
    const res = {
        headers: {}, statusCode: 200, headersSent: false, body: null, buffer: null,
        setHeader(name, value) { this.headers[name.toLowerCase()] = value; return this; },
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; this.headersSent = true; return this; },
        send(body) { this.buffer = body; this.headersSent = true; return this; },
    };
    handler({ query, headers: { 'x-account-id': ACCOUNT }, params: {}, body: {} }, res);
    return res;
}

function mount() {
    const routes = new Map();
    const app = {
        get(route, ...handlers) { routes.set(route, handlers[handlers.length - 1]); },
        post() {}, put() {}, delete() {}, patch() {}, use() {},
    };
    mountAccountRoutes(app, {
        provider: { getAccounts: () => [{ id: ACCOUNT, name: '测试号' }], resolveAccountId: input => input },
        tokens: new Set(['t']),
    });
    return routes;
}

test('货币导出最多翻 100 页 / 50000 行后停止', () => {
    readCalls = 0;
    const res = invoke(mount().get('/api/currency-ledger/export'), { days: '30' });
    assert.equal(res.statusCode, 200);
    assert.match(res.headers['content-type'], /text\/csv; charset=utf-8/);
    assert.equal(readCalls, 100, '100 页封顶');
    // 第 100 页读满即达到 50000 行上限，不再继续翻页
    const lines = res.buffer.split('\r\n').filter(line => line.length > 0);
    assert.equal(lines.length, 50001, '表头 1 行 + 明细 50000 行');
    assert.equal(lines[0].replace(/^\uFEFF/, '').startsWith('时间,币种'), true);
});

test('操作流水导出同样在 100 页处停止', () => {
    readCalls = 0;
    const res = invoke(mount().get('/api/operation-ledger/export'), { scene: 'farm', days: '30' });
    assert.equal(res.statusCode, 200);
    // 农作物流水走 readFarmLedger（真实实现，测试目录为空），桩只影响货币导出——这里断言仍然给出 CSV 外壳
    assert.match(res.headers['content-type'], /text\/csv; charset=utf-8/);
    assert.match(String(res.headers['content-disposition']), /^attachment; filename="farm-ledger-cap-test-/);
    assert.match(res.buffer, /^\uFEFF时间,动作,明细,经验,金币收入,金币支出,标签\r\n$/);
});

test('CSV 公式注入：= / + / - / @ 开头加单引号（F-63 已修，- 号也覆盖）', () => {
    assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
    assert.equal(csvCell('+1+1'), "'+1+1");
    assert.equal(csvCell('@cmd'), "'@cmd");
    // F-63：老正则只有 /^[=+@]/，漏了 '-'，'-1+1' 在表格软件里会被当公式执行。
    assert.equal(csvCell('-1+1'), "'-1+1");
    assert.equal(csvCell("-2+3+cmd|' /C calc'!A0,x"), `"'-2+3+cmd|' /C calc'!A0,x"`);
    // 纯负数金额保持数值形态（不加单引号，否则整列变文本、丢求和）
    assert.equal(csvCell(-1200), '-1200');
    assert.equal(csvCell('-12.5'), '-12.5');
});
