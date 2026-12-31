/* 餐厅面板的数据契约：从 RestaurantPanel.vue 抽出来，供面板本体与 partitions/* 子组件共用。
   纯搬移，字段与注释原样保留（2026-12-30 拆分区时抽出）。 */

export type RestaurantTab = 'overview' | 'business' | 'friends' | 'study' | 'recipes' | 'staff' | 'build' | 'mall' | 'auto'

export type ActiveTab = RestaurantTab | 'tasks'

export interface Reward { id: string, count: string, name: string, image?: string }

export interface DishSlot {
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

export interface FurnitureStock {
  furnitureId: string
  name: string
  furnitureType: string
  score: number
  count: number
  skins: Array<{ skinId: string, count: number, level?: number }>
}

export interface StudyDispatch {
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

export interface HostLearner {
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

export interface RestaurantStudyDto {
  dispatches: StudyDispatch[]
  learners: HostLearner[]
  dailyTuition: { earned: Reward | null, cap: Reward | null } | null
  recallingCount: number
  exposableCount: number
  payableCount: number
}

export interface StudyCandidate {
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

export interface StudyFriend {
  gid: number | string
  name?: string
  avatarUrl?: string
  hostType?: number
  source?: string
}

export interface RestaurantStaff {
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

export interface OpenOrder {
  orderId: string
  placeId?: string
  mainDishId?: string
  mainDishName: string
  sideDishId?: string
  sideDishName: string
  checkoutAtMs: string
  createdAtMs: string
}

export interface RecipeIngredient {
  ingredientId: string
  name: string
  type: number
  icon: string
  /** restaurant：辅料图在 /restaurant-assets/ingredients；game-config：作物/牧场产物走种子图 */
  iconSource: 'restaurant' | 'game-config'
}

export interface RecipeRow {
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

export interface RestaurantActivityDto {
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
  /** 离线结算（proto: OfflineSettlement，没有 claimed 字段；有值即待入账） */
  offlineSettlement: {
    offlineSeconds: number
    startedAtMs: string
    mainSoldCount: number
    sideSoldCount: number
    coin: string
    exp: string
  } | null
  /** 营业预测（proto: BusinessForecast） */
  forecast: {
    sellOutAtMs: string
    coinPerHour: string
    expPerHour: string
    ordersPerHour: string
  } | null
  social: { moochRemaining: number, moochQuota: number, trashes: Array<{ trashId: string }> } | null
  learners: Array<{ dishId: string, dishName: string, name: string, learnedSec: string, planStudySec: string }>
  buffs: Array<{ cfgId: string, name: string, desc: string, effectValue: string, endTime: string }>
  recipeSummary: { total: number, learned: number, researching: number, canResearch: number } | null
  catalog?: { nameMinLength: number, nameMaxLength: number, cuisines: Array<{ cuisineId: string, name: string, description: string }> }
  /** 待领工资状态：只有 unclaimedWage > 0 时营业待办才显示「领取」。 */
  staffOverview?: { employedCount: number, totalWage: string, unclaimedWage: string } | null
}

export interface RestaurantStaffDto {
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
    /** 候选特长（F-23 自动雇佣按品阶/岗位对口打分；面板显示特长名） */
    buffs?: Array<{
      name?: string
      type?: number
      grade?: number
      effectValue?: number | string
      scopeRole?: number
      scopeKind?: number
      desc?: string
    }>
    /** 是否已在别家店里上班（好友候选被别家雇佣时不能再雇） */
    employerShop?: boolean
  }>
  limit: number
  overview: { employedCount: number, totalWage: string, unclaimedWage: string } | null
}

export interface OpeningActivityDto {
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

export interface BattlePassActivityDto {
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
    /** 免费轨道当前可领（双轨合并后与 paidCanClaim 各自独立） */
    freeCanClaim: boolean
    /** 进阶轨道当前可领 */
    paidCanClaim: boolean
    /** 档位阈值：conditions[0].target，0 表示旧口径无此字段 */
    threshold: number
    canClaim: boolean
  }>
  claimableTierIds: number[]
  claimableCount: number
}

export interface RestaurantActivitiesDto {
  opening: OpeningActivityDto | null
  battlePass: BattlePassActivityDto | null
  error?: string
}

export interface MallProductDto {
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

export interface RestaurantMallDto {
  tabs: Array<{ slotType: number, name: string, products: MallProductDto[], error?: string }>
}

export interface RestaurantBuildDto {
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

export interface RestaurantRecipesDto {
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

export interface RestaurantAutomationDto {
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

export interface RestaurantTasksDto {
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

export interface RestaurantFriend {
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

export interface RevealResult {
  dishId: string
  dishName: string
  ingredients: RecipeIngredient[]
  costs: Reward[]
  notice: string
}

export interface LayoutDraftRow {
  instanceId: string
  furnitureId: string
  selected: boolean
  zoneId: number
  x: number
  y: number
  direction: number
}

/** 家具类型上限条（ownedByType / limitByType 对齐 decoTypeB 名字后的行）。 */
export interface FurnitureTypeRow {
  typeId: string
  name: string
  owned: number
  limit: number
  percent: number
  isNearLimit: boolean
  isFull: boolean
}

/** 图鉴卡片：一件家具一行，skins 是后端展开的全部皮肤，ownedSkins 是已拥有的那部分。 */
export interface CatalogFurnitureRow {
  id: string
  furnitureType: string
  score: number
  owned: number
  skins: Array<{ skinId: string, score: number, disabled: boolean }>
  mainSkinId: string
  ownedSkins: Array<{ skinId: string, score: number, disabled: boolean }>
}

/** 自动化开关分组（面板上的分组标题 + 每行开关的文案与检测条件）。 */
export interface AutoSwitchGroup {
  key: string
  title: string
  desc: string
  note?: string
  items: Array<{ key: string, label: string, hint: string }>
}

/** 房间格坐标闭区间；xMax/yMax 可能是 'cols'/'rows'，网格变大时按当前尺寸重算。 */
export interface RoomBoundsRule {
  xMin: number
  xMax: number | 'cols'
  yMin: number
  yMax: number | 'rows'
}

export interface RoomBounds {
  xMin: number
  xMax: number
  yMin: number
  yMax: number
}

/** GET /api/restaurant/levels 的 zone 条目（F-51）。104 街区 editable=false、没有矩形。 */
export interface RestaurantRoomZoneDto {
  id: string
  name: string
  allowedFurnitureTypes: number[]
  dirMask: number
  allowedDirections: number[]
  editable: boolean
  boundsRule: RoomBoundsRule | null
  bounds: RoomBounds | null
}

/** 家具几何（F-52 的 furnitureGeometry）：占格按 dir 展开，2/4 宽高互换。 */
export interface RestaurantRoomFurnitureGeometryDto {
  gridWidth: number
  gridHeight: number
  defaultDirection: number
  defaultDirectionName?: string
  defaultDirectionAllowed: boolean
  directionMask: number
  allowedDirections: number[]
  canDrag: boolean
  placeLayer: number
  source: string
  gridSizeByDirection: Record<string, { width: number, height: number }>
}

export interface RestaurantRoomFurnitureDto {
  id: string
  furnitureType: string
  score: number
  defaultSkins: string[]
  geometry: RestaurantRoomFurnitureGeometryDto
}

/** GET /api/restaurant/levels（F-51）：房间分区、投影参数、朝向与家具几何一次取全。 */
export interface RestaurantLevelsDto {
  floor: { id: string, name: string, cols: number, rows: number, editable: boolean }
  grid: {
    stageWidth: number
    stageHeight: number
    minFloorCoord: number
    tileWidthMax: number
    spanScale: number
    wallScale: number
    wallSliceRatio: number
    initialCells: number
    defaultCols: number
    defaultRows: number
    maxCols: number
    maxRows: number
    cols: number
    rows: number
    tileWidth: number
    tileHeight: number
    wallHeight: number
    mid: number
    centerX: number
    centerY: number
    projectHint: string
  }
  directions: Array<{ code: number, name: string, arrow: string, label: string }>
  zones: RestaurantRoomZoneDto[]
  furniture: RestaurantRoomFurnitureDto[]
  sources?: Record<string, string>
}
