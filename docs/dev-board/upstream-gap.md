# 上游缺口盘点（muyuewang/qq-farm-bot-404 尾部 56 条）

> 盘点人：通信协议（只读盘点，未改任何实现）
> 盘点时间：2026-12-30
> 上游基准：`refs/heads/muyuewang/main` = **7a15698c**（Merge pr167），共 377 提交
> 本仓基准：`dce1d263`（fix(restaurant): 极速偷师立即唤醒不再叠 5s 缓冲）
> 范围：`63359ed3`（餐厅接入）→ `7a15698c`，含 merge 提交

## 一句话结论

**看板已经覆盖了这批提交里绝大部分「有实机价值」的部分**（F-16~F-32 共 17 条任务就是从这里拆出来的），
本轮盘点实际挖出的是 **14 条没有对应看板任务的真缺口**，其中：

- **通信协议车道（我）2 条**：活动 122 逐字段降级容错（F-18 只修了 `gift_id` 字段类型，没搬容错骨架）、`utils.ts` 模块标签缺餐厅/活动/宠物。
- **玩法后端 6 条**：1054111 待缴学费降级、极速偷师「优先主菜」、爆单计划空领判定、偷师好友建档+菜系筛选、通知领取调度统一、手动派遣偷师进出场景、1054101/1000020 跳过口径。
- **面板后端 3 条**：每日分享重复领取告警与轮询刷屏静默、共享侧栏+scene-log-store、餐厅查询排队超时、流水归因。
- **面板前端 3 条**：iOS Safari 视口适配、装修房间可视化比例/朝向、（爆单/图标）。

另有 **4 条明确不搬**（上游把餐厅自动化拆成 `auto-budget/round/policy/budget` 模块的那三次重构）：
本仓是单体 `core/src/services/restaurant/index.ts`（2695 行）+ `auto.ts`，整文件替换会把已有功能打回原形，
口径与看板 F-20 备注一致：「一律按功能重写适配，禁止整文件替换」。

---

## 判定口径

| 判定 | 含义 |
| --- | --- |
| **已搬** | 功能已在 `dce1d263` 落地，且行为等价（给出文件:行） |
| **部分搬** | 主干已落地，上游还有明确子项没搬（逐项列出缺什么） |
| **未搬** | 本仓零命中 |
| **不搬** | 结构性冲突或纯测试/资源，已决定不跟 |
| **折叠** | merge 提交，内容与其 PR head 完全一致，只在表里留一行指向 |

> 注意：本次盘点以 **git 提交证据**为准，不以 `docs/dev-board/BOARD.md` 的「进行中/待办」栏为准——
> 该文件是 `board.mjs` 生成的快照，实际 F-17~F-26、F-28~F-32 都已收工（提交见各条依据）。

---

## 一、逐条判定（新 → 旧）

