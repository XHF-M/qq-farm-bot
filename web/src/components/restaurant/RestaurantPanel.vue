<script setup lang="ts">
/**
 * 餐厅（常驻玩法，2026-12-28 上线）面板。
 *
 * 餐厅和牧场、农场一样是独立的「全局场景」，不是活动中心的子玩法：
 * 后端在 core/src/services/restaurant/，路由 /api/restaurant/*。
 *
 * 数据源：
 *   GET  /api/restaurant            主状态（场景登录快照 + 背包 + 菜谱汇总）
 *   GET  /api/restaurant/recipes    菜谱分组 GetAllRecipeProgress
 *   GET  /api/restaurant/staff      雇员 + 候选人
 *   GET  /api/restaurant/build      装修 + 家具库存 + 布局
 *   GET  /api/restaurant/automation 自动化快照
 * 写动作：
 *   POST /orders/process        结算入座顾客（唯一真正落金币/经验的入口）
 *   POST /dish/restock          {slot} 或 {all:true}
 *   POST /dish/replace          {slotId,dishId}
 *   POST /dish/recycle          {slotId,dishId,count}
 *   POST /trash/clean           清垃圾
 *   POST /wage/claim            {employmentIds?}
 *   POST /offline/claim         领离线结算（内部走 ProcessOrders）
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useIntervalFn } from '@vueuse/core'
import api from '@/api'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'

type RestaurantTab = 'overview' | 'business' | 'friends' | 'study' | 'recipes' | 'staff' | 'build' | 'mall' | 'auto'
/** 「我的任务」作为营业页内的子 tab，不再单独占侧栏入口 */
type ActiveTab = RestaurantTab | 'tasks'

interface Reward { id: string, count: string, name: string, image?: string }

interface DishSlot {
  slotType: number
  slotTypeName?: string
  slotId: string
  unlocked?: boolean
  /** 未解锁槽位的解锁餐厅等级（后端按 RSTRestaurantDishSlot 补齐）。 */
  unlockLevel?: number
  /** 菜品自身解锁所需餐厅等级（配置 cond「餐厅等级:N」）；空槽位为 0。 */
  dishUnlockLevel?: number
  dishId: string
  name: string
  icon: string
  count: string
  remaining?: string
  capacity?: string
  cookTimeMs: number
  sellPrice: { id: string, count: string } | null
}

/** 家具库存（后端按 Furniture.item_id 聚合后的结果）。 */
interface FurnitureStock {
  furnitureId: string
  name: string
  furnitureType: string
  score: number
  count: number
  skins: Array<{ skinId: string, count: number, level?: number }>
}

/** 偷学：我在学 / 谁在学我。 */
interface StudyDispatch {
  dispatchId: string
  hostGid: string
  dishId: string
  dishName: string
  dishUnlockLevel?: number
  icon: string
  learnedSec: string
  planStudySec: string
  recallReadyAt: string
  protectionEndAt: string
  expectedProficiency: string
  pendingProficiency: string
  gainedProficiency: string
  tuition: Reward | null
  canRecall: boolean
  /** STUDY_STATE_*：0 未知 / 1 学习中 / 2 学完待结算 / 3 已结算。 */
  state?: number
  /** STUDY_END_REASON_*：0 表示还没结束。 */
  endReason?: number
}

interface HostLearner {
  dispatchId: string
  hostGid: string
  learnerGid: string
  learnerName: string
  dishId: string
  dishName: string
  dishUnlockLevel?: number
  learnedSec: string
  planStudySec: string
  exposeThreshold: string
  canExpose: boolean
  pendingProficiency: string
  payableTuition: Reward | null
}

interface RestaurantStudyDto {
  dispatches: StudyDispatch[]
  learners: HostLearner[]
  dailyTuition: { earned: Reward | null, cap: Reward | null } | null
  recallingCount: number
  exposableCount: number
  payableCount: number
}

/** 手动派学：某位好友餐厅里我能学的菜（GetStudyCandidates）。 */
interface StudyCandidate {
  dishId: string
  dishName: string
  dishUnlockLevel?: number
  icon: string
  totalProficiency: string
  proficiencyCap: string
  isMyCuisine: boolean
  savedCost: Reward | null
  preview: { planStudySec: string, expectedProficiency: string, maxTuition: Reward | null } | null
}

/** 手动派学可选的好友（农场好友 + 餐厅场景好友/NPC，hostType=1 为 BOT）。 */
interface StudyFriend {
  gid: number | string
  name?: string
  avatarUrl?: string
  hostType?: number
  source?: string
}

interface RestaurantStaff {
  staffId: string
  employmentId: string
  job: number
  jobName: string
  name: string
  gid: string
  avatarUrl: string
  endAt: string
  canChangeJob: boolean
  buffs: Array<{ cfgId: string, name: string, desc: string, effectValue: string, endTime: string }>
}

interface OpenOrder {
  orderId: string
  placeId?: string
  mainDishId?: string
  mainDishName: string
  sideDishId?: string
  sideDishName: string
  checkoutAtMs: string
  createdAtMs: string
}

interface RecipeIngredient {
  ingredientId: string
  name: string
  type: number
  icon: string
  /** restaurant：辅料图在 /restaurant-assets/ingredients；game-config：作物/牧场产物走种子图 */
  iconSource: 'restaurant' | 'game-config'
}

interface RecipeRow {
  dishId: string
  name: string
  icon: string
  cuisineId: string
  cuisineName: string
  dishType: string
  state: number
  learned: boolean
  /** 服务端有没有这道菜的进度；false = 只在配置里存在（没学过也没研发过） */
  hasProgress?: boolean
  /** 正在研发（state=4 或带 research_progress） */
  researching?: boolean
  /** 后端算好的「可研发」：未学会、不在研发中、配置有 research_cost，且当前菜系 */
  researchable?: boolean
  proficiency: string
  proficiencyCap: number
  cookTimeMs: number
  sellPrice: { id: string, count: string } | null
  exp: number
  research: { startAtMs?: string, durationMs?: string, endAtMs: string } | null
  researchCost?: { itemId: string, count: string } | null
  /** 配置里的研发时长（study_time_ms，毫秒） */
  researchTimeMs?: number
  trial?: { failCount: number, canReveal: boolean, ingredients?: RecipeIngredient[] } | null
  cond?: string
  unlockLevel?: number
}

interface RestaurantActivityDto {
  status: number
  created: boolean
  profile: {
    name: string
    level: number
    exp: string
    buildLevel: number
    buildScore: string
    coin: string
    cuisineId: string
    cuisineName: string
  } | null
  progress: { level: number, exp: number, levelExp: number, nextLevelExp: number | null, remaining: number, percent: number } | null
  limits: { employeeLimit: number, totalLimit: number, baseWagePerHour: number, takeoutSales: number }
  wallet: { coin: string, bpPoint: string, takeout: Array<{ id: string, count: string, name: string, image?: string }> }
  dishSlots: {
    main: DishSlot | null
    side: DishSlot | null
    mainSlots?: DishSlot[]
    sideSlots?: DishSlot[]
    all?: DishSlot[]
    unlockedCount?: number
    totalCount?: number
  }
  staffs: RestaurantStaff[]
  openOrders: OpenOrder[]
  build: {
    layout: { name: string, furnitureCount: number } | null
    score: { buildScore: string, buildLevel: number, decorLevel: number } | null
    expansion: { level: number, nextLevelCost: { itemId: string, count: string } | null } | null
  }
  offlineSettlement: { coin: string, exp: string, customerCount: number, durationMs: string, claimed: boolean } | null
  forecast: { forecastCoin: string, forecastExp: string, forecastCustomers: number, taken: boolean } | null
  social: { moochRemaining: number, moochQuota: number, trashes: Array<{ trashId: string }> } | null
  learners: Array<{ dishId: string, dishName: string, name: string, learnedSec: string, planStudySec: string }>
  buffs: Array<{ cfgId: string, name: string, desc: string, effectValue: string, endTime: string }>
  recipeSummary: { total: number, learned: number, researching: number, canResearch: number } | null
  catalog?: { nameMinLength: number, nameMaxLength: number, cuisines: Array<{ cuisineId: string, name: string, description: string }> }
  /** 待领工资状态：只有 unclaimedWage > 0 时营业待办才显示「领取」。 */
  staffOverview?: { employedCount: number, totalWage: string, unclaimedWage: string } | null
}

interface RestaurantStaffDto {
  created: boolean
  staffs: RestaurantStaff[]
  candidates: Array<{
    staffId: string
    name: string
    job: number
    /** 服务端已把 working_job 翻成中文，缺失时前端再兜底 */
    jobName?: string
    hireState: number
    tierName: string
    hireCost: { itemId: string, count: string } | null
    /** 雇用时长的档位名（staff_tiers：6小时 / 12小时 / 24小时） */
    hireSec?: number
    /** 一个候选带 3 档费用，hireCost 取的是最短档；需要选档时读这里 */
    hireCosts?: Array<{ tierId: number, tierName: string, hireSec: number, itemId: string, count: string }>
    avatarUrl?: string
    /** 雇佣要回传的候选字段（HireStaff.targets 的 cfg_id / tier_id / source / target_id）。 */
    cfgId?: string
    tierId?: number
    source?: number
    gid?: string
  }>
  limit: number
  overview: { employedCount: number, totalWage: string, unclaimedWage: string } | null
}

/** 开业大吉（activitypb ActivityBodyTask，operate_type 82 任务 / 83 阶段奖励）。 */
interface OpeningActivityDto {
  activityId: string
  title: string
  beginMs: number
  endMs: number
  tierPoints: string
  tasks: Array<{
    taskId: string
    progress: string
    target: string
    status: number
    desc: string
    unlockDay: number
    rewards: Reward[]
    canClaim: boolean
    claimed: boolean
    locked: boolean
  }>
  tiers: Array<{
    tierId: string
    threshold: string
    status: number
    rewards: Reward[]
    canClaim: boolean
    claimed: boolean
    locked: boolean
  }>
  claimableTaskCount: number
  claimableTierCount: number
}

/** 爆单计划（activitypb growth_fund，operate_type 76）。 */
interface BattlePassActivityDto {
  activityId: string
  title: string
  beginMs: number
  endMs: number
  unlocked: boolean
  level: number
  score: string
  scoreItemId: string
  scoreItemName: string
  unlockCost: Reward[]
  tiers: Array<{
    tierId: number
    groupId: number
    state: number
    reached: boolean
    freeClaimed: boolean
    paidClaimed: boolean
    freeRewards: Reward[]
    paidRewards: Reward[]
    canClaim: boolean
  }>
  claimableTierIds: number[]
  claimableCount: number
}

interface RestaurantActivitiesDto {
  opening: OpeningActivityDto | null
  battlePass: BattlePassActivityDto | null
  error?: string
}

/** 餐厅商城商品（slot 8 礼包商店 / 9 限时商店，mallpb）。 */
interface MallProductDto {
  productId: string
  slotType: number
  name: string
  rewards: Reward[]
  price: { itemId: string, name: string, count: number, unitPrice: number, isFree: boolean }
  isFree: boolean
  hasDiscount: boolean
  discountPrice: number
  remaining: number | null
  restrictionText: string
  canBuy: boolean
  unavailableReason: string
  isOwned: boolean
}

interface RestaurantMallDto {
  tabs: Array<{ slotType: number, name: string, products: MallProductDto[], error?: string }>
}

interface RestaurantBuildDto {
  created: boolean
  build: RestaurantActivityDto['build']
  inventory?: {
    furnitures: FurnitureStock[]
    instances?: Array<{ instanceId: string, furnitureId: string, skinId: string, level: number, placed: boolean }>
    skinIds?: string[]
    totalCount?: number
    limitByType: Record<string, string>
    ownedByType: Record<string, string>
  }
  layouts?: Array<{ layoutId: string, name: string, slot: number, furnitureCount: number, active: boolean }>
  slots?: Array<{ slotId: string, cond: string, buyCosts: { itemId: string, count: string } | null, unlocked: boolean }>
  catalog?: {
    zones?: Array<{ id: number, name: string, allowedFurnitureTypes?: string[] }>
    furniture?: Array<{
      id: string
      furnitureType: string
      score?: number
      defaultSkins?: string[]
      /** 后端按皮肤表展开的全部皮肤（defaultSkins 只有 1~5 个，这里最多 15 个）。 */
      skins?: Array<{ skinId: string, score: number, disabled: boolean }>
    }>
    furnitureLevelNeed?: Array<{ furnitureType: string, level: number, count: number, cond?: string }>
    decoTypeA?: Array<{ id: number, name: string, furnitureTypes?: string[] }>
    decoTypeB?: Array<{ id: number, name: string, furnitureTypes?: string[] }>
  }
}

interface RestaurantRecipesDto {
  cuisineId: string
  cuisineChangesUsed: number
  settings: { restockThresholdPermyriad: string, lowStockThresholdPermyriad: string } | null
  /** 配置里的菜品总数（8 菜系 450 道），分组现在铺满全部菜谱 */
  dishTotal?: number
  ingredients?: RecipeIngredient[]
  groups: Array<{
    cuisineId: string
    name: string
    description: string
    /** 当前菜系 */
    isCurrent?: boolean
    /** 招牌菜（只带 id/名字/类型，图按 dishId 取） */
    signatureDishes?: Array<{ dishId: string, name: string, dishType: string }>
    /** 有进度的菜数与已学会菜数 */
    ownedCount?: number
    learnedCount?: number
    recipes: RecipeRow[]
  }>
}

interface RestaurantAutomationDto {
  created: boolean
  level?: number
  coin?: string
  openOrderCount?: number
  readyOrderCount?: number
  trashCount?: number
  hasOfflineSettlement?: boolean
  staffCount?: number
  staffLimit?: number
  canHire?: boolean
  /** 自动研发用：当前可研发的菜（hasProgress 且 state===0 且未学会、未在研发中）。 */
  researchable?: Array<{ dishId: string, name: string, unlockLevel: number }>
  /** 在研中的菜数；>0 时自动研发会跳过本轮。 */
  researchingCount?: number
}

/**
 * 分页顺序即信息架构：概览只读 → 营业（经营动作）→ 偷学（社交动作）→ 菜谱 → 雇员 → 装修 → 自动化。
 * 概览不再挂按钮，动作都在各自的页里，避免「看着状态顺手点了一个会花钱的按钮」。
 */
const TABS: Array<{ key: RestaurantTab, label: string }> = [
  { key: 'overview', label: '概览' },
  { key: 'business', label: '营业' },
  { key: 'friends', label: '好友' },
  { key: 'study', label: '偷学' },
  { key: 'recipes', label: '菜谱' },
  { key: 'staff', label: '雇员' },
  { key: 'build', label: '装修' },
  { key: 'mall', label: '商城' },
  { key: 'auto', label: '自动化' },
]

/**
 * section 由路由（侧栏菜单）驱动，和牧场一样：进入 /restaurant/recipes 就是菜谱分区。
 * 不传 section 时退回面板自带的页签，方便单独预览。
 */
const props = defineProps<{ section?: RestaurantTab }>()
const innerTab = ref<RestaurantTab>('overview')
const businessSubTab = ref<'orders' | 'tasks'>('orders')
const controlled = computed(() => Boolean(props.section))
const activeTab = computed<ActiveTab>(() => {
  if (controlled.value && props.section === 'business' && businessSubTab.value === 'tasks') return 'tasks'
  return props.section || innerTab.value
})

/** 分区 → 侧栏路由名。概览挂在 restaurant 根路由上。 */
const SECTION_ROUTE: Record<RestaurantTab, string> = {
  overview: 'restaurant',
  business: 'restaurant-business',
  friends: 'restaurant-friends',
  study: 'restaurant-study',
  recipes: 'restaurant-recipes',
  staff: 'restaurant-staff',
  build: 'restaurant-build',
  mall: 'restaurant-mall',
  auto: 'restaurant-auto',
}

const router = useRouter()

/** 分区跳转：路由驱动（侧栏）时走 push，独立预览时切内部页签。概览里的「去营业 / 去偷学」用它。 */
function goSection(tab: RestaurantTab) {
  if (!controlled.value) {
    innerTab.value = tab
    return
  }
  if (router) void router.push({ name: SECTION_ROUTE[tab] })
}

/** 概览的「我的任务」按钮：进营业页并切到任务子 tab */
function openBusinessTasks() {
  businessSubTab.value = 'tasks'
  goSection('business')
}

const accountStore = useAccountStore()
const overview = ref<RestaurantActivityDto | null>(null)
const recipes = ref<RestaurantRecipesDto | null>(null)
const staff = ref<RestaurantStaffDto | null>(null)
const build = ref<RestaurantBuildDto | null>(null)
const automation = ref<RestaurantAutomationDto | null>(null)
const study = ref<RestaurantStudyDto | null>(null)
const activities = ref<RestaurantActivitiesDto | null>(null)
const mall = ref<RestaurantMallDto | null>(null)
const loading = ref(false)
const error = ref('')
// 操作回执统一走全局 toast（3s/5s 自动消失）；常驻 banner 只留给需要用户处理的状态
const toast = useToastStore()
const pendingAction = ref('')
/** 补货二次确认（花食材的动作必须先看到影响范围）。 */
const confirmRestockAll = ref(false)
/** 上架/替换菜品：当前要改的槽位（null 表示弹窗关闭）。 */
const replaceSlot = ref<DishSlot | null>(null)
const replaceLoading = ref(false)
const replaceBusyDishId = ref('')
const replaceError = ref('')
let loadSequence = 0
/** 当前快照属于哪个账号；切号时旧请求不能回填、加载标记也不能卡住。 */
let owner = ''

function ownsRequest(id: string, version: number) {
  return id === owner && version === loadSequence
}
function current(id: string, version: number) {
  return ownsRequest(id, version) && id === accountId.value
}

const accountId = computed(() => String(accountStore.currentAccountId || accountStore.currentAccount?.id || ''))
const busy = computed(() => Boolean(pendingAction.value))

/**
 * 餐厅定时巡查倒计时（概览展示）。
 *
 * 排期在后端 Worker 的 setTimeout 链上（随机区间 min~max 分钟），只有账号状态接口
 * 的 nextChecks.restaurantRemainSec 能读到 —— 这里跟牧场概览一样：拿服务端的剩余秒数
 * 当基准，本地每秒自减，下次上报再校准。null 表示当前没排期（未登录 / 自动巡查关闭）。
 */
const statusStore = useStatusStore()
const restaurantRemainSec = ref<number | null>(null)
const patrolReported = ref(false)
const isOnline = computed(() => !!accountStore.currentAccount?.running && statusStore.status?.connection?.connected === true)

watch(() => statusStore.status?.nextChecks, (nextChecks: any) => {
  // 字段缺失说明后端还是旧版本，显示占位而不是「未排期」
  const raw = nextChecks?.restaurantRemainSec
  patrolReported.value = !!nextChecks && raw !== undefined
  // Number(null) 是 0，必须先挡掉 null，否则会被当成「剩余 0 秒」
  const remain = raw === null || raw === undefined ? Number.NaN : Number(raw)
  restaurantRemainSec.value = Number.isFinite(remain) ? Math.max(0, Math.floor(remain)) : null
}, { immediate: true })

/**
 * 每秒跳动的时间基准。
 * 「待结算订单」是按 checkoutAtMs 跟当前时间比出来的，而 Date.now() 不是响应式的 ——
 * 不挂一个 tick，顾客到点了数字也不会自己涨（原来只有切页/点刷新才重算）。
 */
const nowTick = ref(Date.now())

useIntervalFn(() => {
  nowTick.value = Date.now()
  if (isOnline.value && restaurantRemainSec.value !== null && restaurantRemainSec.value > 0)
    restaurantRemainSec.value -= 1
}, 1000)

/** 倒计时文案：未登录 / 未开启 / 待排期 / HH:MM:SS */
const patrolCountdown = computed(() => {
  if (!isOnline.value) return '账号未登录'
  if (!patrolReported.value) return '--:--:--'
  if (restaurantRemainSec.value === null) return '未排期'
  return clockText(restaurantRemainSec.value * 1000)
})

const patrolHint = computed(() => {
  if (!isOnline.value) return '登录后开始计时'
  if (restaurantRemainSec.value === null) return '自动巡查未开启，或本轮正在跑'
  return '到点自动执行一次巡查'
})

/** 秒 → HH:MM:SS（倒计时专用；durText 是给时长用的中文文案）。 */
function clockText(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
}

const tabLoading = computed(() => {
  if (activeTab.value === 'recipes') return !recipes.value
  if (activeTab.value === 'staff') return !staff.value
  if (activeTab.value === 'build') return !build.value
  if (activeTab.value === 'mall') return !mall.value
  if (activeTab.value === 'tasks') return !restaurantTasks.value
  if (activeTab.value === 'auto') return !automation.value
  if (activeTab.value === 'study') return !study.value
  return false
})
/** 订单是否到点（可结算）。概览与营业页共用一套判定，避免两处各算一遍。 */
function isOrderReady(order: OpenOrder) {
  const checkout = Number(order.checkoutAtMs || 0)
  return checkout > 0 && checkout <= nowTick.value
}
const readyOrders = computed(() => (overview.value?.openOrders || []).filter(isOrderReady))
const effectCount = computed(() => (overview.value?.buffs?.length || 0) + (overview.value?.learners?.length || 0))
const progressPercent = computed(() => overview.value?.progress?.percent ?? 0)
const dishSlots = computed(() => {
  const slots = overview.value?.dishSlots
  if (Array.isArray(slots?.all)) return slots.all
  return [slots?.main, slots?.side].filter(Boolean) as DishSlot[]
})
/**
 * 槽位是否需要补货：已解锁 + 已上架 + 有容量上限，且库存没到上限。
 * 跟后端 restockSlots 的预检口径一致，概览只拿来标「待补货」，不发请求。
 */
function slotNeedsRestock(slot: DishSlot) {
  if (slot.unlocked === false) return false
  if (!slot.dishId || slot.dishId === '0') return false
  const capacity = Number(slot.capacity || 0)
  if (capacity <= 0) return false
  return Number(slot.remaining ?? slot.count ?? 0) < capacity
}
/**
 * 槽位库存百分比（整数 0–100），口径同后端 `dishSlotFillPercent`；容量缺失返回 null。
 */
function slotFillPercent(slot: DishSlot): number | null {
  const capacity = Number(slot.capacity || 0)
  if (!Number.isFinite(capacity) || capacity <= 0) return null
  const remaining = Math.max(0, Number(slot.remaining ?? slot.count ?? 0))
  return Math.round(Math.min(remaining, capacity) / capacity * 100)
}
/**
 * 自动补货这一轮会不会补这个槽位：口径同后端 `isRestockNeeded`。
 * 阈值 0 = 不满就补；阈值 N = 库存百分比 ≤ N 才补。
 * 注意它只用于「自动补货会补几个」的预览，手动「补满」用的仍是 slotNeedsRestock（不满就补）。
 */
function slotRestockDue(slot: DishSlot, thresholdPercent: number) {
  if (!slotNeedsRestock(slot)) return false
  const percent = slotFillPercent(slot)
  if (percent === null) return false
  const limit = clampRestockThreshold(thresholdPercent)
  if (limit <= 0) return true
  return percent <= limit
}
const restockSlotCount = computed(() => dishSlots.value.filter(slotNeedsRestock).length)
/** 已解锁 / 总槽位（后端补齐未解锁槽位后 totalCount 才有值）。 */
const slotStats = computed(() => {
  const slots = dishSlots.value
  const unlocked = slots.filter(slot => slot.unlocked !== false && slot.slotId).length
  return { unlocked, total: slots.length, ready: slots.filter(slot => !!slot.dishId && slot.dishId !== '0').length }
})

/** 出餐口：主餐 / 配餐分组，未解锁的也列出来（带解锁等级，不给按钮）。 */
const slotGroups = computed(() => {
  const slots = dishSlots.value
  const pick = (type: number) => slots.filter(slot => Number(slot.slotType) === type)
  return [
    { key: 'main', label: '主餐', type: 1, slots: pick(1) },
    { key: 'side', label: '配餐', type: 2, slots: pick(2) },
  ].filter(group => group.slots.length)
})

/** 槽位库存口径：剩余 / 容量，以及进度条宽度与三态（待补 / 售罄 / 充足）。 */
function slotRemaining(slot: DishSlot) {
  return Number(slot.remaining ?? slot.count ?? 0)
}
function slotCapacity(slot: DishSlot) {
  return Number(slot.capacity ?? 0)
}
function slotPercent(slot: DishSlot) {
  const cap = slotCapacity(slot)
  if (cap <= 0) return 0
  return Math.max(0, Math.min(100, Math.round(slotRemaining(slot) / cap * 100)))
}
function slotState(slot: DishSlot): 'locked' | 'out' | 'warn' | 'ok' {
  if (slot.unlocked === false) return 'locked'
  if (slotRemaining(slot) <= 0) return 'out'
  if (slotNeedsRestock(slot)) return 'warn'
  return 'ok'
}
function slotStateLabel(slot: DishSlot) {
  if (slotState(slot) === 'locked') return '未解锁'
  if (slotState(slot) === 'out') return '售罄'
  if (slotState(slot) === 'warn') return '待补货'
  return '充足'
}
/** 槽位序角标：主餐 1 / 配餐 2，按类型内序号给。 */
function slotOrderLabel(slot: DishSlot) {
  const sameType = dishSlots.value.filter(item => Number(item.slotType) === Number(slot.slotType))
  const index = sameType.findIndex(item => item.slotId === slot.slotId)
  return `${slot.slotType === 1 ? '主餐' : '配餐'} ${index >= 0 ? index + 1 : 1}`
}
function slotSellText(slot: DishSlot) {
  const price = slot.sellPrice
  if (!price || price.count === undefined || price.count === null) return ''
  return `售 ${price.count}`
}

/** 槽位是否还没上架（空槽位 dishId 为 '0' 或空）。 */
function slotIsEmpty(slot: DishSlot) {
  return !slot.dishId || slot.dishId === '0'
}

/**
 * 上架/替换弹窗的候选菜：按槽位类型（主餐/配餐）筛已学会的菜。
 * 服务端 ReplaceDish 只接受已学会的菜；这里把「已经被其他槽位占用的菜」排掉，
 * 当前槽位自己的菜也不列（选它等于没换）。当前菜系排前面，然后按菜名排。
 */
