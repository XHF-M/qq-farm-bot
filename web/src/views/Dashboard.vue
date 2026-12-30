<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import LevelForecast from '@/components/LevelForecast.vue'
import RunLogPanel from '@/components/RunLogPanel.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { getPlatformLabel, useAccountStore } from '@/stores/account'
import { useBagStore } from '@/stores/bag'
import { useFarmStore } from '@/stores/farm'
import { useStatusStore } from '@/stores/status'
import {
  createCountdownSlot,
  createUptimeAnchor,
  resetCountdownSlot,
  resolveUptimeSec,
  syncCountdownSlot,
  syncUptimeAnchor,
  tickCountdownSlot,
} from '@/utils/dashboard-countdown'

const statusStore = useStatusStore()
const accountStore = useAccountStore()
const bagStore = useBagStore()
const farmStore = useFarmStore()
const {
  status,
  statusReceivedAtMono,
  diamondBalance,
  realtimeConnected,
} = storeToRefs(statusStore)
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const isOnline = computed(() => !!currentAccount.value?.running && status.value?.connection?.connected === true)
const { dashboardItems } = storeToRefs(bagStore)
const lastBagFetchAt = ref(0)
const forecastRefreshing = ref(false)

const displayName = computed(() => {
  const account = accountStore.currentAccount

  // Try to use nickname from status (game server)
  const gameName = status.value?.status?.name
  if (gameName) {
    // 如果有备注，显示为“昵称（备注）”
    if (account?.name && account.name !== gameName) {
      return `${gameName} (${account.name})`
    }
    return gameName
  }

  // Check login status
  if (!status.value?.connection?.connected) {
    if (account) {
      // 如果有备注和昵称，显示为“昵称（备注）”
      if (account.name && account.nick && account.name !== account.nick) {
        return `${account.nick} (${account.name})`
      }
      return account.name || account.nick || '未登录'
    }
    return '未登录'
  }

  // Fallback to account name (usually ID) or '未命名'
  if (account) {
    // 如果有备注和昵称，显示为“昵称（备注）”
    if (account.name && account.nick && account.name !== account.nick) {
      return `${account.nick} (${account.name})`
    }
    return account.name || account.nick || '未命名'
  }
  return '未命名'
})

// 头像首字：没有头像图时用昵称 / 备注 / 账号名的第一个字，避免出现通用人形图标
const avatarInitial = computed(() => {
  const raw = String(status.value?.status?.name || currentAccount.value?.nick || currentAccount.value?.name || '').trim()
  return raw ? Array.from(raw)[0] : ''
})

// Exp Rate & Time to Level
const expRate = computed(() => {
  const gain = status.value?.sessionExpGained || 0
  const uptime = status.value?.sessionElapsedSeconds ?? status.value?.uptime ?? 0
  if (!uptime)
    return '0/时'
  const hours = uptime / 3600
  const rate = hours > 0 ? (gain / hours) : 0
  return `${Math.floor(rate)}/时`
})

// 经验条右侧的「距下一级还差」
const expRemain = computed(() => {
  const p = status.value?.levelProgress
  if (!p || !p.needed)
    return ''
  const remain = Math.max(0, Number(p.needed) - Number(p.current || 0))
  return `距下一级还差 ${formatPlainNumber(remain)}`
})

// Fertilizer & Collection
const fertilizerNormal = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 1011))
const fertilizerOrganic = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 1012))
const collectionNormal = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 3001))
const collectionRare = computed(() => dashboardItems.value.find((i: any) => Number(i.id) === 3002))

function formatBucketTime(item: any) {
  if (!item)
    return '0.0h'
  if (item.hoursText)
    return item.hoursText.replace('小时', 'h')
  const count = Number(item.count || 0)
  return `${(count / 3600).toFixed(1)}h`
}

// Next Check Countdown
const nextFarmCheck = ref('--:--:--')
const nextFriendCheck = ref('--:--:--')
const localUptime = ref(0)
const farmCountdown = createCountdownSlot()
const friendCountdown = createCountdownSlot()
const uptimeAnchor = createUptimeAnchor()
let farmQuiet = false
let friendQuiet = false
// 偷菜、帮助全部关闭后好友班次仍在为放虫放草 / 密友互动运行，
// 但「好友任务」倒计时不该继续走——后端下发 -1，这里显示「已关闭」。
let helpDisabled = false
let stealDisabled = false
let friendAllDisabled = false

