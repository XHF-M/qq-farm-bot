# 开发看板

> 自动生成，别手改。改 [tasks.json](tasks.json) 后跑 `node tools/dev-board/board.mjs board`。

## 进行中

_空_

## 待办

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-38 | 偷师好友建档 + 菜系等级筛选 + 外菜系新菜自动收录 | 社交后端 | - | 依据上游 6eade882 / c6699a2a（auto-social.ts +635）。要点：好友侧建档（gid→餐厅快照）、按菜系等级筛偷师目标、偷师到本仓未收录的新菜自动写进 catalog。这是 F-36 的上下文依赖，建议先做 F-36。 |
| F-41 | 每日分享重复领取告警去重 + 未解锁图鉴/商店/场景轮询静默 | 通信协议 | - | 依据上游 b9dead2c / 70b90385。core/src/services/share.ts:95,138 已有「分享礼包今日已领取」静默；缺 core/src/utils/network.ts(+12) 的告警去重，以及 illustrated.ts(+10)/rare-shop-auto.ts(+17)/rare-shop.ts(+6) 遇未解锁直接跳过不刷日志。

【owner 变更 2026-12-30 20:35】面板后端无法改文件，改派通信协议（core/src/utils/network.ts 本就在你的车道；illustrated.ts / rare-shop*.ts 跨车道，已置 crossLane）。 |
| F-42 | 新建 scene-log-store 场景日志存储并接 runtime-engine/data-provider/account-routes | 玩法后端 | - | 依据上游 21ab0907。本仓 core/src/runtime/scene-log-store.ts 不存在；上游 184 行等价物 + runtime-engine.ts(5)/data-provider.ts(8)/account-routes.ts(2)。只搬存储，不搬共享侧栏布局（那是既定选择，见 upstream-gap.md 第四节）。