const replaceCandidates = computed(() => {
  const slot = replaceSlot.value
  if (!slot) return []
  const wantType = Number(slot.slotType) === 1 ? '主餐' : '配餐'
  const usedByOthers = new Set(
    dishSlots.value
      .filter(item => item.slotId !== slot.slotId && !slotIsEmpty(item))
      .map(item => String(item.dishId)),
  )
  const currentCuisine = String(overview.value?.profile?.cuisineId || recipes.value?.cuisineId || '')
  const rows: Array<RecipeRow & { isCurrentCuisine: boolean }> = []
  for (const group of recipes.value?.groups || []) {
    for (const recipe of group.recipes || []) {
      if (!recipe.learned) continue
      if (recipe.dishType !== wantType) continue
      if (usedByOthers.has(String(recipe.dishId))) continue
      if (String(recipe.dishId) === String(slot.dishId)) continue
      rows.push({ ...recipe, isCurrentCuisine: String(recipe.cuisineId || group.cuisineId) === currentCuisine })
    }
  }
  return rows.sort((a, b) => Number(b.isCurrentCuisine) - Number(a.isCurrentCuisine)
    || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN'))
})

/** 打开上架/替换弹窗：没拉过菜谱就先拉一次（菜谱页和营业页共用 `recipes`）。 */
async function openReplaceDish(slot: DishSlot) {
  if (busy.value || slot.unlocked === false) return
  replaceSlot.value = slot
  replaceError.value = ''
  if (replaceLoading.value) return
  if (!recipes.value) {
    replaceLoading.value = true
    try {
      recipes.value = await request<RestaurantRecipesDto>('/api/restaurant/recipes')
    }
    catch (cause: any) {
      replaceError.value = cause?.message || '读取菜谱失败'
    }
    finally {
      replaceLoading.value = false
    }
  }
}

function closeReplaceDish() {
  if (replaceBusyDishId.value) return
  replaceSlot.value = null
  replaceError.value = ''
}

/** 确认上架/替换：ReplaceDish（slot_id + dish_id），成功后重拉当前页。 */
async function submitReplaceDish(recipe: RecipeRow) {
  const slot = replaceSlot.value
  const id = accountId.value
  const dishId = String(recipe?.dishId || '')
  if (!slot || !id || !dishId || busy.value || replaceBusyDishId.value) return
  replaceBusyDishId.value = dishId
  replaceError.value = ''
  try {
    await request('/api/restaurant/dish/replace', { method: 'post', body: { slotId: slot.slotId, dishId } })
    const action = slotIsEmpty(slot) ? '上架' : '替换为'
    toast.success(`已${action}「${recipe.name || dishId}」`)
    replaceSlot.value = null
    await load(true)
  }
  catch (cause: any) {
    replaceError.value = cause?.message || '上架失败'
  }
  finally {
    replaceBusyDishId.value = ''
  }
}

/** 现在能拿：待结算订单 + 未领离线的金币合计（真实值，数字都可核对）。 */
const nowGain = computed(() => {
  const offline = overview.value?.offlineSettlement
  const offlineCoin = offline && !offline.claimed ? Number(offline.coin || 0) : 0
  return { orders: readyOrders.value.length, offlineCoin, total: offlineCoin }
})

/** 待领工资 > 0 才算可领；后端按 GetEmploymentRecords.pending_rewards 判定，不是「有雇员即可领」。 */
const claimableWage = computed(() => Number(overview.value?.staffOverview?.unclaimedWage || 0))

/** 待办条数（只数真实能做的事，用于页头徽标）。 */
const todoCount = computed(() => {
  let count = 0
  if (readyOrders.value.length) count++
  if (overview.value?.offlineSettlement && !overview.value.offlineSettlement.claimed) count++
  if ((overview.value?.social?.trashes?.length || 0) > 0) count++
  if (claimableWage.value > 0) count++
  if (restockSlotCount.value > 0) count++
  return count
})

/** 在座订单按到点时间排序，已到点的排最前；行内给剩余时间（负值归零）。 */
const sortedOrders = computed(() => {
  const orders = [...(overview.value?.openOrders || [])]
  return orders.sort((a, b) => Number(a.checkoutAtMs || 0) - Number(b.checkoutAtMs || 0))
})
function orderRemainMs(order: OpenOrder) {
  return Number(order.checkoutAtMs || 0) - nowTick.value
}
function orderCountdown(order: OpenOrder) {
  const remain = orderRemainMs(order)
  return remain > 0 ? countdownText(remain) : '已到点'
}

/** 槽位卡上的菜品图：有图用图，没图回退首字。 */
function slotIconUrl(slot: DishSlot) {
  return slot.unlocked === false ? '' : dishIconUrl(slot.dishId)
}

/** 家具库存：后端已按 furnitureId 聚合（含各皮肤件数），这里只补类型名和主图标。 */
const furnitureStockRows = computed(() => (build.value?.inventory?.furnitures || []).map(item => ({
  ...item,
  count: Number(item.count || 0),
  iconSkinId: String(item.skins?.[0]?.skinId || ''),
})))

// 家具图鉴：一件家具一张卡，卡里展开**全部皮肤**（配置里每件最多 15 个，
// 早前只取 defaultSkins[0] 才是「图鉴图片显示不全」的原因）。
const catalogFurnitureRows = computed(() => {
  const owned = new Map<string, number>()
  for (const item of build.value?.inventory?.furnitures || []) {
    owned.set(String(item.furnitureId), Number(item.count || 0))
  }
  return (build.value?.catalog?.furniture || []).map(item => {
    const skins = (item.skins?.length ? item.skins : (item.defaultSkins || []).map(skinId => ({ skinId, score: 0, disabled: false })))
      .filter(skin => !skin.disabled)
    return {
      id: String(item.id),
      furnitureType: item.furnitureType || `家具 #${item.id}`,
      score: item.score ?? 0,
      owned: owned.get(String(item.id)) || 0,
      skins,
      mainSkinId: String(skins[0]?.skinId || ''),
    }
  })
})

/**
 * 家具类型上限条：服务端 map 的 key 是家具类型编号（1..11），名字从 decoTypeB 的
 * furnitureTypes 反查（"1" → 桌椅）。两边都缺时退回「类型 N」，不丢行。
 */
const furnitureTypeRows = computed(() => {
  const owned = build.value?.inventory?.ownedByType || {}
  const limit = build.value?.inventory?.limitByType || {}
  const nameByType = new Map<string, string>()
  for (const deco of build.value?.catalog?.decoTypeB || []) {
    for (const typeId of deco.furnitureTypes || []) {
      if (!nameByType.has(String(typeId))) nameByType.set(String(typeId), deco.name || '')
    }
  }
  const keys = new Set<string>([...Object.keys(owned), ...Object.keys(limit)])
  return [...keys].map((typeId) => {
    const ownedCount = Number(owned[typeId] || 0)
    const limitCount = Number(limit[typeId] || 0)
    return {
      typeId,
      name: nameByType.get(typeId) || `类型 ${typeId}`,
      owned: ownedCount,
      limit: limitCount,
      percent: limitCount > 0 ? Math.min(100, Math.round(ownedCount / limitCount * 100)) : 0,
      isNearLimit: limitCount > 0 && ownedCount >= limitCount * 0.9,
      isFull: limitCount > 0 && ownedCount >= limitCount,
    }
  }).sort((a, b) => Number(a.typeId) - Number(b.typeId))
})

/** 家具库存里接近/达到上限的类型（页内提示用）。 */
const furnitureTypeNearLimit = computed(() => furnitureTypeRows.value.filter(row => row.isNearLimit))

/** 图鉴卡片上「已有 x / y 款皮肤」：拿 inventory.skinIds 和该家具的皮肤表对齐。 */
const catalogFurnitureWithSkins = computed(() => {
  const ownedSkinIds = new Set<string>(build.value?.inventory?.skinIds || [])
  const ownedCountBySkin = new Map<string, number>()
  for (const item of build.value?.inventory?.furnitures || []) {
    for (const skin of item.skins || []) {
      ownedCountBySkin.set(`${item.furnitureId}:${skin.skinId}`, Number(skin.count || 0))
    }
  }
  return catalogFurnitureRows.value.map(item => ({
    ...item,
    ownedSkins: item.skins.filter(skin => ownedSkinIds.size ? ownedSkinIds.has(String(skin.skinId)) : ownedCountBySkin.has(`${item.id}:${skin.skinId}`)),
  }))
})

/** 雇员任期时间：proto 是 int64，毫秒直接给，秒要 ×1000；没值回 --。 */
function endAtText(value: string | number | null | undefined) {
  const num = Number(value || 0)
  if (!num) return '--'
  return timeText(num > 1e11 ? num : num * 1000)
}

/** 曝光阈值百分比：<=100 按百分数读，否则按秒数除以计划时长换算。 */
function exposeThresholdPercent(learner: HostLearner) {
  const raw = Number(learner.exposeThreshold || 0)
  if (!Number.isFinite(raw) || raw <= 0) return null
  if (raw <= 100) return Math.round(raw)
  const plan = Number(learner.planStudySec || 0)
  if (plan <= 0) return null
  return Math.round(raw / plan * 100)
}

/** 曝光阈值文案：百分比或秒数都能读，缺失回 --。 */
function exposeThresholdText(learner: HostLearner) {
  const percent = exposeThresholdPercent(learner)
  if (percent !== null) return `${percent}%`
  return learner.exposeThreshold ? `${learner.exposeThreshold} 秒` : '--'
}

/** 进度条宽度：我在学 / 别人在学我共用（归一到 0~100）。 */
function studyBarWidth(learnedSec: string | number | null | undefined, planSec: string | number | null | undefined) {
  return studyPercent(learnedSec, planSec)
}

/** 我派出去的偷学还剩多久到点（recallReadyAt 秒级时间戳，0 表示没有排期）。 */
function recallRemainMs(record: StudyDispatch) {
  const readyAt = Number(record.recallReadyAt || 0)
  if (!readyAt) return null
  const readyMs = readyAt > 1e11 ? readyAt : readyAt * 1000
  return Math.max(0, readyMs - nowTick.value)
}

/** 偷学剩多久：已到点 / 0 都显示「已到点」，否则 h 小时 m 分。 */
/** 偷学结束原因文案（StudyEndReason 枚举，0 表示没结束）。 */
function studyEndReasonText(reason?: number) {
  switch (Number(reason || 0)) {
    case 1: return '到期未召回'
    case 2: return '熟练度学满'
    case 3: return '已召回'
    case 4: return '菜系变更'
    case 5: return '被清退'
    case 6: return '研发完成'
    case 7: return '主动放弃'
    case 8: return '被曝光'
    default: return '已结束'
  }
}

/**
 * 这条偷学算不算「已经学过」：还能召回的一律不算结束（哪怕快照里 state 给了 DONE），
 * 其余按 state=SETTLED/DONE 或 endReason>0 判定。state 枚举语义没完全逆出来，
 * 所以宁可把它留在「我在学」里，也不要误塞进历史。
 */
function isStudyFinished(record: StudyDispatch) {
  if (!record) return false
  if (record.canRecall) return false
  const state = Number(record.state || 0)
  if (state === 3 || state === 2) return true
  return Number(record.endReason || 0) > 0
}

/** 我在学：还没结束的派遣（含已到点待召回的）。 */
const activeDispatches = computed(() => (study.value?.dispatches || []).filter(record => !isStudyFinished(record)))

/** 已经学过：已结算 / 已中断的历史派遣。 */
const finishedDispatches = computed(() => (study.value?.dispatches || []).filter(record => isStudyFinished(record)))

/** 行动带副文用：已到点的那几条里最长等了多久（毫秒）；没排期的时间戳按 0 处理。 */
const studyDueWaitMs = computed(() => {
  const now = nowTick.value
  let longest = 0
  for (const record of activeDispatches.value) {
    if (!record.canRecall) continue
    const readyAt = Number(record.recallReadyAt || 0)
    if (!readyAt) continue
    const readyMs = readyAt > 1e11 ? readyAt : readyAt * 1000
    longest = Math.max(longest, now - readyMs)
  }
  return longest
})

/**
 * 行动带副文：主指标是「到点可召回」，这里只说最早那条等了多久。
 * 时间窗是偷学唯一会过期的东西，等多久比「有几条」更该被看见。
 */
const studyDueHint = computed(() => {
  if (!Number(study.value?.recallingCount || 0)) return '没有到点的，先看想学哪道'
  const wait = studyDueWaitMs.value
  if (wait < 60 * 1000) return '刚到点，可以召回了'
  return `最早一条已等 ${durText(wait)}`
})

/** 行动带「去派学」：把派学面板滚进视口，不做别的动作（不自动选好友，避免误扣费）。 */
const dispatchPanelRef = ref<HTMLElement | null>(null)
function focusDispatchPanel() {
  dispatchPanelRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/** 当前菜系（服务端当前选中的菜系 id）：研发只在当前菜系里开放。 */
const currentCuisineId = computed(() => String(overview.value?.profile?.cuisineId || recipes.value?.cuisineId || ''))

/** 是否正在研发中：state=4 或带 research_progress 都算。 */
function isResearching(recipe: RecipeRow) {
  return !!recipe.research || !!recipe.researching || Number(recipe.state) === 4
}

/** 菜谱总览：后端按配置铺满 8 菜系 450 道，owned/learned 都在行上。 */
const recipeStats = computed(() => {
  const groups = recipes.value?.groups || []
  const all = groups.flatMap(group => group.recipes)
  return {
    total: recipes.value?.dishTotal || all.length,
    groups: groups.length,
    learned: all.filter(row => row.learned).length,
    owned: all.filter(row => row.hasProgress !== false).length,
    researching: all.filter(row => isResearching(row)).length,
    canResearch: all.filter(row => canResearch(row)).length,
  }
})

/**
 * 菜谱：左菜系导航 + 右单菜系表格。
 * 450 道全铺会很长，改成一次只渲染当前菜系（每系 40–60 道，不用虚拟滚动也不会卡）。
 */
const selectedCuisineId = ref('')
const recipeFilter = ref<'all' | 'can' | 'researching' | 'learned' | 'locked'>('all')
const recipeQuery = ref('')
const RECIPE_FILTERS: Array<{ key: 'all' | 'can' | 'researching' | 'learned' | 'locked', label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'can', label: '可研发' },
  { key: 'researching', label: '研发中' },
  { key: 'learned', label: '已学会' },
  { key: 'locked', label: '未解锁' },
]

/** 进入菜谱页默认落在当前菜系；菜系列表变了也保证选中的那项还在。 */
function resetRecipeGroups() {
  const groups = recipes.value?.groups || []
  if (!groups.length) {
    selectedCuisineId.value = ''
    return
  }
  const keep = groups.find(group => String(group.cuisineId) === selectedCuisineId.value)
  const current = keep || groups.find(group => group.isCurrent) || groups[0]
  if (current) selectedCuisineId.value = String(current.cuisineId)
}

/** 左侧菜系导航：每组给出已学会 / 总道数。 */
const recipeCuisineRows = computed(() => (recipes.value?.groups || []).map(group => {
  const rows = group.recipes || []
  return {
    cuisineId: String(group.cuisineId),
    name: group.name || `菜系 ${group.cuisineId}`,
    isCurrent: !!group.isCurrent,
    learned: rows.filter(row => row.learned).length,
    total: rows.length,
  }
}))

const recipeCurrentGroup = computed(() => {
  const groups = recipes.value?.groups || []
  return groups.find(group => String(group.cuisineId) === selectedCuisineId.value) || null
})

/** 行筛选：关键词（菜名）+ 状态页签。两个条件叠加。 */
function recipeMatchesFilter(recipe: RecipeRow, filter: string) {
  if (filter === 'can') return canResearch(recipe)
  if (filter === 'researching') return isResearching(recipe)
  if (filter === 'learned') return recipe.learned
  if (filter === 'locked') return recipe.hasProgress === false
  return true
}

const recipeRows = computed(() => {
  const group = recipeCurrentGroup.value
  if (!group) return []
  const query = recipeQuery.value.trim().toLowerCase()
  return (group.recipes || []).filter((recipe) => {
    if (!recipeMatchesFilter(recipe, recipeFilter.value)) return false
    if (!query) return true
    return String(recipe.name || '').toLowerCase().includes(query)
  })
})

const recipeFilterActive = computed(() => recipeFilter.value !== 'all' || !!recipeQuery.value.trim())

function clearRecipeFilters() {
  recipeFilter.value = 'all'
  recipeQuery.value = ''
}

/** 研发确认：研发会按配方扣食材，先确认再发。自动化页直接传菜进来（不走确认弹窗）。 */
const researchTarget = ref<RecipeRow | null>(null)
function openResearch(recipe: RecipeRow) {
  if (busy.value || !canResearch(recipe)) return
  researchTarget.value = recipe
}
function confirmResearch(recipe?: RecipeRow) {
  const target = recipe || researchTarget.value
  researchTarget.value = null
  if (target) void startRecipeResearch(target)
}

/** 菜谱状态 → 药丸色调（赤陶留给「现在就该研发」，不是一律上色）。 */
function recipePillTone(recipe: RecipeRow) {
  if (isResearching(recipe)) return 'is-warn'
  if (recipe.learned) return 'is-brand'
  if (recipe.hasProgress === false) return 'is-line'
  if (canResearch(recipe)) return 'is-accent'
  return ''
}

/** 当前筛选档位的中文名（空态提示与表格标题共用）。 */
const recipeFilterLabel = computed(() => RECIPE_FILTERS.find(item => item.key === recipeFilter.value)?.label || '全部')

// ==================== 日常自动化开关 ====================
// 开关和巡查间隔都存在账号 settings.automation 里（跟设置页同一份），这里读写的是同一批键。
const RESTAURANT_AUTOMATION_SWITCH_KEYS = [
  'restaurant_auto_claim_offline',
  'restaurant_auto_seat_customers',
  'restaurant_auto_process_orders',
  'restaurant_auto_restock',
  'restaurant_auto_clean_trash',
  'restaurant_auto_claim_wage',
  'restaurant_auto_research',
  'restaurant_auto_list_dish',
  // 偷学四开关（真实经济/社交动作，默认全关）
  'restaurant_auto_study_recall',
  'restaurant_auto_study_tuition',
  'restaurant_auto_study_expose',
  'restaurant_auto_study_dispatch',
  // 任务（餐厅自己的场景 global_scene_id=3）：成长链 500001+ / 每日 600001+，默认开
  'restaurant_auto_task_growth',
  'restaurant_auto_task_daily',
] as const
/** 这几个开关默认 true，配置里缺键时要按 true 处理，不能当 false 覆盖掉。 */
const AUTOMATION_DEFAULT_TRUE = new Set<string>(['restaurant_auto_task_growth', 'restaurant_auto_task_daily'])
const RESTAURANT_CHECK_NUMBER_KEYS = ['restaurant_check_minutes', 'restaurant_check_max_minutes'] as const
/**
 * 自动补货阈值百分比（0–99，默认 0）。
 * 口径与后端 `core/src/config/restaurant-automation.ts` 的 `isRestockNeeded` 一致：
 *   0 = 不满就补（旧行为）；N = 剩余/容量×100 ≤ N 才补，且仍补满到容量。
 * 前端只做输入约束（整数 0–99），不自己截断成别的语义；服务端还会再夹一次。
 */
const RESTOCK_THRESHOLD_KEY = 'restaurant_restock_threshold_percent'
const RESTOCK_THRESHOLD_MIN = 0
const RESTOCK_THRESHOLD_MAX = 99

const autoSettings = ref<Record<string, any>>({})
const autoSettingsSaved = ref<Record<string, any>>({})
const autoSettingsLoading = ref(false)
const autoSettingsLoaded = ref(false)
const autoSettingsSaving = ref(false)
const autoSettingsError = ref('')

const autoDirty = computed(() => RESTAURANT_AUTOMATION_SWITCH_KEYS.some(
  key => (autoSettings.value[key] === true) !== (autoSettingsSaved.value[key] === true),
) || RESTAURANT_CHECK_NUMBER_KEYS.some(
  key => Number(autoSettings.value[key]) !== Number(autoSettingsSaved.value[key]),
)
  || Number(autoSettings.value[RESTOCK_THRESHOLD_KEY] ?? 0) !== Number(autoSettingsSaved.value[RESTOCK_THRESHOLD_KEY] ?? 0),
)

/** 把 9 个布尔开关 + 2 个巡查间隔分钟数 + 1 个补货阈值从账号配置里摘出来，缺省值跟后端一致（10 / 20 / 0）。 */
function pickRestaurantAutomation(source: Record<string, any> | null | undefined) {
  const picked: Record<string, any> = {}
  for (const key of RESTAURANT_AUTOMATION_SWITCH_KEYS) {
    const raw = source?.[key]
    picked[key] = raw === undefined ? AUTOMATION_DEFAULT_TRUE.has(key) : raw === true
  }
  const min = Math.round(Number(source?.restaurant_check_minutes))
  picked.restaurant_check_minutes = Number.isFinite(min) && min > 0 ? Math.min(60, Math.max(1, min)) : 10
  const max = Math.round(Number(source?.restaurant_check_max_minutes))
  picked.restaurant_check_max_minutes = Number.isFinite(max) && max > 0
    ? Math.min(60, Math.max(picked.restaurant_check_minutes, max))
    : Math.max(picked.restaurant_check_minutes, 20)
  picked[RESTOCK_THRESHOLD_KEY] = clampRestockThreshold(source?.[RESTOCK_THRESHOLD_KEY])
  return picked
}

/** 补货阈值：只收 0–99 整数；缺键 / 非法值按 0（= 不满就补，与后端默认一致）。 */
function clampRestockThreshold(value: unknown): number {
  const number = Math.round(Number(value))
  if (!Number.isFinite(number) || number <= RESTOCK_THRESHOLD_MIN) return RESTOCK_THRESHOLD_MIN
  return Math.min(RESTOCK_THRESHOLD_MAX, number)
}

/** 只改本地草稿，点「保存」才落盘（跟设置页的手动保存一致）。 */
/**
 * 自动化分组的静态文案：每组对应账号 settings.automation 里的键。
 * 每行写清「检测：…」——检测不满足后端就不发包，也不会刷日志。
 */
const AUTO_SWITCH_GROUPS: Array<{
  key: string
  title: string
  desc: string
  note?: string
  items: Array<{ key: string, label: string, hint: string }>
}> = [
  {
    key: 'orders',
    title: '订单与补货',
    desc: '收益与库存相关，默认开',
    items: [
      { key: 'restaurant_auto_seat_customers', label: '自动招待顾客', hint: '有空闲桌椅且未达在场顾客上限，上报落座订单' },
      { key: 'restaurant_auto_process_orders', label: '自动结算订单', hint: '到点订单数大于 0' },
      { key: 'restaurant_auto_claim_offline', label: '自动领离线收益', hint: '存在未领的离线结算' },
      { key: 'restaurant_auto_restock', label: '自动补货', hint: '已解锁、已上架，且库存百分比 ≤ 补货阈值（阈值 0 = 不满就补）的槽位' },
      { key: 'restaurant_auto_clean_trash', label: '自动清垃圾', hint: '垃圾数量大于 0' },
      { key: 'restaurant_auto_research', label: '自动研发新菜', hint: '没有菜品在研发中且可研发数量大于 0（按配方扣美食金币；要求先试配时自动揭示配方并试配）' },
      { key: 'restaurant_auto_list_dish', label: '自动上架新菜', hint: '已学会但未上架的菜：优先补同类型空槽位，没空位时只替换更弱的菜' },
    ],
  },
  {
    key: 'wage',
    title: '工资',
    desc: '不领工资会导致雇员无法调岗',
    items: [
      { key: 'restaurant_auto_claim_wage', label: '自动领工资', hint: '在岗雇员大于 0 且待领工资大于 0' },
    ],
  },
  {
    key: 'study',
    title: '偷学',
    desc: '学费是真实支出，默认全关。开了会多读两个接口',
    note: '涉及金币支出',
    items: [
      { key: 'restaurant_auto_study_recall', label: '自动召回', hint: '有已到点或已学满的派遣' },
      { key: 'restaurant_auto_study_tuition', label: '自动交学费', hint: '待交学费数量大于 0' },
      { key: 'restaurant_auto_study_expose', label: '自动曝光', hint: '对方学习进度达到曝光阈值' },
      { key: 'restaurant_auto_study_dispatch', label: '自动派学', hint: '当前没有进行中的派遣，且好友列表有可学菜' },
    ],
  },
  {
    key: 'task',
    title: '任务',
    desc: '餐厅场景的成长任务与每日任务，默认开；进度与手动领取见「我的任务」',
    items: [
      { key: 'restaurant_auto_task_growth', label: '自动领成长任务', hint: '成长任务有可领取奖励' },
      { key: 'restaurant_auto_task_daily', label: '自动领每日任务', hint: '每日任务有可领取奖励' },
    ],
  },
]

/** 已开启的开关数 / 总开关数（页头「已开 x / 11」）。 */
const autoEnabledCount = computed(() => RESTAURANT_AUTOMATION_SWITCH_KEYS.filter(key => autoSettings.value[key] === true).length)
const autoSwitchTotal = RESTAURANT_AUTOMATION_SWITCH_KEYS.length

/** 未保存的改动项（草稿 vs 已保存），保存条上要写清改了哪几项。 */
const autoChangedItems = computed(() => {
  if (!autoDirty.value) return []
  const labels: string[] = []
  for (const group of AUTO_SWITCH_GROUPS) {
    for (const item of group.items) {
      if ((autoSettings.value[item.key] === true) !== (autoSettingsSaved.value[item.key] === true))
        labels.push(item.label)
    }
  }
  if (Number(autoSettings.value.restaurant_check_minutes) !== Number(autoSettingsSaved.value.restaurant_check_minutes)
    || Number(autoSettings.value.restaurant_check_max_minutes) !== Number(autoSettingsSaved.value.restaurant_check_max_minutes))
    labels.push('巡查间隔')
  if (Number(autoSettings.value[RESTOCK_THRESHOLD_KEY] ?? 0) !== Number(autoSettingsSaved.value[RESTOCK_THRESHOLD_KEY] ?? 0))
    labels.push('补货阈值')
  return labels
})

/** 开关只改本地草稿，保存条出现后再点「保存」才发请求。 */
function setAutoSwitch(key: string, value: boolean | undefined) {
  autoSettings.value = { ...autoSettings.value, [key]: value === true }
}

/** 巡查间隔分钟数：只收 1–60 整数；清空时存空串，保存时由 pickRestaurantAutomation 兜回默认值。 */
function updateAutoNumber(key: string, value: string | number | null | undefined) {
  let next: number | '' = ''
  if (value !== '' && value !== null && value !== undefined) {
    const num = Number(value)
    if (Number.isFinite(num)) next = Math.min(60, Math.max(1, Math.round(num)))
  }
  autoSettings.value = { ...autoSettings.value, [key]: next }
}

function resetAutoSettings() {
  autoSettings.value = { ...autoSettingsSaved.value }
}

/**
 * 补货阈值输入：只收 0–99 整数，空值存空串（保存时由 pickRestaurantAutomation 兜回 0）。
 * 不做「小数四舍五入以外」的自定义解释——口径只由后端 isRestockNeeded 决定。
 */
function updateRestockThreshold(value: string | number | null | undefined) {
  let next: number | '' = ''
  if (value !== '' && value !== null && value !== undefined) {
    const num = Number(value)
    if (Number.isFinite(num)) next = clampRestockThreshold(num)
  }
  autoSettings.value = { ...autoSettings.value, [RESTOCK_THRESHOLD_KEY]: next }
}

/** 已保存的补货阈值（自动补货实际用的那个；草稿未保存时不参与判定预览）。 */
const savedRestockThreshold = computed(() => clampRestockThreshold(autoSettingsSaved.value[RESTOCK_THRESHOLD_KEY]))

/** 按已保存阈值算出的「这一轮自动补货会补几个槽位」，口径同后端 isRestockNeeded。 */
const autoRestockDueCount = computed(() => dishSlots.value.filter(slot => slotRestockDue(slot, savedRestockThreshold.value)).length)

/** 自动化分区用的快照（可研发清单）：进页 / 保存开关 / 研发成功后都重拉一次。 */
async function refreshAutomationResearchable() {
  if (!accountId.value) return
  try {
    const data = await request<RestaurantAutomationDto>('/api/restaurant/automation/researchable')
    if (data) automation.value = data
  }
  catch {
    // 快照拉失败不打断自动化页：清单区会退化成空提示，不影响开关操作
  }
}

/**
 * 餐厅任务快照（global_scene_id=3 那一套：成长链 500001+、每日 600001–600003）。
 * 数据源是 /api/restaurant/tasks。账号离线时接口会回 ok:false，这时保持 null，
 * 卡片上只显示开关、不显示进度条，不要伪造 0/0。
 * 注意这不是农场的「我的任务」——农场主线（如 101046 等级提升至138级）不会出现在这里。
 */
interface RestaurantTasksDto {
  growth: Array<{ id: number, desc: string, progress: number, totalProgress: number, isClaimed: boolean, isUnlocked: boolean, canClaim: boolean, rewards: Array<{ id: number, count: number }> }>
  daily: Array<{ id: number, desc: string, progress: number, totalProgress: number, isClaimed: boolean, isUnlocked: boolean, canClaim: boolean, rewards: Array<{ id: number, count: number }> }>
  currentTask: any
  claimable: any[]
  doneToday: boolean
  completedDailyCount: number
  totalDailyCount: number
  rawTaskTypes: number[]
  total: number
}

const restaurantTasks = ref<RestaurantTasksDto | null>(null)
const restaurantTasksLoading = ref(false)
const restaurantTasksError = ref('')
const restaurantTaskClaiming = ref(false)
const restaurantTaskNotice = ref('')

const growthTasks = computed(() => restaurantTasks.value?.growth || [])
const dailyTasks = computed(() => restaurantTasks.value?.daily || [])
const claimableTasks = computed(() => restaurantTasks.value?.claimable || [])
const dailyClaimableCount = computed(() => dailyTasks.value.filter(task => task.canClaim).length)

async function loadTaskProgress() {
  if (!accountId.value) {
    restaurantTasks.value = null
    return
  }
  if (restaurantTasksLoading.value) return
  restaurantTasksLoading.value = true
  restaurantTasksError.value = ''
  try {
    restaurantTasks.value = await request<RestaurantTasksDto>('/api/restaurant/tasks')
  }
  catch (cause: any) {
    // 账号离线 / 握手期间接口抖动：保留上一次的快照，别把界面刷成空白
    restaurantTasksError.value = cause?.message || '读取餐厅任务失败'
  }
  finally {
    restaurantTasksLoading.value = false
  }
}

/** 手动一键领取：force 绕过开关，手点即意图。 */
async function claimRestaurantTasks() {
  if (!accountId.value || restaurantTaskClaiming.value) return
  restaurantTaskClaiming.value = true
  restaurantTaskNotice.value = ''
  try {
    const result = await request<{ growth: number, daily: number, skipped: boolean }>(
      '/api/restaurant/tasks/claim', { method: 'post', body: {} },
    )
    const count = (Number(result?.growth) || 0) + (Number(result?.daily) || 0)
    restaurantTaskNotice.value = count > 0
      ? `已领取 ${count} 项（成长 ${result.growth} / 每日 ${result.daily}）`
      : '暂无可领取的餐厅任务'
    await loadTaskProgress()
  }
  catch (cause: any) {
    restaurantTaskNotice.value = cause?.message || '领取失败'
  }
  finally {
    restaurantTaskClaiming.value = false
  }
}

/** 任务状态文案：跟牧场任务页保持同一套说法。 */
function taskStatusText(task: any): string {
  if (task?.isClaimed) return '已领取'
  if (task?.canClaim) return '待领取'
  if (!task?.isUnlocked) return '未解锁'
  return `进度：${Number(task?.progress) || 0}/${Number(task?.totalProgress) || 0}`
}

/** 进度条百分比；总数缺失时按 0 处理，别除出 NaN。 */
function taskPercent(task: any): number {
  const total = Math.max(0, Number(task?.totalProgress) || 0)
  if (total <= 0) return 0
  const current = Math.max(0, Number(task?.progress) || 0)
  return Math.min(100, Math.round((current / total) * 100))
}

async function loadAutoSettings() {
  const id = accountId.value
  if (!id || autoSettingsLoading.value) return
  autoSettingsLoading.value = true
  autoSettingsError.value = ''
  // 任务进度跟开关并行拉，离线时自己吞掉错误，不拖累开关读取
  void loadTaskProgress()
  try {
    const { data } = await api.get('/api/settings', { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
    if (!data?.ok) throw new Error(data?.error || '读取自动化开关失败')
    const picked = pickRestaurantAutomation(data.data?.automation)
    autoSettings.value = picked
    autoSettingsSaved.value = { ...picked }
    autoSettingsLoaded.value = true
  }
  catch (cause: any) {
    autoSettingsError.value = cause?.message || '读取自动化开关失败'
  }
  finally {
    autoSettingsLoading.value = false
  }
}

async function saveAutoSettings() {
  const id = accountId.value
  if (!id || autoSettingsSaving.value || !autoDirty.value) return
  autoSettingsSaving.value = true
  autoSettingsError.value = ''
  try {
    const automation = pickRestaurantAutomation(autoSettings.value)
    const { data } = await api.post('/api/settings/save', { automation }, {
      headers: { 'x-account-id': id },
      skipErrorToast: true,
      timeout: 15000,
    } as any)
    if (!data?.ok && !data?.saved) throw new Error(data?.error || '保存自动化开关失败')
    autoSettingsSaved.value = { ...automation }
    // 草稿同步归一化后的值：空输入 / 小数 / 越界值保存时会被兜回合法值，
    // 不同步草稿的话 autoDirty 会一直为 true，保存条不消失。
    autoSettings.value = { ...automation }
    toast.success('自动化开关已保存')
    // 保存后重拉一次快照：自动研发开关会影响可研发清单的读取
    refreshAutomationResearchable()
  }
  catch (cause: any) {
    autoSettingsError.value = cause?.message || '保存自动化开关失败'
  }
  finally {
    autoSettingsSaving.value = false
  }
}

function timeText(ms: number | string | null | undefined) {
  const value = Number(ms || 0)
  if (!value) return '--'
  const date = new Date(value)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
function durText(ms: number | string | null | undefined) {
  const total = Math.floor(Number(ms || 0) / 1000)
  if (!total) return '--'
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  return h ? `${h} 小时 ${m} 分` : `${m} 分`
}

/**
 * 紧凑时长：两列并排时「3 小时 19 分」这类中文时长会把进度副文案挤到折行，
 * 换成 3h19m / 42m 的写法（偷学页两列表专用，其它地方继续用 durText）。
 */
function durShortText(ms: number | string | null | undefined) {
  const total = Math.floor(Number(ms || 0) / 1000)
  if (!total) return '--'
  const d = Math.floor(total / 86400)
  const h = Math.floor((total % 86400) / 3600)
  const m = Math.floor((total % 3600) / 60)
  const parts = [d ? `${d}d` : '', h ? `${h}h` : '', m ? `${m}m` : '']
  return parts.filter(Boolean).join('') || `${Math.floor(total)}s`
}

/** 我在学 · 剩余时间的紧凑写法（已到点保持中文，避免和时长混看）。 */
function recallRemainShortText(record: StudyDispatch) {
  const remain = recallRemainMs(record)
  if (remain === null) return record.canRecall ? '已到点' : '--'
  if (remain <= 0) return '已到点'
  return durShortText(remain)
}

/** 短倒计时：mm:ss / hh:mm:ss。负值归零（已到点）。 */
function countdownText(ms: number | string | null | undefined) {
  let sec = Math.ceil(Number(ms || 0) / 1000)
  if (!Number.isFinite(sec) || sec < 0) sec = 0
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

async function request<T>(path: string, options: { method?: 'get' | 'post', body?: any, timeout?: number } = {}): Promise<T> {
  const id = accountId.value
  const config = { headers: { 'x-account-id': id }, skipErrorToast: true } as any
  if (options.timeout) config.timeout = options.timeout
  // 餐厅读要切场景 + 排队，axios 默认 10s 会先于后端超时；与后端 50s 预算对齐并留传输余量。
  else if (options.method !== 'post' && path.startsWith('/api/restaurant')) config.timeout = 55000
  const response = options.method === 'post'
    ? await api.post(path, options.body || {}, config)
    : await api.get(path, config)
  if (!response.data?.ok)
    throw new Error(response.data?.error || '请求失败')
  return response.data.data as T
}

async function load(force = false) {
  const id = accountId.value
  if (!id) {
    // 账号切走也算一次新世代：旧响应不能回填，loading 不能一直转圈。
    ++loadSequence
    owner = ''
    overview.value = null
    error.value = ''
    loading.value = false
    return
  }
  if (owner !== id) {
    owner = id
    ++loadSequence
    loading.value = false
    force = true
  }
  // 同一账号的重复读取合并，避免多次切场景排队；在途操作期间也不抢队列。
  if (busy.value || loading.value) return
  const version = ++loadSequence
  loading.value = true
  error.value = ''
  try {
    // 后端排队预算 30s + 场景读写/恢复余量，前端留够时间再把超时翻译成可读提示。
    const data = await request<RestaurantActivityDto>('/api/restaurant', { timeout: 55000 })
    if (!current(id, version)) return
    overview.value = data
    lastAutoRefreshAt.value = Date.now()
    if (force) {
      recipes.value = null
      staff.value = null
      build.value = null
      automation.value = null
      study.value = null
      mall.value = null
      activities.value = null
      restaurantTasks.value = null
    }
    await loadTab(version)
  }
  catch (cause: any) {
    if (current(id, version)) {
      overview.value = null
      error.value = cause?.code === 'ECONNABORTED'
        ? '餐厅数据读取超时，请稍后重试'
        : cause?.message || '读取餐厅失败'
    }
  }
  finally {
    if (ownsRequest(id, version)) loading.value = false
  }
}

async function loadTab(version = loadSequence) {
  if (!overview.value?.created) return
  try {
    if (activeTab.value === 'recipes' && !recipes.value) {
      recipes.value = await request<RestaurantRecipesDto>('/api/restaurant/recipes')
      // 菜谱按菜系折叠，进来只展开当前菜系
      resetRecipeGroups()
    }
    else if (activeTab.value === 'staff' && !staff.value)
      staff.value = await request<RestaurantStaffDto>('/api/restaurant/staff')
    else if (activeTab.value === 'build' && !build.value) {
      build.value = await request<RestaurantBuildDto>('/api/restaurant/build')
      resetLayoutDraft()
    }
    else if (activeTab.value === 'mall' && !mall.value)
      mall.value = await request<RestaurantMallDto>('/api/restaurant/mall')
    else if (activeTab.value === 'tasks') {
      if (!restaurantTasks.value) await loadTaskProgress()
      if (!activities.value) await loadActivities(version)
    }
    else if (activeTab.value === 'auto' && !automation.value)
      automation.value = await request<RestaurantAutomationDto>('/api/restaurant/automation/researchable')
  }
  catch (cause: any) {
    if (version === loadSequence)
      toast.error(cause?.message || '读取子页失败')
  }
  if (activeTab.value === 'auto' && !autoSettingsLoaded.value)
    void loadAutoSettings()
  // 偷学页要列好友：进页就拉，别让用户先点一次「去偷学」才看得到人
  if (activeTab.value === 'study' && !studyFriends.value.length && !studyFriendsLoading.value)
    void loadStudyFriends()
  // 好友页：进页拉一次对方餐厅快照（后端 60 秒缓存，来回切页不会重复打协议）
  if (activeTab.value === 'friends' && !friends.value.length && !friendsLoading.value)
    void loadFriends()
  // 概览要摘要、偷学页要明细、自动化页要计数：三处都读同一份偷学快照
  if (activeTab.value === 'overview' || activeTab.value === 'study' || activeTab.value === 'auto')
    await loadStudy(version)
}

/** 偷学状态：概览页与自动化页都要看，进页就拉一次。 */
async function loadStudy(version = loadSequence) {
  if (!overview.value?.created) return
  try {
    const data = await request<RestaurantStudyDto>('/api/restaurant/study')
    if (version === loadSequence) study.value = data
  }
  catch {
    // 偷学读失败不影响主面板，静默降级
    if (version === loadSequence) study.value = null
  }
}

/**
 * 手动派学（「去偷学」）：选好友 → 拉对方餐厅里我能学的菜 → 派学。
 *
 * 好友来自 /api/friends/cache（只读 Worker 内存缓存，不打游戏协议），
 * 候选来自 GetStudyCandidates（切餐厅场景 + 一次 RPC），派学走 DispatchStudy。
 */
const studyFriends = ref<StudyFriend[]>([])
const studyFriendsLoading = ref(false)
const studyFriendsError = ref('')
const studyHostGid = ref('')
const studyHostType = ref(0)
const studyCandidates = ref<StudyCandidate[]>([])
const studyCandidatesLoading = ref(false)
const studyCandidatesError = ref('')

async function fetchStudyFriends(path: string) {
  const list = await request<StudyFriend[]>(path)
  return (Array.isArray(list) ? list : []).filter(item => Number(item?.gid) > 0)
}

/**
 * 好友列表：农场好友缓存 + 餐厅好友（含 NPC/BOT，hostType=1）。
 *
 * 农场好友缓存里没有餐厅 NPC（阿芹/小汤等），而它们游戏内确实开了餐厅且可派学；
 * 合并 /api/restaurant/friends 中有餐厅的条目并按 gid 去重，优先带 hostType 的餐厅来源。
 */
async function loadStudyFriends(forceSync = false) {
  if (studyFriendsLoading.value) return
  studyFriendsLoading.value = true
  studyFriendsError.value = ''
  try {
    let rows = forceSync ? [] : await fetchStudyFriends('/api/friends/cache')
    if (!rows.length)
      rows = await fetchStudyFriends('/api/friends?forceSync=true')
    const byGid = new Map<string, StudyFriend>()
    for (const item of rows) byGid.set(String(item.gid), { ...item, hostType: 0 })
    try {
      const restaurantFriends = await request<{ friends: RestaurantFriend[] }>(
        `/api/restaurant/friends${forceSync ? '?force=1' : ''}`,
      )
      for (const item of (Array.isArray(restaurantFriends?.friends) ? restaurantFriends.friends : [])) {
        if (!item?.restaurant || Number(item.gid) <= 0) continue
        byGid.set(String(item.gid), {
          gid: item.gid,
          name: item.name,
          avatarUrl: item.avatar,
          hostType: Number(item.hostType) || 0,
          source: item.source,
        })
      }
    }
    catch { /* 餐厅好友拉失败时仍保留农场好友 */ }
    studyFriends.value = [...byGid.values()]
    if (!studyFriends.value.length)
      studyFriendsError.value = '好友列表为空：先去「好友」页同步一次，或稍后再试'
  }
  catch (cause: any) {
    studyFriendsError.value = cause?.message || '好友列表读取失败，点「刷新好友」重试'
  }
  finally {
    studyFriendsLoading.value = false
  }
}

/** 把 host gid 翻成好友名字（在学的记录只回 gid，显示名字更好认）。 */
function friendNameOf(gid: string) {
  const hit = studyFriends.value.find(item => String(item.gid) === String(gid))
  return hit?.name || ''
}

/** 好友页一张卡：好友 + 他餐厅的快照（没开餐厅就是 null + 原因）。 */
interface RestaurantFriend {
  gid: string
  name: string
  avatar: string
  level: string
  hostType: number
  source?: string
  restaurant: {
    name: string
    level: string
    cuisineId: string
    cuisineName: string
    buildLevel: string
    buildScore: string
    dishCount: number
    unlockedSlots: number
    totalSlots: number
    trashCount: number
    learnerCount: number
    staffCount: number
    sellOutAtMs: string
    coin: string
  } | null
  unavailableReason: string
}

const friends = ref<RestaurantFriend[]>([])
const friendsLoading = ref(false)
const friendsError = ref('')
const friendsCachedAt = ref(0)

/**
 * 好友餐厅一览：一次拉全部好友（后端串行打 GetRestaurantVisitorView，60 秒缓存）。
 * 大部分好友根本没开餐厅，那是常态 —— 只在卡上标原因，不当错误弹。
 */
async function loadFriends(force = false) {
  if (friendsLoading.value) return
  friendsLoading.value = true
  friendsError.value = ''
  try {
    const data = await request<{ friends: RestaurantFriend[], fetchedAt: number }>(
      `/api/restaurant/friends${force ? '?force=1' : ''}`,
    )
    friends.value = Array.isArray(data?.friends) ? data.friends : []
    friendsCachedAt.value = Number(data?.fetchedAt) || Date.now()
    if (!friends.value.length)
      friendsError.value = '没有好友数据：先去「好友」页同步一次好友列表'
  }
  catch (cause: any) {
    friendsError.value = cause?.message || '好友餐厅读取失败，点「刷新」重试'
  }
  finally {
    friendsLoading.value = false
  }
}

const friendsWithStore = computed(() => friends.value.filter(item => !!item.restaurant))
const friendsWithoutStore = computed(() => friends.value.filter(item => !item.restaurant))

/** 从好友页直接去偷学：把这位好友设成当前偷学目标（带上 NPC 的 hostType）。 */
function studyAt(friend: RestaurantFriend) {
  void pickStudyHost(friend.gid, friend.hostType)
  goSection('study')
}

async function pickStudyHost(gid: number | string, hostType: number = 0) {
  const key = String(gid || '').trim()
  if (!key) return
  studyHostGid.value = key
  studyHostType.value = Number(hostType) || 0
  studyCandidates.value = []
  studyCandidatesLoading.value = true
  studyCandidatesError.value = ''
  try {
    const data = await request<{ candidates: StudyCandidate[] }>(
      '/api/restaurant/study/candidates',
      { method: 'post', body: { hostGid: key, hostType: studyHostType.value } },
    )
    studyCandidates.value = Array.isArray(data?.candidates) ? data.candidates : []
  }
  catch (cause: any) {
    studyCandidatesError.value = cause?.message || '读取候选失败'
  }
  finally {
    studyCandidatesLoading.value = false
  }
}

/** 曝光二次确认：曝光会中断对方学习且每天有次数上限，先看清对象与进度再发。 */
const exposeTarget = ref<HostLearner | null>(null)
function openExposeConfirm(learner: HostLearner) {
  if (busy.value || !learner.canExpose) return
  exposeTarget.value = learner
}
function confirmExpose() {
  const target = exposeTarget.value
  exposeTarget.value = null
  if (!target) return
  void runAction(
    '/api/restaurant/study/expose',
    { hostGid: target.hostGid, learnerGid: target.learnerGid, dispatchId: target.dispatchId },
    `已曝光「${target.learnerName || target.learnerGid}」`,
  )
}

/** 派学二次确认：学费是真实支出，点开弹窗先看清学费上限与时长再发。 */
const studyTarget = ref<StudyCandidate | null>(null)
function openStudyConfirm(candidate: StudyCandidate) {
  if (busy.value) return
  studyTarget.value = candidate
}
function confirmStudyDispatch() {
  const target = studyTarget.value
  studyTarget.value = null
  if (target) void submitStudyDispatch(target)
}

async function submitStudyDispatch(candidate: StudyCandidate) {
  const hostGid = studyHostGid.value
  const dishId = String(candidate?.dishId || '')
  if (!hostGid || !dishId) return
  await runAction(
    '/api/restaurant/study/dispatch',
    { hostGid, dishId, hostType: studyHostType.value },
    `已开始学「${candidate.dishName || dishId}」`,
  )
  studyCandidates.value = studyCandidates.value.filter(item => item.dishId !== dishId)
}

/** 偷学进度百分比：已学时长 / 计划时长。计划缺失或为 0 时返回 0，别除出 NaN。 */
function studyPercent(learnedSec: string | number | null | undefined, planSec: string | number | null | undefined) {
  const plan = Number(planSec || 0)
  if (plan <= 0) return 0
  const learned = Number(learnedSec || 0)
  if (!Number.isFinite(learned)) return 0
  return Math.max(0, Math.min(100, Math.round(learned / plan * 100)))
}

/** 候选菜的学费上限：优先预览里的 maxTuition，退回学费字段。 */
function candidateTuition(candidate: StudyCandidate) {
  const tuition = candidate?.preview?.maxTuition
  if (tuition && tuition.count !== undefined) return String(tuition.count)
  return '—'
}

async function runAction(path: string, body: Record<string, any> = {}, successText = '操作完成') {
  const id = accountId.value
  if (!id || busy.value) return
  pendingAction.value = path
  try {
    const data: any = await request<any>(path, { method: 'post', body })
    const notice = describeResult(path, data) || successText
    await load(true)
    // toast 是全局的，不会像原先的常驻 banner 那样被随后的 load(true) 覆盖掉
    toast.success(notice)
  }
  catch (cause: any) {
    const msg = String(cause?.message || '操作失败')
    // 服务端终极裁决：1054321 = 无待领工资（未结算/已领取/辞职），转友好提示并刷新状态
    if (path.endsWith('/wage/claim') && /1054321|无待领工资/.test(msg)) {
      toast.info('当前没有待领工资')
      await load(true)
    }
    else {
      toast.error(msg)
    }
  }
  finally {
    pendingAction.value = ''
  }
}

function describeResult(path: string, data: any) {
  if (path.endsWith('/orders/process')) {
    const accepted = Number(data?.accepted || 0)
    return `结算 ${Number(data?.processed || 0)} 单，成功 ${accepted} 单，金币 +${data?.totalCoin || 0}、经验 +${data?.totalExp || 0}`
  }
  if (path.endsWith('/trash/clean')) {
    return `清理垃圾 ${data?.cleanedCount || 0} 个，奖励 ${(data?.rewards || []).map((r: Reward) => `${r.name}×${r.count}`).join('、') || '无'}`
  }
  if (path.endsWith('/wage/claim')) {
    return `领取工资 ${data?.totalWage || 0}`
  }
  if (path.endsWith('/dish/restock')) return '补货完成'
  if (path.endsWith('/offline/claim')) return data?.claimed ? '离线收益已入账' : `跳过：${data?.reason || '无离线结算'}`
  return ''
}

function recipeStateText(recipe: RecipeRow) {
  if (isResearching(recipe)) return '研发中'
  if (recipe.learned) return '已学会'
  if (recipe.hasProgress === false) return `Lv.${recipe.unlockLevel || 1} 解锁`
  if (canResearch(recipe)) return '可研发'
  if (Number(recipe.state) === 3) return `Lv.${recipe.unlockLevel || 1} 解锁`
  // state=0 但不是可研发：要么不是当前菜系（研发只开放当前菜系），要么配置没有研发配方
  if (Number(recipe.state) === 0) {
    if (currentCuisineId.value && String(recipe.cuisineId || '') !== currentCuisineId.value) return '非当前菜系'
    return '不可研发'
  }
  return '未解锁'
}

/**
 * 这道菜现在能不能点「开始研发」：
 * 以服务端算好的 researchable 为准（未学会、不在研发中、配置有 research_cost，且当前菜系）。
 * 之前按 state===0 判断，会把非当前菜系/没有研发配方的菜也列成可研发，点了必回 1054204。
 */
function canResearch(recipe: RecipeRow): boolean {
  if (recipe.hasProgress === false || recipe.learned || isResearching(recipe)) return false
  if (typeof recipe.researchable === 'boolean') return recipe.researchable
  return Number(recipe.state) === 1
}

/** 研发剩余毫秒：endAtMs 是毫秒时间戳字符串；0 或解析失败返回 null。 */
function researchRemainMs(recipe: RecipeRow) {
  const endAt = Number(recipe.research?.endAtMs || 0)
  if (!endAt) return null
  return Math.max(0, endAt - nowTick.value)
}

/** 研发剩余文案：到点显示「待结算」，否则秒 / h m。 */
function researchRemainText(recipe: RecipeRow) {
  const remain = researchRemainMs(recipe)
  if (remain === null) return ''
  if (remain <= 0) return '到点待结算'
  if (remain < 60_000) return `剩余 ${Math.ceil(remain / 1000)} 秒`
  return `剩余 ${durText(remain)}`
}

/** 正在等回包的菜（按钮转圈用），按 dishId 记，避免整页按钮一起禁用掉。 */
const researchingDishId = ref('')
/** 正在加速的菜（按钮转圈用）。 */
const speedingDishId = ref('')

/**
 * 开始研发一道菜。
 * 后端会先读一次 GetAllRecipeProgress 做前置判断（已学会 / 研发中 / 不可研发直接 skipped），
 * 所以这里只要把 skipped 的结果如实显示出来，不当成失败。
 */
async function startRecipeResearch(recipe: RecipeRow) {
  const id = accountId.value
  const dishId = String(recipe?.dishId || '')
  if (!id || busy.value || !dishId) return
  pendingAction.value = `/api/restaurant/dish/research:${dishId}`
  researchingDishId.value = dishId
  try {
    const data = await request<{
      skipped: boolean
      reason?: string
      costs?: Reward[]
      research?: { endAtMs: string } | null
    }>('/api/restaurant/dish/research', { method: 'post', body: { dishId } })
    if (data?.skipped) {
      toast.warning(`跳过研发：${data.reason || '当前不可研发'}`)
    }
    else {
      const cost = (data?.costs || []).map(item => `${item.name || item.id}×${item.count}`).join('、')
      const endAtMs = Number(data?.research?.endAtMs || 0)
      const remain = endAtMs > Date.now() ? durText(endAtMs - Date.now()) : ''
      const remainText = remain && remain !== '--' ? `，${remain} 后完成` : ''
      toast.success(`已开始研发「${recipe.name || dishId}」${cost ? `，消耗 ${cost}` : ''}${remainText}`)
    }
    // 研发会改菜谱状态，单独重拉菜谱列表（load() 只刷概览），并刷新自动化页的可研发清单
    recipes.value = await request<RestaurantRecipesDto>('/api/restaurant/recipes')
    void refreshAutomationResearchable()
  }
  catch (cause: any) {
    toast.error(cause?.message || '开始研发失败')
  }
  finally {
    pendingAction.value = ''
    researchingDishId.value = ''
  }
}

/**
 * 加速研发：消耗时钟道具（1035），一次喂 count 个。
 * 服务端没有「完成研发」RPC —— 到 end_at_ms 自己结算成已学会；想提前只能加速。
 */
async function speedUpRecipeResearch(recipe: RecipeRow, count = 1) {
  const id = accountId.value
  const dishId = String(recipe?.dishId || '')
  if (!id || busy.value || !dishId || speedingDishId.value) return
  pendingAction.value = `/api/restaurant/dish/research/speed-up:${dishId}`
  speedingDishId.value = dishId
  try {
    const data = await request<{
      skipped: boolean
      reason?: string
      costs?: Reward[]
      research?: { endAtMs: string } | null
      state?: number | null
    }>('/api/restaurant/dish/research/speed-up', { method: 'post', body: { dishId, count } })
    if (data?.skipped) {
      toast.warning(`跳过加速：${data.reason || '这道菜不在研发中'}`)
    }
    else {
      const cost = (data?.costs || []).map(item => `${item.name || item.id}×${item.count}`).join('、')
      const endAtMs = Number(data?.research?.endAtMs || 0)
      const remain = endAtMs > Date.now() ? durText(endAtMs - Date.now()) : ''
      const done = Number(data?.state) === 2 || !data?.research
      toast.success(done
        ? `「${recipe.name || dishId}」研发完成，已学会`
        : `已加速「${recipe.name || dishId}」${cost ? `，消耗 ${cost}` : ''}${remain ? `，${remain} 后完成` : ''}`)
    }
    recipes.value = await request<RestaurantRecipesDto>('/api/restaurant/recipes')
    void refreshAutomationResearchable()
  }
  catch (cause: any) {
    toast.error(cause?.message || '加速研发失败')
  }
  finally {
    pendingAction.value = ''
    speedingDishId.value = ''
  }
}

function initialOf(name: string, fallback = '?') {
  return (String(name || '').trim() || fallback).slice(0, 1)
}

// 雇员头像是游戏 CDN 图，加载失败就退回首字占位，避免出现破图。
const brokenAvatars = ref<Record<string, boolean>>({})
function avatarOk(url: string) {
  return !!url && !brokenAvatars.value[url]
}
function markAvatarBroken(url: string) {
  brokenAvatars.value = { ...brokenAvatars.value, [url]: true }
}

// 餐厅图标资源：从游戏 CDN 的 food / furniture bundle 下载后放在 web/public/restaurant-assets/，
// 菜谱按 dishId、家具按 skinId 命名。加载失败就退回原来的首字占位，避免出现破图。
const RESTAURANT_ASSET_BASE = '/restaurant-assets'
const brokenIcons = ref<Record<string, boolean>>({})
function assetOk(url: string) {
  return !!url && !brokenIcons.value[url]
}
function markAssetBroken(url: string) {
  brokenIcons.value = { ...brokenIcons.value, [url]: true }
}
function dishIconUrl(dishId: string | number | null | undefined) {
  const id = String(dishId ?? '').trim()
  if (!id || id === '0') return ''
  return `${RESTAURANT_ASSET_BASE}/dishes/${id}.png`
}
function furnitureIconUrl(skinId: string | number | null | undefined) {
  const id = String(skinId ?? '').trim()
  if (!id || id === '0') return ''
  return `${RESTAURANT_ASSET_BASE}/furniture/${id}.png`
}
/**
 * 配料图标。辅料（花椒/豆瓣酱…）在 food bundle 的 texure/shicai 下，按 ingredientId 存在
 * restaurant-assets/ingredients；作物和牧场产物直接用本地种子图库（id 就是 ingredientId）。
 */

/**
 * 营业页的「待结算 / 待补货 / 在座」这些数字全来自 /api/restaurant 的一份快照，
 * 而快照只在进页、切页、自己点动作时才拉 —— 游戏里顾客落座、菜卖完都不会主动推给我们，
 * 所以停在这一页看着不动。这里补一个静默轮询：只有概览/营业两页、账号在线、页面可见时才刷，
 * 不置 loading（避免每 15 秒一次全页 spinner 闪烁），失败也保留上一份快照。
 */
const AUTO_REFRESH_MS = 15_000
const silentRefreshing = ref(false)
const lastAutoRefreshAt = ref(0)

/** 最近一次自动刷新的时刻（HH:MM:SS），比「x 秒前」省一个秒级定时器。 */
const lastRefreshText = computed(() => {
  const at = lastAutoRefreshAt.value
  if (!at) return ''
  const d = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
})

async function refreshOverviewSilently() {
  const id = accountId.value
  if (!id || busy.value || silentRefreshing.value) return
  silentRefreshing.value = true
  try {
    const data = await request<RestaurantActivityDto>('/api/restaurant')
    if (id !== accountId.value) return
    overview.value = data
    lastAutoRefreshAt.value = Date.now()
  }
  catch {
    // 离线 / 握手抖动：保留上一次快照，不打扰用户
  }
  finally {
    silentRefreshing.value = false
  }
}

/**
 * 菜谱页静默刷新：研发到点由服务端结算，菜谱页之前只在切页时拉一次，
 * 停在菜谱页时「研发中」永远不变。跟着 15 秒轮询重拉 /api/restaurant/recipes。
 */
const recipesRefreshing = ref(false)
async function refreshRecipesSilently() {
  const id = accountId.value
  if (!id || busy.value || recipesRefreshing.value) return
  recipesRefreshing.value = true
  try {
    const data = await request<RestaurantRecipesDto>('/api/restaurant/recipes')
    if (id !== accountId.value) return
    recipes.value = data
    lastAutoRefreshAt.value = Date.now()
  }
  catch {
    // 失败保留上一份菜谱
  }
  finally {
    recipesRefreshing.value = false
  }
}

/**
 * 偷学页静默刷新：偷学记录会自己推进（到点可召回、别人学到阈值），
 * 停在偷学页时原来只在进页 / 切页拉一次，数字会停在旧值。
 * 跟 15 秒轮询一起重拉 /api/restaurant/study，不置 loading。
 */
const studyRefreshing = ref(false)
async function refreshStudySilently() {
  const id = accountId.value
  if (!id || busy.value || studyRefreshing.value || !overview.value?.created) return
  studyRefreshing.value = true
  try {
    const data = await request<RestaurantStudyDto>('/api/restaurant/study')
    if (id !== accountId.value) return
    study.value = data
    lastAutoRefreshAt.value = Date.now()
  }
  catch {
    // 失败保留上一份偷学快照
  }
  finally {
    studyRefreshing.value = false
  }
}

// ==================== 餐厅扩展动作（统一 POST /api/restaurant/action） ====================
// 商城 / 开业大吉 / 爆单计划 / 试做 / 揭示配方 / 雇佣 / 装修保存 / 拜访好友 / 已读标记。

async function loadActivities(version = loadSequence) {
  try {
    const data = await request<RestaurantActivitiesDto>('/api/restaurant/activities')
    if (version === loadSequence) activities.value = data
  }
  catch (cause: any) {
    if (version === loadSequence)
      activities.value = { opening: null, battlePass: null, error: cause?.message || '读取活动失败' }
  }
}

async function operateAction(
  action: string,
  input: Record<string, any> = {},
  fallbackNotice = '操作完成',
  reload = true,
) {
  const id = accountId.value
  if (!id || busy.value) return null
  pendingAction.value = `operate:${action}`
  try {
    const data: any = await request<any>('/api/restaurant/action', { method: 'post', body: { action, ...input } })
    // notice = 真的做成了；只有 reason 说明服务端跳过了，用 info 区分开
    if (data?.notice)
      toast.success(data.notice)
    else if (data?.reason)
      toast.info(data.reason)
    else
      toast.success(fallbackNotice)
    if (reload) {
      if (activeTab.value === 'tasks') restaurantTasks.value = null
      await load(true)
    }
    return data
  }
  catch (cause: any) {
    toast.error(cause?.message || '操作失败')
    return null
  }
  finally {
    pendingAction.value = ''
  }
}

/** 静默标记动作（已读 / 弹窗）：失败不打扰用户，也不刷新页面。 */
async function quietAction(action: string, input: Record<string, any> = {}) {
  const id = accountId.value
  if (!id) return
  try {
    await request<any>('/api/restaurant/action', { method: 'post', body: { action, ...input } })
  }
  catch { /* 标记失败不影响主流程 */ }
}

// ---- 商城 ----
const mallSlot = ref(8)
const mallActiveTab = computed(() => mall.value?.tabs.find(tab => tab.slotType === mallSlot.value) || mall.value?.tabs[0] || null)
async function refreshMall() {
  mall.value = null
  await loadTab()
}
async function buyMallProduct(product: MallProductDto) {
  await operateAction('buyMallGoods', { goodsId: product.productId, count: 1, slotType: product.slotType }, `已购买「${product.name}」`)
}

// ---- 开业大吉 / 爆单计划 ----
function claimOpeningAll() { void operateAction('claimOpeningAll', {}, '已领取开业大吉奖励') }
function claimOpeningTask(taskId: string) { void operateAction('claimOpeningTask', { taskId }, '已领取任务奖励') }
function claimOpeningTier(tierId: string) { void operateAction('claimOpeningTier', { tierId }, '已领取阶段奖励') }
function claimBattlePassAll() { void operateAction('claimBattlePassAll', {}, '已领取爆单计划奖励') }
function claimBattlePassTier(tierId: number) { void operateAction('claimBattlePass', { tierId }, '已领取爆单计划奖励') }

// ---- 菜谱：试做 / 揭示配方 ----
const trialTarget = ref<RecipeRow | null>(null)
const trialSelected = ref<string[]>([])
const trialQuery = ref('')
const trialIngredientOptions = computed(() => {
  const all = recipes.value?.ingredients || []
  const query = trialQuery.value.trim().toLowerCase()
  if (!query) return all
  return all.filter(item => String(item.name || '').toLowerCase().includes(query) || String(item.ingredientId).includes(query))
})
function openTrial(recipe: RecipeRow) {
  if (busy.value) return
  trialTarget.value = recipe
  trialQuery.value = ''
  trialSelected.value = (recipe.trial?.ingredients || [])
    .map(item => String(item.ingredientId))
    .filter(id => id && id !== '0')
  void quietAction('markRecipeViewed', { dishId: recipe.dishId })
}
function toggleTrialIngredient(id: string) {
  const key = String(id)
  trialSelected.value = trialSelected.value.includes(key)
    ? trialSelected.value.filter(item => item !== key)
    : [...trialSelected.value, key]
}
function confirmTrial() {
  const target = trialTarget.value
  if (!target || !trialSelected.value.length || busy.value) return
  trialTarget.value = null
  void operateAction('trial', { dishId: target.dishId, ingredientIds: trialSelected.value }, '试做完成')
}
// 揭示配方结果：服务端 RevealRecipeReply 带了 ingredient_ids / costs，
// GetAllRecipeProgress 的 trial_progress.ingredient_ids 也会把已揭示食材带回，所以不必只靠会话内存。
interface RevealResult {
  dishId: string
  dishName: string
  ingredients: RecipeIngredient[]
  costs: Reward[]
  notice: string
}
/** 本次会话兜底：服务端某次没回填 trial_progress.ingredient_ids 时，至少当前会话还看得到清单。 */
const revealedRecipes = ref<Record<string, RevealResult>>({})
const revealTarget = ref<RevealResult | null>(null)
/** 正在等揭示回包的菜（按钮转圈用），按 dishId 记。 */
const revealingDishId = ref('')

function isRecipeRevealed(recipe: RecipeRow): boolean {
  return Boolean(recipe.trial?.ingredients?.length || revealedRecipes.value[String(recipe.dishId)])
}

/** 打开已揭示配方的弹窗：优先服务端回填的 trial.ingredients，其次本次会话缓存。 */
function openRevealedRecipe(recipe: RecipeRow) {
  const cached = revealedRecipes.value[String(recipe.dishId)]
  const ingredients = recipe.trial?.ingredients?.length ? recipe.trial.ingredients : (cached?.ingredients || [])
  revealTarget.value = {
    dishId: String(recipe.dishId),
    dishName: recipe.name || String(recipe.dishId),
    ingredients,
    costs: cached?.costs || [],
    notice: cached?.notice || '',
  }
}

async function revealRecipe(recipe: RecipeRow) {
  const dishId = String(recipe.dishId)
  if (!dishId || busy.value || revealingDishId.value) return
  // 已揭示过就直接看结果，不重复打协议（避免再次扣消耗）
  if (isRecipeRevealed(recipe)) {
    openRevealedRecipe(recipe)
    return
  }
  revealingDishId.value = dishId
  let data: any = null
  try {
    data = await operateAction('revealRecipe', { dishId }, '已揭示配方')
  }
  finally {
    revealingDishId.value = ''
  }
  if (!data) return
  const ingredients: RecipeIngredient[] = Array.isArray(data.ingredients) ? data.ingredients : []
  const costs: Reward[] = Array.isArray(data.costs) ? data.costs : []
  const result: RevealResult = {
    dishId,
    dishName: recipe.name || dishId,
    ingredients,
    costs,
    notice: data.notice || '',
  }
  revealedRecipes.value = { ...revealedRecipes.value, [dishId]: result }
  // 回填到本地行：「配料 N 种」立即生效
  recipe.trial = recipe.trial
    ? { ...recipe.trial, ingredients }
    : { failCount: 0, canReveal: true, ingredients }
  if (ingredients.length || costs.length) revealTarget.value = result
  else toast.info('服务端没有返回配方食材')
}
function clearRecipeRedDot() {
  const ids = (recipes.value?.groups || [])
    .flatMap(group => group.recipes || [])
    .filter(canResearch)
    .map(recipe => Number(recipe.dishId))
    .filter(id => Number.isSafeInteger(id) && id > 0)
  if (!ids.length) return
  void operateAction('markResearchableRedDot', { dishIds: ids }, '已清除研发红点')
}

// ---- 雇员：雇用 ----
const hireTarget = ref<RestaurantStaffDto['candidates'][number] | null>(null)

/** 美食金币的道具 id（后端 COIN_ITEM_ID，core/src/services/restaurant/index.ts:45）。 */
const COIN_ITEM_ID = '1034'

/**
 * 候选行的 :key。
 * 后端 staffCandidateDto（core/src/services/restaurant/index.ts:1174-1179）优先给 target.gid，
 * 没有再退 cfg_id，最后退 `candidate-${index}`。这里用 cfgId+gid 组合，避免同一份候选人
 * 被服务端重复下发时 Vue 直接复用错行。
 */
function candidateRowKey(candidate: RestaurantStaffDto['candidates'][number]) {
  return `${candidate.cfgId || 'no-cfg'}-${candidate.gid || candidate.staffId}`
}

/** 岗位名：优先用后端翻好的 jobName（working_job → 厨师/服务员/保安），再兜底本地映射。 */
function candidateJobLabel(candidate: RestaurantStaffDto['candidates'][number]) {
  if (candidate.jobName)
    return candidate.jobName
  if (candidate.job === 1)
    return '厨师'
  if (candidate.job === 2)
    return '服务员'
  if (candidate.job === 3)
    return '保安'
  return '未定'
}

/**
 * 档位名。tierName 为空只可能是服务端没下 hire_costs（一档都没有），
 * 这时回落到档位号，仍为空才是「未知档位」——不能再回落到 job，那会显示成「档位 0」。
 */
function candidateTierLabel(candidate: RestaurantStaffDto['candidates'][number]) {
  if (candidate.tierName)
    return candidate.tierName
  if (candidate.tierId)
    return `档位 ${candidate.tierId}`
  return '未知档位'
}

/** 雇佣代价文案：美食金币按「金币」显示，其它道具保留 id（HireCostPreview 不带道具名）。 */
function hireCostText(cost: { itemId: string, count: string } | null | undefined) {
  if (!cost || cost.count === '' || cost.count === undefined)
    return '—'
  const count = Number(cost.count)
  const text = Number.isFinite(count) ? count.toLocaleString('zh-CN') : String(cost.count)
  return cost.itemId === COIN_ITEM_ID ? `${text} 金币` : `${text} ×${cost.itemId}`
}

function openHire(candidate: RestaurantStaffDto['candidates'][number]) {
  if (busy.value || !candidate?.cfgId) return
  hireTarget.value = candidate
}
function confirmHire() {
  const target = hireTarget.value
  hireTarget.value = null
  if (!target?.cfgId) return
  const payload: Record<string, any> = {
    cfgId: Number(target.cfgId),
    tierId: Number(target.tierId || 1),
    // 后端 hireStaff 限 job ∈ 1..3（core/src/services/restaurant/actions.ts:223），
    // 服务端 working_job 给 0（未定）时按服务员发，与后端缺省一致。
    job: Number(target.job || 2),
    source: Number(target.source || 1),
  }
  const targetId = Number(target.gid || 0)
  if (Number.isSafeInteger(targetId) && targetId > 0) payload.targetId = targetId
  void operateAction('hire', payload, `已雇佣 ${target.name || target.staffId}`)
}

// ---- 装修：布局预览 / 保存 ----
interface LayoutDraftRow {
  instanceId: string
  furnitureId: string
  selected: boolean
  zoneId: number
  x: number
  y: number
  direction: number
}
const layoutDraft = ref<LayoutDraftRow[]>([])
const layoutName = ref('')
const layoutSelectedCount = computed(() => layoutDraft.value.filter(row => row.selected).length)
function resetLayoutDraft() {
  const instances = build.value?.inventory?.instances || []
  layoutDraft.value = instances.map(item => ({
    instanceId: String(item.instanceId),
    furnitureId: String(item.furnitureId || ''),
    selected: !!item.placed,
    zoneId: 1,
    x: 8,
    y: 8,
    direction: 1,
  }))
  layoutName.value = build.value?.build?.layout?.name || ''
}
function layoutPlacements() {
  return layoutDraft.value
    .filter(row => row.selected && Number(row.instanceId) > 0)
    .map(row => ({
      instanceId: Number(row.instanceId),
      placement: {
        zoneId: Number(row.zoneId) || 1,
        x: Number(row.x) || 0,
        y: Number(row.y) || 0,
        direction: Number(row.direction) || 0,
      },
    }))
}
function currentLayoutId() {
  return Number((build.value?.build?.layout as any)?.layoutId || 0)
}
function previewLayoutDraft() {
  const placements = layoutPlacements()
  if (!placements.length) {
    toast.warning('请先勾选要摆放的家具')
    return
  }
  void operateAction('previewLayout', { layoutId: currentLayoutId(), placements }, '已计算装修评分', false)
}
function saveLayoutDraft() {
  const placements = layoutPlacements()
  if (!placements.length) {
    toast.warning('请先勾选要摆放的家具')
    return
  }
  void operateAction('saveLayout', { layoutId: currentLayoutId(), name: layoutName.value.trim(), placements }, '装修已保存')
}

// ---- 好友：进好友餐厅 ----
async function visitFriendRestaurant(friend: RestaurantFriend) {
  const data = await operateAction('visitFriend', { gid: friend.gid, hostType: friend.hostType }, '已读取好友餐厅')
  if (!data?.visit) return
  const restaurant = data.visit.restaurant || {}
  const name = friend.restaurant?.name || friend.name || friend.gid
  const candidates = (data.visit.studyCandidates || []).length
  toast.success(`已进「${name}」餐厅：在架 ${restaurant.dishCount ?? '—'}/${restaurant.totalSlots ?? '—'}，可学 ${candidates} 道`)
}

// ---- 未开业：开店 ----
const createName = ref('')
const createCuisineId = ref('')
const createCuisineOptions = computed(() => overview.value?.catalog?.cuisines || [])
async function submitCreate() {
  const name = createName.value.trim()
  if (!name) {
    toast.warning('请填写餐厅名称')
    return
  }
  if (name.length > 20) {
    toast.warning('餐厅名称不能超过 20 个字')
    return
  }
  const cuisineId = Number(createCuisineId.value || createCuisineOptions.value[0]?.cuisineId || 0)
  if (!cuisineId) {
    toast.warning('请选择菜系')
    return
  }
  await operateAction('create', { name, cuisineId }, `餐厅「${name}」开张成功`)
}

useIntervalFn(() => {
  if (!isOnline.value) return
  const tab = activeTab.value
  if (tab === 'overview' || tab === 'business') { void refreshOverviewSilently(); return }
  if (tab === 'recipes') { void refreshRecipesSilently(); return }
  if (tab === 'study') void refreshStudySilently()
}, AUTO_REFRESH_MS)

// 浏览器会节流后台标签页的定时器，切回页面/窗口重新聚焦时立刻补一次，不等下一个 15 秒
function refreshOnVisible() {
  if (typeof document !== 'undefined' && document.hidden) return
  if (!isOnline.value) return
  const tab = activeTab.value
  if (tab === 'overview' || tab === 'business') { void refreshOverviewSilently(); return }
  if (tab === 'recipes') { void refreshRecipesSilently(); return }
  if (tab === 'study') void refreshStudySilently()
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', refreshOnVisible)
  window.addEventListener('focus', refreshOnVisible)
}
onUnmounted(() => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', refreshOnVisible)
    window.removeEventListener('focus', refreshOnVisible)
  }
})

// 掉线重连后补拉一次，避免页面停在断线期间的旧快照
watch(isOnline, (online) => {
  if (!online) return
  if (activeTab.value === 'overview' || activeTab.value === 'business') void refreshOverviewSilently()
  else if (activeTab.value === 'recipes') void refreshRecipesSilently()
  else if (activeTab.value === 'study') void refreshStudySilently()
})

watch(activeTab, (tab) => {
  void loadTab()
  // 切回概览/营业/菜谱/偷学时，手上那份快照可能已经放了一会，先静默补一次再靠轮询兜住
  if (tab === 'overview' || tab === 'business') void refreshOverviewSilently()
  else if (tab === 'recipes') void refreshRecipesSilently()
  else if (tab === 'study') void refreshStudySilently()
})
watch(() => props.section, (section) => {
  if (section !== 'business') businessSubTab.value = 'orders'
})
watch(accountId, () => {
  autoSettings.value = {}
  autoSettingsSaved.value = {}
  autoSettingsLoaded.value = false
  autoSettingsError.value = ''
  void load(true)
})
onMounted(() => { void load() })
</script>

<template>
  <div class="rest">
    <!-- 分区由侧栏菜单驱动时不重复渲染页签 -->
    <nav v-if="overview?.created && !controlled" class="rest-tabs">
      <button
        v-for="tab in TABS"
        :key="tab.key"
        type="button"
        class="rest-tabs__item"
        :class="{ 'is-active': activeTab === tab.key }"
        @click="innerTab = tab.key"
      >
        {{ tab.label }}
      </button>
    </nav>
    <!-- 营业页的二级页签：经营操作 / 我的任务 -->
    <nav v-if="overview?.created && controlled && props.section === 'business'" class="rest-tabs rest-tabs--sub">
      <button
        type="button"
        class="rest-tabs__item"
        :class="{ 'is-active': businessSubTab === 'orders' }"
        @click="businessSubTab = 'orders'"
      >
        经营
      </button>
      <button
        type="button"
        class="rest-tabs__item"
        :class="{ 'is-active': businessSubTab === 'tasks' }"
        @click="businessSubTab = 'tasks'"
      >
        我的任务
        <span v-if="claimableTasks.length" class="rs-pill is-accent">{{ claimableTasks.length }}</span>
      </button>
    </nav>

    <div v-if="!accountId" class="rest-state rest-state--empty">
      <span class="rest-state__icon i-carbon-user-avatar" aria-hidden="true" />
      <strong>先选一个账号</strong>
      <span>餐厅数据按账号读，左侧选号后会自动加载这个账号的餐厅状态。</span>
    </div>
    <div v-else-if="loading && !overview" class="rest-skeleton" aria-label="读取餐厅状态">
      <div class="rest-stove">
        <div>
          <div class="rest-skeleton__bar" style="width:180px;height:20px" />
          <div class="rest-skeleton__bar" style="width:260px;margin-top:12px" />
          <div class="rest-skeleton__bar" style="width:200px;margin-top:8px" />
        </div>
        <div>
          <div class="rest-skeleton__bar" style="width:140px;height:36px" />
        </div>
        <div class="rest-stove__stats">
          <div v-for="n in 4" :key="n">
            <div class="rest-skeleton__bar" style="width:64px" />
            <div class="rest-skeleton__bar" style="width:64px;height:16px;margin-top:8px" />
          </div>
        </div>
      </div>
      <div class="rest-build-split">
        <div class="rest-skeleton__row">
          <div class="rest-skeleton__bar" style="width:50%;height:14px" />
          <div class="rest-slots" style="margin-top:16px">
            <div v-for="n in 6" :key="n" class="rest-skeleton__row">
              <div class="rest-skeleton__bar" style="width:40px;height:40px" />
              <div class="rest-skeleton__bar" style="width:80%" />
              <div class="rest-skeleton__bar" style="width:50%" />
            </div>
          </div>
        </div>
        <div class="rest-skeleton__row">
          <div class="rest-skeleton__bar" style="width:96px;height:14px" />
          <div v-for="n in 4" :key="n" class="rest-skeleton__bar" style="margin-top:16px" />
        </div>
      </div>
    </div>
    <div v-else-if="error" class="rest-state is-error">
      <span class="rest-state__icon i-carbon-warning-alt" aria-hidden="true" />
      <strong>读取失败</strong>
      <span>{{ error }}</span>
      <button type="button" class="btn btn--primary" @click="load(true)">重试</button>
    </div>
    <div v-else-if="overview && !overview.created" class="rest-state rest-state--empty">
      <span class="rest-state__icon i-carbon-store" aria-hidden="true" />
      <strong>还没有开餐厅</strong>
      <span>给餐厅起个名字、选个菜系就能直接开张（status={{ overview.status }}）。也可以在游戏内开业，完成后这里自动出现数据。</span>
      <div v-if="createCuisineOptions.length" class="rest-create">
        <input
          v-model="createName"
          type="text"
          class="rest-search"
          maxlength="20"
          placeholder="餐厅名称（最多 20 字）"
          aria-label="餐厅名称"
        >
        <select v-model="createCuisineId" class="rest-create__select" aria-label="菜系">
          <option value="">默认菜系</option>
          <option v-for="cuisine in createCuisineOptions" :key="cuisine.cuisineId" :value="String(cuisine.cuisineId)">
            {{ cuisine.name }}
          </option>
        </select>
        <button type="button" class="btn btn--primary" :disabled="busy || !createName.trim()" @click="submitCreate">
          {{ busy ? '开张中…' : '开张' }}
        </button>
      </div>
      <div v-else-if="overview.catalog" class="rest-cuisine-chips">
        <span class="rs-pill is-line">可选菜系</span>
        <span v-for="cuisine in overview.catalog.cuisines" :key="cuisine.cuisineId" class="rs-pill is-line">
          {{ cuisine.name }}
        </span>
      </div>
    </div>

    <main v-else-if="overview" class="rest-body">
      <!-- 概览 -->
      <template v-if="activeTab === 'overview'">
        <!-- 灶台条：店名 / 等级进度 / 金币 / 巡查倒计时，一条读完 -->
        <div class="rest-stove">
          <div class="rest-stove__id">
            <div class="rest-stove__name">
              <h1>{{ overview?.profile?.name || '餐厅' }}</h1>
              <span v-if="overview?.profile" class="rs-pill is-brand">Lv.{{ overview.profile.level }}</span>
              <span v-if="overview?.profile" class="rs-pill">{{ overview.profile.cuisineName || '未定菜系' }}</span>
              <span class="rs-pill" :class="overview.created ? 'is-brand' : ''">{{ overview.created ? '营业中' : '未开业' }}</span>
            </div>
            <div class="rest-stove__meta">
              等级经验
              <b>{{ overview.progress?.exp ?? 0 }}<template v-if="overview.progress?.nextLevelExp"> / {{ overview.progress.nextLevelExp }}</template></b>
            </div>
            <div class="rs-bar rest-stove__bar"><i :style="{ width: `${progressPercent}%` }" /></div>
          </div>
          <div class="rest-stove__figures">
            <div class="rest-stove__now">
              <span class="rest-stove__label">现在能拿</span>
              <strong class="rest-stove__num">{{ nowGain.offlineCoin }}</strong>
              <span class="rest-stove__unit">金币</span>
              <p class="rest-stove__sub">
                {{ nowGain.orders ? `${nowGain.orders} 单到点未结算` : '没有到点订单' }}
                <template v-if="overview.social?.trashes?.length"> · {{ overview.social.trashes.length }} 处垃圾</template>
                <template v-if="restockSlotCount"> · {{ restockSlotCount }} 槽待补</template>
              </p>
            </div>
            <dl class="rest-stove__stats">
              <div><dt>美食金币</dt><dd>{{ overview.wallet?.coin || 0 }}</dd></div>
              <div><dt>爆单积分</dt><dd>{{ overview.wallet?.bpPoint || 0 }}</dd></div>
              <div><dt>装修评分</dt><dd>{{ overview.build?.score?.buildScore || 0 }}</dd></div>
              <div>
                <dt>下次巡查</dt>
                <dd :title="patrolHint" :class="{ 'is-hot': restaurantRemainSec !== null && restaurantRemainSec <= 60 }">{{ patrolCountdown }}</dd>
              </div>
            </dl>
          </div>
        </div>

        <!-- 概览中段：左店内动态，右「现在条 + 底部跳转」组合卡 -->
        <div class="rest-midrow">
        <!-- 店内动态：在座 / 离线与预测 / 生效中 合成一张卡 -->
        <section class="rest-panel rest-dyn-panel">
          <div class="rest-panel__head">
            <h2>店内动态</h2>
            <div class="rs-pills">
              <span class="rs-pill" :class="{ 'is-accent': readyOrders.length }">在座 {{ overview.openOrders?.length || 0 }} 单</span>
              <span v-if="readyOrders.length" class="rs-pill is-accent">{{ readyOrders.length }} 到点</span>
              <span v-if="effectCount" class="rs-pill is-warn">生效中 {{ effectCount }}</span>
            </div>
          </div>
          <div class="rest-dyn">
            <!-- 在座订单：按到点时间排序，已到点的在最前 -->
            <div class="rest-dyn__col">
              <h3 class="rest-dyn__title">在座订单</h3>
              <div v-if="sortedOrders.length" class="rest-order-list rest-dyn__list">
                <div
                  v-for="order in sortedOrders"
                  :key="`ov-order-${order.orderId}`"
                  class="rest-order"
                  :class="{ 'is-ready': isOrderReady(order) }"
                >
                  <span class="rest-order__time">{{ orderCountdown(order) }}</span>
                  <div class="rest-order__main">
                    <strong>{{ order.mainDishName || `订单 ${order.orderId}` }}<template v-if="order.sideDishName && order.sideDishId !== '0'"> + {{ order.sideDishName }}</template></strong>
                    <div class="rest-order__meta">{{ isOrderReady(order) ? '已到点 · 收益未结算' : '用餐中' }}</div>
                  </div>
                </div>
              </div>
              <p v-else class="rest-empty rest-dyn__empty">
                当前没有在座订单，等顾客落座
              </p>
            </div>

            <!-- 离线与预测 -->
            <div class="rest-dyn__col">
              <h3 class="rest-dyn__title">离线与预测</h3>
              <dl class="rest-kv">
                <div>
                  <dt>离线结算</dt>
                  <dd :class="{ 'is-warn': !!overview.offlineSettlement && !overview.offlineSettlement.claimed }">
                    {{ overview.offlineSettlement ? (overview.offlineSettlement.claimed ? '已领' : `${overview.offlineSettlement.coin} 金币`) : '无' }}
                  </dd>
                </div>
                <div>
                  <dt>离线时长</dt>
                  <dd>{{ overview.offlineSettlement ? durText(Number(overview.offlineSettlement.durationMs || 0)) : '—' }}</dd>
                </div>
                <div v-if="overview.offlineSettlement?.customerCount">
                  <dt>离线顾客</dt>
                  <dd>{{ overview.offlineSettlement.customerCount }} 位</dd>
                </div>
                <div>
                  <dt>今日预测</dt>
                  <dd>
                    {{ overview.forecast?.forecastCoin || 0 }} 金币 / {{ overview.forecast?.forecastCustomers || 0 }} 客
                  </dd>
                </div>
              </dl>
              <button
                type="button"
                class="btn rest-kv__action"
                :disabled="busy || !overview.offlineSettlement || overview.offlineSettlement.claimed"
                @click="runAction('/api/restaurant/offline/claim', {}, '离线收益已入账')"
              >
                {{ pendingAction.endsWith('/offline/claim') ? '领取中…' : (overview.offlineSettlement?.claimed ? '离线收益已领' : '领离线收益') }}
              </button>
            </div>

            <!-- 生效中：Buff / 别人在学我 -->
            <div v-if="overview.buffs?.length || overview.learners?.length" class="rest-dyn__col">
              <h3 class="rest-dyn__title">生效中</h3>
              <div class="rest-order-list rest-dyn__list">
                <div v-for="buff in overview.buffs" :key="`ov-buff-${buff.cfgId}`" class="rest-order">
                  <span class="rs-dot is-warn" />
                  <div class="rest-order__main">
                    <strong>{{ buff.name || buff.cfgId }} {{ buff.effectValue }}</strong>
                    <div class="rest-order__meta">
                      <template v-if="buff.endTime">到 {{ timeText(Number(buff.endTime) * 1000) }} 失效</template>
                      <template v-else>全程有效</template>
                    </div>
                  </div>
                </div>
                <div v-for="learner in overview.learners" :key="`ov-learner-${learner.dishId}-${learner.name}`" class="rest-order">
                  <span class="rs-dot is-danger" />
                  <div class="rest-order__main">
                    <strong>{{ learner.name || '好友' }} 在学我的 {{ learner.dishName || learner.dishId }}</strong>
                    <div class="rest-order__meta">
                      已学 {{ durText(Number(learner.learnedSec || 0) * 1000) }} / {{ durText(Number(learner.planStudySec || 0) * 1000) }}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- 右侧组合模块：现在条 + 底部偷学与任务跳转 -->
        <div class="rest-side">
          <!-- 下次巡查：标题行右侧放按钮，换行显示倒计时 -->
          <div class="rest-now" :class="{ 'is-quiet': !readyOrders.length }">
            <div class="rest-now__head">
              <h3 class="rest-now__title">
                <span class="rs-dot" :class="readyOrders.length ? 'is-accent' : ''" />
                下次巡查
              </h3>
              <div class="rest-now__acts">
                <button type="button" class="btn btn--ghost btn--sm" :disabled="loading || busy" @click="load(true)">
                  <span class="i-carbon-renew" :class="{ 'is-spinning': loading }" aria-hidden="true" />
                  {{ loading ? '读取中…' : '刷新' }}
                </button>
                <button type="button" class="btn btn--primary" @click="goSection('business')">
                  去营业
                </button>
              </div>
            </div>
            <div class="rest-now__body">
              <strong class="rest-now__clock" :title="patrolHint">{{ patrolCountdown }}</strong>
              <span class="rest-now__hint">
                <template v-if="readyOrders.length">{{ readyOrders.length }} 单已到点未结算，收益还在顾客桌上</template>
                <template v-else>没有到点的订单</template>
              </span>
            </div>
          </div>

          <!-- 底部：偷学与任务 chips，只做跳转 -->
          <div class="rest-foot">
            <div class="rs-pills">
              <span class="rs-pill">我在学 {{ study?.dispatches?.length || 0 }}</span>
              <span class="rs-pill" :class="(study?.recallingCount || 0) > 0 ? 'is-warn' : ''">可召回 {{ study?.recallingCount || 0 }}</span>
              <span class="rs-pill" :class="(study?.payableCount || 0) > 0 ? 'is-warn' : ''">待交学费 {{ study?.payableCount || 0 }}</span>
              <span class="rs-pill">别人在学我 {{ study?.learners?.length || 0 }}</span>
              <span class="rs-pill" :class="(study?.exposableCount || 0) > 0 ? 'is-danger' : ''">可曝光 {{ study?.exposableCount || 0 }}</span>
              <span v-if="study?.dailyTuition?.cap" class="rs-pill is-line">
                今日学费 {{ study.dailyTuition.earned?.count || 0 }} / {{ study.dailyTuition.cap.count }}
              </span>
            </div>
            <div class="rs-pills">
              <button type="button" class="btn btn--ghost btn--sm" @click="goSection('study')">去偷学</button>
              <button type="button" class="btn btn--ghost btn--sm" @click="openBusinessTasks">我的任务</button>
            </div>
          </div>
        </div>
        </div>

        <!-- 一行两栏：左运行日志（页面通过插槽传入），右出餐口 -->
        <div class="rest-ovrow" :class="{ 'has-log': !!$slots['overview-log'] }">
          <div v-if="$slots['overview-log']" class="rest-log">
            <slot name="overview-log" />
          </div>

          <!-- 出餐口：6 个槽位横排，主餐 / 配餐分组 -->
          <section class="rest-panel rest-slot-panel">
            <div class="rest-panel__head">
              <div>
                <h2>出餐口</h2>
                <p class="rest-panel__sub">
                  主餐 / 配餐各一组，库存见底会停售。补货与结算在「营业」页
                </p>
              </div>
              <div class="rs-pills">
                <span class="rs-pill">{{ slotStats.ready }} 已上架</span>
                <span v-if="restockSlotCount" class="rs-pill is-warn">{{ restockSlotCount }} 待补货</span>
                <span class="rs-pill is-line">{{ slotStats.unlocked }} / {{ slotStats.total }} 已解锁</span>
              </div>
            </div>

            <div v-for="group in slotGroups" :key="group.key" class="rest-slot-group">
              <span class="rest-slot-group__label">{{ group.label }}</span>
              <div class="rest-slots">
                <div
                  v-for="slot in group.slots"
                  :key="`ov-${slot.slotType}-${slot.slotId}`"
                  class="rest-slot"
                  :class="`is-${slotState(slot)}`"
                >
                  <div class="rest-slot__top">
                    <span class="rest-slot__pos">{{ slotOrderLabel(slot) }}</span>
                    <span
                      class="rs-pill"
                      :class="slotState(slot) === 'warn' ? 'is-warn' : (slotState(slot) === 'out' ? '' : (slotState(slot) === 'locked' ? 'is-line' : 'is-brand'))"
                    >
                      {{ slotStateLabel(slot) }}
                    </span>
                  </div>
                  <div class="rest-slot__dish">
                    <span class="rest-slot__tile" :class="{ 'is-muted': slotState(slot) === 'locked' || slotState(slot) === 'out' }">
                      <img
                        v-if="slot.unlocked !== false && assetOk(slotIconUrl(slot))"
                        :src="slotIconUrl(slot)"
                        alt=""
                        @error="markAssetBroken(slotIconUrl(slot))"
                      >
                      <template v-else>
                        {{ slot.unlocked === false ? '锁' : initialOf(slot.name, '菜') }}
                      </template>
                    </span>
                    <span class="rest-slot__name">
                      <strong>{{ slot.unlocked === false ? `${slot.slotTypeName || '槽位'} ${slot.slotId}` : (slot.name || '空槽位') }}</strong>
                      <span v-if="slot.unlocked === false" class="rest-slot__note">餐厅 Lv.{{ slot.unlockLevel ?? '?' }} 解锁</span>
                      <span v-else class="rest-slot__note">
                        <template v-if="slot.dishUnlockLevel">菜品 Lv.{{ slot.dishUnlockLevel }}<template v-if="slot.cookTimeMs"> · </template></template>
                        {{ slot.cookTimeMs ? `烹饪 ${durText(slot.cookTimeMs)}` : '' }}
                      </span>
                    </span>
                  </div>
                  <div class="rest-slot__stock">
                    <span v-if="slot.unlocked === false">暂无菜品</span>
                    <span v-else><b>{{ slotRemaining(slot) }}</b> / {{ slotCapacity(slot) || '—' }} 份</span>
                    <span>{{ slot.unlocked === false ? '' : slotSellText(slot) }}</span>
                  </div>
                  <div class="rs-bar rs-bar--thin"><i :style="{ width: `${slotPercent(slot)}%` }" /></div>
                </div>
              </div>
            </div>

            <p v-if="!slotGroups.length" class="rest-empty">
              还没有上架任何菜品，去「营业」页补货
            </p>
          </section>
        </div>

      </template>

      <!-- 营业：所有经营动作集中在这一页，概览只留状态 -->
      <template v-else-if="activeTab === 'business'">
        <div class="rest-head">
          <div>
            <h1 class="rest-head__title">营业</h1>
            <p class="rest-head__desc">会过期的先拿，能变现的顺手拿，要花成本的放最后。每个按钮旁边写着代价。</p>
          </div>
          <div class="rs-pills">
            <span v-if="todoCount" class="rs-pill is-accent">{{ todoCount }} 条待办</span>
            <span class="rs-pill is-line">
              {{ isOnline ? `每 ${AUTO_REFRESH_MS / 1000} 秒自动刷新` : '账号未登录，不自动刷新' }}
            </span>
            <span v-if="lastRefreshText" class="rs-pill is-line">{{ lastRefreshText }} 更新</span>
            <button
              type="button"
              class="btn btn--ghost btn--sm"
              :disabled="busy || silentRefreshing || loading"
              @click="refreshOverviewSilently"
            >
              {{ silentRefreshing ? '刷新中…' : '刷新' }}
            </button>
          </div>
        </div>

        <!-- 待办：按收益是否作废排序 -->
        <section class="rest-panel">
          <div class="rest-panel__head">
            <div>
              <h2>待办</h2>
              <p class="rest-panel__sub">按收益是否会作废排序，每条写着代价或收益</p>
            </div>
          </div>

          <div class="rest-todo-group">
            <div class="rest-todo-group__label"><span class="rs-dot is-accent" />会过期</div>
            <div v-if="readyOrders.length" class="rest-todo is-hot">
              <div>
                <strong>结算 {{ readyOrders.length }} 单到点订单</strong>
                <div class="rest-todo__meta">
                  <span class="rest-todo__gain">金币与经验到账，仅在结算时入账</span>
                  <span>不结算，收益会一直挂在订单上</span>
                </div>
              </div>
              <div class="rest-todo__acts">
                <button
                  type="button"
                  class="btn btn--primary"
                  :disabled="busy"
                  @click="runAction('/api/restaurant/orders/process', {}, '订单已结算')"
                >
                  {{ pendingAction.endsWith('/orders/process') ? '结算中…' : '结算' }}
                </button>
              </div>
            </div>
            <p v-else class="rest-empty">没有到点的订单，下一次巡查 {{ patrolCountdown }} 后</p>
          </div>

          <div class="rest-todo-group">
            <div class="rest-todo-group__label"><span class="rs-dot" />可立即变现</div>
            <div v-if="overview.offlineSettlement && !overview.offlineSettlement.claimed" class="rest-todo is-hot">
              <div>
                <strong>领离线收益</strong>
                <div class="rest-todo__meta">
                  <span class="rest-todo__gain">+{{ overview.offlineSettlement.coin }} 金币</span>
                  <span>
                    {{ overview.offlineSettlement.customerCount || 0 }} 位顾客
                    <template v-if="overview.offlineSettlement.durationMs"> · 离线 {{ durText(Number(overview.offlineSettlement.durationMs)) }}</template>
                  </span>
                </div>
              </div>
              <div class="rest-todo__acts">
                <button
                  type="button"
                  class="btn"
                  :disabled="busy"
                  @click="runAction('/api/restaurant/offline/claim', {}, '离线收益已入账')"
                >
                  {{ pendingAction.endsWith('/offline/claim') ? '领取中…' : '领取' }}
                </button>
              </div>
            </div>
            <div v-if="(overview.social?.trashes?.length || 0) > 0" class="rest-todo">
              <div>
                <strong>清 {{ overview.social?.trashes?.length }} 处垃圾</strong>
                <div class="rest-todo__meta">
                  <span class="rest-todo__gain">清一次拿奖励</span>
                  <span>垃圾堆着会拖慢翻台</span>
                </div>
              </div>
              <div class="rest-todo__acts">
                <button
                  type="button"
                  class="btn"
                  :disabled="busy"
                  @click="runAction('/api/restaurant/trash/clean', {}, '清理完成')"
                >
                  {{ pendingAction.endsWith('/trash/clean') ? '清理中…' : '清理' }}
                </button>
              </div>
            </div>
            <div v-if="claimableWage > 0" class="rest-todo is-hot">
              <div>
                <strong>领 {{ overview.staffOverview?.employedCount || overview.staffs?.length }} 位雇员的工资</strong>
                <div class="rest-todo__meta">
                  <span class="rest-todo__gain">+{{ claimableWage }} 金币</span>
                  <span>一次领完在岗工资，未领时不能调岗</span>
                </div>
              </div>
              <div class="rest-todo__acts">
                <button
                  type="button"
                  class="btn"
                  :disabled="busy"
                  @click="runAction('/api/restaurant/wage/claim', {}, '工资已领取')"
                >
                  {{ pendingAction.endsWith('/wage/claim') ? '领取中…' : '领取' }}
                </button>
              </div>
            </div>
            <p v-if="!(overview.offlineSettlement && !overview.offlineSettlement.claimed) && !(overview.social?.trashes?.length) && claimableWage <= 0" class="rest-empty">
              没有可立即变现的收益<template v-if="(overview.staffs?.length || 0) > 0">（{{ overview.staffs.length }} 位雇员在岗，暂无待领工资）</template>
            </p>
          </div>

          <div class="rest-todo-group">
            <div class="rest-todo-group__label"><span class="rs-dot is-warn" />要花成本</div>
            <div v-if="restockSlotCount > 0" class="rest-todo is-cost">
              <div>
                <strong>补满 {{ restockSlotCount }} 个槽位</strong>
                <div class="rest-todo__meta">
                  <span class="rest-todo__cost">会消耗食材</span>
                  <span>食材不足会整条失败，不会补一半</span>
                </div>
              </div>
              <div class="rest-todo__acts">
                <button
                  type="button"
                  class="btn"
                  :disabled="busy"
                  @click="confirmRestockAll = true"
                >
                  补满
                </button>
              </div>
            </div>
            <p v-else class="rest-empty">所有已上架槽位库存都是满的</p>
          </div>
        </section>

        <!-- 补货：表格，未解锁的行按钮禁用 -->
        <section class="rest-panel">
          <div class="rest-panel__head">
            <div>
              <h2>补货</h2>
              <p class="rest-panel__sub">只有已解锁、已上架且剩余少于容量的槽位能补</p>
            </div>
            <button
              type="button"
              class="btn btn--sm"
              :disabled="busy || restockSlotCount === 0"
              @click="confirmRestockAll = true"
            >
              全部补满
            </button>
          </div>
          <div v-if="dishSlots.length" class="rest-table-wrap">
            <table class="rest-table">
              <thead>
                <tr>
                  <th>槽位</th>
                  <th>菜品</th>
                  <th class="is-num">剩余 / 容量</th>
                  <th class="rest-table__bar-col">库存</th>
                  <th class="is-num">售价</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="slot in dishSlots" :key="`biz-${slot.slotType}-${slot.slotId}`">
                  <td>{{ slotOrderLabel(slot) }}</td>
                  <td>
                    <div class="rest-table__name">
                      <span class="rest-slot__tile rest-slot__tile--sm" :class="{ 'is-muted': slot.unlocked === false || slotState(slot) === 'out' }">
                        <img
                          v-if="slot.unlocked !== false && assetOk(slotIconUrl(slot))"
                          :src="slotIconUrl(slot)"
                          alt=""
                          @error="markAssetBroken(slotIconUrl(slot))"
                        >
                        <template v-else>{{ slot.unlocked === false ? '锁' : initialOf(slot.name, '菜') }}</template>
                      </span>
                      <span>
                        <strong>{{ slot.unlocked === false ? '未解锁' : (slot.name || '空槽位') }}</strong>
                        <span class="rest-table__sub">
                          <template v-if="slot.unlocked === false">槽位 Lv.{{ slot.unlockLevel ?? '?' }} 解锁</template>
                          <template v-else>
                            <template v-if="slot.dishUnlockLevel">菜品 Lv.{{ slot.dishUnlockLevel }}<template v-if="slot.cookTimeMs || slot.name"> · </template></template>{{ slot.cookTimeMs ? `单份 ${durText(slot.cookTimeMs)}` : '已上架' }}
                          </template>
                        </span>
                      </span>
                    </div>
                  </td>
                  <td class="is-num">
                    {{ slot.unlocked === false ? '—' : `${slotRemaining(slot)} / ${slotCapacity(slot) || '—'}` }}
                  </td>
                  <td>
                    <div class="rs-bar rs-bar--thin" :class="{ 'is-warn': slotState(slot) === 'warn' }">
                      <i :style="{ width: `${slotPercent(slot)}%` }" />
                    </div>
                  </td>
                  <td class="is-num">{{ slot.unlocked === false || !slotSellText(slot) ? '—' : slotSellText(slot).replace('售 ', '¥') }}</td>
                  <td>
                    <div class="rest-slot-acts">
                      <button
                        v-if="slot.unlocked !== false"
                        type="button"
                        class="btn btn--sm"
                        :disabled="busy || slotIsEmpty(slot)"
                        @click="runAction('/api/restaurant/dish/restock', { slot: slot.slotId }, '补货完成')"
                      >
                        补货
                      </button>
                      <button v-else type="button" class="btn btn--sm" disabled>补货</button>
                      <button
                        v-if="slot.unlocked !== false"
                        type="button"
                        class="btn btn--sm"
                        :disabled="busy || replaceLoading"
                        @click="openReplaceDish(slot)"
                      >
                        {{ slotIsEmpty(slot) ? '上架' : '替换' }}
                      </button>
                      <button v-else type="button" class="btn btn--sm" disabled>上架</button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="rest-empty">
            还没有上架任何菜品
          </p>
        </section>

        <!-- 在座与到点：表格，剩时用等宽数字 -->
        <section class="rest-panel">
          <div class="rest-panel__head">
            <div>
              <h2>在座与到点</h2>
              <p class="rest-panel__sub">到点的订单排最前；结算在待办里一次入账</p>
            </div>
            <span v-if="readyOrders.length" class="rs-pill is-accent">{{ readyOrders.length }} 单可结算</span>
            <span v-else class="rs-pill is-line">{{ overview.openOrders?.length || 0 }} 在座</span>
            <button
              type="button"
              class="btn btn--sm btn--primary"
              :disabled="busy"
              @click="runAction('/api/restaurant/orders/place', {}, '已招待顾客')"
            >
              {{ pendingAction === '/api/restaurant/orders/place' ? '招待中…' : '招待顾客' }}
            </button>
          </div>
          <div v-if="sortedOrders.length" class="rest-table-wrap">
            <table class="rest-table">
              <thead>
                <tr>
                  <th>桌号</th>
                  <th>主餐</th>
                  <th>配餐</th>
                  <th class="is-num">倒计时</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="order in sortedOrders" :key="`biz-order-${order.orderId}`">
                  <td>{{ order.placeId ? `${order.placeId} 号桌` : `订单 ${order.orderId}` }}</td>
                  <td>{{ order.mainDishName || '—' }}</td>
                  <td>{{ order.sideDishName && order.sideDishId !== '0' ? order.sideDishName : '—' }}</td>
                  <td class="is-num" :class="{ 'is-hot': isOrderReady(order) }">
                    {{ isOrderReady(order) ? '00:00' : orderCountdown(order) }}
                  </td>
                  <td>
                    <span class="rs-pill" :class="isOrderReady(order) ? 'is-accent' : ''">
                      {{ isOrderReady(order) ? '到点' : '用餐中' }}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="rest-empty">
            当前没有在座订单
          </p>
        </section>

        <!-- 补货确认弹窗 -->
        <Teleport to="body">
          <div v-if="confirmRestockAll" class="rest-modal" @click.self="confirmRestockAll = false">
            <div class="rest-modal__panel" role="dialog" aria-label="补满槽位">
              <div class="rest-modal__head">
                <h3>补满 {{ restockSlotCount }} 个槽位</h3>
                <button type="button" class="rest-modal__close" aria-label="关闭" @click="confirmRestockAll = false">×</button>
              </div>
              <div class="rest-modal__body">
                <div v-for="slot in dishSlots.filter(slotNeedsRestock)" :key="`cf-${slot.slotId}`" class="rest-modal__row">
                  <span>{{ slot.name || slot.slotId }}</span>
                  <b>{{ slotRemaining(slot) }} → {{ slotCapacity(slot) || '?' }} 份（耗 {{ Math.max(0, slotCapacity(slot) - slotRemaining(slot)) }}）</b>
                </div>
                <p class="rest-modal__note">会消耗食材；食材不足时整条失败，不会补一半。</p>
              </div>
              <div class="rest-modal__foot">
                <button type="button" class="btn" @click="confirmRestockAll = false">取消</button>
                <button
                  type="button"
                  class="btn btn--primary"
                  :disabled="busy"
                  @click="confirmRestockAll = false; runAction('/api/restaurant/dish/restock', { all: true }, '全部补货完成')"
                >
                  确认补满
                </button>
              </div>
            </div>
          </div>
        </Teleport>

        <!-- 上架 / 替换菜品弹窗 -->
        <Teleport to="body">
          <div v-if="replaceSlot" class="rest-modal" @click.self="closeReplaceDish">
            <div class="rest-modal__panel" role="dialog" :aria-label="slotIsEmpty(replaceSlot) ? '上架菜品' : '替换菜品'">
              <div class="rest-modal__head">
                <h3>
                  {{ slotIsEmpty(replaceSlot) ? '上架菜品' : `替换「${replaceSlot.name || replaceSlot.dishId}」` }} · {{ slotOrderLabel(replaceSlot) }}
                </h3>
                <button type="button" class="rest-modal__close" aria-label="关闭" @click="closeReplaceDish">×</button>
              </div>
              <div class="rest-modal__body">
                <p v-if="replaceError" class="rest-msg is-error" role="alert">
                  {{ replaceError }}
                </p>
                <p v-if="replaceLoading" class="rest-empty">
                  正在读取菜谱…
                </p>
                <div v-else-if="replaceCandidates.length" class="replace-list">
                  <button
                    v-for="dish in replaceCandidates"
                    :key="`rp-${dish.dishId}`"
                    type="button"
                    class="replace-item"
                    :class="{ 'is-current': dish.isCurrentCuisine }"
                    :disabled="busy || !!replaceBusyDishId"
                    @click="submitReplaceDish(dish)"
                  >
                    <span class="replace-item__main">
                      <strong>{{ dish.name }}</strong>
                      <span class="replace-item__hint">
                        Lv.{{ dish.unlockLevel || 1 }} · {{ dish.cuisineName || dish.cuisineId }}{{ dish.isCurrentCuisine ? ' · 当前菜系' : '' }} · 熟练度 {{ dish.proficiency }}/{{ dish.proficiencyCap }}
                      </span>
                    </span>
                    <span class="replace-item__act">
                      {{ replaceBusyDishId === dish.dishId ? '提交中…' : (slotIsEmpty(replaceSlot) ? '上架' : '替换') }}
                    </span>
                  </button>
                </div>
                <p v-else class="rest-empty">
                  没有可上架的同类型已学会菜品（已上架的菜不会重复列出）。
                </p>
                <p class="rest-modal__note">
                  只会列出与当前槽位同类型（{{ Number(replaceSlot.slotType) === 1 ? '主餐' : '配餐' }}）且已学会的菜；上架后库存按服务端初始份数重置。
                </p>
              </div>
              <div class="rest-modal__foot">
                <button type="button" class="btn" :disabled="!!replaceBusyDishId" @click="closeReplaceDish">关闭</button>
              </div>
            </div>
          </div>
        </Teleport>
      </template>

      <!-- 好友：卡片墙 + 同步与缓存信息 -->
      <template v-else-if="activeTab === 'friends'">
        <div class="rest-head">
          <div>
            <h1 class="rest-head__title">好友</h1>
            <p class="rest-head__desc">只列已开店的餐厅。在架菜品、学徒与装修分来自对方快照；可学菜与学费在「偷学」页确认。</p>
          </div>
          <div class="rs-pills">
            <span class="rs-pill is-line">{{ friends.length }} 位好友已同步</span>
            <button type="button" class="btn btn--sm" :disabled="busy || friendsLoading" @click="loadFriends(true)">
              {{ friendsLoading ? '同步中…' : '同步好友' }}
            </button>
          </div>
        </div>

        <div v-if="friendsLoading && !friends.length" class="rest-state">
          <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
          <strong>读取好友餐厅…</strong>
        </div>
        <template v-else>
          <p v-if="friendsError" class="rest-msg is-error" role="alert">
            <span class="i-carbon-warning-alt" aria-hidden="true" />
            <span>{{ friendsError }}</span>
          </p>

          <div v-if="friendsWithStore.length" class="rest-friend-grid">
            <section v-for="friend in friendsWithStore" :key="friend.gid" class="rest-friend">
              <div class="rest-friend__top">
                <span class="rest-slot__tile rest-slot__tile--sm" aria-hidden="true">{{ initialOf(friend.restaurant?.name || friend.name, '友') }}</span>
                <div class="rest-friend__id">
                  <strong>{{ friend.restaurant?.name || friend.name }}</strong>
                  <span class="rest-friend__store">
                    Lv.{{ friend.restaurant?.level || '?' }} · {{ friend.restaurant?.cuisineName || '未定菜系' }} · {{ friend.name || friend.gid }}
                  </span>
                </div>
              </div>
              <div class="rs-pills">
                <span v-if="friend.source === 'scene3'" class="rs-pill is-line">系统好友</span>
                <span class="rs-pill is-brand">在架 {{ friend.restaurant?.dishCount || 0 }}/{{ friend.restaurant?.totalSlots || 0 }}</span>
                <span
                  v-if="overview?.profile?.cuisineName && friend.restaurant?.cuisineName"
                  class="rs-pill"
                  :class="friend.restaurant?.cuisineName === overview.profile.cuisineName ? 'is-brand' : 'is-warn'"
                >
                  {{ friend.restaurant?.cuisineName === overview.profile.cuisineName ? '同菜系' : '跨菜系' }}
                </span>
                <span v-if="(friend.restaurant?.learnerCount || 0) > 0" class="rs-pill is-warn">学徒 {{ friend.restaurant?.learnerCount }}</span>
                <span v-if="(friend.restaurant?.trashCount || 0) > 0" class="rs-pill is-danger">垃圾 {{ friend.restaurant?.trashCount }}</span>
              </div>
              <div class="rest-friend__acts">
                <span class="rest-friend__gain">装修 {{ friend.restaurant?.buildScore || 0 }}</span>
                <button type="button" class="btn btn--sm" :disabled="busy" @click="visitFriendRestaurant(friend)">进好友餐厅</button>
                <button type="button" class="btn btn--sm" :disabled="busy" @click="studyAt(friend)">去偷学</button>
              </div>
            </section>
          </div>
          <p v-else class="rest-empty">好友里还没有人开餐厅</p>

          <section class="rest-panel">
            <div class="rest-panel__head">
              <div>
                <h2>同步与冷却</h2>
                <p class="rest-panel__sub">
                  上次同步 {{ friendsCachedAt ? timeText(friendsCachedAt) : '--' }} · 缓存来自 Worker，同步好友才会打协议
                </p>
              </div>
              <span class="rs-pill is-line">已开店 {{ friendsWithStore.length }} / 共 {{ friends.length }}</span>
            </div>
            <div v-if="friendsWithoutStore.length" class="chip-row">
              <span
                v-for="friend in friendsWithoutStore"
                :key="friend.gid"
                class="rs-pill is-line"
                :title="friend.unavailableReason || '对方还没开餐厅'"
              >
                {{ friend.name || friend.gid }} · 未开店
              </span>
            </div>
            <p v-else class="rest-empty">所有好友都已开店</p>
          </section>
        </template>
      </template>
      <!-- 偷学：我在学 → 别人在学我 → 派学（带成本的动作放最后） -->
      <template v-else-if="activeTab === 'study'">
        <div v-if="tabLoading" class="rest-state">
          <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
          <strong>读取偷学状态…</strong>
        </div>
        <template v-else>
          <div class="rest-study">
            <div class="rest-study__grid">
            <div class="rest-head">
              <div>
                <h1 class="rest-head__title">偷学</h1>
                <p class="rest-head__desc">到点先召回，再决定今天学哪道。学费按实际学习时长结算。</p>
              </div>
              <button type="button" class="btn btn--sm btn--ghost" :disabled="busy" @click="refreshStudySilently()">刷新</button>
            </div>

            <!-- 行动带：全页唯一的主指标位（到点可召回），段序不动但视觉权重给到这里 -->
            <div class="rest-rail">
              <div class="rest-rail__primary">
                <span class="rest-rail__metric" :class="{ 'is-zero': !Number(study?.recallingCount || 0) }">{{ study?.recallingCount || 0 }}</span>
                <span class="rest-rail__copy">
                  <span class="rest-rail__label">到点可召回</span>
                  <span class="rest-rail__sub">{{ studyDueHint }}</span>
                </span>
              </div>
              <div class="rest-rail__seg">
                <span class="rest-rail__count is-warn">待交学费 {{ study?.payableCount || 0 }}</span>
                <span class="rest-rail__count is-danger">对方达曝光阈值 {{ study?.exposableCount || 0 }}</span>
              </div>
              <div class="rest-rail__acts">
                <button type="button" class="btn btn--sm" @click="focusDispatchPanel()">去派学</button>
              </div>
            </div>

            <!-- 段一：派学（带学费的动作，放最上面） -->
            <section ref="dispatchPanelRef" class="rest-panel rest-panel--quiet">
              <div class="rest-panel__head">
                <div>
                  <h2>派学</h2>
                  <p class="rest-panel__sub">选好友 → 选菜 → 确认学费。学费上限在弹窗里写清，确认前不会扣</p>
                </div>
                <span class="rs-pill is-line">同菜系学费更低</span>
              </div>
              <div v-if="studyFriendsLoading" class="rest-state rest-state--inline">
                <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
                <strong>读取好友…</strong>
              </div>
              <div v-else class="rs-pills rest-study__friends">
                <button
                  v-for="friend in studyFriends"
                  :key="friend.gid"
                  type="button"
                  class="btn btn--sm"
                  :class="{ 'is-picked': String(studyHostGid) === String(friend.gid) }"
                  @click="pickStudyHost(friend.gid, friend.hostType)"
                >
                  {{ friend.name || friend.gid }}
                  <span v-if="friend.hostType === 1" class="rs-pill is-line">系统</span>
                </button>
                <button type="button" class="btn btn--sm btn--ghost" :disabled="studyFriendsLoading" @click="loadStudyFriends(true)">
                  刷新好友
                </button>
              </div>
              <p v-if="studyFriendsError && !studyFriends.length" class="rest-empty">{{ studyFriendsError }}</p>

              <template v-if="studyHostGid">
                <div v-if="studyCandidatesLoading" class="rest-state rest-state--inline">
                  <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
                  <strong>读取可学的菜…</strong>
                </div>
                <p v-else-if="studyCandidatesError" class="rest-empty">{{ studyCandidatesError }}</p>
                <div v-else-if="studyCandidates.length" class="rest-table-wrap">
                  <table class="rest-table">
                    <thead>
                      <tr>
                        <th>可学的菜</th>
                        <th>菜系</th>
                        <th class="is-num">当前熟练度</th>
                        <th class="is-num">可学到</th>
                        <th class="is-num">学费上限</th>
                        <th class="is-num">时长</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="candidate in studyCandidates" :key="candidate.dishId">
                        <td>
                          <div class="rest-table__name">
                            <span class="rest-slot__tile rest-slot__tile--sm" aria-hidden="true">
                              <img
                                v-if="assetOk(dishIconUrl(candidate.dishId))"
                                :src="dishIconUrl(candidate.dishId)"
                                alt=""
                                @error="markAssetBroken(dishIconUrl(candidate.dishId))"
                              >
                              <template v-else>{{ initialOf(candidate.dishName, '菜') }}</template>
                            </span>
                            <span>
                              <strong>{{ candidate.dishName || candidate.dishId }}</strong>
                              <span class="rest-table__sub">
                                <template v-if="candidate.dishUnlockLevel">菜品 Lv.{{ candidate.dishUnlockLevel }} 解锁</template>
                                <template v-if="candidate.savedCost && Number(candidate.savedCost.count) > 0">
                                  <template v-if="candidate.dishUnlockLevel"> · </template>省下 {{ candidate.savedCost.count }} 金币自学成本
                                </template>
                              </span>
                            </span>
                          </div>
                        </td>
                        <td><span class="rs-pill" :class="candidate.isMyCuisine ? 'is-brand' : 'is-warn'">{{ candidate.isMyCuisine ? '同菜系' : '跨菜系' }}</span></td>
                        <td class="is-num">{{ candidate.totalProficiency }} / {{ candidate.proficiencyCap }}</td>
                        <td class="is-num">+{{ candidate.preview?.expectedProficiency || 0 }}</td>
                        <td class="is-num">{{ candidateTuition(candidate) }}</td>
                        <td class="is-num">{{ durText(Number(candidate.preview?.planStudySec || 0) * 1000) }}</td>
                        <td>
                          <button type="button" class="btn btn--sm" :disabled="busy" @click="openStudyConfirm(candidate)">派学</button>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p v-else class="rest-empty">这位好友没有可学的菜</p>
              </template>
              <p v-else class="rest-empty">点上方好友，查看他能教你的菜</p>
            </section>

            <!-- 段二：别人在学我 -->
            <section class="rest-panel">
              <div class="rest-panel__head">
                <div>
                  <h2>别人在学我 {{ study?.learners?.length || 0 }}</h2>
                  <p class="rest-panel__sub">学到曝光阈值后可以曝光，曝光会中断对方并保住自己的熟练度</p>
                </div>
                <span class="rs-pill is-danger">{{ study?.exposableCount || 0 }} 位达阈值</span>
              </div>
              <div v-if="study?.learners?.length" class="rest-table-wrap">
                <table class="rest-table">
                  <thead>
                    <tr>
                      <th>我的菜品</th>
                      <th>谁在学</th>
                      <th class="rest-table__bar-col">进度</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="learner in study.learners" :key="learner.dispatchId" :class="{ 'is-hot': learner.canExpose }">
                      <td>
                        <div class="rest-table__name">
                          <span class="rest-slot__tile rest-slot__tile--sm" aria-hidden="true">
                            <img
                              v-if="assetOk(dishIconUrl(learner.dishId))"
                              :src="dishIconUrl(learner.dishId)"
                              alt=""
                              @error="markAssetBroken(dishIconUrl(learner.dishId))"
                            >
                            <template v-else>{{ initialOf(learner.dishName, '菜') }}</template>
                          </span>
                          <span>
                            <strong>{{ learner.dishName || learner.dishId }}</strong>
                            <span class="rest-table__sub">
                              <template v-if="learner.dishUnlockLevel">菜品 Lv.{{ learner.dishUnlockLevel }} 解锁 · </template>待收学费 {{ learner.payableTuition?.count || 0 }}
                            </span>
                          </span>
                        </div>
                      </td>
                      <td>{{ learner.learnerName || learner.learnerGid }}</td>
                      <td>
                        <div class="rs-bar" :class="{ 'is-warn': learner.canExpose }">
                          <i :style="{ width: `${studyBarWidth(learner.learnedSec, learner.planStudySec)}%` }" />
                        </div>
                        <span class="rest-table__sub">
                          {{ studyBarWidth(learner.learnedSec, learner.planStudySec) }}% · 阈值 {{ exposeThresholdText(learner) }}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          class="btn btn--sm"
                          :disabled="busy || !learner.canExpose"
                          @click="openExposeConfirm(learner)"
                        >
                          {{ learner.canExpose ? '曝光' : '未达阈值' }}
                        </button>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-else class="rest-empty">现在没人来偷学</p>
            </section>

            <!-- 段三：我在学（进行中 + 已到点待召回；已学过的单独放段四） -->
            <section class="rest-panel rest-panel--focus">
              <div class="rest-panel__head">
                <div>
                  <h2>我在学 {{ activeDispatches.length }}</h2>
                  <p class="rest-panel__sub">学满或到点后召回，召回时结算熟练度与学费；已结束的记录在下面的「已学过」</p>
                </div>
                <span v-if="study?.dailyTuition?.cap" class="rs-pill is-line">
                  今日学费 {{ study.dailyTuition.earned?.count || 0 }} / {{ study.dailyTuition.cap.count }}
                </span>
              </div>
              <div v-if="activeDispatches.length" class="rest-table-wrap">
                <table class="rest-table">
                  <thead>
                    <tr>
                      <th>菜品</th>
                      <th>在哪学</th>
                      <th class="rest-table__bar-col">进度</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="record in activeDispatches"
                      :key="record.dispatchId"
                      :class="{ 'is-hot': record.canRecall, 'is-due': record.canRecall }"
                    >
                      <td>
                        <div class="rest-table__name">
                          <span class="rest-slot__tile rest-slot__tile--sm" aria-hidden="true">
                            <img
                              v-if="assetOk(dishIconUrl(record.dishId))"
                              :src="dishIconUrl(record.dishId)"
                              alt=""
                              @error="markAssetBroken(dishIconUrl(record.dishId))"
                            >
                            <template v-else>{{ initialOf(record.dishName, '菜') }}</template>
                          </span>
                          <span>
                            <strong>{{ record.dishName || record.dishId }}</strong>
                            <span class="rest-table__sub">
                              <template v-if="record.dishUnlockLevel">菜品 Lv.{{ record.dishUnlockLevel }} 解锁 · </template>
                              <template v-if="Number(record.pendingProficiency) > 0">待结 +{{ record.pendingProficiency }} · </template>
                              <template v-else-if="Number(record.gainedProficiency) > 0">已得 +{{ record.gainedProficiency }} · </template>
                              预计 +{{ record.expectedProficiency || 0 }}
                            </span>
                          </span>
                        </div>
                      </td>
                      <td>{{ friendNameOf(record.hostGid) || record.hostGid }}</td>
                      <td>
                        <div class="rs-bar" :class="{ 'is-warn': record.canRecall }">
                          <i :style="{ width: `${studyBarWidth(record.learnedSec, record.planStudySec)}%` }" />
                        </div>
                        <span class="rest-table__sub" :class="{ 'is-hot': record.canRecall }">{{ studyBarWidth(record.learnedSec, record.planStudySec) }}% · {{ recallRemainShortText(record) }} · 学费 {{ record.tuition?.count ?? '—' }}</span>
                      </td>
                      <td>
                        <div class="rest-todo__acts">
                          <button
                            type="button"
                            class="btn btn--sm"
                            :class="record.canRecall ? 'btn--primary' : ''"
                            :disabled="busy || !record.canRecall"
                            @click="runAction('/api/restaurant/study/recall', { dispatchId: record.dispatchId }, '已召回')"
                          >
                            {{ record.canRecall ? '召回' : '进行中' }}
                          </button>
                          <button
                            v-if="Number(record.pendingProficiency) > 0 || Number(record.tuition?.count || 0) > 0"
                            type="button"
                            class="btn btn--sm"
                            :disabled="busy || Number(record.pendingProficiency) <= 0"
                            @click="runAction('/api/restaurant/study/tuition', { dispatchId: record.dispatchId }, '学费已交')"
                          >
                            交学费
                          </button>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-else class="rest-empty">当前没有在学的菜</p>
            </section>

            <!-- 段四：已经学过（已召回 / 已中断，只读历史） -->
            <section class="rest-panel rest-panel--history">
              <div class="rest-panel__head">
                <div>
                  <h2>已经学过 {{ finishedDispatches.length }}</h2>
                  <p class="rest-panel__sub">已召回或已中断的偷学记录，只记结果，不能再召回</p>
                </div>
                <span v-if="finishedDispatches.length" class="rs-pill is-line">历史记录</span>
              </div>
              <div v-if="finishedDispatches.length" class="rest-table-wrap rest-table-wrap--scroll">
                <table class="rest-table rest-table--history">
                  <thead>
                    <tr>
                      <th>菜品</th>
                      <th>在哪学</th>
                      <th class="rest-table__bar-col">学了多久</th>
                      <th>结果</th>
                      <th class="is-num">熟练度</th>
                      <th>状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="record in finishedDispatches" :key="record.dispatchId">
                      <td>
                        <div class="rest-table__name">
                          <span class="rest-slot__tile rest-slot__tile--sm" aria-hidden="true">
                            <img
                              v-if="assetOk(dishIconUrl(record.dishId))"
                              :src="dishIconUrl(record.dishId)"
                              alt=""
                              @error="markAssetBroken(dishIconUrl(record.dishId))"
                            >
                            <template v-else>{{ initialOf(record.dishName, '菜') }}</template>
                          </span>
                          <span>
                            <strong>{{ record.dishName || record.dishId }}</strong>
                            <span class="rest-table__sub">
                              <template v-if="record.dishUnlockLevel">菜品 Lv.{{ record.dishUnlockLevel }} 解锁 · </template>
                              <template v-if="Number(record.tuition?.count || 0) > 0">学费 {{ record.tuition?.count }}</template>
                            </span>
                          </span>
                        </div>
                      </td>
                      <td>{{ friendNameOf(record.hostGid) || record.hostGid }}</td>
                      <td>
                        <div class="rs-bar">
                          <i :style="{ width: `${studyBarWidth(record.learnedSec, record.planStudySec)}%` }" />
                        </div>
                        <span class="rest-table__sub">
                          {{ durText(Number(record.learnedSec || 0) * 1000) }} / {{ durText(Number(record.planStudySec || 0) * 1000) }} · {{ studyBarWidth(record.learnedSec, record.planStudySec) }}%
                        </span>
                      </td>
                      <td><span class="rs-pill is-line">{{ studyEndReasonText(record.endReason) }}</span></td>
                      <td class="is-num">
                        <template v-if="Number(record.pendingProficiency) > 0">待结算 +{{ record.pendingProficiency }}</template>
                        <template v-else>+{{ record.gainedProficiency || 0 }}</template>
                      </td>
                      <td>
                        <button
                          v-if="Number(record.pendingProficiency) > 0"
                          type="button"
                          class="btn btn--sm"
                          :disabled="busy"
                          @click="runAction('/api/restaurant/study/tuition', { dispatchId: record.dispatchId }, '学费已交')"
                        >
                          交学费
                        </button>
                        <span v-else class="rest-table__sub">已完成</span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-else class="rest-empty">还没有学完的记录</p>
            </section>

            </div>
          </div>

          <!-- 派学确认 -->
          <Teleport to="body">
            <div v-if="studyTarget" class="rest-modal" role="dialog" aria-label="派学确认" @click.self="studyTarget = null">
              <div class="rest-modal__panel">
                <div class="rest-modal__head">
                  <h3>派学 · {{ studyTarget.dishName || studyTarget.dishId }}</h3>
                  <button type="button" class="rest-modal__close" aria-label="关闭" @click="studyTarget = null">×</button>
                </div>
                <div class="rest-modal__body">
                  <div class="rest-modal__row"><span>去哪学</span><b>{{ friendNameOf(studyHostGid) || studyHostGid }}</b></div>
                  <div class="rest-modal__row"><span>学费上限</span><b>{{ candidateTuition(studyTarget) }} 金币</b></div>
                  <div class="rest-modal__row"><span>可学到</span><b>+{{ studyTarget.preview?.expectedProficiency || 0 }} 熟练度</b></div>
                  <div class="rest-modal__row"><span>时长</span><b>{{ durText(Number(studyTarget.preview?.planStudySec || 0) * 1000) }}</b></div>
                  <p class="rest-modal__note">学费按实际学习时长结算，提前召回只付已学部分。扣的是美食金币，不是爆单积分。</p>
                </div>
                <div class="rest-modal__foot">
                  <button type="button" class="btn" @click="studyTarget = null">取消</button>
                  <button type="button" class="btn btn--primary" :disabled="busy" @click="confirmStudyDispatch">确认派学</button>
                </div>
              </div>
            </div>
          </Teleport>

          <!-- 曝光确认 -->
          <Teleport to="body">
            <div v-if="exposeTarget" class="rest-modal" role="dialog" aria-label="曝光确认" @click.self="exposeTarget = null">
              <div class="rest-modal__panel">
                <div class="rest-modal__head">
                  <h3>曝光 · {{ exposeTarget.dishName || exposeTarget.dishId }}</h3>
                  <button type="button" class="rest-modal__close" aria-label="关闭" @click="exposeTarget = null">×</button>
                </div>
                <div class="rest-modal__body">
                  <div class="rest-modal__row"><span>谁在学</span><b>{{ exposeTarget.learnerName || exposeTarget.learnerGid }}</b></div>
                  <div class="rest-modal__row"><span>对方进度</span><b>{{ studyBarWidth(exposeTarget.learnedSec, exposeTarget.planStudySec) }}%（阈值 {{ exposeThresholdText(exposeTarget) }}）</b></div>
                  <div class="rest-modal__row"><span>结果</span><b>对方学习中断</b></div>
                  <p class="rest-modal__note">曝光不花金币，但每天有次数上限。对方可能是现实好友，曝光前先想一下。</p>
                </div>
                <div class="rest-modal__foot">
                  <button type="button" class="btn" @click="exposeTarget = null">取消</button>
                  <button type="button" class="btn btn--primary" :disabled="busy" @click="confirmExpose">曝光</button>
                </div>
              </div>
            </div>
          </Teleport>
        </template>
      </template>
      <!-- 菜谱：统计条 + 左菜系导航 + 右筛选表 -->
      <template v-else-if="activeTab === 'recipes'">
        <div v-if="tabLoading" class="rest-state">
          <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
          <strong>读取菜谱…</strong>
        </div>
        <template v-else-if="recipes">
          <div class="rest-head">
            <div>
              <h1 class="rest-head__title">菜谱</h1>
              <p class="rest-head__desc">{{ recipeStats.total }} 道全在配置里，有进度的是你碰过的。先筛「可研发」，再按菜系一列看下去。</p>
            </div>
            <div class="rest-head__tools">
              <input
                v-model="recipeQuery"
                type="text"
                class="rest-search"
                placeholder="搜菜名"
                aria-label="搜菜名"
              >
              <div class="rest-seg" role="tablist" aria-label="菜谱筛选">
                <button
                  v-for="item in RECIPE_FILTERS"
                  :key="item.key"
                  type="button"
                  role="tab"
                  :aria-selected="recipeFilter === item.key"
                  :class="{ 'is-on': recipeFilter === item.key }"
                  @click="recipeFilter = item.key"
                >
                  {{ item.label }}
                </button>
              </div>
              <button type="button" class="btn btn--sm btn--ghost" :disabled="busy" @click="clearRecipeRedDot">清红点</button>
            </div>
          </div>

          <dl class="rs-strip">
            <div><dt>配置总数</dt><dd>{{ recipeStats.total }}<small>道</small></dd></div>
            <div><dt>已学会</dt><dd>{{ recipeStats.learned }}<small>道</small></dd></div>
            <div><dt>研发中</dt><dd>{{ recipeStats.researching }}<small>道</small></dd></div>
            <div><dt>可研发</dt><dd class="is-accent">{{ recipeStats.canResearch }}<small>道</small></dd></div>
          </dl>

          <div class="rest-recipe-split">
            <section class="rest-panel rest-cuisine">
              <div class="rest-cuisine__head">菜系</div>
              <div class="rest-cuisine__list">
                <button
                  v-for="row in recipeCuisineRows"
                  :key="row.cuisineId"
                  type="button"
                  class="rest-cuisine__item"
                  :class="{ 'is-active': selectedCuisineId === row.cuisineId }"
                  @click="selectedCuisineId = row.cuisineId"
                >
                  <span>{{ row.name }}<template v-if="row.isCurrent"> · 当前</template></span>
                  <span class="rest-cuisine__n">{{ row.learned }}/{{ row.total }}</span>
                </button>
              </div>
            </section>

            <section class="rest-panel">
              <div class="rest-panel__head">
                <div>
                  <h2>
                    {{ recipeCurrentGroup?.name || '菜谱' }} · {{ recipeFilterLabel }}
                    <template v-if="!recipeFilterActive"> {{ recipeRows.length }} 道</template>
                  </h2>
                  <p class="rest-panel__sub">
                    当前菜系 {{ overview?.profile?.cuisineName || '未定' }} · 研发只开放当前菜系 · 到点自动学会（可用时钟加速） · 换菜系 {{ recipes.cuisineChangesUsed }} 次
                  </p>
                </div>
                <button v-if="recipeFilterActive" type="button" class="btn btn--sm btn--ghost" @click="clearRecipeFilters">清空筛选</button>
                <span v-else class="rs-pill is-line">研发按配方扣食材</span>
              </div>

              <div v-if="recipeRows.length" class="rest-table-wrap">
                <table class="rest-table">
                  <thead>
                    <tr>
                      <th>菜品</th>
                      <th class="is-num">熟练度</th>
                      <th class="is-num">单份售价</th>
                      <th class="is-num">烹饪时长</th>
                      <th>状态</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="recipe in recipeRows" :key="recipe.dishId" :class="{ 'is-hot': canResearch(recipe) }">
                      <td>
                        <div class="rest-table__name">
                          <span class="rest-slot__tile rest-slot__tile--sm" aria-hidden="true">
                            <img
                              v-if="assetOk(dishIconUrl(recipe.dishId))"
                              :src="dishIconUrl(recipe.dishId)"
                              alt=""
                              loading="lazy"
                              @error="markAssetBroken(dishIconUrl(recipe.dishId))"
                            >
                            <template v-else>{{ initialOf(recipe.name, '菜') }}</template>
                          </span>
                          <span>
                            <strong>{{ recipe.name || recipe.dishId }}</strong>
                            <span v-if="recipe.trial?.ingredients?.length" class="rest-table__sub">
                              配料 {{ recipe.trial.ingredients.length }} 种<template v-if="recipe.trial.failCount"> · 试做失败 {{ recipe.trial.failCount }} 次</template>
                            </span>
                            <span v-else-if="recipe.cond" class="rest-table__sub">{{ recipe.cond }}</span>
                            <span v-else-if="recipe.dishType" class="rest-table__sub">{{ recipe.dishType }}</span>
                          </span>
                        </div>
                      </td>
                      <td class="is-num">
                        <template v-if="recipe.hasProgress !== false">{{ recipe.proficiency }} / {{ recipe.proficiencyCap }}</template>
                        <template v-else>—</template>
                      </td>
                      <td class="is-num">{{ recipe.sellPrice?.count ?? '—' }}</td>
                      <td class="is-num">{{ durText(recipe.cookTimeMs) }}</td>
                      <td>
                        <span class="rs-pill" :class="recipePillTone(recipe)">{{ recipeStateText(recipe) }}</span>
                        <span v-if="isResearching(recipe) && researchRemainText(recipe)" class="rest-table__sub">{{ researchRemainText(recipe) }}</span>
                      </td>
                      <td>
                        <div class="rs-pills">
                          <button
                            v-if="canResearch(recipe)"
                            type="button"
                            class="btn btn--sm btn--primary"
                            :disabled="busy || researchingDishId === recipe.dishId"
                            @click="openResearch(recipe)"
                          >
                            {{ researchingDishId === recipe.dishId ? '研发中…' : '研发' }}
                          </button>
                          <button
                            v-else-if="recipe.learned"
                            type="button"
                            class="btn btn--sm"
                            @click="goSection('business')"
                          >
                            上架 / 补货
                          </button>
                          <button
                            v-else-if="isResearching(recipe)"
                            type="button"
                            class="btn btn--sm btn--primary"
                            :disabled="busy || speedingDishId === recipe.dishId"
                            title="消耗 1 个时钟道具（1035）缩短研发时间"
                            @click="speedUpRecipeResearch(recipe, 1)"
                          >
                            {{ speedingDishId === recipe.dishId ? '加速中…' : '时钟加速' }}
                          </button>
                          <button v-else type="button" class="btn btn--sm" disabled>研发</button>
                          <button
                            v-if="!recipe.learned && recipe.hasProgress !== false && !isResearching(recipe)"
                            type="button"
                            class="btn btn--sm"
                            :disabled="busy"
                            @click="openTrial(recipe)"
                          >
                            试做
                          </button>
                          <button
                            v-if="recipe.trial?.canReveal || isRecipeRevealed(recipe)"
                            type="button"
                            class="btn btn--sm"
                            :class="{ 'btn--primary': recipe.trial?.canReveal && !isRecipeRevealed(recipe) }"
                            :disabled="busy || revealingDishId === recipe.dishId"
                            @click="revealRecipe(recipe)"
                          >
                            {{ revealingDishId === recipe.dishId ? '揭示中…' : (isRecipeRevealed(recipe) ? '已揭示 · 查看' : '查看配方') }}
                          </button>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div v-else class="rest-empty-box">
                <strong>这个筛选下没有菜</strong>
                <p>当前条件：{{ recipeCurrentGroup?.name || '全部菜系' }} · {{ recipeFilterLabel }}<template v-if="recipeQuery.trim()"> · 关键词「{{ recipeQuery.trim() }}」</template>。换个菜系或清掉关键词。</p>
                <button type="button" class="btn btn--sm" @click="clearRecipeFilters">清空筛选</button>
              </div>
            </section>
          </div>

          <!-- 研发确认 -->
          <Teleport to="body">
            <div v-if="researchTarget" class="rest-modal" role="dialog" aria-label="研发确认" @click.self="researchTarget = null">
              <div class="rest-modal__panel">
                <div class="rest-modal__head">
                  <h3>研发 · {{ researchTarget.name || researchTarget.dishId }}</h3>
                  <button type="button" class="rest-modal__close" aria-label="关闭" @click="researchTarget = null">×</button>
                </div>
                <div class="rest-modal__body">
                  <div class="rest-modal__row"><span>研发消耗</span><b>{{ researchTarget.researchCost ? `${researchTarget.researchCost.count} 美食金币` : '按配方扣食材' }}</b></div>
                  <div class="rest-modal__row"><span>研发时长</span><b>{{ durText(researchTarget.researchTimeMs || 0) }}</b></div>
                  <div class="rest-modal__row"><span>当前熟练度</span><b>{{ researchTarget.proficiency }} / {{ researchTarget.proficiencyCap }}</b></div>
                  <p class="rest-modal__note">开始后按配方扣一次消耗，到点由服务端自动结算成「已学会」，也可用时钟道具（1035）加速。</p>
                </div>
                <div class="rest-modal__foot">
                  <button type="button" class="btn" @click="researchTarget = null">取消</button>
                  <button type="button" class="btn btn--primary" :disabled="busy" @click="confirmResearch()">开始研发</button>
                </div>
              </div>
            </div>
          </Teleport>

          <!-- 试做：选食材提交 TrialRecipe -->
          <Teleport to="body">
            <div v-if="trialTarget" class="rest-modal" role="dialog" aria-label="试做" @click.self="trialTarget = null">
              <div class="rest-modal__panel">
                <div class="rest-modal__head">
                  <h3>试做 · {{ trialTarget.name || trialTarget.dishId }}</h3>
                  <button type="button" class="rest-modal__close" aria-label="关闭" @click="trialTarget = null">×</button>
                </div>
                <div class="rest-modal__body">
                  <p class="rest-modal__note">勾选食材提交一次试做；失败累计到一定次数后可查看配方。</p>
                  <input v-model="trialQuery" type="text" class="rest-search" placeholder="搜食材名 / ID" aria-label="搜食材">
                  <div class="rest-ing-grid">
                    <button
                      v-for="item in trialIngredientOptions"
                      :key="item.ingredientId"
                      type="button"
                      class="rs-pill"
                      :class="trialSelected.includes(String(item.ingredientId)) ? 'is-accent' : 'is-line'"
                      @click="toggleTrialIngredient(String(item.ingredientId))"
                    >
                      {{ item.name || `#${item.ingredientId}` }}
                    </button>
                  </div>
                  <p class="rest-modal__note">已选 {{ trialSelected.length }} 种食材</p>
                </div>
                <div class="rest-modal__foot">
                  <button type="button" class="btn" @click="trialTarget = null">取消</button>
                  <button type="button" class="btn btn--primary" :disabled="busy || !trialSelected.length" @click="confirmTrial">提交试做</button>
                </div>
              </div>
            </div>
          </Teleport>

          <!-- 配方揭示结果：食材清单 + 本次消耗 -->
          <Teleport to="body">
            <div v-if="revealTarget" class="rest-modal" role="dialog" aria-label="已揭示配方" @click.self="revealTarget = null">
              <div class="rest-modal__panel">
                <div class="rest-modal__head">
                  <h3>配方 · {{ revealTarget.dishName }}</h3>
                  <button type="button" class="rest-modal__close" aria-label="关闭" @click="revealTarget = null">×</button>
                </div>
                <div class="rest-modal__body">
                  <p class="rest-modal__note">这道菜需要的食材（共 {{ revealTarget.ingredients.length }} 种）：</p>
                  <div v-if="revealTarget.ingredients.length" class="rest-ing-grid">
                    <span
                      v-for="item in revealTarget.ingredients"
                      :key="item.ingredientId"
                      class="rs-pill is-line"
                    >
                      {{ item.name || `#${item.ingredientId}` }}
                    </span>
                  </div>
                  <p v-else class="rest-modal__note">服务端没有返回食材清单。</p>
                  <div v-if="revealTarget.costs.length" class="rest-modal__row">
                    <span>本次消耗</span>
                    <b>
                      <template v-for="(item, idx) in revealTarget.costs" :key="item.id">
                        <template v-if="idx">、</template>{{ item.name || item.id }}×{{ item.count }}
                      </template>
                    </b>
                  </div>
                  <p v-if="revealTarget.notice" class="rest-modal__note">{{ revealTarget.notice }}</p>
                </div>
                <div class="rest-modal__foot">
                  <button type="button" class="btn btn--primary" @click="revealTarget = null">知道了</button>
                </div>
              </div>
            </div>
          </Teleport>
        </template>
      </template>
      <!-- 雇员：工资概览 → 在岗 → 候选（无雇用 API，只展示代价） -->
      <template v-else-if="activeTab === 'staff'">
        <div v-if="tabLoading" class="rest-state">
          <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
          <strong>读取雇员…</strong>
        </div>
        <template v-else-if="staff">
          <div class="rest-head">
            <div>
              <h1 class="rest-head__title">雇员</h1>
              <p class="rest-head__desc">在岗 {{ staff.staffs.length }} / {{ staff.limit }}。工资不领不能调岗，招人前先看岗位空缺。</p>
            </div>
            <div class="rs-pills">
              <span class="rs-pill" :class="Number(staff.overview?.unclaimedWage || 0) > 0 ? 'is-warn' : 'is-line'">
                {{ Number(staff.overview?.unclaimedWage || 0) > 0 ? `待领工资 ${staff.overview?.unclaimedWage}` : '暂无待领工资' }}
              </span>
              <button
                type="button"
                class="btn btn--sm btn--primary"
                :disabled="busy || Number(staff.overview?.unclaimedWage || 0) <= 0"
                :title="Number(staff.overview?.unclaimedWage || 0) <= 0 ? '工资未到结算点或已领取，暂不可领' : ''"
                @click="runAction('/api/restaurant/wage/claim', {}, '工资已领取')"
              >
                领全部工资
              </button>
            </div>
          </div>

          <dl class="rs-strip">
            <div><dt>在岗</dt><dd>{{ staff.staffs.length }}<small>/ {{ staff.limit }}</small></dd></div>
            <div><dt>应付工资</dt><dd>{{ staff.overview?.totalWage || 0 }}<small>金币</small></dd></div>
            <div><dt>待领工资</dt><dd class="is-warn">{{ staff.overview?.unclaimedWage || 0 }}</dd></div>
            <div><dt>岗位空缺</dt><dd>{{ Math.max(0, staff.limit - staff.staffs.length) }}<small>个</small></dd></div>
          </dl>

          <section class="rest-panel">
            <div class="rest-panel__head">
              <div>
                <h2>在岗</h2>
                <p class="rest-panel__sub">任期到了会自动离岗，续约要重新招聘</p>
              </div>
              <span class="rs-pill is-line">{{ staff.staffs.length }} 人在岗</span>
            </div>
            <div v-if="staff.staffs.length" class="rest-table-wrap">
              <table class="rest-table">
                <thead>
                  <tr>
                    <th>雇员</th>
                    <th>岗位</th>
                    <th class="is-num">任期至</th>
                    <th>加成</th>
                    <th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="member in staff.staffs" :key="member.employmentId || member.staffId">
                    <td>
                      <div class="rest-table__name">
                        <span class="row__avatar" aria-hidden="true">
                          <img v-if="avatarOk(member.avatarUrl)" :src="member.avatarUrl" alt="" @error="markAvatarBroken(member.avatarUrl)">
                          <span v-else>{{ initialOf(member.name, '员') }}</span>
                        </span>
                        <span>
                          <strong>{{ member.name || member.staffId }}</strong>
                          <span class="rest-table__sub">{{ member.jobName }}</span>
                        </span>
                      </div>
                    </td>
                    <td>{{ member.jobName }}</td>
                    <td class="is-num">{{ endAtText(member.endAt) }}</td>
                    <td>
                      <div class="rs-pills">
                        <span v-for="b in member.buffs" :key="b.cfgId" class="rs-pill is-brand" :title="b.desc">{{ b.name }}</span>
                        <span v-if="!member.buffs.length" class="rs-pill is-line">无 Buff</span>
                      </div>
                    </td>
                    <td><span class="rs-pill" :class="member.canChangeJob ? 'is-warn' : 'is-line'">{{ member.canChangeJob ? '可调岗' : '在岗' }}</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-else class="rest-empty">还没有雇员</p>
          </section>

          <section class="rest-panel">
            <div class="rest-panel__head">
              <div>
                <h2>候选雇员 {{ staff.candidates.length }}</h2>
                <p class="rest-panel__sub">刷新人选要在游戏内完成；雇用在右侧直接发 HireStaff，会按服务端扣费</p>
              </div>
              <span class="rs-pill is-line">占在岗名额</span>
            </div>
            <div v-if="staff.candidates.length" class="rest-table-wrap">
              <table class="rest-table">
                <thead>
                  <tr>
                    <th>候选人</th>
                    <th>岗位</th>
                    <th>档位</th>
                    <th class="is-num">雇佣代价</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="candidate in staff.candidates" :key="candidateRowKey(candidate)">
                    <td>
                      <div class="rest-table__name">
                        <span class="rest-slot__tile rest-slot__tile--sm" aria-hidden="true">
                          <img v-if="avatarOk(candidate.avatarUrl || '')" :src="candidate.avatarUrl" alt="" @error="markAvatarBroken(candidate.avatarUrl || '')">
                          <template v-else>{{ initialOf(candidate.name, '聘') }}</template>
                        </span>
                        <strong>{{ candidate.name || candidate.staffId }}</strong>
                      </div>
                    </td>
                    <td>{{ candidateJobLabel(candidate) }}</td>
                    <td><span class="rs-pill" :class="candidateTierLabel(candidate) === '未知档位' ? 'is-line' : 'is-brand'">{{ candidateTierLabel(candidate) }}</span></td>
                    <td class="is-num">{{ hireCostText(candidate.hireCost) }}</td>
                    <td>
                      <button
                        type="button"
                        class="btn btn--sm btn--primary"
                        :disabled="busy || !candidate.cfgId"
                        :title="candidate.cfgId ? '' : '服务端没有返回可雇用的 cfgId'"
                        @click="openHire(candidate)"
                      >
                        雇用
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-else class="rest-empty">暂无候选（招聘刷新人选要回游戏操作）</p>
          </section>

          <!-- 雇用确认 -->
          <Teleport to="body">
            <div v-if="hireTarget" class="rest-modal" role="dialog" aria-label="雇用确认" @click.self="hireTarget = null">
              <div class="rest-modal__panel">
                <div class="rest-modal__head">
                  <h3>雇用 · {{ hireTarget.name || hireTarget.staffId }}</h3>
                  <button type="button" class="rest-modal__close" aria-label="关闭" @click="hireTarget = null">×</button>
                </div>
                <div class="rest-modal__body">
                  <div class="rest-modal__row"><span>岗位</span><b>{{ candidateJobLabel(hireTarget) }}</b></div>
                  <div class="rest-modal__row"><span>档位</span><b>{{ candidateTierLabel(hireTarget) }}</b></div>
                  <div class="rest-modal__row"><span>雇佣代价</span><b>{{ hireCostText(hireTarget.hireCost) }}</b></div>
                  <div v-if="(hireTarget.hireCosts?.length || 0) > 1" class="rest-modal__row">
                    <span>可选档位</span>
                    <b>{{ hireTarget.hireCosts!.map(tier => `${tier.tierName || `档位 ${tier.tierId}`} ${hireCostText({ itemId: tier.itemId, count: tier.count })}`).join(' · ') }}</b>
                  </div>
                  <p class="rest-modal__note">
                    雇用会按服务端结果扣费并占用在岗名额{{ (hireTarget.hireCosts?.length || 0) > 1 ? '；这里按最短档下单，要换长档请在游戏内雇' : '' }}。
                  </p>
                </div>
                <div class="rest-modal__foot">
                  <button type="button" class="btn" @click="hireTarget = null">取消</button>
                  <button type="button" class="btn btn--primary" :disabled="busy" @click="confirmHire">确认雇用</button>
                </div>
              </div>
            </div>
          </Teleport>
        </template>
      </template>
      <!-- 装修：评分条 → 类型上限 + 扩建/布局 → 图鉴折叠 -->
      <template v-else-if="activeTab === 'build'">
        <div v-if="tabLoading" class="rest-state">
          <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
          <strong>读取装修…</strong>
        </div>
        <template v-else-if="build">
          <div class="rest-head">
            <div>
              <h1 class="rest-head__title">装修</h1>
              <p class="rest-head__desc">评分决定装修等级，等级决定能扩建到几级。家具按类型有上限，超了就摆不下。</p>
            </div>
            <div class="rs-pills">
              <span class="rs-pill is-brand">评分 {{ build.build?.score?.buildScore || 0 }}</span>
              <span class="rs-pill is-line">装修等级 {{ build.build?.score?.decorLevel ?? 0 }}</span>
            </div>
          </div>

          <dl class="rs-strip">
            <div><dt>装修评分</dt><dd>{{ build.build?.score?.buildScore || 0 }}<small>/ {{ (Number(build.build?.score?.buildScore || 0) * 1.1).toFixed(0) }}</small></dd></div>
            <div><dt>家具总数</dt><dd>{{ build.inventory?.totalCount || 0 }}<small>件</small></dd></div>
            <div><dt>当前布局</dt><dd class="is-text">{{ build.build?.layout?.name || '--' }}<small>{{ build.build?.layout?.furnitureCount || 0 }} 件</small></dd></div>
            <div><dt>下级扩建</dt><dd class="is-text">{{ build.build?.expansion?.nextLevelCost?.count || '已满级' }}<small>{{ build.build?.expansion?.nextLevelCost ? `×${build.build.expansion.nextLevelCost.itemId}` : '' }}</small></dd></div>
          </dl>

          <div class="rest-build-split">
            <section class="rest-panel">
              <div class="rest-panel__head">
                <div>
                  <h2>家具库存</h2>
                  <p class="rest-panel__sub">按类型统计件数，接近上限时先扩家具位再买</p>
                </div>
                <span class="rs-pill is-line">共 {{ build.inventory?.totalCount || 0 }} 件</span>
              </div>
              <div v-if="furnitureTypeRows.length" class="rest-type-bars">
                <div v-for="row in furnitureTypeRows" :key="row.typeId" class="rest-type-bar">
                  <span>{{ row.name }}</span>
                  <div class="rs-bar" :class="{ 'is-warn': row.isNearLimit }"><i :style="{ width: `${row.percent}%` }" /></div>
                  <span class="rest-type-bar__n" :class="{ 'is-warn': row.isNearLimit }">{{ row.owned }} / {{ row.limit }}</span>
                </div>
              </div>
              <p v-else class="rest-empty">服务端没有返回按类型的家具上限</p>
              <div v-if="furnitureTypeNearLimit.length" class="rest-legend">
                <span class="rs-dot is-warn" aria-hidden="true" />
                <span>{{ furnitureTypeNearLimit.map(row => row.name).join('、') }}快满，再买要先进扩建</span>
              </div>
              <div class="rest-sub-title">已拥有明细（{{ furnitureStockRows.length }} 种）</div>
              <div v-if="furnitureStockRows.length" class="tile-grid">
                <div v-for="item in furnitureStockRows" :key="item.furnitureId" class="tile">
                  <div class="tile__skins">
                    <span
                      v-for="skin in item.skins"
                      :key="skin.skinId"
                      class="tile__icon"
                      :title="`皮肤 ${skin.skinId} · ${skin.count} 件`"
                      aria-hidden="true"
                    >
                      <img
                        v-if="assetOk(furnitureIconUrl(skin.skinId))"
                        :src="furnitureIconUrl(skin.skinId)"
                        alt=""
                        loading="lazy"
                        @error="markAssetBroken(furnitureIconUrl(skin.skinId))"
                      >
                      <span v-else class="i-carbon-cube" />
                    </span>
                  </div>
                  <span class="tile__label">{{ item.furnitureType || item.name }}</span>
                  <strong class="tile__value">×{{ item.count }}</strong>
                  <span class="tile__hint">#{{ item.furnitureId }} · {{ item.skins.length }} 种皮肤</span>
                </div>
              </div>
              <p v-else class="rest-empty">没有家具（服务端没返回家具实例）</p>
            </section>

            <div class="rest-stack">
              <section class="rest-panel">
                <div class="rest-panel__head"><h2>扩建</h2></div>
                <dl class="rest-kv">
                  <div><dt>当前等级</dt><dd>Lv.{{ build.build?.expansion?.level ?? 0 }}</dd></div>
                  <div><dt>下级所需</dt><dd>{{ build.build?.expansion?.nextLevelCost?.count || '已满级' }} {{ build.build?.expansion?.nextLevelCost?.itemId || '' }}</dd></div>
                  <div><dt>装修评分</dt><dd>{{ build.build?.score?.buildScore || 0 }}</dd></div>
                  <div><dt>装修等级</dt><dd>{{ build.build?.score?.buildLevel ?? 0 }}</dd></div>
                </dl>
                <button type="button" class="btn" style="width:100%" disabled>扩建（需回游戏内操作）</button>
              </section>

              <section class="rest-panel">
                <div class="rest-panel__head">
                  <h2>布局方案 {{ build.layouts?.length || 0 }}</h2>
                </div>
                <div v-if="build.layouts?.length" class="rest-legend-list">
                  <div v-for="layout in build.layouts" :key="layout.layoutId" class="rest-order">
                    <span class="rs-dot" :class="layout.active ? '' : 'is-line'" aria-hidden="true" />
                    <div class="rest-order__main">
                      <strong>{{ layout.name || layout.layoutId }}</strong>
                      <div class="rest-order__meta">{{ layout.furnitureCount }} 件 · 槽位 {{ layout.slot }}</div>
                    </div>
                    <span class="rs-pill" :class="layout.active ? 'is-brand' : 'is-line'">{{ layout.active ? '当前' : '未启用' }}</span>
                  </div>
                </div>
                <p v-else class="rest-empty">当前布局：{{ build.build?.layout?.name || '--' }}</p>
              </section>
            </div>
          </div>

          <!-- 布局保存：勾选家具 + 坐标 → 预览评分 / 保存 -->
          <section v-if="layoutDraft.length" class="rest-panel">
            <div class="rest-panel__head">
              <div>
                <h2>保存布局（已勾选 {{ layoutSelectedCount }} / {{ layoutDraft.length }} 件）</h2>
                <p class="rest-panel__sub">勾选要摆放的家具并填坐标，先预览评分再保存；保存会按服务端扣装修消耗。</p>
              </div>
              <div class="rs-pills">
                <input v-model="layoutName" type="text" class="rest-search" maxlength="20" placeholder="布局名称" aria-label="布局名称">
                <button type="button" class="btn btn--sm" :disabled="busy || !layoutSelectedCount" @click="previewLayoutDraft">预览评分</button>
                <button type="button" class="btn btn--sm btn--primary" :disabled="busy || !layoutSelectedCount" @click="saveLayoutDraft">保存布局</button>
              </div>
            </div>
            <div class="rest-table-wrap">
              <table class="rest-table">
                <thead>
                  <tr>
                    <th>摆放</th>
                    <th>家具实例</th>
                    <th class="is-num">区域</th>
                    <th class="is-num">X</th>
                    <th class="is-num">Y</th>
                    <th class="is-num">朝向</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in layoutDraft" :key="row.instanceId">
                    <td><input v-model="row.selected" type="checkbox" :aria-label="`摆放 ${row.instanceId}`"></td>
                    <td>#{{ row.instanceId }} · 家具 {{ row.furnitureId }}</td>
                    <td class="is-num"><input v-model.number="row.zoneId" type="number" min="1" max="99" class="rest-num"></td>
                    <td class="is-num"><input v-model.number="row.x" type="number" min="0" max="99" class="rest-num"></td>
                    <td class="is-num"><input v-model.number="row.y" type="number" min="0" max="99" class="rest-num"></td>
                    <td class="is-num"><input v-model.number="row.direction" type="number" min="0" max="9" class="rest-num"></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section v-if="catalogFurnitureWithSkins.length" class="rest-panel">
            <details>
              <summary class="rest-detail__summary">
                <strong>家具图鉴 {{ catalogFurnitureWithSkins.length }} 件</strong>
                <span class="rest-panel__sub">点开看全部皮肤 · 已拥有的皮肤标绿</span>
              </summary>
              <div class="tile-grid tile-grid--wide" style="margin-top:16px">
                <div
                  v-for="item in catalogFurnitureWithSkins"
                  :key="item.id"
                  class="tile tile--catalog"
                  :class="{ 'is-owned': item.owned > 0 }"
                >
                  <div class="slot__top">
                    <span class="rest-slot__pos">{{ item.furnitureType }}</span>
                    <span class="rs-pill is-line">评分 {{ item.score }}</span>
                  </div>
                  <strong class="tile__label">{{ item.furnitureType }} #{{ item.id }}</strong>
                  <div class="skin-grid">
                    <span
                      v-for="skin in item.skins"
                      :key="skin.skinId"
                      class="rest-skin"
                      :class="{ 'is-owned': item.ownedSkins.some(s => String(s.skinId) === String(skin.skinId)) }"
                      :title="`皮肤 ${skin.skinId}`"
                    >
                      <img
                        v-if="assetOk(furnitureIconUrl(skin.skinId))"
                        :src="furnitureIconUrl(skin.skinId)"
                        alt=""
                        loading="lazy"
                        @error="markAssetBroken(furnitureIconUrl(skin.skinId))"
                      >
                      <span v-else>{{ String(skin.skinId).slice(-2) }}</span>
                    </span>
                  </div>
                  <span class="tile__hint">已有 {{ item.ownedSkins.length }} / {{ item.skins.length }} 款皮肤 · 共 {{ item.owned }} 件</span>
                </div>
              </div>
            </details>
          </section>
        </template>
      </template>
      <!-- 商城：餐厅礼包商店（8）与限时商店（9） -->
      <template v-else-if="activeTab === 'mall'">
        <div v-if="tabLoading" class="rest-state">
          <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
          <strong>读取餐厅商城…</strong>
        </div>
        <template v-else-if="mall">
          <div class="rest-head">
            <div>
              <h1 class="rest-head__title">商城</h1>
              <p class="rest-head__desc">餐厅礼包商店与限时商店，限购与折扣按服务端实时数据。</p>
            </div>
            <div class="rs-pills">
              <button type="button" class="btn btn--sm" :disabled="busy" @click="refreshMall">刷新商城</button>
            </div>
          </div>

          <div class="rest-seg" role="tablist" aria-label="商城页签">
            <button
              v-for="tab in mall.tabs"
              :key="tab.slotType"
              type="button"
              role="tab"
              :aria-selected="mallActiveTab?.slotType === tab.slotType"
              :class="{ 'is-on': mallActiveTab?.slotType === tab.slotType }"
              @click="mallSlot = tab.slotType"
            >
              {{ tab.name }}（{{ tab.products.length }}）
            </button>
          </div>

          <template v-if="mallActiveTab">
            <p v-if="mallActiveTab.error" class="rest-msg is-error" role="alert">
              <span class="i-carbon-warning-alt" aria-hidden="true" />
              <span>{{ mallActiveTab.error }}</span>
            </p>
            <div v-if="mallActiveTab.products.length" class="rest-mall-grid">
              <section v-for="product in mallActiveTab.products" :key="`${product.slotType}-${product.productId}`" class="rest-mall-card">
                <div class="rest-mall-card__top">
                  <strong>{{ product.name }}</strong>
                  <span v-if="product.hasDiscount" class="rs-pill is-warn">折后 {{ product.price.count }}</span>
                  <span v-else-if="product.isFree" class="rs-pill is-brand">免费</span>
                  <span v-else class="rs-pill is-line">{{ product.price.count }} {{ product.price.name || product.price.itemId }}</span>
                </div>
                <div class="rest-mall-card__rewards">
                  <span v-for="(reward, idx) in product.rewards" :key="idx" class="rs-pill is-line">
                    {{ reward.name || `#${reward.id}` }} ×{{ reward.count }}
                  </span>
                </div>
                <div class="rest-mall-card__meta">
                  <span>限购 {{ product.restrictionText }}</span>
                  <span v-if="!product.canBuy" class="is-warn">{{ product.unavailableReason }}</span>
                </div>
                <button
                  type="button"
                  class="btn btn--sm btn--primary"
                  :disabled="busy || !product.canBuy"
                  @click="buyMallProduct(product)"
                >
                  {{ product.isFree ? '领取' : (product.canBuy ? '购买' : (product.unavailableReason || '不可购买')) }}
                </button>
              </section>
            </div>
            <p v-else class="rest-empty">这个商店现在没有商品</p>
          </template>
        </template>
        <p v-else class="rest-empty">商城数据还没读到，点刷新重试</p>
      </template>
      <!-- 我的任务：成长 / 日常双列，唯一强调「可领 N」 -->
      <template v-else-if="activeTab === 'tasks'">
        <div v-if="tabLoading" class="rest-state">
          <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
          <strong>读取餐厅任务…</strong>
        </div>
        <template v-else>
          <div class="rest-head">
            <div>
              <h1 class="rest-head__title">我的任务</h1>
              <p class="rest-head__desc">成长任务是长线，日常任务每天 05:00 刷新。可领的先领，别等到过期。</p>
            </div>
            <div class="rs-pills">
              <span class="rs-pill is-accent">可领 {{ claimableTasks.length }}</span>
              <button
                type="button"
                class="btn btn--sm btn--primary"
                :disabled="busy || restaurantTaskClaiming || !claimableTasks.length"
                @click="claimRestaurantTasks"
              >
                {{ restaurantTaskClaiming ? '领取中…' : '领取全部' }}
              </button>
              <button type="button" class="btn btn--sm btn--ghost" :disabled="restaurantTasksLoading" @click="loadTaskProgress">
                刷新
              </button>
            </div>
          </div>

          <!-- 活动：开业大吉（ActivityBodyTask 124）与爆单计划（growth_fund 122） -->
          <div v-if="activities && (activities.opening || activities.battlePass)" class="rest-act-grid">
            <section v-if="activities.opening" class="rest-panel">
              <div class="rest-panel__head">
                <div>
                  <h2>{{ activities.opening.title }}</h2>
                  <p class="rest-panel__sub">
                    积分 {{ activities.opening.tierPoints }} · 可领任务 {{ activities.opening.claimableTaskCount }} · 可领阶段 {{ activities.opening.claimableTierCount }}
                  </p>
                </div>
                <button
                  type="button"
                  class="btn btn--sm btn--primary"
                  :disabled="busy || (!activities.opening.claimableTaskCount && !activities.opening.claimableTierCount)"
                  @click="claimOpeningAll"
                >
                  一键领取
                </button>
              </div>
              <div v-if="activities.opening.tasks.length" class="rest-task-list">
                <div
                  v-for="task in activities.opening.tasks"
                  :key="`ot-${task.taskId}`"
                  class="rest-task"
                  :class="{ 'is-claimable': task.canClaim, 'is-claimed': task.claimed }"
                >
                  <div class="rest-task__main">
                    <strong>{{ task.desc || `任务 ${task.taskId}` }}</strong>
                    <div class="rest-task__meta">
                      <span class="rest-task__num">{{ task.progress }} / {{ task.target }}</span>
                      <span v-if="task.rewards.length" class="rest-task__reward">
                        +{{ task.rewards.map((r: any) => `${r.name}×${r.count}`).join(' · ') }}
                      </span>
                      <span class="rs-pill" :class="task.canClaim ? 'is-accent' : (task.claimed ? 'is-brand' : 'is-line')">
                        {{ task.canClaim ? '待领取' : (task.claimed ? '已领取' : (task.locked ? '未解锁' : '进行中')) }}
                      </span>
                    </div>
                  </div>
                  <button
                    v-if="task.canClaim"
                    type="button"
                    class="btn btn--sm btn--primary"
                    :disabled="busy"
                    @click="claimOpeningTask(task.taskId)"
                  >
                    领取
                  </button>
                  <button v-else type="button" class="btn btn--sm" disabled>{{ task.claimed ? '已领' : '—' }}</button>
                </div>
              </div>
              <p v-else class="rest-empty">暂无开业大吉任务</p>
              <div v-if="activities.opening.tiers.length" class="chip-row" style="margin-top:12px">
                <button
                  v-for="tier in activities.opening.tiers"
                  :key="`otier-${tier.tierId}`"
                  type="button"
                  class="btn btn--sm"
                  :class="tier.canClaim ? 'btn--primary' : ''"
                  :disabled="busy || !tier.canClaim"
                  @click="claimOpeningTier(tier.tierId)"
                >
                  阶段 {{ tier.threshold }} · {{ tier.canClaim ? '领取' : (tier.claimed ? '已领' : (tier.locked ? '未解锁' : '未达成')) }}
                </button>
              </div>
            </section>

            <section v-if="activities.battlePass" class="rest-panel">
              <div class="rest-panel__head">
                <div>
                  <h2>{{ activities.battlePass.title }}</h2>
                  <p class="rest-panel__sub">
                    Lv.{{ activities.battlePass.level }} · 积分 {{ activities.battlePass.score }}<template v-if="activities.battlePass.scoreItemName">（{{ activities.battlePass.scoreItemName }}）</template>
                    <template v-if="!activities.battlePass.unlocked"> · 未解锁</template>
                  </p>
                </div>
                <button
                  type="button"
                  class="btn btn--sm btn--primary"
                  :disabled="busy || !activities.battlePass.claimableCount"
                  @click="claimBattlePassAll"
                >
                  一键领取（{{ activities.battlePass.claimableCount }}）
                </button>
              </div>
              <div v-if="activities.battlePass.tiers.length" class="rest-task-list">
                <div
                  v-for="tier in activities.battlePass.tiers"
                  :key="`bp-${tier.groupId}-${tier.tierId}`"
                  class="rest-task"
                  :class="{ 'is-claimable': tier.canClaim, 'is-claimed': tier.freeClaimed && tier.paidClaimed }"
                >
                  <div class="rest-task__main">
                    <strong>第 {{ tier.tierId }} 档</strong>
                    <div class="rest-task__meta">
                      <span v-if="tier.freeRewards.length" class="rest-task__reward">
                        免费 {{ tier.freeRewards.map((r: any) => `${r.name}×${r.count}`).join(' · ') }}
                      </span>
                      <span v-if="tier.paidRewards.length" class="rest-task__reward">
                        付费 {{ tier.paidRewards.map((r: any) => `${r.name}×${r.count}`).join(' · ') }}
                      </span>
                      <span class="rs-pill" :class="tier.canClaim ? 'is-accent' : (tier.reached ? 'is-brand' : 'is-line')">
                        {{ tier.canClaim ? '待领取' : (tier.reached ? '已达成' : '未达成') }}
                      </span>
                    </div>
                  </div>
                  <button
                    v-if="tier.canClaim"
                    type="button"
                    class="btn btn--sm btn--primary"
                    :disabled="busy"
                    @click="claimBattlePassTier(tier.tierId)"
                  >
                    领取
                  </button>
                  <button v-else type="button" class="btn btn--sm" disabled>{{ tier.freeClaimed ? '已领' : '—' }}</button>
                </div>
              </div>
              <p v-else class="rest-empty">暂无爆单计划档位</p>
            </section>
          </div>
          <p v-if="activities?.error" class="rest-msg is-error" role="alert">
            <span class="i-carbon-warning-alt" aria-hidden="true" />
            <span>活动读取失败：{{ activities.error }}</span>
          </p>

          <p v-if="restaurantTasksError" class="rest-msg is-error" role="alert">
            <span class="i-carbon-warning-alt" aria-hidden="true" />
            <span>{{ restaurantTasksError }}</span>
          </p>
          <p v-if="restaurantTaskNotice" class="rest-msg is-ok" role="status">
            <span class="i-carbon-checkmark" aria-hidden="true" />
            <span>{{ restaurantTaskNotice }}</span>
          </p>

          <div class="rest-task-cols">
            <section class="rest-panel">
              <div class="rest-panel__head">
                <div>
                  <h2>成长</h2>
                  <p class="rest-panel__sub">不刷新，做完为止</p>
                </div>
                <span class="rs-pill is-line">{{ growthTasks.filter(task => !task.isClaimed && !task.canClaim).length }} 项进行中</span>
              </div>
              <div v-if="growthTasks.length" class="rest-task-list">
                <div
                  v-for="task in growthTasks"
                  :key="task.id"
                  class="rest-task"
                  :class="{ 'is-claimable': task.canClaim, 'is-claimed': task.isClaimed }"
                >
                  <div class="rest-task__main">
                    <strong>{{ task.desc }}</strong>
                    <div class="rest-task__meta">
                      <span class="rest-task__num">{{ task.progress }} / {{ task.totalProgress }}</span>
                      <span v-if="task.rewards?.length" class="rest-task__reward">
                        +{{ task.rewards.map((r: any) => `${r.count} #${r.id}`).join(' · ') }}
                      </span>
                      <span class="rs-pill" :class="task.canClaim ? 'is-accent' : (task.isClaimed ? 'is-brand' : 'is-line')">
                        {{ taskStatusText(task) }}
                      </span>
                    </div>
                    <div class="rs-bar rs-bar--thin"><i :style="{ width: `${taskPercent(task)}%` }" /></div>
                  </div>
                  <button
                    v-if="task.canClaim"
                    type="button"
                    class="btn btn--sm btn--primary"
                    :disabled="restaurantTaskClaiming"
                    @click="claimRestaurantTasks"
                  >
                    领取
                  </button>
                  <button v-else type="button" class="btn btn--sm" disabled>{{ task.isClaimed ? '已领' : task.isUnlocked ? '进行中' : '未解锁' }}</button>
                </div>
              </div>
              <p v-else class="rest-empty">暂无餐厅成长任务（未开业或服务器还没下发）</p>
            </section>

            <section class="rest-panel">
              <div class="rest-panel__head">
                <div>
                  <h2>日常</h2>
                  <p class="rest-panel__sub">05:00 刷新，未领的会清零</p>
                </div>
                <span class="rs-pill" :class="dailyClaimableCount ? 'is-accent' : 'is-line'">{{ dailyClaimableCount }} 可领</span>
              </div>
              <div v-if="dailyTasks.length" class="rest-task-list">
                <div
                  v-for="task in dailyTasks"
                  :key="task.id"
                  class="rest-task"
                  :class="{ 'is-claimable': task.canClaim, 'is-claimed': task.isClaimed }"
                >
                  <div class="rest-task__main">
                    <strong>{{ task.desc }}</strong>
                    <div class="rest-task__meta">
                      <span class="rest-task__num">{{ task.progress }} / {{ task.totalProgress }}</span>
                      <span v-if="task.rewards?.length" class="rest-task__reward">
                        +{{ task.rewards.map((r: any) => `${r.count} #${r.id}`).join(' · ') }}
                      </span>
                      <span class="rs-pill" :class="task.canClaim ? 'is-accent' : (task.isClaimed ? 'is-brand' : 'is-line')">
                        {{ taskStatusText(task) }}
                      </span>
                    </div>
                    <div class="rs-bar rs-bar--thin"><i :style="{ width: `${taskPercent(task)}%` }" /></div>
                  </div>
                  <button
                    v-if="task.canClaim"
                    type="button"
                    class="btn btn--sm btn--primary"
                    :disabled="restaurantTaskClaiming"
                    @click="claimRestaurantTasks"
                  >
                    领取
                  </button>
                  <button v-else type="button" class="btn btn--sm" disabled>{{ task.isClaimed ? '已领' : task.isUnlocked ? '进行中' : '未解锁' }}</button>
                </div>
              </div>
              <p v-else class="rest-empty">今日餐厅每日任务还没下发</p>
            </section>
          </div>
        </template>
      </template>
      <!-- 自动化：分组开关（每行写检测条件）+ 吸底保存条 -->
      <template v-else>
        <div v-if="tabLoading" class="rest-state">
          <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
          <strong>读取自动化状态…</strong>
        </div>
        <template v-else-if="automation">
          <div class="rest-head">
            <div>
              <h1 class="rest-head__title">自动化</h1>
              <p class="rest-head__desc">每个开关都写了执行前检测。检测不满足就不发包，也不会刷日志。</p>
            </div>
            <div class="rs-pills">
              <span class="rs-pill is-brand">已开 {{ autoEnabledCount }} / {{ autoSwitchTotal }}</span>
              <span class="rs-pill is-line">巡查 {{ autoSettings.restaurant_check_minutes || 10 }} 到 {{ autoSettings.restaurant_check_max_minutes || 20 }} 分钟随机</span>
            </div>
          </div>

          <p v-if="autoSettingsError" class="rest-msg is-error" role="alert">
            <span class="i-carbon-warning-alt" aria-hidden="true" />
            <span>{{ autoSettingsError }}</span>
          </p>
          <div v-if="autoSettingsLoading && !autoSettingsLoaded" class="rest-state">
            <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
            <strong>读取自动化开关…</strong>
          </div>
          <template v-else-if="autoSettingsLoaded">
            <section v-for="group in AUTO_SWITCH_GROUPS" :key="group.key" class="rest-panel">
              <div class="rest-panel__head">
                <div>
                  <h2>{{ group.title }}</h2>
                  <p class="rest-panel__sub">{{ group.desc }}</p>
                </div>
                <div class="rs-pills">
                  <span v-if="group.note" class="rs-pill is-warn">{{ group.note }}</span>
                </div>
              </div>

              <div class="rest-setting-list">
                <div v-for="item in group.items" :key="item.key" class="rest-setting">
                  <div class="rest-setting__main">
                    <strong>{{ item.label }}</strong>
                    <span class="rest-setting__hint">检测：{{ item.hint }}</span>
                  </div>
                  <BaseSwitch
                    :model-value="autoSettings[item.key] === true"
                    :disabled="autoSettingsSaving"
                    @update:model-value="setAutoSwitch(item.key, $event)"
                  />
                </div>
              </div>
            </section>

            <section class="rest-panel">
              <div class="rest-panel__head">
                <div>
                  <h2>补货与节奏</h2>
                  <p class="rest-panel__sub">补货阈值决定「什么时候才值得补」，巡查间隔决定「多久看一次」；改完点保存生效</p>
                </div>
              </div>

              <div class="rest-setting">
                <div class="rest-setting__main">
                  <strong>补货阈值</strong>
                  <span class="rest-setting__hint">
                    库存低于该百分比才补货，0 表示不满就补
                    <template v-if="savedRestockThreshold > 0">
                      · 当前阈值 {{ savedRestockThreshold }}%，这一轮会补 {{ autoRestockDueCount }} 个槽位
                    </template>
                    <template v-else>
                      · 当前阈值 0%，不满的 {{ restockSlotCount }} 个槽位都会被补
                    </template>
                  </span>
                </div>
                <div class="rest-stepper">
                  <BaseInput
                    type="number"
                    :min="0"
                    :max="99"
                    :precision="0"
                    :step="1"
                    :disabled="autoSettingsSaving"
                    aria-label="补货阈值百分比"
                    :model-value="autoSettings[RESTOCK_THRESHOLD_KEY] ?? 0"
                    @update:model-value="updateRestockThreshold($event)"
                  />
                  <span class="rest-setting__hint">%</span>
                </div>
              </div>
              <div class="rest-setting">
                <div class="rest-setting__main">
                  <strong>巡查间隔</strong>
                  <span class="rest-setting__hint">1 到 60 分钟，建议 10 到 20 分钟</span>
                </div>
                <div class="rest-stepper">
                  <BaseInput
                    type="number"
                    :min="1"
                    :max="60"
                    :precision="0"
                    :step="1"
                    :disabled="autoSettingsSaving"
                    aria-label="最小间隔"
                    :model-value="autoSettings.restaurant_check_minutes"
                    @update:model-value="updateAutoNumber('restaurant_check_minutes', $event)"
                  />
                  <span>至</span>
                  <BaseInput
                    type="number"
                    :min="1"
                    :max="60"
                    :precision="0"
                    :step="1"
                    :disabled="autoSettingsSaving"
                    aria-label="最大间隔"
                    :model-value="autoSettings.restaurant_check_max_minutes"
                    @update:model-value="updateAutoNumber('restaurant_check_max_minutes', $event)"
                  />
                  <span class="rest-setting__hint">分钟</span>
                  <button
                    type="button"
                    class="btn btn--sm btn--primary"
                    :disabled="!autoDirty || autoSettingsSaving"
                    :title="autoDirty ? '保存自动化改动' : '没有未保存的改动'"
                    @click="saveAutoSettings"
                  >
                    {{ autoSettingsSaving ? '保存中…' : '保存' }}
                  </button>
                </div>
              </div>
            </section>

            <section class="rest-panel">
              <div class="rest-panel__head">
                <div>
                  <h2>可研发菜品</h2>
                  <p class="rest-panel__sub">研发会按配方扣美食金币、占用研发槽；点「研发」手动开一道，或开上面「自动研发新菜」让巡查自动开（每轮最多一道）</p>
                </div>
                <div class="rs-pills">
                  <span class="rs-pill is-line">可研发 {{ (automation?.researchable || []).length }} 道</span>
                  <span v-if="(automation?.researchingCount || 0) > 0" class="rs-pill is-warn">研发中 {{ automation?.researchingCount }} 道</span>
                </div>
              </div>
              <div v-if="(automation?.researchable || []).length" class="rest-setting-list">
                <div v-for="dish in automation?.researchable || []" :key="dish.dishId" class="rest-setting">
                  <div class="rest-setting__main">
                    <strong>{{ dish.name || dish.dishId }}</strong>
                    <span class="rest-setting__hint">Lv.{{ dish.unlockLevel || '?' }} 解锁 · dishId {{ dish.dishId }}</span>
                  </div>
                  <button
                    type="button"
                    class="btn btn--sm"
                    :disabled="busy || researchingDishId === dish.dishId"
                    @click="confirmResearch({ dishId: dish.dishId, name: dish.name } as any)"
                  >
                    {{ researchingDishId === dish.dishId ? '研发中…' : '研发' }}
                  </button>
                </div>
              </div>
              <p v-else class="rest-setting__hint">
                当前没有可研发的菜：研发只开放当前菜系里已解锁、配置有研发配方的菜；不在当前菜系/已学会/研发中都不算。
              </p>
            </section>

            <div v-if="autoDirty" class="rest-savebar" role="status">
              <p>
                有 <b>{{ autoChangedItems.length }}</b> 项改动未保存
                <template v-if="autoChangedItems.length">（{{ autoChangedItems.join('、') }}）</template>
              </p>
              <div class="rest-savebar__acts">
                <button type="button" class="btn btn--sm" :disabled="autoSettingsSaving" @click="resetAutoSettings">撤销</button>
                <button type="button" class="btn btn--sm btn--primary" :disabled="autoSettingsSaving" @click="saveAutoSettings">
                  {{ autoSettingsSaving ? '保存中…' : '保存' }}
                </button>
              </div>
            </div>
          </template>
          <p v-else-if="!autoSettingsLoading" class="rest-empty">自动化开关还没有同步，请点刷新重试</p>
        </template>
      </template>
    </main>
  </div>
</template>

<style scoped>
.rest {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
  min-height: 420px;
}

/* ---------- 顶部信息条 ---------- */
.rest-hero {
  position: relative;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 18px 20px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background:
    radial-gradient(120% 180% at 0% 0%, color-mix(in srgb, var(--ui-primary) 15%, transparent) 0%, transparent 58%),
    var(--ui-surface);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
  overflow: hidden;
}

.rest-hero__icon {
  display: grid;
  flex: none;
  width: 50px;
  height: 50px;
  place-items: center;
  border-radius: 16px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 26px;
}

.rest-hero__main {
  flex: 1;
  min-width: 0;
}

.rest-hero__title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.rest-hero__title h1 {
  margin: 0;
  color: var(--ui-ink);
  font-size: 20px;
  font-weight: var(--fw-700);
  line-height: 1.3;
}

.rest-hero__sub {
  margin: 5px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.5;
}

.rest-hero__side {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
}

/* ---------- 页签（独立预览时才出现） ---------- */
.rest-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 2px;
  align-self: flex-start;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface-soft);
}

.rest-tabs__item {
  padding: 5px 14px;
  border: 0;
  border-radius: 999px;
  color: var(--ui-muted);
  background: transparent;
  font-size: 12.5px;
  font-weight: var(--fw-500);
  line-height: 1.5;
  cursor: pointer;
  transition: color 0.15s ease, background 0.15s ease;
}

.rest-tabs__item:hover {
  color: var(--ui-ink);
}

.rest-tabs__item.is-active {
  color: var(--ui-primary);
  background: var(--ui-surface-solid);
  font-weight: var(--fw-700);
  box-shadow: var(--ui-shadow-sm);
}

.rest-tabs--sub {
  margin: -2px 0 10px;
}

.rest-tabs--sub .rs-pill {
  margin-left: 6px;
  padding: 1px 7px;
}

/* ---------- 提示条 ---------- */
.rest-msg {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 9px 12px;
  border-radius: 10px;
  font-size: 12.5px;
  line-height: 1.5;
}

.rest-msg.is-error {
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
}

.rest-msg.is-ok {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

/* ---------- 状态占位 ---------- */
.rest-state {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 48px 24px;
  border: 1px dashed var(--ui-border-strong);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  color: var(--ui-muted);
  font-size: 13px;
  line-height: 1.6;
  text-align: center;
}

.rest-state--inline {
  flex: none;
  padding: 20px 16px;
  border-style: solid;
}

.rest-state__icon {
  font-size: 30px;
  color: var(--ui-subtle);
}

.rest-state strong {
  color: var(--ui-ink);
  font-size: 15px;
  font-weight: var(--fw-600);
}

.rest-state.is-error .rest-state__icon,
.rest-state.is-error strong {
  color: var(--ui-danger);
}

/* ---------- 主体 ---------- */
.rest-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.rest-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 24px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
}

/* ---------- 偷学 · 行动带：全页唯一主指标位，无阴影无强调底色 ---------- */
/* 偷学页段间统一 24：页头 / 行动带 / 四段顺序不变，只把节奏拉开。
   段二「别人在学我」与段三「我在学」并排两列，页头、行动带、派学、历史段占满整行。
   用容器查询而不是视口断点：侧栏 248 + 内边距后，1440 视口的内容区约 1130，
   两列各 ~550。>=1080 两列并排，<1080 自动落单列。
   两列表各 4 列（曝光阈值并进进度副文案，结束时间/学费并进菜品与进度副文案）。 */
.rest-study {
  container-type: inline-size;
}

.rest-study__grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 24px;
  align-items: start;
}