function monotonicNow() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

function applyCountdownDisplay() {
  if (!status.value?.connection?.connected) {
    nextFarmCheck.value = '账号未登录'
    nextFriendCheck.value = '账号未登录'
    return
  }
  if (farmQuiet)
    nextFarmCheck.value = '静默中'
  else if (!farmCountdown.initialized)
    nextFarmCheck.value = '--:--:--'
  else
    nextFarmCheck.value = farmCountdown.remainSec > 0 ? formatDuration(farmCountdown.remainSec) : '巡查中...'

  if (friendQuiet)
    nextFriendCheck.value = '静默中'
  else if (friendAllDisabled)
    nextFriendCheck.value = '已关闭'
  else if (!friendCountdown.initialized)
    nextFriendCheck.value = '--:--:--'
  else
    nextFriendCheck.value = friendCountdown.remainSec > 0 ? formatDuration(friendCountdown.remainSec) : '巡查中...'
}

function updateCountdowns() {
  if (!status.value?.connection?.connected) {
    applyCountdownDisplay()
    return
  }
  const now = monotonicNow()
  localUptime.value = resolveUptimeSec(uptimeAnchor, now)
  tickCountdownSlot(farmCountdown, now)
  tickCountdownSlot(friendCountdown, now)
  applyCountdownDisplay()
}

watch(status, (newVal) => {
  const now = monotonicNow()
  const receivedAt = statusReceivedAtMono.value > 0 ? statusReceivedAtMono.value : now
  const connected = !!newVal?.connection?.connected
  if (!connected) {
    resetCountdownSlot(farmCountdown)
    resetCountdownSlot(friendCountdown)
    uptimeAnchor.baseSec = 0
    uptimeAnchor.syncedAtMonoMs = null
    localUptime.value = 0
    farmQuiet = false
    friendQuiet = false
    helpDisabled = false
    stealDisabled = false
    friendAllDisabled = false
    applyCountdownDisplay()
    return
  }

  if (newVal?.uptime !== undefined)
    localUptime.value = syncUptimeAnchor(uptimeAnchor, newVal.uptime, connected, receivedAt, now)

  const nextChecks = newVal?.nextChecks
  if (nextChecks) {
    farmQuiet = !!nextChecks.farmQuiet
    // 关闭态后端下发 -1；旧版后端没有这两个字段时按「开着」处理，不会误报已关闭。
    const helpRemainRaw = Number(nextChecks.helpRemainSec)
    const stealRemainRaw = Number(nextChecks.stealRemainSec)
    helpDisabled = nextChecks.helpDisabled === true || helpRemainRaw < 0
    stealDisabled = nextChecks.stealDisabled === true || stealRemainRaw < 0
    friendAllDisabled = helpDisabled && stealDisabled
    friendQuiet = friendAllDisabled
      ? false
      : (nextChecks.friendQuiet
        ?? nextChecks.helpQuiet
        ?? nextChecks.stealQuiet
        ?? false)
    const friendRemainSec = friendAllDisabled
      ? 0
      : (helpDisabled
          ? (nextChecks.stealRemainSec ?? 0)
          : (stealDisabled ? (nextChecks.helpRemainSec ?? 0) : (nextChecks.friendRemainSec ?? nextChecks.helpRemainSec ?? 0)))
    syncCountdownSlot(farmCountdown, {
      remainSec: nextChecks.farmRemainSec || 0,
      remainMs: nextChecks.farmRemainMs,
      totalSec: nextChecks.farmTotalSec,
      totalMs: nextChecks.farmTotalMs,
      cycleKey: nextChecks.farmNextRunAt,
    }, receivedAt, now)
    syncCountdownSlot(friendCountdown, {
      remainSec: friendRemainSec,
      remainMs: nextChecks.friendRemainMs ?? nextChecks.helpRemainMs ?? nextChecks.stealRemainMs,
      totalSec: nextChecks.friendTotalSec ?? nextChecks.helpTotalSec ?? nextChecks.stealTotalSec,
      totalMs: nextChecks.friendTotalMs ?? nextChecks.helpTotalMs ?? nextChecks.stealTotalMs,
      cycleKey: nextChecks.friendNextRunAt,
    }, receivedAt, now)
    applyCountdownDisplay()
  }
}, { immediate: true, deep: true })

