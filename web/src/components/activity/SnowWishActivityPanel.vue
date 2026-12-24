<script setup lang="ts">
/**
 * 雪乡围炉 · 祈愿（2026122201）面板。
 *
 * 展示：祈愿券存量、累计/今日祈愿次数、特殊祈愿进度、已拥有物品、每日免费领券状态。
 * 有福同享（2026122204）是独立活动，走 /api/activities/share-reward/2026122204 与独立卡片，不在这里。
 * 数据源 GET /api/activities/snow-wish（core/src/services/snow-wish.ts 的 getSnowWishState）。
 * 写动作 POST /api/activities/snow-wish/:action：
 *   claim-ticket 商城 1065 领每日免费券、wish 真实消耗祈愿券（单抽 10 / 十连 100）。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import api from '@/api'
import { useAccountStore } from '@/stores/account'

interface SnowWishReward {
  id: number
  count: number
  name: string
  image?: string
}

interface SnowWishWishResult {
  goodsId: number
  isNew: boolean
  items: SnowWishReward[]
}

interface SnowWishTicketMall {
  goodsId: number
  name: string
  available: boolean
  exhausted: boolean
  boughtCount: number
  limitCount: number
}

interface SnowWishState {
  id: string
  title: string
  serverTime: number
  startTime: number
  endTime: number
  active: boolean
  totalWishCount: number
  dailyWishCount: number
  specialProgress: number
  ownedGoods: number[]
  skipAnim: boolean
  settleShown: boolean
  tickets: number
  canSingleWish: boolean
  canTenWish: boolean
  dailyWishLimit?: number
  ticketMall?: SnowWishTicketMall | null
}

interface WishResultPayload {
  count: number
  normalRewards: SnowWishWishResult[]
  specialRewards: SnowWishWishResult[]
  dropRewards: SnowWishReward[]
  costs: SnowWishReward[]
  newGoods: number[]
  state?: SnowWishState | null
}

const emit = defineEmits<{ back: [] }>()

const accountStore = useAccountStore()
const state = ref<SnowWishState | null>(null)
const loading = ref(false)
const error = ref('')
const clock = ref(Date.now())
const pendingAction = ref('')
const actionError = ref('')
const actionNotice = ref('')
const lastWish = ref<WishResultPayload | null>(null)
let clockTimer: ReturnType<typeof setInterval> | null = null
let loadSequence = 0

// 规则口径来自 98 版配置：单抽 10 张祈愿券、十连 100 张、每累计 10 抽送 1 次特殊祈愿、每日上限 300 抽。
const SINGLE_COST = 10
const TEN_COST = 100
const DAILY_LIMIT = 300

const accountId = computed(() => String(accountStore.currentAccountId || accountStore.currentAccount?.id || ''))
const busy = computed(() => Boolean(pendingAction.value))
const ticketCount = computed(() => Number(state.value?.tickets || 0))
const singleCount = computed(() => Math.floor(ticketCount.value / SINGLE_COST))
const toNextSingle = computed(() => (SINGLE_COST - (ticketCount.value % SINGLE_COST)) % SINGLE_COST)
const toNextTen = computed(() => {
  const cost = TEN_COST - (ticketCount.value % TEN_COST)
  return cost === TEN_COST ? 0 : cost
})
const singleProgress = computed(() => Math.min(100, (ticketCount.value % SINGLE_COST) / SINGLE_COST * 100))
const ticketHint = computed(() => {
  if (state.value?.canSingleWish)
    return `当前可单抽 ${singleCount.value} 次${singleCount.value >= 10 ? `（或十连 ${Math.floor(ticketCount.value / TEN_COST)} 次）` : ''}`
  if (ticketCount.value > 0)
    return `再攒 ${toNextSingle.value} 张可单抽`
  return '暂无祈愿券'
})
const dailyUsedPercent = computed(() => {
  const used = Number(state.value?.dailyWishCount || 0)
  return Math.min(100, Math.max(0, used / DAILY_LIMIT * 100))
})
const canSingle = computed(() => Boolean(state.value?.active) && ticketCount.value >= SINGLE_COST)
const canTen = computed(() => Boolean(state.value?.active) && ticketCount.value >= TEN_COST)
const ticketClaimable = computed(() => Boolean(state.value?.ticketMall?.available))
const wishRewards = computed(() => {
  const payload = lastWish.value
  if (!payload)
    return [] as Array<SnowWishReward & { isNew?: boolean }>
  const rows: Array<SnowWishReward & { isNew?: boolean }> = []
  for (const group of [...payload.normalRewards, ...payload.specialRewards]) {
    for (const item of group.items || [])
      rows.push({ ...item, isNew: group.isNew })
  }
  for (const item of payload.dropRewards || [])
    rows.push({ ...item })
  return rows
})

const fetchedAt = ref(Date.now())
const serverNow = computed(() => {
  if (!state.value)
    return clock.value
  return state.value.serverTime + (clock.value - fetchedAt.value)
})

const statusLabel = computed(() => {
  const current = state.value
  if (!current)
    return ''
  if (current.endTime && serverNow.value >= current.endTime)
    return '已结束'
  if (current.startTime && serverNow.value < current.startTime)
    return '未开始'
  return '进行中'
})
const statusClass = computed(() => {
  if (statusLabel.value === '已结束') return 'is-ended'
  if (statusLabel.value === '未开始') return 'is-upcoming'
  return 'is-active'
})

const pad = (n: number) => String(n).padStart(2, '0')
function formatDate(value: number | null | undefined) {
  if (!value) return '—'
  const date = new Date(value)
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`
}
function formatDateTime(value: number | null | undefined) {
  if (!value) return '—'
  const date = new Date(value)
  return `${formatDate(value)} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
const periodText = computed(() => {
  const current = state.value
  if (!current)
    return ''
  return `${formatDateTime(current.startTime)} – ${formatDateTime(current.endTime)}`
})
const remainText = computed(() => {
  const end = state.value?.endTime || 0
  if (!end)
    return ''
  const left = end - serverNow.value
  if (left <= 0)
    return '活动已结束'
  const days = Math.floor(left / 86400000)
  const hours = Math.floor((left % 86400000) / 3600000)
  return days > 0 ? `剩余 ${days} 天 ${hours} 小时` : `剩余 ${hours} 小时`
})

async function load() {
  const id = accountId.value
  const version = ++loadSequence
  if (!id) {
    state.value = null
    error.value = ''
    loading.value = false
    return
  }
  loading.value = true
  error.value = ''
  try {
    const response = await api.get('/api/activities/snow-wish', {
      headers: { 'x-account-id': id },
      skipErrorToast: true,
    } as any)
    if (version !== loadSequence || id !== accountId.value)
      return
    if (!response.data?.ok)
      throw new Error(response.data?.error || '读取雪乡围炉祈愿失败')
    state.value = response.data.data as SnowWishState
    fetchedAt.value = Date.now()
  }
  catch (cause: any) {
    if (version === loadSequence && id === accountId.value) {
      state.value = null
      error.value = cause?.message || '读取雪乡围炉祈愿失败'
    }
  }
  finally {
    if (version === loadSequence)
      loading.value = false
  }
}

function rewardText(rewards: SnowWishReward[] | undefined): string {
  const rows = Array.isArray(rewards) ? rewards.filter(Boolean) : []
  if (!rows.length)
    return ''
  return rows.map(item => `${item.name}×${item.count}`).join('、')
}

/** 写动作统一入口：成功后若有权威 state 就直接替换，否则重新拉一次。 */
async function runAction(action: string, body: Record<string, any> = {}) {
  const id = accountId.value
  if (!id || busy.value)
    return
  pendingAction.value = action
  actionError.value = ''
  actionNotice.value = ''
  try {
    const response = await api.post(`/api/activities/snow-wish/${action}`, body, {
      headers: { 'x-account-id': id },
      skipErrorToast: true,
    } as any)
    if (!response.data?.ok)
      throw new Error(response.data?.error || '操作失败，请稍后重试')
    const data: any = response.data.data || {}
    if (data.state) {
      state.value = data.state as SnowWishState
      fetchedAt.value = Date.now()
    }
    else {
      await load()
    }
    applyActionFeedback(action, data)
  }
  catch (cause: any) {
    actionError.value = cause?.message || '操作失败，请稍后重试'
  }
  finally {
    pendingAction.value = ''
  }
}

