#!/usr/bin/env node
/**
 * lane-guard：pre-commit 闸门。
 *
 * 规则：一次提交里暂存的文件不能横跨两条以上车道（lane）。
 * 这正是 `git commit -a` / `git add -A` 扫走别人暂存文件的典型后果。
 *
 * 放行：
 *   - 只涉及一条车道，或涉及的文件都不属于任何车道（如 *.miora）；
 *   - 显式声明跨车道：DEV_BOARD_ALLOW_MULTI_LANE=1 git commit ...
 *     （跨车道的大功能提交要用它，并在提交信息里写清涉及哪几条车道）
 *
 * 由 board.mjs install-hooks 安装到 .git/hooks/pre-commit。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// 别用 import.meta.dirname：本机默认 node 是 16，该字段不存在会让闸门自己崩掉，
// 表现成「提交被拒但看不出原因」。用 URL 转换，node 16/20/22 都能跑。
const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)), '..')
const TASKS_FILE = path.join(ROOT, 'docs/dev-board/tasks.json')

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

function stagedFiles() {
  const out = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR'], { cwd: ROOT, encoding: 'utf8' })
  return out.split('\n').map(s => s.trim()).filter(Boolean)
}

function main() {
  if (process.env.DEV_BOARD_ALLOW_MULTI_LANE === '1')
    return 0

  const data = JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8'))
  const lanes = Object.entries(data.lanes).map(([name, cfg]) => ({
    name,
    owner: cfg.owner,
    res: cfg.scope.map(globToRegExp),
  }))

  const files = stagedFiles()
  if (!files.length)
    return 0

  const hits = new Map() // lane -> files
  let unclaimed = 0
  for (const f of files) {
    const hit = lanes.find(l => l.res.some(r => r.test(f)))
    if (!hit) {
      unclaimed++
      continue
    }
    if (!hits.has(hit.name))
      hits.set(hit.name, [])
    hits.get(hit.name).push(f)
  }

  if (hits.size <= 1)
    return 0

  console.error('\n✗ dev-board 拦截：这次提交横跨 %d 条车道：\n', hits.size)
  for (const [name, list] of hits) {
    const owner = lanes.find(l => l.name === name).owner
    console.error(`  【${name} / ${owner}】${list.length} 个文件`)
    for (const f of list.slice(0, 8))
      console.error(`      ${f}`)
    if (list.length > 8)
      console.error(`      … 另 ${list.length - 8} 个`)
    console.error('')
  }
  console.error('多半是 `git commit -a` 或 `git add -A` 把别人暂存的文件扫进来了。请改成路径限定提交：')
  console.error('  git commit -m "..." -- <你的目录>\n')
  console.error('确实要跨车道提交（大功能收口）：DEV_BOARD_ALLOW_MULTI_LANE=1 git commit ...\n')
  return 1
}

process.exit(main())
