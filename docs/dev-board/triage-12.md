# 12 条历史失败用例定性（D-01）

采集时间：2026-12-30　执行人：质量医生
工具链：Node v22.19.0（`export PATH="/c/Users/Administrator/AppData/Local/nvm/v22.19.0:$PATH"`）
基线口径：`pnpm -C core test` = 876 总 / 864 通过 / 12 失败（本次复跑结果见文末）

## 结论速览

| # | 用例（文件:行） | 分组 | 定性 | 归属 |
|---|---|---|---|---|
| 44 | charity red flower requests…（charity-red-flower-proto.test.js:15） | 慈善红花 | 用例过期 | qa（质量医生） |
| 93 | 邮箱时间保存拒绝非法输入…（email-claim-schedule.test.js:54） | 邮箱时刻 | 环境相关（活动窗口+日期） | qa |
| 101 | 上游 Worker 的登录与跨日强制任务…（email-daily-persistence.test.js:198） | 邮箱时刻 | 用例过期 | qa |
| 117 | fertilize skips 1001025 lands…（farm-fertilize-skip.test.js:51） | 施肥 | 用例过期 | qa |
| 239 | land 21 keeps the exact server level…（land-upgrade.test.js:5） | 土地条件 | 用例过期 | qa |
| 242 | unknown server condition types…（land-upgrade.test.js:37） | 土地条件 | 用例过期（needLevel 语义待确认） | qa / 玩法后端 |
| 275 | shop retains finite limits…（milk-tea.test.js:84） | 商店条件 | 用例过期 | qa |
| 305 | each session pins its platform version…（network-session-stability.test.js:62） | 平台版本/掉线 | 用例过期 | qa |
| 306 | wall-clock jumps cannot disconnect…（network-session-stability.test.js:94） | 平台版本/掉线 | 用例过期 | qa |
| 381 | QQ and WeChat enter the farm scene…（player-scene-login.test.js:55） | 登录场景时序 | 用例过期 | qa |
| 382 | incomplete or stale QQ and WeChat scene replies…（player-scene-login.test.js:69） | 登录场景时序 | 用例过期 | qa |
| 383 | explicit historical QQ and WeChat clients…（player-scene-login.test.js:87） | 登录场景时序 | 用例过期 | qa |

**总定性：12 条里 0 条真 bug、1 条环境相关（实际是日期窗口，改测试即可与日期无关）、11 条用例过期。**
业务代码（core/src、web/src）本任务一律未改。

> 分组口径修正：baseline.md 写「登录场景时序 4 条」，实际 player-scene-login 只有 3 条（381/382/383）；
> 多出的那条是 117（fertilize，施肥跳过），baseline 正文没把它单独列组。本文按 6 个功能组排列，方便对号入座。

---

## 分组逐条

### 一、慈善红花选择器（1 条）

**44 `charity red flower requests reproduce the capture-verified selectors`** — `core/tests/charity-red-flower-proto.test.js:15`（断言在 :27）
复现：`node --test tests/charity-red-flower-proto.test.js`
关键报错：
```
+ actual   '0895e38ec6071027'
- expected '0895e38ec6071027d208020801'
```
根因：proto 里 field 138 已命名为 `agreement`（`core/src/proto/activitypb.proto:729 AgreementParams agreement = 138;`），用例仍用旧名 `query: { accepted: true }`；protobufjs 的 `create` 丢弃未知字段 `query`，只剩 `activity_id + operate_type`，故缺 `d208020801`。字段号/线格式都对得上（`d208` = field138/len，`0801` = accepted=1），纯属名字漂移，非功能 bug（服务端选择器字节不变）。改动了该 proto 的是 commit f607a3d2（ranch workspace 大提交一并改名）。
定性：**用例过期**。改法：:27 `query:` → `agreement:` 即可（`agreement:{accepted:true}` 编码正好为 `d208020801`）。
归属：qa。

