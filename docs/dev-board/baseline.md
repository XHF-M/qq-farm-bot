# 验收基线（2026-12-30 13:03 复测刷新，F-01 / F-06 用例并入之后）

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

两端 typecheck 均在采样时刻（13:03）带着工作区在途改动一起跑的，仍是绿的；不等于纯 HEAD 口径。

## 2. 全量测试

### core：`pnpm -C core test`（= `build:ts` + `node --test tests/*.test.js`）

```
# tests 910
# pass 910
# fail 0
# duration_ms 47768
```

13:02 在当前工作区（挂着面板后端 admin 路由改造的在途改动）复跑，数字未变，仍 910/910/0。

**0 失败，0 skipped / 0 todo / 0 cancelled。** 12 条历史固定失败已全部清零（commit `1c3fd9a5`，只改 `core/tests/` 下 8 个文件）。
逐条根因、复现命令与改法见 `docs/dev-board/triage-12.md`（D-01 产出）。

相对 D-02 的 899 条，新增 11 条（全部为新增用例，无删除）：

- 面板后端 F-06：`core/tests/api-error-contract.test.js` 10 条锁 api-error-codes.md §3 判定表（commit `49948e89`），含 `farm-routes.ts` 缺 `x-account-id` 由 200 改 400 的回归；该提交后全量为 900/900。
- 玩法后端 F-01：`core/tests/restaurant-boundary-guards.test.js` 6 条 + `core/tests/restaurant-auto-pacing.test.js` 4 条（主控提交 `2c0a6163`），覆盖 recycleDish/claimWage/getStudyCandidates 入参边界与巡查节流；该提交后全量为 910/910。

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
# duration_ms 5615
```

原 `web/tests/purchase-count.test.mjs` 两处「下限 1」期望以 B-01 结论改为 0（commit `bb48304b`）。
本数字含面板前端在途改动（`RestaurantPanel.vue` / `RestaurantAutomationCard.vue` / `setting.ts`），非纯 HEAD 口径。

> 采样期间的一次瞬时红：12:59 复跑时 `core/tests/restaurant-queue.test.js:69`（无关配置同步不重置商店定时器）报
> `restaurantCheckIntervalConfigChanged is not a function`，根因是 `core/src/core/worker.ts` 的在途改动引用了
> `core/src/config/restaurant-automation.ts` 里还没落地的导出，属在途半成品，不是用例过期。该改动随后
> （commit `0e784e9c`）改为复用 `restaurantAutoConfigChanged(prevAuto, nextAuto)`，13:02 复跑回到 910/910/0。

## 3. 未采集项

- `pnpm -C core lint` / `pnpm -C web lint`：未跑（`--fix` 会改文件，需要时单独跑并记录）。
- 会话工作区里的未提交文件属于其他车道在途改动，不纳入本基线判定。本轮采样时刻（13:03）挂着的是：`core/src/controllers/admin/activity-center/context.ts`、`core/src/controllers/admin/activity-center/stellar-routes.ts`、`core/src/controllers/admin/activity-center/weather-routes.ts`、`core/src/controllers/admin/farm-routes.ts`、`core/src/controllers/admin/index.ts`、`core/src/controllers/admin/middleware.ts`、`docs/dev-board/tasks.json`。工作区变动很快，此清单只代表采样瞬间，复跑请以 `git status` 为准。
- 12:56 那次采样时挂着的 `account-routes.ts` / `api-error.ts` / `RestaurantPanel.vue` / `RestaurantAutomationCard.vue` / `setting.ts` 已在 12:57~13:00 陆续提交（`d786bb46`、`9f84245b`、`b56be247`、`77b12cef`、`0e16a333`），不再是未提交状态。

## 4. 判定口径

- 任何提交让 `core test` / `web test` 出现失败，即为回归，需单独说明并定位。
- `core typecheck` / `web typecheck` 任一不绿，视为不可验收。
- 刷新本节时同步更新上面的数字与失败名单，不要只改标题日期。
- 计数口径：`# tests / # pass / # fail` 三个数必须成组出现，并同时记录本轮的未提交在途文件，避免把「含在途改动的绿」误当成 HEAD 口径。
