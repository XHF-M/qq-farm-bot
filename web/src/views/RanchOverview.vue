<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { BUCKETS, formatCount, formatDuration, formatHours, RANCH_IMAGE, sortFacilities, useRanchClock, useRanchLoader, useRanchUnmountReset } from '@/components/ranch/ranch-shared'
import RanchCareerPanel from '@/components/ranch/RanchCareerPanel.vue'
import RanchGate from '@/components/ranch/RanchGate.vue'
import RunLogCard from '@/components/RunLogCard.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { getPlatformLabel, useAccountStore } from '@/stores/account'
import { useRanchStore } from '@/stores/ranch'
import { useStatusStore } from '@/stores/status'

const accountStore = useAccountStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { status, currentAccountConnected: isOnline } = storeToRefs(useStatusStore())
const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('overview')
const { remainingSeconds } = useRanchClock()
useRanchUnmountReset()

const facilities = computed<any[]>(() => sortFacilities(state.value?.facilities || []))
const pens = computed(() => facilities.value.filter(f => f.ranch))
const animals = computed(() => pens.value.flatMap(f => (f.ranch.animals || []).map((animal: any) => ({ animal, pen: f.name }))))
const capacity = computed(() => pens.value.reduce((sum, f) => sum + (Number(f.ranch.capacity) || 0), 0))
const shelvesReady = computed(() => pens.value.reduce((sum, f) => sum + f.ranch.shelves.filter((s: any) => s.canCollect).length, 0))
const hazards = computed(() => pens.value.reduce((sum, f) => sum + (f.ranch.hazards?.length || 0), 0))
const blocked = computed(() => animals.value.filter(({ animal }) => animal.grassBlocked).length)

const displayName = computed(() => {
  const account = currentAccount.value
  const live = String(status.value?.accountId || '') === String(account?.id || '') ? status.value?.status?.name : ''
  return live || account?.nick || account?.name || '我的牧场'
})
const avatar = computed(() => {
  const account = currentAccount.value
  const live = String(status.value?.accountId || '') === String(account?.id || '') ? String(status.value?.status?.avatarUrl || '').trim() : ''
  return live || String(account?.avatar || '').trim()
})
const failedAvatar = ref('')
watch(avatar, () => failedAvatar.value = '')
const platformLabel = computed(() => getPlatformLabel(currentAccount.value?.platform))

const expPercent = computed(() => {
  const needed = Number(state.value?.neededExp) || 0
  return needed > 0 ? Math.min(100, Math.max(0, Number(state.value.currentExp) / needed * 100)) : 100
})
const expHint = computed(() => {
  if (!state.value?.neededExp)
    return '牧场已满级'
  const remain = Number(state.value.neededExp) - Number(state.value.currentExp)
  return `距 Lv.${Number(state.value.level) + 1} 还差 ${formatCount(Math.max(0, remain))} 经验`
})

const currency = (id: number) => state.value?.currencies?.find((c: any) => Number(c.id) === id)
const assetTiles = computed(() => [1007, 1002, 1005, 1008].map(id => currency(id)).filter(Boolean))
const stockTiles = computed(() => {
  const buckets = BUCKETS.map(bucket => ({
    key: bucket.id,
    label: bucket.name,
    image: bucket.image,
    value: formatHours(state.value?.buckets?.find((b: any) => Number(b.id) === bucket.id)?.seconds ?? 0),
    hours: true,
  }))
  const dung = currency(7002)
  return [
    { key: 7001, label: '牧草', image: RANCH_IMAGE(7001), value: formatCount(state.value?.grass ?? 0), hours: false },
    ...(dung ? [{ key: 7002, label: dung.name, image: dung.image, value: formatCount(dung.count), hours: false }] : []),
    ...buckets,
  ]
})

const todo = computed(() => [
  { key: 'harvest', label: '可收获', icon: 'i-carbon-wheat text-amber-500', value: animals.value.filter(({ animal }) => animal.canHarvest).length + shelvesReady.value },
  { key: 'produce', label: '可生产', icon: 'i-carbon-circle-dash text-green-500', value: animals.value.filter(({ animal }) => animal.canProduce).length },
  { key: 'feed', label: '可喂养', icon: 'i-carbon-flash text-sky-500', value: animals.value.filter(({ animal }) => animal.canFeed).length },
  { key: 'clean', label: '待清理', icon: 'i-carbon-clean text-violet-400', value: hazards.value },
])

