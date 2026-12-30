# 验收基线（2026-12-30 首次采集）

工具链：Node v22.19.0 + pnpm 10.30.2。**本机默认 `node` 是 v16，所有命令前必须先切 PATH：**

```bash
export PATH="/c/Users/Administrator/AppData/Local/nvm/v22.19.0:$PATH"
cd /e/code/me/qq-farm-bot
```

## 1. 类型检查

| 项 | 命令 | 结果 |
| --- | --- | --- |
| core | `pnpm -C core typecheck` | ✅ 通过（含当前未提交改动） |
| web | `pnpm -C web typecheck` | ❌ 4 个错误 |

web typecheck 当前 4 个错误（**都不是历史遗留，随穿书 WIP 一起进来的**，属于 F-02 / 前端收口范围）：

```
src/components/activity/gameplays/index.ts(23,3): error TS2322: defaultTab "trip" 不可赋值给 ActivityTabKey
src/components/activity/gameplays/index.ts(31,7): error TS2367: 比较两边无交集（要求 'chuanshu'，但联合类型里没有）
src/components/PetPanel.vue(41,3): error TS6133: 'petShopLoading' 声明未使用
src/views/Settings.vue(1928,24): error TS2322: (v: boolean) => Promise<void> 与 (value: boolean | undefined) => any 不兼容
```

## 2. 全量测试

`pnpm -C core test`（= `build:ts` + `node --test tests/*.test.js`）

- 总计 **876**，通过 **864**，失败 **12**，耗时约 41s
- **12 条是长期固定失败**（与 2026-12-28 的 741/729/12 口径一致，只是用例总数涨了）：
  不许把它们当回归，也不许新增到 13 条。

```
not ok 44  - charity red flower requests reproduce the capture-verified selectors
not ok 93  - 邮箱时间保存拒绝非法输入，且不影响同次提交中的其他配置
not ok 101 - 上游 Worker 的登录与跨日强制任务遵守邮箱时刻，同日整点只运行邮箱
not ok 117 - fertilize skips 1001025 lands and continues, then stops on other errors
not ok 239 - land 21 keeps the exact server level and currency conditions and compares gold to crystal bonuses
not ok 242 - unknown server condition types stay unknown; known official fallback does not imply upgrade permission
not ok 275 - shop retains finite limits and enforces level, price and settlement conditions
not ok 305 - each session pins its platform version from handshake through login and heartbeat
not ok 306 - wall-clock jumps cannot disconnect a recently active connection or conceal a stale one
not ok 381 - QQ and WeChat enter the farm scene before starting automation
not ok 382 - incomplete or stale QQ and WeChat scene replies cannot start farming
not ok 383 - explicit historical QQ and WeChat clients retain single-stage login
```

完整日志：`/tmp/qqfarm/core-test-20261230.log`（临时目录，需要时重跑）。

分组看：charity 选择器 1 条、邮箱时刻 2 条、土地/商店条件 3 条（land 21、server condition、shop limits）、
平台版本握手/掉线判定 2 条、登录场景时序 4 条 → **B-01 按这 5 组定性**。

## 3. 未采集项

- `pnpm -C core lint` / `pnpm -C web lint`：未跑（`--fix` 会改文件，等有任务需要时单独跑并记录）。
- web 单测 `web/tests/*.test.mjs`：27 个文件，尚未纳入基线，B-01 一并补。

## 4. 采集时的工作区状态

`git status` 有 **122 个未提交文件**（70 改 + 52 新增，含餐厅玩法、穿书旅行、概览改版）。
这批改动是本轮开发的第一批收口目标（F-01 / F-02 / F-04），在它们提交前，
任何"干净树才能跑"的流程（worktree、before/after 对比）都不可靠。
