// 覆盖 web/src/utils/ledger-view.mjs：面板流水的方向/金额/拆分/按天分组/分页与筛选参数（F-56）。
// 口径与后端一致：方向只看 delta 符号；未归因 = login_sync/server_push/balance_refresh
// （core/src/services/currency-ledger.ts:99 UNATTRIBUTED_REASON_KEYS）；reasonKey 折叠会丢
// auto/manual 段（同文件 :606 normalizeReasonGroup），来源回落到 reason 文案前缀。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  attributionSource,
  attributionSourceLabel,
  buildCurrencyQuery,
  buildExportPath,
  buildOperationQuery,
  bucketRows,
  cursorInvalid,
  currencyLabel,
  dayLabel,
  directionLabel,
  directionOf,
  entryBucket,
  entryLabel,
  formatLedgerAmount,
  formatLedgerClock,
  formatLedgerTime,
  formatNumber,
  groupByDay,
  isUnattributedEntry,
  LEDGER_BUCKETS,
  LEDGER_CURRENCIES,
  LEDGER_DAY_OPTIONS,
  matchesBucket,
  mergeEntries,
  nextCursorOf,
  operationDetailText,
  operationMetrics,
  operationOptionsFor,
  reasonOptionsFor,
  totalsOf,
  UNATTRIBUTED_REASON_KEYS,
} from '../src/utils/ledger-view.mjs'

function entry(overrides = {}) {
  return {
    id: 'e1',
    ts: Date.UTC(2026, 11, 31, 1, 2, 3),
    currency: 'gold',
    delta: 100,
    balanceBefore: 1000,
    balanceAfter: 1100,
    reasonKey: 'farm.manual.harvest',
    reason: '自家农场 收获『白萝卜』×3',
    day: '2026-12-31',
    ...overrides,
  }
}

test('方向只看 delta 符号，0 记无变动', () => {
  assert.equal(directionOf(120), 'in')
  assert.equal(directionOf(-120), 'out')
  assert.equal(directionOf(0), 'none')
  assert.equal(directionOf('abc'), 'none')
  assert.equal(directionLabel('in'), '收入')
  assert.equal(directionLabel('out'), '支出')
  assert.equal(directionLabel('none'), '无变动')
})

test('金额格式化带千分位与符号', () => {
  assert.equal(formatNumber(1234567.891), '1,234,567.89')
  assert.equal(formatLedgerAmount(1200), '+1,200')
  assert.equal(formatLedgerAmount(-1200), '-1,200')
  assert.equal(formatLedgerAmount(0), '0')
})

test('未归因集合与后端一致，三键外都算经营', () => {
  assert.deepEqual([...UNATTRIBUTED_REASON_KEYS], ['login_sync', 'server_push', 'balance_refresh'])
  for (const key of UNATTRIBUTED_REASON_KEYS) {
    assert.equal(isUnattributedEntry(entry({ reasonKey: key })), true)
    assert.equal(entryBucket(entry({ reasonKey: key })), 'unattributed')
  }
  assert.equal(entryBucket(entry({ reasonKey: 'steal.harvest' })), 'operating')
  assert.equal(matchesBucket(entry({ reasonKey: 'server_push' }), 'operating'), false)
  assert.equal(matchesBucket(entry({ reasonKey: 'server_push' }), 'unattributed'), true)
  assert.equal(matchesBucket(entry({ reasonKey: 'server_push' }), 'all'), true)
  assert.equal(matchesBucket(entry({ reasonKey: 'server_push' }), ''), true)
  assert.equal(LEDGER_BUCKETS.length, 3)
})

test('归因来源：未折叠看键，折叠后回落到文案前缀', () => {
  assert.equal(attributionSource(entry({ reasonKey: 'qingmei.auto.exchange:3' })), 'auto')
  assert.equal(attributionSource(entry({ reasonKey: 'qingmei.manual.exchange:3' })), 'manual')
  // steal.auto.harvest 被折叠成 steal.harvest，键里没有来源，只能看「农场自动」前缀
  assert.equal(attributionSource(entry({ reasonKey: 'steal.harvest', reason: '农场自动 偷取好友作物' })), 'auto')
  assert.equal(attributionSource(entry({ reasonKey: 'steal.harvest', reason: '自家农场 偷取好友作物' })), 'manual')
  assert.equal(attributionSourceLabel('auto'), '自动')
  assert.equal(attributionSourceLabel('manual'), '手动')
})

