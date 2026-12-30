const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-export-test-'));
process.env.FARM_DATA_DIR = tmpDir;

const {
    currencyLedgerCsv, operationLedgerCsv, formatDateTime, csvCell, __getDateTimeFormatCacheSize,
} = require('../dist/services/ledger-export');
const { observeBalance, readLedger, resetLedgerWritersForTest } = require('../dist/services/currency-ledger');
const { appendEntry } = require('../dist/services/ledger-store');
const { readFarmLedger, readRanchLedger } = require('../dist/services/operation-ledger');
const { CONFIG } = require('../dist/config/config');

const ACCOUNT = 'export-test';
const DAY_MS = 24 * 60 * 60 * 1000;

test.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

test('CSV 单元格转义：逗号/引号/换行/公式前缀', () => {
    assert.equal(csvCell('普通'), '普通');
    assert.equal(csvCell('a,b'), '"a,b"');
    assert.equal(csvCell('说"话"'), '"说""话"""');
    assert.equal(csvCell('line1\nline2'), '"line1\nline2"');
    assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
    assert.equal(csvCell('+1'), "'+1");
    assert.equal(csvCell(null), '');
    assert.equal(csvCell(0), '0');
});

test('formatDateTime 按指定时区输出，跨日界线正确', () => {
    const ts = Date.parse('2026-12-27T16:30:05Z');
    assert.equal(formatDateTime(ts, 'Asia/Shanghai'), '2026-12-28 00:30:05');
    assert.equal(formatDateTime(ts, 'UTC'), '2026-12-27 16:30:05');
});

// F-63：质量医生在 F-57 回归里报的三处缺陷。
test('csvCell：- 开头的表达式也转义，但纯负数金额保持数值（F-63 缺陷①）', () => {
    assert.equal(csvCell('-1+1'), "'-1+1");
    assert.equal(csvCell('-cmd'), "'-cmd");
    assert.equal(csvCell('-'), "'-");
    assert.equal(csvCell('-1200元'), "'-1200元");
    // 纯数字（负金额 / 负小数）不转义：加了单引号 Excel 会把整列当文本，求和全变 0
    assert.equal(csvCell('-1200'), '-1200');
    assert.equal(csvCell(-12.5), '-12.5');
    assert.equal(csvCell('-0'), '-0');
    assert.equal(csvCell(-0), '0', 'String(-0) 就是 0');
    // 原有口径不变
    assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
    assert.equal(csvCell('+1'), "'+1");
    assert.equal(csvCell('@cmd'), "'@cmd");
    assert.equal(csvCell('1-1'), '1-1');
});

test('formatDateTime：非法时区降级到配置时区，仍输出完整「日期 时间」（F-63 缺陷③）', () => {
    const ts = Date.parse('2026-12-27T16:30:05Z');
    const bad = formatDateTime(ts, 'Not/AZone');
    assert.match(bad, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, '非法时区不能只吐日期');
    assert.equal(bad, formatDateTime(ts, CONFIG.timeZone), '降级目标是服务端配置时区');
    // 空/缺省时区沿用 Asia/Shanghai
    assert.equal(formatDateTime(ts, ''), '2026-12-28 00:30:05');
    // 时间戳垃圾值按 0 处理，不抛错
    assert.equal(formatDateTime('abc', 'UTC'), '1970-01-01 00:00:00');
});

test('formatDateTime：按 timeZone 缓存 Intl.DateTimeFormat（F-63 缺陷②，5 万行不再 8 秒）', () => {
    const ts = Date.parse('2026-12-28T01:02:03Z');
    const base = __getDateTimeFormatCacheSize();
    for (let i = 0; i < 200; i++) formatDateTime(ts + i * 1000, 'Europe/London');
    const afterFirst = __getDateTimeFormatCacheSize();
    assert.equal(afterFirst, base + 1, '200 行同区只建 1 个实例');
    for (let i = 0; i < 200; i++) formatDateTime(ts + i * 1000, 'Europe/London');
    assert.equal(__getDateTimeFormatCacheSize(), afterFirst, '再跑一遍不新建实例');
    // 非法时区缓存 null，不会每行抛一次 RangeError
    for (let i = 0; i < 10; i++) formatDateTime(ts, 'Bad/Zone');
    assert.equal(__getDateTimeFormatCacheSize(), afterFirst + 1);

    // 顺带锁一下吞吐：5 万行 × 2 列时间格式化远低于 1 秒（缓存前是 8 秒级）
    const started = process.hrtime.bigint();
    let out = '';
    for (let i = 0; i < 100000; i++) out = formatDateTime(ts + i * 1000, 'Asia/Shanghai');
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    assert.equal(out.length, 19);
    assert.ok(ms < 3000, `10 万次格式化应远低于 3 秒，实测 ${ms.toFixed(1)}ms`);
});