.rest-study__grid > .rest-head,
.rest-study__grid > .rest-rail,
.rest-study__grid > .rest-panel--quiet,
.rest-study__grid > .rest-panel--history {
  grid-column: 1 / -1;
}

.rest-study__grid > .rest-panel {
  min-width: 0;
}

.rest-study__grid > .rest-panel .rest-table th:first-child,
.rest-study__grid > .rest-panel .rest-table td:first-child {
  min-width: 132px;
}

.rest-study__grid > .rest-panel .rest-table__name strong {
  white-space: nowrap;
}

.rest-study__grid > .rest-panel .rest-table__bar-col {
  width: 180px;
}

.rest-study__grid > .rest-panel .rest-table__sub {
  white-space: nowrap;
}

@container (min-width: 1080px) {
  .rest-study__grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 24px 16px;
  }

  /* 两列各约 550：单元格左右内边距 12→8、进度列 180→128、首列下限 132→120 */
  .rest-study__grid > .rest-panel:not(.rest-panel--quiet):not(.rest-panel--history) .rest-table th,
  .rest-study__grid > .rest-panel:not(.rest-panel--quiet):not(.rest-panel--history) .rest-table td {
    padding-right: 8px;
    padding-left: 8px;
  }

  .rest-study__grid > .rest-panel .rest-table__bar-col {
    width: 128px;
  }

  .rest-study__grid > .rest-panel .rest-table th:first-child,
  .rest-study__grid > .rest-panel .rest-table td:first-child {
    min-width: 120px;
  }

  /* 「我在学」操作列是两个按钮，两列布局下把按钮间距收紧 2px，正好让整表落回面板内 */
  .rest-study__grid > .rest-panel .rest-todo__acts {
    gap: 4px;
  }
}