| # | 上游提交 | 主题 | 判定 | 车道 | 本仓依据 / 缺口 |
| --- | --- | --- | --- | --- | --- |
| 1 | `7a15698c` (pr167) | PayStudyTuition 结清待缴学费 1054111 | **部分搬** | 玩法后端 | 折叠→`bdd1a070` |
| 2 | `bf77238c` (pr166) | 装修保存预览 / 可视化房间比例朝向 / 概览生涯仓库（61 文件 4032 行） | **部分搬** | 面板前端 | 折叠→`1d79f394` |
| 3 | `bdd1a070` | 同上（pr167 head） | **部分搬** | 玩法后端 | `core/src/services/restaurant/index.ts:2268` `payStudyTuition` RPC 已有（F-17 `74583c00`）；**1054111 全仓零命中**，缺上游「RecallStudy 抛 1054111/『有待缴学费』→ 降级 settleByTuition」、学费钻石保护（`tuitionItem.id===1004`）、`clearStudyTuitionBlock` |
| 4 | `1d79f394` | 装修/概览/生涯/仓库 | **部分搬** | 面板前端 | 本仓**无** `web/src/components/RestaurantDecorRoom.vue`（上游 1393 行），只有 `web/src/components/restaurant/partitions/BuildPartition.vue`（内含「朝向」列 :156）；无可视化房间比例/朝向渲染；`core/src/gameConfig/restaurant/RestaurantLevel.json`（上游 402 行）本仓缺失 |
| 5 | `cf1dabc6` (pr164) | 偷师好友建档 + 菜系等级筛选 + 日志中文标签 | **未搬** | 玩法后端 + 通信协议 + 面板前端 | 折叠→`6eade882` |
| 6 | `6eade882` | 同上 | **未搬** | 同上 | (a) `core/src/utils/utils.ts:126-148` `resolveModuleTag` 的 `moduleMap` 与 `inferModuleFromTag` 的 `tagMap` 缺 餐厅→restaurant / 活动→activity / 宠物→pet / 好友（上游 +8 行）；(b) `web/src/utils/runtime-log.ts` 不存在（上游新增 `RUNTIME_EVENT_LABELS` 约 80 条中文事件名）；(c) `core/src/services/restaurant/auto-social.ts` 上游 +635 行好友建档/菜系等级筛选未搬 |
| 7 | `3f15e4f5` (pr163) | 策略面板文案 + `restaurant-automation.ts` | **不搬** | 面板前端 | 4 行文案，依附 `13b36246`（见 #8） |
| 8 | `13b36246` | **极速偷师优先主菜** | **未搬** | 玩法后端 | `core/src/services/restaurant/index.ts:2476` `compareStudyCandidate(a,b)` 只比 `dishUnlockLevel → totalProficiency → fee`，**无** `dish.type==='main'` 权重；上游改成 `compareStudyCandidate(a,b,preferMain)` 且 `preferMain = fastStudy`，并把「命中上限即派」改成 `priorityCapReached = myLevel>0 && chosen.level>=myLevel && (!preferMain || chosen.dish?.type==='main')`。看板 **F-22 没覆盖这条**（F-22 只做跨好友择优+准点唤醒） |
| 9 | `39406ccc` / `57b2780a` (pr162) | 面板 ui 测试 | **不搬** | 质量医生 | 纯 `web/tests/restaurant-ui.test.mjs` 断言 |
| 10 | `a727ca01` | 偷师 banner 展示「已完成，待召回」 | **已搬** | 面板前端 | F-25 `00c207da`：`web/src/components/restaurant/RestaurantPanel.vue:578` `if (Number(record?.state||0)===2) return '已完成，待召回'`、:641「我在学：含已到点待召回的」；`StudyPartition.vue:242` |
| 11 | `ab54ed98` (pr161) | 好友基础缓存落盘 + 预热 | **已搬** | 社交后端 | 折叠→`27bf522c` |
| 12 | `ffe76c1c` | 偷师进行中展示累计熟练度 | **已搬** | 面板前端 | F-25 `00c207da`：`RestaurantPanel.vue:584-589` 用 `pendingProficiency`（注释写明 `gained` 要等召回才落），`StudyPartition.vue:385`「待结算 +」 |
| 13 | `27bf522c` | 好友缓存落盘 + 策略面板预热，修数字 GID | **已搬** | 社交后端 | `core/src/services/friend/visit-strategy.ts:78` `getDataFile(\`friends-list-cache-${token}.json\`)`、`:548` `ensureFriendsCached()`；`core/src/services/restaurant/index.ts:2664-2668` 快照前 `await require('../friend').ensureFriendsCached()` |
| 14 | `bb87c070` (pr159) | 独立极速偷师开关 + 指定好友送花 | **已搬** | 玩法后端 + 社交后端 | 折叠→`a3f268cc` |
| 15 | `a3f268cc` | 同上 | **已搬** | 同上 | F-22 `68ed334c` + F-24：`core/src/types/config.ts:185,187` `restaurant_auto_gift_decor` / `restaurant_decor_gift_gids`；`core/src/services/restaurant/auto-social.ts:101` 送花只认显式配置；`auto.ts:32,267` 开关接线；快开关 `core/src/types/config.ts:207` |
| 16 | `e20ff727` (pr158) | 自动雇佣特长品阶 + 岗位对口 | **已搬** | 玩法后端 | 折叠→`7563ff1e` |
| 17 | `d8b88150` (pr157) | 自动研发 1054209 探测 | **已搬** | 玩法后端 | 折叠→`a0bc4ce5` |
| 18 | `7563ff1e` | 自动雇佣智能排班 | **已搬** | 玩法后端 | F-23 `4ca7938f`：`core/src/services/restaurant/auto-staff.ts:4`「按『空岗位 + 候选特长品阶 + 岗位对口』挑单次最优雇佣」、`:11` `StaffQuota.max===0` 语义、`:299` 好友 `working_job` 允许 0；面板侧 `1248b1f1` |
| 19 | `a0bc4ce5` | 自动研发适配 1054209 + 浅色弹窗透明背景 | **部分搬** | 玩法后端（前端未查） | F-20 `6498a71e`：`core/src/services/restaurant/trial-probe.ts:5-30` `RECIPE_TRIAL_COUNT_INVALID = 1054209` / `learnRequiredCount(submitted)` 退格探测；`index.ts:1616-1661` 双识别。**前端「浅色弹窗透明背景」在 `web/src/views/Restaurant.vue` 本仓无对应改动，需面板前端核** |
| 20 | `b01cd7bf` (pr156) | `GrowthFundPendingGift.gift_id` 改 string | **已搬** | 通信协议 | 折叠→`d3dfc1c7` |
| 21 | `40b9b3c6` (pr155) | 通知领取调度统一 + 牧场回执 | **部分搬** | 玩法后端 | 牧场回执已搬（F-19 `1e42c57a`，`core/src/services/ranch/feed-receipt.ts`）；通知领取调度统一未搬（见 `39a7a279`） |
| 22 | `d3dfc1c7` | 活动 122 子字段 f12 降级告警 | **已搬** | 通信协议 | F-18 `d5dbd0de`：`core/src/proto/milk-tea.proto:485-489` `GrowthFundPendingGift.gift_id = 1` 已是 `string`，注释写明「依据：上游 muyuewang/qq-farm-bot-404 d3dfc1c7」；回归用例 F-28 已落 `core/tests/restaurant-protocol.test.js`。**但只修了字段类型，没搬上游 `c2e57985` 的逐字段降级骨架（见 #36）** |
| 23 | `adb5ad16` | 牧场喂养回执余量复核 | **已搬** | 玩法后端 | F-19 `1e42c57a`：`core/src/services/ranch/feed-receipt.ts` `verifyFeedReceipt(plan,reply,before,after)` |
| 24 | `39a7a279` | **统一通知领取调度 + 隔离账号消费保护** | **未搬** | 玩法后端 | 上游改 `restaurant-automation.ts`(195)/`actions.ts`(27)/`auto-budget.ts`(30)/`round.ts`(17)/`transport.ts`(26)。本仓无 `auto-budget.ts`/`round.ts`；`core/src/services/restaurant/auto-social.ts` 与 `auto-staff.ts` 各自领通知，无统一调度入口 |
| 25 | `ba70bd9b` (pr154) | 手动派遣偷师补齐进出好友餐厅场景 | **部分搬** | 玩法后端 | 折叠→`c6699a2a` |
| 26 | `0f9be92a` (pr153) | Dashboard 倒计时圆环回跳 | **已搬** | 面板后端 + 前端 | 折叠→`9f3c75bf` |
| 27 | `da13cd3c` (pr152) | 偷师未开放/进场被拒按跳过 | **部分搬** | 玩法后端 | 折叠→`ceaabbcc` |
| 28 | `70b90385` (pr151) | 每日分享重复领取 + 轮询刷屏 | **部分搬** | 面板后端 | 折叠→`b9dead2c` |
| 29 | `4851d778` (pr150) | 餐厅任务面板 / 青梅活动 / 策略面板 | **未搬** | 面板前端 | 上游改 `web/src/components/RestaurantTaskPanel.vue`、`settings/RestaurantStrategyPanel.vue`(33 行)、`activity/QingmeiActivityPanel.vue`、`core/src/services/restaurant/state.ts`(4)；本仓无 `RestaurantTaskPanel.vue`/`RestaurantStrategyPanel.vue`（在 `web/src/views/Restaurant.vue` 内） |
| 30 | `7b1b0b1a` (pr149) | avoid locked claims and defer under load | **未搬** | 玩法后端 | 折叠→`72e8c207` |
| 31 | `48237bd9` (pr148) | 活动 122 逐字段降级容错 | **未搬** | 通信协议 | 折叠→`c2e57985` |
| 32 | `9f3c75bf` | 修改巡查间隔后倒计时圆环回跳满圈 | **已搬** | 面板后端 + 前端 | `web/src/utils/dashboard-countdown.ts:81` 单调倒计时槽位；`core/src/runtime/runtime-state.ts:269-293` 按 `nextChecks` 实时重算 `farmRemainMs`/`friendRemainMs` 消陈旧偏移 |
| 33 | `c6699a2a` | 手动派遣偷师补齐进出好友餐厅场景 + 允许自动偷师外菜系 | **部分搬** | 玩法后端 | `core/src/services/restaurant/index.ts:2237` `dispatchStudy` RPC 已有，`actions.ts:1003` 有 `1000020/1000019` 容错；但上游那套「@进入好友餐厅 → DispatchStudy → @离开」的完整场景包裹与「外菜系未收录新菜自动收录」未搬 |
| 34 | `ceaabbcc` | 偷师未开放 1054101 / 进场被拒 1000020 按跳过 | **部分搬** | 玩法后端 | **1054101 已搬**：`index.ts:2457` `STUDY_NOT_OPEN_CODE = 1054101`、`:2548`「按跳过处理，不记失败也不触发退避」。**1000020 只当重试**：`auto-social.ts:53` `RETRY_USE_CODES = new Set([1000020, 1020001])`，未按上游「按跳过处理且**不误发离场**」口径收敛 |
| 35 | `b9dead2c` | 每日分享重复领取告警 + 未解锁图鉴/商店/场景轮询刷屏 | **部分搬** | 面板后端 | `core/src/services/share.ts:95,138` 已有「分享礼包今日已领取」静默；缺上游 `core/src/utils/network.ts`(12 行) 的告警去重/未解锁静默，以及 `illustrated.ts`(10)/`rare-shop-auto.ts`(17)/`rare-shop.ts`(6) 的未解锁跳过 |
| 36 | `c2e57985` | 活动 122 逐字段降级容错（`transport.ts` +399 行） | **未搬** | 通信协议 | `core/src/services/restaurant/transport.ts` 现 118 行，无任何「子字段解码失败→逐字段降级」骨架（`grep 122\|逐字段\|fallback` 零命中）。上游做法：整包 decode 抛错时按单字段 try-catch 重建，保住能解的字段 |
| 37 | `72e8c207` | **avoid locked claims and defer under load** | **未搬** | 玩法后端 | 「爆单计划空领判定」：上游改 `core/src/services/restaurant/model.ts` 的 `mapGrowthTier` 加 `groupLocked`/`claimedAllAvailable` 再修正 `canClaim`；本仓 `core/src/services/restaurant/index.ts` 内 `canClaim\|claimable` **零命中**，无该判定。`defer under load` 亦无 |
| 38 | `ab241253` | 合并餐厅单轮安全调度与预算保护 | **不搬** | 玩法后端 | 上游新建 `budget.ts`(121)/`policy.ts`(59)/`round.ts`(31)/`auto-budget.ts`(36)，把 `restaurant-automation.ts` 重写 155 行。本仓单体布局冲突，按看板口径「一律按功能重写适配，禁止整文件替换」不跟 |
| 39 | `413f965a` | sync decor editor, automation policy and dark mode | **不搬** | 面板前端 + 玩法后端 | 依附 #38 的模块拆分（`restaurant-policy.ts`/`auto-budget.ts`/`auto-dishes.ts`/`auto-recipes.ts`/`auto-social.ts`）；decor 编辑器由 #4 单独跟踪 |
| 40 | `ad017ee2` | add safe automation scheduling | **不搬** | 玩法后端 | 同上，#38 的早期版本（`budget.ts`/`policy.ts`/`round.ts` 首发） |
| 41 | `21ab0907` (pr144) | 餐厅折叠进共享侧栏 + `scene-log-store` | **未搬** | 面板后端 | 上游新增 `core/src/runtime/scene-log-store.ts`(184 行) + `runtime-engine.ts`(5)/`data-provider.ts`(8)/`account-routes.ts`(2)；本仓 `scene-log-store.ts` **不存在** |
| 42 | `40940a1f` | 餐厅折叠进共享侧栏 + 硬化自动化 | **部分搬** | 面板前端 | 本仓已有 `web/src/components/restaurant/`（`RestaurantPanel.vue` + `partitions/*`）分区面板，但实现与上游不是同一套；`39669d07` 之后本仓走的是「`web/src/views/Restaurant.vue` 内嵌 tab」路线。**布局差异属既定选择，不算缺口**；`scene-log-store` 见 #41 |
| 43 | `ac57d488` (pr143) | 访客分表兼容 1.19 | **已搬** | 通信协议（社交） | 折叠→`acadd15e` |
| 44 | `acadd15e` | 1.19 访客分表回包 + QQ 好友 GID 补充 | **已搬** | 通信协议（社交） | `core/src/services/interact-records.ts:8` 遍历 `reply.visitors`、`:14` 按 `String(event.visitor_gid)` 取 profile |
| 45 | `adb12e79` (pr137) | 宠物旅行增强 + 结伴协议修复 | **部分搬** | 宠物 / 通信协议 | `core/src/config/travel-carry.ts`、`travel-auto.ts` 已在本仓；上游 `core/src/proto/travelpb.proto`(14 行) 与 `core/src/services/activity-center/travel.ts`(280 行)/`utils/proto.ts`(1) 的结伴协议修复需核 |
| 46 | `28ed21e7` (pr139) | iOS Safari 视口适配 | **未搬** | 面板前端 | 折叠→`6adeeb3b` |
| 47 | `81f41ee9` (pr138) | 餐厅查询排队超时 + 加载卡住 | **部分搬** | 面板后端 | 折叠→`f3619589` |
| 48 | `f9b19837` | 合并上游主分支（餐厅账号重置/生涯/仓库） | **不搬** | — | 纯 merge 提交 |
| 49 | `fb611edd` | 餐厅自动化 / 生涯 / 装修策略页面 | **部分搬** | 玩法后端 + 面板 | 餐厅主体已自研搬入（`core/src/services/restaurant/index.ts` 2695 行 + `auto.ts` 463 行）；**生涯（`core/src/services/career.ts` 上游 +63、`careerpb.proto` +60）与装修曲线未搬** |
| 50 | `6adeeb3b` | iOS Safari 视口 + 下拉交互 | **未搬** | 面板前端 | `web/index.html` / `web/src/App.vue` 内 `safe-area`/`dvh`/`Safari` **零命中**；上游另有 `docs/ios-safari-mobile-fix.md` 82 行 |
| 51 | `f3619589` | 餐厅查询排队超时 + 合并重复自动化任务 | **部分搬** | 面板后端 | `core/src/services/automation-lock.ts` 已在本仓（107 行上游改动）；缺 `core/tests/restaurant-queue.test.js`(135)、`web/src/stores/restaurant.ts`(31)、`transport.ts`(41) 的排队超时改造 |
| 52 | `4611c260` | 牧场闪耀装扮一键最优光环 | **已搬** | 牧场 | `web/src/utils/decor-optimizer.ts`（215 行等价物）+ `web/src/components/ranch/RanchDecorPanel.vue` |
| 53 | `a1446de5` | 自家农场互动道具与烟花独立自动清理 | **已搬** | 农场 | `core/src/services/farm/scheduler.ts:53-117`（`farm_auto_ignite_fireworks`，烟花桶 6001/6002 与普通互动道具分桶）、`land-analysis.ts:125-132` 分桶注释 |
| 54 | `e40a050a` | 宠物旅行自动化增强 | **部分搬** | 宠物 | 折叠→`adb12e79` |
| 55 | `a3d56a49` | 流水归因修正 / 经营-未归因拆分 / 筛选导出 | **未搬** | 面板后端 | 上游新增 `core/src/services/currency-ledger.ts`(+396)/`ledger-export.ts`(111)，改 `operation-ledger.ts`(77)/`commerce.ts`(26)/`mall.ts`(41)/`farm/api.ts`(59) 等 15 文件；本仓 `currency-ledger.ts` / `ledger-export.ts` **均不存在** |
| 56 | `63359ed3` | 接入餐厅玩法与三场景入口 | **已搬** | 通信协议 | `core/src/proto/restaurantpb.proto`（上游 +819）/`activitypb.proto`(+52)/`mallpb.proto`/`milk-tea.proto`/`globalscenepb.proto` 均在本仓 |

