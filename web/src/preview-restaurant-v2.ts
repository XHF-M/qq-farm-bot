/**
 * 餐厅 v2 · 九页真实组件渲染预览（本地截图用，不入库）。
 *
 * 挂的是真组件 RestaurantPanel，只把 axios adapter 换成内存快照：
 *   ?section=overview|business|friends|study|recipes|staff|build|tasks|auto
 *   ?dark=1        → 暗色
 *   ?modal=1       → 营业「全部补满」确认
 *   ?modal=study   → 偷学「派学」确认
 *   ?modal=expose  → 偷学「曝光」确认
 *   ?modal=research→ 菜谱「研发」确认
 * 截图出来的间距 / 配色 / 状态变体都来自真实代码，不是另画一套。
 */
import { createPinia, setActivePinia } from 'pinia'
import { createApp, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import '@unocss/reset/tailwind.css'
import 'virtual:uno.css'
import './style.css'
import api from '@/api'
import RestaurantPanel from '@/components/restaurant/RestaurantPanel.vue'
import RunLogCard from '@/components/RunLogCard.vue'
import { useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'

const qs = new URLSearchParams(location.search)
const SECTIONS = ['overview', 'business', 'friends', 'study', 'recipes', 'staff', 'build', 'mall', 'tasks', 'auto']
const rawSection = qs.get('section') || 'overview'
const section = SECTIONS.includes(rawSection) ? rawSection : 'overview'
if (qs.get('dark') === '1') document.documentElement.classList.add('dark')

const pinia = createPinia()
setActivePinia(pinia)
localStorage.setItem('current_account_id', '1')

const now = Date.now()

const slot = (o: any) => ({
  slotType: 1,
  slotTypeName: '主餐',
  unlocked: true,
  dishId: '0',
  name: '',
  icon: '',
  count: '0',
  remaining: '0',
  capacity: '0',
  cookTimeMs: 0,
  sellPrice: null,
  ...o,
})

/** 字段名对齐后端 RestaurantActivityDto（mock 值取自真实店铺快照量级，跨页数字一致）。 */
const OVERVIEW = {
  status: 2,
  created: true,
  profile: {
    name: '粤味小馆',
    level: 9,
    exp: '1240',
    buildLevel: 2,
    buildScore: '1860',
    coin: '128650',
    cuisineId: '2',
    cuisineName: '粤菜',
  },
  progress: { level: 9, exp: 1240, levelExp: 3000, nextLevelExp: 3000, remaining: 1760, percent: 41 },
  limits: { employeeLimit: 4, totalLimit: 12, baseWagePerHour: 120, takeoutSales: 0 },
  wallet: { coin: '128650', bpPoint: '3240', takeout: [] },
  dishSlots: {
    all: [
      slot({ slotType: 1, slotTypeName: '主餐', slotId: '1', dishId: '1900402', name: '白切鸡', remaining: '40', capacity: '40', count: '40', cookTimeMs: 480000, sellPrice: { id: '2', count: '128' } }),
      slot({ slotType: 1, slotTypeName: '主餐', slotId: '2', dishId: '1900408', name: '豉汁蒸排骨', remaining: '0', capacity: '40', count: '0', cookTimeMs: 600000, sellPrice: { id: '2', count: '168' } }),
      slot({ slotType: 1, slotTypeName: '主餐', slotId: '3', dishId: '1900411', name: '菠萝咕咾肉', remaining: '18', capacity: '40', count: '18', cookTimeMs: 540000, sellPrice: { id: '2', count: '142' } }),
      slot({ slotType: 2, slotTypeName: '配餐', slotId: '4', dishId: '1900501', name: '冰水', remaining: '30', capacity: '30', count: '30', cookTimeMs: 60000, sellPrice: { id: '2', count: '12' } }),
      slot({ slotType: 2, slotTypeName: '配餐', slotId: '5', dishId: '1900502', name: '柠檬水', remaining: '12', capacity: '30', count: '12', cookTimeMs: 90000, sellPrice: { id: '2', count: '18' } }),
      slot({ slotType: 2, slotTypeName: '配餐', slotId: '6', unlocked: false, dishId: '0', name: '', remaining: '0', capacity: '0', count: '0', unlockLevel: 11 }),
    ],
    main: null,
    side: null,
    unlockedCount: 5,
    totalCount: 6,
  },
  staffs: [
    { staffId: '1001', employmentId: '1', job: 1, jobName: '厨师', name: '阿珍', gid: '2001', avatarUrl: '', endAt: String(now + 86400000), canChangeJob: false, buffs: [{ cfgId: '1', name: '出餐加速', desc: '出餐速度 +8%', effectValue: '8', endTime: '' }] },
    { staffId: '1002', employmentId: '2', job: 2, jobName: '服务员', name: '小蔡', gid: '2002', avatarUrl: '', endAt: String(now + 86400000), canChangeJob: true, buffs: [] },
  ],
  openOrders: [
    { orderId: '9003', placeId: '3', mainDishId: '1900411', mainDishName: '菠萝咕咾肉', sideDishId: '1900501', sideDishName: '冰水', checkoutAtMs: String(now - 5000), createdAtMs: String(now - 780000) },
    { orderId: '9001', placeId: '12', mainDishId: '1900402', mainDishName: '白切鸡', sideDishId: '1900501', sideDishName: '冰水', checkoutAtMs: String(now - 120000), createdAtMs: String(now - 900000) },
    { orderId: '9002', placeId: '7', mainDishId: '1900408', mainDishName: '豉汁蒸排骨', sideDishId: '1900502', sideDishName: '柠檬水', checkoutAtMs: String(now - 30000), createdAtMs: String(now - 840000) },
    { orderId: '9004', placeId: '9', mainDishId: '1900402', mainDishName: '白切鸡', sideDishId: '1900502', sideDishName: '柠檬水', checkoutAtMs: String(now + 96000), createdAtMs: String(now - 600000) },
    { orderId: '9005', placeId: '15', mainDishId: '1900411', mainDishName: '菠萝咕咾肉', sideDishId: '', sideDishName: '', checkoutAtMs: String(now + 214000), createdAtMs: String(now - 420000) },
  ],
  build: {
    layout: { name: '岭南雅间', furnitureCount: 18 },
    score: { buildScore: '1860', buildLevel: 2, decorLevel: 3 },
    expansion: { level: 2, nextLevelCost: { itemId: '1001', count: '8400' } },
  },
  offlineSettlement: { coin: '4180', exp: '80', customerCount: 12, durationMs: '7200000', claimed: false },
  forecast: { forecastCoin: '2150', forecastExp: '140', forecastCustomers: 18, taken: false },
  social: { moochRemaining: 2, moochQuota: 3, trashes: [{ trashId: '1' }, { trashId: '2' }] },
  learners: [
    { dishId: '1900402', dishName: '白切鸡', name: '阿桃', learnedSec: '1200', planStudySec: '7200' },
  ],
  buffs: [
    { cfgId: '1', name: '招牌加成', desc: '招牌菜销量提升', effectValue: '+12%', endTime: String(Math.floor(now / 1000) + 5400) },
  ],
  recipeSummary: { total: 450, learned: 21, researching: 2, canResearch: 5 },
  catalog: { nameMinLength: 2, nameMaxLength: 8, cuisines: [{ cuisineId: '2', name: '粤菜', description: '' }] },
}

/** 偷学快照：概览底部 chips + 偷学三段共用。 */
const STUDY = {
  dispatches: [
    // state=1 还在学：gainedProficiency 故意留空 —— 真机里召回结算前该字段恒为 0（F-25），
    // 面板必须用 pendingProficiency 显示「已积累熟练度 N/M」，填了 gained 就验不出这条。
    { dispatchId: 'd1', hostGid: '3001', dishId: '1900402', dishName: '白切鸡', icon: '', learnedSec: '7200', planStudySec: '7200', recallReadyAt: '0', protectionEndAt: '0', expectedProficiency: '40', pendingProficiency: '12', gainedProficiency: '0', tuition: { id: '2', count: '280', name: '金币' }, canRecall: true, state: 1 },
    { dispatchId: 'd2', hostGid: '3002', dishId: '1900408', dishName: '豉汁蒸排骨', icon: '', learnedSec: '4464', planStudySec: '7200', recallReadyAt: String(Math.floor(now / 1000) + 12000), protectionEndAt: '0', expectedProficiency: '40', pendingProficiency: '6', gainedProficiency: '0', tuition: { id: '2', count: '320', name: '金币' }, canRecall: false, state: 1 },
    // state=2 已学完待召回（上游 a727ca01）：进度按 100% 画、文案「已完成，待召回」，仍留在「我在学」
    { dispatchId: 'd3', hostGid: '3003', dishId: '1900411', dishName: '菠萝咕咾肉', icon: '', learnedSec: '7188', planStudySec: '7200', recallReadyAt: '0', protectionEndAt: '0', expectedProficiency: '32', pendingProficiency: '9', gainedProficiency: '0', tuition: { id: '2', count: '180', name: '金币' }, canRecall: false, state: 2 },
    // ?history=1 时灌 8 条已结算记录，验「已经学过」段的滚动容器 + 表头吸顶
    ...(qs.get('history') === '1'
      ? Array.from({ length: 8 }, (_, i) => ({
          dispatchId: `h${i + 1}`,
          hostGid: ['3001', '3002', '3003'][i % 3],
          dishId: '1900410',
          dishName: '夫妻肺片',
          icon: '',
          learnedSec: '4320',
          planStudySec: '7200',
          recallReadyAt: '0',
          protectionEndAt: '0',
          expectedProficiency: '30',
          pendingProficiency: '0',
          gainedProficiency: String(12 + i),
          tuition: { id: '2', count: '200', name: '金币' },
          canRecall: false,
          state: 2,
          endReason: 1,
        }))
      : []),
  ],
  learners: [
    { dispatchId: 'd4', hostGid: '4001', learnerGid: '4001', learnerName: '阿良私房菜', dishId: '1900402', dishName: '白切鸡', learnedSec: '6624', planStudySec: '7200', exposeThreshold: '80', canExpose: true, pendingProficiency: '14', payableTuition: { id: '2', count: '120', name: '金币' } },
    { dispatchId: 'd5', hostGid: '4002', learnerGid: '4002', learnerName: '半亩食堂', dishId: '1900408', dishName: '豉汁蒸排骨', learnedSec: '5616', planStudySec: '7200', exposeThreshold: '80', canExpose: false, pendingProficiency: '10', payableTuition: { id: '2', count: '80', name: '金币' } },
  ],
  dailyTuition: { earned: { id: '2', count: '320', name: '金币' }, cap: { id: '2', count: '600', name: '金币' } },
  recallingCount: 1,
  exposableCount: 1,
  payableCount: 1,
}

const STUDY_FRIENDS = [
  { gid: 3001, name: '老陈的排档' },
  { gid: 3002, name: '山城小馆' },
  { gid: 3003, name: '巷口面馆' },
  { gid: 4001, name: '阿良私房菜' },
  { gid: 4002, name: '半亩食堂' },
]

const STUDY_CANDIDATES = [
  { dishId: '1900409', dishName: '水煮牛肉', icon: '', totalProficiency: '0', proficiencyCap: '240', isMyCuisine: true, savedCost: { id: '2', count: '160', name: '金币' }, preview: { planStudySec: '21600', expectedProficiency: '42', maxTuition: { id: '2', count: '420', name: '金币' } } },
  { dishId: '1900410', dishName: '夫妻肺片', icon: '', totalProficiency: '30', proficiencyCap: '240', isMyCuisine: true, savedCost: { id: '2', count: '120', name: '金币' }, preview: { planStudySec: '14400', expectedProficiency: '28', maxTuition: { id: '2', count: '260', name: '金币' } } },
  { dishId: '1900412', dishName: '鱼香肉丝', icon: '', totalProficiency: '120', proficiencyCap: '240', isMyCuisine: true, savedCost: { id: '2', count: '90', name: '金币' }, preview: { planStudySec: '7200', expectedProficiency: '16', maxTuition: { id: '2', count: '160', name: '金币' } } },
  { dishId: '1900413', dishName: '白切鸡', icon: '', totalProficiency: '0', proficiencyCap: '240', isMyCuisine: false, savedCost: { id: '2', count: '60', name: '金币' }, preview: { planStudySec: '25200', expectedProficiency: '18', maxTuition: { id: '2', count: '380', name: '金币' } } },
]

const FRIENDS = [
  { gid: '3001', name: '老陈', avatar: '', level: '38', hostType: 0, restaurant: { name: '老陈的排档', level: '38', cuisineId: '1', cuisineName: '粤菜', buildLevel: '3', buildScore: '1860', dishCount: 6, unlockedSlots: 6, totalSlots: 6, trashCount: 0, learnerCount: 1, staffCount: 3, sellOutAtMs: '0', coin: '96000' }, unavailableReason: '' },
  { gid: '3002', name: '山哥', avatar: '', level: '51', hostType: 0, restaurant: { name: '山城小馆', level: '51', cuisineId: '1', cuisineName: '粤菜', buildLevel: '4', buildScore: '2140', dishCount: 5, unlockedSlots: 6, totalSlots: 6, trashCount: 2, learnerCount: 0, staffCount: 4, sellOutAtMs: '0', coin: '142000' }, unavailableReason: '' },
  { gid: '3003', name: '巷子', avatar: '', level: '29', hostType: 0, restaurant: { name: '巷口面馆', level: '29', cuisineId: '3', cuisineName: '苏菜', buildLevel: '2', buildScore: '1240', dishCount: 4, unlockedSlots: 5, totalSlots: 6, trashCount: 1, learnerCount: 2, staffCount: 2, sellOutAtMs: '0', coin: '54000' }, unavailableReason: '' },
  { gid: '4001', name: '阿良', avatar: '', level: '44', hostType: 0, restaurant: { name: '阿良私房菜', level: '44', cuisineId: '2', cuisineName: '川菜', buildLevel: '3', buildScore: '1720', dishCount: 6, unlockedSlots: 6, totalSlots: 6, trashCount: 0, learnerCount: 1, staffCount: 3, sellOutAtMs: '0', coin: '112000' }, unavailableReason: '' },
  { gid: '4002', name: '半亩', avatar: '', level: '33', hostType: 0, restaurant: { name: '半亩食堂', level: '33', cuisineId: '4', cuisineName: '湘菜', buildLevel: '2', buildScore: '1380', dishCount: 3, unlockedSlots: 5, totalSlots: 6, trashCount: 3, learnerCount: 0, staffCount: 2, sellOutAtMs: '0', coin: '68000' }, unavailableReason: '' },
  { gid: '4003', name: '老周', avatar: '', level: '27', hostType: 0, restaurant: null, unavailableReason: '对方还没开餐厅' },
  { gid: '4004', name: '小林', avatar: '', level: '22', hostType: 0, restaurant: null, unavailableReason: '对方还没开餐厅' },
]

const CUISINE_NAMES = ['粤菜', '川菜', '鲁菜', '苏菜', '浙菜', '闽菜', '湘菜', '徽菜', '通用配餐']
const RECIPE_STATUSES: Array<{ name: string, state: number, learned: boolean, hasProgress: boolean, proficiency: string, researching?: boolean, can?: boolean }> = [
  { name: '开水白菜', state: 3, learned: false, hasProgress: true, proficiency: '148', researching: true },
  { name: '水煮牛肉', state: 0, learned: false, hasProgress: true, proficiency: '0', can: true },
  { name: '夫妻肺片', state: 0, learned: false, hasProgress: true, proficiency: '30', can: true },
  { name: '鱼香肉丝', state: 0, learned: false, hasProgress: true, proficiency: '120', can: true },
  { name: '回锅肉', state: 1, learned: true, hasProgress: true, proficiency: '240' },
  { name: '毛血旺', state: 0, learned: false, hasProgress: false, proficiency: '0' },
]
const RECIPES = {
  cuisineId: '2',
  cuisineChangesUsed: 1,
  settings: null,
  dishTotal: 450,
  groups: CUISINE_NAMES.map((name, idx) => {
    const rows = idx === 0 ? RECIPE_STATUSES : [
      { name: name + '小炒', state: 0, learned: false, hasProgress: true, proficiency: '0' },
      { name: name + '炖品', state: 0, learned: false, hasProgress: true, proficiency: '30' },
      { name: name + '焖菜', state: 0, learned: false, hasProgress: true, proficiency: '120' },
      { name: name + '蒸菜', state: 1, learned: true, hasProgress: true, proficiency: '240' },
      { name: name + '汤品', state: 0, learned: false, hasProgress: false, proficiency: '0' },
      { name: name + '招牌', state: 0, learned: false, hasProgress: true, proficiency: '0' },
    ]
    return {
      cuisineId: String(idx + 1),
      name,
      description: '',
      isCurrent: idx === 0,
      learnedCount: idx === 0 ? 21 : [18, 11, 9, 7, 4, 6, 0, 0][idx - 1],
      ownedCount: idx === 0 ? 42 : 20,
      recipes: rows.map((r, i) => ({
        dishId: String(1900400 + idx * 50 + i),
        name: r.name,
        icon: '',
        cuisineId: String(idx + 1),
        cuisineName: name,
        dishType: i % 2 ? '主菜' : '配餐',
        state: r.state,
        learned: r.learned,
        hasProgress: r.hasProgress,
        proficiency: r.proficiency,
        proficiencyCap: 240,
        cookTimeMs: (12 + i * 2) * 60000,
        sellPrice: { id: '2', count: String(58 + i * 6) },
        exp: 40 + i * 5,
        research: 'research' in r && r.research ? { endAtMs: String(now + 1080000) } : null,
        trial: i === 1 ? { failCount: 2, canReveal: false, ingredients: [] } : null,
        cond: i === 5 && r.hasProgress === false ? '餐厅 Lv.48 解锁' : '',
        unlockLevel: i === 5 && r.hasProgress === false ? 48 : 1,
      })),
    }
  }),
}

/**
 * 候选雇员：对齐后端 staffCandidateDto；tiers=0 表示服务端没下 hire_costs。
 * extra 用来造 F-23 的两种特殊候选：好友（source=2、无 cfgId、只按 gid 认人、job 可未定）
 * 与已在别家上班（employerShop=true，两个来源都不可雇）。
 */
function candidate(
  staffId: string,
  cfgId: string,
  gid: string,
  name: string,
  job: number,
  tiers: number,
  hireState: number,
  extra: { source?: number, buffs?: Array<Record<string, unknown>>, employerShop?: boolean } = {},
) {
  const TIER_ROWS = [{ tierId: 1, tierName: '6小时', hireSec: 21600, wage: 5200 }, { tierId: 2, tierName: '12小时', hireSec: 43200, wage: 9600 }, { tierId: 3, tierName: '24小时', hireSec: 86400, wage: 18000 }]
  const costs = TIER_ROWS.slice(0, tiers).map(row => ({ tierId: row.tierId, tierName: row.tierName, hireSec: row.hireSec, itemId: '1034', count: String(row.wage) }))
  const primary = costs[0]
  return {
    staffId,
    cfgId,
    gid,
    name,
    avatarUrl: '',
    job,
    jobName: job === 1 ? '厨师' : job === 2 ? '服务员' : job === 3 ? '保安' : '未定',
    hireState,
    tierId: primary?.tierId || 0,
    tierName: primary?.tierName || '',
    hireSec: primary?.hireSec || 0,
    hireCost: primary ? { itemId: primary.itemId, count: primary.count } : null,
    hireCosts: costs,
    source: extra.source ?? 1,
    buffs: extra.buffs ?? [],
    employerShop: extra.employerShop === true,
  }
}

const STAFF = {
  created: true,
  limit: 4,
  overview: { employedCount: 2, totalWage: '9600', unclaimedWage: '9600' },
  staffs: OVERVIEW.staffs,
  candidates: [
    // 字段对齐 F-10 之后的 staffCandidateDto（core/src/services/restaurant/index.ts:1180-1205）：
    // 一档都没有的候选留 tierId 0 / tierName '' / hireCost null，用来验前端的兜底文案
    candidate('2001', '1', '10001', '沈禾', 1, 3, 1),
    candidate('2002', '2', '10002', '唐棠', 2, 3, 1, {
      buffs: [{ name: '待客有方', type: 2, grade: 2, effectValue: '8%', desc: '服务员小费 +8%' }],
    }),
    candidate('2003', '3', '', '郭盛', 3, 0, 0),
    // 好友候选：没有 cfgId，只能按 gid 派；岗位未定（job=0）→ 弹窗里让用户选岗位
    candidate('10088', '', '10088', '林小满', 0, 3, 1, {
      source: 2,
      buffs: [{ name: '刀工老练', type: 1, grade: 3, effectValue: '12%', desc: '厨师出餐速度 +12%' }],
    }),
    // 已在别家店里上班：雇用按钮必须禁用并给出原因
    candidate('2004', '4', '10004', '陆双', 2, 3, 1, { employerShop: true }),
  ],
}

const FURNITURE_TYPES = ['桌椅', '灶台', '出餐台', '地板', '墙纸', '门', '学艺台', '地毯', '摆件', '墙饰', '招牌']

// ?staffLimit=0 验「上限未知显示不限」（F-25）：等级表缺失时 employeeLimit 会退化成 0，
// 面板得显示「在岗 2 / 不限」「岗位空缺 不限」，不能再出现 0/0。
if (qs.get('staffLimit') === '0') STAFF.limit = 0
const ownedByType: Record<string, string> = { '1': '14', '2': '6', '3': '2', '4': '5', '5': '3', '7': '1', '8': '3', '9': '19', '10': '4', '11': '1' }
const limitByType: Record<string, string> = { '1': '24', '2': '8', '3': '4', '4': '12', '5': '8', '7': '4', '8': '8', '9': '20', '10': '10', '11': '4' }
const BUILD = {
  created: true,
  build: OVERVIEW.build,
  inventory: {
    furnitures: [
      { furnitureId: '18010001', name: '八仙桌', furnitureType: '桌椅', score: 56, count: 3, skins: [{ skinId: '180100010001', count: 2 }, { skinId: '180100010002', count: 1 }] },
      { furnitureId: '18020001', name: '双孔灶', furnitureType: '灶台', score: 44, count: 2, skins: [{ skinId: '180200010001', count: 2 }] },
      { furnitureId: '18090001', name: '青瓷花瓶', furnitureType: '摆件', score: 18, count: 5, skins: [{ skinId: '180900010001', count: 2 }, { skinId: '180900010002', count: 2 }, { skinId: '180900010003', count: 1 }] },
    ],
    totalCount: 58,
    instances: [
      { instanceId: '9001', furnitureId: '18010001', skinId: '180100010001', level: 1, placed: true },
      { instanceId: '9002', furnitureId: '18010001', skinId: '180100010002', level: 1, placed: true },
      { instanceId: '9003', furnitureId: '18020001', skinId: '180200010001', level: 1, placed: true },
      { instanceId: '9004', furnitureId: '18090001', skinId: '180900010001', level: 1, placed: false },
      { instanceId: '9005', furnitureId: '18110001', skinId: '181100010001', level: 1, placed: false },
    ],
    ownedByType,
    limitByType,
    skinIds: ['180100010001', '180100010002', '180200010001', '180900010001', '180900010002', '180900010003'],
  },
  layouts: [
    { layoutId: '1', name: '岭南雅间', slot: 1, furnitureCount: 18, active: true },
    { layoutId: '2', name: '深夜食堂', slot: 2, furnitureCount: 31, active: false },
    { layoutId: '3', name: '包间布局', slot: 3, furnitureCount: 18, active: false },
  ],
  catalog: {
    zones: [{ id: 101, name: '厨房', allowedFurnitureTypes: ['2', '4', '8', '9'] }],
    decoTypeB: FURNITURE_TYPES.map((name, i) => ({ id: i + 1, name, furnitureTypes: [String(i + 1)] })),
    furniture: [
      { id: '18010001', furnitureType: '桌椅', score: 56, skins: ['1', '2', '3', '4', '5', '6'].map(n => ({ skinId: `18010001000${n}`, score: 56, disabled: false })) },
      { id: '18020001', furnitureType: '灶台', score: 44, skins: ['1', '2', '3', '4'].map(n => ({ skinId: `18020001000${n}`, score: 44, disabled: false })) },
      { id: '18090001', furnitureType: '摆件', score: 18, skins: ['1', '2', '3', '4', '5', '6', '7', '8'].map(n => ({ skinId: `18090001000${n}`, score: 18, disabled: false })) },
    ],
  },
}

// 房间几何（GET /api/restaurant/levels，F-51 DTO）：字段对齐 core/src/controllers/admin/restaurant-levels.ts。
// 7 条 zone 全覆盖，家具只放 4 件够画预览；18010001 桌椅 1×2（dir 2/4 互换）、18110001 招牌 defaultDirectionAllowed=false。
const ROOM_LEVELS = {
  floor: { id: '1', name: '1 层', cols: 14, rows: 14, editable: true },
  grid: {
    stageWidth: 1000,
    stageHeight: 700,
    minFloorCoord: 3,
    tileWidthMax: 32,
    spanScale: 860,
    wallScale: 580,
    wallSliceRatio: 3.1875,
    initialCells: 12,
    defaultCols: 14,
    defaultRows: 14,
    maxCols: 26,
    maxRows: 26,
    cols: 14,
    rows: 14,
    tileWidth: 32,
    tileHeight: 16,
    wallHeight: 102,
    mid: 17,
    centerX: 500,
    centerY: 409,
    projectHint: 'x = centerX + (x - y) * tileWidth; y = centerY + (x + y - mid) * tileHeight',
  },
  directions: [
    { code: 1, name: '右上', arrow: '↗', label: '右上 ↗' },
    { code: 2, name: '右下', arrow: '↘', label: '右下 ↘' },
    { code: 3, name: '左下', arrow: '↙', label: '左下 ↙' },
    { code: 4, name: '左上', arrow: '↖', label: '左上 ↖' },
  ],
  zones: [
    { id: '101', name: '厨房', allowedFurnitureTypes: [2, 4, 8, 9], dirMask: 15, allowedDirections: [1, 2, 3, 4], editable: true, boundsRule: { xMin: 3, xMax: 5, yMin: 5, yMax: 'rows' }, bounds: { xMin: 3, xMax: 5, yMin: 5, yMax: 14 } },
    { id: '102', name: '大厅', allowedFurnitureTypes: [1, 4, 8, 9], dirMask: 15, allowedDirections: [1, 2, 3, 4], editable: true, boundsRule: { xMin: 7, xMax: 'cols', yMin: 3, yMax: 'rows' }, bounds: { xMin: 7, xMax: 14, yMin: 3, yMax: 14 } },
    { id: '103', name: '出餐区', allowedFurnitureTypes: [3, 4], dirMask: 15, allowedDirections: [1, 2, 3, 4], editable: true, boundsRule: { xMin: 6, xMax: 6, yMin: 3, yMax: 'rows' }, bounds: { xMin: 6, xMax: 6, yMin: 3, yMax: 14 } },
    { id: '104', name: '街区', allowedFurnitureTypes: [], dirMask: 15, allowedDirections: [1, 2, 3, 4], editable: false, boundsRule: null, bounds: null },
    { id: '105', name: '东北墙', allowedFurnitureTypes: [5, 6, 10, 11], dirMask: 5, allowedDirections: [1, 3], editable: true, boundsRule: { xMin: 3, xMax: 'cols', yMin: 2, yMax: 2 }, bounds: { xMin: 3, xMax: 14, yMin: 2, yMax: 2 } },
    { id: '106', name: '西北墙', allowedFurnitureTypes: [5, 10, 11], dirMask: 10, allowedDirections: [2, 4], editable: true, boundsRule: { xMin: 2, xMax: 2, yMin: 3, yMax: 'rows' }, bounds: { xMin: 2, xMax: 2, yMin: 3, yMax: 14 } },
    { id: '107', name: '学艺区', allowedFurnitureTypes: [4, 7, 8], dirMask: 15, allowedDirections: [1, 2, 3, 4], editable: true, boundsRule: { xMin: 3, xMax: 5, yMin: 3, yMax: 4 }, bounds: { xMin: 3, xMax: 5, yMin: 3, yMax: 4 } },
  ],
  furniture: [
    {
      id: '18010001',
      furnitureType: '桌椅',
      score: 56,
      defaultSkins: ['180100010001', '180100010002'],
      geometry: { gridWidth: 1, gridHeight: 2, defaultDirection: 2, defaultDirectionName: '右下', defaultDirectionAllowed: true, directionMask: 15, allowedDirections: [1, 2, 3, 4], canDrag: true, placeLayer: 1, source: 'config', gridSizeByDirection: { 1: { width: 1, height: 2 }, 2: { width: 2, height: 1 }, 3: { width: 1, height: 2 }, 4: { width: 2, height: 1 } } },
    },
    {
      id: '18020001',
      furnitureType: '灶台',
      score: 44,
      defaultSkins: ['180200010001'],
      geometry: { gridWidth: 2, gridHeight: 1, defaultDirection: 1, defaultDirectionName: '右上', defaultDirectionAllowed: true, directionMask: 15, allowedDirections: [1, 2, 3, 4], canDrag: true, placeLayer: 1, source: 'config', gridSizeByDirection: { 1: { width: 2, height: 1 }, 2: { width: 1, height: 2 }, 3: { width: 2, height: 1 }, 4: { width: 1, height: 2 } } },
    },
    {
      id: '18090001',
      furnitureType: '摆件',
      score: 18,
      defaultSkins: ['180900010001'],
      geometry: { gridWidth: 1, gridHeight: 1, defaultDirection: 1, defaultDirectionName: '右上', defaultDirectionAllowed: true, directionMask: 15, allowedDirections: [1, 2, 3, 4], canDrag: true, placeLayer: 1, source: 'config', gridSizeByDirection: { 1: { width: 1, height: 1 }, 2: { width: 1, height: 1 }, 3: { width: 1, height: 1 }, 4: { width: 1, height: 1 } } },
    },
    {
      id: '18110001',
      furnitureType: '招牌',
      score: 2,
      defaultSkins: ['181100010001'],
      geometry: { gridWidth: 2, gridHeight: 1, defaultDirection: 1, defaultDirectionName: '右上', defaultDirectionAllowed: false, directionMask: 6, allowedDirections: [2, 3], canDrag: true, placeLayer: 3, source: 'config', gridSizeByDirection: { 1: { width: 2, height: 1 }, 2: { width: 1, height: 2 }, 3: { width: 2, height: 1 }, 4: { width: 1, height: 2 } } },
    },
  ],
  sources: {
    zoneRules: 'RestaurantDecorRoom.vue:100-131',
    zoneBounds: 'RestaurantDecorRoom.vue:578-596',
    grid: 'RestaurantDecorRoom.vue:283-334,514-520',
    directions: 'RestaurantDecorRoom.vue:133-144',
  },
}

// 商城（8 餐厅礼包 / 9 限时商店）：字段对齐 RestaurantMallDto / MallProductDto，
// 故意留一档带 error、一件不可购买、一件免费，把三分支都覆盖到。
const MALL = {
  tabs: [
    {
      slotType: 8,
      name: '餐厅礼包',
      products: [
        {
          productId: '80041',
          slotType: 8,
          name: '开业礼包',
          rewards: [{ id: '1001', name: '金币', count: '8888' }, { id: '6021', name: '大麦', count: '3' }],
          price: { itemId: '1001', name: '金币', count: 1200, unitPrice: 1200, isFree: false },
          isFree: false,
          hasDiscount: true,
          discountPrice: 900,
          remaining: 2,
          restrictionText: '每日 3 次',
          canBuy: true,
          unavailableReason: '',
          isOwned: false,
        },
        {
          productId: '80042',
          slotType: 8,
          name: '新客免费礼',
          rewards: [{ id: '6022', name: '满堂红', count: '1' }],
          price: { itemId: '1001', name: '金币', count: 0, unitPrice: 0, isFree: true },
          isFree: true,
          hasDiscount: false,
          discountPrice: 0,
          remaining: null,
          restrictionText: '限领 1 次',
          canBuy: true,
          unavailableReason: '',
          isOwned: false,
        },
        {
          productId: '80043',
          slotType: 8,
          name: '装潢礼包',
          rewards: [{ id: '1809', name: '青瓷花瓶', count: '2' }],
          price: { itemId: '1001', name: '金币', count: 5200, unitPrice: 5200, isFree: false },
          isFree: false,
          hasDiscount: false,
          discountPrice: 0,
          remaining: 0,
          restrictionText: '今日已售完',
          canBuy: false,
          unavailableReason: '今日已售完',
          isOwned: true,
        },
      ],
    },
    {
      slotType: 9,
      name: '限时商店',
      products: [
        {
          productId: '90001',
          slotType: 9,
          name: '限时食材箱',
          rewards: [{ id: '6023', name: '彩蝶迎宾', count: '5' }],
          price: { itemId: '1001', name: '金币', count: 2600, unitPrice: 2600, isFree: false },
          isFree: false,
          hasDiscount: false,
          discountPrice: 0,
          remaining: 5,
          restrictionText: '每小时 1 次',
          canBuy: true,
          unavailableReason: '',
          isOwned: false,
        },
      ],
    },
  ],
}

const TASKS = {
  growth: [
    { id: 500001, desc: '本周研发 5 道新菜', progress: 3, totalProgress: 5, isClaimed: false, isUnlocked: true, canClaim: false, rewards: [{ id: 2, count: 800 }] },
    { id: 500002, desc: '餐厅升到 Lv.45', progress: 42, totalProgress: 45, isClaimed: false, isUnlocked: true, canClaim: false, rewards: [{ id: 2, count: 2000 }] },
    { id: 500003, desc: '装修评分到 2,000', progress: 1860, totalProgress: 2000, isClaimed: false, isUnlocked: true, canClaim: false, rewards: [{ id: 2, count: 1500 }] },
  ],
  daily: [
    { id: 600001, desc: '清理 5 处垃圾', progress: 5, totalProgress: 5, isClaimed: false, isUnlocked: true, canClaim: true, rewards: [{ id: 1001, count: 200 }] },
    { id: 600002, desc: '结算 20 单', progress: 14, totalProgress: 20, isClaimed: false, isUnlocked: true, canClaim: false, rewards: [{ id: 2, count: 300 }] },
    { id: 600003, desc: '偷学 1 次', progress: 1, totalProgress: 1, isClaimed: false, isUnlocked: true, canClaim: true, rewards: [{ id: 2, count: 120 }] },
  ],
  currentTask: null,
  claimable: [{ id: 600001 }, { id: 600003 }],
  doneToday: false,
  completedDailyCount: 1,
  totalDailyCount: 3,
  rawTaskTypes: [],
  total: 6,
}

const PREVIEW_LOGS = Array.from({ length: 10 }, (_, i) => {
  const t = now - (10 - i) * 47000
  const rows: any[] = [
    { level: 'success', msg: '巡查完成：结算 1 单，补货 2 个槽位' },
    { level: 'info', msg: '在座订单 5 单，最近到点 00:01:36' },
    { level: 'warn', msg: '槽位「主餐 2」库存见底，已自动补货' },
    { level: 'info', msg: '清理餐厅垃圾 2 处' },
    { level: 'success', msg: '离线收益 4180 金币已入账' },
    { level: 'info', msg: '厨房出餐「白切鸡」40 份' },
    { level: 'warn', msg: '员工「阿珍」体力偏低，稍后轮换岗位' },
    { level: 'success', msg: '升级装修评分至 1860' },
    { level: 'error', msg: '一键补满失败：金币不足（需 2400，现有 128650 之外的冻结额）' },
    { level: 'info', msg: '今日预测：2150 金币 / 18 客' },
  ]
  const row = rows[i % rows.length]
  return {
    time: new Date(t).toISOString().replace('T', ' ').slice(0, 19),
    level: row.level,
    tag: '餐厅',
    meta: { module: 'restaurant' },
    msg: row.msg,
  }
})

const AUTOMATION = { created: true, level: 9, coin: '128650', openOrderCount: 5, readyOrderCount: 3, trashCount: 2, hasOfflineSettlement: true, staffCount: 2, staffLimit: 4, canHire: true }
const SETTINGS_AUTOMATION = {
  restaurant_auto_daily_share: false,
  restaurant_auto_gift_decor: false,
  restaurant_decor_gift_gids: ['1003918116', '1004903392'],
  restaurant_auto_claim_offline: true,
  restaurant_auto_process_orders: true,
  restaurant_auto_restock: true,
  restaurant_auto_clean_trash: true,
  restaurant_auto_claim_wage: true,
  restaurant_auto_study_recall: false,
  restaurant_auto_study_tuition: false,
  restaurant_auto_study_expose: false,
  restaurant_auto_study_dispatch: false,
  restaurant_auto_study_fast: false,
  restaurant_auto_hire: false,
  restaurant_hire_roles: [1, 2, 3],
  restaurant_hire_hours: 6,
  restaurant_hire_limit: 0,
  restaurant_hire_friend: false,
  restaurant_auto_task_growth: true,
  restaurant_auto_task_daily: true,
  restaurant_check_minutes: 10,
  restaurant_check_max_minutes: 20,
  // 补货阈值（0–99）：默认 0 = 不满就补，可用 ?threshold=30 验「≤ 阈值才补」那支
  restaurant_restock_threshold_percent: Number(qs.get('threshold') || 0),
}

api.defaults.adapter = async (config: any) => {
  const url = String(config.url || '')
  let data: any = {}
  if (url.includes('/api/logs/facets')) data = { modules: [], events: [] }
  else if (url.includes('/api/logs')) data = PREVIEW_LOGS
  else if (url.includes('/api/settings')) data = { ok: true, data: { automation: SETTINGS_AUTOMATION } }
  else if (url.includes('/api/restaurant/study/candidates')) data = { candidates: STUDY_CANDIDATES }
  else if (url.includes('/api/restaurant/study')) data = STUDY
  else if (url.includes('/api/friends/cache')) data = STUDY_FRIENDS
  else if (url.includes('/api/restaurant/friends')) data = { friends: FRIENDS, fetchedAt: now - 840000 }
  else if (url.includes('/api/restaurant/recipes')) data = RECIPES
  else if (url.includes('/api/restaurant/staff')) data = STAFF
  else if (url.includes('/api/restaurant/levels')) data = ROOM_LEVELS
  else if (url.includes('/api/restaurant/build')) data = BUILD
  else if (url.includes('/api/restaurant/mall')) data = MALL
  else if (url.includes('/api/restaurant/tasks/claim')) data = { growth: 0, daily: 2, skipped: false }
  else if (url.includes('/api/restaurant/tasks')) data = TASKS
  else if (url.includes('/api/restaurant/automation')) data = AUTOMATION
  else if (url.includes('/api/restaurant')) data = OVERVIEW
  // ?quiet=1 用于验收「无到点订单」的 rest-now.is-quiet 态
  if (data === OVERVIEW && location.search.includes('quiet=1')) {
    data = {
      ...OVERVIEW,
      openOrders: OVERVIEW.openOrders.map((o: any, i: number) => ({ ...o, checkoutAtMs: String(now + (i + 1) * 180000) })),
    }
  }
  if (url.includes('/api/settings')) return { data, status: 200, statusText: 'OK', headers: {}, config }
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
  // ?shell=1600 放宽内容列宽，验宽屏两列（.preview-shell 默认 max-width 1180）
  render: () => h('div', { class: 'preview-shell', style: qs.get('shell') ? `max-width:${Number(qs.get('shell')) || 1180}px` : undefined }, [
    h(RestaurantPanel, { section: section as any }, {
      'overview-log': () => h(RunLogCard, { module: 'restaurant' }),
    }),
  ]),
})

app.use(pinia)
app.use(router)

const accountStore = useAccountStore()
accountStore.accounts = [{ id: '1', name: 'fh_hf', running: true, platform: 'wx' } as any]
if (accountStore.currentAccountId !== '1') accountStore.currentAccountId = '1'
const statusStore = useStatusStore()
statusStore.status = {
  connection: { connected: true },
  nextChecks: { restaurantRemainSec: 462 },
} as any

app.mount('#app')

/** 弹窗 / 保存条态：headless 下自动点一次对应按钮，验证 Teleport 出来的确认框样式。 */
const modal = qs.get('modal')
function clickButton(text: string, exact = true) {
  const btn = Array.from(document.querySelectorAll('button')).find((b) => {
    const label = b.textContent?.trim() || ''
    return !b.disabled && (exact ? label === text : label.includes(text))
  }) as HTMLButtonElement | undefined
  btn?.click()
  return !!btn
}

/** 自检：布局尺寸写进 title，headless 下用 --dump-dom 读得到（模型看不了图，这是可读证据） */
setTimeout(() => {
  // 偷学页：设计稿 P04 默认就是「已选好友 + 候选表」。统一先点第一个好友，
  // 让 study / study-modal / study-expose / 窄屏 四张图的底页完全一致（高度不再跳动）。
  if (section === 'study') clickButton('老陈的排档')
  if (modal === '1') clickButton('全部补满')
  else if (modal === 'study') setTimeout(() => clickButton('派学'), 300)
  else if (modal === 'expose') clickButton('曝光')
  else if (modal === 'research') clickButton('研发')
  else if (modal === 'empty') {
    const input = document.querySelector('.rest-search') as HTMLInputElement | null
    if (input) {
      input.value = '酸汤'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }
  else if (modal === 'save') {
    const rows = Array.from(document.querySelectorAll('.rest-setting'))
    const row = rows.find(el => el.textContent?.includes('自动清垃圾'))
    ;(row?.querySelector('[role="switch"]') as HTMLElement | undefined)?.click()
  }

  setTimeout(() => {
    const root = document.querySelector('.rest') as HTMLElement | null
    const qa = (sel: string) => document.querySelectorAll(sel).length
    document.title = JSON.stringify({
      section,
      h: root?.scrollHeight || 0,
      state: qa('.rest-state'),
      slots: qa('.rest-slot'),
      orders: qa('.rest-order'),
      todo: qa('.rest-todo'),
      tables: qa('.rest-table'),
      pills: qa('.rs-pill'),
      bars: qa('.rs-bar'),
      strip: qa('.rs-strip > div'),
      modal: qa('.rest-modal'),
      savebar: qa('.rest-savebar'),
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      // 偷学页：「别人在学我」「我在学」是否真并在同一行 + 历史段滚动容器是否限高
      studyCols: (() => {
        const grid = document.querySelector('.rest-study__grid') as HTMLElement | null
        if (!grid) return null
        const panels = Array.from(grid.querySelectorAll(':scope > .rest-panel')) as HTMLElement[]
        return {
          cols: getComputedStyle(grid).gridTemplateColumns,
          tops: panels.map(el => Math.round(el.getBoundingClientRect().top)),
          widths: panels.map(el => Math.round(el.getBoundingClientRect().width)),
        }
      })(),
      historyBox: (() => {
        const el = document.querySelector('.rest-table-wrap--scroll') as HTMLElement | null
        if (!el) return null
        return { h: Math.round(el.getBoundingClientRect().height), sh: el.scrollHeight, cw: el.clientWidth, sw: el.scrollWidth }
      })(),
      // 两列里的表是否被挤出横向滚动条（要求 cw >= sw，即不出现横向滚动）
      studyTables: (() => {
        const panels = Array.from(document.querySelectorAll('.rest-study__grid > .rest-panel')) as HTMLElement[]
        return panels
          .filter(p => !p.classList.contains('rest-panel--quiet') && !p.classList.contains('rest-panel--history'))
          .map((p) => {
            const wrap = p.querySelector('.rest-table-wrap') as HTMLElement | null
            const table = p.querySelector('.rest-table') as HTMLElement | null
            return {
              title: (p.querySelector('h2')?.textContent || '').trim().slice(0, 8),
              cw: wrap?.clientWidth ?? 0,
              sw: wrap?.scrollWidth ?? 0,
              tableW: table ? Math.round(table.getBoundingClientRect().width) : 0,
              cols: table
                ? Array.from(table.querySelectorAll('thead th')).map(th => Math.round(th.getBoundingClientRect().width))
                : [],
            }
          })
      })(),
      textBad: /undefined|NaN/.test(document.body.innerText || ''),
    })
  }, 400)
}, 600)
