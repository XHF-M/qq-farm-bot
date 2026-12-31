# 餐厅（常驻玩法，2026-12-28 上线）适配记录

> 客户端版本 `1.19.0.2_20261228`，100 包 `wx5306c5978fdb76e4`。餐厅是**常驻玩法**，不是限时活动；
> 目录里只有开业战令 `2026122801`、成长基金 `2026123001`、`2026123101` 挂在活动中心。

## 1. 协议（已反解，无需抓包）

- 文件：`core/src/proto/restaurantpb.proto`（1564 行）
- 规模：21 enum / 215 message / 7 service / **57 RPC**（209 message + 21 enum + 57 RPC 由生成脚本产出，另 6 个手写补：内联 Empty + 5 个场景背包消息 GetBagRequest/GetBagReply/GetBagTabRequest/BagTabInfo/GetBagTabReply）
- 来源：100 包 `game.js` 里内嵌的 protobufjs 静态 module（`u.restaurantpb=((l={}).XxxService=function(){...},l)`），
  用 `.capture/dump-restaurant-proto.cjs` 逐 message 解析 decode/encode 函数，
  再用 `.capture/gen-restaurant-proto.cjs` 拼 proto 文本。
- 交叉验证：`.capture/verify-proto-tags.cjs` 用客户端 encode 里的 `t.uint32(<tag>)` 反推 wire tag，
  核对 639 个字段，**proto 与客户端零不一致**（脚本报的 6 处 wire 不符是误判：repeated/map 用
  `uint32(tag).fork()`，脚本把 fork 后的 tag 当顶层 tag 记了）。
- 服务划分：

| Service | RPC 数 | 主要用途 |
| --- | --- | --- |
| `RestaurantService` | 5 | create / rename / getRestaurant（主状态） |
| `RestaurantRecipeService` | 12 | 菜谱进度、选菜系、补货、上架、回收 |
| `RestaurantBuildService` | 13 | 布局、家具库存、扩建、装修评分 |
| `RestaurantStaffService` | 11 | 雇员工资、招聘候选、调岗 |
| `RestaurantSocialService` | 6 | 蹭饭、清垃圾、社交道具 |
| `RestaurantStudyService` | 9 | 偷学（派遣/曝光） |
| `RestaurantOrderService` | 1 | processOrders（**唯一落金币/经验**） |

- 运行时注册：`core/src/utils/proto.ts` 把 `restaurantpb` 下 215 个 message 全部以 `Restaurant<Name>` 注册
  （共 210 个，多出的是 `Empty`），新增 RPC 不必再改注册表。

## 2. 配置表

- 全在 `rstRes` bundle 的 `rstconfig/` 目录（不在 mainscene），共 55 张。
- 下载：`node tools/download-game-config.js --bundle rstRes --path-prefix rstconfig/`
  （该工具已通用化：`--bundle` / `--path-prefix`；同资源可能以 JsonAsset + TextAsset 双登记，重复 path 跳过不报错）。
- 裁剪后落库：`core/src/activity-data/restaurant-2026122801.json`（385KB）
  - `levels` 100 / `cuisines` 8 / `dishes` 450 / `ingredients` 78 / `staff_tiers` 3 / `buffs` 41
  - `zones` 7 / `furniture` 72 / `furniture_level_need` 152 / `deco_type_a` 5 / `deco_type_b` 7
  - `takeout` 3 / `social_cfg` 5 / `tasks` 24
- 关键道具：`1034` 美食金币、`1061` 爆单积分；`RSTRestaurantCfg` 限定店名 2~7 字。

## 3. 后端接线

链路（与其它活动一致）：

```
activity-center/restaurant.ts (createRestaurantService)
  → services/activity-center.ts (实例化 + 导出 12 个方法)
  → core/worker.ts (case 'restaurant*' 分发)
  → runtime/data-provider.ts (callWorkerApi 包装)
  → controllers/admin/activity-center/restaurant-routes.ts
```