/* 派学最轻（只有描边）、历史段最弱（虚线 + 无底），把视觉重量让给「我在学」 */
.rest-panel--quiet {
  box-shadow: none;
}

.rest-panel--focus {
  border-color: var(--ui-border-strong);
}

.rest-panel--history {
  background: transparent;
  border-style: dashed;
  box-shadow: none;
}

.rest-panel--history .rest-panel__head h2 {
  color: var(--rest-muted-strong);
}

.rest-panel--history .rest-panel__sub {
  color: var(--rest-muted-on-bg);
}

.rest-rail {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 24px;
  min-height: 72px;
  padding: 0 24px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
}

.rest-rail__primary {
  display: flex;
  align-items: center;
  gap: 12px;
}

.rest-rail__metric {
  color: var(--rest-brand-text);
  font-family: var(--rest-mono);
  font-size: 28px;
  font-variant-numeric: tabular-nums;
  font-weight: var(--fw-600);
  line-height: 1.15;
}

.rest-rail__metric.is-zero {
  color: var(--ui-muted);
}

.rest-rail__copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.rest-rail__label {
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-500);
  line-height: 1.4;
}

.rest-rail__sub {
  color: var(--rest-muted-strong);
  font-size: 12px;
  line-height: 1.5;
}

.rest-rail__seg {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 24px;
  padding-left: 24px;
  border-left: 1px solid var(--ui-border);
  align-self: stretch;
}