function formatDuration(seconds: number) {
  if (seconds <= 0)
    return '00:00:00'
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)

  const pad = (n: number) => n.toString().padStart(2, '0')

  if (d > 0)
    return `${d}天 ${pad(h)}:${pad(m)}:${pad(s)}`
  return `${pad(h)}:${pad(m)}:${pad(s)}`
}

// 今日统计固定 8 项、固定顺序（与后端 operations 的 key 对齐，upgrade / levelUp 不在概览展示）
const STAT_ITEMS = [
  { key: 'harvest', label: '收获', icon: 'i-carbon-wheat' },
  { key: 'farming', label: '务农', icon: 'i-carbon-agriculture-analytics' },
  { key: 'fertilize', label: '施肥', icon: 'i-carbon-chemistry' },
  { key: 'plant', label: '种植', icon: 'i-carbon-sprout' },
  { key: 'steal', label: '偷菜', icon: 'i-carbon-run' },
  { key: 'helpFarming', label: '帮务农', icon: 'i-carbon-collaborate' },
  { key: 'taskClaim', label: '任务', icon: 'i-carbon-task-complete' },
  { key: 'sell', label: '出售', icon: 'i-carbon-currency-dollar' },
] as const

const statItems = computed(() => {
  const ops = status.value?.operations || {}
  return STAT_ITEMS.map(item => ({
    ...item,
    value: Number(ops[item.key]) || 0,
  }))
})

const platformLabel = computed(() => getPlatformLabel(accountStore.currentAccount?.platform))
const accountAvatar = computed(() => {
  const account = accountStore.currentAccount
  if (!account)
    return ''
  const live = String(status.value?.accountId || '') === String(account.id || '')
    ? String(status.value?.status?.avatarUrl || '').trim()
    : ''
  return live || String(account.avatar || '').trim()
})
const failedAccountAvatar = ref('')

watch(accountAvatar, () => {
  failedAccountAvatar.value = ''
})

function handleAccountAvatarError(event: Event) {
  failedAccountAvatar.value = (event.currentTarget as HTMLImageElement | null)?.getAttribute('src') || ''
}

function formatPlainNumber(value: unknown) {
  const num = Number(value)
  return Number.isFinite(num) ? num.toLocaleString('zh-CN') : '0'
}

function getExpPercent(p: any) {
  if (!p || !p.needed)
    return 0
  return Math.min(100, Math.max(0, (p.current / p.needed) * 100))
}

function formatAssetAmount(value: unknown) {
  const amount = Number(value)
  return Number.isFinite(amount) ? Math.max(0, Math.trunc(amount)).toLocaleString('zh-CN') : '0'
}

function formatSignedDelta(value: unknown) {
  const num = Number(value) || 0
  const abs = Math.abs(num).toLocaleString('zh-CN')
  return `${num > 0 ? '+' : '-'}${abs}`
}

async function refreshBag(force = false) {
  if (!currentAccountId.value)
    return
  if (!currentAccount.value?.running)
    return
  if (!status.value?.connection?.connected)
    return

  const now = Date.now()
  if (!force && now - lastBagFetchAt.value < 2500)
    return
  lastBagFetchAt.value = now
  await bagStore.fetchBag(currentAccountId.value)
}

async function refreshDiamond() {
  if (!currentAccountId.value || !currentAccount.value?.running)
    return
  if (!status.value?.connection?.connected)
    return
  await statusStore.fetchDiamond(currentAccountId.value)
}

let lastForecastPrimeAt = 0

// 升级预测 levelForecast 由 worker 内存里的「土地快照」计算，该快照只在真正拉取
// AllLands 协议时生成（/api/lands -> getAllLands -> rememberLandForecast）。
// 概览页自身不拉土地，所以常驻概览时快照容易过期/为空，预测一直显示「等待预测数据」。
// 这里主动拉一次土地重建快照；worker 每 3s 的 syncStatus 会重算并推送新的 forecast。
async function primeForecast(force = false) {
  const id = String(currentAccountId.value || '')
  if (!id || !currentAccount.value?.running || !status.value?.connection?.connected)
    return false
  const now = Date.now()
  if (!force && now - lastForecastPrimeAt < 5000)
    return false
  lastForecastPrimeAt = now
  try {
    await farmStore.fetchLands(id)
    return true
  }
  catch {
    return false
  }
}