HTTP 接口（全部要 `x-admin-token` + `x-account-id`）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/activity-center/restaurant` | 主状态 + 背包 + 菜谱汇总 |
| GET | `/api/activity-center/restaurant/recipes` | 菜谱按菜系分组 |
| GET | `/api/activity-center/restaurant/staff` | 在岗 + 候选 + 工资概览 |
| GET | `/api/activity-center/restaurant/build` | 布局 + 家具库存 + 布局方案 |
| GET | `/api/activity-center/restaurant/automation` | 自动化快照（可结算数/垃圾数/雇员数） |
| POST | `/api/activity-center/restaurant/orders/process` | 结算到点订单 |
| POST | `/api/activity-center/restaurant/dish/restock` | `{slot}` 或 `{all:true}` |
| POST | `/api/activity-center/restaurant/dish/replace` | `{slotId,dishId}` |
| POST | `/api/activity-center/restaurant/dish/recycle` | `{slotId,dishId,count}` |
| POST | `/api/activity-center/restaurant/trash/clean` | 清垃圾 |
| POST | `/api/activity-center/restaurant/wage/claim` | `{employmentIds?}`，空=领全部 |
| POST | `/api/activity-center/restaurant/offline/claim` | 离线结算（内部走 processOrders） |

注意：`ProcessOrders` 是唯一真正把金币/经验写进账号的入口；客户端模拟顾客离席后必须调一次，
否则订单一直挂在 `open_orders` 里。

## 4. 前端

- 目录绑定：`activity-gameplay-registry.ts` 加 `restaurant` adapter（activityIds `2026122801/2026123001/2026123101`，priority 97）。
- gameplay 模块：`web/src/components/activity/gameplays/restaurant/index.ts`，5 个页签
  `overview / recipes / staff / build / auto`。
- 面板：`web/src/components/activity/RestaurantActivityPanel.vue`，自拉 5 个 GET，写动作走 POST。
- 注册：`gameplays/index.ts` 的 `gameplayModules` + `inferGameplayKey`；`ActivityCenter.vue` 加分支并跳过 `loadDetails`
  （餐厅自己拉数据）；`stores/activity-center.ts` 的 `ActivityTabKey` / `ActivityGameplayKey` 加 `restaurant`。

## 5. 自动化（12 个巡查开关默认全关）

> 口径（2026-12-30 F-01 核对）：巡查开关集合是 `core/src/services/restaurant/auto.ts:24-37` 的
> `RESTAURANT_AUTOMATION_KEYS`（12 个），`isRestaurantAutomationEnabled` 是「任一为 true 即开」。
> `restaurant_auto_task_growth` / `restaurant_auto_task_daily` 默认 **true**，但不在该集合里（走任务模块，不触发餐厅巡查）；
> 另有 `restaurant_check_minutes`(10) / `restaurant_check_max_minutes`(20) / `restaurant_restock_threshold_percent`(0) 三个数值键。
> `restaurant_auto_seat_customers` 原默认值为 `true`（`core/src/models/store/shared-state.ts:165-166`），与注释/本文档矛盾，
> 会让每个账号默认就开餐厅巡查并上报 PlaceOrder；已裁定改为 `false`（注释「默认关」对）。

`core/src/services/restaurant/auto.ts`，巡查间隔是随机区间（默认 10~20 分钟）、首跑 240 秒、步骤间 900ms：

| 开关 | 执行前检测（不满足就记跳过日志，不发 RPC） | 动作 |
| --- | --- | --- |
| `restaurant_auto_claim_offline` | `hasOfflineSettlement` | 领离线收益（走 processOrders 入账） |
| `restaurant_auto_process_orders` | `readyOrderCount > 0`（上一项已结算则跳过） | `ProcessOrders` |
| `restaurant_auto_restock` | `restockSlotCount > 0`（已解锁、已上架、有容量，且 `Math.round(remaining/capacity*100) <= restaurant_restock_threshold_percent` 的槽位；阈值默认 0 表示「不满就补」） | `RestockDish all=true`，补满到 `capacity` |
| `restaurant_auto_clean_trash` | `trashCount > 0` | `CleanTrash` |
| `restaurant_auto_claim_wage` | `staffCount > 0` 且 `unclaimedWage > 0`（读不到概览时按可领处理） | `ClaimWage` 领全部 |
| `restaurant_auto_study_recall` | `study.recallingCount > 0`（`recall_ready_at` 已过或已学满） | `RecallStudy` 逐条 |
| `restaurant_auto_study_tuition` | `study.payableCount > 0`（`payable_tuition.count > 0`） | `PayStudyTuition` 逐条 |
| `restaurant_auto_study_expose` | `study.exposableCount > 0`（`learner.can_expose`） | `ExposeLearner` 逐条 |
| `restaurant_auto_study_dispatch` | `study.studyingCount === 0`（按 `StudyState(DONE=2/SETTLED=3)` 或 `end_reason > 0` 判定记录已结束，只数真在学的；另有「学时早过完还没学满 = 卡住」的 600 秒宽限，见 §5.0 第二批之后的 F-08 修复） | `autoDispatchRestaurantStudy()` |

- 偷学四开关默认全关：学费是真实支出、曝光是社交动作。只有开了偷学开关才会多读两个 RPC
  （`GetStudyDispatches` + `GetHostLearners`），由 `getRestaurantAutomationSnapshot({study:true})` 控制。
- 自动领任务：`restaurant_auto_task_growth`（成长任务 500001+）与 `restaurant_auto_task_daily`（日常 600001–600003）
  默认开，由任务模块（`core/src/services/task.ts`）读取，不属于巡查开关，不影响 `isRestaurantAutomationEnabled`。
- 已知缺口（F-16）：餐厅每日分享礼包（`core/src/services/restaurant/share.ts`，`share_id=204`，固定奖 `80041:1`）
  只有手动入口，没有自动化开关；牧场侧有自动流程可参照。未获用户确认前不开工。
- 自动派学（`autoDispatchRestaurantStudy`）：目标来自好友模块缓存的已知 gid（`getEffectiveKnownQqFriendGids`），
  逐个问 `GetStudyCandidates`，挑「同菜系 → 熟练度空间最大」的菜派出；每轮最多试 3 个 host，
  失败的 host 记 30 分钟冷却，避免反复打无餐厅/无权限的好友。

- 巡查间隔：`restaurant_check_minutes`（下限）/ `restaurant_check_max_minutes`（上限），1–60 整数分钟，
  默认 10 / 20；每轮结束后在区间内随机取下一次间隔，上限等于下限即固定间隔。
   校验在 `core/src/config/restaurant-automation.ts`，`applyConfigSnapshot` 与 `normalizeAccountConfig` 都有数值分支
   （否则会被布尔兜底写成 `true`）。
   补货阈值 `restaurant_restock_threshold_percent`：0–99 整数、默认 0（等价旧行为「不满就补」），
   仅当槽位剩余百分比 <= 阈值时才补且补满；`normalizeRestaurantSetting` 对非法值抛 `INVALID_CONFIG`，
   读取时由 `restaurantRestockThresholdPercent()` 夹到 0–99。
- 定时器：`worker.ts` 用 `setTimeoutTask` 链（`scheduleRestaurantNextTick`）而不是固定 `setInterval`；
  `syncStatus().nextChecks.restaurantRemainSec` 上报下次巡查剩余秒数。
- 快照字段（`getRestaurantAutomationSnapshot`）：`readyOrderCount` / `trashCount` / `restockSlotCount` / `restockSlots` /
  `dishSlotFills`（全部候选槽位带 `percent` / `needsRestock`）/ `restockThresholdPercent` /
  `unclaimedWage`（多调一次 `GetEmployOverview`）/ `hasOfflineSettlement` / `staffCount` /
  `finishedCount` / `stalledCount`。
- 槽位 DTO 修复：proto 里 `DishSlots.main_slot / side_slot` 是 **repeated DishSlot**，字段是 `remaining / capacity`
  （不是 `count`）；旧实现读 `slots.main / slots.side` 且读 `count`，槽位恒为空。

## 5.0 展示口径修复（2026-12-28 第二批）

三处面板 bug 的根因与口径，都有单测锁（`core/tests/restaurant-display.test.js`）：

| 现象 | 根因 | 口径 |
| --- | --- | --- |
| 「家具库存」空白 | `GetBuildInventoryReply.furnitures` 是 `repeated **Furniture**`(instance)，字段 `instance_id / item_id / level / placement / skin.skin_id`，**没有** `furniture_id / skin_id / count`；旧代码读这三个不存在的字段 → 每项全 undefined | 按 `item_id` 聚合成 `{furnitureId, furnitureType, name, score, count, skins[]}`，另给 `instances`（原始实例）、`skinIds`（已解锁皮肤）、`totalCount` |
| 图鉴图片显示不全 | 图鉴只用 `defaultSkins[0]`，而皮肤表里每件家具有 1~15 个皮肤（72 件共 146 个 skin） | `getRestaurantBuild` 的 `catalog.furniture[].skins` 带出全部皮肤（来自 `RSTRestaurantFurnitureSkin`），前端一张卡并排 2 个皮肤图标 + 「还有 N 款皮肤」；另带 `furnitureSkinSets`（5 套皮肤套装） |
| 未解锁槽位看不到 | `GetRestaurant.dish_slots` 只回**已解锁**槽位，配置里 6 个（3 主餐 + 3 配餐） | `dishSlotsDto` 按 `RSTRestaurantDishSlot` 补齐全部槽位：未解锁给 `unlocked:false` + `unlockLevel` + `dishId:'0'`，前端只展示不给按钮；另给 `unlockedCount / totalCount` |
| 菜谱只显示当前菜系 | `GetAllRecipeProgress` 只回**当前菜系**的菜（约 50 道），其它 8 组一条不回 | `getRestaurantRecipes` 以 `RSTRestaurantDish`（450 道）为骨架合并进度：没进度的行 `hasProgress:false` + `unlockLevel`（从 `cond` 的「餐厅等级:N」解析），前端按菜系折叠、默认展开当前菜系 |

- 槽位解锁等级（`restaurant-2026122801.json` 的 `dish_slots`）：1 号主餐 Lv1、2 号主餐 Lv10、3 号主餐 Lv30、
  4 号配餐 Lv2、5 号配餐 Lv20、6 号配餐 Lv40（`capacityByLevel` 逐级给容量）。
- 图标容器改 `aspect-ratio: 1/1` + `object-fit: contain`（原写死 `height: 64px`），窄卡片里不再压扁。
- 偷学 UI：偷学操作独立成 **「偷学」分区**（`/restaurant/study`），支持手动召回、交学费、曝光；
  该分区头部是手动派学：好友列表来自 `GET /api/friends/cache`（只读 Worker 缓存、不打协议），
  **缓存为空时自动回源 `GET /api/friends?forceSync=true` 同步一次**（刚扫码登录时缓存是空的，
  只读缓存会得到「没有好友数据」），另有「刷新好友」按钮强制回源。
  点好友 → `POST /api/restaurant/study/candidates {hostGid}` 拉候选（同菜系 / 熟练度 / 可学 +N / 节省学费 / 时长）→
  「派学」→ `POST /api/restaurant/study/dispatch {hostGid, dishId}`。自动化页开关分组里另有偷学四开关。

### 5.1.1 分区职责（概览只读）

| 分区 | 路由 | 职责 |
| --- | --- | --- |
| 概览 | `/restaurant` | **只读**：等级/金币/装修分、**下次巡查倒计时**、出餐槽位状态（含「待补货」标记）、营业状态 chips、Buff 与访客、偷学摘要 chips；只留「去营业 / 去偷学」跳转，不挂任何写操作 |
| 营业 | `/restaurant/business` | **可执行动作**（待结算订单 / 垃圾 / 离线结算 / 待补货槽位 四张卡）+ 所有经营动作：结算订单、逐槽位补货 / 全部补满、领离线收益、清垃圾、领工资；附在座订单与到点时间 |
| 偷学 | `/restaurant/study` | 四段固定顺序：派学（选好友 → 选菜 → 派学，带学费放最上）→ 别人在学我（曝光）→ 我在学（进行中 + 已到点待召回，召回 / 交学费）→ 已经学过（已召回 / 已中断的历史，只读）。页头下方是 **行动带**（28px 主指标「到点可召回」+ 最早等待时长 + 去派学），把唯一会过期的动作提到首屏；到点行带左侧 4px 琥珀条 + 淡琥珀底 |
| 菜谱 / 雇员 / 装修 / 自动化 | 同名路由 | 原样保留（自动化页只剩开关与定时巡查，「可执行动作」已挪到营业） |

> 动机：概览既是首页又放按钮，很容易「看状态时顺手点了一个会花食材 / 花学费的按钮」。
> 状态与动作分离后，概览只承担「我现在怎么样」，动作页承担「我要做什么」。


## 5.2 定时接入

接线：`worker.ts` 的 `runRestaurantTick` / `scheduleRestaurantNextTick` / `startRestaurantTimer` / `stopRestaurantTimer`，
开关变更后 900ms 立即跑一次。默认值在 `models/store/shared-state.ts`（`ALLOWED_AUTOMATION_KEYS` 由默认对象自动派生）。

## 5.1 图标资源

- 来源：游戏 CDN 两个 Cocos bundle 的 native PNG（`food` = 菜品贴图 `texure/main/<菜系>/dish_<n>_<variant>`，
  `furniture` = 家具图标 `icon/<skinId>`）。
- CDN 路径要「虚线 UUID」：bundle `config.json` 里 uuid 是 22 位压缩形式，前 2 位 hex + 其后每 2 位 base64 解 3 位 hex，
  拼成 8-4-4-4-12，路径 `https://cdn-resource.nqf.qq.com/release/remote/<bundle>/native/<uuid前2位>/<uuid>.<hash>.png`。