.rest-rail__count {
  font-size: 12px;
  line-height: 1.5;
  white-space: nowrap;
}

.rest-rail__count.is-warn {
  color: var(--rest-warn-text);
}

.rest-rail__count.is-danger {
  color: var(--rest-danger-text);
}

.rest-rail__acts {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

@media (max-width: 1180px) {
  .rest-rail {
    padding: 12px 16px;
  }

  .rest-rail__seg {
    order: 3;
    flex-basis: 100%;
    padding: 12px 0 0;
    border-top: 1px solid var(--ui-border);
    border-left: 0;
  }

  .rest-rail__acts {
    order: 2;
  }
}

.rest-panel__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.rest-panel__head h2 {
  margin: 0;
  color: var(--ui-ink);
  font-size: 15px;
  font-weight: var(--fw-700);
  line-height: 1.4;
}

.rest-panel__sub {
  margin: 4px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.5;
}

.rest-empty {
  margin: 0;
  padding: 12px 0;
  color: var(--ui-muted);
  font-size: 12.5px;
}

/* ---------- 统计卡 ---------- */
.stat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
  gap: 10px;
}

.stat-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 13px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.stat-card.is-accent {
  border-color: color-mix(in srgb, var(--ui-primary) 34%, var(--ui-border));
  background: color-mix(in srgb, var(--ui-primary) 7%, var(--ui-surface-soft));
}

