/**
 * 餐厅面板的分区上下文（provide/inject）。
 *
 * 拆分区的做法：父组件 RestaurantPanel.vue 仍持有全部状态与动作，用 `provide` 把
 * 「已经存在的 refs / computeds / 函数」原样收进一个普通对象下发；子分区 `inject` 之后
 * 按原变量名解构，模板一字不改。这样搬移不引入新 store，也不复制状态。
 *
 * 类型只写分区真正用到的那部分（每个分区落地时在这里补自己需要的成员），
 * 既让 vue-tsc 能查模板里的拼写错误，也不会让接口无限膨胀。
 */
import type { ComputedRef, InjectionKey, Ref } from 'vue'
import type {
  ActiveTab,
  AutoSwitchGroup,
  CatalogFurnitureRow,
  DishSlot,
  FurnitureStock,
  FurnitureTypeRow,
  HostLearner,
  LayoutDraftRow,
  MallProductDto,
  OpenOrder,
  RecipeIngredient,
  RecipeRow,
  RevealResult,
  RestaurantActivityDto,
  RestaurantAutomationDto,
  RestaurantBuildDto,
  RestaurantFriend,
  RestaurantMallDto,
  RestaurantStaffDto,
  RestaurantRecipesDto,
  RestaurantStudyDto,
  RestaurantTab,
  StudyCandidate,
  StudyDispatch,
  StudyFriend,
} from './types'