- 下载：`node tools/download-restaurant-assets.js`（读 `.capture/cfg-food.json` / `.capture/cfg-furniture.json` 清单）
  → `web/public/restaurant-assets/dishes/<dishId>.png`（450 张）、`web/public/restaurant-assets/furniture/<skinId>.png`（146 张）、
  `web/public/restaurant-assets/ingredients/<ingredientId>.png`（36 张，`--only ingredients`）。
- 配料图标三种来源（`RSTRestaurantIngredient.icon`，共 78 个）：
  - `texure/shicai/food_00xx` → 辅料（花椒/豆瓣酱/蚝油…37 个）走 CDN 下载到 `restaurant-assets/ingredients`；
    其中 `1999036 石耳`（food_0036）**游戏包里就不存在**，前端回退首字占位。
  - `model/v4/Crop_<n>_Seed` → 作物（32 个）。
  - `texture/<itemId>` → 牧场产物（鸡蛋/牛奶/鸡鸭鹅羊牛猪 9 个）。
  - 后两类直接用 `/game-config/seed_images_named/seed_images/<ingredientId>.png`（id 就是 ingredientId，本地 1716 张已覆盖）。
- 前端：菜谱行 / 出餐槽位用 `/restaurant-assets/dishes/<dishId>.png`，家具库存 / 图鉴用
  `/restaurant-assets/furniture/<skinId>.png`，试做已猜中的配料用 `ingredientIconUrl()`（按 `iconSource` 分流），
  加载失败回退首字 / 图标占位。
- 菜谱页：菜品图放大到 52px（`object-fit: contain`），菜系分组头带 3 道招牌菜缩略（`cuisines[].signatureRecipeIds`），
  分组**默认全部展开**（折叠只作手动收起用；默认只展一组会被误认为「菜谱显示不全」）。
- 图鉴：每件家具的**全部皮肤**都铺开（`tile__skins` 改 `grid auto-fill minmax(38px)`，不设上限），
  卡片 hint 显示「共 N 款皮肤」（早前只并排 2 个 + 「还有 N 款」仍然被当成不全）。

## 6. 测试

- `core/tests/restaurant-proto.test.js`：7 服务 / 57 RPC、关键 message 字段号锁、空请求与补货/上架的 wire 字节。
- `core/tests/restaurant-auto.test.js`：开关全关不动作、未开业跳过、无订单不空转、离线后不重复结算、单步失败继续、并发不重入、
  补货/工资预检跳过、巡查间隔随机区间与 1–60 校验、偷学快照只在开开关时读、偷学四动作的预检与执行。
- `core/tests/restaurant-display.test.js`：槽位补齐未解锁（6 个 + 解锁等级 + 排序）、家具库存按 `item_id` 聚合与皮肤展开、
  偷学三个计数（可召回/待交学费/可曝光）、菜谱按配置铺满 450 道（9 组 = 8 菜系 + 通用配餐）、配料 iconSource 分流。
- 全量：`node --test tests/*.test.js` → **747 passed / 12 failed**（759 测；12 条为历史遗留，与餐厅无关）。

## 7. 待办

