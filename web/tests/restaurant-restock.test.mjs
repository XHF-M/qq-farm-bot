// 补货阈值（F-58）：锁「填了值 → 保存出去 → 重新读回来还是原值」这条链路。
// 用户实测过「保存成功但切菜单回来变回 0」，所以这里既锁前端夹取口径，也锁回读校验。
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RESTOCK_THRESHOLD_DEFAULT,
  RESTOCK_THRESHOLD_KEY,
  RESTOCK_THRESHOLD_MAX,
  RESTOCK_THRESHOLD_MIN,
  clampRestockThreshold,
  restockThresholdSaved,
} from '../src/utils/restaurant-restock.mjs'

test('补货阈值：键名与后端一致，缺省 0 = 不满就补', () => {
  assert.equal(RESTOCK_THRESHOLD_KEY, 'restaurant_restock_threshold_percent')
  assert.equal(RESTOCK_THRESHOLD_DEFAULT, 0)
  assert.equal(RESTOCK_THRESHOLD_MIN, 0)
  assert.equal(RESTOCK_THRESHOLD_MAX, 99)
})

test('补货阈值：只收 0–99 整数，空值/非法值回落 0，越界夹到 99', () => {
  assert.equal(clampRestockThreshold(35), 35)
  assert.equal(clampRestockThreshold('35'), 35)
  assert.equal(clampRestockThreshold(35.4), 35)
  assert.equal(clampRestockThreshold(0), 0)
  assert.equal(clampRestockThreshold(''), 0)
  assert.equal(clampRestockThreshold(null), 0)
  assert.equal(clampRestockThreshold(undefined), 0)
  assert.equal(clampRestockThreshold(true), 0)
  assert.equal(clampRestockThreshold('abc'), 0)
  assert.equal(clampRestockThreshold(-5), 0)
  assert.equal(clampRestockThreshold(100), 99)
  assert.equal(clampRestockThreshold(999), 99)
})

test('补货阈值：存进去 35，服务端回读 35 才算保存成功（不能是 0）', () => {
  const payload = { [RESTOCK_THRESHOLD_KEY]: clampRestockThreshold(35) }
  // 后端 GET /api/settings 回的原样值
  const reloaded = { [RESTOCK_THRESHOLD_KEY]: payload[RESTOCK_THRESHOLD_KEY] }
  assert.equal(reloaded[RESTOCK_THRESHOLD_KEY], 35)
  assert.equal(restockThresholdSaved(reloaded, 35), true)
  // 键被后端静默丢掉（旧版本白名单/归一化分支没覆盖）时必须判为没生效，
  // 否则前端会以为保存成功，用户切个菜单回来才发现变回 0。
  assert.equal(restockThresholdSaved({}, 35), false)
  assert.equal(restockThresholdSaved({ [RESTOCK_THRESHOLD_KEY]: 0 }, 35), false)
  assert.equal(restockThresholdSaved(null, 35), false)
})

test('补货阈值：显式保存 0（改回不满就补）也是有效保存', () => {
  assert.equal(restockThresholdSaved({ [RESTOCK_THRESHOLD_KEY]: 0 }, 0), true)
  assert.equal(restockThresholdSaved({ [RESTOCK_THRESHOLD_KEY]: '0' }, 0), true)
  // 0 不能被当 falsy 丢掉后拿默认值兜底成「没保存」
  assert.equal(restockThresholdSaved({ [RESTOCK_THRESHOLD_KEY]: 0 }, ''), true)
})
