<script setup lang="ts">
import type { SettingsState } from '@/stores/setting'
import { NCheckbox, NCheckboxGroup } from 'naive-ui/es/checkbox'
import { NSelect } from 'naive-ui/es/select'
import { computed, onMounted, reactive, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import HourInput from '@/components/ui/HourInput.vue'
import { useAccountStore } from '@/stores/account'
import { useFriendStore } from '@/stores/friend'
import { ranchFeedWindowSummary } from '@/utils/ranch'
import { auditTravelWhitelist, cleanedTravelWhitelist, normalizeTravelWhitelist } from '@/utils/travel-whitelist.mjs'
import RanchCubPriority from './RanchCubPriority.vue'
import RestaurantAutomationCard from './RestaurantAutomationCard.vue'
import TravelDogPriority from './TravelDogPriority.vue'
import AutomationSaveBar from './AutomationSaveBar.vue'

export type AutomationSettingsFormModel = Pick<
  SettingsState,
  | 'automation'
  | 'fertilizerBuyOrganicCount'
  | 'fertilizerBuyOrganicThresholdHours'
  | 'fertilizerBuyNormalCount'
  | 'fertilizerBuyNormalThresholdHours'
  | 'fertilizerBuyCheckIntervalMinutes'
  | 'autoAcceptFriendMinLevel'
  | 'autoAcceptRequireOwnLevel'
  | 'autoAcceptHarvestStealEnabled'
  | 'autoAcceptHarvestStealHarvest'
  | 'autoAcceptHarvestStealSteal'
  | 'friendItemAutoPlaceGids'
  | 'friendItemAutoPlaceItemIds'
  | 'friendItemAutoPlaceIntervalMinutes'
> & { emailClaimHour: number | string }

const props = withDefaults(defineProps<{
  inRanch?: boolean
  panel?: 'automation' | 'strategy'
  /** 页面级统一保存时隐藏表单自带的底部按钮。 */
  hideSave?: boolean
  /** 未保存的改动项数（-1 = 不显示计数，沿用整块保存条）。 */
  unsavedCount?: number
  ranchAnimalOptions?: Array<{ value: number, label: string, kind: string }>
  ranchAnimalOptionsLoading?: boolean
  ranchAnimalOptionsError?: string
  accountId?: string
  connected?: boolean
  saving: boolean
  fertilizerLandTypeOptions: Array<{ label: string, value: string }>
  fertilizerOptions: Array<{ label: string, value: string }>
}>(), { inRanch: false, panel: 'automation', ranchAnimalOptions: () => [], accountId: '', connected: false, unsavedCount: -1 })

const emit = defineEmits<{
  save: []
  reloadAnimals: []
  reset: []
}>()

const settings = defineModel<AutomationSettingsFormModel>({ required: true })

// 两套放道具调度器同时开会重复投放、浪费背包道具：上方「自动投放道具」优先，密友侧只领奖。
const friendItemPlaceOn = computed(() => settings.value.automation.friend_item_auto_place === true)

// 同游白名单在面板里按逗号分隔的 uid 文本编辑，保存时还原成数组；空列表=一个都不邀请/接受。
// 历史配置里可能是字符串或空值，读取时一律兜底，避免 .join is not a function 打挂整个设置页。
function uidListToText(value: unknown): string {
  if (Array.isArray(value)) return value.join(',')
  if (typeof value === 'string') return value
  return ''
}
function textToUidList(value: string): string[] {
  return String(value ?? '').split(',').map(item => item.trim()).filter(Boolean)
}
const travelInviteUidsText = computed({
  get: () => uidListToText(settings.value.automation.travel_auto_invite_uids),
  set: (value: string) => {
    settings.value.automation.travel_auto_invite_uids = textToUidList(value)
  },
})
const travelAcceptUidsText = computed({
  get: () => uidListToText(settings.value.automation.travel_auto_accept_uids),
  set: (value: string) => {
    settings.value.automation.travel_auto_accept_uids = textToUidList(value)
  },
})

// 自动投放道具的好友 / 道具候选：好友列表按需加载，道具清单跟随物品表按 type=23 + 无 interaction_type 判定。
const friendStore = useFriendStore()
const friendItemOptions = computed(() => (Array.isArray(friendStore.friends) ? friendStore.friends : [])
  .map((friend: any) => ({
    label: `${String(friend?.name || friend?.remark || '好友')}（${String(friend?.gid || '')}）`,
    value: toNumber(friend?.gid),
  }))
  .filter((option: { value: number }) => Number.isFinite(option.value) && option.value > 0))

// 可投放好友农场的农场级道具（type=23、无 interaction_type）。实际能否投放仍由后端清单逐项校验。
const FRIEND_PLACEMENT_ITEMS: Array<{ label: string, value: number }> = [
  { label: '小兔子（6011，+10 亲密度）', value: 6011 },
  { label: '发疯大葱（6012，+20 亲密度）', value: 6012 },
  { label: '烟花·玉兔望月（6001）', value: 6001 },
  { label: '烟花·花好月圆（6002）', value: 6002 },
]
const friendItemItemOptions = computed(() => FRIEND_PLACEMENT_ITEMS)

// ==================== 同游白名单审计（宠物旅行） ====================
// 白名单存的是好友 uid（与密友自动化同一套 id），是持久化数组，不会随好友列表变化自动清理：
// 界面上可能残留自己或早已不是好友的 uid。计数只报当前好友里真正会生效的条目，
// 失效条目单独提示并可一键清理（后端 travelWhiteList 也会剔除自己）。
const accountStore = useAccountStore()
/** 当前账号自己的 gid（来自 /api/accounts 的运行时状态；读不到时为空，后端仍会按登录态剔除自己）。 */
const travelSelfGid = computed(() => String(accountStore.currentAccount?.gid ?? '').trim())
const travelFriendAccountId = computed(() => String(props.accountId || ''))
/** 只认属于当前账号的好友列表：friendStore 是全局单例，切号后旧账号的列表不能拿来审计新账号。 */
const travelFriendListReady = computed(() => !!travelFriendAccountId.value
  && friendStore.friendsAccountId === travelFriendAccountId.value
  && Array.isArray(friendStore.friends)
  && friendStore.friends.length > 0)
const travelFriendUids = computed(() => (travelFriendListReady.value ? friendStore.friends : [])
  .map((friend: any) => String(friend?.gid ?? '').trim())
  .filter(Boolean))
const travelInviteAudit = computed(() => auditTravelWhitelist(settings.value.automation.travel_auto_invite_uids, travelFriendUids.value, travelSelfGid.value, travelFriendListReady.value))
const travelAcceptAudit = computed(() => auditTravelWhitelist(settings.value.automation.travel_auto_accept_uids, travelFriendUids.value, travelSelfGid.value, travelFriendListReady.value))
const travelInvalidCount = computed(() => travelInviteAudit.value.invalidCount + travelAcceptAudit.value.invalidCount)
/** 失效条目的来源说明：自己的 gid（不能邀请/接受自己）与已不在当前好友列表的 uid。 */
const travelStaleHint = computed(() => {
  const parts: string[] = []
  const selfCount = travelInviteAudit.value.self.length + travelAcceptAudit.value.self.length
  const nonFriendCount = travelInviteAudit.value.nonFriends.length + travelAcceptAudit.value.nonFriends.length
  if (selfCount)
    parts.push(`自己的 ID${travelSelfGid.value ? `（${travelSelfGid.value}）` : ''} ${selfCount} 处`)
  if (nonFriendCount)
    parts.push(`已不在当前好友列表的 uid ${nonFriendCount} 条`)
  return parts.join('、')
})
/** 清理失效条目：去掉自己与已不在好友列表里的 uid。好友列表没读到时不按「非好友」清理，只剔自己。 */
function cleanInvalidTravelWhitelist() {
  const self = travelSelfGid.value
  for (const key of ['travel_auto_invite_uids', 'travel_auto_accept_uids'] as const) {
    const raw = settings.value.automation[key]
    const current = Array.isArray(raw) ? raw : []
    const next = travelFriendListReady.value
      ? cleanedTravelWhitelist(current, travelFriendUids.value, self)
      : normalizeTravelWhitelist(current).filter((uid: string) => !(self && self !== '0' && uid === self))
    if (next.length !== current.length || next.some((uid: string, index: number) => uid !== current[index]))
      settings.value.automation[key] = next
  }
}

function toNumber(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

// 好友候选是「自动投放道具」的下拉数据源：离线时读缓存（账号未启动也能看到），
// 连上后再实时拉取。两者不能同时调用——fetchFriends 会递增 sequence 并覆盖缓存结果。
// 此前 Settings.vue 没传 accountId/connected，导致列表永远为空。
function loadFriendOptions(accountId: string, connected: boolean) {
  if (!accountId)
    return
  if (connected)
    void friendStore.fetchFriends(accountId)
  else
    void friendStore.fetchFriendsCache(accountId)
}

onMounted(() => {
  loadFriendOptions(String(props.accountId || ''), props.connected)
})

watch(() => [props.accountId, props.connected], ([accountId, connected]) => {
  loadFriendOptions(String(accountId || ''), Boolean(connected))
})

const ripeningOnly = computed(() => ['normal_ripen', 'organic_ripen'].includes(settings.value.automation.fertilizer ?? 'none'))
const ripeningEnabled = computed(() => ripeningOnly.value || settings.value.automation.fertilizer === 'smart')
const ripeningFertilizerLabel = computed(() => settings.value.automation.fertilizer === 'normal_ripen' ? '普通化肥' : '有机化肥')
const ranchSwitches = [
  ['ranch_harvest', '自动收获'],
  ['ranch_produce', '自动生产'],
  ['ranch_buy', '自动补栏（金券）'],
  ['ranch_activate_shed', '自动解锁一级棚（免费）'],
  ['ranch_upgrade', '自动升级建筑（金券）'],
  ['ranch_sell', '自动出售产物'],
  ['ranch_clean', '自动清理'],
  ['ranch_grass', '自动补充牧草'],
  ['ranch_grass_buy', '牧草不足时购买（金券）'],
  ['ranch_fill_cans', '自动填充库存罐头'],
  ['ranch_feed_normal', '普通罐头', 'ranch_feed_normal_stage'],
  ['ranch_feed_organic', '有机罐头', 'ranch_feed_organic_stage'],
  ['ranch_task', '自动领取任务奖励'],
  ['ranch_illustrated', '自动领取图鉴奖励'],
  ['ranch_lab_auto', '自动培育闪耀幼崽'],
  ['ranch_decor_place', '自动放置闪耀装扮'],
  ['ranch_decor_gift', '自动领闪耀礼包'],
  ['ranch_share', '每日分享礼包'],
  ['ranch_daily_benefit', '每日商城福利'],
] as const
/** 集市兑换单独成组：三种兑换共用便便/松果两种货币，夹在主开关里看不出关系。 */
const ranchMarketSwitches = [
  ['ranch_market_organic_poop', '集市便便兑换化肥'],
  ['ranch_market_organic_pinecone', '集市松果兑换化肥'],
  ['ranch_market_pinecone_gold', '集市松果兑换金券'],
] as const
const ranchMarketEnabledCount = computed(() => ranchMarketSwitches.filter(([key]) => settings.value.automation[key]).length)
const ranchFriendSwitches = [
  ['ranch_friend_steal', '自动偷取产物'],
  ['ranch_friend_produce', '自动帮忙生产'],
  ['ranch_friend_clean', '自动清理'],
  ['ranch_stroke', '自动抚摸动物'],
  ['ranch_friend_mosquito', '自动放蚊子'],
] as const
const ranchStrategies = [
  { label: '按已解锁等级', value: 'level' },
  { label: '指定动物', value: 'preferred' },
  { label: '优先背包幼崽', value: 'bag_priority' },
]
const ranchFeedStages = [
  { label: '能喂就喂（不看时机）', value: 'any' },
  { label: '快到点才喂（还剩多久产 / 收）', value: 'stage_within' },
  { label: '刚进阶段就喂（进阶段后多久内）', value: 'stage_after' },
  { label: '仅最长阶段', value: 'longest' },
]
// 窗口口径：固定分钟，或按该动物当前阶段实际时长占比（100% = 整个阶段）。
const ranchFeedWindowModes = [
  { label: '固定分钟数', value: 'minutes' },
  { label: '按阶段时长占比', value: 'stage_ratio' },
]
// 只有「带时间窗」的时机需要再选目标阶段和窗口。
const ranchFeedWindows = [
  { key: 'ranch_feed_normal', label: '普通罐头', stageKey: 'ranch_feed_normal_stage', goalKey: 'ranch_feed_normal_goal_stage', modeKey: 'ranch_feed_normal_window_mode', windowKey: 'ranch_feed_normal_window_minutes', percentKey: 'ranch_feed_normal_window_percent' },
  { key: 'ranch_feed_organic', label: '有机罐头', stageKey: 'ranch_feed_organic_stage', goalKey: 'ranch_feed_organic_goal_stage', modeKey: 'ranch_feed_organic_window_mode', windowKey: 'ranch_feed_organic_window_minutes', percentKey: 'ranch_feed_organic_window_percent' },
] as const
const ranchFeedGoalStages = [
  { label: '下一次成长', value: 2 },
  { label: '下一次生产（开始产蛋 / 产奶）', value: 3 },
  { label: '成熟期开始（这时还收不了）', value: 4 },
  { label: '下一次收获（可以直接收走）', value: 5 },
]

// 阶段占比允许自由填写：可以直接写百分比（37.5），也可以写分数（3/8），内部统一存成 0–100 的数值。
const ranchFeedPercentDraft = reactive<Record<string, string>>({})

/** 当前生效规则的一句话汇总，口径跟后端 ranchFeedRuleText 对齐。 */
function ranchFeedRuleSummary(feed: (typeof ranchFeedWindows)[number]): string {
  const automation = settings.value.automation as Record<string, any>
  return ranchFeedWindowSummary({
    stage: automation[feed.stageKey],
    goalStage: automation[feed.goalKey],
    windowMode: automation[feed.modeKey],
    windowMinutes: automation[feed.windowKey],
    // 占比以配置里的数值为准：草稿只用来保留用户输入的原始文本（如 3/8）。
    windowPercent: automation[feed.percentKey],
  })
}

/** 当前有几类罐头开了时间窗；说明文案只在有条件时渲染一次。 */
const windowedFeedCount = computed(() => ranchFeedWindows
  .filter(feed => isWindowedFeedStage((settings.value.automation as Record<string, any>)[feed.stageKey]))
  .length)

/** 巡查间隔汇总：上下限相同就当固定间隔说，别显示成「每 5~5 分钟」。 */
const ranchCheckIntervalSummary = computed(() => {
  const min = Math.min(60, Math.max(1, Math.round(Number(settings.value.automation.ranch_check_minutes) || 5)))
  const rawMax = Math.round(Number(settings.value.automation.ranch_check_max_minutes) || 0)
  const max = rawMax > min ? Math.min(60, rawMax) : min
  return max > min ? `每 ${min}~${max} 分钟随机巡查一次` : `每 ${min} 分钟巡查一次`
})

/** 只有「带时间窗」的时机才需要再填目标阶段和窗口。 */
function isWindowedFeedStage(stage: unknown): boolean {
  return stage === 'stage_within' || stage === 'stage_after'
}

// 切换账号时清掉输入草稿，避免上一份配置里的分数文本串到新账号。
watch(() => props.accountId, () => {
  for (const key of Object.keys(ranchFeedPercentDraft)) delete ranchFeedPercentDraft[key]
})

function ranchFeedPercentValue(key: string): string {
  const draft = ranchFeedPercentDraft[key]
  if (draft !== undefined) return draft
  const value = (settings.value.automation as Record<string, any>)[key]
  return value === undefined || value === null || value === '' ? '' : String(value)
}

/** 解析占比输入：支持 37.5 / 37.5% / 3/8 / 3／8，非法返回 null。 */
function parseRanchFeedPercent(text: string): number | null {
  const raw = String(text ?? '').trim().replace(/[％%]$/, '')
  if (!raw) return null
  const fraction = raw.match(/^(\d+(?:\.\d+)?)\s*[/／]\s*(\d+(?:\.\d+)?)$/)
  const percent = fraction ? (Number(fraction[1]) / Number(fraction[2])) * 100 : Number(raw)
  if (!Number.isFinite(percent) || percent <= 0 || percent > 100) return null
  return Math.round(percent * 100) / 100
}

function updateRanchFeedPercent(key: string, value?: string | number | null) {
  const text = String(value ?? '')
  const percent = parseRanchFeedPercent(text)
  const target = settings.value.automation as Record<string, any>
  if (percent === null) {
    // 非法输入先保留原文，不覆盖已保存的合法值。
    ranchFeedPercentDraft[key] = text
    return
  }
  target[key] = percent
  // 分数等需要保留原样的输入用草稿显示；纯数字则回到受控状态，方便配置重载后同步。
  if (String(percent) === text) delete ranchFeedPercentDraft[key]
  else ranchFeedPercentDraft[key] = text
}
</script>

<template>
  <div class="space-y-4">
    <div class="automation-card-layout" :class="{ 'automation-card-layout--single': inRanch }">
      <div v-if="inRanch" class="automation-card-column">
        <section class="farm-card rounded-2xl p-4">
          <div class="mb-4 flex items-start gap-3">
            <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-600 dark:bg-green-900/25 dark:text-green-400">
              <span class="i-fa-solid-paw text-xl" />
            </div>
            <div>
              <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
                {{ panel === 'strategy' ? '养殖策略' : '日常牧场' }}
              </h4>
              <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                {{ panel === 'strategy' ? '按窝和棚的空位补栏' : '管理生产、收获、补栏与每日奖励' }}
              </p>
            </div>
          </div>
          <div v-if="panel === 'automation'" class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div
              v-for="[key, label, stageKey] in ranchSwitches"
              :key="key"
              class="automation-setting-item"
              :class="{ 'ranch-feed-setting': stageKey }"
            >
              <BaseSwitch v-model="settings.automation[key]" :label="stageKey ? `${label}喂养` : label" :disabled="key === 'ranch_grass_buy' && !settings.automation.ranch_grass" />
              <BaseSelect
                v-if="stageKey"
                v-model="settings.automation[stageKey]"
                :label="`${label}使用时机`"
                :aria-label="`${label}使用时机`"
                size="small"
                :options="ranchFeedStages"
                :disabled="!settings.automation[key]"
              />
            </div>
            <div class="automation-feed-card col-span-full">
              <div class="automation-feed-card__head">
                <span class="automation-feed-card__title">集市兑换</span>
                <span
                  class="automation-feed-card__summary"
                  :class="ranchMarketEnabledCount
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/25 dark:text-emerald-300'
                    : 'bg-gray-100 text-gray-500 dark:bg-gray-700/40 dark:text-gray-400'"
                >
                  {{ ranchMarketEnabledCount }} / {{ ranchMarketSwitches.length }} 已开启
                </span>
              </div>
              <div class="ranch-market-switches">
                <div v-for="[key, label] in ranchMarketSwitches" :key="key" class="automation-setting-item">
                  <BaseSwitch v-model="settings.automation[key]" :label="label" />
                </div>
              </div>
              <p class="text-xs text-gray-500 dark:text-gray-400">
                松果既换化肥也换金券：两个都开时先换化肥，剩下的松果才换金券。松果按 8 / 4 / 1 小时档换化肥，便便按 4 / 1 小时档，金券 80 松果换 4 万、每轮限 5 次。
              </p>
            </div>
            <template v-for="feed in ranchFeedWindows" :key="`${feed.key}-window`">
              <div
                v-if="isWindowedFeedStage(settings.automation[feed.stageKey])"
                class="automation-feed-card col-span-full"
              >
                <div class="automation-feed-card__head">
                  <span class="automation-feed-card__title">{{ feed.label }}时间窗</span>
                  <span v-if="ranchFeedRuleSummary(feed)" class="automation-feed-card__summary bg-amber-50 text-amber-700 dark:bg-amber-900/25 dark:text-amber-300">
                    {{ ranchFeedRuleSummary(feed) }}
                  </span>
                  <span v-if="!settings.automation[feed.key]" class="automation-feed-card__summary bg-gray-100 text-gray-500 dark:bg-gray-700/40 dark:text-gray-400">
                    该罐头未开启，设置暂不生效
                  </span>
                </div>
                <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <BaseSelect
                    v-model="settings.automation[feed.goalKey]"
                    :label="settings.automation[feed.stageKey] === 'stage_after' ? '从哪个阶段开始' : '快到哪个点'"
                    :aria-label="`${feed.label}：${settings.automation[feed.stageKey] === 'stage_after' ? '从哪个阶段开始喂' : '快到哪个点才喂'}`"
                    size="small"
                    :options="ranchFeedGoalStages.filter(stage => stage.value >= 2)"
                    :disabled="!settings.automation[feed.key]"
                  />
                  <BaseSelect
                    v-model="settings.automation[feed.modeKey]"
                    label="窗口口径"
                    :aria-label="`${feed.label}：窗口口径`"
                    size="small"
                    :options="ranchFeedWindowModes"
                    :disabled="!settings.automation[feed.key]"
                  />
                  <BaseInput
                    v-if="settings.automation[feed.modeKey] !== 'stage_ratio'"
                    v-model.number="settings.automation[feed.windowKey]"
                    class="w-full"
                    type="number"
                    min="1"
                    max="1440"
                    step="1"
                    :label="settings.automation[feed.stageKey] === 'stage_after' ? '进阶段后多少分钟内' : '距该点还剩多少分钟内'"
                    placeholder="60"
                    :disabled="!settings.automation[feed.key]"
                  />
                  <BaseInput
                    v-else
                    :model-value="ranchFeedPercentValue(feed.percentKey)"
                    class="w-full"
                    type="text"
                    label="占该阶段比例（%）"
                    placeholder="100 或 37.5 或 3/8"
                    :disabled="!settings.automation[feed.key]"
                    @update:model-value="value => updateRanchFeedPercent(feed.percentKey, value)"
                  />
                </div>
              </div>
            </template>
            <p v-if="windowedFeedCount" class="col-span-full text-xs text-gray-500 dark:text-gray-400">
              罐头扣的是「当前阶段剩余时间」，所以「快到点才喂」最省：填 60 就是还剩 1 小时以内；「刚进阶段就喂」的窗口从跨进目标阶段那一刻往后算。
              分钟最多 1440，占比可填 100（整段）、37.5 或 3/8；已经能产 / 能收的个体自动跳过。
            </p>
            <div class="col-span-full text-xs text-gray-500 dark:text-gray-400">
              集市兑换在仓鼠驿站到访或货币到账后排队，登录、重连和日常巡查时核对集市状态。
            </div>
            <div class="automation-setting-item">
              <BaseInput v-model.number="settings.automation.ranch_grass_threshold_percent" class="w-full" label="牧草余量不超过（%）时补充" type="number" min="1" max="100" step="1" :disabled="!settings.automation.ranch_grass" />
            </div>
            <div class="automation-feed-card col-span-full">
              <div class="automation-feed-card__head">
                <span class="automation-feed-card__title">巡查间隔</span>
                <span class="automation-feed-card__summary bg-sky-50 text-sky-700 dark:bg-sky-900/25 dark:text-sky-300">
                  {{ ranchCheckIntervalSummary }}
                </span>
              </div>
              <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <BaseInput v-model.number="settings.automation.ranch_check_minutes" class="w-full" label="巡查间隔下限（分钟）" type="number" min="1" max="60" step="1" />
                <BaseInput v-model.number="settings.automation.ranch_check_max_minutes" class="w-full" label="巡查间隔上限（分钟）" type="number" :min="settings.automation.ranch_check_minutes || 1" max="60" step="1" />
              </div>
              <p class="text-xs text-gray-500 dark:text-gray-400">
                每轮巡查结束后在「下限 ~ 上限」之间随机取一个整数分钟；上下限相同就是固定间隔。
              </p>
            </div>
          </div>
          <div v-if="panel === 'automation'" class="mt-4">
            <h4 class="mb-2 text-sm font-bold">
              好友互动
            </h4>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div v-for="[key, label] in ranchFriendSwitches" :key="key" class="automation-setting-item">
                <BaseSwitch v-model="settings.automation[key]" :label="label" />
              </div>
            </div>
          </div>
          <div v-else class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <BaseSelect v-model="settings.automation.ranch_strategy" label="养殖策略" :options="ranchStrategies" />
            <BaseSelect v-if="settings.automation.ranch_strategy === 'bag_priority'" v-model="settings.automation.ranch_bag_fallback" label="同类幼崽用完后" :options="ranchStrategies.slice(0, 2)" />
            <template v-if="settings.automation.ranch_strategy === 'preferred' || settings.automation.ranch_strategy === 'bag_priority' && settings.automation.ranch_bag_fallback === 'preferred'">
              <p v-if="ranchAnimalOptionsLoading" class="col-span-full text-sm text-gray-500 dark:text-gray-400" role="status">
                正在读取牧场动物选项…
              </p>
              <div v-else-if="ranchAnimalOptionsError" class="col-span-full flex flex-wrap items-center gap-2">
                <p class="text-sm text-red-600 dark:text-red-400" role="alert">
                  {{ ranchAnimalOptionsError }}
                </p>
                <BaseButton variant="secondary" size="sm" @click="emit('reloadAnimals')">
                  重试
                </BaseButton>
              </div>
              <template v-else>
                <BaseSelect v-model="settings.automation.ranch_coop_animal" label="窝 · 指定动物" :options="[{ value: 0, label: '不购买' }, ...ranchAnimalOptions.filter(animal => animal.kind === '窝')]" />
                <BaseSelect v-model="settings.automation.ranch_shed_animal" label="棚 · 指定动物" :options="[{ value: 0, label: '不购买' }, ...ranchAnimalOptions.filter(animal => animal.kind === '棚')]" />
              </template>
            </template>
          </div>
          <RanchCubPriority
            v-if="panel === 'strategy' && settings.automation.ranch_strategy === 'bag_priority'"
            v-model="settings.automation"
            :account-id="accountId"
            :connected="connected"
            class="mt-4"
          />
        </section>
      </div>

      <div v-if="!inRanch" class="automation-card-column">
        <section class="farm-card rounded-2xl p-4">
          <div class="mb-4 flex items-start gap-3">
            <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-600 dark:bg-green-900/25 dark:text-green-400">
              <span class="i-carbon-sprout text-xl" />
            </div>
            <div>
              <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
                日常农场
              </h4>
              <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                管理巡田、种植、任务和产出处理
              </p>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.farm" class="automation-setting-item" label="自动种植收获" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.farm_harvest_tiangong" label="自动收获天工作物" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.farm_push" class="automation-setting-item" label="推送触发巡田" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.skip_own_weed_bug" class="automation-setting-item" label="巡田时跳过一键务农" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.skip_auto_social_cleanup" class="automation-setting-item" label="巡田时保留农场放置道具" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.farm_auto_clean_interaction_items" class="automation-setting-item" label="自动清理自家农场互动道具" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.farm_auto_ignite_fireworks" class="automation-setting-item" label="自动点燃自家农场烟花" />
            </div>
            <p class="text-xs text-gray-500 col-span-full leading-5 dark:text-gray-400">
              自动清理与自动点燃烟花各自独立控制，按约 10 分钟周期巡检自家农场；静默时段不运行，不消耗背包库存。烟花（6001/6002）仅受「自动点燃自家农场烟花」控制。
            </p>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.land_upgrade" class="automation-setting-item" label="自动升级土地" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.task" class="automation-setting-item" label="自动做任务" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.sell" class="automation-setting-item" label="自动卖果实" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.fertilizer_gift" class="automation-setting-item" label="自动填充化肥" />
            </div>
            <div class="automation-setting-item">
              <HourInput
                v-model="settings.emailClaimHour"
                class="w-full"
                label="自动邮箱领取（时）"
                help="默认 10 时，每天检查一次；0 时为午夜。加减到边界会循环。"
              />
            </div>
          </div>
        </section>

        <section class="farm-card rounded-2xl p-4">
          <div class="mb-4 flex items-start gap-3">
            <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-900/25 dark:text-amber-400">
              <span class="i-carbon-chemistry text-xl" />
            </div>
            <div>
              <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
                施肥管理
              </h4>
              <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                设置施肥策略、范围和化肥补充
              </p>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.fertilizer_buy_organic" class="automation-setting-item" label="自动购买有机化肥" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.fertilizer_buy_normal" class="automation-setting-item" label="自动购买无机化肥" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.fertilizer_multi_season" class="automation-setting-item" label="多季补肥" :disabled="ripeningOnly" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.show_manual_fertilizer" class="automation-setting-item" label="显示手动施肥按钮" />
            </div>
          </div>

          <div
            v-if="settings.automation.fertilizer_buy_organic || settings.automation.fertilizer_buy_normal"
            class="mt-3 rounded-lg bg-green-50 p-3 text-sm space-y-3 dark:bg-green-900/20"
          >
            <div v-if="settings.automation.fertilizer_buy_organic" class="space-y-2">
              <div class="text-green-700 font-medium dark:text-green-400">
                有机化肥设置
              </div>
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <BaseInput v-model.number="settings.fertilizerBuyOrganicCount" label="购买数量" type="number" min="1" max="10000" />
                <BaseInput v-model.number="settings.fertilizerBuyOrganicThresholdHours" label="触发阈值 (小时)" type="number" min="1" max="990" />
              </div>
            </div>
            <div v-if="settings.automation.fertilizer_buy_normal" class="space-y-2">
              <div class="text-green-700 font-medium dark:text-green-400">
                无机化肥设置
              </div>
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <BaseInput v-model.number="settings.fertilizerBuyNormalCount" label="购买数量" type="number" min="1" max="10000" />
                <BaseInput v-model.number="settings.fertilizerBuyNormalThresholdHours" label="触发阈值 (小时)" type="number" min="1" max="990" />
              </div>
            </div>
            <BaseInput v-model.number="settings.fertilizerBuyCheckIntervalMinutes" label="检测间隔 (分钟)" type="number" min="1" max="1440" />
            <p class="text-xs text-gray-500 dark:text-gray-400">
              系统会按检测间隔检查化肥余量，低于阈值时自动购买。两种化肥同时开启时优先购买有机化肥。
            </p>
          </div>

          <div class="mt-3 border border-amber-200 rounded-lg bg-amber-50/60 p-3 dark:border-amber-800/60 dark:bg-amber-900/10">
            <div class="mb-2 text-sm text-amber-800 font-medium dark:text-amber-300">
              施肥范围
            </div>
            <NCheckboxGroup v-model:value="settings.automation.fertilizer_land_types">
              <div class="grid grid-cols-2 gap-2 md:grid-cols-3">
                <NCheckbox
                  v-for="option in fertilizerLandTypeOptions"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </NCheckbox>
              </div>
            </NCheckboxGroup>
            <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
              仅对选中土地类型的地块执行施肥策略。
            </p>
          </div>

          <div class="mt-3 space-y-3">
            <BaseSelect v-model="settings.automation.fertilizer" label="施肥策略" :options="fertilizerOptions" />
            <div
              v-if="ripeningEnabled"
              class="flex flex-wrap gap-4 rounded-lg bg-amber-50 p-3 text-sm dark:bg-amber-900/20"
            >
              <BaseInput
                v-model.number="settings.automation.fertilizer_smart_seconds"
                label="快成熟判定秒数"
                type="number"
                min="30"
                max="3600"
                class="w-40"
              />
              <span class="flex items-end pb-2 text-xs text-gray-500 dark:text-gray-400">
                距离成熟时间 ≤ 此秒数时施{{ ripeningFertilizerLabel }}（默认 300 秒）
              </span>
              <p v-if="ripeningOnly" class="w-full text-xs text-gray-500 dark:text-gray-400">
                只在巡田时催熟，不在播种后提前施肥；每季独立判断，不受「多季补肥」开关影响。
              </p>
            </div>
          </div>
        </section>
      </div>

      <div v-if="!inRanch" class="automation-card-column">
        <section class="farm-card rounded-2xl p-4">
          <div class="mb-4 flex items-start gap-3">
            <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-900/25 dark:text-blue-400">
              <span class="i-carbon-user-multiple text-xl" />
            </div>
            <div>
              <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
                好友互动
              </h4>
              <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                管理好友农场互动和好友申请
              </p>
            </div>
          </div>

          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.friend" class="automation-setting-item" label="自动好友互动" />
          </div>
          <div v-if="settings.automation.friend" class="mt-3 rounded-lg bg-blue-50 p-3 dark:bg-blue-900/20">
            <div class="mb-2 text-xs text-blue-700 font-medium dark:text-blue-300">
              互动行为
            </div>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.friend_steal" class="automation-setting-item" label="自动偷菜" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.friend_help" class="automation-setting-item" label="自动帮忙" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.friend_bad" class="automation-setting-item" label="自动捣乱" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.friend_help_exp_limit" class="automation-setting-item" label="经验满不帮忙" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.friend_help_protect_dog_ignore_exp_limit" class="automation-setting-item" label="护主犬经验满仍帮忙" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.friend_item_auto_place" class="automation-setting-item" label="自动投放道具" />
              </div>
            </div>

            <div v-if="settings.automation.friend_item_auto_place" class="mt-3 space-y-2 border-t border-blue-200 pt-3 dark:border-blue-800">
              <NSelect
                v-model:value="settings.friendItemAutoPlaceGids"
                multiple
                filterable
                clearable
                :options="friendItemOptions"
                placeholder="选择要投放的好友（可多选）"
              />
              <NSelect
                v-model:value="settings.friendItemAutoPlaceItemIds"
                multiple
                :options="friendItemItemOptions"
                placeholder="选择投放的道具（可多选，每轮每个好友只投第一种）"
              />
              <div class="flex items-center gap-2">
                <span class="text-xs text-gray-600 dark:text-gray-300">扫描间隔（分钟）</span>
                <BaseInput v-model.number="settings.friendItemAutoPlaceIntervalMinutes" type="number" min="1" max="1440" class="w-24" />
              </div>
              <p class="text-xs text-gray-500 dark:text-gray-400">
                只投给选中的好友（黑名单优先）。撞「同时在场上限」只会跳过并记日志，不会替对方清理；道具从自己背包扣除，请确认库存充足。
              </p>
            </div>
          </div>

          <div class="mt-3 rounded-lg bg-blue-50 p-3 space-y-3 dark:bg-blue-900/20">
            <BaseSwitch
              v-model="settings.automation.close_friend_auto_enabled"
              class="automation-setting-item"
              label="密友互动自动化（自动领奖 / 放道具）"
            />
            <template v-if="settings.automation.close_friend_auto_enabled">
              <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div class="automation-setting-item">
                  <BaseSwitch
                    v-model="settings.automation.close_friend_auto_claim_reward"
                    class="automation-setting-item"
                    label="自动领取密友奖励"
                  />
                </div>
                <div class="automation-setting-item">
                  <BaseSwitch
                    v-model="settings.automation.close_friend_auto_place_item"
                    class="automation-setting-item"
                    label="自动给选定好友放道具"
                    :disabled="friendItemPlaceOn"
                  />
                </div>
              </div>
              <p v-if="friendItemPlaceOn && settings.automation.close_friend_auto_place_item" class="text-xs text-amber-600 dark:text-amber-400">
                「互动行为 → 自动投放道具」已接管放道具；密友侧会自动跳过投放，只保留领取奖励，避免重复消耗背包道具。
              </p>
              <NSelect
                v-if="settings.automation.close_friend_auto_place_item"
                v-model:value="settings.automation.close_friend_auto_gids"
                multiple
                filterable
                clearable
                :options="friendItemOptions"
                placeholder="选择要放道具的好友（可多选，不遍历全部好友）"
              />
              <div class="flex items-center gap-2">
                <span class="text-xs text-gray-600 dark:text-gray-300">扫描间隔（分钟，5–1440）</span>
                <BaseInput
                  v-model.number="settings.automation.close_friend_auto_interval_minutes"
                  type="number"
                  min="5"
                  max="1440"
                  class="w-24"
                />
              </div>
              <p class="text-xs text-gray-500 dark:text-gray-400">
                奖励按「好友 + 事件 + 时间」去重；放道具前先查每周亲密度额度，额度不足会跳过。主开关关闭时不发任何请求。
              </p>
            </template>
          </div>

          <div class="mt-3 rounded-lg bg-blue-50 p-3 space-y-3 dark:bg-blue-900/20">
            <BaseSwitch v-model="settings.automation.friend_auto_accept" class="automation-setting-item" label="自动通过好友申请" />
            <template v-if="settings.automation.friend_auto_accept">
              <div class="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
                <BaseInput v-model.number="settings.autoAcceptFriendMinLevel" label="最低等级" type="number" min="0" max="200" />
                <BaseSwitch v-model="settings.autoAcceptRequireOwnLevel" class="automation-setting-item" label="不低于自己等级" />
              </div>
              <p class="text-xs text-gray-500 dark:text-gray-400">
                最低等级设为 0 表示不限制固定等级；开启等级条件时需同时满足所有条件。
              </p>
              <div class="flex flex-wrap items-end gap-3">
                <BaseSwitch v-model="settings.autoAcceptHarvestStealEnabled" class="automation-setting-item" label="收偷比过滤" />
                <BaseInput
                  v-model.number="settings.autoAcceptHarvestStealHarvest"
                  label="收获"
                  type="number"
                  min="0"
                  max="9999"
                  class="w-28"
                  :disabled="!settings.autoAcceptHarvestStealEnabled"
                />
                <span class="pb-2 text-xs text-gray-500 dark:text-gray-400">:</span>
                <BaseInput
                  v-model.number="settings.autoAcceptHarvestStealSteal"
                  label="偷菜"
                  type="number"
                  min="1"
                  max="9999"
                  class="w-28"
                  :disabled="!settings.autoAcceptHarvestStealEnabled"
                />
              </div>
              <p class="text-xs text-gray-500 dark:text-gray-400">
                默认按 8:1 比较收获/偷菜数量，不合格的申请会直接拒绝。
              </p>
            </template>
          </div>
        </section>

        <section class="farm-card rounded-2xl p-4">
          <div class="mb-4 flex items-start gap-3">
            <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-600 dark:bg-teal-900/25 dark:text-teal-400">
              <span class="i-carbon-map text-xl" />
            </div>
            <div>
              <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
                川蜀纪行
              </h4>
              <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                宠物旅行：领信与结算、出游与看护、明信片同游（活动期内生效）
              </p>
            </div>
          </div>

          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.travel_auto_enabled" label="川蜀纪行自动化总开关" />
          </div>
          <div v-if="settings.automation.travel_auto_enabled" class="mt-3 rounded-lg bg-teal-50 p-3 dark:bg-teal-900/15">
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_claim_letter" label="领明信片" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_claim_settle" label="领游历结算" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_claim_pass" label="领战令奖励" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_claim_initial" label="领旅行初始道具" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_start_trip" label="自动出发（自己带行囊出游）" />
                <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  关闭后不主动自己出游，只接受下面白名单里好友的同游邀请；需同时开启「接受同游邀请」并填写好友 uid。关闭期间不会自动买食物，领取类动作照常执行。
                </p>
              </div>
              <div class="automation-setting-item">
                <BaseInput v-model.number="settings.automation.travel_auto_food_count" label="每次携带食物份数（1~9）" type="number" min="1" max="9" class="w-36" />
              </div>
              <div class="automation-setting-item">
                <BaseInput v-model.number="settings.automation.travel_auto_toy_count" label="每次携带玩具份数（0~9）" type="number" min="0" max="9" class="w-36" />
              </div>
              <p class="text-xs text-gray-500 col-span-full dark:text-gray-400">
                食物默认 1 份、玩具默认 1 份（0 = 不带玩具）；实际份数不超过所选食物的可携带上限，玩具份数不超过食物份数，库存不足且允许自动买食物时按差额补买。
              </p>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_buy_food" label="自动买食物" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_guard_swap" label="看护换岗" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_claim_card" label="收好友寄来的明信片" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_claim_book_progress" label="自动领取图鉴进度奖励" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_activate_collection" label="自动激活收集到的文创藏品" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_claim_collection_score" label="自动领藏品评分奖励" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.pet_auto_feed" label="宠物看护自动喂食" />
              </div>
              <div class="automation-setting-item">
                <BaseInput v-model.number="settings.automation.pet_auto_feed_target_days" label="目标看护天数" type="number" min="1" max="30" class="w-36" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.pet_auto_feed_use_coupon" label="看护可用点券买粮" />
              </div>
              <p v-if="settings.automation.travel_auto_enabled" class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                图鉴进度每 30 分钟检查一次，达标就领、已领档位不重复领；文创藏品只点亮到 1 星，后续升星仍需在「个人 → 宠物 → 旅行 → 旅行纪念」手动确认材料。
              </p>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_invite" label="自动邀请同游" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_accept_invite" label="接受同游邀请" />
              </div>
              <div class="automation-setting-item col-span-full">
                <BaseInput v-model="travelInviteUidsText" class="w-full" label="邀请白名单（好友 uid，逗号分隔）" placeholder="留空=不邀请任何人" />
              </div>
              <div class="automation-setting-item col-span-full">
                <BaseInput v-model="travelAcceptUidsText" class="w-full" label="接受白名单（好友 uid，逗号分隔）" placeholder="留空=不接受任何人" />
              </div>
              <div class="text-xs text-gray-500 col-span-full dark:text-gray-400">
                <span title="只统计当前好友列表里、且不是自己的条目；失效条目不计入">生效条目：邀请 {{ travelInviteAudit.valid.length }} · 接受 {{ travelAcceptAudit.valid.length }}</span>
                <template v-if="travelInvalidCount > 0">
                  <span>；白名单里另有 {{ travelInvalidCount }} 条不会生效：{{ travelStaleHint }}</span>
                  <button type="button" class="ml-1 text-teal-600 underline dark:text-teal-400" @click="cleanInvalidTravelWhitelist">
                    清理无效条目
                  </button>
                </template>
              </div>
              <div class="automation-setting-item col-span-full">
                <span class="text-xs text-gray-600 dark:text-gray-300">买食物可用货币</span>
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_buy_allow_gold" label="金币" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_buy_allow_coupon" label="点券" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_buy_allow_diamond" label="钻石" />
              </div>
            </div>
            <div class="mt-3 rounded-lg bg-white/70 p-3 dark:bg-gray-900/30">
              <TravelDogPriority v-model="settings.automation" />
            </div>
            <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
              活动窗口外所有旅行写动作自动停摆；同游白名单留空表示一个都不邀请 / 不接受，只有当前好友列表里、且不是自己的条目会生效；接受邀请 = 带着邀请人的邀请码出发与好友结伴（游戏没有单独的「接受」接口）。
            </p>
          </div>
        </section>

        <section class="farm-card rounded-2xl p-4">
          <div class="mb-4 flex items-start gap-3">
            <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-rose-50 text-rose-600 dark:bg-rose-900/25 dark:text-rose-400">
              <span class="i-carbon-wine text-xl" />
            </div>
            <div>
              <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
                琼酿换万金
              </h4>
              <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                黑布林种子领取、酿造出售与特惠礼包（活动期内生效）
              </p>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.qingmei_auto_claim_seed" label="自动领黑布林种子" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.qingmei_auto_brew_sell" label="自动酿造并出售" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.qingmei_auto_buy_coupon" label="用点券买每日限购黑布林礼包" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.qingmei_auto_buy_diamond" label="用钻石买永久限购黑布林礼包" />
            </div>
          </div>
          <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
            特惠商城礼包：点券礼包每份 60 点券（每日限购 1 次）、钻石礼包每份 60 钻石（永久限购 6 次），每份含黑布林种子 ×12。两项都消耗付费货币，默认关闭；失败当天不再重试。
          </p>
        </section>

        <RestaurantAutomationCard
          :model-value="settings.automation"
          @update:model-value="(next: Record<string, any>) => Object.assign(settings.automation, next)"
        />

        <section class="farm-card rounded-2xl p-4">
          <div class="mb-4 flex items-start gap-3">
            <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-600 dark:bg-sky-900/25 dark:text-sky-400">
              <span class="i-carbon-snow text-xl" />
            </div>
            <div>
              <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
                雪乡围炉
              </h4>
              <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                每日免费祈愿券、有福同享领奖与自动单抽（2026-12-24 ~ 2027-01-10）
              </p>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.snow_wish_auto_claim_ticket" label="每日领免费祈愿券" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.snow_wish_auto_share_reward" label="有福同享自动分享/领奖" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.snow_wish_auto_wish" label="攒够 10 券自动单抽" />
            </div>
          </div>
          <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
            每日祈愿券来自商城「雪乡分享有礼」（0 元，每日限购 1 次）；有福同享是独立活动（独立卡片），含分享礼包、每日快乐值与达标档位奖励。三项里只有自动单抽真实消耗祈愿券（10 张/次），默认关闭；活动结束后三项自动关闭。
          </p>
        </section>

        <section class="farm-card rounded-2xl p-4">
          <div class="mb-4 flex items-start gap-3">
            <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-violet-50 text-violet-600 dark:bg-violet-900/25 dark:text-violet-400">
              <span class="i-carbon-store text-xl" />
            </div>
            <div>
              <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
                神秘商人
              </h4>
              <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                自动购买商品并接收相关提醒
              </p>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.mystery_shop_auto_buy" class="automation-setting-item" label="自动购买" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.mystery_shop_arrival_notify" class="automation-setting-item" label="到货提醒" />
            </div>
            <div class="automation-setting-item sm:col-span-2">
              <BaseSwitch
                v-model="settings.automation.mystery_shop_purchase_notify"
                class="automation-setting-item"
                label="购买提醒"
                :disabled="!settings.automation.mystery_shop_auto_buy"
              />
            </div>
          </div>

          <div v-if="settings.automation.mystery_shop_auto_buy" class="mt-3 rounded-lg bg-gray-50 p-3 space-y-3 dark:bg-gray-800/60">
            <div class="text-sm text-gray-800 font-medium dark:text-gray-200">
              允许使用的货币
            </div>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_gold" class="automation-setting-item" label="金币" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_coupon" class="automation-setting-item" label="点券" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_gold_bean" class="automation-setting-item" label="金豆豆" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_diamond" class="automation-setting-item" label="钻石" />
              </div>
            </div>
            <p class="text-xs text-gray-500 dark:text-gray-400">
              自动购买会先按标价币种筛选，再检查余额是否足够。提醒使用「系统设置 → 通知设置」中启用的类型和渠道。
            </p>
          </div>
          <p v-else class="mt-3 text-xs text-gray-500 dark:text-gray-400">
            到货提醒可单独开启；购买提醒需先打开自动购买。
          </p>
        </section>

        <section class="farm-card rounded-2xl p-4">
          <div class="mb-4 flex items-start gap-3">
            <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-900/25 dark:text-amber-400">
              <span class="i-carbon-star text-xl" />
            </div>
            <div>
              <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
                稀有商店
              </h4>
              <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                每日自动购买当前货架上的稀有种子（默认关闭）
              </p>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.rare_shop_auto_buy" class="automation-setting-item" label="自动刷新并购买" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch
                v-model="settings.automation.rare_shop_purchase_notify"
                class="automation-setting-item"
                label="购买提醒"
                :disabled="!settings.automation.rare_shop_auto_buy"
              />
            </div>
          </div>

          <div v-if="settings.automation.rare_shop_auto_buy" class="mt-3 rounded-lg bg-gray-50 p-3 space-y-3 dark:bg-gray-800/60">
            <div class="text-sm text-gray-800 font-medium dark:text-gray-200">
              允许使用的货币
            </div>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.rare_shop_allow_gold" class="automation-setting-item" label="金币" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.rare_shop_allow_diamond" class="automation-setting-item" label="钻石" />
              </div>
            </div>
            <div class="automation-setting-item">
              <BaseSwitch
                v-model="settings.automation.rare_shop_only_locked_mutant_illustrated"
                class="automation-setting-item"
                label="只买未解锁超变图鉴的种子"
              />
              <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                开启后只买至少还有一项超变图鉴未解锁的作物；全部解锁或无法确认时不买，图鉴状态读取失败时本轮跳过（不买也不刷新）。
              </p>
            </div>
            <p class="text-xs text-gray-500 dark:text-gray-400">
              每轮货架先看广告刷新一次，再购买新刷出的稀有种子；同一格货架买过不会重复买。
              刷新次数用完会自动跳过，余额不足时按可买数量购买。钻石默认关闭，开启前请确认余额。
            </p>
          </div>
          <div class="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-relaxed text-gray-600 dark:border-amber-800/50 dark:bg-amber-900/15 dark:text-gray-300">
            <span class="i-carbon-warning-alt mt-0.5 shrink-0 text-sm text-amber-600 dark:text-amber-400" />
            <span>
              <strong class="text-gray-900 font-semibold dark:text-gray-100">看广告刷新每轮限一次</strong>：自动模式先买当前货架再看广告刷新并购买新货架；也可在「游戏商城 → 稀有」手动刷新。刷新失败不影响自动购买。
            </span>
          </div>
        </section>

        <section class="farm-card automation-card-wide rounded-2xl p-4">
          <div class="mb-4 flex items-start gap-3">
            <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-600 dark:bg-sky-900/25 dark:text-sky-400">
              <span class="i-carbon-sun text-xl" />
            </div>
            <div>
              <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
                节令小札
              </h4>
              <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                自动答题与领取节令奖励（默认关闭）
              </p>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="automation-setting-item sm:col-span-2">
              <BaseSwitch
                v-model="settings.automation.solar_terms_auto_answer"
                class="automation-setting-item"
                label="自动答题并领奖"
              />
            </div>
          </div>
          <p class="mt-3 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
            每半小时检查一次：只对题库有明确答案、且服务端未标错的节令自动作答，缺答案就跳过、绝不猜题；答完顺手领取可领的节令奖励。答题每天只有一次机会，题库未覆盖的节令可在「节令日历」页手动作答。
          </p>
        </section>

      </div>
    </div>

    <AutomationSaveBar
      v-if="!hideSave"
      :count="unsavedCount < 0 ? 0 : unsavedCount"
      :always-visible="unsavedCount < 0"
      :saving="saving"
      :show-reset="unsavedCount >= 0"
      label="保存自动控制"
      @save="emit('save')"
      @reset="emit('reset')"
    />
  </div>
</template>

<style scoped>
.automation-setting-item {
  display: flex;
  min-height: 42px;
  align-items: center;
  padding: 9px 11px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: color-mix(in srgb, var(--ui-surface-strong) 58%, transparent);
}

.automation-card-layout {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: stretch;
  gap: 1rem;
}

/* 让每张卡片直接成为网格项：两列按行对齐、等高填充，
   不再出现某一列内容多、另一列下方留大块空白的情况。 */
.automation-card-column {
  display: contents;
}

.ranch-feed-setting {
  flex-direction: column;
  align-items: stretch;
  gap: 0.5rem;
}

/* 罐头时间窗：一张小卡装「哪类罐头 + 当前生效规则 + 三个控件」，
   说明文案整个区域只渲染一份，不再每类罐头重复四五行。 */
.automation-feed-card {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 10px 12px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: color-mix(in srgb, var(--ui-surface-strong) 58%, transparent);
}

.automation-feed-card__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375rem 0.5rem;
}

/* 集市三项：按可用宽度自动折行，宽了三列、窄了两列，最后一行自动均分，不留半格空白。 */
.ranch-market-switches {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.ranch-market-switches > * {
  flex: 1 1 14rem;
  min-width: 0;
}

.automation-feed-card__title {
  font-size: 0.8125rem;
  font-weight: 700;
}

.automation-feed-card__summary {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.6875rem;
  font-weight: 600;
  line-height: 1.5;
}

@media (max-width: 1279px) {
  .automation-card-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}

.automation-card-layout--single {
  grid-template-columns: minmax(0, 1fr);
}

.automation-card-wide {
  grid-column: 1 / -1;
}
</style>