---

## 二、看板已覆盖（无需新立项，仅刷新状态）

| 看板任务 | 对应上游提交 | 看板状态 | 实际状态（git 证据） |
| --- | --- | --- | --- |
| F-16 餐厅每日分享自动开关 | 本仓 F-27 发现 | 待办 | **未做**（`restaurant_auto_share` 零命中） |
| F-17 自动交学费取错数据源 | `bdd1a070` 部分 | 已完成 | 已完成 `74583c00` |
| F-18 `gift_id` int64→string | `d3dfc1c7` | 已完成 | 已完成 `d5dbd0de` |
| F-19 牧场喂养回执复核 | `adb5ad16` | 已完成 | 已完成 `1e42c57a` |
| F-20 自动研发 1054209 探测 | `a0bc4ce5` 后端部分 | 进行中（未 claim） | **已完成** `6498a71e` |
| F-21 好友缓存落盘 + 预热 | `27bf522c` | 待办 | **已完成** `visit-strategy.ts:78,548` |
| F-22 极速偷师跨好友择优 + 准点唤醒 | `a3f268cc` 偷师部分 | 待办 | **已完成** `68ed334c`（**不含**「优先主菜」，见 #8） |
| F-23 自动雇佣智能排班 | `7563ff1e` | 待办 | **已完成** `4ca7938f` + `1248b1f1` |
| F-24 指定好友送花 | `a3f268cc` 送花部分 | 待办 | **已完成**（`config.ts:185,187` + `auto-social.ts:101`） |
| F-25 偷师 banner 文案 | `a727ca01` + `ffe76c1c` | 已完成 | 已完成 `00c207da` |
| F-26 上游搬运配套用例 | 多条 | 已完成 | 已完成 `f0e1386d` + `3c87fec6` + `194a66e5` |
| F-27 真机抓包解析 | — | 已完成 | 已完成 |
| F-28 protobuf 回归用例 | `d3dfc1c7` 测试 | 待办 | **已完成**（`core/tests/restaurant-protocol.test.js` 已含 `GrowthFundPendingGift`） |
| F-29 成长任务分享翻倍 | — | 已完成 | 已完成 `1c59e0a5` |
| F-30 sharepb ReportShare 修正 | — | 已完成 | 已完成 `e00f0138` |
| F-31 老账号 seat_customers 迁移 | — | 已完成 | 已完成 `ea357a47` |
| F-32 ReportShare 4 处消费点 | — | 已完成 | 已完成 `47ba63a6` |

> **建议**：`BOARD.md` 是生成文件，上述 F-20~F-24/F-28 已完工但看板仍显示进行中/待办，需 Chief 重跑
> `node tools/dev-board/board.mjs board`，或核对 `docs/dev-board/tasks.json` 里的 status。

---

## 三、真缺口清单（建议新立项）

### 通信协议（本车道，2 条）