// 手动刷新：拉土地重建快照后，等 worker 下一轮 syncStatus 把重算结果推到主进程，
// 再主动取一次状态，保证按钮松开时看到的就是最新值。
async function refreshForecast() {
  if (forecastRefreshing.value)
    return
  const id = String(currentAccountId.value || '')
  forecastRefreshing.value = true
  try {
    const ok = await primeForecast(true)
    if (ok) {
      await new Promise(resolve => setTimeout(resolve, 3200))
      await statusStore.fetchStatus(id)
    }
  }
  finally {
    forecastRefreshing.value = false
  }
}

async function refresh() {
  if (currentAccountId.value) {
    const acc = currentAccount.value
    if (!acc)
      return

    // 首次加载、断线兜底时走 HTTP；连接正常时优先走 WS 实时推送
    if (!realtimeConnected.value) {
      await statusStore.fetchStatus(currentAccountId.value)
    }

    // 仅在账号已运行且连接就绪后拉背包，避免启动阶段触发500
    await refreshBag()
    // 概览页自身不拉土地，升级预测快照容易为空；进页面/切账号时主动重建一次
    void primeForecast()
  }
}

watch(currentAccountId, async () => {
  diamondBalance.value = 0
  await refresh()
  await refreshDiamond()
})

watch(() => status.value?.connection?.connected, (connected) => {
  if (connected) {
    refreshBag(true)
    refreshDiamond()
    void primeForecast()
  }
})

function operationsEqual(next: Record<string, unknown> | null | undefined, prev: Record<string, unknown> | null | undefined) {
  const nextOperations = next || {}
  const prevOperations = prev || {}
  const nextKeys = Object.keys(nextOperations)
  const prevKeys = Object.keys(prevOperations)
  return nextKeys.length === prevKeys.length && nextKeys.every(key => nextOperations[key] === prevOperations[key])
}

watch(() => status.value?.operations, (next, prev) => {
  if (!realtimeConnected.value || operationsEqual(next, prev))
    return
  refreshBag()
})

onMounted(async () => {
  await refresh()
  await refreshDiamond()
})

// Countdown timer (every 1s)
useIntervalFn(updateCountdowns, 1000)
</script>

