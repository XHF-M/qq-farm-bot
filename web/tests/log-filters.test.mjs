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

function loadFilters() {
  const source = readFileSync(path.join(WEB, 'src/constants/log-filters.ts'), 'utf8')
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

function collectField(field) {
  const values = new Set()
  const re = new RegExp(`\\b${field}\\s*:\\s*['"]([^'"]+)['"]`, 'g')
  for (const f of collectTs(CORE_SRC)) {
    const text = readFileSync(f, 'utf8')
    for (const m of text.matchAll(re)) values.add(m[1])
  }
  return values
}

const codeEvents = collectField('event')
const codeModules = collectField('module')
const F = loadFilters()

test('LOG_EVENTS 与 core 源码实际发出的 event 全集严格一致（不再有查不到数据的假选项）', () => {
  const declared = new Set(F.LOG_EVENTS.filter(e => e.value).map(e => e.value))
  assert.ok(codeEvents.size > 90, `源码 event 应接近 101 种，实际 ${codeEvents.size}`)
  const missing = [...codeEvents].filter(v => !declared.has(v))
  const extra = [...declared].filter(v => !codeEvents.has(v))
  assert.deepEqual(missing, [], `前端漏列的真实 event: ${missing.join(', ')}`)
  assert.deepEqual(extra, [], `前端多列的假 event: ${extra.join(', ')}`)
})

test('EVENT_ALIASES 归一化目标全部指向真实 event', () => {
  for (const [alias, real] of Object.entries(F.EVENT_ALIASES)) {
    assert.ok(codeEvents.has(real), `${alias} -> ${real} 不是真实 event`)
    assert.equal(F.normalizeEventValue(alias), real)
  }
  assert.equal(F.normalizeEventValue('农场循环'), '农场循环')
})

test('SUBMODULE_EVENTS 白名单只用真实 event', () => {
  for (const [key, list] of Object.entries(F.SUBMODULE_EVENTS)) {
    assert.ok(list.length > 0, `${key} 不应为空`)
    for (const v of list) assert.ok(codeEvents.has(v), `${key} 含假 event: ${v}`)
  }
})

test('模块表覆盖源码全部真实 module（含 activity/close-friend/shop/dog）', () => {
  assert.ok(codeModules.size >= 12)
  const covered = new Set()
  for (const m of F.LOG_MODULES) for (const v of m.value.split(',')) if (v) covered.add(v)
  for (const v of Object.values(F.PARENT_MODULE_QUERY)) for (const m of v.split(',')) if (m) covered.add(m)
  const missing = [...codeModules].filter(v => !covered.has(v))
  assert.deepEqual(missing, [], `前端未覆盖的 module: ${missing.join(', ')}`)
  for (const m of codeModules) assert.ok(F.MODULE_LABELS[m], `${m} 缺少中文名`)
})

test('inferLogLevel 与后端同源：meta.level 优先，isWarn 次之，result 兜底', () => {
  assert.equal(F.inferLogLevel({ meta: { level: 'success', result: 'error' } }), 'success')
  assert.equal(F.inferLogLevel({ isWarn: true, meta: { result: 'ok' } }), 'warn')
  assert.equal(F.inferLogLevel({ meta: { result: 'skip' } }), 'warn')
  assert.equal(F.inferLogLevel({ meta: { result: 'error' } }), 'error')
  assert.equal(F.inferLogLevel({ meta: { result: 'success' } }), 'success')
  assert.equal(F.inferLogLevel({ tag: '错误', meta: {} }), 'error')
  assert.equal(F.inferLogLevel({ meta: { result: 'trigger_check' } }), 'info')
})

test('缓存上限提高，前端可拉取更多历史日志', () => {
  assert.equal(F.LOG_CACHE_LIMIT, 1000)
})
