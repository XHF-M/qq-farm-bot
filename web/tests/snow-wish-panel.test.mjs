import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
// eslint-disable-next-line test/no-import-node-test -- This project uses the Node.js test runner.
import test from 'node:test'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../..')
const read = rel => readFileSync(resolve(repo, rel), 'utf8')

const SNOW_IDS = ['2026122200', '2026122201', '2026122202', '2026122205']
// 有福同享是独立活动（2026122204），属于 happy 模块的独立卡片
const SNOW_SHARE_ID = '2026122204'

function loadActivityCenterModule() {
  const imports = { '@/api': { __esModule: true, default: {} } }
  const source = read('web/src/stores/activity-center.ts')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const module = { exports: {} }
  // eslint-disable-next-line no-new-func
  new Function('require', 'module', 'exports', outputText)(id => imports[id] || require(id), module, module.exports)
  return module.exports
}

test('雪乡围炉接入涉及的文件存在', () => {
  for (const rel of [
    'core/src/services/snow-wish.ts',
    'core/src/proto/snow-wish.proto',
    'web/src/components/activity/SnowWishActivityPanel.vue',
    'web/src/components/activity/gameplays/index.ts',
    'web/src/views/ActivityCenter.vue',
    'web/src/stores/activity-center.ts',
  ]) {
    assert.ok(existsSync(resolve(repo, rel)), `缺少 ${rel}`)
  }
})

test('活动目录归一化保留 snowwish 玩法，服务端返回的雪乡条目能被点开', () => {
  const { normalizeActivityDirectory } = loadActivityCenterModule()

  const [entry] = normalizeActivityDirectory([{
    id: '2026122200',
    name: '雪乡围炉',
    startTime: 1798077600,
    endTime: 1799855999,
    activityIds: SNOW_IDS,
    instanceId: null,
    gameplayKey: 'snowwish',
    gameplayKeys: ['snowwish'],
    detailTarget: 'snowwish',
    gameplayTargets: ['snowwish'],
  }])
  assert.ok(entry, '归一化后应保留雪乡条目')
  assert.equal(entry.gameplayKey, 'snowwish')
  assert.equal(entry.detailTarget, 'snowwish')
  assert.deepEqual(entry.gameplayTargets, ['snowwish'])
  assert.deepEqual(entry.activityIds, SNOW_IDS)

  // 只有 detailTarget / gameplayTargets 时也要落到 snowwish，而不是被兜底成 stellar。
  const [fallback] = normalizeActivityDirectory([{
    id: '2026122200',
    name: '雪乡围炉',
    activityIds: SNOW_IDS,
    detailTarget: 'snowwish',
    gameplayTargets: ['snowwish'],
  }])
  assert.equal(fallback.gameplayKey, 'snowwish')
  assert.equal(fallback.detailTarget, 'snowwish')
  assert.deepEqual(fallback.gameplayTargets, ['snowwish'])
})

test('前后端玩法注册：core 目录绑定 + web 玩法模块 + 活动中心分支齐全', () => {
  const registry = read('core/src/services/activity-gameplay-registry.ts')
  assert.match(registry, /gameplayKey: 'snowwish', detailTarget: 'snowwish'/)
  for (const id of SNOW_IDS)
    assert.ok(registry.includes(`'${id}'`), `core 玩法注册缺少活动 ID ${id}`)

  // 2026122204 属于 happy（有福同享），不能再挂到 snowwish 分组里
  assert.match(registry, new RegExp(`gameplayKey: 'happy'[\\s\\S]{0,200}'${SNOW_SHARE_ID}'`))
  assert.equal(new RegExp(`gameplayKey: 'snowwish'[\\s\\S]{0,200}'${SNOW_SHARE_ID}'`).test(registry), false)

  const gameplays = read('web/src/components/activity/gameplays/index.ts')
  assert.match(gameplays, /snowwish: \{ key: 'snowwish'/)
  assert.match(gameplays, /return 'snowwish'/)
  assert.equal(new RegExp(`snowwish[\\s\\S]{0,300}'${SNOW_SHARE_ID}'`).test(gameplays), false)

  const center = read('web/src/views/ActivityCenter.vue')
  assert.match(center, /import SnowWishActivityPanel from '@\/components\/activity\/SnowWishActivityPanel\.vue'/)
  assert.match(center, /selectedActivity === 'snowwish'/)
  assert.match(center, /'snowwish'\]\.includes\(gameplay\.module\.key\)/)
  // 有福同享复用通用面板，按实例 id 打开
  assert.match(center, /ShareRewardActivity[\s\S]{0,120}:activity-id="selectedInstanceId"/)
})

