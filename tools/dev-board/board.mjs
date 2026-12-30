#!/usr/bin/env node
/**
 * dev-board：多 Bot 并行开发的任务板与冲突检查。
 *
 * 用法（在仓库根目录，Node 22）：
 *   node tools/dev-board/board.mjs list
 *   node tools/dev-board/board.mjs check
 *   node tools/dev-board/board.mjs claim F-01 --by 玩法后端
 *   node tools/dev-board/board.mjs done  F-01 [--note "..."]
 *   node tools/dev-board/board.mjs board
 *
 * 唯一事实来源是 docs/dev-board/tasks.json；BOARD.md 是生成物。
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../..')
const TASKS_FILE = path.join(ROOT, 'docs/dev-board/tasks.json')
const BOARD_FILE = path.join(ROOT, 'docs/dev-board/BOARD.md')
const LOCK_DIR = path.join(ROOT, 'docs/dev-board/.lock')
const ACTIVE = new Set(['doing', 'review'])

function readTasks() {
  return JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8'))
}

function writeTasks(data) {
  fs.writeFileSync(TASKS_FILE, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
}

/** 极简互斥锁：mkdir 是原子操作，避免两个 Bot 同时写 tasks.json。 */
async function withLock(fn) {
  for (let i = 0; i < 100; i++) {
    try {
      fs.mkdirSync(LOCK_DIR)
      break
    }
    catch (err) {
      if (err.code !== 'EEXIST')
        throw err
      if (i === 99)
        throw new Error(`任务板被占用（${LOCK_DIR}），稍后重试或手动删除`)
      await new Promise(r => setTimeout(r, 100))
    }
  }
  try {
    return fn()
  }
  finally {
    fs.rmSync(LOCK_DIR, { recursive: true, force: true })
  }
}

function globToRegExp(glob) {
  const body = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '\u0000')
    .replace(/\*\*/g, '\u0001')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000/g, '(?:.*/)?')
    .replace(/\u0001/g, '.*')
  return new RegExp(`^${body}$`)
}

/** 两个 glob 是否可能命中同一个文件：目录前缀互换包含即视为重叠。 */
function scopeOverlap(a, b) {
  // 只把「目录级前缀」用于前缀比较；`*.miora` 这种根目录通配前缀为空，退回正则互测。
  const norm = (g) => {
    const head = g.replace(/\*.*$/, '')
    if (!head || !head.includes('/'))
      return ''
    return head.endsWith('/') ? head : `${head}/`
  }
  const ra = globToRegExp(a)
  const rb = globToRegExp(b)
  if (ra.test(b.replace(/\*.*$/, 'x')) || rb.test(a.replace(/\*.*$/, 'x')))
    return true
  const na = norm(a)
  const nb = norm(b)
  if (!na || !nb)
    return false
  return na.startsWith(nb) || nb.startsWith(na)
}

function laneCovers(laneScope, scope) {
  return laneScope.some(l => l === scope || scopeOverlap(l, scope))
}

function checkAll(data) {
  const errors = []
  const warnings = []
  const byId = new Map(data.tasks.map(t => [t.id, t]))

  for (const t of data.tasks) {
    const lane = data.lanes[t.lane]
    if (!lane) {
      errors.push(`${t.id}: lane "${t.lane}" 未在 lanes 里定义`)
      continue
    }
    for (const s of t.scope) {
      if (laneCovers(lane.scope, s))
        continue
      if (t.crossLane)
        warnings.push(`${t.id}: 跨车道借用 "${s}"（已声明 crossLane，仍需独占）`)
      else
        warnings.push(`${t.id}: scope "${s}" 不在 lane "${t.lane}" 范围内（需要主控仲裁或新建 lane）`)
    }
    for (const d of t.dependsOn ?? []) {
      const dep = byId.get(d)
      if (!dep)
        errors.push(`${t.id}: dependsOn "${d}" 不存在`)
      else if (dep.status !== 'done' && ACTIVE.has(t.status))
        errors.push(`${t.id}: 依赖 ${d} 还没 done（当前 ${dep.status}），不能开工`)
    }
  }

  const active = data.tasks.filter(t => ACTIVE.has(t.status))
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i]
      const b = active[j]
      for (const sa of a.scope) {
        for (const sb of b.scope) {
          if (scopeOverlap(sa, sb))
            errors.push(`并行冲突：${a.id}(${a.owner}) "${sa}" ↔ ${b.id}(${b.owner}) "${sb}"`)
        }
      }
    }
  }
  return { errors, warnings }
}

function cmdList(data) {
  const order = { doing: 0, review: 1, blocked: 2, todo: 3, done: 4 }
  const rows = [...data.tasks].sort((x, y) => (order[x.status] ?? 9) - (order[y.status] ?? 9) || x.id.localeCompare(y.id))
  console.log('ID   | 状态 | lane             | 负责人   | 标题')
  for (const t of rows) {
    console.log(`${t.id} | ${t.status} | ${t.lane.padEnd(16)} | ${(t.owner || '-').padEnd(8)} | ${t.title}`)
  }
  const { errors, warnings } = checkAll(data)
  if (warnings.length) {
    console.log('\n提醒：')
    warnings.forEach(x => console.log(`  ! ${x}`))
  }
  if (errors.length) {
    console.log('\n冲突：')
    errors.forEach(x => console.log(`  ✗ ${x}`))
    process.exitCode = 1
  }
}

