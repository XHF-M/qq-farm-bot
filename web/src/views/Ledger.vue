<script setup lang="ts">
import type { LedgerEntryLike, OperationEntryLike } from '@/utils/ledger-view.mjs'
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import api from '@/api'
import PageTabs from '@/components/PageTabs.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { resolveSpace } from '@/router/menu'
import { useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'
import {
  attributionSource,
  attributionSourceLabel,
  buildCurrencyQuery,
  buildExportPath,
  buildOperationQuery,
  bucketRows,
  currencyLabel,
  dayLabel,
  directionLabel,
  directionOf,
  entryBucket,
  entryLabel,
  formatLedgerAmount,
  formatLedgerTime,
  formatNumber,
  groupByDay,
  LEDGER_CURRENCIES,
  LEDGER_DAY_OPTIONS,
  matchesBucket,
  mergeEntries,
  nextCursorOf,
  operationDetailText,
  operationMetrics,
  operationOptionsFor,
  reasonOptionsFor,
  totalsOf,
} from '@/utils/ledger-view.mjs'

/**
 * 流水明细（F-56）：货币流水 / 农作物流水 / 牧场流水。
 *
 * 数据来自 F-44 的四条路由（`core/src/controllers/admin/account-routes.ts:547/566/594/620`）：
 * - `GET /api/currency-ledger` 游标分页，`summary[currency]` 里已经分好「经营 / 未归因」两桶；
 * - `GET /api/operation-ledger?scene=farm|ranch` 同一路由两本账；
 * - CSV 导出交给后端（已带 BOM 与公式注入转义），前端只发下载请求，不自己拼 CSV。
 *
 * 方向由 `delta` 符号推导（条目没有 direction 字段）：>0 收入、<0 支出、=0 无变动；
 * `delta=0` 是非因果条目（`core/src/services/currency-ledger.ts:316 isNonCausalTrace` 声明
 * 不产生四币变动），保留可见但不计入收支统计。
 */

type LedgerTab = 'currency' | 'farm' | 'ranch'

const PAGE_SIZE = 100

const route = useRoute()
const toast = useToastStore()
const accountStore = useAccountStore()
const { currentAccountId } = storeToRefs(accountStore)

const space = computed(() => resolveSpace(route.meta))
const activeTab = ref<LedgerTab>(space.value === 'ranch' ? 'ranch' : 'currency')

const days = ref<number>(7)
const currency = ref<string>('gold')
const reason = ref<string>('')
const keyword = ref<string>('')
const bucket = ref<'all' | 'operating' | 'unattributed'>('all')
const op = ref<string>('')
const scene = ref<'farm' | 'ranch'>('farm')

const loading = ref(false)
const exporting = ref(false)
const loadFailed = ref(false)

const currencyEntries = ref<LedgerEntryLike[]>([])
const currencySummary = ref<Record<string, any> | null>(null)
const currencyReasonOptions = ref<unknown[]>([])
const currencyMatched = ref(0)
const currencyTimeZone = ref('')
const currencyToday = ref('')
const currencyCursor = ref('')
const currencyCursorInvalid = ref(false)

const operationEntries = ref<OperationEntryLike[]>([])
const operationSummary = ref<Record<string, any> | null>(null)
const operationCursor = ref('')
const operationCursorInvalid = ref(false)
const operationTimeZone = ref('')
const operationToday = ref('')

/** 已发出的请求序号：切筛选后旧回包直接丢弃，避免慢请求盖掉新结果。 */
let requestToken = 0

const isCurrencyTab = computed(() => activeTab.value === 'currency')
const timeZone = computed(() => (isCurrencyTab.value ? currencyTimeZone.value : operationTimeZone.value))
const today = computed(() => (isCurrencyTab.value ? currencyToday.value : operationToday.value))

const dayOptions = LEDGER_DAY_OPTIONS.map(item => ({ label: `近 ${item.value} 天`, value: item.value }))

const currencyOptions = LEDGER_CURRENCIES.map(item => ({ label: item.label, value: item.value }))

const bucketOptions = [
  { label: '全部条目', value: 'all' },
  { label: '经营', value: 'operating' },
  { label: '未归因', value: 'unattributed' },
]

const reasonSelectOptions = computed(() => [
  { label: '全部原因', value: '' },
  ...reasonOptionsFor(currencyReasonOptions.value, currency.value),
])

const operationSelectOptions = computed(() => [
  { label: '全部动作', value: '' },
  ...operationOptionsFor(operationSummary.value),
])

/** 当前币种的汇总（`summary[currency]`），没数据时给零值。 */
const currentSummary = computed(() => {
  const summary = currencySummary.value
  const key = String(currency.value || '')
  const bucketData = summary && key ? summary[key] : null
  return {
    income: Number(bucketData?.income) || 0,
    expense: Number(bucketData?.expense) || 0,
    net: Number(bucketData?.net) || 0,
    count: Number(bucketData?.count) || 0,
  }
})

const splitRows = computed(() => bucketRows(currencySummary.value, currency.value))

const visibleEntries = computed(() => currencyEntries.value.filter(item => matchesBucket(item, bucket.value)))

const currencyGroups = computed(() => groupByDay(visibleEntries.value, today.value))
const visibleTotals = computed(() => totalsOf(visibleEntries.value))

const operationTotals = computed(() => {
  const total = operationSummary.value?.total
  return {
    times: Number(total?.times) || 0,
    exp: Number(total?.exp) || 0,
    income: Number(total?.income) || 0,
    expense: Number(total?.expense) || 0,
  }
})

const operationGroups = computed(() => {
  const groups = new Map<string, OperationEntryLike[]>()
  for (const entry of operationEntries.value) {
    const day = String(entry?.day || '')
    const list = groups.get(day)
    if (list)
      list.push(entry)
    else
      groups.set(day, [entry])
  }
  return [...groups.entries()].map(([day, entries]) => ({
    day,
    label: dayLabel(day, today.value),
    count: entries.length,
    entries,
  }))
})

const operationMeta = computed(() => {
  const meta = operationSummary.value || {}
  return {
    expLabel: String(meta.expLabel || '经验'),
    currencyName: String(meta.currency?.name || '金币'),
  }
})

const hasMore = computed(() => (isCurrencyTab.value ? !!currencyCursor.value : !!operationCursor.value))
const cursorInvalid = computed(() => (isCurrencyTab.value ? currencyCursorInvalid.value : operationCursorInvalid.value))
const isEmpty = computed(() => (isCurrencyTab.value ? visibleEntries.value.length === 0 : operationEntries.value.length === 0))
const listLoading = computed(() => loading.value && (isCurrencyTab.value ? currencyEntries.value.length === 0 : operationEntries.value.length === 0))
const hiddenByBucket = computed(() => isCurrencyTab.value && bucket.value !== 'all' && visibleEntries.value.length === 0 && currencyEntries.value.length > 0)

async function loadCurrency(reset: boolean) {
  const token = ++requestToken
  loading.value = true
  loadFailed.value = false
  if (reset) {
    currencyEntries.value = []
    currencyCursor.value = ''
    currencyCursorInvalid.value = false
  }
  try {
    const params: Record<string, string | number> = buildCurrencyQuery({
      days: days.value,
      currency: currency.value,
      reason: reason.value,
      keyword: String(keyword.value || '').trim(),
      limit: PAGE_SIZE,
    })
    if (!reset && currencyCursor.value)
      params.before = currencyCursor.value

    const res = await api.get('/api/currency-ledger', { params, skipErrorToast: true } as any)
    const data = res.data?.data || {}
    if (token !== requestToken)
      return
    currencyEntries.value = reset ? (data.entries || []) : mergeEntries(currencyEntries.value, data.entries || [])
    currencySummary.value = data.summary || null
    currencyReasonOptions.value = data.reasonOptions || []
    currencyMatched.value = Number(data.matched) || 0
    currencyTimeZone.value = String(data.timeZone || '')
    currencyToday.value = String(data.today || '')
    currencyCursor.value = nextCursorOf(data)
    currencyCursorInvalid.value = !!data.cursorInvalid
  }
  catch {
    if (token !== requestToken)
      return
    loadFailed.value = true
  }
  finally {
    if (token === requestToken)
      loading.value = false
  }
}

async function loadOperation(reset: boolean) {
  const token = ++requestToken
  loading.value = true
  loadFailed.value = false
  scene.value = activeTab.value === 'ranch' ? 'ranch' : 'farm'
  if (reset) {
    operationEntries.value = []
    operationCursor.value = ''
    operationCursorInvalid.value = false
  }
  try {
    const params: Record<string, string | number> = buildOperationQuery({
      scene: scene.value,
      days: days.value,
      op: op.value,
      limit: PAGE_SIZE,
    })
    if (!reset && operationCursor.value)
      params.before = operationCursor.value

    const res = await api.get('/api/operation-ledger', { params, skipErrorToast: true } as any)
    const data = res.data?.data || {}
    if (token !== requestToken)
      return
    operationEntries.value = reset ? (data.entries || []) : mergeOperation(operationEntries.value, data.entries || [])
    operationSummary.value = data.summary || null
    operationTimeZone.value = String(data.timeZone || '')
    operationToday.value = String(data.today || '')
    operationCursor.value = nextCursorOf(data)
    operationCursorInvalid.value = !!data.cursorInvalid
  }
  catch {
    if (token !== requestToken)
      return
    loadFailed.value = true
  }
  finally {
    if (token === requestToken)
      loading.value = false
  }
}

/** 操作流水分页合并（条目同样以 id 去重）。 */
function mergeOperation(prev: OperationEntryLike[], next: OperationEntryLike[]) {
  const seen = new Set(prev.map(item => String(item?.id ?? '')))
  const merged = [...prev]
  for (const entry of next) {
    const id = String(entry?.id ?? '')
    if (id && seen.has(id))
      continue
    seen.add(id)
    merged.push(entry)
  }
  return merged
}

function reload() {
  if (!currentAccountId.value)
    return
  if (isCurrencyTab.value)
    void loadCurrency(true)
  else
    void loadOperation(true)
}

function loadMore() {
  if (loading.value || !hasMore.value)
    return
  if (isCurrencyTab.value)
    void loadCurrency(false)
  else
    void loadOperation(false)
}

function resetFilters() {
  reason.value = ''
  keyword.value = ''
  bucket.value = 'all'
  op.value = ''
  reload()
}

async function exportCsv() {
  if (exporting.value)
    return
  exporting.value = true
  try {
    const path = isCurrencyTab.value
      ? buildExportPath('currency', { days: days.value, currency: currency.value, reason: reason.value, keyword: String(keyword.value || '').trim() })
      : buildExportPath('operation', { scene: scene.value, days: days.value, op: op.value })
    const res = await api.get(path, { responseType: 'blob', skipErrorToast: true, timeout: 60000 } as any)
    const blob = res.data instanceof Blob ? res.data : new Blob([res.data], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileNameFromHeader(res.headers?.['content-disposition']) || defaultFileName()
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
    toast.success('已开始下载 CSV')
  }
  catch (error: any) {
    if (error?.response?.data instanceof Blob) {
      // 导出接口出错时回的是 JSON，但响应类型是 blob，读出来才能给出真实原因
      try {
        const text = await error.response.data.text()
        const parsed = JSON.parse(text)
        toast.error(String(parsed?.error || parsed?.message || '导出失败'))
      }
      catch {
        toast.error('导出失败')
      }
    }
    else {
      toast.error('导出失败')
    }
  }
  finally {
    exporting.value = false
  }
}

function fileNameFromHeader(raw: unknown): string {
  const text = String(raw || '')
  const utf8 = text.match(/filename\*=UTF-8''([^;]+)/i)
  if (utf8?.[1])
    return decodeURIComponent(utf8[1])
  const plain = text.match(/filename="?([^";]+)"?/i)
  return plain?.[1] ? decodeURIComponent(plain[1]) : ''
}

function defaultFileName() {
  const label = isCurrencyTab.value
    ? `${currencyLabel(currency.value)}流水`
    : `${scene.value === 'ranch' ? '牧场' : '农作物'}流水`
  return `${label}-近${days.value}天.csv`
}

function refreshReasonOptions() {
  // 原因选项跟着 reasonOptions 走：换了币种后旧 reason 可能不存在，直接回落全部
  if (reason.value && !reasonSelectOptions.value.some(item => item.value === reason.value))
    reason.value = ''
}

watch([activeTab], ([tab]) => {
  bucket.value = 'all'
  if (tab === 'currency')
    void loadCurrency(true)
  else
    void loadOperation(true)
})

watch([days, currency], () => {
  refreshReasonOptions()
  reload()
})

watch([reason, op], () => reload())

watch(() => currentAccountId.value, () => reload())

onMounted(() => {
  if (isCurrencyTab.value)
    void loadCurrency(true)
  else
    void loadOperation(true)
})

function rowSource(entry: LedgerEntryLike) {
  const source = attributionSource(entry)
  return { key: source, label: attributionSourceLabel(source) }
}

function entryDirectionTone(entry: LedgerEntryLike) {
  const direction = directionOf(entry.delta)
  if (direction === 'in')
    return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
  if (direction === 'out')
    return 'bg-rose-50 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300'
  return 'bg-gray-100 text-gray-500 dark:bg-gray-700/60 dark:text-gray-300'
}

function entryAmountClass(entry: LedgerEntryLike) {
  const direction = directionOf(entry.delta)
  if (direction === 'in')
    return 'text-emerald-600 dark:text-emerald-400'
  if (direction === 'out')
    return 'text-rose-600 dark:text-rose-400'
  return 'text-gray-400'
}

function opMetrics(entry: OperationEntryLike) {
  return operationMetrics(entry)
}
</script>

<template>
  <div class="space-y-4">
    <PageTabs v-model:value="activeTab">
      <NTab name="currency">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-wallet" />货币流水</span>
      </NTab>
      <NTab name="farm">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-sprout" />农作物流水</span>
      </NTab>
      <NTab name="ranch">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-cow" />牧场流水</span>
      </NTab>
    </PageTabs>

    <div v-if="!currentAccountId" class="py-4">
      <EmptyState title="还没有选择账号" description="流水按账号存放，先在顶部选一个账号。" icon="i-carbon-user-profile" />
    </div>

    <template v-else>
      <!-- 筛选条 -->
      <div class="border farm-card border-gray-200 rounded-2xl bg-white p-3 shadow-md dark:border-gray-700 dark:bg-gray-800 sm:p-4">
        <div class="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div class="flex flex-1 flex-wrap items-end gap-3">
            <BaseSelect v-model="days" class="w-32" label="时间范围" :options="dayOptions" />
            <BaseSelect v-if="isCurrencyTab" v-model="currency" class="w-32" label="币种" :options="currencyOptions" />
            <BaseSelect
              v-if="isCurrencyTab"
              v-model="reason"
              class="w-56"
              label="归因原因"
              :options="reasonSelectOptions"
              placeholder="全部原因"
              filterable
            />
            <BaseSelect
              v-else
              v-model="op"
              class="w-48"
              label="动作"
              :options="operationSelectOptions"
              placeholder="全部动作"
            />
            <div v-if="isCurrencyTab" class="flex items-end gap-2">
              <BaseInput v-model="keyword" class="w-56" label="关键词" placeholder="搜索归因文案" clearable @keyup.enter="reload" />
              <BaseButton variant="secondary" size="sm" @click="reload">
                搜索
              </BaseButton>
            </div>
            <BaseButton variant="text" size="sm" @click="resetFilters">
              重置
            </BaseButton>
          </div>

          <div class="flex items-center gap-2">
            <BaseButton variant="secondary" size="sm" :loading="loading" @click="reload">
              <span class="i-carbon-renew" />
              刷新
            </BaseButton>
            <BaseButton variant="primary" size="sm" :loading="exporting" @click="exportCsv">
              <span class="i-carbon-download" />
              导出 CSV
            </BaseButton>
          </div>
        </div>

        <p class="mt-3 flex items-start gap-2 text-xs text-gray-500 dark:text-gray-400">
          <span class="i-carbon-information mt-0.5 shrink-0" />
          <span v-if="isCurrencyTab">
            汇总覆盖近 {{ days }} 天的全部 {{ currencyLabel(currency) }} 条目，不随原因/关键词收窄；导出走后端 CSV（最多 5 万行）。
          </span>
          <span v-else>
            这本账只记{{ scene === 'ranch' ? '牧场' : '农作物' }}动作，同一条记录不会进另一本账；汇总覆盖近 {{ days }} 天全部记录，不随动作筛选收窄。
          </span>
        </p>
      </div>

      <!-- 货币流水汇总 -->
      <div v-if="isCurrencyTab" class="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div class="border farm-card border-gray-200 rounded-2xl bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <div class="text-xs text-gray-500 dark:text-gray-400">收入</div>
          <div class="mt-1 truncate text-lg text-emerald-600 font-bold dark:text-emerald-400">
            +{{ formatNumber(currentSummary.income) }}
          </div>
        </div>
        <div class="border farm-card border-gray-200 rounded-2xl bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <div class="text-xs text-gray-500 dark:text-gray-400">支出</div>
          <div class="mt-1 truncate text-lg text-rose-600 font-bold dark:text-rose-400">
            -{{ formatNumber(currentSummary.expense) }}
          </div>
        </div>
        <div class="border farm-card border-gray-200 rounded-2xl bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <div class="text-xs text-gray-500 dark:text-gray-400">净变动</div>
          <div class="mt-1 truncate text-lg font-bold" :class="currentSummary.net >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'">
            {{ formatLedgerAmount(currentSummary.net) }}
          </div>
        </div>
        <div class="border farm-card border-gray-200 rounded-2xl bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <div class="text-xs text-gray-500 dark:text-gray-400">条目数</div>
          <div class="mt-1 truncate text-lg text-gray-800 font-bold dark:text-gray-100">
            {{ formatNumber(currentSummary.count) }}
          </div>
        </div>
      </div>

      <!-- 经营 / 未归因拆分 -->
      <div v-if="isCurrencyTab && splitRows.length" class="border farm-card border-gray-200 rounded-2xl bg-white p-3 shadow-md dark:border-gray-700 dark:bg-gray-800 sm:p-4">
        <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="i-carbon-split-screen text-base text-blue-500" />
            <span class="text-sm text-gray-800 font-semibold dark:text-gray-100">经营 / 未归因拆分</span>
          </div>
          <div class="flex items-center gap-1">
            <BaseButton
              v-for="item in bucketOptions"
              :key="item.value"
              :variant="bucket === item.value ? 'primary' : 'text'"
              size="sm"
              @click="bucket = item.value as typeof bucket"
            >
              {{ item.label }}
            </BaseButton>
          </div>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead>
              <tr class="text-xs text-gray-500 dark:text-gray-400">
                <th class="px-2 py-1.5 text-left font-medium">
                  分类
                </th>
                <th class="px-2 py-1.5 text-right font-medium">
                  收入
                </th>
                <th class="px-2 py-1.5 text-right font-medium">
                  支出
                </th>
                <th class="px-2 py-1.5 text-right font-medium">
                  净额
                </th>
                <th class="px-2 py-1.5 text-right font-medium">
                  条数
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in splitRows" :key="row.key" class="border-t border-gray-100 dark:border-gray-700">
                <td class="px-2 py-1.5">
                  <span class="inline-flex items-center gap-1.5">
                    <span
                      class="h-1.5 w-1.5 rounded-full"
                      :class="row.key === 'operating' ? 'bg-emerald-500' : 'bg-amber-500'"
                    />
                    {{ row.label }}
                  </span>
                </td>
                <td class="px-2 py-1.5 text-right text-emerald-600 dark:text-emerald-400">
                  +{{ formatNumber(row.income) }}
                </td>
                <td class="px-2 py-1.5 text-right text-rose-600 dark:text-rose-400">
                  -{{ formatNumber(row.expense) }}
                </td>
                <td class="px-2 py-1.5 text-right font-medium" :class="row.net >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'">
                  {{ formatLedgerAmount(row.net) }}
                </td>
                <td class="px-2 py-1.5 text-right text-gray-600 dark:text-gray-300">
                  {{ formatNumber(row.count) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
          未归因＝登录同步 / 服务端推送 / 余额刷新这类查不到对应请求的差额；方向为「无变动」的条目不计入收支。
        </p>
      </div>

      <!-- 操作流水汇总 -->
      <div v-if="!isCurrencyTab" class="border farm-card border-gray-200 rounded-2xl bg-white p-3 shadow-md dark:border-gray-700 dark:bg-gray-800 sm:p-4">
        <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div>
            <div class="text-xs text-gray-500 dark:text-gray-400">次数</div>
            <div class="mt-1 text-lg text-gray-800 font-bold dark:text-gray-100">
              {{ formatNumber(operationTotals.times) }}
            </div>
          </div>
          <div>
            <div class="text-xs text-gray-500 dark:text-gray-400">
              {{ operationMeta.expLabel }}
            </div>
            <div class="mt-1 text-lg text-purple-600 font-bold dark:text-purple-400">
              +{{ formatNumber(operationTotals.exp) }}
            </div>
          </div>
          <div>
            <div class="text-xs text-gray-500 dark:text-gray-400">
              {{ operationMeta.currencyName }}收入
            </div>
            <div class="mt-1 text-lg text-emerald-600 font-bold dark:text-emerald-400">
              +{{ formatNumber(operationTotals.income) }}
            </div>
          </div>
          <div>
            <div class="text-xs text-gray-500 dark:text-gray-400">
              {{ operationMeta.currencyName }}支出
            </div>
            <div class="mt-1 text-lg text-rose-600 font-bold dark:text-rose-400">
              -{{ formatNumber(operationTotals.expense) }}
            </div>
          </div>
        </div>

        <div v-if="operationSelectOptions.length > 1" class="mt-3 flex flex-wrap gap-1.5">
          <button
            v-for="item in operationSelectOptions.slice(1)"
            :key="item.value"
            type="button"
            class="rounded-full px-2.5 py-1 text-xs transition"
            :class="op === item.value
              ? 'bg-blue-500 text-white'
              : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'"
            @click="op = op === item.value ? '' : String(item.value)"
          >
            {{ item.label }}
          </button>
        </div>
      </div>

      <!-- 列表 -->
      <div class="border farm-card border-gray-200 rounded-2xl bg-white shadow-md dark:border-gray-700 dark:bg-gray-800">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-700/50">
          <div class="flex items-center gap-2 text-sm text-gray-700 font-medium dark:text-gray-200">
            <span class="i-carbon-list-boxes" />
            <span>{{ isCurrencyTab ? `${currencyLabel(currency)}流水` : `${scene === 'ranch' ? '牧场' : '农作物'}流水` }}</span>
          </div>
          <div class="text-xs text-gray-500 dark:text-gray-400">
            <span v-if="isCurrencyTab">
              已载入 {{ visibleEntries.length }} / {{ currencyMatched }} 条 · 收入 {{ formatNumber(visibleTotals.income) }} · 支出 {{ formatNumber(visibleTotals.expense) }}
            </span>
            <span v-else>
              已载入 {{ operationEntries.length }} 条 · 合计 {{ formatNumber(operationTotals.times) }} 次
            </span>
          </div>
        </div>

        <div v-if="listLoading" class="flex items-center justify-center gap-2 p-10 text-sm text-gray-500 dark:text-gray-400">
          <span class="i-carbon-circle-dash animate-spin" />
          正在加载流水…
        </div>

        <div v-else-if="loadFailed && isEmpty" class="p-3">
          <EmptyState title="加载失败" description="流水接口没有返回数据，稍后重试或检查后端是否在运行。" icon="i-carbon-warning-alt" tone="error" bare>
            <BaseButton variant="secondary" size="sm" @click="reload">
              重试
            </BaseButton>
          </EmptyState>
        </div>

        <div v-else-if="isEmpty" class="p-3">
          <EmptyState
            :title="hiddenByBucket ? '当前视图没有记录' : '这段时间没有流水'"
            :description="hiddenByBucket ? '切到「全部条目」看看，或者换一个视图。' : '换个时间范围，或者等账本累积一些动作后再来看。'"
            icon="i-carbon-receipt"
            bare
          />
        </div>

        <template v-else>
          <!-- 货币流水 -->
          <div v-if="isCurrencyTab" class="divide-y divide-gray-100 dark:divide-gray-700">
            <div v-for="group in currencyGroups" :key="group.day">
              <div class="flex items-center justify-between gap-2 bg-gray-50/80 px-3 py-1.5 text-xs dark:bg-gray-700/30">
                <span class="text-gray-600 font-medium dark:text-gray-300">{{ group.label }}</span>
                <span class="text-gray-500 dark:text-gray-400">
                  {{ group.count }} 条 · 收入 {{ formatNumber(group.income) }} · 支出 {{ formatNumber(group.expense) }}
                </span>
              </div>
              <div
                v-for="entry in group.entries"
                :key="String(entry.id || `${entry.ts}-${entry.reasonKey}`)"
                class="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:gap-3"
              >
                <div class="flex shrink-0 items-center gap-2 sm:w-56">
                  <span class="w-16 text-xs text-gray-500 tabular-nums dark:text-gray-400">
                    {{ formatLedgerTime(entry.ts, timeZone).slice(11) }}
                  </span>
                  <span class="rounded px-1.5 py-0.5 text-[11px] font-medium" :class="entryDirectionTone(entry)">
                    {{ directionLabel(directionOf(entry.delta)) }}
                  </span>
                  <span class="text-sm font-semibold tabular-nums" :class="entryAmountClass(entry)">
                    {{ formatLedgerAmount(entry.delta) }}
                  </span>
                </div>

                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="truncate text-sm text-gray-800 dark:text-gray-100">{{ entryLabel(entry) }}</span>
                    <span
                      class="shrink-0 rounded px-1.5 py-0.5 text-[11px]"
                      :class="rowSource(entry).key === 'auto'
                        ? 'bg-sky-50 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300'
                        : 'bg-violet-50 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300'"
                    >
                      {{ rowSource(entry).label }}
                    </span>
                    <span
                      v-if="entryBucket(entry) === 'unattributed'"
                      class="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
                    >
                      未归因
                    </span>
                  </div>
                  <div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-gray-500 dark:text-gray-400">
                    <span class="font-mono">{{ entry.reasonKey }}</span>
                    <span v-if="entry.method">· {{ entry.method }}</span>
                    <span v-if="entry.candidates?.length">· 备选 {{ entry.candidates.join('/') }}</span>
                  </div>
                </div>

                <div class="shrink-0 text-xs text-gray-500 tabular-nums dark:text-gray-400 sm:w-40 sm:text-right">
                  {{ formatNumber(entry.balanceBefore) }} → {{ formatNumber(entry.balanceAfter) }}
                </div>
              </div>
            </div>
          </div>

          <!-- 操作流水 -->
          <div v-else class="divide-y divide-gray-100 dark:divide-gray-700">
            <div v-for="group in operationGroups" :key="group.day">
              <div class="flex items-center justify-between gap-2 bg-gray-50/80 px-3 py-1.5 text-xs dark:bg-gray-700/30">
                <span class="text-gray-600 font-medium dark:text-gray-300">{{ group.label }}</span>
                <span class="text-gray-500 dark:text-gray-400">{{ group.count }} 次</span>
              </div>
              <div
                v-for="entry in group.entries"
                :key="String(entry.id || entry.ts)"
                class="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:gap-3"
              >
                <div class="flex shrink-0 items-center gap-2 sm:w-56">
                  <span class="w-16 text-xs text-gray-500 tabular-nums dark:text-gray-400">
                    {{ formatLedgerTime(entry.ts, timeZone).slice(11) }}
                  </span>
                  <span class="rounded bg-blue-50 px-1.5 py-0.5 text-[11px] text-blue-700 font-medium dark:bg-blue-900/40 dark:text-blue-300">
                    {{ entry.actionLabel || entry.label || entry.action || entry.op }}
                  </span>
                </div>

                <div class="min-w-0 flex-1">
                  <div class="truncate text-sm text-gray-800 dark:text-gray-100">
                    {{ operationDetailText(entry) || '—' }}
                  </div>
                  <div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-gray-500 dark:text-gray-400">
                    <span class="font-mono">{{ entry.op || entry.action }}</span>
                    <span v-if="entry.completed === false" class="text-amber-600 dark:text-amber-400">· 未完成</span>
                  </div>
                </div>

                <div class="flex shrink-0 items-center gap-3 text-xs tabular-nums sm:justify-end">
                  <span v-if="opMetrics(entry).exp" class="text-purple-600 dark:text-purple-400">
                    {{ operationMeta.expLabel }} +{{ formatNumber(opMetrics(entry).exp) }}
                  </span>
                  <span v-if="opMetrics(entry).income" class="text-emerald-600 dark:text-emerald-400">
                    +{{ formatNumber(opMetrics(entry).income) }}
                  </span>
                  <span v-if="opMetrics(entry).expense" class="text-rose-600 dark:text-rose-400">
                    -{{ formatNumber(opMetrics(entry).expense) }}
                  </span>
                  <span v-if="!opMetrics(entry).exp && !opMetrics(entry).income && !opMetrics(entry).expense" class="text-gray-400">
                    —
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div class="flex items-center justify-center gap-2 border-t border-gray-200 p-3 dark:border-gray-700">
            <BaseButton v-if="hasMore" variant="secondary" size="sm" :loading="loading" @click="loadMore">
              加载更早的流水
            </BaseButton>
            <span v-else class="text-xs text-gray-400">已经到底了</span>
            <span v-if="cursorInvalid" class="text-xs text-amber-600 dark:text-amber-400">
              · 分页游标失效，已从最新一页重来
            </span>
          </div>
        </template>
      </div>
    </template>
  </div>
</template>
