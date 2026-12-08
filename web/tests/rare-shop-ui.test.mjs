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
  // 面板提示「看广告换架不支持」，但没有刷新按钮/接口。
  assert.match(panel, /重新读取/)
  assert.doesNotMatch(panel, /\/api\/rare-shop\/refresh|refreshRare/)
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
  assert.match(store, /headers: \{ 'x-account-id': id \}/)
  // 购买前把页面展示的物品/币种/单价发给后端复核，防止价格漂移。
  assert.match(store, /expected:\s*\{[\s\S]*?itemId: slot\.reward\.id[\s\S]*?priceId: slot\.price\.id[\s\S]*?price: slot\.price\.count/)
  assert.match(store, /rarePurchasingIndex/)
  assert.doesNotMatch(store, /\/api\/rare-shop\/refresh/)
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
  assert.match(form, /看广告换架不支持/)
  assert.match(form, /自动购买不受影响/)
})

test('裁剪范围：前端无「看广告刷新」入口', () => {
  for (const relative of [
    'web/src/stores/commerce.ts',
    'web/src/components/commerce/RareShopPanel.vue',
    'web/src/components/settings/AutomationSettingsForm.vue',
  ]) {
    const source = read(relative)
    assert.doesNotMatch(source, /rare_shop_auto_refresh|refreshRare|RequestAd|ReportAd/, `${relative} 不应残留刷新入口`)
  }
})
