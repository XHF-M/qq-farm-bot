import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { mapRanchState, shineColorClass, shineScoreLabel } from '../src/utils/ranch.ts'

const read = relative => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8')

function bagOf(item) {
  return mapRanchState({ bag: [item] }).bag[0]
}

test('背包物品映射保留后端下发的闪耀成色', () => {
  const item = bagOf({
    id: 2060004, count: '1', uid: '501', name: '兔', image: '',
    shine: { colorId: 1, colorName: '黄金', tier: 2, tierName: '流光', score: 320 },
  })
  assert.deepEqual(item.shine, { colorId: 1, colorName: '黄金', tier: 2, tierName: '流光', score: 320 })
  // 普通成体 / 产物没有这个字段
  assert.equal(bagOf({ id: 2060004, count: '1', uid: '600', name: '兔', image: '' }).shine, null)
})

test('成色文案与色系圆点', () => {
  assert.equal(shineScoreLabel({ colorName: '黄金', tierName: '流光', score: 320 }), '黄金·流光 320')
  assert.equal(shineScoreLabel({ colorName: '黑晶', tierName: '微光', score: 0 }), '黑晶·微光')
  assert.equal(shineScoreLabel(null), '')
  assert.equal(shineColorClass(1), 'bg-amber-400')
  assert.equal(shineColorClass(5), 'bg-gray-800')
  assert.equal(shineColorClass(9), 'bg-gray-400')
})

test('背包卡片渲染成色标签', () => {
  const panel = read('../src/components/ranch/RanchBagPanel.vue')
  assert.match(panel, /import \{ shineColorClass, shineScoreLabel \} from '@\/utils\/ranch'/)
  assert.match(panel, /v-if="item\.shine"/)
  assert.match(panel, /成色 \{\{ shineScoreLabel\(item\.shine\) \}\}/)
  // 与「巨大」标签并列，都在卡片信息行里
  assert.match(panel, /v-if="item\.giantCub" class="is-giant">巨大<\/span>\s*<span\s+v-if="item\.shine"/)
})