<template>
  <div class="page-stack ov-page flex flex-col gap-4">
    <!-- 第一行：账号身份（7 列）+ 资产与库存台账（5 列） -->
    <section class="ov-card ov-account">
      <div class="ov-account__head">
        <div class="ov-avatar" :class="{ 'is-online': isOnline }">
          <img v-if="accountAvatar && accountAvatar !== failedAccountAvatar" :key="accountAvatar" :src="accountAvatar" alt="" @error="handleAccountAvatarError">
          <span v-else-if="avatarInitial" class="ov-avatar__initial" aria-hidden="true">{{ avatarInitial }}</span>
          <span v-else class="i-carbon-user-avatar" />
          <i class="ov-avatar__dot" />
        </div>
        <div class="min-w-0 flex-1">
          <div class="ov-account__name-row">
            <strong class="ov-account__name" :title="displayName">{{ displayName }}</strong>
            <span class="ov-level">Lv.{{ status?.status?.level || 0 }}</span>
          </div>
          <div class="ov-presence">
            <span class="ov-presence__state" :class="isOnline ? 'is-online' : 'is-offline'">{{ isOnline ? '在线' : '离线' }}</span>
            <span v-if="isOnline" class="ov-presence__item"><span class="i-carbon-time" />已运行 {{ formatDuration(localUptime) }}</span>
            <span v-if="platformLabel" class="ov-presence__item">{{ platformLabel }}</span>
          </div>
        </div>
        <NButton
          circle
          quaternary
          :loading="forecastRefreshing"
          :disabled="!isOnline || forecastRefreshing"
          title="刷新预测数据"
          aria-label="刷新预测数据"
          @click="refreshForecast"
        >
          <template #icon>
            <span class="i-carbon-renew" />
          </template>
        </NButton>
      </div>

      <div class="ov-exp">
        <div class="ov-exp__labels">
          <span>经验 {{ formatPlainNumber(status?.levelProgress?.current) }} / {{ status?.levelProgress?.needed ? formatPlainNumber(status.levelProgress.needed) : '?' }}</span>
          <span class="ov-exp__value">
            {{ expRemain }}
            <b>{{ Math.floor(getExpPercent(status?.levelProgress)) }}%</b>
          </span>
        </div>
        <div class="ov-exp__track">
          <div class="ov-exp__bar" :style="{ width: `${getExpPercent(status?.levelProgress)}%` }" />
        </div>
      </div>

      <div class="ov-account__foot">
        <span>本次经验/时<b>{{ expRate }}</b></span>
        <LevelForecast v-if="isOnline" class="ov-forecast" :forecast="status?.levelForecast" />
      </div>
    </section>

    <!-- 资产与库存：一张台账，左右两组，中间一条竖分隔线 -->
    <section class="ov-card ov-ledger">
      <div class="ov-ledger__group">
        <h3 class="ov-ledger__label">
          资产
        </h3>
        <ul class="ov-ledger__list">
          <li class="ov-ledger__row">
            <span class="ov-ledger__key"><span class="i-fas-coins ov-ledger__icon" />金币</span>
            <span class="ov-ledger__val">
              {{ formatAssetAmount(status?.status?.gold) }}
              <small v-if="(status?.sessionGoldGained || 0) !== 0" class="ov-delta">{{ formatSignedDelta(status?.sessionGoldGained) }}</small>
            </span>
          </li>
          <li class="ov-ledger__row">
            <span class="ov-ledger__key"><span class="i-fas-ticket-alt ov-ledger__icon" />点券</span>
            <span class="ov-ledger__val">
              {{ formatAssetAmount(status?.status?.coupon) }}
              <small v-if="(status?.sessionCouponGained || 0) !== 0" class="ov-delta">{{ formatSignedDelta(status?.sessionCouponGained) }}</small>
            </span>
          </li>
          <li class="ov-ledger__row">
            <span class="ov-ledger__key"><span class="i-fas-seedling ov-ledger__icon" />金豆豆</span>
            <span class="ov-ledger__val">{{ formatAssetAmount(status?.status?.goldBean) }}</span>
          </li>
          <li class="ov-ledger__row">
            <span class="ov-ledger__key"><span class="i-fas-gem ov-ledger__icon" />钻石</span>
            <span class="ov-ledger__val">{{ formatAssetAmount(diamondBalance) }}</span>
          </li>
        </ul>
      </div>

      <div class="ov-ledger__group">
        <h3 class="ov-ledger__label">
          库存
        </h3>
        <ul class="ov-ledger__list">
          <li class="ov-ledger__row">
            <span class="ov-ledger__key"><span class="i-fas-flask ov-ledger__icon" />普通化肥</span>
            <span class="ov-ledger__val">{{ formatBucketTime(fertilizerNormal) }}</span>
          </li>
          <li class="ov-ledger__row">
            <span class="ov-ledger__key"><span class="i-fas-vial ov-ledger__icon" />有机化肥</span>
            <span class="ov-ledger__val">{{ formatBucketTime(fertilizerOrganic) }}</span>
          </li>
          <li class="ov-ledger__row">
            <span class="ov-ledger__key"><span class="i-fas-bookmark ov-ledger__icon" />普通收藏点</span>
            <span class="ov-ledger__val">{{ formatPlainNumber(collectionNormal?.count) }}</span>
          </li>
          <li class="ov-ledger__row">
            <span class="ov-ledger__key"><span class="i-fas-bookmark ov-ledger__icon" />典藏收藏点</span>
            <span class="ov-ledger__val">{{ formatPlainNumber(collectionRare?.count) }}</span>
          </li>
        </ul>
      </div>
    </section>

    <!-- 第二行：下次巡查（4 列）+ 今日统计（8 列单行仪表条） -->
    <section class="ov-card ov-next">
      <div class="ov-next__head">
        <h3 class="ov-card__title">
          下次巡查
        </h3>
        <span v-if="isOnline" class="ov-next__live">自动运行中</span>
      </div>
      <div class="ov-next__grid">
        <div class="ov-next__item">
          <span class="ov-next__label"><span class="i-carbon-sprout ov-next__icon" />农场</span>
          <strong class="ov-next__val">{{ nextFarmCheck }}</strong>
        </div>
        <div class="ov-next__item">
          <span class="ov-next__label"><span class="i-carbon-collaborate ov-next__icon" />好友任务</span>
          <strong class="ov-next__val">{{ nextFriendCheck }}</strong>
        </div>
      </div>
    </section>

    <section class="ov-card ov-stats">
      <div class="ov-stats__head">
        <h3 class="ov-card__title">
          今日统计
        </h3>
        <span class="ov-stats__hint">本次运行累计</span>
      </div>
      <EmptyState
        v-if="!status?.connection?.connected"
        bare
        title="账号未登录"
        description="启动账号后显示今日收获与互动统计"
        icon="i-carbon-connection-signal-off"
      />
      <div v-else class="ov-stats__strip">
        <div v-for="item in statItems" :key="item.key" class="ov-stat">
          <span class="ov-stat__icon" :class="item.icon" aria-hidden="true" />
          <strong class="ov-stat__val">{{ item.value }}</strong>
          <span class="ov-stat__label">{{ item.label }}</span>
        </div>
      </div>
    </section>

    <!-- 第三行：运行日志，整行阅读区 -->
    <section class="ov-card ov-logs">
      <RunLogPanel :max-logs="200" compact-header list-class="ov-logs__list" />
    </section>
  </div>
