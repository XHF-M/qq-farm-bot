#!/usr/bin/env node
/**
 * deploy:upload —— 本地预构建产物上传部署。
 *
 * 流程：本地构建（contract + web + core）-> 打包上传 -> 服务器用预构建镜像组装上线。
 * 本机 CPU 强、内存足，vite/tsc 几秒级完成；服务器上只做依赖安装 + COPY，
 * 避开 1.6G 机器上 90 分钟的换页抖动。
 *
 * 用法：
 *   pnpm deploy:upload
 *   node scripts/deploy-upload.js --attach       # 只续看服务器部署进度
 *   node scripts/deploy-upload.js --build-only   # 只构建+上传，不上线
 *   node scripts/deploy-upload.js --skip-build   # 跳过本地构建，直接上传现有产物
 */
'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PY = process.env.DEPLOY_PYTHON ||
  'C:\\Users\\Administrator\\AppData\\Local\\Programs\\Python\\Python311\\python.exe';

const args = process.argv.slice(2);
const forward = args.filter(a => ['--attach', '--build-only', '--build-id'].includes(a));
const skipBuild = args.includes('--skip-build');

function fail(msg) {
  console.error('\x1b[31mFAIL\x1b[0m ' + msg);
  process.exit(1);
}

function run(label, cmd, cmdArgs, opts = {}) {
  console.log(`\n\x1b[1m\x1b[36m==> ${label}\x1b[0m`);
  console.log(`    ${cmd} ${cmdArgs.join(' ')}`);
  const r = spawnSync(cmd, cmdArgs, {
    cwd: opts.cwd || ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, ...(opts.env || {}) },
  });
  if (r.error) fail(`${label} 启动失败: ${r.error.message}`);
  if (r.status !== 0) fail(`${label} 失败（exit ${r.status}）`);
}

if (!fs.existsSync(PY)) fail(`找不到 Python（含 paramiko）: ${PY}\n可设 DEPLOY_PYTHON 环境变量指定路径。`);

if (!skipBuild && !args.includes('--attach')) {
  run('本地构建 session-contract', 'pnpm', ['build:contract']);
  run('本地构建 web（vite）', 'pnpm', ['-C', 'web', 'build']);
  run('本地构建 core（tsc）', 'pnpm', ['-C', 'core', 'build:ts']);
  console.log('\n\x1b[32m  OK\x1b[0m  本地构建完成');
} else if (skipBuild) {
  console.log('\n\x1b[33mWARN\x1b[0m 跳过本地构建，使用现有 dist 产物');
}

run('打包上传并部署', PY, [path.join(__dirname, 'deploy', 'upload-artifacts.py'), ...forward]);
