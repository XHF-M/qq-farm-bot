# 上游功能移植记录（2026-12-23）

对照仓库：`muyuewang/qq-farm-bot-404`。本地与之分叉于 `44ab9091`（2026-11-16），
本地缺整套 `currency-ledger` 流水体系，且大量前端文件与上游不同名
（本地 `RanchMallPanel.vue` ↔ 上游 `RanchMarketPanel.vue`，本地设置页为
`views/Settings.vue` + `components/settings/AutomationSettingsForm.vue` ↔ 上游 `AccountFeatureSettings.vue`），
因此**不能 cherry-pick，只能逐条手工移植**。

## 已实现

### 1. 好友牧场放蚊子 / 抚摸节流（上游 `8a0e08cf`）

- `core/src/services/ranch/friends.ts`
  - `automateFriend()` 新增第 6 个参数 `pacing?: { delay?, maxMosquitoPerSlice? }`。
  - 默认延迟：放蚊子 350–650ms、抚摸 150–300ms（`randomDelay`），只在 `status === 'confirmed'` 后等待。
  - 单个 5 秒巡查切片最多成功投放 `RANCH_MOSQUITO_MAX_PER_SLICE = 4` 只蚊子，
    达到上限立刻 `return { results, times, yielded: true }` 让路；`progress.pending` 保留断点，下一个切片续跑。
- 测试：`core/tests/ranch-friend-mosquito-pacing.test.js`（2 项，从上游原样落地）。

### 2. 稀有商店广告未完成错误码（上游 `aa09acab`）

- `core/src/services/rare-shop.ts`：新增 `AD_NOT_COMPLETED_CODE = 1044006`，
  `mapAdError()` 映射为 `RARE_SHOP_AD_NOT_COMPLETED`（「广告未观看完成」）。
- `core/src/services/rare-shop-auto.ts`：该错误与「次数用完 / 旧版不可用」同为终止分支，
  标记本轮次已处理，不再每 30 分钟重试；自动购买照常执行。

### 3. 稀有商店未知刷新失败退避（上游 `aa09acab`）

- 状态新增 `refreshFailures` / `nextRefreshAt`。
- 第 1 次失败退避 1 小时、第 2 次 4 小时、连续 3 次（`RARE_SHOP_MAX_REFRESH_FAILURES`）后停止本轮次刷新；
  刷新成功或换轮次清零。

### 4. 稀有商店超变图鉴筛选（上游 `d7bae0b1`）

- `core/src/config/gameConfig.ts`：新增 `getMutantIllustratedFruitIdsBySeedId(seedId)`，
  沿 `Plant.mutant_effect_plant`（格式 `5:1120112:1`）递归收集可达植物果实，
  只保留 `Illustrated.json` 里 `illustrated_type === '超变图鉴'` 的果实 id，带环检测与缓存。
- `core/src/services/illustrated.ts`：新增 `getMutantIllustratedStatuses()`，
  读 `GetIllustratedListV2(type = 2)` 得到 `fruitId → unlocked`。
- `core/src/services/rare-shop-auto.ts`：开关开启时先读一次图鉴状态（同一轮刷新前后复用），
  读取失败或为空则本轮 `skipped: 'error'`，既不买也不刷新；
  候选种子必须至少有一条映射明确为 `unlocked === false`。
- 配置：`types/config.ts`、`models/store/shared-state.ts`（本地无上游 `account-config-rules.ts`）、
  `web/src/stores/setting.ts`、`web/src/views/Settings.vue`（三处默认对象）、
  `web/src/components/settings/AutomationSettingsForm.vue`（开关 + 说明文案）。
- 日志事件 `稀有商店超变图鉴筛选` 已补进 `web/src/constants/log-filters.ts`。

### 5. 牧场集市折扣展示（上游 `d24454fe` 的折扣部分）

- `core/src/services/ranch/state.ts`：`market()` 按 `discount_price` **严格低于** `cost_count`
  且在有效期内判定 `discounted`；起止时间为 0 视为全程有效，毫秒时间戳（>1e11）自动换算秒；
  新增下发 `originalPrice` / `discounted` / `discountStartTime` / `discountEndTime`，`price` 仍是应付单价。
- `web/src/utils/ranch.ts`：新增 `discountLabel(original, price)`（bigint 精确算折数，保留一位小数），
  `mapMarketGood()` 透传折扣字段并对旧后端缺字段的情况按「无折扣」处理。