test('条目文案优先 summaryLabel（汇总行不带单笔明细）', () => {
  assert.equal(entryLabel(entry({ summaryLabel: '自家农场 收获白萝卜' })), '自家农场 收获白萝卜')
  assert.equal(entryLabel(entry({ summaryLabel: '' })), '自家农场 收获『白萝卜』×3')
  assert.equal(entryLabel(entry({ summaryLabel: '', reason: '' })), 'farm.manual.harvest')
})

test('时间按服务器时区展示，非法时区回落到本地', () => {
  const ts = Date.UTC(2026, 11, 31, 1, 2, 3)
  assert.equal(formatLedgerTime(ts, 'Asia/Shanghai'), '2026-12-31 09:02:03')
  assert.equal(formatLedgerTime(ts, 'UTC'), '2026-12-31 01:02:03')
  assert.equal(formatLedgerClock(ts, 'Asia/Shanghai'), '09:02:03')
  assert.equal(formatLedgerTime(0), '')
  // 非法时区不能让渲染抛错
  assert.match(formatLedgerTime(ts, 'Not/AZone'), /^2026-12-3\d \d{2}:02:03$/)
})

test('日期标签：今天/昨天/原样', () => {
  assert.equal(dayLabel('2026-12-31', '2026-12-31'), '今天')
  assert.equal(dayLabel('2026-12-30', '2026-12-31'), '昨天')
  assert.equal(dayLabel('2026-12-20', '2026-12-31'), '2026-12-20')
  assert.equal(dayLabel('', '2026-12-31'), '')
  assert.equal(dayLabel('2026-12-20'), '2026-12-20')
})

test('按天分组聚合收支并保持后端顺序', () => {
  const list = [
    entry({ id: 'a', ts: 3, delta: 100, day: '2026-12-31' }),
    entry({ id: 'b', ts: 2, delta: -30, day: '2026-12-31' }),
    entry({ id: 'c', ts: 1, delta: -5, day: '2026-12-30' }),
  ]
  const groups = groupByDay(list, '2026-12-31')
  assert.equal(groups.length, 2)
  assert.equal(groups[0].day, '2026-12-31')
  assert.equal(groups[0].label, '今天')
  assert.equal(groups[0].income, 100)
  assert.equal(groups[0].expense, 30)
  assert.equal(groups[0].net, 70)
  assert.equal(groups[0].count, 2)
  assert.equal(groups[1].label, '昨天')
  assert.equal(groups[1].expense, 5)
  assert.deepEqual(totalsOf(list), { income: 100, expense: 35, net: 65, count: 3 })
  assert.deepEqual(totalsOf(null), { income: 0, expense: 0, net: 0, count: 0 })
  // delta=0 是非因果条目（isNonCausalTrace 声明不产生四币变动），可见但不进收支
  assert.deepEqual(totalsOf([entry({ delta: 0 })]), { income: 0, expense: 0, net: 0, count: 1 })
})

test('货币流水查询参数：空值不发，days/limit 兜默认', () => {
  assert.deepEqual(buildCurrencyQuery({ days: 7, currency: 'gold', reason: '', keyword: '  ', limit: 100 }), {
    days: 7,
    currency: 'gold',
    limit: 100,
  })
  assert.deepEqual(buildCurrencyQuery({}), { days: 7, limit: 100 })
  assert.deepEqual(buildCurrencyQuery({ days: 0, limit: 0 }), { days: 7, limit: 100 })
})

test('操作流水查询参数：scene 只认 ranch，其余落 farm', () => {
  assert.equal(buildOperationQuery({ scene: 'ranch', days: 3 }).scene, 'ranch')
  assert.equal(buildOperationQuery({ scene: 'farm', days: 3 }).scene, 'farm')
  assert.equal(buildOperationQuery({ scene: 'restaurant', days: 3 }).scene, 'farm')
  assert.deepEqual(buildOperationQuery({ days: 3, op: 'harvest' }), { scene: 'farm', days: 3, op: 'harvest', limit: 100 })
})

test('导出地址与列表同参数，但不带 before/limit', () => {
  const currencyPath = buildExportPath('currency', { days: 7, currency: 'gold', reason: 'steal.harvest', keyword: '萝卜' })
  assert.equal(currencyPath, '/api/currency-ledger/export?days=7&currency=gold&reason=steal.harvest&keyword=%E8%90%9D%E5%8D%9C')
  const ranchPath = buildExportPath('operation', { scene: 'ranch', days: 3, op: 'feed' })
  assert.equal(ranchPath, '/api/operation-ledger/export?scene=ranch&days=3&op=feed')
  assert.equal(buildExportPath('currency', {}), '/api/currency-ledger/export?days=7')
})