### 二、邮箱时刻（2 条）

**93 `邮箱时间保存拒绝非法输入，且不影响同次提交中的其他配置`** — `core/tests/email-claim-schedule.test.js:54`
复现：`node --test tests/email-claim-schedule.test.js`
关键报错：
```
+ actual   qingmei_auto_brew_sell: true   qingmei_auto_claim_seed: true
- expected qingmei_auto_brew_sell: false  qingmei_auto_claim_seed: false
（assert.deepEqual(shared.accountFallbackConfig, baseline) 失败）
```
根因：用例的 `baseline` 用 `shared.cloneAccountConfig(previousFallback)` 取快照；而 `cloneAccountConfig` 末尾会调 `normalizeQingMeiSwitches`（`core/src/models/store/shared-state.ts:437`）。琼酿活动窗口 `QINGMEI_ACTIVITY_BEGIN_SEC=1797573600 … END_SEC=1798214399`（`core/src/config/qingmei-activity-window.ts`，即 2026-12-18 14:00 ~ 12-25 24:00）；当前 2026-12-30 已结束，`normalizeQingMeiSwitches` 把 `qingmei_auto_brew_sell/qingmei_auto_claim_seed` 强置 false。于是 baseline（false）与 live `shared.accountFallbackConfig`（DEFAULT 里为 true、未被归一化）不一致。实测：非法入参确实都抛 `INVALID_CONFIG` 且未改动 fallback，是「快照取法」而非「提交串改」的问题。
定性：**环境相关**——依赖运行日期落在琼酿活动窗口内，窗口外必红。
改法：baseline 不要用 `cloneAccountConfig`（它带活动窗口归一化），改用纯深拷贝 `JSON.parse(JSON.stringify(previousFallback))`，与日期解耦。归属 qa。

**101 `上游 Worker 的登录与跨日强制任务遵守邮箱时刻，同日整点只运行邮箱`** — `core/tests/email-daily-persistence.test.js:198`
复现：`node --test tests/email-daily-persistence.test.js`
关键报错：`process.once is not a function`（`core/dist/core/worker.js:1386`，vm.runInNewContext）
根因：worker.ts 新增 `if (process.send) process.once('disconnect', () => { void stopBot(true); });`（commit 2875743f「独立维护游戏会话并支持后端接管」）；用例的 vm 沙箱 `process: { env, send, on }` 没有 `once`。
定性：**用例过期**（fixture 缺 `process.once`）。改法：沙箱 process 补 `once: noop`。归属 qa。

### 三、土地/商店条件（3 条）

**239 `land 21 keeps the exact server level and currency conditions and compares gold to crystal bonuses`** — `core/tests/land-upgrade.test.js:5`
复现：`node --test tests/land-upgrade.test.js`
关键报错：`0 !== 150`（`info.needLevel` 期望 150 实得 0，:10）
根因：proto `LandUpgradeCondition` 现为 `level_need=2 / items_need=3`（`core/src/proto/plantpb.proto:57-58`，commit 298af22d「补齐蓝晶土地详情与升级条件」）；用例仍传旧字段 `condition_type/condition_value/required_items`，`buildLandUpgradeDetail` 读 `condition.level_need`（`core/src/services/farm/land-upgrade.ts:56`）得 0。当前契约下 `unknown` 还要求 landsMap 能算出前置地块（空 Map → `precedingOwned=null` → `unknown=true`，:61）。
定性：**用例过期**。改法：输入改 proto 字段
`upgrade_condition:{ level_need:150, items_need:[{id:1001,count:'450000000'},{id:1005,count:'18670'}] }`，
并传 `landsMap`（≥1 块 level≥4 且 unlocked，或把 `preceeding_lands_count_need` 设 0）使 `unknown=false`。
实测（已用 dist 探针验证）：`needLevel=150`、`costs=[['1001','450000000'],['1005','18670']]`、`current.expBonus=20`、`next.expBonus=25`、`next.mutantMultiplier=1.2`、`next.resonanceBonus=25` 全部与现实现一致。归属 qa。