</template>

<style scoped>
/* 概览页三行错列栅格：7+5 / 4+8 / 12，断点重排见 docs/overview-redesign/DESIGN-SPEC.md §7 */
.ov-page {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 24px 16px;
  align-items: stretch;
}

.ov-card {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 14px;
  padding: 24px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
}

.ov-card__title {
  margin: 0;
  color: var(--ui-ink);
  font-size: 15px;
  font-weight: var(--fw-600);
  line-height: 1.4;
}

/* 账号：身份、在线状态与等级进度 */
.ov-account__head {
  display: flex;
  align-items: center;
  gap: 16px;
}

.ov-avatar {
  position: relative;
  width: 48px;
  height: 48px;
  display: grid;
  flex: none;
  place-items: center;
  border-radius: 16px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 20px;
  font-weight: var(--fw-700);
}

.ov-avatar img {
  width: 100%;
  height: 100%;
  border-radius: inherit;
  object-fit: cover;
}

.ov-avatar__dot {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 12px;
  height: 12px;
  border: 2px solid var(--ui-surface-strong);
  border-radius: 999px;
  background: var(--ui-subtle);
}

.ov-avatar.is-online .ov-avatar__dot {
  background: #3fa765;
}

.ov-account__name-row {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}

.ov-account__name {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 20px;
  font-weight: var(--fw-700);
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ov-level {
  flex: none;
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: 999px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 12px;
  font-weight: var(--fw-700);
  line-height: 20px;
  font-variant-numeric: tabular-nums;
}

.ov-presence {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  margin-top: 4px;
  color: var(--ui-muted);
  font-size: 12px;
}

.ov-presence__state {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  border-radius: 999px;
  font-weight: var(--fw-600);
  line-height: 20px;
}

.ov-presence__state::before {
  width: 4px;
  height: 4px;
  border-radius: 999px;
  background: currentColor;
  content: '';
}

.ov-presence__state.is-online {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.ov-presence__state.is-offline {
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
}

.ov-presence__item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}

.ov-exp__labels {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  color: var(--ui-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.ov-exp__value {
  font-variant-numeric: tabular-nums;
}

.ov-exp__value b {
  margin-left: 8px;
  color: var(--ui-ink);
  font-weight: var(--fw-700);
}

.ov-exp__track {
  height: 8px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--ui-surface-soft);
}

.ov-exp__bar {
  height: 100%;
  border-radius: inherit;
  background: var(--ui-primary);
  transition: width 0.5s ease;
}

.ov-account__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 24px;
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px dashed var(--ui-border-strong);
  color: var(--ui-muted);
  font-size: 12px;
}

.ov-account__foot b {
  margin-left: 4px;
  color: var(--ui-ink);
  font-weight: var(--fw-600);
  font-variant-numeric: tabular-nums;
}

.ov-forecast {
  margin-top: 0 !important;
}

/* 资产与库存台账 */
.ov-ledger {
  flex-direction: row;
  justify-content: center;
  gap: 0;
}

.ov-ledger__group {
  flex: 1;
  min-width: 0;
}

.ov-ledger__group + .ov-ledger__group {
  padding-left: 24px;
  border-left: 1px solid var(--ui-border);
}

.ov-ledger__label {
  margin: 0 0 8px;
  color: var(--ui-subtle);
  font-size: 12px;
  font-weight: var(--fw-600);
  line-height: 1.4;
}

.ov-ledger__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.ov-ledger__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 28px;
}