| 建议 ID | 标题 | 依据 | 要点 |
| --- | --- | --- | --- |
| **F-33** | 活动 122 子字段逐字段降级容错 | `c2e57985`/`48237bd9`（`transport.ts` +399） | 现在整包 decode 一遇 `invalid wire type` 就把 `growth_fund` 整块丢掉。做法：整包 decode 抛错时按字段 try-catch 重建 message，单字段失败只丢该字段并记 warn；配套用例锁「f12 单字段坏掉时 level/pending_gifts 仍在」 |
| **F-34** | `utils.ts` 补餐厅/活动/宠物模块标签 | `6eade882`（+8 行） | `core/src/utils/utils.ts:126-148` 的 `moduleMap` 与 `tagMap` 加 餐厅→restaurant / 活动→activity / 宠物→pet / 好友（close-friend→好友）；否则日志模块列全是 `unknown` |

### 玩法后端（6 条）

| 建议 ID | 标题 | 依据 | 要点 |
| --- | --- | --- | --- |
| **F-35** | 1054111 待缴学费自动降级结算 | `bdd1a070`/`7a15698c` | `RecallStudy` 抛 1054111 或文案「有待缴学费」时，改调 `payStudyTuition` 结算再继续；学费钻石扣费须走 `RESTAURANT_DIAMOND_PROTECTED` 保护（`tuitionItem.id===1004`）；阻塞态用 `clearStudyTuitionBlock` 清 |
| **F-36** | 极速偷师「优先主菜」 | `13b36246` | `compareStudyCandidate(a,b,preferMain)`；`preferMain = fastStudy`；`priorityCapReached` 追加 `typeof chosen.dish?.type==='main'` 条件；策略面板文案同步「优先主菜」 |
| **F-37** | 爆单计划空领判定 | `72e8c207`/`1b6d78b1` | 上游在 `mapGrowthTier` 里算 `groupLocked`/`claimedAllAvailable` 再修正 `canClaim`，避免对「已全领/组未解锁」的档位发起 claim 白跑；另含 `defer under load`（负载高时推迟本轮领奖） |
| **F-38** | 偷师好友建档 + 菜系等级筛选 + 外菜系自动收录 | `6eade882`/`c6699a2a`（`auto-social.ts` +635） | 好友侧建档（gid→餐厅快照），按菜系等级筛目标；偷师到本仓未收录的新菜自动写进 catalog |
| **F-39** | 通知领取调度统一 + 账号消费保护 | `39a7a279` | 把 `auto-social.ts`/`auto-staff.ts` 各自领通知收敛到单一调度入口；同账号内互斥，避免并发领 |
| **F-40** | 1000020 进场被拒按跳过、不误发离场 | `ceaabbcc` | 现在 `auto-social.ts:53` 把 1000020 当 `RETRY_USE_CODES` 重试；上游口径是「跳过该好友且不发 `LeaveScene`」，否则会在未进场时发离场刷失败 |

### 面板后端（4 条）

| 建议 ID | 标题 | 依据 | 要点 |
| --- | --- | --- | --- |
| **F-41** | 每日分享重复领取告警 + 未解锁轮询静默 | `b9dead2c`/`70b90385` | `core/src/utils/network.ts` +12 行做告警去重；`illustrated.ts`/`rare-shop-auto.ts`/`rare-shop.ts` 遇未解锁直接跳过不刷日志 |
| **F-42** | `scene-log-store` 场景日志存储 | `21ab0907` | 新建 `core/src/runtime/scene-log-store.ts`（184 行等价），接 `runtime-engine.ts`/`data-provider.ts`/`account-routes.ts` |
| **F-43** | 餐厅查询排队超时与加载卡住 | `f3619589`/`81f41ee9` | `automation-lock.ts` 已有，缺「排队超时后前端不再转圈」的 `web/src/stores/restaurant.ts` + `transport.ts` 超时口径 |
| **F-44** | 流水归因修正 + 经营/未归因拆分 + 筛选导出 | `a3d56a49` | 新建 `currency-ledger.ts` / `ledger-export.ts`，改 `operation-ledger.ts`/`commerce.ts`/`mall.ts`/`farm/api.ts` 等；15 文件级改造，工作量最大的一条 |

### 面板前端（3 条）

| 建议 ID | 标题 | 依据 | 要点 |
| --- | --- | --- | --- |
| **F-45** | iOS Safari 视口与下拉交互 | `6adeeb3b`/`28ed21e7` | `web/index.html` 加 `viewport-fit=cover`，`App.vue`/`Sidebar.vue`/`TopAccountMenu.vue`/`BaseSelect.vue` 补 `safe-area-inset-*` 与 `dvh`；上游 `docs/ios-safari-mobile-fix.md` 有完整清单 |
| **F-46** | 装修房间可视化比例/朝向 | `1d79f394`/`bf77238c` | 本仓只有 `BuildPartition.vue` 的「朝向」列；缺可视化房间比例渲染 + `RestaurantLevel.json`（上游 402 行）楼层数据 |
| **F-47** | `runtime-log.ts` 中文事件名 | `6eade882` | 新建 `web/src/utils/runtime-log.ts` 的 `RUNTIME_EVENT_LABELS`（约 80 条），别的地方只引用 |

### 宠物 / 社交（1 条待核）

| 建议 ID | 标题 | 依据 | 要点 |
| --- | --- | --- | --- |
| **F-48** | 宠物旅行结伴协议修复 | `adb12e79`/`e40a050a` | 上游 `core/src/proto/travelpb.proto`(14)/`activity-center/travel.ts`(280)/`utils/proto.ts`(1) 的结伴（`TravelGrowthFundOperateRequest`）修复需逐字段核；本仓 `travel-auto.ts` 已在但协议侧未对 |

---

## 四、明确不搬（附理由，避免下次重复讨论）

| 上游提交 | 不搬理由 |
| --- | --- |
| `ab241253` / `ad017ee2` / `413f965a` | 上游把餐厅自动化拆成 `budget.ts`/`policy.ts`/`round.ts`/`auto-budget.ts`/`auto-dishes.ts`/`auto-recipes.ts` 六个模块并重写 `restaurant-automation.ts`。本仓是单体 `core/src/services/restaurant/index.ts`（2695 行）+ `auto.ts`（463 行），整文件替换会打回已完成的 F-17/F-22/F-23。**功能点按需在单体里重写**，已在 F-20 备注里定为口径 |
| `39406ccc` / `57b2780a` | 纯 `web/tests/restaurant-ui.test.mjs` 断言，随功能搬 |
| `f9b19837` | 纯 merge 提交 |
| `3f15e4f5` | 4 行文案，依附 F-36（优先主菜）一起做才有意义 |
| `40940a1f` 的侧栏布局部分 | 本仓已走 `web/src/views/Restaurant.vue` 内嵌 tab + `web/src/components/restaurant/partitions/*` 路线，与上游共享侧栏是两种既定布局选择，**只跟 `scene-log-store`（F-42）不跟布局** |

---

## 五、车道汇总（谁该动）

| 车道 | 缺口数 | 任务 |
| --- | --- | --- |
| 通信协议 | 2 | F-33（122 逐字段降级）、F-34（模块标签） |
| 玩法后端 | 6 | F-35（1054111）、F-36（优先主菜）、F-37（爆单空领）、F-38（偷师建档）、F-39（通知调度）、F-40（1000020 跳过） |
| 面板后端 | 4 | F-41（分享告警）、F-42（scene-log-store）、F-43（排队超时）、F-44（流水归因） |
| 面板前端 | 3 | F-45（iOS Safari）、F-46（装修可视化）、F-47（中文事件名） |
| 宠物/社交 | 1 | F-48（结伴协议） |
| 质量医生 | — | 各条落地后补用例（可并入 F-26 的模式） |

**优先级建议（按「用户能立刻感知」排序）**：
1. F-45 iOS Safari —— 手机用户直接用不了，收益最高、改动最独立。
2. F-36 优先主菜 + F-40 1000020 跳过 —— 都是偷师链路上的白跑/失败日志，玩法后端小改动。
3. F-33 活动 122 逐字段降级 —— 协议健壮性，下一次版本更新就会踩。
4. F-35 1054111 —— 待缴学费卡住偷师，有真机路径可验。
5. F-37/F-38/F-39/F-41~F-48 —— 按车道排期。

