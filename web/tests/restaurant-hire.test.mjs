// 覆盖 web/src/utils/restaurant-hire.mjs：餐厅自动雇佣参数的归一化与「是否改动」判定。
// 规则必须跟后端 core/src/config/restaurant-automation.ts 的
// restaurantHireRoles() / restaurantHireHours() / restaurantHireLimit() 对齐：
// 岗位只留 1/2/3 去重升序、空回落 [1,2,3]；时长只认 6/12/24 回落 6；工资上限非负整数、0=不限、上限 1000 万。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  defaultHireHours,
  HIRE_HOURS_OPTIONS,
  HIRE_LIMIT_MAX,
  HIRE_ROLE_OPTIONS,
  hireCostForHours,
  isHireRolesEqual,
  normalizeHireHours,
  normalizeHireLimit,
  normalizeHireRoles,
} from '../src/utils/restaurant-hire.mjs'

test('岗位：数组输入去重升序，丢掉 0/4/非法值；空回落默认三岗', () => {
  assert.deepEqual(HIRE_ROLE_OPTIONS, [1, 2, 3])
  assert.deepEqual(normalizeHireRoles([3, 1, 1, 2]), [1, 2, 3])
  assert.deepEqual(normalizeHireRoles([2, 2]), [2])
  assert.deepEqual(normalizeHireRoles(['3', '1']), [1, 3])
  assert.deepEqual(normalizeHireRoles([0, 4, 'abc', null]), [1, 2, 3], '全非法回落默认三岗')
  assert.deepEqual(normalizeHireRoles([]), [1, 2, 3])
  assert.deepEqual(normalizeHireRoles(undefined), [1, 2, 3])
  assert.deepEqual(normalizeHireRoles(null), [1, 2, 3])
})

test('岗位：字符串输入按逗号/空白切分，跟后端一致', () => {
  assert.deepEqual(normalizeHireRoles('3,1 2'), [1, 2, 3])
  assert.deepEqual(normalizeHireRoles('2，3'), [1, 2, 3], '中文逗号不当分隔，整段只认 Number("2，3")=NaN → 回落默认')
})

test('时长：只认 6/12/24，其他回落 6', () => {
  assert.deepEqual(HIRE_HOURS_OPTIONS, [6, 12, 24])
  assert.equal(normalizeHireHours(6), 6)
  assert.equal(normalizeHireHours('12'), 12)
  assert.equal(normalizeHireHours(24), 24)
  assert.equal(normalizeHireHours(8), 6)
  assert.equal(normalizeHireHours(undefined), 6)
  assert.equal(normalizeHireHours(''), 6)
})

test('工资上限：非负整数、0=不限、上限 1000 万', () => {
  assert.equal(HIRE_LIMIT_MAX, 10000000)
  assert.equal(normalizeHireLimit(0), 0)
  assert.equal(normalizeHireLimit(-5), 0)
  assert.equal(normalizeHireLimit('abc'), 0)
  assert.equal(normalizeHireLimit(undefined), 0)
  assert.equal(normalizeHireLimit(5200.9), 5200, '小数向下取整')
  assert.equal(normalizeHireLimit(999999999), HIRE_LIMIT_MAX, '超上限夹到 1000 万')
})

test('岗位等价判定：归一化后比较，顺序/重复不影响', () => {
  assert.equal(isHireRolesEqual([3, 1, 2], [1, 2, 3]), true)
  assert.equal(isHireRolesEqual('2,3', [2, 3]), true)
  assert.equal(isHireRolesEqual([1, 2], [1, 2, 3]), false)
  assert.equal(isHireRolesEqual([], [1, 2, 3]), true, '空归一化成默认三岗')
  assert.equal(isHireRolesEqual(undefined, [1, 2, 3]), true)
})

// ---- F-61：手动雇用按时长下单 ----

const threeTierCandidate = {
  hireSec: 21600,
  hireCost: { itemId: '1034', count: '1200' },
  hireCosts: [
    { tierId: 1, tierName: '6 小时', hireSec: 21600, itemId: '1034', count: '1200' },
    { tierId: 2, tierName: '12 小时', hireSec: 43200, itemId: '1034', count: '2200' },
    { tierId: 3, tierName: '24 小时', hireSec: 86400, itemId: '1034', count: '4000' },
  ],
}

test('雇用代价：按选中的时长档取对应报价', () => {
  assert.deepEqual(hireCostForHours(threeTierCandidate, 6), { itemId: '1034', count: '1200' })
  assert.deepEqual(hireCostForHours(threeTierCandidate, 12), { itemId: '1034', count: '2200' })
  assert.deepEqual(hireCostForHours(threeTierCandidate, 24), { itemId: '1034', count: '4000' })
})

test('雇用代价：非法时长回落 6 小时，缺这一档返回 null', () => {
  assert.deepEqual(hireCostForHours(threeTierCandidate, 7), { itemId: '1034', count: '1200' })
  const onlySix = { hireSec: 21600, hireCost: { itemId: '1034', count: '1200' }, hireCosts: [] }
  assert.deepEqual(hireCostForHours(onlySix, 6), { itemId: '1034', count: '1200' }, '只有主档时命中主档用 hireCost')
  assert.equal(hireCostForHours(onlySix, 24), null)
  assert.equal(hireCostForHours(null, 12), null)
})

test('默认时长：按候选主档换算，认不出回落 6', () => {
  assert.equal(defaultHireHours({ hireSec: 43200 }), 12)
  assert.equal(defaultHireHours({ hireSec: 86400 }), 24)
  assert.equal(defaultHireHours({ hireSec: 7200 }), 6)
  assert.equal(defaultHireHours(null), 6)
})

// ---- 候选状态：休息中的好友（hireState=3）不可雇佣，岗位列不再显示「未定」 ----

test('休息中候选：不可雇、岗位显示休息中、弹窗工种选择器常驻', async () => {
  const { readFileSync } = await import('node:fs')
  const panel = readFileSync(new URL('../src/components/restaurant/RestaurantPanel.vue', import.meta.url), 'utf8')
  const staffVue = readFileSync(new URL('../src/components/restaurant/partitions/StaffPartition.vue', import.meta.url), 'utf8')
  assert.match(panel, /function candidateResting\([^)]*\)\s*\{\s*return Number\(candidate\.hireState\) === 3/)
  assert.match(panel, /if \(candidateResting\(candidate\)\) return false/, 'canHireCandidate 要拦休息中')
  assert.match(panel, /if \(candidateResting\(candidate\)\)\s*\n?\s*return '休息中'/, '岗位列休息中优先于未定')
  assert.match(panel, /好友正在休息中，暂不可雇佣/)
  assert.match(staffVue, /candidateResting\(candidate\)[^>]*>休息中</, '行内要有休息中标记')
  assert.doesNotMatch(staffVue, /v-if="!Number\(hireTarget\.job\)"/, '工种选择器不能只在 job=0 时出现')
})