- 真机验证：需要账号登录游戏后跑一次 `GET /api/restaurant`、`GET /api/restaurant/build`、`GET /api/restaurant/study`，
  确认 `dish_slots` / `Furniture` / `GetHostLearners` 回包与反解一致。
- 开业（create/rename/selectCuisine）暂未接面板，需在游戏内完成。
- 手动派学已支持（「偷学」分区），好友列表 `friends/cache` 空时自动回源同步（真机验证通过，10 个好友）。
- **偷学 1054114 未解决**：`GetRestaurantVisitorView` 兜底已实测证伪 —— 对能拿到候选码的好友，访客视图虽然返回成功，
  但重试 `GetStudyCandidates` 仍回 `1054114`。该码在客户端枚举里是 `RestaurantStudyNotInStore`（服务端文案「不在对方餐厅内，需先进入好友餐厅」），
  说明它要的是「当前会话真的处于对方餐厅店内」的状态，而餐厅协议组（`RestaurantService` / `Study` / `Social`）里**没有任何 enter/visit 类 RPC**，
  访客视图只是只读快照。下一步只能抓包真实客户端「进好友餐厅」的完整调用序列（餐厅 UI 在运行时下载的子包里，100 包只解出 main 子包，静态找不到调用点）。
  现状处理：`withVisit` 两条都失败时抛第一次的 1054114（比访客视图的 1054003 更贴近真实原因），自动派学按 host 打冷却跳过，UI 提示「这位好友暂时学不了」。
- `ProcessOrders` 请求体已补 `timestamp`、回包改读 `receipts / rejected_checkouts`，真机验证 `1000020` 已消失（返 `processed:0`，因当前无在座订单）。

## 8. 活动 122（成长基金）子字段 f12 解码修正（F-18）

- 现象：`ActivityListReply` 里活动 122 的 `growth_fund` 子字段整块降级，`pending_gifts` 全丢，日志报
  `invalid wire type 6 at offset 3`（我们的复现体首字符不同时报 `wire type 7`，同一类错误）。
- 根因：`core/src/proto/milk-tea.proto` 的 `GrowthFundPendingGift.gift_id` 原标 `int64`，但实机 f12 形态是
  `msg(1:2,5:0,6:2,7:0,8:0,9:0)` —— field 1 的 tag 是 `(1<<3)|2`，**wire type 2 = string**。标 int64 后解码器把字符串的
  长度与正文当成 varint/tag 继续往后读，偏移 3 处读到非法 wire type，整个子消息解失败并降级。
- 修正：`string gift_id = 1;`（与上游 `muyuewang/qq-farm-bot-404` d3dfc1c7 一致，同一抓包样本）。
- 影响面：全仓无消费点（`gift_id` / `pending_gifts` 在 `core/src`、`web/src` 内零引用），只影响解码，不需要把数值当字符串改写。
- 验证：最小构造体 `f12:w2:msg(1:2 "gift_6f1234…", 5:0 1798650000, 6:2 "note", 7:0 1, 8:0 1, 9:0 1220537209)`
  用 `gamepb.activitypb.ActivityBodyGrowthFund` 解码 → `level=8`、`pending_gifts.length=1`、
  `gift_id='gift_6f1234567890abcdef1234567890'`（typeof string）、`confirm_deadline_at=1798650000`、`state=1`；
  同一字节用 `int64 gift_id` 的临时 schema 解码则抛 `invalid wire type ... at offset 3`（反向对照）。
- 待补用例（交质量医生 qa 车道）：把上面的最小构造体固化成仓库用例，锁 `gift_id` 为 string 且 `pending_gifts` 不降级。

## 9. 好友餐厅装饰花（送花）真机定论（F-64，抓包 2026-12-31 09:09）

抓包归档：`tools/capture-20261231/README.md`（14 个 websocket 文件 / 2024 帧；证据帧 54 条在
`tools/capture-20261231/evidence.jsonl`，打码规则同 2026-12-30 那份）。
下面「`214:192`」= 文件 `1798679383562604-214-1-websocket.reqable` 的第 192 帧。

### 9.1 链路（三帧，与代码里的 `auto-social.ts runGiftDecor` 一致）

```
214:161 REQ  VisitService.EnterScene  {host_gid, global_scene_id:3, reason:2}
214:173 REQ  CloseFriendService.CheckIntimacyWeeklyLimit {gid, item_id:6021}
214:174 RESP   → {uid, period_start:"1798387200", period_end:"1798992000", flag:"1"}   ← 无 remaining
214:190/191    客户端摆之前又查了一次，同样无 remaining
214:192 REQ  ItemService.Use {item:{id:"6021",count:"1"}, target:{host_gid, use_config_id:"602106"}}
214:196 RESP → used_items 6021×1 + items 1104×30 + restaurant.social_items[{instance_id:"41",
               item_id:"6021", placer_gid, expires_at:"1798765810", use_config_id:"602106", x:"18", y:"18",
               placer_avatar_url}]
214:216 REQ  VisitService.LeaveScene {host_gid, global_scene_id:3}
```

- `use_config_id` 与 `core/src/config/restaurant-automation.ts:62-66` 的映射一致（6021→602106、6022→602206、6023→602306）；
  农场互动道具 6011 则是 `use_config_id:"0"`，且**不需要进场景**（`196:130` 的 Use 目标 host 与同文件 `196:101` 的
  `VisitService.Enter` host 不是同一个人）。
- 回包分流：装饰花奖励走 `items`（`1104` 餐厅经验 ×30），互动道具走 `social_reward`（`1101` 种植经验 ×30）。
- 有效期不是同一个数：装饰花 `expires_at` = 摆放时刻 **+24.01h**（`214:196`）；小兔子看
  `FarmSocialEventsNotify.expire_time − timestamp` = **72h**（`196:136`）。旧注释里的「≈ +6.7 小时」
  只对 2026-12-30 那批样本成立，别当常量用；该处已按本节改准（F-66，
  `core/src/services/restaurant/auto-social.ts:25`）。

### 9.2 定论：装饰花 6021/6022/6023 没有周亲密度限额，只有日限

| 证据 | 帧 |
| --- | --- |
| 全抓包 2024 帧里 `CloseFriendIntimacyChangeNotify` 只有 2 条，`item_id` **全是 6011**；摆花前后（`214:192→216`）没有任何亲密度推送 | `196:132`、`214:75` |
| `CheckIntimacyWeeklyLimit(item_id=6021)` 回包**没有 `remaining` 字段**；同一时刻 `item_id=6011` 的回包有 `remaining:"18"` | `214:174`、`214:191` vs `196:129` |
| 装饰花的限额在 `ItemUseDailyNotify` 的 `type=602106` 分组：`{item_ids:["602106","602206","602306"], limit:"100"}`，摆放前无 `current`（=0）、摆完 `current:"1"` | `214:13`/`214:74` → `214:193` |

周额度本身按**自然周（周一起）**：`period_start=1798387200`（2026-12-28 00:00）→ `period_end=1798992000`（2027-01-04 00:00）。
6011 的余量语义链：`196:129` `remaining=18` → 用一发 `196:132` `weekly_remaining=8`（`weekly_gained=10`）
→ 再用一发 `214:75` `weekly_gained=8` 且 **`weekly_remaining` 整条缺省**（8−8=0，proto3 不序列化零值）。

