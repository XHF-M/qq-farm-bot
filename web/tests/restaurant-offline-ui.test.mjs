import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

// 2026-12-31 方案 A：只靠离线结算，不再模拟顾客落座。
//   - 营业页删掉「招待顾客」按钮和「在座与到点」独立卡片，到点订单只留在待办里一行 + 一键结算
//   - 概览/营业按 proto 真实字段展示离线结算（offlineSeconds / mainSoldCount / sideSoldCount / coin / exp）
//     与营业预测（coinPerHour / ordersPerHour / sellOutAtMs），不再读不存在的 claimed / durationMs / forecastCoin
//   - 自动化开关里去掉「自动招待顾客」

const read = name => readFileSync(new URL(`../src/components/restaurant/${name}`, import.meta.url), 'utf8')

test('营业页：没有招待顾客按钮与在座与到点卡片，到点订单只保留待办行', () => {
  const src = read('partitions/BusinessPartition.vue')
  assert.doesNotMatch(src, /招待顾客/, '招待顾客按钮/文案应删掉')
  assert.doesNotMatch(src, /orders\/place/, '不再调落座接口')
  assert.doesNotMatch(src, /在座与到点/, '在座与到点不再单独成卡')
  assert.match(src, /单已到点未结算/, '待办里保留到点订单一行')
  assert.match(src, /orders\/process/, '待办里保留一键结算')
  assert.match(src, /hasOfflineSettlement/, '离线收益待办用 hasOfflineSettlement 判定')
  assert.match(src, /mainSoldCount/, '离线售出按真实字段展示')
  assert.doesNotMatch(src, /offlineSettlement\.claimed/, 'proto 没有 claimed')
})

test('概览页：离线与预测按真实字段展示，不再读 claimed/durationMs/forecastCoin', () => {
  const src = read('partitions/OverviewPartition.vue')
  assert.doesNotMatch(src, /\.claimed/, 'proto 没有 claimed')
  assert.doesNotMatch(src, /durationMs/, '离线时长按 offlineSeconds 换算')
  assert.doesNotMatch(src, /forecastCoin|forecastCustomers/, '预测按 coinPerHour/ordersPerHour')
  assert.match(src, /offlineSeconds/)
  assert.match(src, /mainSoldCount/)
  assert.match(src, /coinPerHour/)
  assert.match(src, /ordersPerHour/)
  assert.match(src, /hasOfflineSettlement/)
  assert.doesNotMatch(src, /等顾客落座/, '不再有在座订单空态')
})

test('自动化：去掉自动招待顾客开关，hasOfflineSettlement 由父组件下发', () => {
  const panel = read('RestaurantPanel.vue')
  assert.doesNotMatch(panel, /restaurant_auto_seat_customers/, '不再暴露自动招待顾客开关')
  assert.doesNotMatch(panel, /自动招待顾客/)
  assert.match(panel, /const hasOfflineSettlement = computed/)
  assert.match(panel, /hasOfflineSettlement,/)
  const ctx = read('panel-context.ts')
  assert.match(ctx, /hasOfflineSettlement: ComputedRef<boolean>/)
})

test('类型定义：offlineSettlement/forecast 与 proto 对齐', () => {
  const src = readFileSync(new URL('../src/components/restaurant/types.ts', import.meta.url), 'utf8')
  assert.match(src, /offlineSeconds: number/)
  assert.match(src, /mainSoldCount: number/)
  assert.match(src, /sideSoldCount: number/)
  assert.match(src, /sellOutAtMs: string/)
  assert.match(src, /coinPerHour: string/)
  assert.match(src, /ordersPerHour: string/)
  assert.doesNotMatch(src, /offlineSettlement: \{[^}]*claimed: boolean/)
  assert.doesNotMatch(src, /forecastCoin: string/)
})

// ---- 2026-12-31 实网实测：离线 21 分钟回来 offline_settlement 仍为空，钱包多了 47k 金币（≈在线增速 133k/h × 离线时长），
// 说明离线收益是服务端直接入账，不需要手动领；offlineSettlement 字段保留兼容（服务端真下发时仍可领）。

test('概览：离线收益自动入账有提示，领取按钮只在服务端真的下发离线结算时出现', () => {
  const src = read('partitions/OverviewPartition.vue')
  assert.match(src, /离线期间照常营业，收益自动进餐厅金币，不用手动领/)
  assert.match(src, /v-if="hasOfflineSettlement"\s+type="button"\s+class="btn rest-kv__action"/, '领取按钮不能常驻')
  assert.doesNotMatch(src, /暂无离线收益/, '不再常驻一个「暂无离线收益」的禁用按钮')
})

test('自动化：自动领离线收益文案注明仅服务端下发时领取', () => {
  const panel = read('RestaurantPanel.vue')
  assert.match(panel, /实测离线收益会直接进餐厅金币/)
})