---

## 六、盘点方法与可复现步骤

```bash
# 上游是 https remote，fetch 走 ssh 更稳
git fetch git@github.com:muyuewang/qq-farm-bot-404.git main:refs/heads/muyuewang/main
git log --oneline refs/heads/muyuewang/main -60     # 上游 HEAD = 7a15698c
git show <hash> --stat --format=""                    # 逐条看文件清单
git show <hash> --format="" -U2 -- core/src/proto     # 协议类看具体正负行
```

判定时以本仓 `dce1d263` 的实际代码为准（`ops_grep` 命中即已搬，零命中再判未搬），
**不以 `BOARD.md` 的进行中/待办栏为准**——该文件是生成快照，滞后于实际提交。

---

## 七、F-48 逐字段核对结论（上游 `adb12e79` / `e40a050a` → 本仓）

**结论：协议实现已在本仓，无需新增改动。** 上游这两条提交对旅行结伴协议的修复，
本仓已由 `a1f9c4f9`（WIP checkpoint，12-30 11:32）与 `8103b413`（12-30 12:35）落地，
且 `8103b413` 比上游更严（不猜默认行程序号）。本次只清理了合并遗留的 4 处重复注释块。

### 7.1 proto / utils/proto.ts：已同步

| 上游改动 | 本仓位置 | 状态 |
| --- | --- | --- |
| `travelpb.proto` `TravelReceivedInvite.state=1` 注释改为「邀请方行程序号 = 邀请方 TravelData.status，2026-12-27 实测 106」 | `core/src/proto/travelpb.proto:313-326` | 一致 |
| 新增 `message BuyGoodsReply { TravelData data = 1; }`（抓包 978B，非 shoppb 结构） | `core/src/proto/travelpb.proto:352-359` | 一致 |
| `PlaceItemRequest.field 5` 注释 | `core/src/proto/travelpb.proto:334-346` | 本仓更进一步：写明 5 = 行程序号、固定发 1 会回 1049018 |
| `utils/proto.ts` Travel 类型列表 +`BuyGoodsReply` | `core/src/utils/proto.ts:94`（→ `types.TravelBuyGoodsReply`） | 一致；`types.BuyGoodsReply`(`core/src/utils/proto.ts:232`) 仍是 `gamepb.shoppb.BuyGoodsReply`，两者不冲突 |

`GrowthFundOperateRequest` **上游没有改**（只是 `proto.ts` 类型列表里语义无关的相邻条目），
本仓 `core/src/utils/proto.ts:97` 已在册，无字段新增/改名，不存在静默失效风险。

### 7.2 travel.ts：9 个改动点全部在位

1. **删 `AcceptInvite`**：`const ACCEPT_INVITE_METHOD`、`acceptInvite()`、导出 `acceptTravelInvite` 均无；
   仅能力表保留 `acceptInvite: true`（`core/src/services/activity-center/travel.ts:1132`），与上游一致。
2. **`expiredInvites`**（`:135`）+ `readInvites` 过滤（`:840`）：`expiredInvites.get(row.uid) !== row.inviteCode.trim()`。
3. **`requestInviteList(method, type)`**（`:868`）：800/1600/3200ms 退避、`deps.invitesRetryDelays` 可注入、
   只对 `/1000032|网络繁忙|busy|timeout|超时/i` 重试；`findSentInvite` 与 `readInvites` 都走它。
4. **`normalizePlaceInput(input, guest = false)`**（`:1146`）：guest 只校验狗、返回空食物/玩具；
   `foodCount` 显式校验 `1..place_max`（默认 9）；`toyCount > foodCount` 拒绝。
5. **`placeItem` 行程序号**（`:1197`）：本仓 `8103b413` 版本 —— 未传行程序号时
   `resolveCompanionTripNumber()`（`:1181`）现读一次 `ListReceivedInvites` 按 `uid + invite_code` 取 `state`，
   取不到直接 `TRAVEL_INPUT_INVALID`，**不退回默认 1**（上游默认 1，只对第 1 趟行程碰巧成立）。
6. **`companionConfirmed`**（`:1293`）：仅同游时返回，判据 `data.companions` 含邀请人 uid。
7. **`findSentInvite → {readable, state?, pending?}`**（`:1313`）；`sendInvite` 里 `!readable` 返回
   `unverified: true`（`:1350`），不把名单限流误报成「服务端拒绝邀请」。
8. **`buyTravelFood`**（`:1940`）：`rpc('BuyGoods', 'BuyGoodsRequest', 'TravelBuyGoodsReply', ...)`，
   回包按 `{1: TravelData}` 取 `remaining` 当库存，`gained/cost` 由请求 + 配置表推算，`synced` 区分残帧。
9. **导出表删 `acceptTravelInvite`**：已无。

用例覆盖（`core/tests/travel-protocol.test.js`，58 条全绿）：被邀请方只带狗不带行囊 `:373`、
行程序号按名单回填 `:400`、找不到邀请则拒绝且不发 PlaceItem `:422`、1049018 转 `TRAVEL_INVITE_EXPIRED`
并过滤过期邀请 `:505` / `:541`、单人 1049018 原样抛出 `:563`、`companionConfirmed` 三态 `:397` / `:453`、
行程序号透传 106 + 非法值拒绝 `:478`、`unverified` `:947` / `:952`。

### 7.3 本次唯一改动（注释，无行为变化）

`a1f9c4f9` 的部分合并把 4 段 jsdoc 挪位后留下「孤儿 + 双注释块」，其中 `buyTravelFood` 上方那段
还在描述已废弃的 shoppb `get_items/cost_items` 结构（与 `:1932-1938` 的实网抓包结论矛盾）。
已按声明归位：`claimedSettleKeys` 注释移回 `:192` 之前、结算待领注释移回 `settleIsPending` 之前、
`tolerantDecodeReply` 两段合成一段、删除 `buyTravelFood` 上方重复段。
判定脚本（`*/` 紧跟 `/**`）复跑为 0 处。

### 7.4 顺带发现（不属 F-48，供排期参考）

本仓 `buildTravelActivity`（`core/src/services/activity-center/travel.ts:888`）用 `Promise.all`
并发发 7 个只读 RPC；上游同一函数已改成**串行读**，注释给的证据是并发会把网关压到整段无回包、
心跳连续 miss 5 次后账号 forced offline（2026-12-19 03:54 实测）。本仓 `request-priority.ts`
不做每账号 in-flight 上限，这条建议单独立项（网关并发，归口通信协议 + 玩法后端）。

---

## 八、F-49 核对结论：该取的是 `RestaurantFurniture.json`，不是 `RestaurantLevel.json`

**一句话：`RestaurantLevel.json` 是等级经验表，本仓已有同值数据且在用它，不取；F-46 要的
「楼层 / 占格 / 朝向 / 比例」在 `RestaurantFurniture.json` 里，这份才是缺口。**

上游 `1d79f394` / `bf77238c`（同一份内容，后者是 PR166 合并）在
`core/src/gameConfig/restaurant/` 下加了两个数据文件，性质完全不同。

### 8.1 `RestaurantLevel.json`（402 行）：不取

- 内容只有 `{level, exp}` 两列 × 100 级。
- 本仓 `core/src/activity-data/restaurant-2026122801.json` 的 `levels` 已经是 100 行，
  **逐级 exp 完全相同**（0 处不一致、0 处缺失，lv100 = 2930429600），另外还多了
  `totalLimit / employeeLimit / takeoutSales / baseWagePerHour / diningTimeMs / seatPatienceMs /
  spawnIntervalMs / enterIntervalMs`。
- 消费点也已存在：上游 `core/src/services/restaurant/model.ts:175 computeRestaurantLevelProgress(level, totalExp)`，
  本仓对应 `core/src/services/restaurant/index.ts:157 levelProgress(level, exp)`，数据来自
  `index.ts:1` 的 catalog import 与 `index.ts:113 levelByLevel`。