export interface RestaurantPanelContext {
  // ---- 数据 ----
  overview: Ref<RestaurantActivityDto | null>
  study: Ref<RestaurantStudyDto | null>
  // ---- 视图状态 ----
  loading: Ref<boolean>
  pendingAction: Ref<string>
  busy: ComputedRef<boolean>
  restaurantRemainSec: Ref<number | null>
  // ---- 概览用的派生值 ----
  patrolCountdown: ComputedRef<string>
  patrolHint: ComputedRef<string>
  progressPercent: ComputedRef<number>
  readyOrders: ComputedRef<OpenOrder[]>
  effectCount: ComputedRef<number>
  sortedOrders: ComputedRef<OpenOrder[]>
  nowGain: ComputedRef<{ orders: number, offlineCoin: number, total: number }>
  /** 离线结算是否有实际内容（proto 无 claimed，有内容即待领）。 */
  hasOfflineSettlement: ComputedRef<boolean>
  restockSlotCount: ComputedRef<number>
  slotStats: ComputedRef<{ unlocked: number, total: number, ready: number }>
  slotGroups: ComputedRef<Array<{ key: string, label: string, type: number, slots: DishSlot[] }>>
  // ---- 动作 ----
  load: (force?: boolean) => Promise<void>
  runAction: (path: string, body?: Record<string, any>, successText?: string) => Promise<void>
  goSection: (tab: RestaurantTab) => void
  openBusinessTasks: () => void
  // ---- 营业分区 ----
  activeTab: ComputedRef<ActiveTab>
  AUTO_REFRESH_MS: number
  isOnline: ComputedRef<boolean>
  dishSlots: ComputedRef<DishSlot[]>
  claimableWage: ComputedRef<number>
  todoCount: ComputedRef<number>
  lastRefreshText: ComputedRef<string>
  silentRefreshing: Ref<boolean>
  confirmRestockAll: Ref<boolean>
  replaceSlot: Ref<DishSlot | null>
  /** 候选菜带 isCurrentCuisine 标记（父组件在 computed 里补的字段）。 */
  replaceCandidates: ComputedRef<Array<RecipeRow & { isCurrentCuisine: boolean }>>
  replaceLoading: Ref<boolean>
  replaceError: Ref<string>
  replaceBusyDishId: Ref<string>
  openReplaceDish: (slot: DishSlot) => Promise<void>
  closeReplaceDish: () => void
  submitReplaceDish: (recipe: RecipeRow) => Promise<void>
  refreshOverviewSilently: () => Promise<void>
  current: (id: string, version: number) => boolean
  slotIsEmpty: (slot: DishSlot) => boolean
  slotNeedsRestock: (slot: DishSlot) => boolean
  // ---- 偷学分区 ----
  tabLoading: ComputedRef<boolean>
  activeDispatches: ComputedRef<StudyDispatch[]>
  finishedDispatches: ComputedRef<StudyDispatch[]>
  studyDueHint: ComputedRef<string>
  studyFriends: Ref<StudyFriend[]>
  studyFriendsLoading: Ref<boolean>
  studyFriendsError: Ref<string>
  studyCandidates: Ref<StudyCandidate[]>
  studyCandidatesLoading: Ref<boolean>
  studyCandidatesError: Ref<string>
  studyHostGid: Ref<string>
  studyTarget: Ref<StudyCandidate | null>
  exposeTarget: Ref<HostLearner | null>
  loadStudyFriends: (forceSync?: boolean) => Promise<void>
  pickStudyHost: (gid: number | string, hostType?: number) => Promise<void>
  openStudyConfirm: (candidate: StudyCandidate) => void
  confirmStudyDispatch: () => void
  openExposeConfirm: (learner: HostLearner) => void
  confirmExpose: () => void
  refreshStudySilently: () => Promise<void>
  focusDispatchPanel: () => void
  friendNameOf: (gid: string) => string
  candidateTuition: (candidate: StudyCandidate) => string
  exposeThresholdText: (learner: HostLearner) => string
  studyEndReasonText: (reason?: number) => string
  studyBarWidth: (learnedSec: string | number | null | undefined, planSec: string | number | null | undefined) => number
  /** 我在学进度：state=DONE 直接 100%。 */
  dispatchProgressPercent: (record: StudyDispatch) => number
  /** 我在学状态文案：state=DONE 写「已完成，待召回」，否则写剩余时间。 */
  dispatchStatusText: (record: StudyDispatch) => string
  /** 我在学熟练度文案「已积累熟练度 pending/expected」（用 pending，不用 gained）。 */
  dispatchMasteryText: (record: StudyDispatch) => string
  recallRemainShortText: (record: StudyDispatch) => string
  dishIconUrl: (dishId: string | number | null | undefined) => string
  // ---- 菜谱分区 ----
  recipes: Ref<RestaurantRecipesDto | null>
  recipeStats: ComputedRef<{ total: number, groups: number, learned: number, owned: number, researching: number, canResearch: number }>
  recipeCuisineRows: ComputedRef<Array<{ cuisineId: string, name: string, isCurrent: boolean, learned: number, total: number }>>
  recipeRows: ComputedRef<RecipeRow[]>
  recipeCurrentGroup: ComputedRef<RestaurantRecipesDto['groups'][number] | null>
  recipeFilter: Ref<'all' | 'can' | 'researching' | 'learned' | 'locked'>
  recipeQuery: Ref<string>
  recipeFilterActive: ComputedRef<boolean>
  recipeFilterLabel: ComputedRef<string>
  selectedCuisineId: Ref<string>
  RECIPE_FILTERS: Array<{ key: 'all' | 'can' | 'researching' | 'learned' | 'locked', label: string }>
  recipePillTone: (recipe: RecipeRow) => string
  recipeStateText: (recipe: RecipeRow) => string
  clearRecipeFilters: () => void
  clearRecipeRedDot: () => void
  isResearching: (recipe: RecipeRow) => boolean
  canResearch: (recipe: RecipeRow) => boolean
  researchRemainText: (recipe: RecipeRow) => string
  researchTarget: Ref<RecipeRow | null>
  researchingDishId: Ref<string>
  speedingDishId: Ref<string>
  openResearch: (recipe: RecipeRow) => void
  confirmResearch: (recipe?: RecipeRow) => void
  speedUpRecipeResearch: (recipe: RecipeRow, count?: number) => Promise<void>
  trialTarget: Ref<RecipeRow | null>
  trialSelected: Ref<string[]>
  trialQuery: Ref<string>
  trialIngredientOptions: ComputedRef<RecipeIngredient[]>
  openTrial: (recipe: RecipeRow) => void
  confirmTrial: () => void
  toggleTrialIngredient: (id: string) => void
  revealRecipe: (recipe: RecipeRow) => void
  revealTarget: Ref<RevealResult | null>
  revealingDishId: Ref<string>
  isRecipeRevealed: (recipe: RecipeRow) => boolean
  // ---- 雇员分区 ----
  staff: Ref<RestaurantStaffDto | null>
  /** 在岗上限文案：limit<=0（等级表缺失）显示「不限」。 */
  staffLimitText: (limit: number | string | null | undefined) => string
  /** 岗位空缺：上限未知时返回「不限」。 */
  staffVacancyText: (limit: number | string | null | undefined, employed: number) => string
  hireTarget: Ref<RestaurantStaffDto['candidates'][number] | null>
  /** 雇用确认弹窗里选的岗位（1=厨师 2=服务员 3=保安）；候选 job=0（未定）时由用户选，默认 2。 */
  hireJob: Ref<number>
  /** 雇用确认弹窗里选的时长（6/12/24 小时，F-61）。 */
  hireDurationHours: Ref<number>
  setHireDuration: (hours: number) => void
  /** 当前时长档对应的雇佣代价；该档没有报价时返回 null。 */
  hireCostFor: (candidate: RestaurantStaffDto['candidates'][number] | null | undefined) => { itemId: string, count: string } | null
  /** 当前选中时长对应的档位文案（没有这一档报价时是「N 小时」）。 */
  hireTierLabelFor: (candidate: RestaurantStaffDto['candidates'][number] | null | undefined) => string
  openHire: (candidate: RestaurantStaffDto['candidates'][number]) => void
  confirmHire: () => void
  /** 调岗：把在岗员工换到另一个岗位（仅 canChangeJob=true 可用）。 */
  changeStaffJob: (member: RestaurantStaffDto['staffs'][number], job: number) => Promise<void>
  /** 按灶台配比把在岗员工调到合适岗位（服务端按当前布局与配额执行）。 */
  rebalanceStaffJobs: () => void
  candidateJobLabel: (candidate: RestaurantStaffDto['candidates'][number]) => string
  /** 好友候选是否休息中（hireState=3），休息中不可雇佣。 */
  candidateResting: (candidate: RestaurantStaffDto['candidates'][number]) => boolean
  candidateTierLabel: (candidate: RestaurantStaffDto['candidates'][number]) => string
  candidateRowKey: (candidate: RestaurantStaffDto['candidates'][number]) => string
  /** 能否点「雇用」：NPC 要 cfgId，好友（source=2）要 gid，employerShop 一律不可雇。 */
  canHireCandidate: (candidate: RestaurantStaffDto['candidates'][number]) => boolean
  /** 雇用按钮禁用原因（可用时为空串）。 */
  hireCandidateHint: (candidate: RestaurantStaffDto['candidates'][number]) => string
  /** 候选来源文案：系统 / 好友 / 未知来源。 */
  candidateSourceLabel: (candidate: RestaurantStaffDto['candidates'][number]) => string
  /** 候选人特长名（顿号连接），没有返回空串。 */
  candidateBuffsText: (candidate: RestaurantStaffDto['candidates'][number]) => string
  hireCostText: (cost: { itemId: string, count: string } | null | undefined) => string
  endAtText: (value: string | number | null | undefined) => string
  avatarOk: (url: string) => boolean
  markAvatarBroken: (url: string) => void
  // ---- 装修分区 ----
  build: Ref<RestaurantBuildDto | null>
  furnitureStockRows: ComputedRef<Array<FurnitureStock & { iconSkinId: string }>>
  furnitureTypeRows: ComputedRef<FurnitureTypeRow[]>
  furnitureTypeNearLimit: ComputedRef<FurnitureTypeRow[]>
  catalogFurnitureWithSkins: ComputedRef<CatalogFurnitureRow[]>
  furnitureIconUrl: (skinId: string | number | null | undefined) => string
  layoutDraft: Ref<LayoutDraftRow[]>
  layoutName: Ref<string>
  layoutSelectedCount: ComputedRef<number>
  previewLayoutDraft: () => void
  saveLayoutDraft: () => void
  // ---- 商城分区 ----
  mall: Ref<RestaurantMallDto | null>
  mallSlot: Ref<number>
  mallActiveTab: ComputedRef<RestaurantMallDto['tabs'][number] | null>
  refreshMall: () => Promise<void>
  buyMallProduct: (product: MallProductDto) => Promise<void>
  // ---- 好友分区 ----
  friends: Ref<RestaurantFriend[]>
  friendsLoading: Ref<boolean>
  friendsError: Ref<string>
  friendsCachedAt: Ref<number>
  friendsWithStore: ComputedRef<RestaurantFriend[]>
  friendsWithoutStore: ComputedRef<RestaurantFriend[]>
  loadFriends: (force?: boolean) => Promise<void>
  studyAt: (friend: RestaurantFriend) => void
  visitFriendRestaurant: (friend: RestaurantFriend) => Promise<void>
  // ---- 自动化分区 ----
  automation: Ref<RestaurantAutomationDto | null>
  AUTO_SWITCH_GROUPS: AutoSwitchGroup[]
  autoSettings: Ref<Record<string, any>>
  autoDirty: ComputedRef<boolean>
  autoChangedItems: ComputedRef<string[]>
  autoEnabledCount: ComputedRef<number>
  autoSwitchTotal: number
  autoSettingsLoaded: Ref<boolean>
  autoSettingsLoading: Ref<boolean>
  autoSettingsSaving: Ref<boolean>
  autoSettingsError: Ref<string>
  savedRestockThreshold: ComputedRef<number>
  autoRestockDueCount: ComputedRef<number>
  resetAutoSettings: () => void
  saveAutoSettings: () => Promise<void>
  setAutoSwitch: (key: string, value: boolean | undefined) => void
  updateAutoNumber: (key: string, value: string | number | null | undefined) => void
  updateRestockThreshold: (value: string | number | null | undefined) => void
  RESTOCK_THRESHOLD_KEY: string
  /** 送花好友名单（restaurant_decor_gift_gids）的文本框草稿与归一化结果。 */
  decorGiftText: Ref<string>
  setDecorGiftText: (value: string | null | undefined) => void
  decorGiftDraftGids: ComputedRef<string[]>
  decorGiftSavedGids: ComputedRef<string[]>
  DECOR_GIFT_GIDS_KEY: string
  DECOR_GIFT_GIDS_MAX: number
  /** 送花名单的好友列表（只读 /api/friends/cache，不打游戏协议）。 */
  giftFriends: Ref<StudyFriend[]>
  giftFriendsLoading: Ref<boolean>
  giftFriendsError: Ref<string>
  loadGiftFriends: (forceSync?: boolean) => Promise<void>
  /** 勾选 / 取消勾选一位好友，直接改 decorGiftText 草稿。 */
  toggleDecorGiftGid: (gid: string) => void
  /** 自动雇佣参数键（F-23）：岗位列表 / 时长 / 工资上限 / 是否允许雇好友。 */
  HIRE_ROLES_KEY: string
  HIRE_HOURS_KEY: string
  HIRE_LIMIT_KEY: string
  HIRE_FRIEND_KEY: string
  /** 草稿里的岗位列表（归一化后）。 */
  hireRoles: ComputedRef<number[]>
  /** 已保存的工资上限文案（0 = 不限）。 */
  savedHireLimitText: ComputedRef<string>
  toggleHireRole: (role: number) => void
  setHireHours: (hours: number) => void
  updateHireLimit: (value: string | number | null | undefined) => void
  /** 策略换菜（二期）：选菜策略 / 指定菜备选策略 / 指定主配菜 dishId 的参数键与选项。 */
  DISH_STRATEGY_KEY: string
  DISH_FALLBACK_KEY: string
  MAIN_DISH_KEY: string
  SIDE_DISH_KEY: string
  DISH_STRATEGY_OPTIONS: { value: string, label: string }[]
  DISH_FALLBACK_OPTIONS: { value: string, label: string }[]
  updateDishPolicyField: (key: string, value: string | number) => void
  /** 确保菜谱已加载（「指定菜品」下拉的选项来源；和菜谱页共用缓存）。 */
  ensureRecipes: () => Promise<void>
  // ---- 展示小工具 ----
  isOrderReady: (order: OpenOrder) => boolean
  orderCountdown: (order: OpenOrder) => string
  slotRemaining: (slot: DishSlot) => number
  slotCapacity: (slot: DishSlot) => number
  slotPercent: (slot: DishSlot) => number
  slotState: (slot: DishSlot) => 'locked' | 'out' | 'warn' | 'ok'
  slotStateLabel: (slot: DishSlot) => string
  slotOrderLabel: (slot: DishSlot) => string
  slotSellText: (slot: DishSlot) => string
  slotIconUrl: (slot: DishSlot) => string
  durText: (ms: number | string | null | undefined) => string
  timeText: (ms: number | string | null | undefined) => string
  initialOf: (name: string, fallback?: string) => string
  assetOk: (url: string) => boolean
  markAssetBroken: (url: string) => void
}

export const RESTAURANT_PANEL_KEY: InjectionKey<RestaurantPanelContext> = Symbol('restaurant-panel-context')