function applyActionFeedback(action: string, data: any) {
  if (action === 'wish') {
    lastWish.value = data as WishResultPayload
    const text = rewardText([
      ...(data.normalRewards || []).flatMap((row: SnowWishWishResult) => row.items || []),
      ...(data.specialRewards || []).flatMap((row: SnowWishWishResult) => row.items || []),
      ...(data.dropRewards || []),
    ])
    actionNotice.value = text ? `祈愿完成，获得 ${text}` : '祈愿完成'
    return
  }
  if (action === 'claim-ticket') {
    actionNotice.value = data.claimed
      ? `已领取每日祈愿券${rewardText(data.rewards) ? `：${rewardText(data.rewards)}` : ''}`
      : String(data.reason || '今日祈愿券已领取')
  }
}

watch(accountId, () => {
  lastWish.value = null
  actionNotice.value = ''
  actionError.value = ''
  void load()
}, { immediate: true })

onMounted(() => {
  clockTimer = setInterval(() => {
    clock.value = Date.now()
  }, 30000)
})
onUnmounted(() => {
  loadSequence++
  if (clockTimer)
    clearInterval(clockTimer)
})
</script>

<template>
  <div class="snow-wish">
    <header class="snow-wish__head">
      <button type="button" class="snow-wish__back" aria-label="返回" @click="emit('back')">
        <span />
      </button>
      <div class="snow-wish__title">
        <h1>雪乡围炉 · 祈愿</h1>
        <p>{{ remainText || periodText || '雪乡围炉祈愿进行中' }}</p>
      </div>
      <span v-if="state" class="snow-wish__status" :class="statusClass">{{ statusLabel }}</span>
      <button type="button" class="snow-wish__refresh" :disabled="loading || busy || !accountId" @click="load">
        {{ loading ? '刷新中…' : '刷新' }}
      </button>
    </header>

    <div v-if="!accountId" class="snow-wish__state">
      请先选择账号
    </div>
    <div v-else-if="loading && !state" class="snow-wish__state">
      正在读取雪乡围炉祈愿…
    </div>
    <div v-else-if="error && !state" class="snow-wish__state snow-wish__state--error">
      <span>{{ error }}</span>
      <button type="button" @click="load">
        重试
      </button>
    </div>

    <main v-else-if="state" class="snow-wish__body">
      <section class="snow-wish__hero">
        <div class="snow-wish__hero-top">
          <span class="snow-wish__hero-label">祈愿券</span>
          <span class="snow-wish__hero-unit">单抽 {{ SINGLE_COST }} 张 · 十连 {{ TEN_COST }} 张</span>
        </div>
        <div class="snow-wish__hero-count">
          <strong>{{ ticketCount }}</strong>
          <small>{{ ticketHint }}</small>
        </div>
        <div class="snow-wish__progress" role="progressbar" :aria-valuenow="ticketCount % SINGLE_COST" aria-valuemin="0" :aria-valuemax="SINGLE_COST">
          <i :style="{ width: `${singleProgress}%` }" />
        </div>
        <p class="snow-wish__hero-note">
          {{ toNextTen === 0 ? '祈愿券已够十连' : `距十连还差 ${toNextTen} 张` }}
        </p>
        <div class="snow-wish__actions">
          <button
            type="button"
            class="snow-wish__btn is-primary"
            :disabled="!canSingle || busy"
            @click="runAction('wish', { count: 1 })"
          >
            {{ pendingAction === 'wish' ? '祈愿中…' : `单抽（${SINGLE_COST} 张）` }}
          </button>
          <button
            type="button"
            class="snow-wish__btn"
            :disabled="!canTen || busy"
            @click="runAction('wish', { count: 10 })"
          >
            十连（{{ TEN_COST }} 张）
          </button>
        </div>
        <p v-if="!canSingle" class="snow-wish__hero-note">
          祈愿券不足：每日可在下方领取 1 张免费券，其余需活动产出。
        </p>
      </section>

      <p v-if="actionError" class="snow-wish__alert is-error">
        {{ actionError }}
      </p>
      <p v-else-if="actionNotice" class="snow-wish__alert">
        {{ actionNotice }}
      </p>

      <section v-if="lastWish" class="snow-wish__panel">
        <h2>本次祈愿结果 <small class="snow-wish__panel-note">{{ lastWish.count }} 抽</small></h2>
        <div v-if="wishRewards.length" class="snow-wish__rewards">
          <span v-for="(item, index) in wishRewards" :key="`${item.id}-${index}`" class="snow-wish__reward" :class="{ 'is-new': item.isNew }">
            {{ item.name }} ×{{ item.count }}
            <em v-if="item.isNew">NEW</em>
          </span>
        </div>
        <p v-else class="snow-wish__empty">
          回包未带奖励明细，请刷新查看背包
        </p>
      </section>

      <section class="snow-wish__grid">
        <div class="snow-wish__cell">
          <span>累计祈愿</span>
          <strong>{{ state.totalWishCount }}</strong>
          <small>次</small>
        </div>
        <div class="snow-wish__cell">
          <span>今日祈愿</span>
          <strong>{{ state.dailyWishCount }}</strong>
          <small>/ {{ state.dailyWishLimit || DAILY_LIMIT }} 次</small>
          <div class="snow-wish__bar"><i :style="{ width: `${dailyUsedPercent}%` }" /></div>
        </div>
        <div class="snow-wish__cell">
          <span>特殊祈愿进度</span>
          <strong>{{ state.specialProgress }}</strong>
          <small>每累计 {{ SINGLE_COST }} 抽赠 1 次</small>
        </div>
        <div class="snow-wish__cell">
          <span>已拥有</span>
          <strong>{{ state.ownedGoods.length }}</strong>
          <small>件祈愿物品</small>
        </div>
      </section>

      <section class="snow-wish__panel">
        <h2>每日免费祈愿券</h2>
        <p class="snow-wish__panel-desc">
          商城「{{ state.ticketMall?.name || '雪乡分享有礼' }}」：0 元、每日限购 1 次，领前自动上报一次分享。
          <template v-if="state.ticketMall">
            （今日已买 {{ state.ticketMall.boughtCount }} / {{ state.ticketMall.limitCount }}）
          </template>
        </p>
        <div class="snow-wish__actions">
          <button
            type="button"
            class="snow-wish__btn"
            :disabled="!ticketClaimable || busy"
            @click="runAction('claim-ticket')"
          >
            {{ pendingAction === 'claim-ticket' ? '领取中…' : ticketClaimable ? '领取每日祈愿券' : '今日已领取' }}
          </button>
        </div>
      </section>

      <section class="snow-wish__panel">
        <h2>动画与弹窗</h2>
        <div class="snow-wish__tags">
          <span class="snow-wish__tag" :class="{ 'is-on': state.skipAnim }">
            跳过动画：{{ state.skipAnim ? '已开启' : '未开启' }}
          </span>
          <span class="snow-wish__tag" :class="{ 'is-on': state.settleShown }">
            结算弹窗：{{ state.settleShown ? '已看' : '未看' }}
          </span>
        </div>
      </section>

      <section class="snow-wish__panel">
        <h2>已拥有祈愿物品</h2>
        <div v-if="state.ownedGoods.length" class="snow-wish__goods">
          <span v-for="goods in state.ownedGoods" :key="goods" class="snow-wish__goods-chip">#{{ goods }}</span>
        </div>
        <p v-else class="snow-wish__empty">
          还没有祈愿记录
        </p>
      </section>

      <p class="snow-wish__foot">
        活动时间 {{ periodText }}。单抽真实消耗 {{ SINGLE_COST }} 张祈愿券、十连消耗 {{ TEN_COST }} 张，回包未确认时不要重复点击；登录账号后可在「设置 → 自动化」开启每日领券与自动单抽。
      </p>
    </main>
  </div>
