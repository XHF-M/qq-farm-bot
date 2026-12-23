import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8')

test('设置页提供 backpack 智能比较策略选项、说明与预览文案', () => {
  const view = read('web/src/views/Settings.vue')
  assert.match(view, /\{ label: '背包智能比较（活动>经验>金币）', value: 'bag_smart' \}/)
  assert.match(view, /v-if="localStrategySettings\.plantingStrategy === 'bag_smart'"/)
  assert.match(view, /活动种子（当前活动窗口内的指定种子[\s\S]*?经验\/时相同再比金币收益/)
  assert.match(view, /strategyPreviewLabel\.value = '活动种子优先；其余背包种子经验\/时≥商店最佳才先种/)
  // bag_smart 不能作为「第二优先策略」回退项
  const fallbackBlock = view.match(/const BAG_FALLBACK_STRATEGY_OPTIONS = \[[\s\S]*?\]/)
  assert.ok(fallbackBlock, '应能定位第二优先策略选项')
  assert.doesNotMatch(fallbackBlock[0], /bag_smart/)
})

test('数据分析页展示背包智能比较策略名与说明，且不展示单一最佳作物', () => {
  const view = read('web/src/views/Analytics.vue')
  assert.match(view, /bag_smart: '背包智能比较（活动>经验>金币）'/)
  assert.match(view, /currentStrategy\.value === 'bag_priority' \|\| currentStrategy\.value === 'bag_smart'/)
  assert.match(view, /v-else-if="currentStrategy === 'bag_smart'"/)
})