.stat-card__label {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-500);
  line-height: 1.4;
}

.stat-card__label > span {
  font-size: 14px;
  color: var(--ui-subtle);
}

.stat-card.is-accent .stat-card__label > span {
  color: var(--ui-primary);
}

.stat-card__value {
  color: var(--ui-ink);
  font-size: 22px;
  font-weight: var(--fw-700);
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.stat-card__value small {
  color: var(--ui-muted);
  font-size: 13px;
  font-weight: var(--fw-500);
}

.stat-card__value--text {
  font-size: 17px;
  line-height: 1.5;
}

.stat-card__hint {
  color: var(--ui-muted);
  font-size: 11.5px;
  line-height: 1.45;
}

.stat-card__bar {
  height: 5px;
  margin-top: 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-primary) 16%, transparent);
  overflow: hidden;
}

.stat-card__bar i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--ui-primary);
  transition: width 0.3s ease;
}

/* ---------- 任务进度条 ---------- */
.rest-task-bar {
  height: 5px;
  margin-top: 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-primary) 16%, transparent);
  overflow: hidden;
}

.rest-task-bar__fill {
  height: 100%;
  border-radius: inherit;
  background: var(--ui-primary);
  transition: width 0.3s ease;
}

/* ---------- 列表行 ---------- */
.list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
  transition: border-color 0.16s ease, background 0.16s ease;
}

