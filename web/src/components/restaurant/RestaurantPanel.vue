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
import { computed, onMounted, onUnmounted, provide, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useIntervalFn } from '@vueuse/core'
import api from '@/api'
import { useUnsavedEditGuard } from '@/composables/useUnsavedEditGuard'
import { useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import OverviewPartition from './partitions/OverviewPartition.vue'
import BusinessPartition from './partitions/BusinessPartition.vue'
import StudyPartition from './partitions/StudyPartition.vue'
import RecipesPartition from './partitions/RecipesPartition.vue'
import StaffPartition from './partitions/StaffPartition.vue'
import BuildPartition from './partitions/BuildPartition.vue'
import MallPartition from './partitions/MallPartition.vue'
import FriendsPartition from './partitions/FriendsPartition.vue'
import AutoPartition from './partitions/AutoPartition.vue'
import { RESTAURANT_PANEL_KEY } from './panel-context'
import { DECOR_GIFT_GIDS_MAX, decorGiftGidsText, isDecorGiftGidsEqual, normalizeDecorGiftGids } from '@/utils/restaurant-gift-gids.mjs'
import {
  defaultHireHours,
  HIRE_HOURS_OPTIONS,
  hireCostForHours,
  isHireRolesEqual,
  normalizeHireHours,
  normalizeHireLimit,
  normalizeHireRoles,
} from '@/utils/restaurant-hire.mjs'
import {
  restaurantErrorText,
  restaurantRequestTimeout,
  shouldReloadAfterError,
} from '@/utils/restaurant-queue.mjs'
import {
  clampRestockThreshold,
  RESTOCK_THRESHOLD_KEY,
  RESTOCK_THRESHOLD_MIN,
  restockThresholdSaved,
} from '@/utils/restaurant-restock.mjs'
import { shouldRunRestaurantLoad } from '@/utils/restaurant-reload.mjs'
import { groupOpeningTasksByDay } from '@/utils/restaurant-opening.mjs'
// 面板样式已搬到 restaurant-panel.css（选择器统一 .rest 前缀，等效原 scoped），
// 这样后续拆到 partitions/*.vue 的子组件内部 DOM 才能吃到样式。
import './restaurant-panel.css'
import type {
  RestaurantTab,
  ActiveTab,
  Reward,
  DishSlot,
  StudyDispatch,
  HostLearner,
  RestaurantStudyDto,
  StudyCandidate,
  StudyFriend,
  OpenOrder,
  RecipeIngredient,
  RecipeRow,
  RestaurantActivityDto,
  RestaurantStaffDto,
  RestaurantActivitiesDto,
  MallProductDto,
  RestaurantMallDto,
  RestaurantBuildDto,
  RestaurantRecipesDto,
  RestaurantAutomationDto,
  RestaurantTasksDto,
  RestaurantFriend,
  RevealResult,
  LayoutDraftRow,
} from './types'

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
// 动作收尾重读的放行标记：runAction/operateAction 在 pendingAction 清空之前就要重读，
// 否则 load() 的 busy 闸门会把这次重读挡掉，界面只弹 toast 不更新（F-62）。
let afterActionReload = false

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

/** 确保菜谱已加载（自动化页「指定菜品」下拉要用）：和上架弹窗/菜谱页共用同一份 `recipes` 缓存。 */
async function ensureRecipes() {
  if (recipes.value) return
  try {
    recipes.value = await request<RestaurantRecipesDto>('/api/restaurant/recipes')
  }
  catch {
    // 读失败不打断自动化页：下拉退化成只剩「不调整」
  }
}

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

/** 离线结算是否有实际内容（proto 没有 claimed；全 0 空壳不算待领）。 */
const hasOfflineSettlement = computed(() => {
  const offline = overview.value?.offlineSettlement
  if (!offline) return false
  return Number(offline.offlineSeconds || 0) > 0
    || Number(offline.mainSoldCount || 0) > 0
    || Number(offline.sideSoldCount || 0) > 0
    || Number(offline.coin || 0) > 0
    || Number(offline.exp || 0) > 0
})

/** 现在能拿：待结算订单 + 未领离线的金币合计（真实值，数字都可核对）。 */
const nowGain = computed(() => {
  const offline = overview.value?.offlineSettlement
  const offlineCoin = hasOfflineSettlement.value ? Number(offline?.coin || 0) : 0
  return { orders: readyOrders.value.length, offlineCoin, total: offlineCoin }
})

/** 待领工资 > 0 才算可领；后端按 GetEmploymentRecords.pending_rewards 判定，不是「有雇员即可领」。 */
const claimableWage = computed(() => Number(overview.value?.staffOverview?.unclaimedWage || 0))

/** 待办条数（只数真实能做的事，用于页头徽标）。 */
const todoCount = computed(() => {
  let count = 0
  if (readyOrders.value.length) count++
  if (hasOfflineSettlement.value) count++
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

/**
 * 我在学 · 进度百分比。
 * state=DONE(2) 是「已学完、待召回」，学时进度按 100% 画 —— 真机里这种记录
 * learned_sec 可能刚好差几秒没到 plan，直接算会让进度条停在 99% 却已经在等召回。
 */
function dispatchProgressPercent(record: StudyDispatch) {
  if (Number(record?.state || 0) === 2) return 100
  return studyBarWidth(record?.learnedSec, record?.planStudySec)
}

/**
 * 我在学 · 状态文案：学完待召回的写「已完成，待召回」，其余写剩余时间。
 * F-25（对齐上游 a727ca01 的 dispatchStatusText）：status=2 的记录仍占偷师位，
 * 显示成「进行中」会让人以为还在学，显示「已完成，待召回」才指出下一步该召回。
 */
function dispatchStatusText(record: StudyDispatch) {
  if (Number(record?.state || 0) === 2) return '已完成，待召回'
  return recallRemainShortText(record)
}

/**
 * 我在学 · 熟练度文案「已积累熟练度 N/M」。
 * 用 pendingProficiency 而不是 gainedProficiency：gained 要等召回结算后才落，
 * 进行中恒为 0（真机截图里 6 条在学记录 gained 全空、pending 才有值）。
 * M 取 expectedProficiency；缺失时只写 N，避免出现「3/undefined」。
 */
function dispatchMasteryText(record: StudyDispatch) {
  const pending = Number(record?.pendingProficiency || 0)
  const target = Number(record?.expectedProficiency || 0)
  return target > 0 ? `已积累熟练度 ${pending}/${target}` : `已积累熟练度 ${pending}`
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
 * 这条偷学算不算「已经学过」。
 *
 * F-25 口径（对齐上游 a727ca01）：活跃派驻是 state ∈ {LEARNING(1), DONE(2)}，
 * 只有 SETTLED(3) 或带 endReason 的才算进历史。state=DONE 是「已学完、待召回」——
 * 真机证据（tools/capture-20261230/README.md §②）里唯一一条 state=2 的 dispatch
 * 带 pending_proficiency=4 且没有 gained，结算动作是 RecallStudy，所以它必须留在
 * 「我在学」里等召回，不能因为 canRecall=false 就沉进历史。
 *
 * 注意与后端 core/src/services/restaurant/index.ts 的 isStudyDispatchFinished 存在口径分叉：
 * 那边把 DONE 也算结束（用于「别让历史记录挡住自动派学」），前端这里只用来分段渲染。
 * 本次不动后端，分叉已记在提交说明里待玩法后端复核。
 */
function isStudyFinished(record: StudyDispatch) {
  if (!record) return false
  const state = Number(record.state || 0)
  if (record.canRecall) return false
  // endReason 先判：被清退/到期的记录可能同时带 state=DONE，那属于历史，不能再留在「我在学」。
  if (Number(record.endReason || 0) > 0) return true
  if (state === 3) return true
  return false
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
  // 每日分享（全局 ShareService，share_id=204）：每天一次，默认关
  'restaurant_auto_daily_share',
  // 指定好友送花（F-24）：只送名单里的好友，花材来自店内库存，默认关
  'restaurant_auto_gift_decor',
  'restaurant_auto_claim_offline',
  'restaurant_auto_process_orders',
  'restaurant_auto_restock',
  'restaurant_auto_clean_trash',
  'restaurant_auto_claim_wage',
  'restaurant_auto_research',
  'restaurant_auto_list_dish',
  // 策略换菜（二期）：按选菜策略换主餐/配餐售价最低的已售罄槽，默认关
  'restaurant_auto_select_dish',
  // 偷学四开关（真实经济/社交动作，默认全关）
  'restaurant_auto_study_recall',
  'restaurant_auto_study_tuition',
  'restaurant_auto_study_expose',
  'restaurant_auto_study_dispatch',
  // 极速偷师：跨好友择优 + 学完准点唤醒，单靠它不发包（要同时开自动派学）
  'restaurant_auto_study_fast',
  // 自动雇佣（F-23）：按空缺岗位 + 候选特长增益 + 岗位对口挑单次最优，默认关
  'restaurant_auto_hire',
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
/** 自动雇佣参数键（F-23）；开关 `restaurant_auto_hire` 在 RESTAURANT_AUTOMATION_SWITCH_KEYS 里。 */
const HIRE_ROLES_KEY = 'restaurant_hire_roles'
const HIRE_HOURS_KEY = 'restaurant_hire_hours'
const HIRE_LIMIT_KEY = 'restaurant_hire_limit'
const HIRE_FRIEND_KEY = 'restaurant_hire_friend'

// ---- 策略换菜（二期）：选菜策略 + 指定菜品（口径同后端 core/src/services/restaurant/dish-policy.ts） ----
const DISH_STRATEGY_KEY = 'restaurant_dish_strategy'
const DISH_FALLBACK_KEY = 'restaurant_fallback_strategy'
const MAIN_DISH_KEY = 'restaurant_main_dish'
const SIDE_DISH_KEY = 'restaurant_side_dish'
const DISH_STRATEGY_OPTIONS = [
  { value: 'level', label: '等级优先（解锁等级最高）' },
  { value: 'exp', label: '经验优先（每份经验最高）' },
  { value: 'profit', label: '利润优先（卖价−成本最高）' },
  { value: 'preferred', label: '指定菜品' },
]
const DISH_FALLBACK_OPTIONS = [
  { value: 'none', label: '保留当前槽位' },
  { value: 'level', label: '等级优先' },
  { value: 'exp', label: '经验优先' },
  { value: 'profit', label: '利润优先' },
]
function normalizeDishStrategy(value: unknown): string {
  return ['level', 'exp', 'profit', 'preferred'].includes(String(value)) ? String(value) : 'level'
}
function normalizeDishFallback(value: unknown): string {
  return ['level', 'exp', 'profit', 'none'].includes(String(value)) ? String(value) : 'none'
}
/** 指定菜品 dishId：0 或非负整数，非法回落 0（不调整）。 */
function normalizeDishId(value: unknown): number {
  const num = Math.floor(Number(value))
  return Number.isFinite(num) && num >= 0 ? num : 0
}

/**
 * 送花好友名单（restaurant_decor_gift_gids）的文本框草稿。
 * 归一化规则跟后端 restaurantDecorGiftGids() 一致，放在 utils 里以便单测直接跑：
 * 逗号 / 中文逗号 / 换行 / 空格都算分隔，去重保序、丢 0 与非数字、最多 100 个。
 */
const DECOR_GIFT_GIDS_KEY = 'restaurant_decor_gift_gids'
const decorGiftText = ref('')
const decorGiftDraftGids = computed(() => normalizeDecorGiftGids(decorGiftText.value))
const decorGiftSavedGids = computed(() => normalizeDecorGiftGids(autoSettings.value[DECOR_GIFT_GIDS_KEY]))
const decorGiftTextDirty = computed(() => !isDecorGiftGidsEqual(decorGiftText.value, autoSettings.value[DECOR_GIFT_GIDS_KEY]))

/** 只改草稿；保存时统一归一化后落盘，跟其它自动化项一致。 */
function setDecorGiftText(value: string | null | undefined) {
  decorGiftText.value = String(value ?? '')
}

/**
 * 送花名单的好友列表：只读 Worker 内存里的农场好友缓存，空了才触发一次同步。
 * 不合并餐厅好友（那些是 NPC / 餐厅快照），也不打餐厅协议，避免在自动化页压协议。
 */
const giftFriends = ref<StudyFriend[]>([])
const giftFriendsLoading = ref(false)
const giftFriendsError = ref('')
async function loadGiftFriends(forceSync = false) {
  if (giftFriendsLoading.value) return
  giftFriendsLoading.value = true
  giftFriendsError.value = ''
  try {
    let rows = forceSync ? [] : await fetchStudyFriends('/api/friends/cache')
    if (!rows.length)
      rows = await fetchStudyFriends('/api/friends?forceSync=true')
    giftFriends.value = rows.map(item => ({
      gid: String(item.gid),
      name: item.name,
      avatarUrl: item.avatarUrl,
    }))
    if (!giftFriends.value.length)
      giftFriendsError.value = '好友列表为空：先去「好友」页同步一次，或稍后再试'
  }
  catch (cause: any) {
    giftFriendsError.value = cause?.message || '好友列表读取失败，点「刷新好友」重试'
  }
  finally {
    giftFriendsLoading.value = false
  }
}

/** 勾选 / 取消勾选一位好友：改的是同一份 decorGiftText，保存逻辑不变。 */
function toggleDecorGiftGid(gid: string) {
  const key = String(gid || '').trim()
  if (!key) return
  const current = decorGiftDraftGids.value
  if (current.includes(key)) {
    setDecorGiftText(current.filter(item => item !== key).join(', '))
    return
  }
  if (current.length >= DECOR_GIFT_GIDS_MAX) {
    toast.warning(`送花名单最多选 ${DECOR_GIFT_GIDS_MAX} 个好友`)
    return
  }
  setDecorGiftText([...current, key].join(', '))
}

const autoSettings = ref<Record<string, any>>({})
const autoSettingsSaved = ref<Record<string, any>>({})
const autoSettingsLoading = ref(false)
const autoSettingsLoaded = ref(false)
const autoSettingsSaving = ref(false)
const autoSettingsError = ref('')
/**
 * 读取乐观锁：每次发 /api/settings 读取就 +1，保存成功也 +1。
 * 保存前发出、保存后才回来的那一份响应里还是旧值（0），
 * 不拦下来就会把用户刚填的 35 直接冲掉——这正是「保存成功但切菜单回来变回 0」的一种成因。
 */
let autoSettingsRequestId = 0

const autoDirty = computed(() => RESTAURANT_AUTOMATION_SWITCH_KEYS.some(
  key => (autoSettings.value[key] === true) !== (autoSettingsSaved.value[key] === true),
) || RESTAURANT_CHECK_NUMBER_KEYS.some(
  key => Number(autoSettings.value[key]) !== Number(autoSettingsSaved.value[key]),
)
  || Number(autoSettings.value[RESTOCK_THRESHOLD_KEY] ?? 0) !== Number(autoSettingsSaved.value[RESTOCK_THRESHOLD_KEY] ?? 0)
  || !isHireRolesEqual(autoSettings.value[HIRE_ROLES_KEY], autoSettingsSaved.value[HIRE_ROLES_KEY])
  || normalizeHireHours(autoSettings.value[HIRE_HOURS_KEY]) !== normalizeHireHours(autoSettingsSaved.value[HIRE_HOURS_KEY])
  || normalizeHireLimit(autoSettings.value[HIRE_LIMIT_KEY]) !== normalizeHireLimit(autoSettingsSaved.value[HIRE_LIMIT_KEY])
  || (autoSettings.value[HIRE_FRIEND_KEY] === true) !== (autoSettingsSaved.value[HIRE_FRIEND_KEY] === true)
  || normalizeDishStrategy(autoSettings.value[DISH_STRATEGY_KEY]) !== normalizeDishStrategy(autoSettingsSaved.value[DISH_STRATEGY_KEY])
  || normalizeDishFallback(autoSettings.value[DISH_FALLBACK_KEY]) !== normalizeDishFallback(autoSettingsSaved.value[DISH_FALLBACK_KEY])
  || normalizeDishId(autoSettings.value[MAIN_DISH_KEY]) !== normalizeDishId(autoSettingsSaved.value[MAIN_DISH_KEY])
  || normalizeDishId(autoSettings.value[SIDE_DISH_KEY]) !== normalizeDishId(autoSettingsSaved.value[SIDE_DISH_KEY])
  || decorGiftTextDirty.value,
)

// F-59：自动化草稿没保存就切菜单会丢掉刚填的值，离开页面前先让用户确认。
useUnsavedEditGuard(autoDirty)

/** 把布尔开关 + 2 个巡查间隔分钟数 + 1 个补货阈值 + 送花名单从账号配置里摘出来，缺省值跟后端一致（10 / 20 / 0 / []）。 */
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
  picked[DECOR_GIFT_GIDS_KEY] = normalizeDecorGiftGids(source?.[DECOR_GIFT_GIDS_KEY])
  picked[HIRE_ROLES_KEY] = normalizeHireRoles(source?.[HIRE_ROLES_KEY])
  picked[HIRE_HOURS_KEY] = normalizeHireHours(source?.[HIRE_HOURS_KEY])
  picked[HIRE_LIMIT_KEY] = normalizeHireLimit(source?.[HIRE_LIMIT_KEY])
  picked[HIRE_FRIEND_KEY] = source?.[HIRE_FRIEND_KEY] === true
  picked[DISH_STRATEGY_KEY] = normalizeDishStrategy(source?.[DISH_STRATEGY_KEY])
  picked[DISH_FALLBACK_KEY] = normalizeDishFallback(source?.[DISH_FALLBACK_KEY])
  picked[MAIN_DISH_KEY] = normalizeDishId(source?.[MAIN_DISH_KEY])
  picked[SIDE_DISH_KEY] = normalizeDishId(source?.[SIDE_DISH_KEY])
  return picked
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
    key: 'share',
    title: '每日分享',
    desc: '每天一次，先上报分享再领奖；默认关闭',
    items: [
      { key: 'restaurant_auto_daily_share', label: '每日分享礼包', hint: '今日餐厅分享礼包尚未领取（本地缓存显示已领则跳过）' },
    ],
  },
  {
    key: 'gift',
    title: '送花给好友',
    desc: '只送名单里列出的好友；道具是店里现有的大麦 / 满堂红 / 彩蝶迎宾',
    note: '花材来自店内库存',
    items: [
      { key: 'restaurant_auto_gift_decor', label: '自动给指定好友送餐厅鲜花', hint: '名单里有好友且店里有可送的鲜花；每日 100 次（三种花共享），同一好友同时最多摆 3 束；装饰花不吃周亲密度额度，没有每周上限' },
    ],
  },
  {
    key: 'orders',
    title: '订单与补货',
    desc: '收益与库存相关，默认开',
    items: [
      { key: 'restaurant_auto_process_orders', label: '自动结算订单', hint: '到点订单数大于 0' },
      { key: 'restaurant_auto_claim_offline', label: '自动领离线收益', hint: '仅当服务端下发未领的离线结算时领取（实测离线收益会直接进餐厅金币，多数时候没有可领项）' },
      { key: 'restaurant_auto_restock', label: '自动补货', hint: '已解锁、已上架，且库存百分比 ≤ 补货阈值（阈值 0 = 不满就补）的槽位' },
      { key: 'restaurant_auto_clean_trash', label: '自动清垃圾', hint: '垃圾数量大于 0' },
      { key: 'restaurant_auto_research', label: '自动研发新菜', hint: '没有菜品在研发中且可研发数量大于 0（按配方扣美食金币；要求先试配时自动揭示配方并试配）' },
      { key: 'restaurant_auto_list_dish', label: '自动上架新菜', hint: '已学会但未上架的菜：优先补同类型空槽位；没空位时只替换更弱且已售罄的菜（有库存等售完再换）' },
      { key: 'restaurant_auto_select_dish', label: '策略换菜', hint: '已学会但未上架的菜里按选菜策略挑最优，换主餐/配餐售价最低且已售罄的槽；旧菜有库存时等售完再换（自动补货同时暂停该槽）' },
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
      { key: 'restaurant_auto_study_fast', label: '极速偷师', hint: '跨好友择优 + 学完准点唤醒；需同时打开自动派学' },
    ],
  },
  {
    key: 'hire',
    title: '自动雇佣',
    desc: '有空缺岗位时自动挑单次最优候选（特长增益 + 岗位对口优先），默认关闭',
    note: '涉及金币支出',
    items: [
      { key: 'restaurant_auto_hire', label: '自动雇佣', hint: '有空缺岗位、候选人有匹配时长的档位、工资 ≤ 上限（0 = 不限）且 ≤ 当前可用美食金币；候选可改工种，按缺口岗位派工' },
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
  if (decorGiftTextDirty.value)
    labels.push('送花好友名单')
  if (!isHireRolesEqual(autoSettings.value[HIRE_ROLES_KEY], autoSettingsSaved.value[HIRE_ROLES_KEY]))
    labels.push('招什么岗位')
  if (normalizeHireHours(autoSettings.value[HIRE_HOURS_KEY]) !== normalizeHireHours(autoSettingsSaved.value[HIRE_HOURS_KEY]))
    labels.push('雇佣时长')
  if (normalizeHireLimit(autoSettings.value[HIRE_LIMIT_KEY]) !== normalizeHireLimit(autoSettingsSaved.value[HIRE_LIMIT_KEY]))
    labels.push('单次工资上限')
  if ((autoSettings.value[HIRE_FRIEND_KEY] === true) !== (autoSettingsSaved.value[HIRE_FRIEND_KEY] === true))
    labels.push('允许雇好友')
  if (normalizeDishStrategy(autoSettings.value[DISH_STRATEGY_KEY]) !== normalizeDishStrategy(autoSettingsSaved.value[DISH_STRATEGY_KEY]))
    labels.push('选菜策略')
  if (normalizeDishFallback(autoSettings.value[DISH_FALLBACK_KEY]) !== normalizeDishFallback(autoSettingsSaved.value[DISH_FALLBACK_KEY]))
    labels.push('指定菜备选策略')
  if (normalizeDishId(autoSettings.value[MAIN_DISH_KEY]) !== normalizeDishId(autoSettingsSaved.value[MAIN_DISH_KEY]))
    labels.push('指定主菜')
  if (normalizeDishId(autoSettings.value[SIDE_DISH_KEY]) !== normalizeDishId(autoSettingsSaved.value[SIDE_DISH_KEY]))
    labels.push('指定配餐')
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
  decorGiftText.value = decorGiftGidsText(autoSettingsSaved.value[DECOR_GIFT_GIDS_KEY])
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

// ---- 自动雇佣参数（F-23）：只改本地草稿，保存条出现后点「保存」才落盘 ----

/** 草稿里的岗位列表（归一化后），界面按钮的选中态按它算。 */
const hireRoles = computed(() => normalizeHireRoles(autoSettings.value[HIRE_ROLES_KEY]))

/** 已保存的工资上限文案（0 = 不限）。 */
const savedHireLimitText = computed(() => {
  const limit = normalizeHireLimit(autoSettingsSaved.value[HIRE_LIMIT_KEY])
  return limit > 0 ? `${limit.toLocaleString('zh-CN')} 金币` : '不限'
})

/** 招什么岗位：多选；至少保留一个，取消最后一个时不动（空会被后端回落成默认三岗，容易误解）。 */
function toggleHireRole(role: number) {
  const current = hireRoles.value
  const next = current.includes(role) ? current.filter(item => item !== role) : [...current, role]
  if (!next.length) return
  autoSettings.value = { ...autoSettings.value, [HIRE_ROLES_KEY]: normalizeHireRoles(next) }
}

/** 雇佣时长：只认 6/12/24 小时（服务端档位就是时长档）。 */
function setHireHours(hours: number) {
  autoSettings.value = { ...autoSettings.value, [HIRE_HOURS_KEY]: normalizeHireHours(hours) }
}

/** 单次工资上限：非负整数，0 = 不限；清空时存空串，保存时由 pickRestaurantAutomation 兜回 0。 */
function updateHireLimit(value: string | number | null | undefined) {
  let next: number | '' = ''
  if (value !== '' && value !== null && value !== undefined) {
    const num = Number(value)
    if (Number.isFinite(num)) next = normalizeHireLimit(num)
  }
  autoSettings.value = { ...autoSettings.value, [HIRE_LIMIT_KEY]: next }
}

/** 已保存的补货阈值（自动补货实际用的那个；草稿未保存时不参与判定预览）。 */
const savedRestockThreshold = computed(() => clampRestockThreshold(autoSettingsSaved.value[RESTOCK_THRESHOLD_KEY]))

/** 策略换菜参数（选菜策略 / 指定菜备选策略 / 指定主菜 / 指定配餐）：只改草稿，点保存才落盘。 */
function updateDishPolicyField(key: string, value: string | number) {
  autoSettings.value = { ...autoSettings.value, [key]: value }
}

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
  const requestId = ++autoSettingsRequestId
  autoSettingsLoading.value = true
  autoSettingsError.value = ''
  // 任务进度跟开关并行拉，离线时自己吞掉错误，不拖累开关读取
  void loadTaskProgress()
  try {
    const { data } = await api.get('/api/settings', { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
    // 期间用户已经保存过（或又发了一次读取）：这份响应是过期的，不能覆盖草稿
    if (requestId !== autoSettingsRequestId)
      return
    if (!data?.ok) throw new Error(data?.error || '读取自动化开关失败')
    const picked = pickRestaurantAutomation(data.data?.automation)
    autoSettings.value = picked
    autoSettingsSaved.value = { ...picked }
    decorGiftText.value = decorGiftGidsText(picked[DECOR_GIFT_GIDS_KEY])
    autoSettingsLoaded.value = true
  }
  catch (cause: any) {
    if (requestId === autoSettingsRequestId)
      autoSettingsError.value = cause?.message || '读取自动化开关失败'
  }
  finally {
    autoSettingsLoading.value = false
  }
}

/**
 * 保存后回读校验：只查「刚发出去的值，服务端现在读回来还是不是它」。
 * 后端把键静默丢掉时（白名单/归一化分支没覆盖），当场提示没生效，
 * 而不是让用户切个菜单回来才看见变回 0。
 * 返回服务端实际值，读不到就返回 null（读取失败不当作保存失败）。
 */
async function verifyAutoSettingsSaved(id: string) {
  try {
    const { data } = await api.get('/api/settings', { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
    if (!data?.ok)
      return null
    autoSettingsRequestId += 1
    const served = pickRestaurantAutomation(data.data?.automation)
    autoSettingsSaved.value = { ...served }
    return served[RESTOCK_THRESHOLD_KEY] ?? RESTOCK_THRESHOLD_MIN
  }
  catch {
    return null
  }
}

async function saveAutoSettings() {
  const id = accountId.value
  if (!id || autoSettingsSaving.value || !autoDirty.value) return
  autoSettingsSaving.value = true
  autoSettingsError.value = ''
  try {
    // 送花名单按文本框草稿归一化后一起落盘，后端 restaurantDecorGiftGids() 还会再兜一次
    const automation = pickRestaurantAutomation({
      ...autoSettings.value,
      [DECOR_GIFT_GIDS_KEY]: normalizeDecorGiftGids(decorGiftText.value),
    })
    const { data } = await api.post('/api/settings/save', { automation }, {
      headers: { 'x-account-id': id },
      skipErrorToast: true,
      timeout: 15000,
    } as any)
    if (!data?.ok && !data?.saved) throw new Error(data?.error || '保存自动化开关失败')
    // 已经在改的这一版比任何在途读取都新：让它们回来后作废，别再拿旧值覆盖草稿
    autoSettingsRequestId += 1
    autoSettingsSaved.value = { ...automation }
    // 草稿同步归一化后的值：空输入 / 小数 / 越界值保存时会被兜回合法值，
    // 不同步草稿的话 autoDirty 会一直为 true，保存条不消失。
    autoSettings.value = { ...automation }
    decorGiftText.value = decorGiftGidsText(automation[DECOR_GIFT_GIDS_KEY])
    // 回读校验：服务端读回来还是刚存的值才算真的存住了（F-58）。
    const servedThreshold = await verifyAutoSettingsSaved(id)
    if (!restockThresholdSaved({ [RESTOCK_THRESHOLD_KEY]: servedThreshold }, automation[RESTOCK_THRESHOLD_KEY])) {
      autoSettings.value = { ...autoSettings.value, [RESTOCK_THRESHOLD_KEY]: automation[RESTOCK_THRESHOLD_KEY] }
      autoSettingsError.value = `补货阈值没存住：本地后台读回来是 ${servedThreshold ?? '空'}%，请刷新后重试（若仍失败，重启本地后台）`
    }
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
  // 餐厅读写都要切场景 + 排队（写操作同样进互斥队列），axios 默认 10s 会先于后端超时：
  // 表现成网络错误/一直转圈，而动作其实还在后台队列里，用户重试就重复提交。
  else {
    const timeout = restaurantRequestTimeout(options.method, path)
    if (timeout)
      config.timeout = timeout
  }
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
  // 但动作收尾后的重读要放行 —— 那时 pendingAction 还在，挡掉就等于「只弹 toast 不刷新」（F-62）。
  if (!shouldRunRestaurantLoad({ busy: busy.value, loading: loading.value, afterAction: afterActionReload }))
    return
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
      error.value = restaurantErrorText(cause, '读取餐厅失败')
    }
  }
  finally {
    if (ownsRequest(id, version)) loading.value = false
  }
}

/** 动作收尾后的重读：此刻 pendingAction 还没清，得让 load() 放行（F-62）。 */
async function reloadAfterAction() {
  afterActionReload = true
  try {
    await load(true)
  }
  finally {
    afterActionReload = false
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
      toast.error(restaurantErrorText(cause, '读取子页失败'))
  }
  if (activeTab.value === 'auto' && !autoSettingsLoaded.value)
    void loadAutoSettings()
  // 自动化页的送花名单要列好友勾选：进页拉一次好友缓存
  if (activeTab.value === 'auto' && !giftFriends.value.length && !giftFriendsLoading.value)
    void loadGiftFriends()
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
    // 动作成功必须重读：不然只剩一条 toast，营业/员工/工资各页的数字都不动（F-62）
    await reloadAfterAction()
    // toast 是全局的，不会像原先的常驻 banner 那样被随后的 load(true) 覆盖掉
    toast.success(notice)
  }
  catch (cause: any) {
    const msg = restaurantErrorText(cause, '操作失败')
    // 服务端终极裁决：1054321 = 无待领工资（未结算/已领取/辞职），转友好提示并刷新状态
    if (path.endsWith('/wage/claim') && /1054321|无待领工资/.test(msg)) {
      toast.info('当前没有待领工资')
      await reloadAfterAction()
    }
    // 排队超时不等于没执行：动作可能还在后台队列里跑完，重读一次状态再告诉用户，
    // 免得他对着过期快照再点一次（那才是真正的重复提交）。
    else if (shouldReloadAfterError(cause)) {
      toast.warning(`${msg}，已重新读取餐厅状态`)
      await reloadAfterAction()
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
      // 同 runAction：pendingAction 还没清就要重读，得走放行版（F-62）
      await reloadAfterAction()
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

// 开业大吉按解锁天数分组：已完成的天默认收起、未完成默认展开，分组头可手动切换
const openingDayExpanded = ref<Record<string, boolean>>({})
const openingDayGroups = computed(() => groupOpeningTasksByDay(activities.value?.opening?.tasks || []))
function isOpeningDayExpanded(group: { key: string, complete: boolean }) {
  const override = openingDayExpanded.value[group.key]
  return typeof override === 'boolean' ? override : !group.complete
}
function toggleOpeningDay(group: { key: string, complete: boolean }) {
  openingDayExpanded.value = { ...openingDayExpanded.value, [group.key]: !isOpeningDayExpanded(group) }
}
watch([() => activities.value?.opening?.activityId, accountId], () => {
  openingDayExpanded.value = {}
})
// 双轨合并后的档位：免费已领且（进阶已领或进阶未解锁）才算整档领完
function battlePassTierClaimed(tier: { freeClaimed: boolean, paidClaimed: boolean }) {
  return !!tier.freeClaimed && (!!tier.paidClaimed || !activities.value?.battlePass?.unlocked)
}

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
/** 雇用确认弹窗里选的岗位：候选自带 working_job（1..3）时沿用；好友候选 job=0（未定）时在这里选，默认服务员 2。 */
const hireJob = ref(2)
/** 雇用确认弹窗里选的时长（F-61）：6 / 12 / 24 小时，下单时作为 hours 传给后端换算档位。 */
const hireDurationHours = ref<number>(6)
function setHireDuration(hours: number) {
  if (HIRE_HOURS_OPTIONS.includes(hours))
    hireDurationHours.value = hours
}
/** 当前时长档的雇佣代价：优先读候选 hireCosts 里对应那一档，找不到返回 null（界面显示「—」）。 */
function hireCostFor(candidate: RestaurantStaffDto['candidates'][number] | null | undefined) {
  return hireCostForHours(candidate, hireDurationHours.value)
}
/** 当前选中时长对应的档位名：服务端没给这一档报价时直接写「N 小时」，别回落到候选主档（会看错）。 */
function hireTierLabelFor(candidate: RestaurantStaffDto['candidates'][number] | null | undefined) {
  const hours = normalizeHireHours(hireDurationHours.value)
  const tier = (candidate?.hireCosts || []).find(row => Math.round(Number(row.hireSec || 0) / 3600) === hours)
  return tier?.tierName || `${hours} 小时`
}

/** 美食金币的道具 id（后端 COIN_ITEM_ID，core/src/services/restaurant/index.ts:45）。 */
const COIN_ITEM_ID = '1034'

/**
 * 候选行的 :key（F-25：cfg/uid 复合前缀键）。
 *
 * 后端 staffCandidateDto（core/src/services/restaurant/index.ts:1174-1179）优先给 target.gid，
 * 没有再退 cfg_id，最后退 `candidate-${index}`。**好友雇佣的候选没有 cfg_id**（source=2，
 * 走 target_id），只用 cfgId 会让这类行全部塌成同一个 key，Vue 直接复用错行的雇用按钮。
 * 所以按来源分前缀：有 cfgId 用 `cfg:`（再拼 gid 防同一份 cfg 重复下发），否则用 `uid:`。
 */
function candidateRowKey(candidate: RestaurantStaffDto['candidates'][number]) {
  const cfgId = String(candidate.cfgId || '')
  const uid = String(candidate.gid || '')
  if (cfgId) return uid ? `cfg:${cfgId}-uid:${uid}` : `cfg:${cfgId}`
  return `uid:${uid || candidate.name || candidate.staffId}`
}

/**
 * 候选是否在休息中：StaffCandidate.state=3 是好友休息中（实网快照：state 1=可雇 2=已在别家上班 3=休息中）。
 * 休息中的好友 working_job 为 0，直接发 HireStaff 会被服务端拒（1054326）。
 */
function candidateResting(candidate: RestaurantStaffDto['candidates'][number]) {
  return Number(candidate.hireState) === 3
}

/** 岗位名：优先用后端翻好的 jobName（working_job → 厨师/服务员/保安），再兜底本地映射。 */
function candidateJobLabel(candidate: RestaurantStaffDto['candidates'][number]) {
  if (candidateResting(candidate))
    return '休息中'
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
 * 能不能点「雇用」（F-23）：NPC（source=1）按 cfgId 认人，好友（source=2）没有 cfgId、只按 gid 认人。
 * 已在别家店里上班（employerShop）的候选两个来源都不能雇。
 */
function canHireCandidate(candidate: RestaurantStaffDto['candidates'][number]) {
  if (candidateResting(candidate)) return false
  if (candidate.employerShop) return false
  if (Number(candidate.source) === 2) {
    const gid = String(candidate.gid || '')
    return !!gid && gid !== '0'
  }
  return !!candidate.cfgId
}

/** 雇用按钮禁用原因（可用时为空串，作为 title 不显示）。 */
function hireCandidateHint(candidate: RestaurantStaffDto['candidates'][number]) {
  if (candidateResting(candidate)) return '好友正在休息中，暂不可雇佣'
  if (candidate.employerShop) return '该候选已在别家店里上班，不能雇用'
  if (canHireCandidate(candidate)) return ''
  return Number(candidate.source) === 2 ? '服务端没有返回好友 gid' : '服务端没有返回可雇用的 cfgId'
}

/** 候选来源文案：source=1 系统 NPC / source=2 好友。 */
function candidateSourceLabel(candidate: RestaurantStaffDto['candidates'][number]) {
  if (Number(candidate.source) === 2) return '好友'
  if (Number(candidate.source) === 1) return '系统'
  return '未知来源'
}

/** 候选人特长名（后端 staffCandidateDto 的 buffs）；没有特长返回空串。 */
function candidateBuffsText(candidate: RestaurantStaffDto['candidates'][number]) {
  return (candidate.buffs || [])
    .map(buff => String(buff?.name || ''))
    .filter(Boolean)
    .join('、')
}

/**
 * 在岗名额文案（F-25：`max===0` 表示不限，不能显示成 `0/0`）。
 *
 * staff.limit 来自 limits.employeeLimit（core/src/services/restaurant/index.ts:935），
 * 等级表缺失时会退化成 0 —— 那种情况下「在岗 2/0」「岗位空缺 0 个」都是假信息，
 * 统一显示「不限」，与上游 7563ff1e 对 StaffQuota.max===0 的处理一致。
 */
function staffLimitText(limit: number | string | null | undefined) {
  const value = Number(limit || 0)
  return value > 0 ? String(value) : '不限'
}

/** 岗位空缺：上限未知（0）时同样是「不限」，不要算出负数或 0。 */
function staffVacancyText(limit: number | string | null | undefined, employed: number) {
  const value = Number(limit || 0)
  if (value <= 0) return '不限'
  return String(Math.max(0, value - Number(employed || 0)))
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
  if (busy.value || !candidate || !canHireCandidate(candidate)) return
  hireJob.value = [1, 2, 3].includes(Number(candidate.job)) ? Number(candidate.job) : 2
  // 默认沿用候选主档对应的时长（6/12/24），认不出就 6 小时（F-61）
  hireDurationHours.value = defaultHireHours(candidate)
  hireTarget.value = candidate
}
function confirmHire() {
  const target = hireTarget.value
  hireTarget.value = null
  if (!target || !canHireCandidate(target)) return
  const payload: Record<string, any> = {
    // F-61：下单只传时长（6/12/24），由后端 staffTierIdByHours 换算档位；
    // 同时传 tierId 时后端还会校验「时长与档位一致」，这里不传更省事。
    hours: normalizeHireHours(hireDurationHours.value),
    // 后端 hireStaff 限 job ∈ 1..3（core/src/services/restaurant/actions.ts:223），
    // 服务端 working_job 给 0（未定）时按服务员发，与后端缺省一致。
    job: Number(hireJob.value || 2),
    source: Number(target.source || 1),
  }
  // 好友（source=2）没有 cfg_id，只按 targetId(gid) 认人；cfgId 只在 >0 时传。
  const cfgId = Number(target.cfgId || 0)
  if (Number.isSafeInteger(cfgId) && cfgId > 0) payload.cfgId = cfgId
  const targetId = Number(target.gid || 0)
  if (Number.isSafeInteger(targetId) && targetId > 0) payload.targetId = targetId
  void operateAction('hire', payload, `已雇佣 ${target.name || target.staffId}`)
}

async function changeStaffJob(member: RestaurantStaffDto['staffs'][number], job: number) {
  if (busy.value || !member?.canChangeJob || Number(member.job) === Number(job)) return
  await operateAction('changeStaffJob', { employmentId: member.employmentId, job: Number(job) }, '已调整员工岗位')
}

function rebalanceStaffJobs() {
  void operateAction('rebalanceStaffJobs', {}, '已按灶台配比调整岗位')
}

// ---- 装修：布局预览 / 保存 ----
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
// 分区子组件（partitions/*）通过这个上下文拿父组件的状态与动作：
// 传的是现有 refs / computeds / 函数的原始引用（不是 reactive 包装），
// 子组件解构后模板里照旧自动解包，行为与拆分前完全一致。
provide(RESTAURANT_PANEL_KEY, {
  overview,
  study,
  loading,
  pendingAction,
  busy,
  restaurantRemainSec,
  patrolCountdown,
  patrolHint,
  progressPercent,
  readyOrders,
  effectCount,
  sortedOrders,
  nowGain,
  hasOfflineSettlement,
  restockSlotCount,
  slotStats,
  slotGroups,
  load,
  runAction,
  goSection,
  openBusinessTasks,
  isOrderReady,
  orderCountdown,
  slotRemaining,
  slotCapacity,
  slotPercent,
  slotState,
  slotStateLabel,
  slotOrderLabel,
  slotSellText,
  slotIconUrl,
  durText,
  timeText,
  initialOf,
  assetOk,
  markAssetBroken,
  // 营业分区
  activeTab,
  AUTO_REFRESH_MS,
  isOnline,
  dishSlots,
  claimableWage,
  todoCount,
  lastRefreshText,
  silentRefreshing,
  confirmRestockAll,
  replaceSlot,
  replaceCandidates,
  replaceLoading,
  replaceError,
  replaceBusyDishId,
  openReplaceDish,
  closeReplaceDish,
  submitReplaceDish,
  refreshOverviewSilently,
  current,
  slotIsEmpty,
  slotNeedsRestock,
  // 偷学分区
  tabLoading,
  activeDispatches,
  finishedDispatches,
  studyDueHint,
  studyFriends,
  studyFriendsLoading,
  studyFriendsError,
  studyCandidates,
  studyCandidatesLoading,
  studyCandidatesError,
  studyHostGid,
  studyTarget,
  exposeTarget,
  loadStudyFriends,
  pickStudyHost,
  openStudyConfirm,
  confirmStudyDispatch,
  openExposeConfirm,
  confirmExpose,
  refreshStudySilently,
  focusDispatchPanel,
  friendNameOf,
  candidateTuition,
  exposeThresholdText,
  studyEndReasonText,
  studyBarWidth,
  dispatchProgressPercent,
  dispatchStatusText,
  dispatchMasteryText,
  recallRemainShortText,
  dishIconUrl,
  // 菜谱分区
  recipes,
  recipeStats,
  recipeCuisineRows,
  recipeRows,
  recipeCurrentGroup,
  recipeFilter,
  recipeQuery,
  recipeFilterActive,
  recipeFilterLabel,
  selectedCuisineId,
  RECIPE_FILTERS,
  recipePillTone,
  recipeStateText,
  clearRecipeFilters,
  clearRecipeRedDot,
  isResearching,
  canResearch,
  researchRemainText,
  researchTarget,
  researchingDishId,
  speedingDishId,
  openResearch,
  confirmResearch,
  speedUpRecipeResearch,
  trialTarget,
  trialSelected,
  trialQuery,
  trialIngredientOptions,
  openTrial,
  confirmTrial,
  toggleTrialIngredient,
  revealRecipe,
  revealTarget,
  revealingDishId,
  isRecipeRevealed,
  // 雇员分区
  staff,
  staffLimitText,
  staffVacancyText,
  hireTarget,
  hireJob,
  hireDurationHours,
  setHireDuration,
  hireCostFor,
  hireTierLabelFor,
  openHire,
  confirmHire,
  changeStaffJob,
  rebalanceStaffJobs,
  candidateJobLabel,
  candidateResting,
  candidateTierLabel,
  candidateRowKey,
  canHireCandidate,
  hireCandidateHint,
  candidateSourceLabel,
  candidateBuffsText,
  hireCostText,
  endAtText,
  avatarOk,
  markAvatarBroken,
  // 装修分区
  build,
  furnitureStockRows,
  furnitureTypeRows,
  furnitureTypeNearLimit,
  catalogFurnitureWithSkins,
  furnitureIconUrl,
  layoutDraft,
  layoutName,
  layoutSelectedCount,
  previewLayoutDraft,
  saveLayoutDraft,
  // 商城分区
  mall,
  mallSlot,
  mallActiveTab,
  refreshMall,
  buyMallProduct,
  // 好友分区
  friends,
  friendsLoading,
  friendsError,
  friendsCachedAt,
  friendsWithStore,
  friendsWithoutStore,
  loadFriends,
  studyAt,
  visitFriendRestaurant,
  // 自动化分区
  automation,
  AUTO_SWITCH_GROUPS,
  autoSettings,
  autoDirty,
  autoChangedItems,
  autoEnabledCount,
  autoSwitchTotal,
  autoSettingsLoaded,
  autoSettingsLoading,
  autoSettingsSaving,
  autoSettingsError,
  savedRestockThreshold,
  autoRestockDueCount,
  resetAutoSettings,
  saveAutoSettings,
  setAutoSwitch,
  updateAutoNumber,
  updateRestockThreshold,
  RESTOCK_THRESHOLD_KEY,
  decorGiftText,
  setDecorGiftText,
  decorGiftDraftGids,
  decorGiftSavedGids,
  DECOR_GIFT_GIDS_KEY,
  DECOR_GIFT_GIDS_MAX,
  giftFriends,
  giftFriendsLoading,
  giftFriendsError,
  loadGiftFriends,
  toggleDecorGiftGid,
  HIRE_ROLES_KEY,
  HIRE_HOURS_KEY,
  HIRE_LIMIT_KEY,
  HIRE_FRIEND_KEY,
  hireRoles,
  savedHireLimitText,
  toggleHireRole,
  setHireHours,
  updateHireLimit,
  DISH_STRATEGY_KEY,
  DISH_FALLBACK_KEY,
  MAIN_DISH_KEY,
  SIDE_DISH_KEY,
  DISH_STRATEGY_OPTIONS,
  DISH_FALLBACK_OPTIONS,
  updateDishPolicyField,
  ensureRecipes,
})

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
        <!-- 概览整段已搬到 partitions/OverviewPartition.vue（纯搬移，模板未改）；日志插槽透传给它 -->
        <OverviewPartition>
          <template v-if="$slots['overview-log']" #overview-log>
            <slot name="overview-log" />
          </template>
        </OverviewPartition>
      </template>

      <!-- 营业：所有经营动作集中在这一页，概览只留状态 -->
      <template v-else-if="activeTab === 'business'">
        <!-- 该分区已搬到 partitions/BusinessPartition.vue（纯搬移，模板未改） -->
        <BusinessPartition />
      </template>

      <!-- 好友：卡片墙 + 同步与缓存信息 -->
      <template v-else-if="activeTab === 'friends'">
        <!-- 该分区已搬到 partitions/FriendsPartition.vue（纯搬移，模板未改） -->
        <FriendsPartition />
      </template>
      <!-- 偷学：我在学 → 别人在学我 → 派学（带成本的动作放最后） -->
      <template v-else-if="activeTab === 'study'">
        <!-- 该分区已搬到 partitions/StudyPartition.vue（纯搬移，模板未改） -->
        <StudyPartition />
      </template>
      <!-- 菜谱：统计条 + 左菜系导航 + 右筛选表 -->
      <template v-else-if="activeTab === 'recipes'">
        <!-- 该分区已搬到 partitions/RecipesPartition.vue（纯搬移，模板未改） -->
        <RecipesPartition />
      </template>
      <!-- 雇员：工资概览 → 在岗 → 候选（无雇用 API，只展示代价） -->
      <template v-else-if="activeTab === 'staff'">
        <!-- 该分区已搬到 partitions/StaffPartition.vue（纯搬移，模板未改） -->
        <StaffPartition />
      </template>
      <!-- 装修：评分条 → 类型上限 + 扩建/布局 → 图鉴折叠 -->
      <template v-else-if="activeTab === 'build'">
        <!-- 该分区已搬到 partitions/BuildPartition.vue（纯搬移，模板未改） -->
        <BuildPartition />
      </template>
      <!-- 商城：餐厅礼包商店（8）与限时商店（9） -->
      <template v-else-if="activeTab === 'mall'">
        <!-- 该分区已搬到 partitions/MallPartition.vue（纯搬移，模板未改） -->
        <MallPartition />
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
              <div v-if="openingDayGroups.length" class="rest-opening-days">
                <section
                  v-for="group in openingDayGroups"
                  :key="`oday-${group.key}`"
                  class="rest-opening-day"
                  :class="{ 'is-complete': group.complete }"
                >
                  <button
                    type="button"
                    class="rest-opening-day__head"
                    :aria-expanded="isOpeningDayExpanded(group)"
                    @click="toggleOpeningDay(group)"
                  >
                    <span class="rest-opening-day__arrow" :class="{ 'is-open': isOpeningDayExpanded(group) }" aria-hidden="true">
                      <span class="i-carbon-chevron-right" />
                    </span>
                    <strong>{{ group.label }}</strong>
                    <span class="rest-opening-day__meta">{{ group.claimedCount }}/{{ group.total }}</span>
                    <span v-if="group.complete" class="rs-pill is-line">已完成</span>
                    <span v-else-if="group.claimableCount" class="rs-pill is-accent">可领 {{ group.claimableCount }} 项</span>
                    <span v-else class="rs-pill is-line">进行中</span>
                  </button>
                  <div v-show="isOpeningDayExpanded(group)" class="rest-task-list rest-opening-day__tasks">
                    <div
                      v-for="task in group.tasks"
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
                </section>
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
                  :key="`bp-${tier.tierId}`"
                  class="rest-task"
                  :class="{ 'is-claimable': tier.canClaim, 'is-claimed': battlePassTierClaimed(tier) }"
                >
                  <div class="rest-task__main">
                    <strong>第 {{ tier.tierId }} 档<template v-if="tier.threshold"> · {{ tier.threshold }} 分</template></strong>
                    <div class="rest-task__meta">
                      <span class="rest-task__reward">
                        免费 {{ tier.freeRewards.length ? tier.freeRewards.map((r: any) => `${r.name}×${r.count}`).join(' · ') : '—' }}<template v-if="tier.freeClaimed">（已领）</template>
                      </span>
                      <span class="rest-task__reward">
                        进阶 {{ tier.paidRewards.length ? tier.paidRewards.map((r: any) => `${r.name}×${r.count}`).join(' · ') : '—' }}<template v-if="tier.paidClaimed">（已领）</template><template v-else-if="!activities.battlePass.unlocked">（未解锁）</template>
                      </span>
                      <span class="rs-pill" :class="tier.canClaim ? 'is-accent' : (battlePassTierClaimed(tier) ? 'is-brand' : 'is-line')">
                        {{ tier.canClaim ? '待领取' : (battlePassTierClaimed(tier) ? '已领取' : (tier.reached ? '已达成' : '未达成')) }}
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
                  <button v-else type="button" class="btn btn--sm" disabled>{{ battlePassTierClaimed(tier) ? '已领' : '—' }}</button>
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
        <!-- 该分区已搬到 partitions/AutoPartition.vue（纯搬移，模板未改） -->
        <AutoPartition />
      </template>
    </main>
  </div>
</template>