**242 `unknown server condition types stay unknown; known official fallback does not imply upgrade permission`** — `core/tests/land-upgrade.test.js:37`
复现：同上
关键报错：`0 !== null`（`info.needLevel` 期望 null 实得 0，:41）
根因：同 239，`condition_type:99` 这套「未知条件类型」语义在现行 proto 里已不存在。现实现 `upgrade_condition:{level_need:0}` → `unknown=true`（对），但 `needLevel` 返回 0 而非 null。后半段 fallback（无 upgrade_condition）实测 `needLevel=150 / serverAllowed=false / costs[1].count='18670'`，与用例预期一致。
定性：**用例过期**（旧字段 + 旧语义）。改法：改为断言 `unknown===true` 即可；若一定要 `needLevel===null`，需玩法后端把「unknown 时 needLevel 返回 null」作为代码微调（当前返回 0）。归属：qa（若保留 null 断言则搭玩法后端一行）。
建议：将 `needLevel` 未知时归一为 `null`（UI 更好判别），这条可作为**玩法后端**的小改动候选，非阻塞。

**275 `shop retains finite limits and enforces level, price and settlement conditions`** — `core/tests/milk-tea.test.js:84`
复现：`node --test tests/milk-tea.test.js`
关键报错：`The input did not match the regular expression /条件/. Input: 'Error: 活动尚未开放或已经结束'`
根因：`getMilkTeaActivity` 现从兑换子活动（activity_id `2026110102`）的 head 读 `exchangeStartTime/exchangeEndTime`（`core/src/services/milk-tea.ts:140`，commit 946fe02b「allow milk tea crafting and exchange during settlement」）；用例 harness 里 `2026110102` 子节点 head 只有 `activity_id`，无 `begin_time/end_time` → 0/0 → `actionPhaseError`（:119-121）先抛「活动尚未开放或已经结束」，早于 /条件/ 校验。
定性：**用例过期**（fixture 缺兑换子活动时间）。改法：给 harness 里 `activity_id:'2026110102'` 的 head 补 `begin_time:1792029600, end_time:1794844799`。归属 qa。

### 四、平台版本握手/掉线判定（2 条）

**305 `each session pins its platform version from handshake through login and heartbeat`** — `core/tests/network-session-stability.test.js:62`
**306 `wall-clock jumps cannot disconnect a recently active connection or conceal a stale one`** — `core/tests/network-session-stability.test.js:94`
复现：`node --test tests/network-session-stability.test.js`
关键报错（两条同因）：`getServerTimeSec is not a function`（`core/dist/utils/network.js:264 applyShareInfos`）
根因：network.ts 从 `./utils` 引入并使用 `getServerTimeSec`（`core/src/utils/network.ts:14`，2875743f 起用于 telemetry / formatDateKey 等）；用例 `overrides['./utils']` 只给了 `toLong/toNum/log/logWarn/syncServerTime`，缺 `getServerTimeSec`。
定性：**用例过期**（fixture 缺导出）。改法：`overrides['./utils']` 补 `getServerTimeSec: () => wall`（harness 已有 `wall` 变量）。归属 qa。

### 五、登录场景时序（3 条）