- 再放一份同样内容 = 双份真相，早晚漂移；F-46 的「比例 / 朝向」也不会因为这份文件到位而解锁。

### 8.2 `RestaurantFurniture.json`（1233 行 / 25606 字节 / 72 条）：已取进本仓

`core/src/gameConfig/restaurant/RestaurantFurniture.json`，与上游 sha256 逐字节一致
（`0f96a2ab8e196bc84985b925517761c6b57400c4622a95cf3b8d256f07ddcc61`），无 BOM、结尾带换行。

字段契约（照着上游 `model.ts` 的 `buildFurnitureGeometryMap` 与
`web/src/components/RestaurantDecorRoom.vue` 反推，踩坑点已标）：

| 字段 | 类型 | 语义 / 坑 |
| --- | --- | --- |
| `id` | number | 18010001 这种**数字**；本仓 `catalog.furniture` 的 id 是**字符串**，合并时必须两边 `String()` |
| `furniture_type` | string | 中文 11 类：桌椅/灶台/出餐台/地板/墙纸/门/学艺台/地毯/摆件/墙饰/招牌（映射见上游 `model.ts:54 FURNITURE_TYPE_CODES`） |
| `default_direction` | string | **中文**「右上 / 右下 / 左下 / 左上」，不是 1..4；上游按 `DIRECTION_NAME_TO_CODE` 转码（右上=1、右下=2、左下=3、左上=4） |
| `direction_mask` | number | 位掩码，`1 << (dir - 1)`；缺省时按 `default_direction` 补 |
| `grid_size` | object | `{width, height}`，**按 dir=1（右上）定义**；`dir=2 或 4` 时宽高互换（`RestaurantDecorRoom.vue:212 itemFootprint`） |
| `canDrag` | boolean | 58 条可拖、5 条不可拖 |
| `isNoraml` | boolean | 上游字段名本身拼错（Normal → Noraml），**按原样保留**，别自作主张改名 |
| `place_layer` | number | 层级，实测取值 1..7（地板/墙纸/门等层级不同） |
| `default_block_mask` | number | 遮挡位掩码 |
| `stateMap` | string | 里面是 JSON 文本（`"{\"601\":601,...}"`），要再 `JSON.parse` 一次；只有 3 条有 |
| `points` | string | `行:列:?` 分号分隔（如 `7:3:0:0;6:3:0:1`），只有 4 条有 |
| `score` / `default_skins` | number / string | 装饰分；皮肤 id 用 `;` 分隔 |

`grid_size` 分布：1×1 38 条、2×1 21 条、2×2 4 条、1×2 2 条、3×2 2 条、3×3 3 条、4×4 2 条。

与本仓现有数据的交叉验证（这才是取这份文件的理由）：

- 72 条 id **全部**能在 `catalog.furniture` 里找到（0 缺失）；
- `default_direction` 中文转码后与 `catalog.furniture.defaultDirection` **全等**（0 差异）；
- `direction_mask` 与 `catalog.furniture.directionMask` 全等（0 差异）；
- `place_layer` 与 `catalog.furniture.placeLayer` 全等（0 差异）；
- 增量就两项：**`grid_size`（占格）和 `canDrag`**（另有 4 条 `points`、3 条 `stateMap`、`default_block_mask`）。
  本仓这份抓取快照当初漏了占格，所以可视化目前无法还原真实占地。

### 8.3 落地与打包

- `core/package.json` 的 `pkg.assets` 与 `files` 已经是 `src|dist/gameConfig/**/*` 通配，新增子目录
  `restaurant/` **不需要改打包配置**。
- 由 TS 静态 import（上游写法 `import restaurantFurnitureRows from '../../gameConfig/restaurant/RestaurantFurniture.json'`）
  时 `resolveJsonModule` 会把 JSON 一起产出到 `dist/gameConfig/restaurant/`（dist 已 gitignore）。
- 运行时 `getResourceRoot()`（`core/src/config/runtime-paths.ts:11`）在 dist/打包后仍指回 `src`，
  所以 `getResourcePath('gameConfig')` 也能读到它。

### 8.4 还没接上的一环（F-46 的真实前置，不属 F-49）

本仓 `core/src/services/restaurant/index.ts` 的家具 DTO 目前**没有** `gridWidth / gridHeight /
defaultDirection / directionMask / canDrag / placeLayer` 任何一个字段，只有 `catalog.furniture`
的 `defaultDirection / directionMask / placeLayer` 原始条目。上游是靠 `model.ts` 的
`buildFurnitureGeometryMap()`（那条 +307 行 diff 的主体）把这份 JSON 转成 `gridWidth/gridHeight/
defaultDirection/defaultDirectionName/directionMask/canDrag/placeLayer` 塞进 DTO 的。

所以 F-46 的可视化要真跑起来，还需要**玩法后端**在 DTO 里透传这组几何字段；面板前端在那之前
只能照上游 `RestaurantDecorRoom.vue:39 FALLBACK_FURNITURE_SPECS` 的写法按家具基 id 硬编码兜底
（那份兜底表只覆盖 20 来个基 id）。

### 8.5 朝向语义：只有 4 个朝向，靠「水平镜像」而不是旋转（F-46 不许按 dir×45° 猜）

出处：上游 `1d79f394:web/src/components/RestaurantDecorRoom.vue`（下表行号均指该文件）。

```ts
// :133-144
const DIRECTION_LABELS = { 1: '右上 ↗', 2: '右下 ↘', 3: '左下 ↙', 4: '左上 ↖' }
const DIRECTION_ARROWS = { 1: '↗',      2: '↘',      3: '↙',      4: '↖' }
```

- **direction 取值只有 1..4**（`direction_mask` 的 bit0..bit3），没有 5..9，更没有角度。
  淘宝/家具 UI 上的「0..9」只是旧数字输入框的 `min=0 max=9` 上限，不是真实枚举。
- **旋转实现是水平镜像**：`isSpriteFlipped()`(:600-670) 判定后由 `spriteImgStyle()`(:673) 输出
  `{ transform: 'scaleX(-1)' }`，**不是 `rotate()`**。判定规则按家具类别分档（墙面素材按 zoneId 105/106
  决定是否镜像；桌椅 `18010001` 在 dir=1/3 镜像；灶台在 dir=2/3 镜像；地毯/摆件的镜像方向取决于
  它自己的 `default_direction`）。所以「按 dir 算角度再把图片转过去」是错的，素材本身是等距斜视图。
- **占格**：`itemFootprint()`(:213-220) 明确「官方 `grid_size` 按 dir=1（右上）定义；dir=2 或 dir=4 时宽高互换」。
- **可转方向**：`allowedDirections()`(:538-550) = `direction_mask` 取位 `mask & (1 << (d-1))`；
  墙面类特例：门/墙纸固定 `[1]`、招牌 `[2,3]`、其余墙面 `[1,2]`。
- **旋转顺序**：`rotateSelected()`(:1323-1336 非墙面分支) 按 `allowedDirections` **升序**取下一个，
  换向后宽高互换可能越界，于是用 `zoneBounds(zoneId)` 把 x/y clamp 回房间内(`:1355-1363`)；
  墙面家具不是换朝向而是 105 东北墙 ↔ 106 西北墙 之间换区，并重算 `wallDirectionFor()`。
- **墙面朝向推导**：`wallDirectionFor(item, zoneId)`(:552-560) = 取
  `spec.direction_mask & ZONE_RULES[zoneId].dirMask` 的最低位；兜底 105 →（招牌 3 / 其余 1），其他 → 2。

### 8.6 房间矩形/比例不在任何 JSON 里——上游是 .vue 硬编码常量

面板后端 F-51 的原计划「只读 `RestaurantLevel.json` 做 DTO 归一化（楼层 id/名称、房间矩形 width/height/比例、
zone 对应）」在数据层不成立：**房间矩形根本不在 JSON 里**，上游写在 `RestaurantDecorRoom.vue`：

