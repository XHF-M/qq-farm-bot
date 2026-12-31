import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  countChangesFromSnapshot,
  countDraftChanges,
  parseDraftSnapshot,
  sameDraftValue,
} from '../src/utils/automation-draft.mjs'

describe('sameDraftValue', () => {
  it('空值三态互相等价（清空输入不该永久算未保存）', () => {
    assert.equal(sameDraftValue(undefined, null), true)
    assert.equal(sameDraftValue('', undefined), true)
    assert.equal(sameDraftValue('', 0), false)
    assert.equal(sameDraftValue(null, false), false)
  })

  it('数字与数字字符串等价', () => {
    assert.equal(sameDraftValue('10', 10), true)
    assert.equal(sameDraftValue(0, '0'), true)
    assert.equal(sameDraftValue('35', 0), false)
  })

  it('数组按顺序逐项比较', () => {
    assert.equal(sameDraftValue([1, 2], [1, 2]), true)
    assert.equal(sameDraftValue([1, 2], [2, 1]), false)
    assert.equal(sameDraftValue([], []), true)
    assert.equal(sameDraftValue([1], [1, 2]), false)
  })

  it('数组与对象不互通', () => {
    assert.equal(sameDraftValue([], {}), false)
  })

  it('对象递归比较，键顺序无关', () => {
    assert.equal(sameDraftValue({ a: 1, b: true }, { b: true, a: 1 }), true)
    assert.equal(sameDraftValue({ a: 1 }, { a: 2 }), false)
    assert.equal(sameDraftValue({ a: { b: '1' } }, { a: { b: 1 } }), true)
  })
})

describe('countDraftChanges', () => {
  it('没有差别时返回 0', () => {
    const snapshot = { automation: { farm: true, task: false }, fertilizerBuyOrganicCount: 10 }
    assert.equal(countDraftChanges(snapshot, snapshot), 0)
  })

  it('数的是叶子项，不是顶层键', () => {
    const saved = { automation: { farm: true, task: false, sell: true } }
    const draft = { automation: { farm: false, task: false, sell: true } }
    assert.equal(countDraftChanges(draft, saved), 1)
  })

  it('多处改动累加，含顶层标量与数组', () => {
    const saved = {
      automation: { farm: true, task: false, friend_item_auto_place_gids: [1, 2] },
      fertilizerBuyOrganicCount: 10,
      emailClaimHour: 0,
    }
    const draft = {
      automation: { farm: false, task: true, friend_item_auto_place_gids: [1, 2, 3] },
      fertilizerBuyOrganicCount: 20,
      emailClaimHour: 0,
    }
    // farm / task / friend_item_auto_place_gids / fertilizerBuyOrganicCount（emailClaimHour 没变不算）
    assert.equal(countDraftChanges(draft, saved), 4)
  })

  it('快照为空对象时返回 0（没有基准就不报未保存）', () => {
    assert.equal(countDraftChanges({ automation: { farm: true } }, {}), 0)
    assert.equal(countDraftChanges({ automation: { farm: true } }, null), 0)
    assert.equal(countDraftChanges(null, {}), 0)
  })

  it('草稿里多出来的键算一项改动', () => {
    const saved = { automation: { farm: true } }
    const draft = { automation: { farm: true, ranch_bag_fallback: 'preferred' } }
    assert.equal(countDraftChanges(draft, saved), 1)
  })
})

describe('parseDraftSnapshot / countChangesFromSnapshot', () => {
  it('解析失败给空对象，进而 0 项改动', () => {
    assert.deepEqual(parseDraftSnapshot(''), {})
    assert.deepEqual(parseDraftSnapshot('not json'), {})
    assert.deepEqual(parseDraftSnapshot(null), {})
    assert.equal(countChangesFromSnapshot({ automation: { farm: true } }, 'not json'), 0)
  })

  it('JSON 快照字符串照常计数', () => {
    const snapshot = JSON.stringify({ automation: { farm: true, task: true } })
    assert.equal(countChangesFromSnapshot({ automation: { farm: true, task: false } }, snapshot), 1)
  })
})
