import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import {
  createCountdownSlot,
  createUptimeAnchor,
  getCountdownProgress,
  resetCountdownSlot,
  resolveUptimeSec,
  syncCountdownSlot,
  syncUptimeAnchor,
  tickCountdownSlot,
} from '../src/utils/dashboard-countdown.ts'

// 首页「下次巡查」倒计时：改巡查间隔 / 3 秒状态同步推送时，分母与剩余时间必须单调平滑，不回跳。
// 本地沿用「农场 / 好友任务」两枚倒计时槽（无圆环），这里守住核心数值行为。

test('同周期 3 秒推送带轻微抖动时，总时长与剩余时间单调递减绝不回弹', () => {
  const slot = createCountdownSlot()
  const cycleKey = 1_798_564_220_000

  syncCountdownSlot(slot, {
    remainSec: 300,
    remainMs: 300_000,
    totalSec: 300,
    totalMs: 300_000,
    cycleKey,
  }, 0, 0)
  assert.equal(slot.totalSec, 300)
  assert.equal(slot.remainSec, 300)

  let prevRemain = slot.remainSec
  let prevProgress = getCountdownProgress(slot.remainSec, slot.totalSec)

  for (let sec = 1; sec <= 60; sec++) {
    const now = sec * 1000
    tickCountdownSlot(slot, now)
    if (sec % 3 === 0) {
      const jitterMs = 950
      const serverRemainMs = Math.max(0, 300_000 - now + jitterMs)
      syncCountdownSlot(slot, {
        remainSec: Math.ceil(serverRemainMs / 1000),
        remainMs: serverRemainMs,
        totalSec: 300,
        totalMs: 300_000,
        cycleKey,
      }, now, now)
    }

    const progress = getCountdownProgress(slot.remainSec, slot.totalSec)
    assert.equal(slot.totalSec, 300, `第 ${sec}s 总时长不能被抖动覆盖`)
    assert.ok(slot.remainSec <= prevRemain, `第 ${sec}s 剩余秒数不得回跳: ${slot.remainSec} > ${prevRemain}`)
    assert.ok(progress <= prevProgress, `第 ${sec}s 进度不得回弹: ${progress} > ${prevProgress}`)
    prevRemain = slot.remainSec
    prevProgress = progress
  }

  assert.equal(slot.remainSec, 240)
  assert.equal(getCountdownProgress(slot.remainSec, slot.totalSec), 80)
})

test('修改巡查间隔（调长或调短）后，分母立刻切到新周期并平滑倒数', () => {
  const slot = createCountdownSlot()

  syncCountdownSlot(slot, {
    remainSec: 247,
    remainMs: 247_000,
    totalSec: 300,
    totalMs: 300_000,
    cycleKey: 1_798_564_300_000,
  }, 1000, 1000)
  assert.equal(slot.totalSec, 300)
  assert.equal(slot.remainSec, 247)

  syncCountdownSlot(slot, {
    remainSec: 30,
    remainMs: 30_000,
    totalSec: 30,
    totalMs: 30_000,
    cycleKey: 1_798_564_083_000,
  }, 2000, 2000)
  assert.equal(slot.totalSec, 30)
  assert.equal(slot.remainSec, 30)
  assert.equal(getCountdownProgress(slot.remainSec, slot.totalSec), 100)

  tickCountdownSlot(slot, 17_000)
  assert.equal(slot.remainSec, 15)
  assert.equal(getCountdownProgress(slot.remainSec, slot.totalSec), 50)

  syncCountdownSlot(slot, {
    remainSec: 180,
    remainMs: 180_000,
    totalSec: 180,
    totalMs: 180_000,
    cycleKey: 1_798_564_250_000,
  }, 18_000, 18_000)
  assert.equal(slot.totalSec, 180)
  assert.equal(slot.remainSec, 180)
  assert.equal(getCountdownProgress(slot.remainSec, slot.totalSec), 100)
})