```ts
// :100-131 —— 抄自官方 RSTRestaurantZone.json（含 dirMask）与 RSTRestaurantFurnitureOverlap.json
const ZONE_RULES = {
  101: { name: '厨房',   types: [2,4,8,9],      dirMask: 15 },
  102: { name: '大厅',   types: [1,4,8,9],      dirMask: 15 },
  103: { name: '出餐区', types: [3,4],          dirMask: 15 },
  105: { name: '东北墙', types: [5,6,10,11],    dirMask: 5  },
  106: { name: '西北墙', types: [5,10,11],      dirMask: 10 },
  107: { name: '学艺区', types: [4,7,8],        dirMask: 15 },
}
// :578-596 房间矩形（格坐标闭区间，g.cols/g.rows 来自 grid）
101 厨房  : x 3..5      y 5..rows
102 大厅  : x 7..cols   y 3..rows
103 出餐区: x 6..6      y 3..rows
105 东北墙: x 3..cols   y 2..2        （一行）
106 西北墙: x 2..2      y 3..rows     （一列）
107 学艺区: x 3..5      y 3..4
default  : x 3..cols    y 3..rows
```

`dirMask` 的含义：`5 = bit1|bit3` → 只允许方向 1/3（右上、左下）；`10 = bit2|bit4` → 只允许 2/4（右下、左上）。

等距投影与画布缩放（`grid` computed :283-334 与 `proj` :514-520）——**比例就来自这里，不是 JSON 字段**：

```
STAGE_W=1000(:25)  STAGE_H=700(:26)  MIN_FLOOR_COORD=3(:27)
初始网格 12×12（坐标 3..14），上限 26；roomCols=cols-2, roomRows=rows-2, sumSpan=roomCols+roomRows
tw = min(32, 860/sumSpan, 580/(sumSpan/2 + 102/32))      // 单格半宽
th = tw/2                                                 // 2:1 等距
wallH = (102/32)*tw                                       // 官方 128×128 墙纸切片：正面宽 32px、高 102px
mid  = (2*3 + cols + rows)/2
cx   = 1000/2 - ((cols-rows)/2)*tw
cy   = 700/2 + wallH/2 + 8
proj(x,y) = { x: cx + (x-y)*tw, y: cy + (x+y-mid)*th }
```

`grid` 的列/行上限来自 `props.expansion`（`expX/expY` 格数，0..10 → `14+expX`）；本仓
`core/src/services/restaurant/index.ts:849-853` 的 `expansion` 只有 `{ level, nextLevelCost }`，
**没有 x/y 格数**，所以 F-46 现阶段只能走 `else` 兜底分支（`maxX=maxY=14`，即 12×12）。

因此房间矩形这组常量要么由 F-51 直接抄进它新建的 `core/src/controllers/admin/restaurant-levels.ts`
（推荐：矩形是「给 web 看的展示常量」，放 DTO 构造处最省事），要么再开一条数据文件——但不要再指望
`RestaurantLevel.json` 里有这些字段。

### 8.7 本仓数据与上游 `ZONE_RULES` 的差异

`catalog.zones` 有 7 条（101 厨房 / 102 大厅 / 103 出餐区 / 104 街区 / …），`allowedFurnitureTypes`
与 `ZONE_RULES.types` 一致；但 `catalog.zones` **没有 `dirMask`**，而 104 街区在上游 `ZONE_RULES` 里
不存在（不可编辑区）。所以 zone 的 `dirMask` 只能从本节 8.6 的常量表取，`catalog.zones` 拿不到。

---

## 九、F-41 核对结论：上游 `b9dead2c` 四处改动，本仓三处已在树里，一处不适用

上游 `b9dead2c`（jooe 12-30 00:41，PR151，`70b90385` 合并）共 9 个文件；看板点名的四个是
`core/src/utils/network.ts`(+12)、`core/src/services/illustrated.ts`(+10)、
`core/src/services/rare-shop-auto.ts`(+17)、`core/src/services/rare-shop.ts`(+6)
（另有 `illustrated-automation.ts`(+17)、`share.ts`(+35) 与 3 个测试）。

### 9.1 已经在树里的（`a1f9c4f9` WIP checkpoint 带入）

| 上游 hunk | 本仓位置 | 状态 |
| --- | --- | --- |
| 图鉴未解锁 1013002 列为预期码 | `core/src/services/illustrated.ts:75` `const ILLUSTRATED_LOCKED_CODE = 1013002;`，`:84-85` / `:92-93` 两个 `sendMsgAsync` 传 `expectedErrorCodes: [ILLUSTRATED_LOCKED_CODE]` | 已等价 |
| 稀有商店未开放 1004015 列为预期码 | `core/src/services/rare-shop.ts:70` `const SHOP_NOT_OPEN_CODE = 1004015;`，`:76-77` `RefreshShopInfo` 传 `expectedErrorCodes: [SHOP_NOT_OPEN_CODE]` | 已等价 |
| 稀有商店自动化遇未开放静默跳过 | `core/src/services/rare-shop-auto.ts:208-215` `RARE_SHOP_NOT_OPEN_CODE` + `isRareShopNotOpenError()`（同时认 `error.code` 与 message 里的 `code=1004015`）；`:241-248` 命中即 `return { skipped: 'not_open', bought: [], push: null }`，日志按 `notOpenLoggedDay.get(accountId) !== dateKey` 每天一条、且是 `log`（info）不是 `logWarn` | 已等价 |
| 网络层按预期码抑制告警 | `core/src/utils/network.ts:375` `loginGameScene(globalSceneId, options?: { expectedErrorCodes?: readonly number[] })`；`:490` 构造 `expectedErrorCodes`；`:615-619` `const expectedError = !!pending && pending.expectedErrorCodes.has(errorCode);` + `if (errorCode !== 0 && !expectedError) { logWarn('错误', ...) }` | 已等价 |
| 每日分享已领取静默（社交后端车道） | `core/src/services/share.ts:70` `ALREADY_CLAIMED_ERROR_CODE` 进 `expectedErrorCodes`；`:95` / `:138` 两处 `log('分享', '分享礼包今日已领取', ...)` | 已有，未动 |

### 9.2 不适用的一处：牧场场景解锁探测（1045002）

上游 `network.ts` 的另一半 diff 是：`sendLogin` 里「牧场不在 `unlockedSceneIds` 时主动
`await loginGameScene(2, { expectedErrorCodes: [1045002] })` 探测一次，成功补回解锁缓存；失败时若
`code === 1045002` 降级成 `log('登录', '牧场场景尚未解锁')`，否则才 `logWarn('登录', ...)`」。

本仓 `core/src/utils/network.ts:1075-1120` 的 `sendLogin` **没有这个探测**：登录引导只
`await loginGameScene(1)`（`:1106`），全仓 `grep 1045002` = 0 处；牧场是否解锁由
`core/src/services/ranch/transport.ts:87` 读 `network.getUserState().unlockedSceneIds.includes(2)` 判断。
既然不存在探测调用，就没有「每轮登录刷一条 warn」的问题，**不硬加一段探测**（加了反而多发一次 RPC）。

### 9.3 另一处上游文件本仓不存在：`illustrated-automation.ts`

上游同提交给 `core/src/services/illustrated-automation.ts` 加了 `LOCKED_BACKOFF_MS = 60 * 60_000`
（未解锁后退避 1 小时）与 `lockedLogged` 去重。本仓**没有这个文件**：`illustrated.ts` 只导出
`getIllustratedSnapshot / getMutantIllustratedStatuses / claimIllustratedRewards / clearIllustratedNew`，
自身不含任何 `logWarn`；调用点只有 `core/src/core/worker.ts:1599` 的 `case 'getIllustratedSnapshot'`
与 `core/src/controllers/admin/farm-routes.ts:390`（按需查询，不是轮询）。因此 1013002 在本仓不会刷屏，
无需引入退避调度。

