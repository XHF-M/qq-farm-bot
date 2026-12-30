import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const WEB = fileURLToPath(new URL('..', import.meta.url))
const CORE_SRC = path.resolve(WEB, '../core/src')
const CJK_RE = /[\u3400-\u9FFF]/u

function loadTs(relPath) {
  const source = readFileSync(path.join(WEB, relPath), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const mod = { exports: {} }
  // eslint-disable-next-line no-new-func
  new Function('exports', 'require', 'module', outputText)(mod.exports, require, mod)
  return mod.exports
}

function collectTs(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name)
    if (statSync(p).isDirectory()) collectTs(p, out)
    else if (name.endsWith('.ts')) out.push(p)
  }
  return out
}

function collectCoreEvents() {
  const values = new Set()
  const re = /\bevent\s*:\s*['"]([^'"]+)['"]/g
  for (const f of collectTs(CORE_SRC)) {
    const text = readFileSync(f, 'utf8')
    for (const m of text.matchAll(re)) values.add(m[1])
  }
  return values
}

const RL = loadTs('src/utils/runtime-log.ts')
const LF = loadTs('src/constants/log-filters.ts')
const coreEvents = collectCoreEvents()

test('RUNTIME_EVENT_LABELS 只收英文事件 key，且每条都有不同于 key 的中文展示名', () => {
  const entries = Object.entries(RL.RUNTIME_EVENT_LABELS)
  assert.ok(entries.length >= 30, `英文事件至少 30 个，实际 ${entries.length}`)
  for (const [key, label] of entries) {
    assert.equal(typeof label, 'string')
    assert.ok(label.trim().length > 0, `${key} 缺中文名`)
    assert.ok(CJK_RE.test(label), `${key} 的展示名不含中文: ${label}`)
    assert.notEqual(label, key, `${key} 的展示名不能等于英文 key`)
    assert.ok(!CJK_RE.test(key), `${key} 应是英文 key，中文事件不需要进映射表`)
  }
})

test('映射表覆盖 core 源码实际发出的每一个英文 event（新加英文事件必须补中文名）', () => {
  const englishEvents = [...coreEvents].filter(v => !CJK_RE.test(v))
  assert.ok(englishEvents.length >= 30, `英文事件应不少于 30 个，实际 ${englishEvents.length}`)
  const missing = englishEvents.filter(v => !RL.RUNTIME_EVENT_LABELS[v])
  assert.deepEqual(missing, [], `映射表漏掉的英文事件: ${missing.join(', ')}`)
  const dead = Object.keys(RL.RUNTIME_EVENT_LABELS).filter(v => !coreEvents.has(v))
  assert.deepEqual(dead, [], `映射表里的死条目（core 不再发出）: ${dead.join(', ')}`)
})

test('映射表与 log-filters 静态表同名键的中文名一致（两处不允许漂移）', () => {
  const map = LF.buildEventLabelMap()
  for (const [key, label] of Object.entries(RL.RUNTIME_EVENT_LABELS)) {
    assert.equal(map[key], label, `${key} 在两处标签不一致: 静态表=${map[key]} 映射表=${label}`)
  }
})

test('formatRuntimeEventLabel：extraMap 中文优先 > 映射表 > 原 key', () => {
  assert.equal(RL.formatRuntimeEventLabel('restaurant_decode_degraded'), '餐厅场景解码降级')
  assert.equal(RL.formatRuntimeEventLabel('restaurant_decode_degraded', { restaurant_decode_degraded: '自定义中文' }), '自定义中文')
  assert.equal(RL.formatRuntimeEventLabel('unknown_event', { unknown_event: '未知事件' }), '未知事件')
  assert.equal(RL.formatRuntimeEventLabel('unknown_event'), 'unknown_event')
  // extraMap 里是英文兜底值时不算标签，继续走映射表
  assert.equal(RL.formatRuntimeEventLabel('restaurant_read', { restaurant_read: 'restaurant_read' }), '餐厅读取')
  assert.equal(RL.formatRuntimeEventLabel(''), '')
  assert.equal(RL.formatRuntimeEventLabel(undefined), '')
})

test('displayRuntimeEventLabel：未收录的英文 key 返回空串，不把英文露到界面上；中文事件原样显示', () => {
  assert.equal(RL.displayRuntimeEventLabel('restaurant_task_scan'), '餐厅任务扫描')
  assert.equal(RL.displayRuntimeEventLabel('unknown_event'), '')
  assert.equal(RL.displayRuntimeEventLabel('餐厅自动'), '餐厅自动')
  assert.equal(RL.displayRuntimeEventLabel('unknown_event', { unknown_event: '未知事件' }), '未知事件')
  assert.equal(RL.displayRuntimeEventLabel(''), '')
})

test('hasCjkText 判定', () => {
  assert.equal(RL.hasCjkText('餐厅读取'), true)
  assert.equal(RL.hasCjkText('restaurant_read'), false)
  assert.equal(RL.hasCjkText(''), false)
  assert.equal(RL.hasCjkText(undefined), false)
})

test('RunLogPanel 契约：facets 补出来的事件走映射表取中文，事件行也用同一张表', () => {
  const source = readFileSync(path.join(WEB, 'src/components/RunLogPanel.vue'), 'utf8')
  assert.match(source, /import\s*\{[^}]*displayRuntimeEventLabel[^}]*\}\s*from\s*'@\/utils\/runtime-log'/)
  assert.match(source, /function mergeFacets\(base: LogFilterOption\[\], facets: any\[\], labelMap: Record<string, string> = \{\}\)/)
  // 只有带中文的 facet label 才算可信标签，英文 key 不直接当下拉选项文字
  assert.match(source, /hasCjkText\(f\?\.label\)\s*\?\s*String\(f\.label\)\s*:\s*''/)
  assert.match(source, /mergeFacets\(LOG_EVENTS,\s*logFacets\.value\?\.events,\s*eventLabelMap\.value\)/)
  assert.match(source, /return displayRuntimeEventLabel\(event, eventLabelMap\.value\)/)
  // events 必须在 eventLabelMap 之后定义，否则 computed 初始化会先用到未定义的映射表
  assert.ok(source.indexOf('const eventLabelMap = computed') < source.indexOf('const events = computed'))
})
