// 覆盖 web/src/utils/restaurant-gift-gids.mjs：餐厅送花好友名单的归一化与「是否改动」判定。
// 规则必须跟后端 core/src/config/restaurant-automation.ts 的 restaurantDecorGiftGids() 对齐：
// 去重保序、丢 0 与非数字、最多 100 个，否则「已填 N 个」的计数会跟真正保存的数组对不上。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  DECOR_GIFT_GIDS_MAX,
  decorGiftGidsText,
  isDecorGiftGidsEqual,
  normalizeDecorGiftGids,
} from '../src/utils/restaurant-gift-gids.mjs'

test('数组输入：去重保序，丢掉空串 / 非数字 / 0 / 超长', () => {
  assert.deepEqual(
    normalizeDecorGiftGids(['1003918116', ' 1003918116 ', '', 'abc', '0', '000', '12', null, 1004903392, '12345678901234567890']),
    ['1003918116', '12', '1004903392'],
  )
  assert.deepEqual(normalizeDecorGiftGids([]), [])
  assert.deepEqual(normalizeDecorGiftGids(undefined), [])
  assert.deepEqual(normalizeDecorGiftGids(null), [])
  assert.deepEqual(normalizeDecorGiftGids(123456), [], '数字标量不当成名单')
})

test('文本输入：逗号、中文逗号、换行、空格都算分隔，半截 gid 不会被吞', () => {
  assert.deepEqual(
    normalizeDecorGiftGids('1003918116, 1004903392\n1003918116， 1217192699  '),
    ['1003918116', '1004903392', '1217192699'],
  )
  assert.deepEqual(normalizeDecorGiftGids('   \n ,  '), [])
})

test(`最多保留前 ${DECOR_GIFT_GIDS_MAX} 个，多的按顺序丢掉`, () => {
  const many = Array.from({ length: DECOR_GIFT_GIDS_MAX + 5 }, (_, i) => String(1000000000 + i))
  const result = normalizeDecorGiftGids(many)
  assert.equal(result.length, DECOR_GIFT_GIDS_MAX)
  assert.equal(result[0], '1000000000')
  assert.equal(result[DECOR_GIFT_GIDS_MAX - 1], String(1000000000 + DECOR_GIFT_GIDS_MAX - 1))
})

test('文本框回填用逗号分隔；空值与全是非法值时给空串而不是误导性占位', () => {
  assert.equal(decorGiftGidsText(['1003918116', '1004903392']), '1003918116,1004903392')
  assert.equal(decorGiftGidsText([]), '')
  assert.equal(decorGiftGidsText(undefined), '')
  assert.equal(decorGiftGidsText('abc, 0'), '')
})

test('改动判定：只差空白/分隔符不算改动，顺序或成员变了才算', () => {
  assert.equal(isDecorGiftGidsEqual('1003918116,\n1004903392 ', ['1003918116', '1004903392']), true)
  assert.equal(isDecorGiftGidsEqual('', []), true)
  assert.equal(isDecorGiftGidsEqual('1004903392,1003918116', ['1003918116', '1004903392']), false)
  assert.equal(isDecorGiftGidsEqual('1003918116', ['1003918116', '1004903392']), false)
  assert.equal(isDecorGiftGidsEqual('abc', []), true, '全是非法值等于空名单')
})

test('自动化页送花名单：直接列好友勾选，改的是同一份 decorGiftText 草稿', () => {
  const autoVue = readFileSync(new URL('../src/components/restaurant/partitions/AutoPartition.vue', import.meta.url), 'utf8')
  const panelVue = readFileSync(new URL('../src/components/restaurant/RestaurantPanel.vue', import.meta.url), 'utf8')
  // 列表 + 勾选按钮 + 不在好友列表里的手填 GID 单独可移除
  assert.match(autoVue, /rest-gift-friends/)
  assert.match(autoVue, /toggleDecorGiftGid\(String\(friend\.gid\)\)/)
  assert.match(autoVue, /giftManualGids/)
  assert.match(autoVue, /loadGiftFriends\(true\)/)
  // 勾选只改 decorGiftText，保存走原有归一化链路；超过上限不允许多选
  assert.match(panelVue, /function toggleDecorGiftGid/)
  assert.match(panelVue, /current\.length >= DECOR_GIFT_GIDS_MAX/)
  // 好友来源只读 /api/friends/cache，空了才 forceSync；不能去拉 /api/restaurant/friends（会串行打餐厅协议）
  const start = panelVue.indexOf('function loadGiftFriends')
  const end = panelVue.indexOf('function toggleDecorGiftGid')
  const loadBody = panelVue.slice(start, end)
  assert.match(loadBody, /\/api\/friends\/cache/)
  assert.doesNotMatch(loadBody, /restaurant\/friends/)
})