test('游标分页：hasMore 才给游标，cursorInvalid 单独标记', () => {
  assert.equal(nextCursorOf({ hasMore: true, nextCursor: 'abc' }), 'abc')
  assert.equal(nextCursorOf({ hasMore: false, nextCursor: 'abc' }), '')
  assert.equal(nextCursorOf(null), '')
  assert.equal(cursorInvalid({ cursorInvalid: true }), true)
  assert.equal(cursorInvalid({}), false)
})

test('分页合并按 id 去重并保持顺序', () => {
  const merged = mergeEntries([entry({ id: 'a' }), entry({ id: 'b' })], [entry({ id: 'b' }), entry({ id: 'c' })])
  assert.deepEqual(merged.map(item => item.id), ['a', 'b', 'c'])
  assert.deepEqual(mergeEntries(null, [entry({ id: 'x' })]).map(item => item.id), ['x'])
})

test('summary 桶转行：经营与未归因分开', () => {
  const summary = {
    gold: {
      income: 300,
      expense: 100,
      net: 200,
      count: 4,
      operating: { income: 300, expense: 60, net: 240, count: 3 },
      unattributed: { income: 0, expense: 40, net: -40, count: 1 },
    },
  }
  const rows = bucketRows(summary, 'gold')
  assert.equal(rows.length, 2)
  assert.deepEqual(rows[0], { key: 'operating', label: '经营', income: 300, expense: 60, net: 240, count: 3 })
  assert.deepEqual(rows[1], { key: 'unattributed', label: '未归因', income: 0, expense: 40, net: -40, count: 1 })
  assert.deepEqual(bucketRows(summary, 'coupon'), [])
  assert.deepEqual(bucketRows(null, 'gold'), [])
})

test('原因筛选项按币种过滤并标未归因', () => {
  const options = [
    { currency: 'gold', reasonKey: 'steal.harvest', reason: '偷取好友作物', count: 3, unattributed: false },
    { currency: 'gold', reasonKey: 'server_push', reason: '服务端推送（无对应请求）', count: 7, unattributed: true },
    { currency: 'coupon', reasonKey: 'charity.manual.donate', reason: '公益捐赠', count: 1, unattributed: false },
  ]
  assert.deepEqual(reasonOptionsFor(options, 'gold').map(item => item.value), ['steal.harvest', 'server_push'])
  assert.equal(reasonOptionsFor(options, 'gold')[1].label, '服务端推送（无对应请求）·未归因（7）')
  assert.equal(reasonOptionsFor(options, 'coupon').length, 1)
  assert.equal(reasonOptionsFor(options, '').length, 3)
  assert.deepEqual(reasonOptionsFor(null, 'gold'), [])
})

test('操作流水动作筛选项与指标', () => {
  const summary = { actions: [{ key: 'harvest', label: '收获', times: 12, exp: 10, income: 900, expense: 0 }] }
  assert.deepEqual(operationOptionsFor(summary), [{ value: 'harvest', label: '收获（12 次）' }])
  assert.deepEqual(operationMetrics({ metrics: { exp: 5, income: 100, expense: 20 } }), { exp: 5, income: 100, expense: 20 })
  assert.deepEqual(operationMetrics({}), { exp: 0, income: 0, expense: 0 })
})

test('操作明细摘要按场景取字段', () => {
  assert.equal(operationDetailText({ costs: [{ name: '松果', count: 2 }], rewards: [{ name: '幼崽', count: 1 }] }), '-松果×2 +幼崽×1')
  assert.equal(operationDetailText({ op: 'buy_seed', seedName: '白萝卜', count: 3, totalCost: 1200 }), '白萝卜×3 1,200 金币')
  assert.equal(operationDetailText({ op: 'plant', landCount: 4 }), '4 块地')
  assert.equal(operationDetailText({ op: 'fertilize', fertilizerName: '普通化肥', times: 2, landCount: 3 }), '普通化肥×2 次 3 块地')
  assert.equal(operationDetailText({ op: 'harvest', harvestCount: 9, fruitGains: [{ name: '白萝卜', count: 9 }] }), '收获 9 个 白萝卜×9')
  assert.equal(operationDetailText({ op: 'sell', items: [{ name: '白萝卜', count: 5 }], goldEarned: 250 }), '白萝卜×5 250 金币')
  assert.equal(operationDetailText({}), '')
})

test('币种文案与选项表', () => {
  assert.deepEqual(LEDGER_CURRENCIES.map(item => item.value), ['gold', 'coupon', 'goldBean', 'diamond'])
  assert.equal(currencyLabel('goldBean'), '金豆豆')
  assert.equal(currencyLabel('unknown'), 'unknown')
  assert.deepEqual(LEDGER_DAY_OPTIONS.map(item => item.value), [1, 3, 7, 14, 30])
})