.row:hover {
  border-color: var(--ui-border-strong);
}

.row__tile,
.row__avatar {
  display: grid;
  flex: none;
  width: 38px;
  height: 38px;
  place-items: center;
  border-radius: 11px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 15px;
  font-weight: var(--fw-700);
  overflow: hidden;
}

.row__tile.is-primary {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.row__tile.is-warning {
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
}

.row__tile.is-info {
  color: var(--ui-blue);
  background: var(--ui-blue-soft);
}

.row__tile.is-violet {
  color: var(--ui-violet);
  background: var(--ui-violet-soft);
}

.row__tile.is-muted {
  color: var(--ui-subtle);
  background: var(--ui-surface-soft);
}

/* 未解锁的出餐槽位：整行压暗，且不渲染操作按钮 */
.row.is-locked {
  border-style: dashed;
  background: var(--ui-surface-soft);
  opacity: 0.72;
}

.row.is-locked .row__main > strong {
  color: var(--ui-muted);
}

.rest-sub-title {
  margin: 12px 0 6px;
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-600);
}

.rest-sub-title:first-of-type {
  margin-top: 2px;
}

.row__avatar img,
.row__tile img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.row__main {
  flex: 1;
  min-width: 0;
}

.row__main > strong {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  color: var(--ui-ink);
  font-size: 13.5px;
  font-weight: var(--fw-600);
  line-height: 1.45;
}

.row__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 5px;
}

.row__actions {
  display: flex;
  flex: none;
  gap: 6px;
}

/* ---------- 标签 ---------- */
.chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 9px;
  border-radius: 999px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 11.5px;
  font-weight: var(--fw-500);
  line-height: 20px;
  white-space: nowrap;
}

.chip.is-primary {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-weight: var(--fw-600);
}

.chip.is-success {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-weight: var(--fw-600);
}

.chip.is-info {
  color: var(--ui-blue);
  background: var(--ui-blue-soft);
  font-weight: var(--fw-600);
}

.chip.is-warning {
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
  font-weight: var(--fw-600);
}

.chip.is-danger {
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-weight: var(--fw-600);
}

.chip.is-muted {
  color: var(--ui-subtle);
}

/* ---------- 瓦片（库存 / 图鉴） ---------- */
.tile-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 8px;
}

/* 图鉴 / 库存用同一档卡片宽度，保证两边图标尺寸一致 */
.tile-grid--wide {
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
}

.tile {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 11px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.tile.is-owned {
  border-color: color-mix(in srgb, var(--ui-primary) 32%, var(--ui-border));
  background: color-mix(in srgb, var(--ui-primary) 6%, var(--ui-surface-soft));
}

/**
 * 图标格子：正方形、由外层 grid 决定边长（不再 width:100% + max-height 混用）。
 * 之前 `width:100%; aspect-ratio:1/1; max-height:92px` 三条一起写，宽卡时容器被压成
 * 172×92 的扁框，图片 contain 后只在中间占一小块 —— 看起来就是「图片显示得特别小」。
 * 家具/菜品图标都是 128×128、150×150 方图，用 contain + 2px 内边距保证完整不裁。
 */
.tile__icon {
  display: grid;
  width: 100%;
  aspect-ratio: 1 / 1;
  place-items: center;
  border-radius: 10px;
  color: var(--ui-subtle);
  background: var(--ui-surface-solid);
  font-size: 20px;
  overflow: hidden;
}

.tile__icon img {
  width: 100%;
  height: 100%;
  padding: 2px;
  object-fit: contain;
}

/* 一件家具的全部皮肤：同尺寸格子铺开，不截断也不缩成小点 */
.tile__skins {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(56px, 1fr));
  gap: 6px;
  margin-bottom: 6px;
}

.tile__skins .tile__icon {
  min-width: 0;
}

.tile__label {
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-600);
  line-height: 1.45;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tile__value {
  color: var(--ui-ink);
  font-size: 16px;
  font-weight: var(--fw-700);
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
}

.tile__hint {
  color: var(--ui-muted);
  font-size: 11.5px;
  line-height: 1.45;
}

/* ---------- 按钮 ---------- */
.rest-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border: 1px solid var(--ui-border-strong);
  border-radius: 10px;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  font-size: 13px;
  font-weight: var(--fw-500);
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.16s ease, color 0.16s ease, background 0.16s ease, opacity 0.16s ease, transform 0.12s ease;
}

.btn:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--ui-primary) 46%, var(--ui-border));
  color: var(--ui-primary);
}

.btn:active:not(:disabled) {
  transform: translateY(1px);
}

.btn:focus-visible {
  outline: 2px solid var(--rest-accent, var(--ui-primary));
  outline-offset: 2px;
}

.btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.btn--primary {
  height: 38px;
  padding: 0 20px;
  border-color: transparent;
  color: #fff;
  background: var(--ui-primary-fill);
  font-size: 13.5px;
  font-weight: var(--fw-600);
}

.btn--primary:hover:not(:disabled) {
  border-color: transparent;
  color: #fff;
  background: color-mix(in srgb, var(--ui-primary-fill) 88%, #000);
}

.btn--ghost {
  color: var(--ui-muted);
  background: transparent;
  border-color: transparent;
}

.btn--ghost:hover:not(:disabled) {
  border-color: transparent;
  color: var(--ui-ink);
  background: var(--ui-surface-soft);
}

.btn--sm {
  height: 28px;
  padding: 0 12px;
  font-size: 12px;
}

/* ---------- 动效 ---------- */
.is-spinning {
  animation: rest-spin 0.9s linear infinite;
}

@keyframes rest-spin {
  to {
    transform: rotate(360deg);
  }
}

/* 手动派学：选好友 + 候选菜 */
.study-picker {
  margin-top: 4px;
  padding: 12px;
  border: 1px dashed var(--ui-border);
  border-radius: 14px;
  background: var(--ui-surface-soft);
}

.study-picker__friends {
  max-height: 168px;
  overflow-y: auto;
}

.study-picker__friend {
  cursor: pointer;
  border: 1px solid var(--ui-border);
  font-family: inherit;
}

.study-picker__friend.is-primary {
  border-color: var(--ui-primary);
}

.rest-state--inline {
  flex: none;
  flex-direction: row;
  justify-content: flex-start;
  padding: 10px 0;
  border: none;
  background: transparent;
}

/* 菜谱：按菜系折叠、招牌菜缩略图、配料小图 */
.recipe-group__head {
  cursor: pointer;
  user-select: none;
}

.recipe-group__head:hover {
  background: var(--ui-surface-soft);
}

.recipe-group__lead {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.recipe-group__thumbs {
  display: flex;
  flex: none;
  gap: 4px;
}

.recipe-group__thumb {
  display: grid;
  width: 44px;
  height: 44px;
  place-items: center;
  border-radius: 12px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 13px;
  font-weight: var(--fw-700);
  overflow: hidden;
}

.recipe-group__thumb img {
  width: 100%;
  height: 100%;
  padding: 2px;
  object-fit: contain;
}

.recipe-group__meta {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
}

.recipe-group__arrow {
  width: 16px;
  height: 16px;
  color: var(--ui-muted);
  transition: transform 0.18s ease;
}

.recipe-group__arrow.is-closed {
  transform: rotate(-90deg);
}

.row__tile--dish {
  width: 52px;
  height: 52px;
  border-radius: 14px;
}

.row__tile--dish img {
  width: 100%;
  height: 100%;
  padding: 2px;
  object-fit: contain;
}

.recipe-bom {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}

.recipe-bom__item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px 2px 4px;
  border-radius: 999px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 11px;
  line-height: 1.4;
}

.recipe-bom__item img {
  width: 22px;
  height: 22px;
  object-fit: contain;
}

.recipe-bom__fallback {
  display: grid;
  width: 22px;
  height: 22px;
  place-items: center;
  border-radius: 50%;
  background: var(--ui-surface);
  font-size: 11px;
}

/* ============================================================
   概览 / 营业（v2 台账式）
   - 概览只回答三件事：我在哪（灶台条）/ 现在能拿什么（现在条）/ 哪里快见底（出餐口）
   - 营业把经营动作集中起来，并按「会过期 / 可立即变现 / 要花成本」排序
   - 只在本页引入赤陶 --rest-accent（主按钮 + 金币），其余全部沿用 --ui-* 变量
   ============================================================ */
.rest {
  --rest-accent: #b34f22;
  --rest-accent-soft: #f7eae2;
  --rest-accent-fill: #b34f22;
  --rest-warn-text: #8a5a16;
  --rest-warn-soft: #fbf2e3;
  --rest-mono: ui-monospace, 'Cascadia Mono', Consolas, monospace;
  /* 对比度补丁：--ui-primary / --ui-danger / --ui-muted 直接当小字用都不达 4.5:1 */
  --rest-brand-text: #2f6b4b;
  --rest-danger-text: #a83f49;
  --rest-muted-strong: #5f6a62;
  --rest-muted-on-bg: #636d65;
}

.dark .rest {
  --rest-accent: #e08a5c;
  --rest-accent-soft: rgba(224, 138, 92, 0.14);
  --rest-accent-fill: #b34f22;
  --rest-warn-text: #e2ab5f;
  --rest-warn-soft: rgba(226, 171, 95, 0.14);
  --rest-brand-text: #7ed3a4;
  --rest-danger-text: #ee858b;
  --rest-muted-strong: #b4bcc4;
  --rest-muted-on-bg: #a3acb6;
}

/* 小字警示统一用深一档的暖色：--ui-warning #c58b3f 在白底/浅底上对比度不足 4.5:1 */
.rest .rs-pill.is-warn,
.rest .rest-mall-card__meta .is-warn {
  color: var(--rest-warn-text);
}

/* 玫红同理：#c95f66 对白底只有 3.98:1，曝光/达阈值这类小字改用 -text 变体 */
.rest .rs-pill.is-danger {
  color: var(--rest-danger-text);
}

.rest .rest-slot.is-warn .rest-slot__stock b,
.rest .rest-kv dd.is-warn,
.rest .rest-todo__cost,
.rest .rest-table td.is-hot {
  color: var(--rest-warn-text);
}

/* 主按钮：设计口径是赤陶 CTA，浮起时压暗而不是变绿 */
.rest .btn--primary {
  border-color: transparent;
  color: #fff;
  background: var(--rest-accent-fill);
}

.rest .btn--primary:hover:not(:disabled) {
  border-color: transparent;
  color: #fff;
  background: color-mix(in srgb, var(--rest-accent-fill) 86%, #000);
}

/* ---------- 小部件：pill / dot / bar ---------- */
.rs-pills {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.rs-pill {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: 999px;
  color: var(--rest-muted-strong);
  background: var(--ui-surface-soft);
  font-size: 11px;
  font-weight: var(--fw-500);
  line-height: 1;
  white-space: nowrap;
}

.rs-pill.is-brand {
  color: var(--rest-brand-text);
  background: var(--ui-primary-soft);
  font-weight: var(--fw-600);
}

.rs-pill.is-accent {
  color: var(--rest-accent);
  background: var(--rest-accent-soft);
  font-weight: var(--fw-600);
}

.rs-pill.is-warn {
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
  font-weight: var(--fw-600);
}

.rs-pill.is-danger {
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-weight: var(--fw-600);
}

.rs-pill.is-line {
  color: var(--rest-muted-strong);
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--ui-border-strong);
}

.rs-dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--ui-primary);
}