</template>

<style scoped>
.snow-wish {
  display: flex;
  flex-direction: column;
  min-height: 420px;
  background: color-mix(in srgb, var(--ui-bg-soft) 62%, var(--ui-surface-solid));
}
.snow-wish__head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 18px 10px;
}
.snow-wish__back {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  flex: none;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
  background: var(--ui-surface-solid);
  cursor: pointer;
}
.snow-wish__back span {
  width: 8px;
  height: 8px;
  margin-left: 3px;
  border-left: 1.6px solid var(--ui-ink);
  border-bottom: 1.6px solid var(--ui-ink);
  transform: rotate(45deg);
}
.snow-wish__back:hover {
  border-color: var(--ui-border-strong);
}
.snow-wish__title {
  flex: 1;
  min-width: 0;
}
.snow-wish__title h1 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: var(--ui-ink);
}
.snow-wish__title p {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: var(--ui-muted);
}
.snow-wish__status {
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}
.snow-wish__status.is-active {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}
.snow-wish__status.is-upcoming {
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
}
.snow-wish__status.is-ended {
  color: var(--ui-muted);
  background: var(--ui-bg-soft);
}
.snow-wish__refresh {
  padding: 6px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-muted);
  background: var(--ui-surface-solid);
  cursor: pointer;
}
.snow-wish__refresh:hover:not(:disabled) {
  color: var(--ui-ink);
  border-color: var(--ui-border-strong);
}
.snow-wish__refresh:disabled {
  opacity: 0.55;
  cursor: default;
}
.snow-wish__state {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: 12.5px;
  color: var(--ui-muted);
}
.snow-wish__state--error {
  color: var(--ui-danger);
}
.snow-wish__state button {
  padding: 5px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  cursor: pointer;
}
.snow-wish__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 18px 20px;
}
.snow-wish__hero {
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: linear-gradient(135deg, color-mix(in srgb, var(--ui-primary) 12%, var(--ui-surface-solid)), var(--ui-surface-solid));
}
.snow-wish__hero-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.snow-wish__hero-label {
  font-size: 12px;
  font-weight: 700;
  color: var(--ui-ink);
}
.snow-wish__hero-unit {
  font-size: 10.5px;
  color: var(--ui-muted);
}
.snow-wish__hero-count {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-top: 6px;
}
.snow-wish__hero-count strong {
  font-size: 34px;
  line-height: 1;
  color: var(--ui-ink);
}
.snow-wish__hero-count small {
  font-size: 11.5px;
  color: var(--ui-muted);
}
.snow-wish__progress,
.snow-wish__bar {
  height: 6px;
  margin-top: 10px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-border) 55%, transparent);
  overflow: hidden;
}
.snow-wish__progress i,
.snow-wish__bar i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--ui-primary);
  transition: width 0.2s ease;
}
.snow-wish__hero-note {
  margin: 6px 0 0;
  font-size: 11px;
  color: var(--ui-muted);
}
.snow-wish__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}
.snow-wish__btn {
  padding: 7px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  cursor: pointer;
  transition: border-color 0.15s ease, color 0.15s ease, opacity 0.15s ease;
}
.snow-wish__btn:hover:not(:disabled) {
  border-color: var(--ui-border-strong);
}
.snow-wish__btn.is-primary {
  color: var(--ui-surface-solid);
  border-color: transparent;
  background: var(--ui-primary);
}
.snow-wish__btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.snow-wish__alert {
  margin: 0;
  padding: 8px 12px;
  border-radius: 10px;
  font-size: 11.5px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}
