// 开业大吉按天折叠（对齐上游 5a4a283f）与爆单计划双轨展示契约。
// 只锁「按 unlockDay 分组 → 已完成默认收起、未完成默认展开」与面板引用，不改业务口径。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { groupOpeningTasksByDay } from '../src/utils/restaurant-opening.mjs'

test('开业大吉任务按解锁天数分组并保持天数和任务顺序', () => {
  const groups = groupOpeningTasksByDay([
    { taskId: 12, unlockDay: 2, claimed: true },
    { taskId: 3, unlockDay: 1, claimed: true },
    { taskId: 1, unlockDay: 1, claimed: true },
    { taskId: 21, unlockDay: 2, claimed: false },
    { taskId: 30, unlockDay: 0, claimed: false },
  ])
  assert.deepEqual(groups.map(group => group.label), ['第1天', '第2天', '其他任务'])
  assert.deepEqual(groups[0].tasks.map(task => task.taskId), [1, 3])
  assert.deepEqual(groups[1].tasks.map(task => task.taskId), [12, 21])
  assert.equal(groups[0].complete, true)
  assert.equal(groups[0].claimedCount, 2)
  assert.equal(groups[1].complete, false, '同一天仍有未领取任务时该天不算完成')
  assert.equal(groups[1].claimedCount, 1)
  assert.equal(groups[2].day, 0)
})

test('开业大吉待领取任务计入可领数量但不把该天判为已完成', () => {
  const [group] = groupOpeningTasksByDay([
    { taskId: 1, unlockDay: 1, claimed: false, canClaim: true },
    { taskId: 2, unlockDay: 1, claimed: false, canClaim: false },
  ])
  assert.equal(group.complete, false)
  assert.equal(group.claimableCount, 1)
})

test('开业大吉空任务 / 非法输入返回空分组', () => {
  assert.deepEqual(groupOpeningTasksByDay([]), [])
  assert.deepEqual(groupOpeningTasksByDay(null), [])
  assert.deepEqual(groupOpeningTasksByDay([{ taskId: 1, unlockDay: 'x', claimed: true }]).map(g => g.label), ['其他任务'])
})

test('餐厅面板：开业大吉按天分组折叠，完成任务默认收起', () => {
  const panel = readFileSync(new URL('../src/components/restaurant/RestaurantPanel.vue', import.meta.url), 'utf8')
  assert.match(panel, /openingDayGroups/, '开业大吉任务需按天分组展示')
  assert.match(panel, /rest-opening-day__arrow/, '每个天数分组需要可点击的箭头')
  assert.match(panel, /@click="toggleOpeningDay\(group\)"/)
  assert.match(panel, /v-show="isOpeningDayExpanded\(group\)"/)
  assert.doesNotMatch(panel, /第\{\{ task\.unlockDay \}\}天/, '天数标题在分组头，不重复显示在每条任务上')
  assert.match(panel, /return typeof override === 'boolean' \? override : !group\.complete/, '已完成天默认收起、未完成默认展开')
})

test('餐厅面板：爆单计划档位按合并后的 tierId 渲染，按免费/进阶轨道分别判断可领', () => {
  const panel = readFileSync(new URL('../src/components/restaurant/RestaurantPanel.vue', import.meta.url), 'utf8')
  assert.match(panel, /:key="`bp-\$\{tier\.tierId\}`"/, '双轨合并后同一档位只渲染一行')
  assert.match(panel, /battlePassTierClaimed\(tier\)/)
  assert.match(panel, /tier\.threshold/)
})