- `web/src/components/ranch/RanchMallPanel.vue`：折扣商品显示「折扣中」徽标（`title` 显示截止时间）、
  划线原价 + 红色折后价 + 几折标签。

### 6. 附带修复：密友等级按亲密度反推（本地问题，非上游）

`CloseFriend.relation_level`（f10）等于 1 时 proto3 不序列化，旧代码无脑回落 1 级，
导致 670 亲密度仍显示「1 级」。现按官方 `FriendIntimacyLevel.json`
（本级增量 100/400/900/1500，累计门槛 100/500/1400/2900）反推，取 `max(服务端值, 反推值)`。

## 未实现（附原因）

| 上游 | 内容 | 阻塞点 |
| --- | --- | --- |
| `6166df88` + `34eab250` | 货币流水按请求显式归因（27 文件 +1247 行） | 本地完全没有 `currency-ledger.ts` / `ledger-attribution.ts` / `request-context.ts` 增强，需先整体引入流水体系 |
## 第二轮补充移植（2026-12-23 晚）

### 7. `bc3d5c39` 稀有商店独立卡片

上游把账号设置页的模块卡片网格（`AccountFeatureSettings.vue`）里补回「稀有商店」独立卡片
（排在神秘商人之后、日常与活动之前），并补 `summaryTags/moduleEnabled/setModuleEnabled` 三个分支。
本地没有该文件，但**等价物早已存在**：`web/src/components/settings/AutomationSettingsForm.vue`
里稀有商店就是独立 `section.farm-card`（amber 星标图标 + 独立标题「稀有商店」+ 4 个开关 + 说明/提示），
顺序同样紧跟神秘商人之后，且全部开关名、默认值（总开关关 / 金币开 / 钻石关 / 提醒关）都已齐备。
无需新造模块卡片层；仅补一条回归锁（`web/tests/rare-shop-ui.test.mjs`）断言该卡片是独立 `section`、
不并入神秘商人卡片、卡片内包含全部 `rare_shop_*` 开关。

### 8. `955389ec` 宠物卡金币 / 金豆豆购买

- `core/src/services/pets.ts`：`getPetPurchaseOffers()`（商店 3 → 仅 1001/1005 → 余额/限购/解锁）、
  `purchasePet()`（入参 → 图鉴/已拥有/背包已有卡 → 商品匹配/货币/解锁/限购/价格漂移 → `buyShopGoods` → 刷新图鉴），
  `PET_PURCHASE_CURRENCIES = [1001, 1005]`；`PET_OBTAIN_CONDITIONS` 文案订正为商店价。
- `core/src/controllers/admin/farm-routes.ts`：`GET /api/pets/shop`、`POST /api/pets/purchase`；
  `runtime/data-provider.ts` + `core/worker.ts` 两个 case（本地无上游的 `worker-api.ts`）。
- `web/src/utils/pet-shop.ts`（新）：本地无 `formatCurrencyAmountByLabel`，自写 `formatAmount()` 千分位；
  `getPetPurchaseInfo()` 隐藏/禁用原因优先级：价格未确认 → 未解锁 → 已达限购 → 余额不足。
- `web/src/stores/pet.ts` + `web/src/components/PetPanel.vue`（本地替代上游 `Pet.vue`）：
  新增 `petShop/petShopLoading/petShopError/buyingDogId/fetchPetShop/purchasePet`，行按钮显示「购买 / 不可买原因 / 购买中」，
  购买走 `ConfirmModal` 二次确认。
- `web/src/constants/log-filters.ts`：补 `['购买宠物卡']`（否则 log-filters 测试红）。
- 测试：`core/tests/pet-purchase.test.js` 6/6；`web/tests/pet-shop-purchase.test.mjs` 7/7。

### 9. `8cecf5cd` / `da53e6a1`（PR #120）背包智能种植 `bag_smart`

- 新增 `core/src/config/activity-seed-priority.ts`：`ACTIVITY_SEED_RULES`（琼酿换万金 → 20017 黑布林，复用本地
  `isQingMeiActivityActive`）+ `getActiveActivitySeedIds(nowSec)`。
- `core/src/types/config.ts`：`PlantingStrategy` 增 `'bag_smart'`；
  `BagSeedFallbackStrategy = Exclude<PlantingStrategy, 'bag_priority' | 'bag_smart'>`。
