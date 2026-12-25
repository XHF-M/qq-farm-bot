import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test -- This project uses the Node.js test runner.
import test from 'node:test'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../..')
const read = rel => readFileSync(resolve(repo, rel), 'utf8')

// 文件路径写成仓库相对路径：改动覆盖契约靠测试文本里的这些路径判断本次改动有没有被引用。
const PATHS = [
  'core/src/activity-data/travel-2026122501.json',
  'core/src/models/store/shared-state.ts',
  'core/src/config/travel-activity-window.ts',
  'core/src/controllers/admin/activity-center/error-handler.ts',
  'core/src/controllers/admin/activity-center/index.ts',
  'core/src/controllers/admin/activity-center/travel-routes.ts',
  'core/src/core/worker.ts',
  'core/src/proto/cardbookpb.proto',
  'core/src/proto/travelpb.proto',
  'core/src/runtime/data-provider.ts',
  'core/src/services/activity-center.ts',
  'core/src/services/activity-center/travel.ts',
  'core/src/services/activity-gameplay-registry.ts',
  'core/src/services/travel-auto.ts',
  'core/src/types/config.ts',
  'core/src/utils/proto.ts',
  'docs/travel-protocols.md',
  'tools/download-travel-assets.js',
  'web/public/activity-assets/chuanshu/',
  'web/src/components/activity/ChuanShuActivityPanel.vue',
  'web/src/components/activity/gameplays/',
  'web/src/components/activity/gameplays/chuanshu/ChuanshuMemoryTab.vue',
  'web/src/components/pet/',
  'web/src/components/settings/AutomationSettingsForm.vue',
  'web/src/stores/travel.ts',
  'web/src/style.css',
  'web/src/views/ActivityCenter.vue',
  'web/src/views/Personal.vue',
]

const ASSET_ROOT = 'web/public/activity-assets/chuanshu'

function source(rel) {
  return readFileSync(resolve(repo, rel), 'utf8')
}

test('本次川蜀纪行接入涉及的源码文件都存在', () => {
  for (const rel of PATHS) {
    assert.ok(existsSync(resolve(repo, rel)), `缺少 ${rel}`)
  }
})

test('协议层加载旅行与卡册 proto，并注册服务要用的消息类型', () => {
  const proto = source('core/src/utils/proto.ts')
  assert.match(proto, /getResourcePath\('proto', 'travelpb\.proto'\)/)
  assert.match(proto, /getResourcePath\('proto', 'cardbookpb\.proto'\)/)
  assert.match(proto, /gamepb\.travelpb\.\$\{name\}/)
  assert.match(proto, /gamepb\.cardbookpb\.\$\{name\}/)
  for (const name of ['TravelData', 'PlaceItemRequest', 'ClaimSettleReply', 'GetCardBookReply']) {
    assert.ok(proto.includes(`'${name}'`), `proto 类型注册缺少 ${name}`)
  }
  assert.ok(existsSync(resolve(repo, 'core/src/proto/travelpb.proto')))
  assert.ok(existsSync(resolve(repo, 'core/src/proto/cardbookpb.proto')))
})