**推论（对 `auto-social.ts` / `close-friend.ts` 的口径）**：
1. 送花流程**不该**用 `CheckIntimacyWeeklyLimit` 判「本周已满」——装饰花没有这个维度，回包本来就不填 `remaining`；
   把它读成 0 会让送花永远走「已满跳过」（已开 F-65 由社交后端修）。
2. `remaining` 缺失在 proto3 下有**两种**含义：装饰花=没有该维度；6011 这类互动道具=已归零。只能按 `item_id` 分类解释。
3. 日限口径以本抓包为准是 `limit:"100"`（4 个连接里 `type=602106` 全是 100）；旧注释写的 `1000` 是笔误，
   已按本节改准（F-66，`core/src/services/restaurant/auto-social.ts:37`），并写明三色共享每日 100 次。

## 10. 偷师（RestaurantStudyService）第二批抓包定论（F-69，抓包 2026-12-31 10:15）

抓包归档：`tools/capture-20261231b/README.md`（21 个 websocket 文件 / 2386 帧；证据帧 30 条在
`tools/capture-20261231b/evidence.jsonl`，打码规则同前两份）。下面「`214:178`」= 文件
`1798679351073922-214-1-websocket.reqable` 的第 178 帧。

### 10.1 先写缺口：发起偷师 / 交学费 在四批抓包里都没有帧

- 2386 帧里 `RestaurantStudyService` 只有 `GetStudyDispatches`(8 对)、`GetHostLearners`(6 对)、`RecallStudy`(1 对，37)。
- **`DispatchStudy` / `GetStudyCandidates` / `PayStudyTuition` 在四批抓包里一帧都没有**（12-30、12-31、本批全 0）。
- dispatch 47 的 `start_at` = 2026-12-31 10:06:53 落在抓包窗口内，但抓包是断档的（12-31 09:09 那段之后直接跳到 10:15:06），
  没有对应请求帧；45 的召回（≈09:26:18）和 46 的发起（09:26:43）同样落在断档里。
  → **「发起偷师」是在没被抓包的客户端（手机）上点的**，`DispatchStudy` 等协议字段仍只能按 proto 保留，不能说已实测。

### 10.2 `GetStudyDispatches` 字段语义（8 快照合并 31 条，dispatch 17..47）

- `state`：`1`×1（47）、`3`×30；`2`(DONE) 只在 12-30 13:59 快照的 37 上出现。`has_red_dot` 只在有 state=2 时为 `true`。
- `end_reason`：`2`×27、`3`×1（45）、`5`×2（18、36）、缺省×1（47）。`host_type`：`1`×19（5 位 NPC gid 27770/21393）、缺省×12（掩码好友 gid）。
- `tuition` 字段 31 条全缺省；每次回包最多 21 条，窗口随新记录滑动。
- **量化关系（31 条实测）**：
  - `plan_study_sec == 360 × expected_proficiency`（31/31）
  - `recall_ready_at == start_at + 30000`（30 秒，31/31）
  - `pending_proficiency == floor(learned_sec / 360)`：47（560→1）、45@09:09（376→1）、37（1440→4）
  - `protection_end_at − start_at` **不是常量**：300s×11、360s×4、600s×16；12-29 多为 300s，12-30 起多为 600s，12-31 全 600s。
    成因无证据（与 expected/host_type 无关），**别把「10 分钟保护期」当常量**，直接用字段值。
  - `learned_sec` ≈ 墙钟经过秒数：47 在 `287:32`/`287:107`/`287:153` 三次快照 523→537→560。
- **`end_reason` 三种实测**：`2`=学满（learned==plan 且 gained==expected，27 条）；`3`=主动召回（45：1384/1800、gained 3<5，
  `floor(1384/360)=3`）；`5`=被清退（18、36：都 learned==plan 且 gained==expected，**学满后被清退仍全量落账**）。
- **state 2→3 链路（37）**：`28:213` state=2、pending=4、无 gained → `28:285` REQ `{dispatch_id:"37"}` →
  `28:286` RESP `{end_reason:2, learned_sec:"1440", gain_result:{gained_proficiency:"4", total_proficiency:"4", proficiency_full:true}}`
  → 之后 `116:130` state=3、gained=4、end_reason=2、pending 消失。结算走 `RecallStudy`，不是 `PayStudyTuition`。

### 10.3 `GetHostLearners`：`payable_tuition` 首次有实例

- `28:218` 空 `learners`（12-30 README §② 的样本）。
- `116:131`/`127:175`：1 个 learner `gid:"101****10"`、dish 1903004、learned 1200/1200、pending 3、`payable_tuition {id:"1034", count:"1000"}`。
- `196:179`/`214:118`/`214:229`：1 个 learner `gid:"128****17"`、dish 1903003、learned 720/720、pending 2、`payable_tuition {id:"1034", count:"600"}`。
- `daily_tuition_cap` 恒 `{id:"1034", count:"20000"}`；`daily_tuition_earned` 6 个回包全缺省（零值省略）。
- `HostLearner.dispatch_id` 恒 `"1"`，与自己的 dispatch 编号不是同一套，不能 join。
- 与 `core/src/services/restaurant/index.ts:2200-2227`（`hostLearnerDto.payableTuition`）对得上。

### 10.4 对既有口径的修正

| 旧口径 | 新口径（以本节为准） |
| --- | --- |
| 12-30 README §②「`payable_tuition` 无实例」 | 本批有 2 个实例（1034:1000、1034:600） |
| 口头/简报「`protection_end_at` = start+600s（10 分钟保护期）」 | 非常量：300/360/600s 三种，12-29 多为 300s，12-30 起多为 600s |
| 12-30 README §② 只写 `end_reason=2` | 补 `3`（召回，部分到账 `floor(learned/360)`）与 `5`（清退，学满后仍全量落账） |
| 12-30 README §② 未量化时间字段 | `recall_ready_at = start+30s` 恒成立；`plan = 360×expected` 恒成立 |

与 `web/src/components/restaurant/RestaurantPanel.vue:623-635` 的 `studyEndReasonText` 映射一致；
`core/src/services/restaurant/index.ts:2090-2121` 的 `isStudyDispatchFinished`（`end_reason>0` 即结束）与本批 18/36/45 一致；
`studyTuitionDue`（`pendingProficiency>0` 且 `!canRecall`）与 47「进行中 pending=1 但 recall_ready 已过」不会误判一致。

## 11. 离线收益与会话（2026-12-31 实网实测）

### 11.1 结论

- 餐厅营业收益**持续自动入账**：在线、离线都按同一速度往 `wallet.coin` / `profile.exp` 里加，
  不需要点「领离线收益」，`GetRestaurant.restaurant.offline_settlement` 字段**服务端一直不下发**（两次真离线均为空）。