### 9.4 全仓扫描

`grep -rn "未解锁\|未开放\|功能未开" core/src --include=*.ts | grep "logWarn\|log("` 只剩
`core/src/services/rare-shop-auto.ts:243` 一条（已是 info 级）。其余未解锁路径都不落日志。

### 9.5 本次改动

源码零改动（四处已等价）；新增 `core/tests/unlock-poll-silence.test.js` 5 条用例把行为锁住：
图鉴 4 个 `GetIllustrated*` 调用都带 `expectedErrorCodes` 含 1013002、`RefreshShopInfo` 带 1004015、
网络层 `expectedError` 判据（源码断言）、稀有商店 not_open 静默且同账号同天只记一条日志、
非未开放码（1002000）仍按 error 落 warn。

## 十、F-50 结论：首屏只读 RPC 改成串行 + 跨调用闸门，不需要「每账号 in-flight 上限」

上游 `buildTravelActivity()` 用 `Promise.all` 并发 7 个只读 RPC，注释里给了事故证据：并发把网关压到
整段无回包，心跳连续 miss 5 次后账号被 forced offline（2026-12-19 03:54 实测）。

### 10.1 本仓改法（对齐上游，但比上游多一层）

- `core/src/services/activity-center/travel.ts` 的 `buildTravelActivity()` 拆成
  `buildTravelActivity()`（串行闸门）+ `buildTravelActivityOnce()`（逐条 `await`）。
- 逐条串行：`GetTravelInfo` → 背包 → `GetDogInfo`（trip）→ `GetDailyQuota`（memory）→ `GetDiaries`（memory）
  → `GetCardBook`（memory）→ `GetMap`（memory）→ 邀请列表两条。`trip` 分区只走 3 个 RPC。
- 跨调用闸门（上游没有）：`activityReadTail` 把并发的分区刷新串成一条链。面板总览 + 行程/明信片同时刷新、
  或面板刷新撞上 `core/src/services/travel-auto.ts:371` 的自动化调用时，网关侧同一时刻仍只有 1 个只读请求在飞。
  只有逐条 `await` 挡不住这种「两次调用各 7 条、共 14 条」的叠加。

### 10.2 为什么不给 `core/src/utils/request-priority.ts` 加「每账号在途上限」

运行模型里不存在「一个进程多条连接 + 多账号共用一个队列」：每个账号一个 worker 进程
（`core/src/runtime/worker-manager.ts:134 createWorkerProcess()` → `fork()`），进程内连接是单例
（`core/src/utils/network.ts:137 let currentConnection: ConnectionContext | null = null`，
`isCurrentConnection()` 在 `core/src/utils/network.ts:436` 用 `currentConnection === context` 判定）。
所以在途预算本来就是**进程级 = 账号级**：业务 3 + critical 2（心跳/ACE 各留 1），`farm`/`friend` 各 1，
`background` 1 且仅在网关空闲时。再叠一层每账号上限只是把同一个数字写两处。

真正的风险是**单个逻辑读的扇出**，修在调用方（travel.ts）而不是排队层；`request-priority.ts` 本次零改动，
已从 F-50 的 scope 移除。

### 10.3 验证

新增 `core/tests/travel-activity-serial-read.test.js` 3 条（在途计数器锁死峰值）：
单次 `getTravelActivity()` 的 8 个 RPC 顺序固定且在途峰值 = 1；三个分区并发进来峰值仍 = 1；
`getTravelTrip()` 只发 `GetTravelInfo`/`GetDogInfo`/两条邀请列表。全量 core test 1133/1133/0，
`tsc --noEmit` exit 0。串行纪律也写进 `docs/network-concurrency.md` 的「单个业务调用内的扇出」一节。

## 十一、F-53 结论：活动中心 7 个服务补显式归因（上游 `6166df88`）

### 11.1 上游到底改了哪些文件

`6166df88 fix(ledger): 货币流水按请求显式归因并补齐活动文案` 改 25 个文件，其中活动中心是
`charity.ts` / `pet-diary.ts` / `qingmei.ts` / `qixi.ts` / `stellar.ts` / `travel.ts` / `winter-wish.ts`。
**本仓没有 `winter-wish.ts`（雪乡围炉），这个活动从未接入**，所以实际落地是 7 个文件。
上游同提交里 `autumn-activities.ts` / `milk-tea.ts` / `muge-activity.ts` / `weather-activity.ts` /
`share-reward-activity.ts` / `travel-auto.ts` 不在本条范围（F-54/F-55 已覆盖商业线与好友线）。

### 11.2 key 规则只有一份（不再各写各的）

`core/src/utils/ledger-attribution.ts` 由玩法后端在 F-44（`4d4df049`）随农/牧场写入点一起落地，
本仓比上游多支持一个 `direction: 'none'`（配合 `core/src/services/currency-ledger.ts:317 isNonCausalTrace`）。
key 形态固定为 `域.来源模式.动作[:商品]`：

- 没有来源上下文（面板手工点）→ `manual`，前缀用各服务给的 `defaultSource`；
- `runWithLedgerSource('宠物旅行自动', …)` 包起来的自动化 → `auto`，前缀换成后台任务名。

活动中心这边一律调 `buildLedgerAttribution`，**不另造 key 拼装逻辑**。`travel.ts` 里保留的
`travelLedgerAttribution(action, detail, summaryAction, method, goodsId)` 只是个薄包装（固定
`domain: 'travel'` + 默认来源「宠物旅行」），内部仍然走同一个构造器，避免和 commerce/friend 的键规则漂移。

### 11.3 落了哪些写操作

| 文件 | 动作 | 键 |
| --- | --- | --- |
| `charity.ts` | 领种子 / 捐爱心 / 每日公益礼包 / 进度奖励 | `charity.*.claim_seed` `donate_love` `daily_gift` `progress_reward:<target>` |
| `pet-diary.ts` | 投喂、寻宝、领比熊、手记、种子礼包、刷新/更换锦囊、开宝藏、夺宝补偿、兑换 | `petdiary.*.<action>[:goods]` |
| `qingmei.ts` | 领黑布林种子 / 开始酿造 / 出售紫琼酿 | `qingmei.*.claim_seed` `start_brew` `settle_brew` |
| `qixi.ts` | 鹊桥阶段奖励 / 赠鹊羽香囊 | `qixi.*.bridge_claim` `gift_sachet:1025` |
| `stellar.ts` | 星砂商店兑换 / 点亮星宿 | `stellar.*.exchange:<goods>` `light_constellation` |
| `travel.ts` | 出行、邀请、看护犬派驻/收回、明信片解锁/赠索/收卡/同意/谢绝/已读、初始道具、图鉴奖励、来信、结算、买食物、战令 | `travel.*.*`（16 处调用点，`rpc()` 新增可选 `ledgerAttribution` 参数透传） |
| `yishuhuanfu.ts` | 领红薯种子 / 卖蜜薯 / 收购提成 / 兑换 / 分享 | `yishuhuanfu.*.*[:goods]` |

**只读请求一律不声明归因**（`GetTravelInfo`、`GetCardBook`、邀请列表等），否则账本会把「刚完成的
explanation」挂到别人身上；`travel.ts` 的 `rpc()` 在没有归因也没有限流退避时仍然传 `undefined`
options，不伪造空对象。

### 11.4 验证

新增 `core/tests/activity-ledger-attribution.test.js` 7 条：构造器的 manual/auto 键与前后缀、
`goodsId` 进键、`direction` 不乱补、charity 写操作真的下发 hint、travel 战令与买食物的键与文案、
只读分区不带归因、`ClaimInitialItem` 这类写操作仍带 hint 但不多带 `expectedErrorCodes`。
`pnpm -C core typecheck` exit 0；`pnpm -C core build:ts` 后全量 `node --test tests/*.test.js` = **1189/1189/0**；
7 个改动文件 `eslint` 错误数与改前逐文件相同（`travel.ts` 9 条、`yishuhuanfu.ts` 4 条都是既存问题，未新增）。
