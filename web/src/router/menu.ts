/**
 * 导航菜单。
 *
 * 三个并列的「游戏空间」——农场 / 牧场 / 餐厅，对应服务端的全局场景 1 / 2 / 3。
 * 空间之间靠侧栏顶部的空间切换器切换，不共用菜单；每个空间有自己的菜单集合。
 * 路由 meta.gameSpace 缺省视为 'farm'（农场是最早的默认空间）。
 */
export type GameSpaceKey = 'farm' | 'ranch' | 'restaurant'

export type RanchSection = 'personal' | 'illustrated' | 'mall' | 'friends' | 'activity'
export type RestaurantSection = 'overview' | 'business' | 'friends' | 'study' | 'recipes' | 'staff' | 'build' | 'mall' | 'auto'

export interface MenuItem {
  path: string
  name: string
  label: string
  icon: string
  component: () => Promise<any>
  meta?: {
    fullBleed?: boolean
    gameSpace?: GameSpaceKey
    ranchSection?: RanchSection
    restaurantSection?: RestaurantSection
  }
}

export const menuRoutes: MenuItem[] = [
  {
    path: '',
    name: 'dashboard',
    label: '概览',
    icon: 'i-carbon-dashboard',
    component: () => import('@/views/Dashboard.vue'),
  },
  {
    path: 'personal',
    name: 'personal',
    label: '个人',
    icon: 'i-carbon-sprout',
    component: () => import('@/views/Personal.vue'),
  },
  {
    path: 'illustrated',
    name: 'illustrated',
    label: '图鉴',
    icon: 'i-carbon-book',
    component: () => import('@/views/Illustrated.vue'),
  },
  {
    path: 'activity',
    name: 'activity-center',
    label: '活动',
    icon: 'i-carbon-events',
    component: () => import('@/views/ActivityCenter.vue'),
  },
  {
    path: 'friends',
    name: 'friends',
    label: '好友',
    icon: 'i-carbon-user-multiple',
    component: () => import('@/views/Friends.vue'),
  },
  {
    path: 'analytics',
    name: 'analytics',
    label: '分析',
    icon: 'i-carbon-chart-line',
    component: () => import('@/views/Analytics.vue'),
  },
  {
    path: 'ledger',
    name: 'ledger',
    label: '流水',
    icon: 'i-carbon-receipt',
    component: () => import('@/views/Ledger.vue'),
  },
  {
    path: 'solar-calendar',
    name: 'solar-calendar',
    label: '节令日历',
    icon: 'i-carbon-calendar',
    component: () => import('@/views/SolarCalendar.vue'),
  },
  {
    path: 'game-mall',
    name: 'game-mall',
    label: '游戏商城',
    icon: 'i-carbon-shopping-cart',
    component: () => import('@/views/GameMall.vue'),
  },
  {
    path: 'settings',
    name: 'Settings',
    label: '设置',
    icon: 'i-carbon-settings',
    component: () => import('@/views/Settings.vue'),
  },
]

export const ranchMenuRoutes: MenuItem[] = [
  { path: 'ranch', name: 'ranch-dashboard', label: '概览', icon: 'i-carbon-dashboard', component: () => import('@/views/RanchOverview.vue'), meta: { gameSpace: 'ranch' } },
  { path: 'ranch/personal', name: 'ranch-personal', label: '个人', icon: 'i-carbon-sprout', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'personal' } },
  { path: 'ranch/illustrated', name: 'ranch-illustrated', label: '图鉴', icon: 'i-carbon-book', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'illustrated' } },
  { path: 'ranch/activity', name: 'ranch-activity-center', label: '活动', icon: 'i-carbon-gift', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'activity' } },
  { path: 'ranch/friends', name: 'ranch-friends', label: '好友', icon: 'i-carbon-user-multiple', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'friends' } },
  { path: 'ranch/strategy', name: 'ranch-strategy', label: '策略', icon: 'i-carbon-settings-adjust', component: () => import('@/views/RanchStrategy.vue'), meta: { gameSpace: 'ranch' } },
  { path: 'ranch/ledger', name: 'ranch-ledger', label: '流水', icon: 'i-carbon-receipt', component: () => import('@/views/Ledger.vue'), meta: { gameSpace: 'ranch' } },
  { path: 'ranch/game-mall', name: 'ranch-game-mall', label: '游戏商城', icon: 'i-carbon-shopping-cart', component: () => import('@/views/Ranch.vue'), meta: { gameSpace: 'ranch', ranchSection: 'mall' } },
  { path: 'ranch/settings', name: 'ranch-Settings', label: '设置', icon: 'i-carbon-settings', component: () => import('@/views/Settings.vue'), meta: { gameSpace: 'ranch' } },
]