.snow-wish__alert.is-error {
  color: var(--ui-danger);
  background: var(--ui-danger-soft, color-mix(in srgb, var(--ui-danger) 12%, transparent));
}
.snow-wish__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.snow-wish__cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 11px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
}
.snow-wish__cell span {
  font-size: 11px;
  color: var(--ui-muted);
}
.snow-wish__cell strong {
  font-size: 20px;
  line-height: 1.2;
  color: var(--ui-ink);
}
.snow-wish__cell small {
  font-size: 10.5px;
  color: var(--ui-muted);
}
.snow-wish__cell .snow-wish__bar {
  margin-top: 6px;
}
.snow-wish__panel {
  padding: 12px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
}
.snow-wish__panel h2 {
  margin: 0 0 8px;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--ui-ink);
}
.snow-wish__panel-note {
  margin-left: 6px;
  font-size: 10.5px;
  font-weight: 500;
  color: var(--ui-muted);
}
.snow-wish__panel-desc {
  margin: 0;
  font-size: 11px;
  line-height: 1.55;
  color: var(--ui-muted);
}
.snow-wish__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.snow-wish__tag {
  padding: 3px 9px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11px;
  color: var(--ui-muted);
  background: var(--ui-bg-soft);
}
.snow-wish__tag.is-on {
  color: var(--ui-primary);
  border-color: color-mix(in srgb, var(--ui-primary) 32%, transparent);
  background: var(--ui-primary-soft);
}
.snow-wish__rewards {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.snow-wish__reward {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 9px;
  border-radius: 9px;
  font-size: 11px;
  color: var(--ui-ink);
  background: var(--ui-bg-soft);
}
.snow-wish__reward.is-new {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}
.snow-wish__reward em {
  font-size: 9px;
  font-style: normal;
  font-weight: 700;
  letter-spacing: 0.04em;
}
.snow-wish__goods {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.snow-wish__goods-chip {
  padding: 3px 8px;
  border-radius: 8px;
  font-size: 11px;
  color: var(--ui-ink);
  background: var(--ui-bg-soft);
}
.snow-wish__empty {
  margin: 0;
  font-size: 11.5px;
  color: var(--ui-muted);
}
.snow-wish__foot {
  margin: 0;
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--ui-muted);
}
@media (max-width: 720px) {
  .snow-wish__head {
    padding: 12px 12px 8px;
  }
  .snow-wish__body {
    padding: 12px 12px 18px;
  }
  .snow-wish__grid {
    grid-template-columns: 1fr 1fr;
  }
}
</style>