- `core/src/models/store/shared-state.ts`：`ALLOWED_PLANTING_STRATEGIES` 增 `bag_smart`，回退白名单同时排除 `bag_smart`。
- `core/src/services/farm/planting.ts`：
  - 导出 `plantingDeps` 可注入依赖对象（默认指向真实实现），单测可无网络驱动真实调度；上游文件里的
    `plantingDeps` 改造照搬，但只覆盖本地存在的依赖（无 `farmLedger` / `prioritize2x2Crops` / `prioritizeGrowthTasks` / `growth-planting`）。
  - `plantFromBagSeeds` 新增 `priorityList / allowedSeedIds / strategyLabel` 选项；日志 strategy 跟随 `strategyLabel`；
    `uncertain` 时**无条件**停止商店回退（原实现 `seed.requiredLevel <= stateLevel` 才停 → 高等级种子被服务端拒后会误购，现已移除 `stateLevel`）。
  - 新增 `selectBagSmartPlan()`（纯函数）与 `plantFromBagSmart()`：活动种子 > 经验/时 > 金币/时；非活动背包种子经验/时
    低于“当前金币买得起的最佳商店种子”则留包不种；经验相同比金币（背包毛收益 vs 商店净收益）；背包入选种子种完剩余空地回退 `max_exp`。
  - `autoPlantEmptyLands` 增加 `bag_smart` 分支（在 `bag_priority` 之前）。
  - 商店购买侧等级门槛保留不动（等级只限购买/解锁，不限种植）。
- 前端：本地无 `StrategySettingsTab.vue` / `useStrategySettings.ts`，改在 `web/src/views/Settings.vue`
  （策略设置）：选项首位加 `bag_smart`、加蓝色规则说明块、加策略选种预览文案分支；
  `web/src/views/Analytics.vue`：策略名、最佳作物置空、说明块。
- 测试：本地新建 `core/tests/planting-bag-smart.test.js`（13 项）：纯 `selectBagSmartPlan` 6 项 + 活动种子窗口 1 项
  + 枚举/标签 1 项 + `plantingDeps` 完整性 1 项 + 集成 3 项（金币果跳过买秋菊 / 活动黑布林先种且不确定不买 / 经验蘑菇不买）
  + 等级门槛 2 项（高等级背包种子照试、不确定不回退；商店购买仍保留等级门槛）。上游 `planting-level-gate.test.js`
  里依赖 `growth-planting.ts` / 2×2 优先 / `farmLedger` 的用例本地无对应实现，已裁掉；其余语义合并进本文件。
- 前端测试：新建 `web/tests/planting-bag-smart-ui.test.mjs`。

## 未实现（附原因）

目前用户指定的三项已全部落地；仍待处理的只有：

| 上游 | 内容 | 阻塞点 |
| --- | --- | --- |
| `6166df88` + `34eab250` | 货币流水按请求显式归因（27 文件 +1247 行） | 本地完全没有 `currency-ledger.ts` / `ledger-attribution.ts` / `request-context.ts` 增强，需先整体引入流水体系 |
| `d1cf1a0e` + `a3b4a0d0`（PR #121） | 神秘商人自动购买筛选 + 余额不足提醒（19 文件 +1241 行） | 本地无 `mystery-shop-policy.ts`、`MysteryShopAutomationFields.vue`，筛选策略与前端字段整体缺失 |

## 验证

- `core`：`tsc --noEmit` 通过；`tsc --incremental false` + `tools/record-build.cjs` 已重编译 `core/dist`。
- `core` 全量 `node --test tests/*.test.js`：696 项，685 通过，11 项失败均为同一批历史遗留（红玫瑰选择器 / 邮箱时刻 / 施肥 1001025 / 土地 21 / 未知条件 / 商城限额 / 会话平台版本 / wall-clock / QQ·微信场景 ×3）。
- `web` 全量 `node --test tests/*.test.mjs`：98 项，97 通过，唯一失败 `purchase-count.test.mjs` 为 2026-12-09 已确认的历史失败。
- `web`：`vue-tsc --noEmit` 通过。
- 注：本地 Node 已升到 `22.23.4-6`，测试命令须用 `/c/Users/Administrator/.workbuddy/binaries/node/versions/22.23.4-6/node.exe`（旧 `22.22.2-3` 目录已不存在）。