/**
 * 餐厅空间：常驻玩法（全局场景 3），分区对齐面板自带的分页。
 * 概览只做「看」——营业操作归「营业」、偷学操作归「偷学」，两边互不混。
 * 这里不挂「设置」——餐厅的开关都在自动化分区里，全局设置属于农场空间。
 */
export const restaurantMenuRoutes: MenuItem[] = [
  { path: 'restaurant', name: 'restaurant', label: '概览', icon: 'i-carbon-restaurant', component: () => import('@/views/Restaurant.vue'), meta: { gameSpace: 'restaurant', restaurantSection: 'overview' } },
  { path: 'restaurant/business', name: 'restaurant-business', label: '营业', icon: 'i-carbon-store', component: () => import('@/views/Restaurant.vue'), meta: { gameSpace: 'restaurant', restaurantSection: 'business' } },
  { path: 'restaurant/friends', name: 'restaurant-friends', label: '好友', icon: 'i-carbon-user-multiple', component: () => import('@/views/Restaurant.vue'), meta: { gameSpace: 'restaurant', restaurantSection: 'friends' } },
  { path: 'restaurant/study', name: 'restaurant-study', label: '偷学', icon: 'i-carbon-user-follow', component: () => import('@/views/Restaurant.vue'), meta: { gameSpace: 'restaurant', restaurantSection: 'study' } },
  { path: 'restaurant/recipes', name: 'restaurant-recipes', label: '菜谱', icon: 'i-carbon-book', component: () => import('@/views/Restaurant.vue'), meta: { gameSpace: 'restaurant', restaurantSection: 'recipes' } },
  { path: 'restaurant/staff', name: 'restaurant-staff', label: '雇员', icon: 'i-carbon-user-multiple', component: () => import('@/views/Restaurant.vue'), meta: { gameSpace: 'restaurant', restaurantSection: 'staff' } },
  { path: 'restaurant/build', name: 'restaurant-build', label: '装修', icon: 'i-carbon-building', component: () => import('@/views/Restaurant.vue'), meta: { gameSpace: 'restaurant', restaurantSection: 'build' } },
  { path: 'restaurant/mall', name: 'restaurant-mall', label: '商城', icon: 'i-carbon-shopping-cart', component: () => import('@/views/Restaurant.vue'), meta: { gameSpace: 'restaurant', restaurantSection: 'mall' } },
  { path: 'restaurant/auto', name: 'restaurant-auto', label: '自动化', icon: 'i-carbon-settings-adjust', component: () => import('@/views/Restaurant.vue'), meta: { gameSpace: 'restaurant', restaurantSection: 'auto' } },
]

export const SPACE_MENUS: Record<GameSpaceKey, MenuItem[]> = {
  farm: menuRoutes,
  ranch: ranchMenuRoutes,
  restaurant: restaurantMenuRoutes,
}

/** 各空间根路径，空间切换时找不到同名页面就落到这里。 */
export const SPACE_ROOTS: Record<GameSpaceKey, string> = {
  farm: '',
  ranch: 'ranch',
  restaurant: 'restaurant',
}

export const SPACE_LABELS: Record<GameSpaceKey, string> = {
  farm: '农场',
  ranch: '牧场',
  restaurant: '餐厅',
}

export const SPACE_ORDER: GameSpaceKey[] = ['farm', 'ranch', 'restaurant']

export const allMenuRoutes = [...menuRoutes, ...ranchMenuRoutes, ...restaurantMenuRoutes]

/** 路由 meta 里没写 gameSpace 的都是农场（默认空间）。 */
export function resolveSpace(meta: { gameSpace?: GameSpaceKey } | null | undefined): GameSpaceKey {
  return (meta?.gameSpace as GameSpaceKey) || 'farm'
}

export function getSpaceMenu(space: GameSpaceKey): MenuItem[] {
  return SPACE_MENUS[space] || menuRoutes
}

/** 去掉空间前缀后的基础名，用于在另一空间里找「同位置」的页面。 */
export function stripSpacePrefix(name: string): string {
  return String(name || '').replace(/^(ranch|restaurant)-/, '')
}

/** 目标空间里与当前页面「同名」的页面路径，找不到就落到该空间根。 */
export function spaceDestination(currentName: string | symbol | null | undefined, target: GameSpaceKey): string {
  const base = stripSpacePrefix(String(currentName || 'dashboard'))
  const prefix = target === 'farm' ? '' : `${target}-`
  const item = getSpaceMenu(target).find(entry => entry.name === `${prefix}${base}`)
  return `/${item?.path ?? SPACE_ROOTS[target]}`
}