test('货币流水 CSV：带 BOM、表头、经营/未归因分组，导出全部页（不受单页 limit 限制）', () => {
    resetLedgerWritersForTest();
    const dir = path.join(tmpDir, 'currency-ledger', ACCOUNT);
    fs.rmSync(dir, { recursive: true, force: true });
    const now = Date.now();
    const SELL = { key: 'ItemService.Sell', label: '出售', method: 'ItemService.Sell' };
    const LOGIN = { key: 'login_sync', label: '登录校准（离线期间的变化）' };
    observeBalance(ACCOUNT, 'gold', 1000, null, now);
    const count = 30;
    for (let i = 1; i <= count; i++) {
        observeBalance(ACCOUNT, 'gold', 1000 + i * 10, i === 1 ? LOGIN : SELL, now + i * 1000);
    }
    // 单页只取 5 条，但按游标翻完能得到全部 30 条
    const all = [];
    let before = '';
    let timeZone = '';
    for (let page = 0; page < 20; page++) {
        const d = readLedger(ACCOUNT, { days: 1, limit: 5, before, now: now + 60000 });
        timeZone = d.timeZone || timeZone;
        all.push(...d.entries);
        if (!d.hasMore || !d.nextCursor) break;
        before = d.nextCursor;
    }
    assert.equal(all.length, count, '翻页读全 30 条');
    const csv = currencyLedgerCsv({ entries: all, timeZone }, { timeZone });
    assert.ok(csv.startsWith('\uFEFF'), '有 UTF-8 BOM，Excel 打开中文不乱码');
    const lines = csv.replace(/^\uFEFF/, '').trim().split('\r\n');
    assert.equal(lines.length, count + 1);
    assert.equal(lines[0], '时间,币种,变动,变动前余额,变动后余额,原因,汇总组,请求方法,同时进行,归因分组');
    assert.ok(lines.some(l => l.includes(',出售,') && l.endsWith(',经营')));
    assert.ok(lines.some(l => l.includes('登录校准（离线期间的变化）') && l.endsWith(',未归因')));
    // 首列是服务器时区的日期时间
    assert.match(lines[1], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2},/);
});

test('农作物流水 CSV：含肥料/种植/收获/出售中文明细与指标列', () => {
    resetLedgerWritersForTest();
    const dir = path.join(tmpDir, 'farm-ledger', ACCOUNT);
    fs.rmSync(dir, { recursive: true, force: true });
    const now = Date.now();
    appendEntry('farm-ledger', ACCOUNT, now, { id: 'f1', ts: now, op: 'buy_seed', seedId: 20100, seedName: '竹笋', count: 2, totalCost: 3120, unitPrice: 1560 });
    appendEntry('farm-ledger', ACCOUNT, now + 1, { id: 'f2', ts: now + 1, op: 'plant', seedId: 20100, seedName: '竹笋', landCount: 2, landIds: [1, 2] });
    appendEntry('farm-ledger', ACCOUNT, now + 2, { id: 'f3', ts: now + 2, op: 'harvest', harvestCount: 2, harvestInfo: [{ landId: 1, name: '竹笋', exp: 50 }, { landId: 2, name: '竹笋', exp: 50 }], fruitGains: [{ id: 40050, name: '竹笋', count: 120 }] });
    appendEntry('farm-ledger', ACCOUNT, now + 3, { id: 'f4', ts: now + 3, op: 'sell', items: [{ id: 40050, name: '竹笋', count: 120, unitPrice: 26 }], goldEarned: 3120 });
    appendEntry('farm-ledger', ACCOUNT, now + 4, { id: 'f5', ts: now + 4, op: 'fertilize', fertilizerId: 1011, fertilizerName: '普通化肥', times: 2, landCount: 2, landIds: [1, 2] });
    const data = readFarmLedger(ACCOUNT, { days: 1, now: now + 10 });
    assert.equal(typeof data.timeZone, 'string');
    const csv = operationLedgerCsv(data, { type: 'farm' });
    assert.ok(csv.startsWith('\uFEFF'));
    const lines = csv.replace(/^\uFEFF/, '').trim().split('\r\n');
    assert.equal(lines.length, 6);
    assert.equal(lines[0], '时间,动作,明细,经验,金币收入,金币支出,标签');
    assert.ok(lines.some(l => l.includes('买种子') && l.includes('竹笋×2@1560') && l.includes(',0,0,3120,')));
    assert.ok(lines.some(l => l.includes('收获') && l.includes('2 块：竹笋')));
    assert.ok(lines.some(l => l.includes('出售') && l.includes('竹笋×120@26')));
    assert.ok(lines.some(l => l.includes('施肥') && l.includes('普通化肥 施 2 块')));
    // 汇总指标：卖出得 3120、买种子花 3120、收获经验 100
    const total = data.summary.total;
    assert.equal(total.income, 3120);
    assert.equal(total.expense, 3120);
    assert.equal(total.exp, 100);
});

test('牧场流水 CSV：中文动作名 + 消耗/获得物品', () => {
    resetLedgerWritersForTest();
    const dir = path.join(tmpDir, 'ranch-ledger', ACCOUNT);
    fs.rmSync(dir, { recursive: true, force: true });
    const now = Date.now();
    appendEntry('ranch-ledger', ACCOUNT, now, { id: 'r1', ts: now, action: 'sell', label: '出售牧场产物', completed: 2, costs: [{ id: 1060014, name: '龙猫崽', count: 21 }], rewards: [{ id: 1007, name: '金券', count: 55104 }, { id: 1008, name: '松果', count: 189 }] });
    const data = readRanchLedger(ACCOUNT, { days: 1, now: now + 10 });
    const csv = operationLedgerCsv(data, { type: 'ranch' });
    const lines = csv.replace(/^\uFEFF/, '').trim().split('\r\n');
    assert.equal(lines[0], '时间,动作,明细,牧场经验,金券收入,金券支出,标签');
    assert.ok(lines[1].includes('出售') && lines[1].includes('消耗 龙猫崽×21') && lines[1].includes('获得 金券×55104、松果×189'));
    assert.ok(lines[1].includes(',55104,'));
});