function cmdCheck(data) {
  const { errors, warnings } = checkAll(data)
  warnings.forEach(x => console.log(`! ${x}`))
  if (!errors.length) {
    console.log('OK：没有并行 scope 冲突，依赖关系成立。')
    return
  }
  errors.forEach(x => console.log(`✗ ${x}`))
  process.exitCode = 1
}

function parseFlag(args, name) {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

async function cmdClaim(args) {
  const id = args[0]
  const by = parseFlag(args, '--by')
  if (!id || !by) {
    console.error('用法：board.mjs claim <id> --by <负责人>')
    process.exit(2)
  }
  await withLock(() => {
    const data = readTasks()
    const task = data.tasks.find(t => t.id === id)
    if (!task)
      throw new Error(`任务 ${id} 不存在`)
    if (ACTIVE.has(task.status))
      throw new Error(`任务 ${id} 已经是 ${task.status}（负责人 ${task.owner}）`)
    task.status = 'doing'
    task.owner = by
    task.startedAt = new Date().toISOString().slice(0, 10)
    const { errors } = checkAll(data)
    if (errors.length) {
      task.status = 'todo'
      task.owner = task.owner === by ? undefined : task.owner
      throw new Error(`拒绝开工，先解决冲突：\n${errors.join('\n')}`)
    }
    writeTasks(data)
    console.log(`OK：${id} 已由「${by}」占用。别再改 scope 之外的目录。`)
  })
}

async function cmdDone(args) {
  const id = args[0]
  const note = parseFlag(args, '--note')
  if (!id) {
    console.error('用法：board.mjs done <id> [--note "..."]')
    process.exit(2)
  }
  await withLock(() => {
    const data = readTasks()
    const task = data.tasks.find(t => t.id === id)
    if (!task)
      throw new Error(`任务 ${id} 不存在`)
    task.status = 'done'
    task.doneAt = new Date().toISOString().slice(0, 10)
    if (note)
      task.note = note
    writeTasks(data)
    console.log(`OK：${id} 标记完成。`)
  })
}

function cmdBoard(data) {
  const lanes = Object.entries(data.lanes)
    .map(([k, v]) => `| \`${k}\` | ${v.owner} | ${v.scope.map(s => `\`${s}\``).join('<br>')} |`)
    .join('\n')
  const group = status => data.tasks.filter(t => t.status === status)
  const table = list => list.length
    ? ['| ID | 任务 | 负责人 | 依赖 | 备注 |', '| --- | --- | --- | --- | --- |']
        .concat(list.map(t => `| ${t.id} | ${t.title} | ${t.owner || '-'} | ${(t.dependsOn ?? []).join(',') || '-'} | ${t.note || ''} |`))
        .join('\n')
    : '_空_'
  const active = [...group('doing'), ...group('review')]
  const md = `# 开发看板

> 自动生成，别手改。改 [tasks.json](tasks.json) 后跑 \`node tools/dev-board/board.mjs board\`。

## 进行中

${table(active)}

## 待办

${table(group('todo'))}

## 阻塞

${table(group('blocked'))}

## 已完成（最近 10 条）

${table(group('done').slice(-10))}

## 车道分工

| lane | 负责人 | 目录范围 |
| --- | --- | --- |
${lanes}
`
  fs.writeFileSync(BOARD_FILE, md, 'utf8')
  console.log(`已生成 ${path.relative(ROOT, BOARD_FILE)}`)
}

function cmdInstallHooks() {
  const hookPath = path.join(ROOT, '.git/hooks/pre-commit')
  if (!fs.existsSync(path.join(ROOT, '.git'))) {
    console.error('不是 git 仓库根目录，找不到 .git/hooks')
    process.exitCode = 2
    return
  }
  const hook = `#!/bin/sh
# dev-board 提交闸门（由 tools/dev-board/board.mjs install-hooks 生成，别手改）
cd "$(git rev-parse --show-toplevel)" || exit 0
node tools/dev-board/lane-guard.mjs || exit 1
`
  if (fs.existsSync(hookPath)) {
    const old = fs.readFileSync(hookPath, 'utf8')
    if (!old.includes('lane-guard.mjs')) {
      const bak = `${hookPath}.bak-${Date.now()}`
      fs.copyFileSync(hookPath, bak)
      console.log(`已有 pre-commit 先备份到 ${path.relative(ROOT, bak)}`)
    }
  }
  fs.writeFileSync(hookPath, hook, { mode: 0o755 })
  console.log(`已安装 ${path.relative(ROOT, hookPath)}：跨车道提交会被拒绝`)
}

const [cmd, ...rest] = process.argv.slice(2)
const data = readTasks()
switch (cmd) {
  case 'list': cmdList(data); break
  case 'check': cmdCheck(data); break
  case 'claim': await cmdClaim(rest); break
  case 'done': await cmdDone(rest); break
  case 'board': cmdBoard(data); break
  case 'install-hooks': cmdInstallHooks(); break
  default:
    console.log(`用法：board.mjs <list|check|claim|done|board> [...]
  list                         看板 + 冲突检查
  check                        只做冲突/依赖检查
  claim <id> --by <负责人>      开工占位（有冲突会拒绝）
  done  <id> [--note "..."]    收工
  board                        重新生成 BOARD.md
  install-hooks                装 pre-commit 闸门（禁跨车道提交）`)
    if (cmd)
      process.exitCode = 2
}