.rs-dot.is-accent {
  background: var(--rest-accent);
}

.rs-dot.is-warn {
  background: var(--ui-warning);
}

.rs-dot.is-danger {
  background: var(--ui-danger);
}

.rs-bar {
  height: 6px;
  border-radius: 999px;
  background: var(--ui-border);
  overflow: hidden;
}

.rs-bar > i {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--ui-primary);
  transition: width 0.24s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.rs-bar--thin {
  height: 4px;
}

.rs-bar.is-warn > i {
  background: var(--ui-warning);
}

/* ---------- 概览 · 灶台条：左身份 + 右五格指标带 ---------- */
.rest-stove {
  display: grid;
  grid-template-columns: minmax(260px, 0.82fr) minmax(0, 1.65fr);
  gap: 16px 24px;
  align-items: center;
  padding: 16px 24px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
}

.rest-stove__id {
  min-width: 0;
}

.rest-stove__name {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.rest-stove__name h1 {
  margin: 0 4px 0 0;
  color: var(--ui-ink);
  font-size: 18px;
  font-weight: var(--fw-700);
  line-height: 1.35;
}

.rest-stove__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin-top: 6px;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.4;
}

.rest-stove__meta b {
  color: var(--ui-ink);
  font-family: var(--rest-mono);
  font-weight: var(--fw-600);
  font-variant-numeric: tabular-nums;
}

.rest-stove__bar {
  max-width: 100%;
  margin-top: 8px;
}

/* 右侧五格共用一条竖向节奏，数字不再一大一小 */
.rest-stove__figures {
  display: grid;
  grid-template-columns: minmax(232px, 1.8fr) repeat(4, minmax(0, 1fr));
  align-items: center;
  min-width: 0;
  padding-left: 24px;
  border-left: 1px solid var(--ui-border);
}

.rest-stove__stats {
  display: contents;
  margin: 0;
}

.rest-stove__now,
.rest-stove__stats > div {
  min-width: 0;
  padding: 0 16px;
  border-left: 1px solid var(--ui-border);
}

.rest-stove__now {
  padding-left: 0;
  border-left: 0;
}

.rest-stove__label,
.rest-stove__stats dt {
  display: block;
  color: var(--ui-muted);
  font-size: 11.5px;
  font-weight: var(--fw-500);
  line-height: 1.35;
  white-space: nowrap;
}

.rest-stove__num {
  display: inline-block;
  margin-top: 3px;
  color: var(--rest-accent);
  font-family: var(--rest-mono);
  font-size: 22px;
  font-weight: var(--fw-600);
  line-height: 1.2;
  letter-spacing: -0.01em;
  font-variant-numeric: tabular-nums;
}

.rest-stove__unit {
  margin-left: 4px;
  color: var(--ui-muted);
  font-size: 12px;
}

.rest-stove__sub {
  margin: 2px 0 0;
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.rest-stove__stats dd {
  margin: 3px 0 0;
  color: var(--ui-ink);
  font-family: var(--rest-mono);
  font-size: 15px;
  font-weight: var(--fw-600);
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.rest-stove__stats dd.is-hot {
  color: var(--rest-accent);
}

/* ---------- 概览 · 中段两栏：左店内动态，右现在条 + 底部跳转 ---------- */
.rest-midrow {
  display: grid;
  grid-template-columns: minmax(0, 1.9fr) minmax(320px, 1fr);
  gap: 20px;
  align-items: stretch;
  min-width: 0;
}

.rest-side {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

/* ---------- 概览 · 下次巡查（标题行 + 按钮在右，换行显示倒计时） ---------- */
.rest-now {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 18px;
  border: 1px solid var(--ui-border);
  border-left: 4px solid var(--rest-accent);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-solid);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
}

.rest-now.is-quiet {
  border-left-color: var(--ui-primary);
}

.rest-now__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  min-width: 0;
}

.rest-now__title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin: 0;
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-600);
  line-height: 1.4;
  white-space: nowrap;
}

.rest-now__acts {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
}

.rest-now__body {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  min-width: 0;
}

.rest-now__clock {
  color: var(--rest-accent);
  font-size: 22px;
  font-weight: var(--fw-700);
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.rest-now.is-quiet .rest-now__clock {
  color: var(--ui-primary);
}

.rest-now__hint {
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.4;
}

.rest-side .rest-foot {
  flex: 1 1 auto;
  align-content: flex-start;
  gap: 12px;
  padding: 16px 18px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
}

.rest-side .rest-foot .rs-pills:last-child {
  margin-top: auto;
  justify-content: flex-end;
}

/* ---------- 概览 · 店内动态（在座 / 离线与预测 / 生效中 合成一张卡） ---------- */
.rest-dyn {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 0;
}

.rest-dyn__col {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 0 16px;
  border-left: 1px solid var(--ui-border);
}

.rest-dyn__col:first-child {
  padding-left: 0;
  border-left: 0;
}

.rest-dyn__title {
  margin: 0;
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-600);
  line-height: 1.4;
}

.rest-dyn__list {
  max-height: 148px;
  overflow-y: auto;
  padding-right: 2px;
}

.rest-dyn__empty {
  padding: 2px 0;
}

.rest-dyn__col .rest-kv {
  flex: 1 1 auto;
}

/* ---------- 概览 · 日志 + 出餐口一行（日志在左） ---------- */
.rest-ovrow {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 20px;
  align-items: stretch;
  min-width: 0;
}

.rest-ovrow.has-log {
  grid-template-columns: minmax(420px, 0.8fr) minmax(0, 1fr);
}

.rest-log {
  position: relative;
  display: flex;
  min-width: 0;
  min-height: 0;
}

.rest-log :deep(.dash-logs) {
  flex: 1;
  width: 100% !important;
  min-height: 0 !important;
  height: 100%;
  gap: 0;
}

.rest-log :deep(.dash-logs__card) {
  padding: 16px 18px !important;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface) !important;
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
}

.rest-log :deep(.run-log-panel > div:first-child) {
  flex-direction: column !important;
  align-items: stretch !important;
  gap: 6px !important;
  margin-bottom: 8px !important;
}

.rest-log :deep(.run-log-panel h3) {
  font-size: 15px !important;
}

/* 筛选器：餐厅日志无子模块，隐藏第二个空下拉；三个下拉 + 图标按钮一行，关键词独占第二行 */
.rest-log :deep(.run-log-filters) {
  grid-template-columns: repeat(3, minmax(0, 1fr)) auto !important;
  align-items: center;
  gap: 6px;
}

.rest-log :deep(.run-log-filters > .base-field:nth-child(2)) {
  display: none;
}

.rest-log :deep(.run-log-filters .base-field) {
  min-width: 0;
}

.rest-log :deep(.run-log-filters__buttons) {
  flex-wrap: nowrap;
  grid-column: 4 !important;
  grid-row: 1;
  justify-content: flex-end;
  gap: 6px;
}

.rest-log :deep(.run-log-filters > .base-field:nth-child(5)) {
  grid-column: 1 / -1;
  grid-row: 2;
}

.rest-log :deep(.run-log-filters__icon) {
  width: 30px !important;
  min-width: 30px !important;
  height: 30px !important;
}

.rest-log :deep(.run-log-filters .n-base-selection),
.rest-log :deep(.run-log-filters .n-input) {
  --n-height: 30px !important;
}

.rest-log :deep(.run-log-chips) {
  gap: 4px;
  margin-bottom: 8px;
  font-size: 11.5px;
}

/* 日志正文：栏宽了之后拉开行距、收一点横向留白 */
.rest-log :deep(.run-log-scroll) {
  padding: 6px 8px;
}

.rest-log :deep(.log-row) {
  gap: 8px;
  padding: 6px 8px 6px 10px;
}

/* 出餐口卡：与日志卡并排时略收内边距，给 6 个槽位让横向空间 */
.rest-slot-panel {
  padding: 16px 18px;
}

/* ---------- 概览 · 出餐口槽位 ---------- */
.rest-slot-group + .rest-slot-group {
  margin-top: 12px;
}

.rest-slot-group__label {
  display: block;
  margin-bottom: 8px;
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-500);
  line-height: 1.4;
}

.rest-slots {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.rest-slot {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  min-height: 0;
  padding: 14px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
}

.rest-slot.is-warn {
  border-color: color-mix(in srgb, var(--rest-warn-text) 30%, var(--ui-border));
  background: color-mix(in srgb, var(--rest-warn-soft) 55%, var(--ui-surface-solid));
}

.rest-slot.is-out {
  background: var(--ui-surface-soft);
}

.rest-slot.is-locked {
  border-style: dashed;
  background: transparent;
}

.rest-slot__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.rest-slot__pos {
  color: var(--ui-subtle);
  font-size: 11px;
  font-weight: var(--fw-500);
  line-height: 1;
  letter-spacing: 0.04em;
}

.rest-slot__dish {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.rest-slot__tile {
  display: grid;
  flex: none;
  width: 36px;
  height: 36px;
  place-items: center;
  border-radius: 8px;
  color: var(--rest-accent);
  background: var(--rest-accent-soft);
  font-size: 14px;
  font-weight: var(--fw-600);
  line-height: 1;
  overflow: hidden;
}

.rest-slot__tile img {
  width: 100%;
  height: 100%;
  padding: 2px;
  object-fit: contain;
}

.rest-slot__tile.is-muted {
  color: var(--ui-subtle);
  background: var(--ui-surface-soft);
}

.rest-slot__tile--sm {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  font-size: 12px;
}

.rest-slot__name {
  min-width: 0;
}

.rest-slot__name strong {
  display: block;
  color: var(--ui-ink);
  font-size: 13.5px;
  font-weight: var(--fw-600);
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rest-slot__note {
  display: block;
  color: var(--ui-muted);
  font-size: 11.5px;
  line-height: 1.45;
}

.rest-slot.is-out .rest-slot__name strong,
.rest-slot.is-out .rest-slot__stock b {
  color: var(--ui-subtle);
}

.rest-slot.is-locked .rest-slot__name strong {
  color: var(--ui-subtle);
  font-weight: var(--fw-500);
}

.rest-slot__stock {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-top: auto;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.3;
}

.rest-slot__stock b {
  color: var(--ui-ink);
  font-family: var(--rest-mono);
  font-size: 15px;
  font-weight: var(--fw-600);
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

/* ---------- 订单行 / 生效中 ---------- */
.rest-order-list {
  display: flex;
  flex-direction: column;
}

.rest-order {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 0;
  border-bottom: 1px solid var(--ui-border);
}

.rest-order:first-child {
  padding-top: 0;
}

.rest-order:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}

.rest-order__time {
  flex: none;
  width: 56px;
  color: var(--ui-muted);
  font-family: var(--rest-mono);
  font-size: 13px;
  font-weight: var(--fw-500);
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.rest-order.is-ready .rest-order__time {
  color: var(--rest-accent);
  font-weight: var(--fw-600);
}

.rest-order__main {
  flex: 1;
  min-width: 0;
}

.rest-order__main strong {
  display: block;
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-500);
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rest-order__meta {
  margin-top: 2px;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.45;
}

.rest-order.is-ready .rest-order__meta {
  color: var(--rest-accent);
}

/* ---------- 键值行 ---------- */
.rest-kv {
  display: flex;
  flex-direction: column;
  margin: 0;
}

.rest-kv > div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  padding: 8px 0;
  border-bottom: 1px solid var(--ui-border);
}

.rest-kv > div:first-child {
  padding-top: 0;
}

.rest-kv > div:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}

.rest-kv dt {
  color: var(--ui-muted);
  font-size: 12.5px;
  line-height: 1.4;
}

.rest-kv dd {
  margin: 0;
  color: var(--ui-ink);
  font-family: var(--rest-mono);
  font-size: 13px;
  font-weight: var(--fw-500);
  line-height: 1.4;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.rest-kv dd.is-warn {
  color: var(--ui-warning);
}

.rest-kv__action {
  justify-content: center;
  width: 100%;
  margin-top: auto;
}


/* ---------- 概览 · 底部跳转 ---------- */
.rest-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
  padding: 0 2px;
}

/* ---------- 营业 · 页头 ---------- */
.rest-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px 24px;
  padding: 4px 2px 0;
}

.rest-head__title {
  margin: 0;
  color: var(--ui-ink);
  font-size: 20px;
  font-weight: var(--fw-700);
  line-height: 1.3;
}

.rest-head__desc {
  max-width: 60ch;
  margin: 6px 0 0;
  color: var(--rest-muted-on-bg);
  font-size: 13px;
  line-height: 1.55;
}

/* ---------- 营业 · 待办 ---------- */
.rest-todo-group__label {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-500);
  line-height: 1.4;
}

.rest-todo {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 16px;
  align-items: center;
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-left: 4px solid var(--ui-border-strong);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-solid);
}

.rest-todo + .rest-todo {
  margin-top: 8px;
}

.rest-todo.is-hot {
  border-left-color: var(--rest-accent);
}

.rest-todo.is-cost {
  border-left-color: var(--ui-warning);
}

.rest-todo strong {
  display: block;
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-600);
  line-height: 1.4;
}

.rest-todo__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  margin-top: 4px;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.5;
}

.rest-todo__gain {
  color: var(--ui-primary);
  font-weight: var(--fw-500);
}

.rest-todo__cost {
  color: var(--ui-warning);
  font-weight: var(--fw-500);
}

.rest-todo__acts {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* ---------- 营业 · 表格 ---------- */
.rest-table-wrap {
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
  overflow-x: auto;
}

/* 历史段是只读流水，记录只增不减：限定高度滚动 + 表头吸顶，别把页面越拉越长 */
.rest-table-wrap--scroll {
  max-height: 336px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.rest-table-wrap--scroll .rest-table thead th {
  position: sticky;
  top: 0;
  z-index: 1;
}

.rest-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}

.rest-table th {
  height: 40px;
  padding: 0 12px;
  border-bottom: 1px solid var(--ui-border);
  color: var(--rest-muted-strong);
  background: var(--ui-table-head);
  font-size: 12px;
  font-weight: var(--fw-500);
  line-height: 1.4;
  text-align: left;
  white-space: nowrap;
}

.rest-table td {
  height: 48px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--ui-border);
  color: var(--ui-ink);
  line-height: 1.45;
  vertical-align: middle;
}

/* 历史表更紧：只读记录不需要 48 的呼吸 */
.rest-table--history td {
  height: 40px;
  padding: 4px 12px;
}

.rest-table tbody tr:last-child td {
  border-bottom: 0;
}

.rest-table tbody tr:hover td {
  background: var(--ui-surface-soft);
}

/* 到点行：左侧 4px 琥珀条 + 淡琥珀底（倒计时文字另由 td.is-hot 转深琥珀） */
.rest-table tbody tr.is-due td {
  background: var(--rest-warn-soft);
}

.rest-table tbody tr.is-due td:first-child {
  box-shadow: inset 4px 0 0 var(--ui-warning);
}

.rest-table th.is-num,
.rest-table td.is-num {
  font-family: var(--rest-mono);
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}

.rest-table td.is-hot {
  color: var(--rest-accent);
  font-weight: var(--fw-600);
}

.rest-table__bar-col {
  width: 180px;
}

.rest-table__name {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.rest-table__name strong {
  display: block;
  font-weight: var(--fw-500);
  line-height: 1.4;
}

.rest-table__sub {
  display: block;
  margin-top: 2px;
  color: var(--ui-muted);
  font-size: 11.5px;
  line-height: 1.4;
}

/* ---------- 营业 · 槽位操作与上架/替换弹窗 ---------- */
.rest-slot-acts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.replace-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 46vh;
  overflow-y: auto;
}

.replace-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface);
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.replace-item:hover:not(:disabled) {
  border-color: var(--ui-primary);
}

.replace-item:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.replace-item.is-current {
  border-color: var(--ui-primary);
}

.replace-item__main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.replace-item__hint {
  font-size: 12px;
  color: var(--ui-muted);
}

.replace-item__act {
  flex: 0 0 auto;
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-primary);
}

/* ---------- 营业 · 补货确认弹窗 ---------- */
.rest-modal {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(30, 42, 35, 0.36);
}

.rest-modal__panel {
  display: flex;
  flex-direction: column;
  width: 440px;
  max-width: 100%;
  max-height: calc(100vh - 48px);
  padding: 20px 24px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-md);
  overflow-y: auto;
}

.rest-modal__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.rest-modal__head h3 {
  margin: 0;
  color: var(--ui-ink);
  font-size: 16px;
  font-weight: var(--fw-700);
  line-height: 1.4;
}

.rest-modal__close {
  flex: none;
  padding: 4px;
  border: 0;
  border-radius: 8px;
  color: var(--ui-subtle);
  background: none;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

.rest-modal__close:hover {
  color: var(--ui-ink);
  background: var(--ui-surface-soft);
}

.rest-modal__body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 16px;
}

.rest-modal__row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
  font-size: 12.5px;
  line-height: 1.5;
}

.rest-modal__row b {
  color: var(--ui-ink);
  font-family: var(--rest-mono);
  font-weight: var(--fw-600);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.rest-modal__note {
  margin: 4px 0 0;
  padding: 10px 12px;
  border-radius: 10px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 12px;
  line-height: 1.55;
}

.rest-modal__foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 20px;
}

/* ============================================================
   好友 / 偷学 / 菜谱 / 雇员 / 装修 / 任务 / 自动化（v2 台账式续）
   ============================================================ */

/* ---------- 通用：页头工具 / 统计条 / 分段筛选 / 空态 ---------- */
.rest-head__tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.rest-search {
  width: 200px;
  height: 32px;
  padding: 0 11px;
  border: 1px solid var(--ui-border-strong);
  border-radius: 10px;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  font-family: inherit;
  font-size: 12.5px;
  outline: none;
}

.rest-search::placeholder {
  color: var(--ui-subtle);
}

.rest-search:focus {
  border-color: var(--ui-primary);
}

.rest-seg {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
}

.rest-seg button {
  padding: 5px 10px;
  border: 0;
  border-radius: 8px;
  color: var(--ui-muted);
  background: transparent;
  font-family: inherit;
  font-size: 12px;
  font-weight: var(--fw-500);
  line-height: 1.4;
  cursor: pointer;
}

.rest-seg button:hover {
  color: var(--ui-ink);
}

.rest-seg button.is-on {
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  font-weight: var(--fw-600);
  box-shadow: var(--ui-shadow-sm);
}

.rs-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0;
  margin: 0;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
  overflow: hidden;
}

.rs-strip > div {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
  padding: 14px 18px;
  border-right: 1px solid var(--ui-border);
}

.rs-strip > div:last-child {
  border-right: 0;
}

.rs-strip dt {
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-500);
  line-height: 1.4;
}

.rs-strip dd {
  margin: 0;
  color: var(--ui-ink);
  font-family: var(--rest-mono);
  font-size: 24px;
  font-weight: var(--fw-600);
  line-height: 1.2;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.rs-strip dd.is-text {
  font-family: inherit;
  font-size: 17px;
  line-height: 1.5;
}

.rs-strip dd.is-accent {
  color: var(--rest-accent);
}

.rs-strip dd.is-warn {
  color: var(--ui-warning);
}

.rs-strip dd small {
  margin-left: 4px;
  color: var(--ui-muted);
  font-family: inherit;
  font-size: 12px;
  font-weight: var(--fw-500);
  letter-spacing: 0;
}

.rest-empty-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 40px 20px;
  border: 1px dashed var(--ui-border-strong);
  border-radius: 12px;
  text-align: center;
}

.rest-empty-box strong {
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-600);
}

.rest-empty-box p {
  max-width: 52ch;
  margin: 0;
  color: var(--ui-muted);
  font-size: 12.5px;
  line-height: 1.6;
}

.rest-sub-title {
  margin: 4px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-500);
  line-height: 1.4;
}

/* ---------- P03 好友：卡片墙 ---------- */
.rest-friend-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.rest-friend {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-sm);
}

.rest-friend__top {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.rest-friend__id {
  min-width: 0;
}

.rest-friend__id strong {
  display: block;
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-600);
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rest-friend__store {
  display: block;
  margin-top: 2px;
  color: var(--ui-muted);
  font-size: 11.5px;
  line-height: 1.45;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rest-friend__acts {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--ui-border);
}

.rest-friend__gain {
  color: var(--ui-muted);
  font-size: 12px;
}

.rest-friend__gain b {
  color: var(--rest-accent);
  font-family: var(--rest-mono);
  font-weight: var(--fw-600);
}

/* ---------- P04 偷学：好友 chips ---------- */
.rest-study__friends {
  max-height: 132px;
  overflow-y: auto;
}

.rest-study__friends .btn {
  border-color: var(--ui-border);
  font-weight: var(--fw-500);
}

.rest-study__friends .btn.is-picked {
  border-color: var(--ui-primary);
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-weight: var(--fw-600);
}

/* ---------- P05 菜谱：左菜系导航 + 右表 ---------- */
.rest-recipe-split {
  display: grid;
  grid-template-columns: 208px minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}

.rest-cuisine {
  padding: 14px;
  gap: 8px;
}

.rest-cuisine__head {
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-500);
  line-height: 1.4;
}

.rest-cuisine__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.rest-cuisine__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: 8px;
  color: var(--ui-ink);
  background: transparent;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: var(--fw-500);
  line-height: 1.4;
  text-align: left;
  cursor: pointer;
}

.rest-cuisine__item:hover {
  background: var(--ui-surface-soft);
}

.rest-cuisine__item.is-active {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-weight: var(--fw-600);
}

.rest-cuisine__n {
  color: var(--ui-muted);
  font-family: var(--rest-mono);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}

.rest-cuisine__item.is-active .rest-cuisine__n {
  color: var(--ui-primary);
}

/* ---------- P06 雇员 / P04 偷学 / P07 布局的行内头像 ---------- */
.row__avatar {
  display: grid;
  flex: none;
  width: 32px;
  height: 32px;
  place-items: center;
  border-radius: 8px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 12px;
  font-weight: var(--fw-600);
  overflow: hidden;
}

.row__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* ---------- P07 装修：类型上限条 / 扩建与布局 / 图鉴 ---------- */
.rest-build-split {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}

.rest-type-bars {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.rest-type-bar {
  display: grid;
  grid-template-columns: 84px minmax(0, 1fr) 92px;
  gap: 12px;
  align-items: center;
  color: var(--ui-ink);
  font-size: 12.5px;
}

.rest-type-bar__n {
  color: var(--ui-muted);
  font-family: var(--rest-mono);
  font-size: 12px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.rest-type-bar__n.is-warn {
  color: var(--ui-warning);
  font-weight: var(--fw-600);
}

.rest-legend {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.5;
}

.rest-legend-list {
  display: flex;
  flex-direction: column;
}

.rest-legend-list .rest-order__main strong {
  font-size: 12.5px;
  font-weight: var(--fw-500);
}

.rs-dot.is-line {
  background: var(--ui-border-strong);
}

.rest-detail__summary {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px 12px;
  cursor: pointer;
  list-style: none;
}

.rest-detail__summary::-webkit-details-marker {
  display: none;
}

.rest-detail__summary::before {
  content: '▸';
  color: var(--ui-muted);
  font-size: 12px;
}

details[open] .rest-detail__summary::before {
  content: '▾';
}

.rest-detail__summary strong {
  color: var(--ui-ink);
  font-size: 15px;
  font-weight: var(--fw-600);
}

.rest-detail__summary .rest-panel__sub {
  margin: 0;
}

.skin-grid,
.slot__top {
  display: flex;
  align-items: center;
}

.skin-grid {
  flex-wrap: wrap;
  gap: 4px;
  margin: 8px 0 6px;
}

.rest-skin {
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border: 1px solid var(--ui-border);
  border-radius: 6px;
  color: var(--ui-subtle);
  background: var(--ui-surface-soft);
  font-family: var(--rest-mono);
  font-size: 10px;
  overflow: hidden;
}

.rest-skin.is-owned {
  border-color: color-mix(in srgb, var(--ui-primary) 40%, var(--ui-border));
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.rest-skin img {
  width: 100%;
  height: 100%;
  padding: 2px;
  object-fit: contain;
}

/* ---------- P08 任务：双列 ---------- */
.rest-task-cols {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  align-items: start;
}

.rest-task-list {
  display: flex;
  flex-direction: column;
}

.rest-task {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 11px 0;
  border-bottom: 1px solid var(--ui-border);
}

.rest-task:first-child {
  padding-top: 0;
}

.rest-task:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}

.rest-task__main {
  flex: 1;
  min-width: 0;
}

.rest-task__main > strong {
  display: block;
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-500);
  line-height: 1.45;
}

.rest-task.is-claimed .rest-task__main > strong {
  color: var(--ui-subtle);
}

.rest-task__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  margin: 4px 0 7px;
  color: var(--ui-muted);
  font-size: 11.5px;
  line-height: 1.4;
}

.rest-task__num {
  color: var(--ui-ink);
  font-family: var(--rest-mono);
  font-variant-numeric: tabular-nums;
}

.rest-task__reward {
  color: var(--ui-primary);
}

/* ---------- P09 自动化：分组开关 / 步进器 / 吸底保存条 ---------- */
.rest-setting-list {
  display: flex;
  flex-direction: column;
}

.rest-setting {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 0;
  border-bottom: 1px solid var(--ui-border);
}

.rest-setting:first-child {
  padding-top: 0;
}

.rest-setting:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}

.rest-setting__main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.rest-setting__main > strong {
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-500);
  line-height: 1.4;
}

.rest-setting__hint {
  color: var(--ui-muted);
  font-size: 11.5px;
  line-height: 1.5;
}

.rest-stepper {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  color: var(--ui-muted);
  font-size: 12px;
}

.rest-stepper .base-field {
  width: 76px;
}

.rest-savebar {
  position: relative;
  z-index: 20;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
  padding: 12px 18px;
  border: 1px solid color-mix(in srgb, var(--rest-accent) 36%, var(--ui-border));
  border-radius: 12px;
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-md);
}

.rest-savebar p {
  margin: 0;
  color: var(--ui-ink);
  font-size: 12.5px;
  line-height: 1.5;
}

.rest-savebar p b {
  color: var(--rest-accent);
  font-family: var(--rest-mono);
}

.rest-savebar__acts {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* ---------- 状态屏：未开业 / 加载骨架 ---------- */
.rest-state--empty {
  gap: 12px;
  padding: 56px 24px;
}

.rest-cuisine-chips {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
  max-width: 640px;
}

.rest-skeleton {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.rest-skeleton__bar {
  height: 8px;
  border-radius: 999px;
  background: var(--ui-border);
}

.rest-skeleton__row {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
}

/* ---------- 全页响应式 ---------- */
@media (max-width: 1279px) {
  .rest-friend-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 1023px) {
  .rest-build-split,
  .rest-task-cols,
  .rest-recipe-split {
    grid-template-columns: minmax(0, 1fr);
  }

  .rest-cuisine__list {
    flex-direction: row;
    flex-wrap: wrap;
  }

  .rest-cuisine__item {
    width: auto;
    gap: 12px;
    border: 1px solid var(--ui-border);
  }
}

@media (max-width: 767px) {
  .rest-friend-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .rs-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .rs-strip > div:nth-child(2) {
    border-right: 0;
  }

  .rs-strip > div:nth-child(-n + 2) {
    border-bottom: 1px solid var(--ui-border);
  }

  .rest-search {
    width: 100%;
  }

  .rest-type-bar {
    grid-template-columns: 72px minmax(0, 1fr) 76px;
    gap: 8px;
  }

  .rest-table {
    min-width: 620px;
  }
}

/* ---------- 概览 / 营业 · 响应式 ---------- */
@media (max-width: 1279px) {
  .rest-stove {
    grid-template-columns: minmax(0, 1fr);
  }

  .rest-stove__figures {
    grid-column: 1 / -1;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    padding: 14px 0 0;
    border-top: 1px solid var(--ui-border);
    border-left: 0;
  }

  .rest-ovrow.has-log {
    grid-template-columns: minmax(0, 0.7fr) minmax(0, 1fr);
  }
}

@media (max-width: 1023px) {
  .rest-midrow {
    grid-template-columns: minmax(0, 1fr);
  }

  .rest-side .rest-foot .rs-pills:last-child {
    margin-top: 0;
  }

  .rest-ovrow.has-log {
    grid-template-columns: minmax(0, 1fr);
  }

  .rest-log {
    order: 2;
  }

  .rest-slot-panel {
    order: 1;
  }

  .rest-dyn {
    grid-template-columns: minmax(0, 1fr);
  }

  .rest-dyn__col {
    padding: 14px 0 0;
    border-top: 1px solid var(--ui-border);
    border-left: 0;
  }

  .rest-dyn__col:first-child {
    padding-top: 0;
    border-top: 0;
  }

  .rest-slots {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 767px) {
  .rest-stove {
    gap: 12px;
    padding: 16px;
  }

  .rest-stove__figures {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    row-gap: 12px;
  }

  .rest-stove__now {
    grid-column: 1 / -1;
    padding: 0 0 12px;
    border-bottom: 1px solid var(--ui-border);
    border-left: 0;
  }

  .rest-stove__sub {
    white-space: normal;
  }

  .rest-stove__stats > div {
    padding: 0 0 0 12px;
  }

  .rest-stove__stats > div:nth-child(odd) {
    padding-left: 0;
    border-left: 0;
  }

  .rest-now {
    padding: 12px 16px;
  }

  .rest-now__head {
    align-items: flex-start;
  }

  .rest-now__acts {
    margin-left: auto;
  }

  .rest-todo {
    grid-template-columns: minmax(0, 1fr);
  }

  .rest-todo__acts {
    justify-content: flex-end;
  }

  .rest-table {
    min-width: 520px;
  }

  .rest-modal__panel {
    padding: 16px;
  }
}

@media (max-width: 640px) {
  .rest-hero {
    flex-wrap: wrap;
    padding: 16px;
  }

  .rest-hero__side {
    width: 100%;
    justify-content: flex-end;
  }

  .rest-panel {
    padding: 16px;
  }

  .stat-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

/* ---------- 扩展：商城 / 活动 / 开店 / 布局 ---------- */
.rest-create {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}

.rest-create__select {
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-input, 10px);
  background: var(--ui-surface-soft);
  color: var(--ui-ink);
  font-size: 13px;
}

.rest-mall-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 12px;
}

.rest-mall-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
}

.rest-mall-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.rest-mall-card__rewards {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.rest-mall-card__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--ui-muted);
  font-size: 12px;
}

.rest-mall-card__meta .is-warn {
  color: var(--rest-warn-text);
}

.rest-act-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 12px;
  margin-bottom: 12px;
}

.rest-ing-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 240px;
  margin: 10px 0;
  overflow: auto;
}

.rest-num {
  width: 56px;
  padding: 4px 6px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-surface-soft);
  color: var(--ui-ink);
  text-align: right;
  font-size: 12px;
}
</style>