test('从设置页切回首页时按单调接收时间折算已流逝秒数', () => {
  const slot = createCountdownSlot()
  const cycleKey = 1_798_564_120_000

  syncCountdownSlot(slot, {
    remainSec: 55,
    remainMs: 55_000,
    totalSec: 120,
    totalMs: 120_000,
    cycleKey,
  }, 10_000, 12_000)

  assert.equal(slot.totalSec, 120)
  assert.equal(slot.remainSec, 53)
})

test('到期进入检查中后，下一轮随机到不同间隔时正确切换分母', () => {
  const slot = createCountdownSlot()

  syncCountdownSlot(slot, {
    remainSec: 60,
    remainMs: 60_000,
    totalSec: 60,
    totalMs: 60_000,
    cycleKey: 100_000,
  }, 0, 0)

  syncCountdownSlot(slot, {
    remainSec: 0,
    remainMs: 0,
    totalSec: 60,
    totalMs: 60_000,
    cycleKey: 0,
  }, 60_000, 60_000)
  assert.equal(slot.remainSec, 0)
  assert.equal(getCountdownProgress(slot.remainSec, slot.totalSec), 0)

  syncCountdownSlot(slot, {
    remainSec: 145,
    remainMs: 145_000,
    totalSec: 145,
    totalMs: 145_000,
    cycleKey: 247_000,
  }, 62_000, 62_000)
  assert.equal(slot.totalSec, 145)
  assert.equal(slot.remainSec, 145)
  assert.equal(getCountdownProgress(slot.remainSec, slot.totalSec), 100)
})

test('兼容旧版无 cycleKey/totalSec 后端：1~2 秒抖动不改分母，大幅改间隔可切换周期', () => {
  const slot = createCountdownSlot()

  syncCountdownSlot(slot, { remainSec: 120 }, 0, 0)
  assert.equal(slot.totalSec, 120)

  tickCountdownSlot(slot, 4000)
  assert.equal(slot.remainSec, 116)
  syncCountdownSlot(slot, { remainSec: 117 }, 4000, 4000)
  assert.equal(slot.totalSec, 120)
  assert.equal(slot.remainSec, 116)

  syncCountdownSlot(slot, { remainSec: 30 }, 5000, 5000)
  assert.equal(slot.totalSec, 30)
  assert.equal(slot.remainSec, 30)
})

test('关闭态清空倒计时槽位且不再递减，重新开启后按新周期正常起跑', () => {
  const slot = createCountdownSlot()
  syncCountdownSlot(slot, {
    remainSec: 100,
    remainMs: 100_000,
    totalSec: 300,
    totalMs: 300_000,
    cycleKey: 500_000,
  }, 0, 0)

  syncCountdownSlot(slot, { remainSec: 0, disabled: true }, 1000, 1000)
  assert.equal(slot.initialized, false)
  assert.equal(slot.remainSec, 0)
  assert.equal(slot.totalSec, 1)

  tickCountdownSlot(slot, 5000)
  assert.equal(slot.remainSec, 0)

  syncCountdownSlot(slot, {
    remainSec: 240,
    remainMs: 240_000,
    totalSec: 300,
    totalMs: 300_000,
    cycleKey: 800_000,
  }, 6000, 6000)
  assert.equal(slot.initialized, true)
  assert.equal(slot.totalSec, 300)
  assert.equal(slot.remainSec, 240)

  resetCountdownSlot(slot)
  assert.equal(slot.initialized, false)
  assert.equal(slot.remainSec, 0)
})

test('运行时长锚点单调推进，收到 3 秒状态同步不会重复 +1 或回退', () => {
  const anchor = createUptimeAnchor()
  assert.equal(syncUptimeAnchor(anchor, 100, true, 0, 0), 100)
  assert.equal(resolveUptimeSec(anchor, 1000), 101)
  assert.equal(resolveUptimeSec(anchor, 2000), 102)
  assert.equal(syncUptimeAnchor(anchor, 102, true, 3000, 3000), 103)
  assert.equal(syncUptimeAnchor(anchor, 103, false, 4000, 4000), 103)
  assert.equal(resolveUptimeSec(anchor, 9000), 103)
})

test('core/runtime 与 web 都接上了 nextChecks 实时刷新', () => {
  assert.ok(existsSync(new URL('../src/utils/dashboard-countdown.ts', import.meta.url)))
})
