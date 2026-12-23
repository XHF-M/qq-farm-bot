import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { discountLabel, mapRanchState } from '../src/utils/ranch.ts'

const read = relative => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8')

test('discountLabel：几折只由原价与折后价算出，边界不伪造折扣', () => {
  // 实测三档：松果 2850→750 / 5400→3900 等。
  assert.equal(discountLabel('2850', '750'), '2.6折')
  assert.equal(discountLabel('5400', '2700'), '5折')
  assert.equal(discountLabel('750', '600'), '8折')
  assert.equal(discountLabel('5400', '3900'), '7.2折')
  // 便宜到四舍五入后不足 0.1 折：不硬凑成 0.1 折，返回空串（价格仍按折后价）。
  assert.equal(discountLabel('10000', '1'), '')
  // 相等 / 折后更贵 / 非法值：不标折扣。
  assert.equal(discountLabel('750', '750'), '')
  assert.equal(discountLabel('750', '800'), '')
  assert.equal(discountLabel('0', '1'), '')
  assert.equal(discountLabel('abc', '1'), '')
  assert.equal(discountLabel('750', '0'), '')
})

test('仓鼠集市折扣：打折商品划原价并标几折，未打折或旧后端不标', () => {
  const state = mapRanchState({
    market: {
      opened: true,
      present: true,
      periodDay: '1',
      roundIndex: '1',
      shelves: [
        { id: 1, name: '便便特惠', sort: 1 },
        { id: 3, name: '农场精选', sort: 3 },
      ],
      goods: [
        // 农场精选 · 松果换 4 小时：原价 2850，折后 750。
        { id: '9003', shelfId: 3, slot: 0, reward: { id: 80012, count: '1' }, price: { id: 1008, count: '750' }, balance: '100000', remaining: 2, requiredLevel: 5, available: true, discounted: true, originalPrice: { id: 1008, count: '2850' }, discountEndTime: 0 },
        // 便便特惠：服务端没打折。
        { id: '9001', shelfId: 1, slot: 0, reward: { id: 80012, count: '1' }, price: { id: 7002, count: '12' }, balance: '100', remaining: 1, requiredLevel: 5, available: true, discounted: false, originalPrice: { id: 7002, count: '12' }, discountEndTime: 0 },
        // 旧后端：完全没有折扣字段。
        { id: '9002', shelfId: 1, slot: 1, reward: { id: 80011, count: '1' }, price: { id: 7002, count: '3' }, balance: '100', remaining: 1, requiredLevel: 5, available: true },
      ],
    },
  })
  const [discounted, plain, legacy] = state.market.goods
  assert.equal(discounted.discounted, true)
  assert.equal(discounted.price.count, '750')
  assert.equal(discounted.originalPrice.count, '2850')
  assert.equal(discounted.discountText, '2.6折')

  assert.equal(plain.discounted, false)
  assert.equal(plain.price.count, '12')
  assert.equal(plain.originalPrice, null)
  assert.equal(plain.discountText, '')

  assert.equal(legacy.discounted, false)
  assert.equal(legacy.price.count, '3')
  assert.equal(legacy.originalPrice, null)
})

test('集市面板只在折扣生效时展示划线原价与折扣徽标', () => {
  const panel = read('../src/components/ranch/RanchMallPanel.vue')
  assert.match(panel, /good\.discounted && good\.originalPrice/)
  assert.match(panel, /good\.discountText/)
  assert.match(panel, /line-through/)
  assert.match(panel, /折扣中/)
})
