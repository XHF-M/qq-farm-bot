import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8')
const exists = relative => fs.existsSync(path.join(ROOT, relative))

test('稀有面板复用本地 commerce 组件体系，不使用参考仓库的 Naive 弹窗', () => {
  assert.ok(exists('web/src/components/commerce/RareShopPanel.vue'))
  const panel = read('web/src/components/commerce/RareShopPanel.vue')
  for (const component of ['CommerceItemImage', 'CommerceShopBar', 'PurchaseDialog', 'EmptyState', 'useToastStore', 'useAccountStore'])
    assert.match(panel, new RegExp(component), `面板应复用 ${component}`)
  assert.doesNotMatch(panel, /from 'naive-ui/)
  assert.doesNotMatch(panel, /NCard|NModal|PurchaseQuantityModal|ShopEmptyState/)
  // 面板保留「重新读取」，并新增看广告刷新按钮（走 commerce store，不直接调 API）。
  assert.match(panel, /重新读取/)
  assert.match(panel, /看广告刷新/)
  assert.match(panel, /refreshRare\(/)
})

test('游戏商城接入「稀有商店」页签，并把购买中状态纳入防切页判断', () => {
  const view = read('web/src/views/GameMall.vue')
  assert.match(view, /import RareShopPanel/)
  assert.match(view, /\{ key: 'rare', label: '稀有商店'/)
  assert.match(view, /<RareShopPanel/)
  assert.match(view, /activeTab === 'rare'/)
  assert.match(view, /rarePurchasingIndex/)
  assert.match(view, /purchasingGoodsId\.value !== null \|\| mysteryPurchasing\.value \|\| rarePurchasingIndex\.value !== null/)
})

test('commerce store 稀有接口带账号隔离、价格漂移复核与购买上限', () => {
  const store = read('web/src/stores/commerce.ts')
  assert.match(store, /export interface RareShopDto/)
  assert.match(store, /export interface RareShopSlotDto/)
  assert.match(store, /async function fetchRare\(/)
  assert.match(store, /async function purchaseRare\(/)
  assert.match(store, /api\.get\('\/api\/rare-shop'/)
  assert.match(store, /api\.post\('\/api\/rare-shop\/purchase'/)
  assert.match(store, /api\.post\('\/api\/rare-shop\/refresh'/)
  assert.match(store, /headers: \{ 'x-account-id': id \}/)
  // 购买前把页面展示的物品/币种/单价发给后端复核，防止价格漂移。
  assert.match(store, /expected:\s*\{[\s\S]*?itemId: slot\.reward\.id[\s\S]*?priceId: slot\.price\.id[\s\S]*?price: slot\.price\.count/)
  assert.match(store, /rarePurchasingIndex/)
  assert.match(store, /rareRefreshing/)
})

test('稀有商店在自动控制页是独立卡片（不并入神秘商人），排在神秘商人之后', () => {
  const form = read('web/src/components/settings/AutomationSettingsForm.vue')
  const merchantStart = form.indexOf('神秘商人')
  const rareStart = form.indexOf('稀有商店')
  assert.ok(merchantStart > 0 && rareStart > merchantStart, '稀有商店卡片应排在神秘商人之后')
  // 两张卡片各自以 </section> 收尾：稀有商店 section 起点在神秘商人 section 结束之后。
  const merchantSectionStart = form.lastIndexOf('<section', merchantStart)
  const merchantSectionEnd = form.indexOf('</section>', merchantStart)
  const rareSectionStart = form.lastIndexOf('<section', rareStart)
  assert.ok(merchantSectionEnd > merchantSectionStart && rareSectionStart > merchantSectionEnd, '稀有商店应是独立的 section 卡片')
  const rareSectionEnd = form.indexOf('</section>', rareSectionStart)
  assert.ok(rareSectionEnd > rareSectionStart)
  const rareCard = form.slice(rareSectionStart, rareSectionEnd)
  for (const field of ['rare_shop_auto_buy', 'rare_shop_allow_gold', 'rare_shop_allow_diamond', 'rare_shop_purchase_notify', 'rare_shop_only_locked_mutant_illustrated'])
    assert.ok(rareCard.includes(field), `独立卡片内应包含 ${field}`)
  // 不能落在神秘商人卡片里（神秘商人的货币开关不应出现在稀有商店卡片内）
  assert.ok(!rareCard.includes('mystery_shop_'))
})

test('4 个自动化开关在类型 / 默认值 / 表单三处齐全（automation 整体透传）', () => {
  const keys = ['rare_shop_auto_buy', 'rare_shop_allow_gold', 'rare_shop_allow_diamond', 'rare_shop_purchase_notify']
  const settingStore = read('web/src/stores/setting.ts')
  const settingsView = read('web/src/views/Settings.vue')
  const form = read('web/src/components/settings/AutomationSettingsForm.vue')
  for (const key of keys) {
    assert.match(settingStore, new RegExp(`${key}\\?: boolean`), `setting.ts 漏类型 ${key}`)
    assert.match(settingsView, new RegExp(`${key}:`), `Settings.vue 漏默认值 ${key}`)
    assert.match(form, new RegExp(key), `设置表单漏开关 ${key}`)
  }
  // 默认值：总开关关、金币开、钻石关、提醒关。
  assert.match(settingsView, /rare_shop_auto_buy: false/)
  assert.match(settingsView, /rare_shop_allow_gold: true/)
  assert.match(settingsView, /rare_shop_allow_diamond: false/)
  assert.match(settingsView, /rare_shop_purchase_notify: false/)
  assert.match(form, /看广告刷新每轮限一次/)
  assert.match(form, /自动刷新并购买/)
})

test('看广告刷新入口已接线，但不引入上游 rare_shop_auto_refresh 新开关', () => {
  assert.match(read('web/src/stores/commerce.ts'), /async function refreshRare\(/)
  assert.match(read('web/src/components/commerce/RareShopPanel.vue'), /看广告刷新/)
  for (const relative of [
    'web/src/stores/commerce.ts',
    'web/src/components/commerce/RareShopPanel.vue',
    'web/src/components/settings/AutomationSettingsForm.vue',
  ]) {
    assert.doesNotMatch(read(relative), /rare_shop_auto_refresh|RequestAd|ReportAd/, `${relative} 不应残留上游命名`)
  }
})

test('广告刷新按 ad_unit_id 判断能力，不用抓包常缺失的 ad_remaining 猜剩余次数', () => {
  const panel = read('web/src/components/commerce/RareShopPanel.vue')
  const store = read('web/src/stores/commerce.ts')
  const service = read('core/src/services/commerce.ts')
  // 后端用 ad_unit_id 下发能力标记，ad_remaining 仍保留但不作为 UI 依据。
  assert.match(service, /adSupported: Math\.max\(0, toNum\(info\.adUnitId\)\) > 0/)
  assert.match(service, /adRemaining: Math\.max\(0, info\.adRemaining\)/)
  assert.match(store, /adSupported: boolean/)
  // 面板按能力显隐；不再展示「剩余 N 次」，按钮是否可用交给服务端判定。
  assert.match(panel, /v-if="adSupported"/)
  assert.match(panel, /:disabled="!currentAccountId \|\| !rare \|\| rareRefreshing"/)
  assert.doesNotMatch(panel, /广告刷新剩余/)
  assert.doesNotMatch(panel, /adRemaining <= 0/)
})