const todayOperations = computed(() => {
  const current = status.value
  if (String(current?.accountId || '') !== String(currentAccountId.value || '') || !current?.ranchOperations)
    return []
  const operations = current.ranchOperations
  return [
    { key: 'harvest', label: '收获', count: operations.harvest },
    { key: 'produce', label: '生产', count: operations.produce },
    { key: 'helpFarming', label: '帮忙清理', count: operations.helpFarming },
    { key: 'steal', label: '偷取货架', count: operations.steal },
  ]
})

/** 只看当前账号的状态快照，避免切换账号时读到上一个账号的巡查计划。 */
const liveStatus = computed(() => String(status.value?.accountId || '') === String(currentAccountId.value || '') ? status.value : null)
/** 牧场巡查间隔，来自状态里的 automation，不需要额外拉设置。 */
const ranchCheckMinutes = computed(() => Number(liveStatus.value?.automation?.ranch_check_minutes) || 0)
const ranchCheckMaxMinutes = computed(() => {
  const max = Number(liveStatus.value?.automation?.ranch_check_max_minutes) || 0
  return max > ranchCheckMinutes.value ? max : ranchCheckMinutes.value
})
const ranchCheckIntervalText = computed(() => ranchCheckMinutes.value
  ? (ranchCheckMaxMinutes.value > ranchCheckMinutes.value
      ? `每 ${ranchCheckMinutes.value}~${ranchCheckMaxMinutes.value} 分钟随机巡查一次`
      : `每 ${ranchCheckMinutes.value} 分钟巡查一次`)
  : '')

/**
 * 下次牧场巡查倒计时：服务端给剩余秒数，本地按秒递减。
 * null 表示本轮没有排期（服务端 nextCheckAt 为 Infinity），不要显示成 00:00:00。
 */
const nextRanchCheck = ref('--:--:--')
let localRanchRemainSec: number | null = 0
let ranchIdle = false
/** 服务端有没有上报过牧场排期字段。没上报（旧后端 / 字段缺失）不能显示成「待命中」，那是误导。 */
let ranchReported = false

