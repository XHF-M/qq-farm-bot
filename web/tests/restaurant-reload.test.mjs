import assert from 'node:assert/strict'
import test from 'node:test'
import { shouldRunRestaurantLoad } from '../src/utils/restaurant-reload.mjs'

test('空闲时放行', () => {
  assert.equal(shouldRunRestaurantLoad({ busy: false, loading: false, afterAction: false }), true)
  assert.equal(shouldRunRestaurantLoad(), true)
})

test('动作进行中，非收尾重读要被挡掉（不抢队列）', () => {
  assert.equal(shouldRunRestaurantLoad({ busy: true, loading: false, afterAction: false }), false)
})

test('动作收尾后的重读必须放行，否则界面只弹 toast 不更新', () => {
  assert.equal(shouldRunRestaurantLoad({ busy: true, loading: false, afterAction: true }), true)
})

test('已经有读取在飞时一律不并发', () => {
  assert.equal(shouldRunRestaurantLoad({ busy: false, loading: true, afterAction: true }), false)
  assert.equal(shouldRunRestaurantLoad({ busy: true, loading: true, afterAction: true }), false)
})

test('只认 true 才算收尾重读，脏值不放行', () => {
  assert.equal(shouldRunRestaurantLoad({ busy: true, loading: false, afterAction: 'yes' }), false)
})