- 配置门槛（`.capture/rstconfig/allconfig/RSTRestaurantCfg.json`）：
  `OFFLINE_SETTLE_THRESHOLD_SEC=120`（离线 2 分钟触发）、`OFFLINE_SETTLE_POPUP_MIN_SEC=900`（15 分钟才弹窗），
  实测离线 6 分钟 / 21 分钟回来字段仍为空 → 这两个值只是客户端弹窗门槛，或服务端结算结果不经该字段返回。
- 实测数据（账号 fh_hf，2 次真离线：杀进程断 WS → 重连）：

| 时间点 (UTC) | 事件 | 餐厅金币 | 经验 |
| --- | --- | --- | --- |
| 06:16:00 | 停进程前最后一次读 | 981,936 | — |
| 06:16:39 | 杀进程（离线开始） | — | — |
| 06:38:05 | 重启进程后自动重连（免扫码，缓冲区刷新 Code 成功） | — | — |
| 06:39:23 | 重连后读 | 1,030,565（+48,629） | — |
| 06:43:45–06:46:49 | 在线 20s 采样 ×9 | 每次 +742（≈131k/时） | 每次 +502（≈90k/时） |

  离线 21.3 分钟按在线增速折算 ≈ 46.5k，与 +48.6k 吻合 → 离线期间一样在入账（含 06:16 前 39s 的在线段）。

### 11.2 其它口径

- `business_forecast` 真实字段：`sell_out_at_ms / coin_per_hour / exp_per_hour / orders_per_hour`；
  实测在线增速（≈131k 金币/时）比 `coin_per_hour`（≈103k）高约 27%，口径未反解（可能不含雇员 buff / 按不同库存权重），只做展示。
- 顾客完全由客户端驱动：`ProcessOrders{orders:[{place_id, client_order_id}]}` 才落座，`open_orders` 空就是空；
  模拟落座（「招待顾客」）已下线，UI 只保留到点订单待办 + 一键结算。
- `claimRestaurantOffline`（`/api/restaurant/offline/claim`）仅在服务端真的下发 `offline_settlement` 时才会发
  `ProcessOrders`（`allowEmpty` 路径保留兼容），平时是空操作。
- 会话：停止/启动账号会让已用过的 Code 立即失效（WS 400）；但扫描后保存的登录缓冲可被自动重登刷新 Code，
  杀进程 ≥ 2 分钟后重启，`POST /api/accounts/1/start` 会触发自动刷新并连上，无需重新扫码。

## 12. 上游搬运：爆单计划双轨映射 + 开业大吉按天折叠（2026-12-31，参考 muyuewang 5872b19a..2fc83ca4）

- `5872b19a`（爆单计划免费/进阶奖励轨道映射）→ 已搬进 `core/src/services/restaurant/actions.ts`：
  - 真实回包（抓包 2026-12-31 idx193）是 `growth_fund.groups` 双轨：group 1（免费，unlocked/level 有值）与
    group 2（进阶）各有 45 个档位，**两组的档位都用 `reward(3)` 承载本轨道奖励**、`free_reward(5)` 恒空；
    旧实现把 group 1 的 `reward` 当成进阶奖励、两组分开各出一行 → 面板 90 行且免费/进阶错位。
  - 现按 `mapGrowthTrackTier` 逐组读 `reward`，`mergeGrowthTrackTiers` 按同一 `tierId` 合并成 45 行；
    顶层 legacy `fund.tiers` 只在无 groups 档位时兜底；计划等级取免费组 `level`（实测顶层 `level` 不下发，旧映射恒为 0）；
    档位阈值取 `conditions[0].target`，新增 `freeCanClaim / paidCanClaim / threshold / serverClaimable / serverReached`。
  - `claimBattlePassAll` 回退按轨道计数发请求（`tracks = freeCanClaim + paidCanClaim`，同档两轨都可领各发一次
    `growth_fund_claim{tier_id}`，协议只有 tier_id 没有 group_id）。
  - 用真实帧验证：level 0→11、tiers 90→45、第 1 档 免费 1036×50（已领）+ 进阶 101673×1（未领）、
    阈值 0/2500/3250/11000。
- `5a4a283f` 的第二半（`开业大吉按 unlockDay 分组折叠`）→ 已搬：
  `web/src/utils/restaurant-opening.mjs`（+ `.d.mts`）、`RestaurantPanel.vue` 的 `openingDayGroups` /
  `isOpeningDayExpanded` / `toggleOpeningDay`、`.rest-opening-day*` 样式；已完成天默认收起、未完成默认展开，分组头可点。
  实机验证：真实数据 24 条任务 = 第 1~8 天各 3 条，已完成天收起、其余展开，点开已完成天正常。
- `5a4a283f` 的第一半（默认直接换菜 + 旧配置迁移 `restaurant_replacement_default_v2`）**未搬**：
  本 fork 没有 `auto-dishes.ts / restaurant-policy.ts / RestaurantDishPolicy.vue`（无自动换菜/补货规划配置字段），
  相关代码不存在，不适用。
- 测试：core 新增 3 条（双轨映射、付费解锁后按轨道可领、`claimBattlePassAll` 同档发 2 次），
  `restaurant-actions.test.js` 旧「未解锁档位组」断言改成合并后口径；web 新增 `tests/restaurant-opening.test.mjs`（5 条）。
  core 1234/1234、web 221/221、`vue-tsc -b` 通过，`web/dist` 已重建（`Restaurant-YHQjJGwj.js` / `Restaurant-DwQizNCG.css`）。

## 13. 偷学：系统 NPC 直走 host_type=1 + 跳过原因文案（2026-12-31）

- 根因：`GameFriend` 协议漏了 field 11 `host_type`（客户端 `game.js` 解码 `case 11: c.host_type=e.int32()`，
  `FriendManager.getHostType` 直接读它），导致 `fetchScene3Friends` 拿不到 NPC 标记；好友一览与自动偷学都只能
  先按 host_type=0 试一遍，NPC 抛 1005030/1054102 后再回退 BOT，日志出现无意义告警。
- `core/src/proto/friendpb.proto`：`GameFriend` 补 `int32 host_type = 11`（0 真人 / 1 系统 NPC(BOT) / 3 人形）。
- `core/src/services/restaurant/index.ts`：
  - `fetchScene3Friends` 行里带上 `hostType`（host_type=1 → 1，其余 0）；
  - `getRestaurantFriends` 对 hostType=1 的 NPC 直接 `openRestaurantVisit(gid, 1)`，不再先打 0；
  - `autoDispatchRestaurantStudy`：scene3 查到的 NPC 记入 `scene3HostTypes`，派学候选查询与派遣直接带 `hostType=1`；
    BOT 口径查询失败也不再回退 0（只有来源未标 hostType 时才保留旧回退兜底）。
- 文案：档案剪枝导致本轮没试任何宿主时，`reason` 由「可学的好友都在冷却中（档案跳过 N 位…）」改为
  「暂无可派学的好友（档案跳过 N 位：…）」；只有真的全在冷却（prune=0）才保留原句。