function formatClock(seconds: number) {
  const total = Math.max(0, Math.floor(seconds))
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total % 3600 / 60))}:${pad(total % 60)}`
}

function renderRanchCountdown() {
  if (!isOnline.value) {
    nextRanchCheck.value = '账号未登录'
    return
  }
  if (!ranchReported) {
    nextRanchCheck.value = '--:--:--'
    return
  }
  if (localRanchRemainSec === null) {
    nextRanchCheck.value = ranchIdle ? '暂无待办' : '等待排期'
    return
  }
  // 归零只代表排期已到、正在等调度让路（低优先级轮次可能让路几秒）。
  // 显示 00:00:00 而不是「待巡查 / 巡查中」这类状态文字，避免看起来像卡住。
  nextRanchCheck.value = formatClock(localRanchRemainSec)
}

function tickRanchCountdown() {
  if (isOnline.value && localRanchRemainSec !== null && localRanchRemainSec > 0)
    localRanchRemainSec--
  renderRanchCountdown()
}

watch(() => status.value?.nextChecks, (nextChecks) => {
  // 字段缺失说明后端还是旧版本，此时显示占位而不是「待命中」。
  const raw = (nextChecks as any)?.ranchRemainSec
  ranchReported = !!nextChecks && raw !== undefined
  // null 表示本轮无排期；Number(null) 是 0，必须先挡掉，否则会被当成「剩余 0 秒」显示「待巡查」。
  const remainSec = raw === null || raw === undefined ? Number.NaN : Number(raw)
  localRanchRemainSec = Number.isFinite(remainSec) ? Math.max(0, Math.floor(remainSec)) : null
  ranchIdle = (nextChecks as any)?.ranchIdle === true
  renderRanchCountdown()
}, { immediate: true })

watch(isOnline, renderRanchCountdown)
useIntervalFn(tickRanchCountdown, 1000)

function facilityMeter(f: any) {
  if (f.state === 2)
    return { text: '待建造', percent: 0 }
  if (f.upgradeState)
    return { text: `升级中 · ${formatDuration(remainingSeconds(f.upgradeEndTime))}`, percent: 0 }
  if (f.ranch)
    return { text: `${f.ranch.count} / ${f.ranch.capacity}`, percent: f.ranch.capacity ? f.ranch.count / f.ranch.capacity * 100 : 0 }
  if (f.feed)
    return { text: `牧草 ${f.feed.count} / ${f.capacity}`, percent: f.capacity ? f.feed.count / f.capacity * 100 : 0 }
  return { text: `容量 ${f.capacity}`, percent: 0 }
}
</script>

<template>
  <div class="page-stack flex flex-col gap-5">
    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="在左侧选择账号后查看牧场" icon="i-carbon-user-avatar" />
    <RanchGate v-else @retry="refresh">
      <div class="overview-band">
        <div class="overview-grid">
          <!-- 账号：身份、在线状态与牧场等级 -->
          <section class="ov-card ov-account">
            <div class="ov-account__head">
              <div class="ov-avatar" :class="{ 'is-online': isOnline }">
                <img v-if="avatar && avatar !== failedAvatar" :key="avatar" :src="avatar" alt="" @error="failedAvatar = avatar">
                <span v-else class="i-carbon-user-avatar" />
                <i class="ov-avatar__dot" />
              </div>
              <div class="min-w-0 flex-1">
                <div class="ov-account__name-row">
                  <strong class="ov-account__name" :title="displayName">{{ displayName }}</strong>
                  <span class="ov-level">牧场 Lv.{{ state.level }}</span>
                </div>
                <div class="ov-presence">
                  <span class="ov-presence__state" :class="isOnline ? 'is-online' : 'is-offline'">{{ isOnline ? '在线' : '离线' }}</span>
                  <span class="ov-presence__item"><span class="i-carbon-pet-image-o" />饲养 {{ animals.length }} / {{ capacity }}</span>
                  <span v-if="platformLabel" class="ov-presence__item">{{ platformLabel }}</span>
                </div>
              </div>
              <NButton circle quaternary :loading="loading" title="刷新牧场" aria-label="刷新牧场" @click="refresh">
                <template #icon>
                  <span class="i-carbon-renew" />
                </template>
              </NButton>
            </div>

            <div class="ov-exp">
              <div class="ov-exp__labels">
                <span>牧场经验</span>
                <span class="ov-exp__value">
                  {{ formatCount(state.currentExp) }} / {{ state.neededExp ? formatCount(state.neededExp) : '—' }}
                  <b>{{ Math.floor(expPercent) }}%</b>
                </span>
              </div>
              <div class="ov-exp__track">
                <div class="ov-exp__bar" :style="{ width: `${expPercent}%` }" />
              </div>
            </div>

            <div class="ov-account__foot">
              <span>{{ expHint }}</span>
            </div>
          </section>

          <!-- 资产 -->
          <section class="ov-card">
            <h3 class="ov-card__title">
              资产
            </h3>
            <div class="ov-tiles">
              <div v-for="item in assetTiles" :key="item.id" class="ov-tile">
                <span class="ov-tile__label"><img class="ov-tile__img" :src="item.image" alt="">{{ item.name }}</span>
                <strong class="ov-tile__value" :title="formatCount(item.count)">{{ formatCount(item.count) }}</strong>
              </div>
            </div>
          </section>

          <!-- 库存：牧草、便便与罐头桶 -->
          <section class="ov-card">
            <h3 class="ov-card__title">
              牧场库存
            </h3>
            <div class="ov-tiles">
              <div v-for="item in stockTiles" :key="item.key" class="ov-tile">
                <span class="ov-tile__label"><img class="ov-tile__img" :src="item.image" alt="">{{ item.label }}</span>
                <strong class="ov-tile__value">{{ item.value }}</strong>
              </div>
            </div>
          </section>
        </div>

        <RanchCareerPanel v-if="state.career" :key="currentAccountId" :career="state.career" />
      </div>

      <div v-if="blocked" class="ranch-alert" role="status">
        <span class="i-carbon-warning-alt" aria-hidden="true" />
        <span>牧草不足，{{ blocked }} 只动物已暂停成长。</span>
        <BaseButton variant="text" size="sm" to="/ranch/personal?tab=facilities">
          去补充牧草
        </BaseButton>
      </div>

      <div class="flex flex-1 flex-col items-stretch gap-6 md:flex-row">
        <!-- 运行日志按账号记录，与农场概览共用 -->
        <RunLogCard />

        <div class="min-w-0 flex flex-col gap-6 md:w-1/4">
          <!-- 下次巡查：牧场是独立低频轮次，倒计时口径与农场概览一致 -->
          <section class="farm-card rounded-2xl p-5" aria-live="off">
            <h3 class="mb-4 flex items-center gap-2 text-lg font-display font-medium">
              <span class="i-carbon-time" aria-hidden="true" /> <span>下次巡查倒计时</span>
            </h3>
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2 text-gray-700 dark:text-gray-300">
                <span class="i-carbon-pet-image-o text-lg text-amber-500" aria-hidden="true" />
                <span>牧场</span>
              </div>
              <div class="text-lg tabular-nums font-bold">
                {{ nextRanchCheck }}
              </div>
            </div>
            <p v-if="ranchCheckIntervalText" class="mt-3 text-xs text-gray-500 dark:text-gray-400">
              {{ ranchCheckIntervalText }}，可在牧场自动化设置里调整
            </p>
          </section>

          <section v-if="todayOperations.length" class="farm-card rounded-2xl p-5">
            <h3 class="mb-3 flex items-center gap-2 text-lg font-display font-medium">
              <span class="i-carbon-chart-column" aria-hidden="true" />今日收益统计
            </h3>
            <dl class="grid grid-cols-2 gap-2">
              <div v-for="item in todayOperations" :key="item.key" class="ranch-todo" :class="{ 'is-zero': !item.count }">
                <dt class="text-xs text-gray-500 dark:text-gray-400">
                  {{ item.label }}
                </dt>
                <dd class="m-0 tabular-nums font-semibold">
                  {{ formatCount(item.count) }}
                </dd>
              </div>
            </dl>
          </section>

          <!-- 待处理 -->
          <section class="farm-card rounded-2xl p-5">
            <header class="ranch-card-head">
              <h3 class="flex items-center gap-2 text-lg font-display font-medium">
                <span class="i-carbon-task" /> <span>待处理</span>
              </h3>
              <BaseButton variant="text" size="sm" to="/ranch/personal">
                管理动物<span class="i-carbon-chevron-right" aria-hidden="true" />
              </BaseButton>
            </header>
            <div class="grid grid-cols-2 gap-2 2xl:gap-3">
              <div v-for="item in todo" :key="item.key" class="ranch-todo" :class="{ 'is-zero': !item.value }">
                <div class="flex items-center gap-2">
                  <span class="select-none text-base" :class="item.icon" />
                  <span class="text-xs text-gray-500">{{ item.label }}</span>
                </div>
                <b>{{ item.value }}</b>
              </div>
            </div>
          </section>

          <!-- 设施 -->
          <section class="farm-card rounded-2xl p-5">
            <h3 class="mb-4 flex items-center gap-2 text-lg font-display font-medium">
              <span class="i-carbon-building" /> <span>牧场设施</span>
            </h3>
            <div class="ranch-facilities">
              <div v-for="f in facilities" :key="f.id" class="ranch-facility" :class="{ 'is-pending': f.state === 2 }">
                <div class="ranch-facility__row">
                  <span class="ranch-facility__name">{{ f.name }}<small>Lv.{{ f.level }}</small></span>
                  <span class="ranch-facility__value">{{ facilityMeter(f).text }}</span>
                </div>
                <div class="ranch-facility__track" aria-hidden="true">
                  <i :style="{ width: `${Math.min(100, facilityMeter(f).percent)}%` }" />
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </RanchGate>
  </div>
</template>

<style scoped src="@/styles/overview.css"></style>

<style scoped>
.overview-band {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.ov-account__head > :deep(.n-button) {
  align-self: flex-start;
}

.ov-tile__img {
  width: 16px;
  height: 16px;
  flex: none;
  object-fit: contain;
}

.ranch-alert {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  padding: 10px 14px;
  border: 1px solid color-mix(in srgb, var(--ui-warning) 30%, transparent);
  border-radius: var(--ui-radius-control);
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
  font-size: 13px;
}

.ranch-alert > :last-child {
  margin-left: auto;
}

.ranch-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
}

.ranch-todo {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-radius: 12px;
  background: var(--ui-surface-soft);
  font-variant-numeric: tabular-nums;
}

.ranch-todo b {
  font-size: 15px;
}

.ranch-todo.is-zero {
  opacity: 0.6;
}

.ranch-facilities {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ranch-facility__row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
}

.ranch-facility__name {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  color: var(--ui-ink);
  font-weight: var(--fw-600);
}

.ranch-facility__name small {
  color: var(--ui-subtle);
  font-size: 11px;
  font-weight: var(--fw-500);
}

.ranch-facility__value {
  color: var(--ui-muted);
  font-size: 12px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.ranch-facility__track {
  height: 6px;
  margin-top: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--ui-surface-soft);
}

.ranch-facility__track i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #9fd17d, var(--ui-primary));
  transition: width 0.4s ease;
}

.ranch-facility.is-pending {
  opacity: 0.6;
}
</style>
