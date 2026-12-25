import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const read = relative => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8')

test('牧场设置页提供巡查间隔上下限两个输入', () => {
  const form = read('../src/components/settings/AutomationSettingsForm.vue')
  assert.match(form, /v-model\.number="settings\.automation\.ranch_check_minutes"[^>]*label="巡查间隔下限（分钟）"/)
  assert.match(form, /v-model\.number="settings\.automation\.ranch_check_max_minutes"[^>]*label="巡查间隔上限（分钟）"/)
  assert.match(form, /每轮巡查结束后在「下限 ~ 上限」之间随机取一个整数分钟/)
  // 上限输入不能低于下限
  assert.match(form, /ranch_check_max_minutes"[^>]*:min="settings\.automation\.ranch_check_minutes \|\| 1"/)
})

test('牧场概览按区间展示巡查间隔', () => {
  const view = read('../src/views/RanchOverview.vue')
  assert.match(view, /每 \$\{ranchCheckMinutes\.value\}~\$\{ranchCheckMaxMinutes\.value\} 分钟随机巡查一次/)
  assert.match(view, /ranchCheckIntervalText/)
  assert.doesNotMatch(view, /每 \{\{ ranchCheckMinutes \}\} 分钟巡查一次/)
})

test('前端默认配置带巡查上限，与后端默认一致', () => {
  const defaults = read('../src/utils/ranch.ts')
  assert.match(defaults, /ranch_check_minutes: 5,\s*\n\s*\/\/[^\n]*\n\s*ranch_check_max_minutes: 10,/)
  const store = read('../src/stores/setting.ts')
  assert.match(store, /ranch_check_max_minutes\?: number/)
})
