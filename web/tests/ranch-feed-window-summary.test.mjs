import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ranchFeedDurationText, ranchFeedWindowSummary } from '../src/utils/ranch.ts'

const read = relative => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8')

test('罐头窗口汇总：快到点才喂，按分钟', () => {
  const text = ranchFeedWindowSummary({
    stage: 'stage_within',
    goalStage: 5,
    windowMode: 'minutes',
    windowMinutes: 60,
  })
  assert.equal(text, '距下一次收获 1 小时内喂')
  // 非整小时按分钟说
  assert.equal(ranchFeedWindowSummary({
    stage: 'stage_within',
    goalStage: 3,
    windowMode: 'minutes',
    windowMinutes: 45,
  }), '距下一次生产 45 分钟内喂')
})

test('罐头窗口汇总：快到点才喂，按阶段占比', () => {
  assert.equal(ranchFeedWindowSummary({
    stage: 'stage_within',
    goalStage: 5,
    windowMode: 'stage_ratio',
    windowPercent: 37.5,
  }), '下一次收获前 37.5% 阶段内喂')
  // 占比 100 就是整个阶段，不再写「100%」
  assert.equal(ranchFeedWindowSummary({
    stage: 'stage_within',
    goalStage: 5,
    windowMode: 'stage_ratio',
    windowPercent: 100,
  }), '下一次收获前的整个阶段喂')
})

test('罐头窗口汇总：刚进阶段就喂，用阶段名而非「下一次」', () => {
  assert.equal(ranchFeedWindowSummary({
    stage: 'stage_after',
    goalStage: 3,
    windowMode: 'minutes',
    windowMinutes: 120,
  }), '进入生产期后 2 小时内喂')
  assert.equal(ranchFeedWindowSummary({
    stage: 'stage_after',
    goalStage: 3,
    windowMode: 'stage_ratio',
    windowPercent: 62.5,
  }), '进入生产期后前 62.5% 阶段内喂')
  assert.equal(ranchFeedWindowSummary({
    stage: 'stage_after',
    goalStage: 3,
    windowMode: 'stage_ratio',
    windowPercent: 100,
  }), '生产期整段加速')
})

test('不带时间窗的时机不产生汇总；残缺配置有兜底', () => {
  for (const stage of ['any', 'longest', 'to_production', 'near_harvest', '', undefined]) {
    assert.equal(ranchFeedWindowSummary({ stage, goalStage: 3, windowMode: 'minutes', windowMinutes: 60 }), '')
  }
  // 目标阶段非法 / 缺省按「下一次生产」；窗口缺省按最小 1 分钟，不出现 NaN 或 0 分钟
  assert.equal(ranchFeedWindowSummary({ stage: 'stage_within', windowMode: 'minutes' }), '距下一次生产 1 分钟内喂')
  assert.equal(ranchFeedDurationText(''), '1 分钟')
})

test('设置页用同一套汇总口径，且说明文案只渲染一份', () => {
  const form = read('../src/components/settings/AutomationSettingsForm.vue')
  // 汇总句来自 utils/ranch.ts，不在组件里再写一套
  assert.match(form, /import \{ ranchFeedWindowSummary \} from '@\/utils\/ranch'/)
  assert.match(form, /ranchFeedWindowSummary\(\{/)
  assert.match(form, /class="automation-feed-card__summary/)
  assert.match(form, /该罐头未开启，设置暂不生效/)
  // 两类罐头共用一段说明：罐头扣的是当前阶段剩余时间
  assert.match(form, /罐头扣的是「当前阶段剩余时间」/)
  assert.equal((form.match(/已经能产 \/ 能收的个体自动跳过/g) || []).length, 1)
})
