# 验收基线（2026-12-30 刷新，D-02 之后）

维护人：质量医生。命令前先切 Node 22：

```bash
export PATH="/c/Users/Administrator/AppData/Local/nvm/v22.19.0:$PATH"
cd /e/code/me/qq-farm-bot
```

## 1. 类型检查

| 项 | 命令 | 结果 |
| --- | --- | --- |
| core | `pnpm -C core typecheck` | ✅ 通过（`tsc --noEmit` exit 0） |
| web | `pnpm -C web typecheck` | ✅ 通过（`vue-tsc -b` exit 0；原 4 个错误已在 C-03 修复） |

## 2. 全量测试

### core：`pnpm -C core test`（= `build:ts` + `node --test tests/*.test.js`）

```
# tests 899
# pass 899
# fail 0
# duration_ms 30789
```

**0 失败。** 12 条历史固定失败已全部清零（commit `1c3fd9a5`，只改 `core/tests/` 下 8 个文件）。
逐条根因、复现命令与改法见 `docs/dev-board/triage-12.md`（D-01 产出）。

清零前的 12 条（仅作历史记录，**已全部通过，不再是可忽略项**）：

- charity 选择器 1 条：`charity-red-flower-proto.test.js:27` proto 字段 138 `query`→`agreement`
- 邮箱时刻 2 条：`email-claim-schedule.test.js:60` 基线改纯深拷贝（绕开琼酿活动窗口归一化）；`email-daily-persistence.test.js:228` vm 沙箱补 `process.once`
- 土地/商店条件 3 条：`land-upgrade.test.js:5`、`:37` 改用 `level_need/items_need` + `landsMap`；`milk-tea.test.js:31`、`:92` 补兑换子活动窗口、按 2026-11-15 实服修正改写结算期断言
- 平台版本握手/掉线 2 条、登录场景时序 3 条：5 条同源，`overrides['./utils']` 补 `getServerTimeSec` + `formatDateKeyInTimeZone`
- 施肥跳过 1 条：`farm-fertilize-skip.test.js:27` mock 补 `types.FertilizeReply.decode`

### web：`pnpm -C web test`（`node --test tests/*.test.mjs`）

```
# tests 132
# pass 132
# fail 0
# duration_ms 7663
```

原 `web/tests/purchase-count.test.mjs` 两处「下限 1」期望以 B-01 结论改为 0（commit `bb48304b`）。

## 3. 未采集项

- `pnpm -C core lint` / `pnpm -C web lint`：未跑（`--fix` 会改文件，需要时单独跑并记录）。
- 会话工作区里的未提交文件（panel-api 的 `core/src/controllers/admin/api-error.ts`、`middleware.ts`、`core/tests/api-error-contract.test.js`、`docs/dev-board/tasks.json` 等）属于其他车道在途改动，不纳入本基线判定。

## 4. 判定口径

- 任何提交让 `core test` / `web test` 出现失败，即为回归，需单独说明并定位。
- `core typecheck` / `web typecheck` 任一不绿，视为不可验收。
- 刷新本节时同步更新上面的数字与失败名单，不要只改标题日期。