**381 `QQ and WeChat enter the farm scene before starting automation`** — `core/tests/player-scene-login.test.js:55`
**382 `incomplete or stale QQ and WeChat scene replies cannot start farming`** — `core/tests/player-scene-login.test.js:69`
**383 `explicit historical QQ and WeChat clients retain single-stage login`** — `core/tests/player-scene-login.test.js:87`
复现：`node --test tests/player-scene-login.test.js`
关键报错：
- 381：`steps` 只到 `['PlayerLogin']`（期望 `['PlayerLogin','bind','ace','heartbeat','settings','PlayerSceneLogin']`）
- 382：`sceneResolve is not a function`
- 383：`getServerTimeSec is not a function`（`applyShareInfos`）
根因：三条同源——`overrides['./utils']` 缺 `getServerTimeSec`；PlayerLogin 回调里的 `applyShareInfos` 抛错，登录流程中断：381 后续步骤没发生、382 根本没走到 `sendMsgAsync`（`sceneResolve` 未赋值）、383 直接 TypeError。
定性：**用例过期**（fixture 缺 `getServerTimeSec`）。改法：`overrides['./utils']` 补 `getServerTimeSec`（如 `() => Math.floor(Date.now()/1000)`）。补后需复核 381 的 6 步顺序断言是否与现实现完全一致（当前仅能确认首个失败点是该 stub）。归属 qa。

### 六、施肥跳过（1 条）

**117 `fertilize skips 1001025 lands and continues, then stops on other errors`** — `core/tests/farm-fertilize-skip.test.js:51`
复现：`node --test tests/farm-fertilize-skip.test.js`
关键报错：`0 !== 2`（`count` 期望 2 实得 0，:72）
根因：`fertilize` 现在每块地成功后调用 `decodeChangedLands(types.FertilizeReply, replyBody)`（`core/src/services/farm/api.ts:153`，commit bcf5668f「缩短自家作物成熟后的收获等待」）；用例 `require.cache` 里的 `utils/proto` mock 只提供 `FertilizeRequest`，`types.FertilizeReply` 为 undefined → `replyType.decode` 抛错，被当作「非可跳过错误」break，第一块成功前就断 → successCount 0。
定性：**用例过期**（fixture 缺 `FertilizeReply`）。改法：mock 的 `types` 补 `FertilizeReply: { decode: () => ({ land: [] }) }`。归属 qa。

---

## B-01 口径（web/tests/purchase-count.test.mjs:76）

现象：用例期望「余额不足一份时下限为 1」（:76），并期望「限购剩余为 0 也不低于 1」（:88）；`purchaseMaxCount` 实测返回 0。两边都在 HEAD 未被改过。

考证：旧实现（commit f21322d0）确实有下限：`return Math.max(1, Math.min(cap, limit, affordableCount(...)))`；commit 080afdb5「按余额限制购买并统一弹窗滚动」把实现重写为 BigInt 精确钳制、**去掉了 `Math.max(1,…)` 下限**，余额不足/未知/售罄时返回 0。用例仍按旧实现写。

业务判定：**「余额不足一份」不应允许购买，上限就该是 0；「下限 1」不该由这个 util 承担。**
- 语义上 `purchaseMaxCount` = 「可买上限」，买不起一份时上限 0 才诚实；返回 1 会引导用户点进一个必然失败的提交（尤其售罄=1 更错）。
- UI 的「起码显示 1」兜底在 `PurchaseDialog.vue` 的 `setCount`：`Math.max(1, Math.min(maxCount.value, Math.floor(value)||1))`，并用 `insufficient` 标记余额不足。也就是「显示下限」与「可买上限」职责已拆开，util 返回 0 不会把弹窗搞成 0 份。

结论：**改用例，不改实现（web/src 不动）。** 把 :76、:88 两处期望从 `1` 改为 `0`，并把注释从「下限为 1」改为「余额不足/售罄时上限为 0，弹窗侧保底显示 1」。归属 qa（web/tests 属我车道；实现保持现状，无需面板前端改）。

---

## 复跑记录

命令：`export PATH=...node22...; cd core && pnpm test`
结果（2026-12-30 11:41）：**tests 876 / pass 864 / fail 12**，失败名单与上文 12 条逐一对应，无新增。
core typecheck：`pnpm run build:ts`（= `tsc && tsc -p tsconfig.client.json && node ../tools/record-build.cjs`）exit 0。

（本任务仅新增本 md，未改任何代码/测试。）