【owner 变更 2026-12-30 20:35】面板后端无法改文件，改派玩法后端（core/src/runtime/**、core/src/models/** 你熟；跨车道已置 crossLane）。 |
| F-43 | 餐厅查询排队超时后前端不再转圈（transport 超时口径 + store 收敛） | 面板前端 | - | 依据上游 f3619589 / 81f41ee9。core/src/services/automation-lock.ts 已在本仓（107 行上游改动），缺 core/tests/restaurant-queue.test.js(135)、web/src/stores/restaurant.ts(31)、transport.ts(41) 的排队超时改造。跨 web/ 需报跨车道或改派。

【owner 变更 2026-12-30 20:35】面板后端无法改文件，改派面板前端（web/src/stores/restaurant.ts 是你的车道；core/src/services/restaurant/transport.ts 跨车道已置 crossLane）。排在 F-51、F-46 之后做。 |
| F-44 | 流水归因修正 + 经营/未归因拆分 + 筛选导出（currency-ledger/ledger-export） | 玩法后端 | - | 依据上游 a3d56a49。本仓 currency-ledger.ts / ledger-export.ts 均不存在；上游 +396/+111 行，改 operation-ledger.ts(77)/commerce.ts(26)/mall.ts(41)/farm/api.ts(59) 等 15 文件。工作量最大，建议排最后。

【owner 变更 2026-12-30 20:35】面板后端无法改文件，改派玩法后端（currency-ledger / ledger-export / operation-ledger 均 core services，跨车道已置 crossLane）。排在 F-42 之后做。 |
| F-46 | 装修房间可视化比例/朝向渲染（数据已由 F-49 备好） | 面板前端 | F-49,F-51,F-52 | 依据上游 1d79f394 / bf77238c。本仓无可视化房间（只有 BuildPartition.vue 的「朝向」列 :156）。数据前提已解决：F-49 把 core/src/gameConfig/restaurant/RestaurantFurniture.json（72 条，占格/朝向/层级）取进本仓，字段契约见 docs/dev-board/upstream-gap.md 第八节——注意 RestaurantLevel.json 是等级经验表、与可视化无关，本仓 catalog.levels 已有同值数据，不需要它。前端要拿到 gridWidth/gridHeight/defaultDirection/directionMask/canDrag/placeLayer 得等 F-51（玩法后端在 DTO 透传）；在那之前只能按上游 RestaurantDecorRoom.vue:39 FALLBACK_FURNITURE_SPECS 按基 id 硬编码兜底。 |
| F-50 | buildTravelActivity 串行读：并发 7 个只读 RPC 把网关压到 forced offline | 通信协议 | - | 通信协议在 F-48 核对时发现：本仓 core/src/services/activity-center/travel.ts:888 buildTravelActivity 仍是 Promise.all 并发发 7 个只读 RPC，上游同一函数已改串行读；上游注释给的证据是并发把网关压到整段无回包、心跳连续 miss 5 次后账号 forced offline（2026-12-19 03:54 实测）。本仓 core/src/utils/request-priority.ts 没有每账号 in-flight 上限。归通信协议（有上游 diff 与网关上下文），travel.ts 属玩法后端车道需 crossLane 声明。 |
| F-51 | 新增 GET /api/restaurant/levels 暴露餐厅静态装饰配置（家具占格几何 + zone，供装修房间预览） | 面板前端 | F-49 | F-46 的数据通路（web 不 import core JSON，避免动 vite server.fs.allow + tsconfig，也不把数据文件打进 bundle）。⚠️ 前提已由 F-49 修正：RestaurantLevel.json 只有 {level,exp}×100 级、与楼层/房间矩形/比例无关，且本仓 core/src/activity-data/restaurant-2026122801.json 的 levels 已有同值数据（见 docs/dev-board/upstream-gap.md 第八节），**不要读它**。该暴露的是 core/src/gameConfig/restaurant/RestaurantFurniture.json（72 条，grid_size 占格 + default_direction/direction_mask/place_layer/canDrag，字段契约同上一文档）与 catalog 的 zones（7 条 id/name/allowedFurnitureTypes/allowedDirection，注意 zones 里没有房间矩形/尺寸字段）。做法：新建 core/src/controllers/admin/restaurant-levels.ts，静态 require 这两份数据并做 DTO 归一化（id 统一字符串、中文方向名转 1..4 码、dir=2/4 时宽高互换），在 restaurant-routes.ts 走既有 mountGet 模式与鉴权挂 GET /api/restaurant/levels；不唤醒 worker、不占账号队列、纯静态无 RPC。响应统一 { ok, data }，错误走 F-06 的 { ok, error, code } 口径。

【房间矩形怎么来（F-49 补充证据，别再找 JSON）】上游房间矩形/比例是 .vue 硬编码，不在任何 JSON：RestaurantDecorRoom.vue:578-596 zoneBounds（101厨房 x3..5/y5..rows、102大厅 x7..cols/y3..rows、103出餐区 x6..6/y3..rows、105东北墙 y=2 一行、106西北墙 x=2 一列、107学艺区 x3..5/y3..4）+ :100-107 ZONE_RULES 的 dirMask（105=5 只允许方向 1/3，106=10 只允许 2/4，其余 15）+ :283-334 grid 缩放（tw=min(32,860/sumSpan,580/(sumSpan/2+102/32))、th=tw/2、初始 12×12、STAGE 1000×700）+ :514-520 proj。完整表见 docs/dev-board/upstream-gap.md 8.5-8.7，直接抄成你 controller 里的常量即可（建议放 DTO 构造处，矩形是给 web 的展示常量，无需新建数据文件）。另：catalog.zones 有 7 条但没有 dirMask，104 街区在上游 ZONE_RULES 里不存在（不可编辑）；本仓 expansion 只有 { level, nextLevelCost } 没有格数，按 12×12 兜底。

【owner 变更 2026-12-30 20:35】面板后端当前会话没有工作区工具、无法改文件（多次回执为空/跑偏），F-51 改派面板前端：你是 F-46 的消费方，最清楚 DTO 该长什么样，且这是纯静态 controller（无 worker、无账号队列）。跨车道（web-panel → core/src/controllers/admin/），已置 crossLane。面板前端车道 web/ 与这条 core 文件不重叠。 |

## 阻塞

_空_

## 已完成（最近 10 条）

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-35 | RecallStudy 抛 1054111 有待缴学费时降级 settle 再继续（含学费钻石保护与阻塞态清理） | 玩法后端 | - | index.ts 落 1054111 降级结清+钻石保护+阻塞态（clearStudyTuitionBlock、快照 tuitionBlockedCount）、auto.ts 给阻塞跳过原因；新增 tests/restaurant-study-tuition.test.js 4 条用例全过。commit ed9f7583。全量 1004 pass / 3 fail（失败在通信协议车道未提交的 transport.ts）。scope 由 auto-social.ts 更正为 auto.ts + 该测试文件，crossLane=true。 |
| F-36 | 极速偷师优先主菜：compareStudyCandidate 加 preferMain，priorityCapReached 追加 main 条件 | 玩法后端 | - | 提交 9c4c457f；typecheck/build/eslint 绿，core 1000/1000/0 |
| F-37 | 爆单计划空领判定：groupLocked/claimedAllAvailable 修正 canClaim，负载高时 defer | 玩法后端 | - | worker.ts 餐厅巡查改 background 班次 + 网关空闲闸门（定时巡查让路、偷学准点唤醒不让），auto.ts 让路不计失败并整轮收尾；新增 tests/restaurant-auto-yield.test.js 4 条用例全过。commit eec4f381。爆单计划 canClaim/空领回读本仓已在 actions.ts（a1f9c4f9），未改。全量 1012 pass / 0 fail。 |
| F-39 | 通知领取调度统一入口 + 同账号消费互斥（避免 auto-social/auto-staff 并发领） | 玩法后端 | - | commit a6cc5847；auto-claim.ts 通知补领单一入口 + restaurant.claim 互斥 + 60s 节流，auto.ts claimsOnly 只领不花并省读请求；typecheck/eslint 绿，core test 1026/1026/0（新增 14 条） |
| F-40 | 1000020 进场被拒按跳过处理，且不误发 LeaveScene | 社交后端 | - | ba1765c9：RETRY_USE_CODES 去掉 1000020；SKIP_USE_CODES 收 1000020（跳过该好友）；进场被拒（带错误码）不再补发 LeaveScene，无码超时仍保守离场；新增 3 条用例，core test 1038/1038/0 |
| F-45 | iOS Safari 视口适配：viewport-fit=cover + safe-area-inset-* + dvh | 面板前端 | - | 提交 ba7187ee（仅 web/）：viewport-fit=cover + 新增 utils/visual-viewport.ts 写 --vvh 到 html + .app-shell 改 fixed/inset 0 与 100vh→100dvh→var(--vvh) 三层回退 + body:has(.app-shell) 固定视口禁回弹 + 布局/侧栏/底部导航/弹窗安全区 + 新增 web/tests/ios-safari-viewport.test.mjs 6 条契约用例。验证：web typecheck 0 错、web test 154/154/0、web build 通过；CDP 按 iPhone 390x844 DPR3 实测 docScrollWidth=390 无横向溢出、--vvh=844px。未适用：本仓无 TopAccountMenu.vue，BaseSelect.vue 只是 NSelect 薄包装。真机待验三项：1) 地址栏收起/展开不出现整页拖动 2) 底部按钮不被 Safari 工具栏遮 3) 聚焦输入框键盘弹起时输入框不跑出屏幕。 |
| F-47 | 新建 web/src/utils/runtime-log.ts 的 RUNTIME_EVENT_LABELS 中文事件名（约 80 条） | 面板前端 | - | bfca8812：新建 web/src/utils/runtime-log.ts（RUNTIME_EVENT_LABELS 36 条英文事件中文名 + format/display/hasCjkText），RunLogPanel 的 facets 补选项与事件行都走该映射表，后端 facets 的英文 label 不再当下拉文字；web typecheck 0 错 / test 161/161 / build 通过 |
| F-48 | 宠物旅行结伴协议修复（TravelGrowthFundOperateRequest 逐字段核） | 通信协议 | - | 逐字段核对上游 adb12e79/e40a050a：proto(BuyGoodsReply / TravelReceivedInvite.state 注释 / PlaceItem field 5)与 utils/proto.ts 已同步，travel.ts 9 个改动点全部在位，且 field 5 比上游更严（8103b413：不猜默认 1，按邀请 state 回填否则拒绝）。结论=等价，无协议缺口；本次只清 4 处合并孤儿注释 32b27f63。tsc 绿，travel-protocol 58/58，全量 core 1012/1012/0。GrowthFundOperateRequest 上游未改，无字段风险。 |
| F-49 | 取上游餐厅家具占格配置 RestaurantFurniture.json（72 条；RestaurantLevel.json 经核对不需要） | 通信协议 | - | 提交 61dc35bd（只含 core/src/gameConfig/restaurant/RestaurantFurniture.json）。结论反转：RestaurantLevel.json 只有 {level,exp}×100 级，与 catalog.levels 全等且已被 levelProgress 消费，故不取；F-46 真正缺的是占格——已取 RestaurantFurniture.json（72 条，sha256 与上游一致），增量=grid_size+canDrag。朝向映射 1..4（右上/右下/左下/左上，scaleX(-1) 镜像非旋转）与房间矩形常量表见 upstream-gap.md 8.5-8.7。验证：core tsc --noEmit exit 0；restaurant 相关 4 个用例 53/53。 |
| F-52 | 家具几何字段透传：furniture DTO 补 gridWidth/gridHeight/defaultDirection/directionMask/canDrag/placeLayer | 玩法后端 | F-49 | 提交 962ff202：新建 core/src/services/restaurant/furniture-geometry.ts（72 条 gameConfig 几何索引 + attachFurnitureGeometry 合入 DTO），index.ts 背包聚合行与 catalog.furniture 均带 geometry 子对象；dir=2/4 宽高互换、default_direction 中文转 1..4 按配置原样下发（18110001 掩码冲突仅标 defaultDirectionAllowed=false）、mask null 按全朝向、缺失配置 fallback 1×1+source。typecheck exit 0、eslint 0 告警、全量 core test 1038/1038/0（新增 10 条 restaurant-furniture-geometry.test.js）。 |

## 车道分工

| lane | 负责人 | 目录范围 |
| --- | --- | --- |
| `proto-net` | 通信协议 | `core/src/proto/**`<br>`core/src/utils/**`<br>`core/src/session/**`<br>`core/src/gameConfig/**`<br>`core/src/activity-data/**`<br>`tools/download-*.js` |
| `backend-gameplay` | 玩法后端 | `core/src/services/**`<br>`core/src/core/**`<br>`core/src/config/**` |
| `panel-api` | 面板后端 | `core/src/controllers/**`<br>`core/src/runtime/**`<br>`core/src/models/**`<br>`core/src/types/**`<br>`core/client.ts` |
| `web-panel` | 面板前端 | `web/**` |
| `qa` | 质量医生 | `core/tests/**`<br>`web/tests/**` |
| `docs` | Chief | `docs/**`<br>`README.md`<br>`tools/dev-board/**` |
| `social` | 社交后端 | `core/src/services/friend/**`<br>`core/src/services/restaurant/auto-social.ts`<br>`core/src/services/share.ts`<br>`core/src/services/interact-records.ts` |