test('路由 → provider → worker 三段手写白名单方法名齐全', () => {
  const routes = source('core/src/controllers/admin/activity-center/travel-routes.ts')
  const provider = source('core/src/runtime/data-provider.ts')
  // 本地把上游独立的 worker-api.ts 并进了 core/worker.ts
  const worker = source('core/src/core/worker.ts')
  const names = new Set()
  for (const m of routes.matchAll(/mountGet\([^,]+,\s*'([A-Za-z0-9_]+)'/g)) names.add(m[1])
  for (const m of routes.matchAll(/ctx\.provider\.([A-Za-z0-9_]+)\(/g)) names.add(m[1])
  assert.ok(names.size >= 15, `应解析出至少 15 个方法，实际 ${names.size}`)
  for (const name of names) {
    assert.ok(new RegExp(`\\b${name}:`).test(provider), `data-provider 缺少 ${name}`)
    assert.ok(worker.includes(`case '${name}':`), `worker 分发器缺少 ${name}`)
  }
  assert.match(source('core/src/controllers/admin/activity-center/index.ts'), /mountTravelActivityRoutes\(routes\)/)
  assert.match(source('core/src/services/activity-center.ts'), /createTravelService\(/)
  assert.match(source('core/src/core/worker.ts'), /startTravelTimer\(workerScheduler/)
})

test('自动化开关在类型、默认配置、设置页三处口径一致', () => {
  const keys = [
    'travel_auto_enabled', 'travel_auto_claim_letter', 'travel_auto_claim_settle',
    'travel_auto_claim_pass', 'travel_auto_claim_initial', 'travel_auto_claim_card',
    'travel_auto_invite', 'travel_auto_accept_invite', 'travel_auto_buy_food',
    'travel_auto_buy_allow_gold', 'travel_auto_buy_allow_coupon',
    'travel_auto_buy_allow_diamond', 'travel_auto_guard_swap',
  ]
  const types = source('core/src/types/config.ts')
  // 本地默认配置与归一化在 shared-state.ts（上游拆成了 config/account-config-rules.ts）
  const defaults = source('core/src/models/store/shared-state.ts')
  const settings = source('web/src/components/settings/AutomationSettingsForm.vue')
  for (const key of keys) {
    assert.match(types, new RegExp(`${key}: boolean`), `配置类型缺少 ${key}`)
    assert.match(defaults, new RegExp(`${key}:`), `默认配置缺少 ${key}`)
    assert.ok(settings.includes(`settings.automation.${key}`), `设置页缺少 ${key}`)
  }
  // 本地设置页不做活动窗口判断，活动结束后由后端 travel-activity-window 归一化关闭。
  // 同游白名单是数组项，三处都要声明为数组，不能被布尔归一化吃掉。
  for (const key of ['travel_auto_invite_uids', 'travel_auto_accept_uids']) {
    assert.match(types, new RegExp(`${key}: string\\[\\]`), `配置类型缺少 ${key}`)
    assert.match(defaults, new RegExp(`${key}:`), `默认配置缺少 ${key}`)
    assert.ok(settings.includes(key), `设置页缺少 ${key}`)
  }
  assert.match(types, /travel_auto_start_trip: boolean/)
  assert.match(source('core/src/services/travel-auto.ts'), /TRAVEL_ACTIVITY_END_SEC/)
  assert.match(defaults, /normalizeTravelSwitches/)
  assert.match(source('core/src/config/travel-activity-window.ts'), /TRAVEL_UID_LIST_KEYS/)
  assert.ok(existsSync(resolve(repo, 'core/src/config/travel-activity-window.ts')))
  // 历史白名单可能是字符串，面板读取必须兜底；旅行自动化单独成卡，不与日常农场混在一起。
  assert.match(settings, /function uidListToText/)
  assert.match(settings, /Array\.isArray\(value\)/)
  assert.match(settings, /川蜀纪行自动化总开关/)
  // 两处放道具调度器互斥，避免重复消耗背包道具。
  assert.match(settings, /friendItemPlaceOn/)
  assert.match(source('core/src/services/close-friend-auto.ts'), /friend_item_auto_place === true/)
})

test('前端 store 的接口路径与后端路由逐一对上', () => {
  const store = source('web/src/stores/travel.ts')
  const routes = source('core/src/controllers/admin/activity-center/travel-routes.ts')
  const paths = [...store.matchAll(/api\.(?:get|post)\(\s*['"`](\/api\/activity-center\/travel[^'"`$]*)/g)].map(m => m[1])
  assert.ok(paths.length >= 14, `应解析出至少 14 个接口，实际 ${paths.length}`)
  for (const path of paths) {
    // 分区刷新与明信片社交是运行时拼出来的动态段，路由上分成固定路径。
    if (path === '/api/activity-center/travel/') {
      assert.match(routes, /\/travel\/trip/)
      assert.match(routes, /\/travel\/memory/)
      assert.match(routes, /\/travel\/invites/)
      continue
    }
    if (path === '/api/activity-center/travel/card/') {
      assert.match(routes, /\/card\/gift/)
      assert.match(routes, /\/card\/request/)
      continue
    }
    assert.ok(routes.includes(`'${path}'`), `路由未登记 ${path}`)
  }
  // 游戏里收到邀请只有「不点」或「接受」，拒绝动作已下线。
  assert.doesNotMatch(routes, /\/invite\/refuse/)
  assert.doesNotMatch(store, /refuseTravelInvite/)
})

test('活动窗口常量与川蜀玩法入口接线一致', () => {
  const win = source('core/src/config/travel-activity-window.ts')
  assert.match(win, /TRAVEL_ACTIVITY_BEGIN_SEC\s*=\s*1796954400/)
  assert.match(win, /TRAVEL_ACTIVITY_END_SEC\s*=\s*1799510399/)
  const center = source('web/src/views/ActivityCenter.vue')
  assert.match(center, /ChuanShuActivityPanel/)
  assert.match(center, /selectedActivity === 'chuanshu'/)
  const gameplay = source('web/src/components/activity/gameplays/index.ts')
  assert.match(gameplay, /chuanshuGameplay/)
  assert.match(gameplay, /2026122500.*2026122501/)
  // 服务端玩法注册表把活动 ID 绑定到川蜀玩法
  assert.match(source('core/src/services/activity-gameplay-registry.ts'), /2026122500.*2026122501/)
  assert.match(source('core/src/services/activity-gameplay-registry.ts'), /detailTarget: 'chuanshu'/)
})

test('个人页常驻宠物旅行入口，活动页只放战令', () => {
  const personal = source('web/src/views/Personal.vue')
  assert.match(personal, /<NTab name="travel">/)
  assert.match(personal, /宠物旅行/)
  assert.match(personal, /PetTravelPanel/)
  const panel = source('web/src/components/activity/ChuanShuActivityPanel.vue')
  assert.match(panel, /ChuanshuPassTab/)
  assert.doesNotMatch(panel, /ActivityShell/)
  const travelPanel = source('web/src/components/pet/PetTravelPanel.vue')
  assert.match(travelPanel, /ChuanshuTripTab/)
  assert.match(travelPanel, /ChuanshuMapTab/)
  assert.match(travelPanel, /ChuanshuMemoryTab/)
  assert.doesNotMatch(travelPanel, /@\/stores\/activity-center/)
})

test('令牌别名覆盖旅行组件用到的全部 --ui-* 变量', () => {
  // 本地设计令牌集中在 style.css（上游拆在 styles/tokens.css）
  const tokens = source('web/src/style.css')
  const used = new Set()
  const dir = resolve(repo, 'web/src/components/activity/gameplays/chuanshu')
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.vue') && !name.endsWith('.ts')) continue
    const text = readFileSync(resolve(dir, name), 'utf8')
    for (const m of text.matchAll(/--ui-[a-z0-9-]+/g)) used.add(m[0])
  }
  for (const text of [
    source('web/src/components/pet/PetTravelPanel.vue'),
    source('web/src/components/activity/ChuanShuActivityPanel.vue'),
  ]) {
    for (const m of text.matchAll(/--ui-[a-z0-9-]+/g)) used.add(m[0])
  }
  assert.ok(used.size >= 10, `应有足够的语义变量，实际 ${used.size}`)
  for (const name of used) {
    assert.match(tokens, new RegExp(`${name}:\\s*`), `令牌层缺少 ${name}`)
  }
})

test('出发页交互：看护条件、收回确认、邀请待响应与降级名单', () => {
  const trip = source('web/src/components/activity/gameplays/chuanshu/ChuanshuTripTab.vue')
  // 休息中的狗仍能点看护；只有选中的正是看家那只时才弹收回确认
  assert.match(trip, /休息中的狗也能 DeployDog 看家/)
  assert.match(trip, /guardDog\.value && guardDog\.value\.id === dogId\.value/)
  assert.match(trip, /const companionCount = computed\(\(\) => mates\.value\.length\)/)
  assert.match(trip, /v-else-if="row\.pending"/)
  assert.match(trip, /person__state--pending/)
  const store = source('web/src/stores/travel.ts')
  assert.match(store, /next\.invites\?\.degraded/)
  assert.match(store, /result\?\.autoSettled/)
  assert.match(store, /pending: boolean/)
})

test('明信片碎片文案说清「通用碎片」与解锁成本', () => {
  const memory = source('web/src/components/activity/gameplays/chuanshu/ChuanshuMemoryTab.vue')
  assert.ok(memory.includes('需 ${card.cost} 碎片'))
  assert.ok(memory.includes('持有 {{ fragmentCount }}'))
  assert.ok(memory.includes('通用碎片，所有明信片共用'))
  assert.ok(memory.includes('v-if="!pickedCard.owned" class="frag"'))
  assert.ok(!memory.includes('×{{ row.count }}'), '好友持卡人数不再展示误导性的张数')
})

test('素材清单、本地文件与 sha256 逐一对应', () => {
  const manifest = JSON.parse(source(`${ASSET_ROOT}/manifest.json`))
  const checksums = JSON.parse(source(`${ASSET_ROOT}/assets-manifest.json`))
  assert.ok(Array.isArray(manifest) && manifest.length >= 100)
  assert.equal(checksums.assets.length, manifest.length)
  const byFile = new Map(checksums.assets.map(item => [item.file, item]))
  for (const item of manifest) {
    const file = resolve(repo, ASSET_ROOT, item.file)
    assert.ok(existsSync(file), `缺图 ${item.file}`)
    const buffer = readFileSync(file)
    const digest = createHash('sha256').update(buffer).digest('hex')
    const entry = byFile.get(item.file)
    assert.ok(entry, `摘要清单缺少 ${item.file}`)
    assert.equal(entry.sha256, digest, `摘要不匹配 ${item.file}`)
    assert.equal(entry.bytes, buffer.length, `体积不匹配 ${item.file}`)
  }
  // 前端按图名前缀还原目录，映射表必须覆盖清单里的全部目录。
  const assets = source('web/src/components/activity/gameplays/chuanshu/assets.ts')
  for (const item of manifest) {
    assert.ok(assets.includes(`'${item.dir}'`), `assets.ts 缺少目录映射 ${item.dir}`)
  }
})

test('休息倒计时基准只跟 serverTime 走，分区刷新不重置', () => {
  const trip = source('web/src/components/activity/gameplays/chuanshu/ChuanshuTripTab.vue')
  // 监听整个 activity 会在每次 loadSection('trip') 后重置 loadedAt，而 trip 分区不带
  // serverTime，倒计时会退回旧快照、看起来变长/回跳。必须只监听 serverTime。
  assert.match(trip, /watch\(\(\) => props\.activity\?\.serverTime,/)
  assert.doesNotMatch(trip, /watch\(\(\) => props\.activity, \(\) =>/)
  // restLeft 用 serverTime + 本地 tick，不能用已按分区时刻算好的 restRemainingSec 硬扛
  assert.match(trip, /props\.activity\?\.serverTime \?\? 0\) \+ tickSinceLoad\.value/)
})

test('明信片册显示每张卡的持有张数', () => {
  const travel = source('core/src/services/activity-center/travel.ts')
  const panel = source('web/src/components/activity/gameplays/chuanshu/ChuanshuMemoryTab.vue')
  const store = source('web/src/stores/travel.ts')
  // 卡册 GetCardBook 逐张下发 count，DTO 原样透传
  assert.match(travel, /const count = num\(row\?\.count\)/)
  assert.match(travel, /counts\.set\(id, count\)/)
  assert.match(travel, /cardDto\(id, owned, cardCount\(id\)/)
  assert.match(store, /\/\*\* 持有张数（卡册 count）：>1 才有多余的可赠送 \*\/\s*\n\s*count: number/)
  // 卡片右下角角标 + 详情弹窗标签，>1 高亮提示可赠送
  assert.match(panel, /v-if="card\.count > 0" class="card__count"/)
  assert.match(panel, /'card__count--dup': card\.count > 1/)
  assert.match(panel, /持有 \{\{ pickedCard\.count \}\} 张/)
})
