/**
 * 餐厅「营业」页效果图预览（仅本地截图用，不入库）。
 *
 * 挂的是真组件 RestaurantPanel，只把网络层换成假数据：
 *   api.defaults.adapter 直接返回内存里的 overview 快照，不碰真实后端。
 * 这样截图出来的间距、配色、chip 样式跟线上完全一致，不会出现「效果图比实现好看」的偏差。
 */
import { createPinia, setActivePinia } from 'pinia'
import { createApp, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import '@unocss/reset/tailwind.css'
import 'virtual:uno.css'
import './style.css'
import api from '@/api'
import RestaurantPanel from '@/components/restaurant/RestaurantPanel.vue'
import { useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'

const pinia = createPinia()
setActivePinia(pinia)
localStorage.setItem('current_account_id', '1')

const now = Date.now()

/** 营业页用到的全部字段（RestaurantActivityDto 的子集，字段名对齐后端）。 */
const OVERVIEW = {
  status: 2,
  created: true,
  profile: {
    name: '粤味小馆',
    level: 9,
    exp: '1240',
    buildLevel: 2,
    buildScore: '860',
    coin: '1240500',
    cuisineId: '2',
    cuisineName: '粤菜',
  },
  progress: { level: 9, exp: 1240, levelExp: 3000, nextLevelExp: 3000, remaining: 1760, percent: 41 },
  limits: { employeeLimit: 4, totalLimit: 12, baseWagePerHour: 120, takeoutSales: 0 },
  wallet: { coin: '1240500', bpPoint: '320', takeout: [] },
  dishSlots: {
    all: [
      {
        slotType: 1,
        slotTypeName: '主餐',
        slotId: '1',
        unlocked: true,
        dishId: '1900402',
        name: '白切鸡',
        remaining: 12,
        capacity: 40,
      },
      {
        slotType: 1,
        slotTypeName: '主餐',
        slotId: '2',
        unlocked: true,
        dishId: '1900408',
        name: '豉汁蒸排骨',
        remaining: 0,
        capacity: 40,
      },
      {
        slotType: 1,
        slotTypeName: '主餐',
        slotId: '3',
        unlocked: true,
        dishId: '1900411',
        name: '菠萝咕咾肉',
        remaining: 38,
        capacity: 40,
      },
      {
        slotType: 2,
        slotTypeName: '配餐',
        slotId: '4',
        unlocked: true,
        dishId: '1900501',
        name: '冰水',
        remaining: 6,
        capacity: 30,
      },
      {
        slotType: 2,
        slotTypeName: '配餐',
        slotId: '5',
        unlocked: true,
        dishId: '1900502',
        name: '柠檬水',
        remaining: 30,
        capacity: 30,
      },
      {
        slotType: 2,
        slotTypeName: '配餐',
        slotId: '6',
        unlocked: false,
        dishId: '0',
        name: '',
        remaining: 0,
        capacity: 0,
        unlockLevel: 11,
      },
    ],
    main: null,
    side: null,
    unlockedCount: 5,
    totalCount: 6,
  },
  staffs: [
    { employmentId: '1', staffId: '1001', name: '阿珍', jobName: '厨师', job: 1, canChangeJob: false, buffs: [] },
    { employmentId: '2', staffId: '1002', name: '小蔡', jobName: '服务员', job: 2, canChangeJob: true, buffs: [] },
  ],
  openOrders: [
    {
      orderId: '9001',
      mainDishId: '1900402',
      mainDishName: '白切鸡',
      sideDishId: '1900501',
      sideDishName: '冰水',
      checkoutAtMs: String(now - 120000),
      createdAtMs: String(now - 900000),
    },
    {
      orderId: '9002',
      mainDishId: '1900408',
      mainDishName: '豉汁蒸排骨',
      sideDishId: '1900502',
      sideDishName: '柠檬水',
      checkoutAtMs: String(now - 30000),
      createdAtMs: String(now - 840000),
    },
    {
      orderId: '9003',
      mainDishId: '1900411',
      mainDishName: '菠萝咕咾肉',
      sideDishId: '1900501',
      sideDishName: '冰水',
      checkoutAtMs: String(now - 5000),
      createdAtMs: String(now - 780000),
    },
    {
      orderId: '9004',
      mainDishId: '1900402',
      mainDishName: '白切鸡',
      sideDishId: '1900502',
      sideDishName: '柠檬水',
      checkoutAtMs: String(now + 96000),
      createdAtMs: String(now - 600000),
    },
    {
      orderId: '9005',
      mainDishId: '1900411',
      mainDishName: '菠萝咕咾肉',
      sideDishId: '',
      sideDishName: '',
      checkoutAtMs: String(now + 214000),
      createdAtMs: String(now - 420000),
    },
  ],
  build: {
    layout: { name: '岭南雅间', furnitureCount: 18 },
    score: { buildScore: '860', buildLevel: 2, decorLevel: 3 },
    expansion: { level: 2, nextLevelCost: { itemId: '1001', count: '8000' } },
  },
  offlineSettlement: { coin: '1240', exp: '80', customerCount: 12, durationMs: '7200000', claimed: false },
  forecast: { forecastCoin: '2150', forecastExp: '140', forecastCustomers: 18, taken: false },
  social: { moochRemaining: 2, moochQuota: 3, trashes: [{ trashId: '1' }, { trashId: '2' }] },
  learners: [],
  buffs: [],
  recipeSummary: { total: 62, learned: 21, researching: 2, canResearch: 5 },
  catalog: { nameMinLength: 2, nameMaxLength: 8, cuisines: [] },
}

api.defaults.adapter = async (config: any) => {
  const url = String(config.url || '')
  const data = url.includes('/api/restaurant') ? OVERVIEW : {}
  return {
    data: { ok: true, data },
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  }
}

const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
})

const app = createApp({
  render: () => h('div', { class: 'preview-shell' }, [h(RestaurantPanel, { section: 'business' })]),
})

app.use(pinia)
app.use(router)

const accountStore = useAccountStore()
accountStore.accounts = [{ id: '1', name: 'fh_hf', running: true, platform: 'wx' } as any]
const statusStore = useStatusStore()
statusStore.status = {
  connection: { connected: true },
  nextChecks: { restaurantRemainSec: 236 },
}

app.mount('#app')

// 自检：把尺寸写进 title，headless 下用 --dump-dom 读得到（模型看不了图，这是唯一可读证据）
setTimeout(() => {
  const root = document.querySelector('.rest') as HTMLElement | null
  const cards = document.querySelectorAll('.stat-card').length
  const rows = document.querySelectorAll('.row').length
  document.title = `H=${root?.scrollHeight || 0} cards=${cards} rows=${rows}`
}, 600)