- 测试：`core/tests/restaurant-study-targets.test.js` 新增 3 条（NPC 直走 hostType=1、BOT 失败不回退 0、
  好友一览 NPC 只打一次 hostType=1）；core 全量 1237/1237 通过。

## 14. 好友页 NPC 餐厅缺失：1005029 + 进场读访客视图（2026-12-31）

- 现象（线上）：好友页只列出真人好友卡片，小集 / 阿芹 / 小汤 3 个系统 NPC 落到「同步与冷却」的「未开店」。
- 根因（线上 session-host 日志 `/app/runtime/session-host-data/logs/combined.log`，不是 `/app/core/data/logs`）：
  - 每次同步，3 个 NPC 行的 `GetRestaurantVisitorView` 都报 `1005029 FriendPlaymateInteractDisabled`
    （同玩互动已关闭或任一方关闭同玩开关），线上版本（50a0a6dd）回退白名单只有 1005030/1000020/1054003，
    不认 1005029 → 不回退、直接按「未开店」落库。
  - 线上还缺 `GameFriend.host_type`（field 11）解码，NPC 被当真人 host_type=0 去查，因此撞的是同玩开关而不是 BOT 口径。
- 修复（`core/src/services/restaurant/index.ts`，配合上一轮未提交的 proto host_type 字段）：
  - 好友行 `hostType=1` 的 NPC 走 `readVisitor(1)`：先 `EnterScene(global_scene_id=3, host_type=1, reason=2)`
    切进对方餐厅场景，再 `GetRestaurantVisitorView(host_type=1)`，finally `LeaveScene`。
    （访客视图对 BOT 要先进场景才认，和上游 visitFriend「先 EnterScene 再 visitorView」一致；真人仍是一次直读不切场景。）
  - bot 回退码新增 1005029；`FRIEND_UNAVAILABLE_TEXT` 补 `1005029: 同玩互动已关闭或任一方关闭同玩开关`。
- 实测（本机 3007 真账号）：`/api/restaurant/friends?force=1` 返回 12 行；阿芹（Lv32 湘菜，在架 3/6，员工 2，学徒 1）
  与 小汤（Lv28 鲁菜，在架 2/6，员工 2）均 `hostType=1, restaurant!=null, code=0`，3.16s 完成；无 1005029 报错。
- 测试：`core/tests/restaurant-study-targets.test.js` 新增/扩展 4 条（NPC 进场读、老口径 1005029 自动回退 BOT、
  BOT 仍失败保留 1005029 文案、真人直读不切场景），core 全量 1240/1240。
- 上线提醒：线上要生效需先提交并部署；部署后前端无需改（`RestaurantFriend.hostType` 原本就有）。

## 15. 自动上架库存护栏（一期，2026-12-31）

- 评估结论：**不整套搬上游自动换菜**（`auto-dishes.ts` 157 行 + `auto-budget.ts` guard 293 行 + 配置键/面板，调度架构与本 fork `auto.ts` 分叉、`restaurant_auto_restock` 语义冲突）。只补两个缺口，一期先做库存护栏。
- 缺口：`autoListRestaurantDish` 换菜不看槽位库存，只要新菜解锁等级/售价更高就替换 → ReplaceDish 会丢旧菜剩余库存（上游默认 `inventory_first` 挡这个）。
- 改动 `core/src/services/restaurant/index.ts` `autoListRestaurantDish`：
  - 占位槽替换前过滤 `Number(slot.remaining) > 0` 的槽（只换已售罄的弱槽，挑最弱售罄槽）；
  - 可替换槽全部有库存时 skipped：`reason = 槽位旧菜还没售完（<菜名> 剩 N 份），售完后再换`，并带 `waitingForSellout: true`；
  - 空槽位照旧优先填，不受护栏影响。
- 文案：`web/src/components/restaurant/RestaurantPanel.vue` 自动上架 hint 补「已售罄 / 有库存等售完再换」；`core/src/services/restaurant/auto.ts` 注释同步。
- 测试：`core/tests/restaurant-list.test.js` 槽位桩支持 `remaining`；原替换用例改为已售罄槽；新增 2 条（有库存不换、有售罄弱槽换它不动有库存槽）。core 全量 1242/1242 通过；web `vue-tsc -b` + `vite build` 通过。
- 二期（待做）：策略选菜（level/exp/profit/preferred）+ `dish-policy.ts` + 4 个配置键 + AutoPartition 面板，不搬 guard。

## 16. 策略换菜（二期，2026-12-31）

- 新增 `core/src/services/restaurant/dish-policy.ts`（纯函数，参考上游 auto-dishes.ts 口径并适配本 fork catalog）：
  - `lowestPriceSlot(slots, kind)`：每类只换售价最低的槽（同价取经验低、再按槽位号）；空槽按售价 0 排最前（先填空槽）；
    未解锁槽不参与；同类型槽里出现 catalog 查不到的菜 → 返回 null（不跳过未知菜猜次低槽）。
  - `planDishSwaps({ slots, learned, level, strategy, fallbackStrategy, mainDish, sideDish })`：
    候选 = 已掌握且未占用的同类型菜且 `unlockLevel <= 餐厅等级`；`level`（解锁等级）/ `exp`（每份经验）/
    `profit`（卖价−成本）取最高分（同分取 dishId 小）；`preferred` 主/配分别按 `mainDish/sideDish`（0 = 该类不换，
    不比较强度），指定菜不可用时走 `fallbackStrategy`（`none` = 保留当前槽位）；非指定菜严格强于当前槽位菜才换。
  - 库存护栏（沿用一期）：目标槽旧菜 `remaining > 0` 不换，记入 `waiting`（等旧菜售完）。
  - 注：当前 catalog 同一等级的菜卖价/经验/成本完全一致，所以 level/exp/profit 实际排序等价；真正有差异的是 `preferred`。
- `core/src/services/restaurant/index.ts`：
  - 新增 `autoSelectRestaurantDishes(options)`：读餐厅快照 + 菜谱进度，按策略每类最多 1 次 ReplaceDish；返回 `{changed, detail, decisions, waiting}`。
  - 新增 `selectWaiting: Map<slotId, dishId>`（服务实例内存）：`autoSelectRestaurantDishes` 每轮先清空再按 `waiting` 重填，
    换菜成功删对应项；`restockRestaurantDish(all=true)` 与快照补货预检（`dishSlotFills[].paused`、`restockSlots`）跳过这些槽位，
    避免「自动补货把旧菜补满 → 永远不售罄 → 永远不换菜」的死循环；另导出 `clearRestaurantSelectWaiting()` 在关闭策略换菜时清掉登记。
- 自动化 `core/src/services/restaurant/auto.ts`：
  - `RESTAURANT_AUTOMATION_KEYS` 加 `restaurant_auto_select_dish`，flag 名 `selectDish`；进 `RESTAURANT_SNAPSHOT_FLAG_KEYS`，
    与 research 共用 `options.research` 快照（`listable` 是候选来源）。
  - 「自动上架」后新增「策略换菜」step：`listable` 非空才调 `selectDish({strategy, fallbackStrategy, mainDish, sideDish})`；
    关闭时每轮调 `clearSelectWaiting()`。补货跳过文案给 paused 槽标 `·等售完换菜`，并有「其余槽位都已满仓，等售完换菜的槽位不补货」文案。
