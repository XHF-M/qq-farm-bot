/** 面板流水（F-56）：方向/金额/拆分/分页的纯函数，数据来自四条 /api/*-ledger 路由。 */

export interface LedgerCurrencyOption {
  value: string
  label: string
}

export interface LedgerBucketOption {
  value: 'operating' | 'unattributed' | 'all'
  label: string
}

export interface LedgerDayOption {
  value: number
  label: string
}

export interface LedgerKindOption {
  value: 'currency' | 'operation'
  label: string
}

export interface LedgerSelectOption {
  value: string
  label: string
}

export interface LedgerEntryLike {
  id?: string
  ts?: number
  currency?: string
  delta?: number
  balanceBefore?: number
  balanceAfter?: number
  reasonKey?: string
  reason?: string
  summaryLabel?: string
  method?: string
  candidates?: string[]
  day?: string
}

export interface OperationEntryLike {
  id?: string
  ts?: number
  op?: string
  action?: string
  actionLabel?: string
  day?: string
  metrics?: { exp?: number, income?: number, expense?: number }
  extras?: Record<string, unknown>
  [key: string]: unknown
}

export interface DayGroup<T = LedgerEntryLike> {
  day: string
  label: string
  income: number
  expense: number
  net: number
  count: number
  entries: T[]
}

export interface LedgerTotals {
  income: number
  expense: number
  net: number
  count: number
}

export interface BucketRow extends LedgerTotals {
  key: 'operating' | 'unattributed'
  label: string
}

export interface LedgerFanout {
  days?: number
  currency?: string
  reason?: string
  keyword?: string
  limit?: number
  before?: string
  scene?: string
  op?: string
}

export type LedgerDirection = 'in' | 'out' | 'none'
export type LedgerSource = 'auto' | 'manual'
export type LedgerBucketKey = 'operating' | 'unattributed'

export const LEDGER_CURRENCIES: readonly LedgerCurrencyOption[]
export const UNATTRIBUTED_REASON_KEYS: readonly string[]
export const LEDGER_BUCKETS: readonly LedgerBucketOption[]
export const LEDGER_DAY_OPTIONS: readonly LedgerDayOption[]
export const LEDGER_LEDGER_KINDS: readonly LedgerKindOption[]

export function currencyLabel(currency: unknown): string
export function formatNumber(value: unknown): string
export function directionOf(delta: unknown): LedgerDirection
export function directionLabel(direction: LedgerDirection | string): string
export function formatLedgerAmount(delta: unknown): string
export function isUnattributedEntry(entry: LedgerEntryLike | null | undefined): boolean
export function entryBucket(entry: LedgerEntryLike | null | undefined): LedgerBucketKey
export function matchesBucket(entry: LedgerEntryLike | null | undefined, bucket?: string): boolean
export function attributionSource(entry: LedgerEntryLike | null | undefined): LedgerSource
export function attributionSourceLabel(source: LedgerSource | string): string
export function entryLabel(entry: LedgerEntryLike | null | undefined): string
export function formatLedgerTime(ts: unknown, timeZone?: string): string
export function formatLedgerClock(ts: unknown, timeZone?: string): string
export function dayLabel(day: unknown, today?: string): string
export function groupByDay(entries?: LedgerEntryLike[] | null, today?: string): DayGroup<LedgerEntryLike>[]
export function totalsOf(entries?: LedgerEntryLike[] | null): LedgerTotals
export function buildCurrencyQuery(state?: LedgerFanout): Record<string, string | number>
export function buildOperationQuery(state?: LedgerFanout): Record<string, string | number>
export function buildExportPath(kind: 'currency' | 'operation', state?: LedgerFanout): string
export function nextCursorOf(data: { hasMore?: boolean, nextCursor?: string } | null | undefined): string
export function cursorInvalid(data: unknown): boolean
export function mergeEntries(prev?: LedgerEntryLike[] | null, next?: LedgerEntryLike[] | null): LedgerEntryLike[]
export function bucketRows(summary: Record<string, any> | null | undefined, currency: string): BucketRow[]
export function reasonOptionsFor(reasonOptions: unknown[] | null | undefined, currency?: string): LedgerSelectOption[]
export function operationOptionsFor(summary: Record<string, any> | null | undefined): LedgerSelectOption[]
export function operationMetrics(entry: OperationEntryLike | null | undefined): { exp: number, income: number, expense: number }
export function operationDetailText(entry: OperationEntryLike | null | undefined): string
