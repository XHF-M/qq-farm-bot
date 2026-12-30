/**
 * 概览页 · 真实 Dashboard 渲染预览（本地截图 / 断点自检用）。
 *
 * 挂的是真组件 Dashboard.vue，只把 axios adapter 换成内存快照，数字取自
 * docs/overview-redesign/DESIGN-SPEC.md §3 的样例口径（青禾 Lv.37），
 * 便于和 shots/overview-1440.png 逐项对照。
 *
 *   ?state=online|offline   在线 / 未登录空态（默认 online）
 *   ?dark=1                 暗色
 *   ?w=1128                 内容列宽（1440 − 侧栏 − 内边距），测断点时改成 976 / 1100 / 390
 *   ?nologs=1               不灌日志（验空态）
 *
 * 自检结果写在 document.title 的 JSON 里（headless 下可读，模型看不了图时的可读证据）。
 */
import { createPinia, setActivePinia } from 'pinia'
import { createApp, h } from 'vue'
import '@unocss/reset/tailwind.css'
import 'virtual:uno.css'
import './style.css'
import api from '@/api'
import Dashboard from '@/views/Dashboard.vue'
import { useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'

const qs = new URLSearchParams(location.search)
const state = qs.get('state') === 'offline' ? 'offline' : 'online'
if (qs.get('dark') === '1')
  document.documentElement.classList.add('dark')
const now = Date.now()
const ACCOUNT = {
  id: '1',
  name: 'fh_hf',
  nick: '青禾',
  platform: 'qq',
  running: state === 'online',
  avatar: '',
  autoStart: true,
}

const STATUS = {
  accountId: '1',
  connection: { connected: state === 'online' },
  status: {
    name: '青禾',
    level: 37,
    gold: 1284600,
    coupon: 960,
    goldBean: 412800,
    avatarUrl: '',
  },
  levelProgress: { current: 128460, needed: 210000 },
  sessionGoldGained: 3200,
  sessionCouponGained: 40,
  sessionExpGained: 1240,
  uptime: 9675,
  sessionElapsedSeconds: 9675,
  operations: {
    harvest: 248,
    farming: 36,
    fertilize: 24,
    plant: 42,
    steal: 17,
    helpFarming: 22,
    taskClaim: 5,
    sell: 12,
    upgrade: 1,
  },
  nextChecks: {
    farmRemainSec: 261,
    farmTotalSec: 300,
    helpRemainSec: 668,
    helpTotalSec: 900,
    stealRemainSec: 668,
    stealTotalSec: 900,
    farmQuiet: false,
    friendQuiet: false,
  },
  levelForecast: {
    source: 'planted',
    generatedAt: now,
    estimatedAt: now + 3.4 * 3600 * 1000,
    plotCount: 24,
    scheduledExp: 25780,
    automatic: true,
  },
}

const BAG = {
  ok: true,
  data: {
    items: [],
    originalItems: [],
    systemItems: [
      { id: 1011, name: '普通化肥', count: 45000, hoursText: '12.5小时' },
      { id: 1012, name: '有机化肥', count: 15120, hoursText: '4.2小时' },
      { id: 3001, name: '普通收藏点', count: 128 },
      { id: 3002, name: '典藏收藏点', count: 9 },
    ],
  },
}

const LOGS = [
  { tag: '农场', msg: '巡查完成：12 块地，3 块可收，2 块缺水', meta: { module: 'farm', event: 'farm_patrol' } },
  { tag: '农场', msg: '收获 白萝卜 ×24，经验 +168，金币 +432', meta: { module: 'farm', event: 'farm_harvest' } },
  { tag: '农场', msg: '播种 白萝卜 ×24，消耗种子 24', meta: { module: 'farm', event: 'farm_plant' } },
  { tag: '农场', msg: '施肥 普通化肥 ×6，剩余 12.5h', meta: { module: 'farm', event: 'farm_fertilize' } },
  { tag: '好友', msg: '帮 阿禾 务农 6 块地，经验 +42', meta: { module: 'friend', event: 'friend_help' } },
  { tag: '好友', msg: '偷菜 橘子汽水 家 草莓 ×8', meta: { module: 'friend', event: 'friend_steal' } },
  { tag: '任务', msg: '领取「每日收获」奖励，金币 +200', meta: { module: 'task', event: 'task_claim' } },
  { tag: '农场', msg: '出售 白萝卜 ×48，金币 +1,152', meta: { module: 'farm', event: 'farm_sell' } },
  { tag: '好友', msg: '巡查 12 位好友，可互动 4 位', meta: { module: 'friend', event: 'friend_patrol' } },
  { tag: '农场', msg: '本轮巡查开始，下次间隔 5 分钟', meta: { module: 'farm', event: 'farm_cycle' } },
].map((l, i) => ({
  ...l,
  ts: now - i * 61000,
  time: new Date(now - i * 61000).toISOString().replace('T', ' ').slice(0, 19),
}))

api.defaults.adapter = async (config: any) => {
  const url = String(config.url || '')
  const body = (() => {
    if (url.includes('/api/accounts'))
      return { ok: true, data: { accounts: [ACCOUNT] } }
    if (url.includes('/api/status'))
      return { ok: true, data: STATUS }
    if (url.includes('/api/bag'))
      return BAG
    if (url.includes('/api/diamond'))
      return { ok: true, data: { diamond: 320 } }
    if (url.includes('/api/lands'))
      return { ok: true, data: { lands: [], summary: {}, socialEvents: [], career: null } }
    if (url.includes('/api/logs/facets'))
      return { ok: true, data: { modules: [], events: [], levels: [] } }
    if (url.includes('/api/logs')) {
      // 按 module 参数过滤，和真实后端一致，方便自检三个页签
      const modules = String(config?.params?.module || '').split(',').map((s: string) => s.trim()).filter(Boolean)
      const logs = modules.length ? LOGS.filter((l: any) => modules.includes(l.meta?.module)) : LOGS
      // 后端 /api/logs 的契约是 data 直接是数组
      return { ok: true, data: logs }
    }
    return { ok: true, data: {} }
  })()
  return { data: body, status: 200, statusText: 'OK', headers: {}, config }
}

const pinia = createPinia()
setActivePinia(pinia)
localStorage.setItem('current_account_id', '1')

const app = createApp({
  render: () => h('div', { class: 'preview-shell', style: `width:${Number(qs.get('w')) || 1108}px;margin:0 auto` }, [h(Dashboard)]),
})
app.use(pinia)
app.mount('#app')

const statusStore = useStatusStore()
const accountStore = useAccountStore()
accountStore.accounts = [ACCOUNT as any]
accountStore.currentAccountId = '1'
if (state === 'online') {
  statusStore.status = STATUS
  statusStore.statusReceivedAtMono = performance.now()
  statusStore.realtimeConnected = true
  if (qs.get('nologs') !== '1')
    statusStore.logs = LOGS
}

/** 自检：把卡片几何、溢出、字号写进 title，headless 下可读。 */
function probe() {
  const rect = (sel: string) => {
    const el = document.querySelector(sel) as HTMLElement | null
    if (!el)
      return null
    const r = el.getBoundingClientRect()
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), sw: el.scrollWidth, cw: el.clientWidth }
  }
  const cells = Array.from(document.querySelectorAll('.ov-stat')) as HTMLElement[]
  const rowHeights = Array.from(document.querySelectorAll('.ov-ledger__row, .ov-log-row, .log-row')) as HTMLElement[]
  const overflow = Array.from(document.querySelectorAll('.ov-card, .ov-card *')) as HTMLElement[]
  const spilled = overflow.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => `${el.className}`.slice(0, 40)).slice(0, 6)
  document.title = JSON.stringify({
    state,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    pageH: (document.querySelector('.ov-page') as HTMLElement)?.scrollHeight || 0,
    account: rect('.ov-account'),
    ledger: rect('.ov-ledger'),
    next: rect('.ov-next'),
    stats: rect('.ov-stats'),
    logs: rect('.ov-logs'),
    statCells: cells.length,
    statCellW: cells[0] ? Math.round(cells[0].getBoundingClientRect().width) : 0,
    ledgerRowH: rowHeights[0] ? Math.round(rowHeights[0].getBoundingClientRect().height) : 0,
    logRowH: (() => {
      const row = document.querySelector('.log-row') as HTMLElement | null
      return row ? Math.round(row.getBoundingClientRect().height) : 0
    })(),
    pageScrollX: document.documentElement.scrollWidth - window.innerWidth,
    activeTab: (document.querySelector('.ov-logs__tab.is-active')?.textContent || '').trim(),
    logRows: document.querySelectorAll('.log-row').length,
    logTags: Array.from(new Set(Array.from(document.querySelectorAll('.log-row__tag')).map(el => (el.textContent || '').trim()))),
    logBody: (() => {
      const el = document.querySelector('.log-row__body') as HTMLElement | null
      if (!el)
        return null
      const cs = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      return { ws: cs.whiteSpace, of: cs.overflow, h: Math.round(r.height), w: Math.round(r.width), sh: el.scrollWidth }
    })(),
    logRowCss: (() => {
      const el = document.querySelector('.log-row') as HTMLElement | null
      if (!el)
        return null
      const cs = getComputedStyle(el)
      return { cols: cs.gridTemplateColumns, pad: cs.padding, h: Math.round(el.getBoundingClientRect().height) }
    })(),
    spilled,
    textBad: /undefined|NaN/.test(document.body.innerText || ''),
  })
}
// ?tab=farm|friend|all：点一下页签再自检，验证三段页签真的换数据
const wantedSign = (qs.get('tab') || '').trim()
setTimeout(async () => {
  if (wantedSign) {
    const btn = Array.from(document.querySelectorAll('.ov-logs__tab')).find(el => (el.textContent || '').trim() === wantedSign) as HTMLElement | undefined
    btn?.click()
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  probe()
}, 700)