- 配置键（默认值/校验/类型/前端类型全链）：
  - `restaurant_auto_select_dish: false`
  - `restaurant_dish_strategy: 'level'`（level/exp/profit/preferred）
  - `restaurant_fallback_strategy: 'none'`（level/exp/profit/none）
  - `restaurant_main_dish: 0`、`restaurant_side_dish: 0`（0 = 不调整，非负整数）
  - 校验在 `config/restaurant-automation.ts` 的 `normalizeRestaurantSetting`（非法抛 INVALID_CONFIG）；`shared-state.ts` / `account-config.ts` 的归一化分支，
    避免被布尔兜底写成 true/false。
- 前端：
  - `web/src/components/restaurant/RestaurantPanel.vue`：开关 `restaurant_auto_select_dish`（日常运转-订单与补货）、
    4 个策略键的 pick/dirty/changedItems/updateDishPolicyField、`ensureRecipes()`（按需拉菜谱供指定菜下拉）；`panel-context.ts` 同步类型；`stores/setting.ts` 同步类型。
  - `web/src/components/restaurant/partitions/AutoPartition.vue`：「补货与节奏」新增选菜策略下拉；`preferred` 时显示指定主菜/指定配餐（可筛选，选项=已学会同类菜+不调整）/指定菜不可用时下拉。
- 测试：`core/tests/restaurant-dish-policy.test.js`（12 条：lowestPriceSlot/策略/护栏/等级/未知菜/配置归一化）；
  `restaurant-list.test.js` +4 条（level 替换、库存等待、preferred、无候选、等售完槽不补货）；`restaurant-auto.test.js` +2 条（策略换菜 step 传参/无候选跳过、关闭清登记）。
  core 全量 1261/1261；web 221/221；`vue-tsc -b` + `vite build` 通过。本地 3007 已重启新 dist 验证：`/api/settings/save` 存读 5 键一致并已还原默认；浏览器 5199 实机：下拉/指定如预期，保存回读一致。

## 17. 自动雇佣预算读背包美食金币（修复，2026-12-31）

- 现象：开了自动雇佣、岗位空缺 4 个（3 灶台配比：厨师 3 / 服务员 3 / 保安 1，在岗 2 厨师 + 1 服务员），巡查后没雇人，日志只写「没有符合岗位、时长和费用限制的可雇佣对象」。
- 根因：`getRestaurantAutomationSnapshot()` 的 `coin` 取的是 `dto.profile.coin`，而服务端 `RestaurantProfile.coin` 恒为 0；真实美食金币在背包 `COIN_ITEM_ID(1034)`（主面板 `wallet.coin` 同源，本机实测 996714）。worker 用 `snapshot.coin` 当 `availableCoins`，导致所有工资 5430 的候选都因「工资 > 0 金币」被筛掉。
- 修复：
  - `core/src/services/restaurant/index.ts` `getRestaurantAutomationSnapshot(options)` 新增 `hire?: boolean`：为 true 时先 `sleep(RPC_STEP_GAP_MS)` 再 `readWallet()`，`coin` 用背包金币（`hireCoin ?? profile.coin`）；未开雇佣不多读背包。导出包装与 `auto.ts` 的 `getSnapshot` 类型同步。
  - `core/src/services/restaurant/auto.ts`：`snapshotOptions.hire = true` 仅在 `flags.hire === true` 且非 `claimsOnly` 时带上。
  - `core/src/services/restaurant/auto-staff.ts` 跳过原因细分：无空缺岗位写「没有空缺岗位（按灶台配比与岗位配额已满）」；有空岗但钱不够写「美食金币不足：<岗位> 候选最低 N 金币，当前可用 M」；其余写「空缺岗位（…）暂无同岗位候选或缺少 N 小时档位」。
- 说明：当前人才市场 NPC 候选只有厨师（source=1, job=1），好友候选 state=2 不可雇；所以修复后只会补上 1 个厨师（2→3），剩下的服务员/保安空缺要等市场刷出对应岗位候选。灶台数取自布局 `item_id=18020001`（本机 3 个）。
- 测试：`core/tests/restaurant-display.test.js` +1（快照 hire:true 读背包、未开不读）；`restaurant-auto.test.js` +1（hire 标志时快照带 hire 选项）；`restaurant-auto-staff.test.js` +2（金币不足提示、无同岗位候选提示）。core 全量 1265/1265。

## 18. 自动雇佣按岗位自由派工（修复，2026-12-31）

- 现象：手动「雇用」弹窗里岗位（厨师/服务员/保安）可以自由选，但自动雇佣时所有系统 NPC 候选（`working_job=1` 厨师）只会被派去厨师岗，3 灶台配比下厨师满 3 人后，服务员/保安空缺永远补不上，跳过原因写「暂无同岗位候选」。
- 实证：`POST /api/restaurant/action {action:'hire', source:1, cfgId:8, job:2, hours:6}` 真实返回 `staff.job=2`（NPC 慢慢 默认厨师 → 服务员），服务端 HireStaffRequest.job 按传入岗位落库，确认岗位可自由改。
- 修改 `core/src/services/restaurant/auto-staff.ts`：
  - `selectBestHirePlan`：删掉「NPC 必须 `working_job === open.role`、好友 `working_job>0` 必须同岗」的过滤；NPC 与好友都按空缺岗位生成候选计划，仍用 `evaluateStaffBuffsForRole(candidate.buffs, open.role, ...)` 按目标岗位给特长打分；
  - `autoHireStaff` 跳过原因统计不再按 `candidate.job` 过滤可用候选，文案改为「空缺岗位（…）暂无可用候选或缺少 N 小时档位」；
  - 文件头口径第 2 条改写：`working_job` 只是默认岗位，雇用时角色可改（手动弹窗也常驻三岗选择），自动雇佣亦按空岗派工。
- 文案：`web/src/components/restaurant/RestaurantPanel.vue` 自动雇佣 hint 补「候选可改工种，按缺口岗位派工」。
- 测试：`core/tests/restaurant-auto-staff.test.js` 好友用例改为 job=3 也能补厨师空岗；最后一条「没有同岗位候选」用例改成「NPC 默认厨师也能补服务员/保安空缺」（含 selectBestHirePlan 选保安岗 + autoHireStaff 实雇 1 次）。core 全量 1265/1265；web `vue-tsc -b` + `vite build` 通过。
- 线上式实证（本机 3007 新 dist）：08:50:01 巡查日志 `餐厅自动雇佣 保安 悠悠：已雇佣 悠悠`，默认厨师 NPC 被派到保安岗；员工 7/7（厨师 3 / 服务员 3 / 保安 1）满员，与 3 灶台目标配比一致，后续巡查自动雇佣收敛不再雇人。
