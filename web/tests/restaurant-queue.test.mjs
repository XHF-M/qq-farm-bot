import assert from 'node:assert/strict'
import test from 'node:test'
import {
  RESTAURANT_QUEUE_TIMEOUT_MS,
  QUEUE_TIMEOUT_NOTICE,
  READ_TIMEOUT_NOTICE,
  isQueueTimeoutError,
  restaurantErrorText,
  restaurantRequestTimeout,
  shouldReloadAfterError,
} from '../src/utils/restaurant-queue.mjs'

test('餐厅读写都按队列预算走，其它请求交给 axios 默认值', () => {
  assert.equal(restaurantRequestTimeout('get', '/api/restaurant'), RESTAURANT_QUEUE_TIMEOUT_MS)
  assert.equal(restaurantRequestTimeout('get', '/api/restaurant/staff'), RESTAURANT_QUEUE_TIMEOUT_MS)
  assert.equal(restaurantRequestTimeout(undefined, '/api/restaurant/build'), RESTAURANT_QUEUE_TIMEOUT_MS)
  // 写操作也进同一个场景互斥队列：默认 10s 会在后端还在排队时先 abort
  assert.equal(restaurantRequestTimeout('post', '/api/restaurant/wage/claim'), RESTAURANT_QUEUE_TIMEOUT_MS)
  assert.equal(restaurantRequestTimeout('get', '/api/settings'), undefined)
  assert.equal(restaurantRequestTimeout('post', '/api/login'), undefined)
  assert.equal(restaurantRequestTimeout('delete', '/api/restaurant'), undefined)
})

test('后端排队超时（AUTOMATION_QUEUE_TIMEOUT）翻成可读文案', () => {
  const error = Object.assign(new Error('后台任务繁忙，排队超时，请稍后重试'), { code: 'AUTOMATION_QUEUE_TIMEOUT' })
  assert.equal(isQueueTimeoutError(error), true)
  assert.equal(restaurantErrorText(error), QUEUE_TIMEOUT_NOTICE)
  assert.equal(shouldReloadAfterError(error), true)
})

test('worker 侧 API Timeout 与 axios timeout 都算超时，但文案不同', () => {
  const apiTimeout = new Error('API Timeout')
  assert.equal(isQueueTimeoutError(apiTimeout), true)
  assert.equal(restaurantErrorText(apiTimeout), QUEUE_TIMEOUT_NOTICE)
  // 超时后动作可能已在后台跑完，必须重读状态
  assert.equal(shouldReloadAfterError(apiTimeout), true)

  const axiosTimeout = Object.assign(new Error('timeout of 55000ms exceeded'), { code: 'ECONNABORTED' })
  assert.equal(isQueueTimeoutError(axiosTimeout), true)
  assert.equal(restaurantErrorText(axiosTimeout), READ_TIMEOUT_NOTICE)
})

test('普通业务错误原样透出，不重读状态', () => {
  const error = new Error('餐厅还没开张')
  assert.equal(isQueueTimeoutError(error), false)
  assert.equal(shouldReloadAfterError(error), false)
  assert.equal(restaurantErrorText(error), '餐厅还没开张')
  assert.equal(restaurantErrorText(null, '读取餐厅失败'), '读取餐厅失败')
  assert.equal(restaurantErrorText({}, '读取餐厅失败'), '读取餐厅失败')
})

test('错误对象只有 code 没有 message 时也能识别排队超时', () => {
  const error = { code: 'AUTOMATION_QUEUE_TIMEOUT' }
  assert.equal(isQueueTimeoutError(error), true)
  assert.equal(restaurantErrorText(error), QUEUE_TIMEOUT_NOTICE)
})