.ov-ledger__key {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ui-muted);
  font-size: 12px;
  white-space: nowrap;
}

.ov-ledger__icon {
  flex: none;
  color: var(--ui-subtle);
  font-size: 14px;
}

.ov-ledger__val {
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-600);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.ov-delta {
  margin-left: 4px;
  color: var(--ui-primary);
  font-size: 11px;
  font-weight: var(--fw-500);
}

/* 下次巡查 */
.ov-next {
  justify-content: flex-start;
}

.ov-next__head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ov-next__live {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  margin-left: auto;
  border-radius: 999px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 12px;
  font-weight: var(--fw-600);
  line-height: 20px;
}

.ov-next__live::before {
  width: 4px;
  height: 4px;
  border-radius: 999px;
  background: currentColor;
  content: '';
}

.ov-next__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.ov-next__item {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
}

.ov-next__label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ui-muted);
  font-size: 12px;
  white-space: nowrap;
}

.ov-next__icon {
  flex: none;
  color: var(--ui-subtle);
  font-size: 14px;
}

.ov-next__val {
  color: var(--ui-ink);
  font-size: 22px;
  font-weight: var(--fw-700);
  line-height: 1.3;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

/* 今日统计：横向仪表条 */
.ov-stats__head {
  display: flex;
  align-items: baseline;
  gap: 12px;
}

.ov-stats__hint {
  color: var(--ui-subtle);
  font-size: 12px;
}

.ov-stats__strip {
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
}

.ov-stat {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
  padding: 0 12px;
  border-left: 1px solid var(--ui-border);
}

.ov-stat:first-child {
  padding-left: 0;
  border-left: 0;
}

.ov-stat__icon {
  color: var(--ui-subtle);
  font-size: 16px;
}

.ov-stat__val {
  color: var(--ui-ink);
  font-size: 20px;
  font-weight: var(--fw-700);
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
}

.ov-stat__label {
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.3;
  white-space: nowrap;
}

/* 运行日志：整行阅读区 */
.ov-logs {
  min-height: 400px;
}

.ov-logs :deep(.ov-logs__list) {
  /* 紧凑头（标题 26 + 间距 16）+ 10 行 × 28 = 280，卡内不再有第二层底色框 */
  height: 300px;
}

@media (min-width: 768px) and (max-width: 1279px) {
  .ov-page {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }

  .ov-account {
    grid-column: span 6;
  }

  .ov-ledger {
    grid-column: span 6;
  }

  .ov-next {
    grid-column: span 2;
  }

  /* 2/6 列在 1024~1279 时只有 ~170px，倒计时改上下排，避免 22px 数字溢出 */
  .ov-next__grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }

  .ov-stats {
    grid-column: span 4;
  }

  .ov-logs {
    grid-column: span 6;
  }

  .ov-stats__strip {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px 0;
  }

  .ov-stat:nth-child(5) {
    padding-left: 0;
    border-left: 0;
  }
}

@media (min-width: 1280px) {
  .ov-page {
    grid-template-columns: repeat(12, minmax(0, 1fr));
  }

  .ov-account {
    grid-column: span 7;
  }

  .ov-ledger {
    grid-column: span 5;
  }

  .ov-next {
    grid-column: span 4;
  }

  .ov-stats {
    grid-column: span 8;
  }

  .ov-logs {
    grid-column: span 12;
  }
}

@media (max-width: 767px) {
  .ov-card {
    padding: 16px;
  }

  .ov-ledger {
    flex-direction: column;
    gap: 16px;
  }

  .ov-ledger__group + .ov-ledger__group {
    padding-top: 16px;
    padding-left: 0;
    border-top: 1px solid var(--ui-border);
    border-left: 0;
  }

  .ov-next__grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }

  .ov-stats__strip {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px 0;
  }

  .ov-stat:nth-child(5) {
    padding-left: 0;
    border-left: 0;
  }

  .ov-logs {
    min-height: 320px;
  }

  .ov-logs :deep(.ov-logs__list) {
    height: 188px;
  }
}
</style>