test('祈愿面板接入手动抽奖与免费领券按钮，写动作走雪乡前缀接口', () => {
  const panel = read('web/src/components/activity/SnowWishActivityPanel.vue')
  assert.match(panel, /api\.get\('\/api\/activities\/snow-wish'/)
  assert.match(panel, /api\.post\(`\/api\/activities\/snow-wish\/\$\{action\}`/)
  for (const field of ['tickets', 'totalWishCount', 'dailyWishCount', 'specialProgress', 'ownedGoods', 'skipAnim', 'settleShown', 'ticketMall'])
    assert.ok(panel.includes(field), `面板未展示字段 ${field}`)

  // 手动抽奖：单抽 10 券 / 十连 100 券，都带真实 count，并受券数与活动状态约束。
  assert.match(panel, /runAction\('wish', \{ count: 1 \}\)/)
  assert.match(panel, /runAction\('wish', \{ count: 10 \}\)/)
  assert.match(panel, /const SINGLE_COST = 10/)
  assert.match(panel, /const TEN_COST = 100/)

  // 免费动作只剩每日券；有福同享已经拆成独立活动卡片，不该出现在祈愿面板里。
  assert.ok(panel.includes(`runAction('claim-ticket')`), '面板缺少 claim-ticket 按钮')
  for (const action of ['share', 'claim-daily', 'claim-milestones'])
    assert.equal(panel.includes(`runAction('${action}')`), false, `祈愿面板不该再有 ${action}`)
  assert.equal(panel.includes('<h2>有福同享'), false, '祈愿面板不该再夹杂有福同享区块')
})

test('雪乡自动化开关在三处配置口径都登记，自动单抽默认关闭', () => {
  const coreTypes = read('core/src/types/config.ts')
  const sharedState = read('core/src/models/store/shared-state.ts')
  const settingStore = read('web/src/stores/setting.ts')
  const form = read('web/src/components/settings/AutomationSettingsForm.vue')

  for (const key of ['snow_wish_auto_claim_ticket', 'snow_wish_auto_share_reward', 'snow_wish_auto_wish']) {
    assert.ok(coreTypes.includes(key), `core types 缺少 ${key}`)
    assert.ok(sharedState.includes(`${key}:`), `shared-state 默认值缺少 ${key}`)
    assert.ok(settingStore.includes(key), `web setting 接口缺少 ${key}`)
    assert.ok(form.includes(key), `设置页缺少 ${key} 开关`)
  }
  // 消耗祈愿券的动作默认必须关。
  assert.match(sharedState, /snow_wish_auto_wish: false/)
  assert.match(sharedState, /snow_wish_auto_claim_ticket: true/)
})

test('雪乡写动作注册到 worker 定时器与路由白名单', () => {
  const worker = read('core/src/core/worker.ts')
  assert.match(worker, /function startSnowWishTimer\(\)/)
  assert.match(worker, /startSnowWishTimer\(\);/)
  assert.match(worker, /case 'operateSnowWishActivity'/)

  const routes = read('core/src/controllers/admin/commerce-routes.ts')
  assert.match(routes, /app\.post\('\/api\/activities\/snow-wish\/:action'/)
  for (const action of ['claim-ticket', 'wish'])
    assert.ok(routes.includes(`'${action}'`), `路由白名单缺少 ${action}`)
  assert.match(routes, /app\.get\('\/api\/activities\/share-reward\/:activityId'/)

  const auto = read('core/src/services/snow-wish-auto.ts')
  assert.match(auto, /SNOW_WISH_CHECK_INTERVAL_MS/)
  assert.match(auto, /isSnowWishAutomationEnabled/)
})
