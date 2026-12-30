# 开发看板

> 自动生成，别手改。改 [tasks.json](tasks.json) 后跑 `node tools/dev-board/board.mjs board`。

## 进行中

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-38 | 偷师好友建档 + 菜系等级筛选 + 外菜系新菜自动收录 | 社交后端 | - | 依据上游 6eade882 / c6699a2a（auto-social.ts +635）。要点：好友侧建档（gid→餐厅快照）、按菜系等级筛偷师目标、偷师到本仓未收录的新菜自动写进 catalog。这是 F-36 的上下文依赖，建议先做 F-36。

【挂载派单 2026-12-30 21:22】纯函数层已交付 e55835cb（core/src/services/restaurant/auto-social.ts + core/tests/restaurant-study-profile.test.js 10 条，1048/1048/0）。挂载点三处（含档案写入与 save）在 core/src/services/restaurant/index.ts 的 autoDispatchRestaurantStudy，属玩法后端车道，由玩法后端挂。首席裁定：菜系剪枝的 readRecipeProgress() 允许每轮多一次 RPC，但只在偷师调度轮（不是每次巡查）且同轮复用结果，不许重复读。 |
| F-43 | 餐厅查询排队超时后前端不再转圈（transport 超时口径 + store 收敛） | 面板前端 | - | 依据上游 f3619589 / 81f41ee9。core/src/services/automation-lock.ts 已在本仓（107 行上游改动），缺 core/tests/restaurant-queue.test.js(135)、web/src/stores/restaurant.ts(31)、transport.ts(41) 的排队超时改造。跨 web/ 需报跨车道或改派。

【owner 变更 2026-12-30 20:35】面板后端无法改文件，改派面板前端（web/src/stores/restaurant.ts 是你的车道；core/src/services/restaurant/transport.ts 跨车道已置 crossLane）。排在 F-51、F-46 之后做。 |
| F-44 | 流水归因修正 + 经营/未归因拆分 + 筛选导出（currency-ledger/ledger-export） | 玩法后端 | - | 依据上游 a3d56a49。本仓 currency-ledger.ts / ledger-export.ts 均不存在；上游 +396/+111 行，改 operation-ledger.ts(77)/commerce.ts(26)/mall.ts(41)/farm/api.ts(59) 等 15 文件。工作量最大，建议排最后。

【拆分 2026-12-30 21:22】玩法后端已交付四步（c75fe41c / 1d23f20e / 911a2ac2 / 08837925，全量 1137/0）。剩余三块按车道拆出：F-53（活动中心归因，通信协议）、F-54（commerce/mall/skin-shop/warehouse 归因，玩法后端）、F-55（friend/api 归因，社交后端）、F-56（web 流水展示+导出，面板前端）。**F-44 只保留最后一块：操作流水的写入点**——core/src/services/farm/api.ts、core/src/services/ranch/actions.ts、core/src/services/ranch/transport.ts，做完即 done。 |

## 待办

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-53 | 活动中心 8 个服务补显式 ledgerAttribution 归因声明（F-44 拆分第 2 块的 activity-center 部分） | 通信协议 | F-44 | 依据上游 a3d56a49。玩法后端在 F-44 已完成账本能力（c75fe41c 存储+货币账本、1d23f20e 操作账本、911a2ac2 CSV+路由、08837925 网络层写入侧与 LedgerAttributionHint 随请求穿队列），但显式归因声明横跨多条车道，压给一个人会撞车，按车道拆：本条只做活动中心（core/src/services/activity-center/**，含 travel.ts / shop 等），各调用点补 ledgerAttribution 声明。跨车道已置 crossLane（activity-center 不在 proto-net 车道）。F-44 done 后才 claim。 |
| F-54 | commerce / mall / skin-shop / warehouse 补 ledgerAttribution 归因声明（F-44 拆分第 2 块的商业线） | 玩法后端 | F-44 | 依据上游 a3d56a49。与 F-53/F-55 同批拆分，只做商业/商城/皮肤店/仓库四个文件的归因声明。排在 F-44 收口之后。 |
| F-55 | friend/api.ts 补 ledgerAttribution 归因声明（F-44 拆分第 2 块的好友线） | 社交后端 | F-44 | 依据上游 a3d56a49。与 F-53/F-54 同批拆分，只做好友接口的归因声明。排在 F-38 收口之后。 |
| F-56 | web 面板流水展示 + 筛选 + 导出按钮（接 F-44 的四条 /api/*-ledger 路由） | 面板前端 | F-44 | F-44 已落地的后端接口：GET /api/currency-ledger（分页/游标）、GET /api/currency-ledger/export（CSV，BOM + 公式注入转义）、GET /api/operation-ledger、GET /api/operation-ledger/export（农场/牧场两本）。前端要：流水列表（时间/方向/金额/余额/归因 reason/归因来源）、经营与未归因拆分视图、按 reason/keyword 筛选、导出按钮（走浏览器下载，不要自己拼 CSV）、以及 operation-ledger 两本账的切换。排在 F-43 之后。 |

## 阻塞

_空_

## 已完成（最近 10 条）

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-41 | 每日分享重复领取告警去重 + 未解锁图鉴/商店/场景轮询静默 | 通信协议 | - | 核对结论：上游 b9dead2c 四处源码改动本仓已由 a1f9c4f9 等价带入（illustrated.ts:75/84-85/92-93 的 1013002、rare-shop.ts:70/76-77 的 1004015、rare-shop-auto.ts:208-215/241-248 的 not_open 静默+每天一条、network.ts:375/490/615-619 的 expectedError 跳过 logWarn），本次零源码改动；上游 network.ts 另一半牧场探测（loginGameScene(2,{expectedErrorCodes:[1045002]})）本仓无此探测（sendLogin 只 loginGameScene(1)，全仓无 1045002）故不适用；上游 illustrated-automation.ts 本仓不存在。新增 core/tests/unlock-poll-silence.test.js 5 条锁行为（随 a343bef3 入库）。证据见 docs/dev-board/upstream-gap.md 第九节。验证：tsc --noEmit exit 0、eslint exit 0、全量 core test 1069/1069/0。 |
| F-42 | 新建 scene-log-store 场景日志存储并接 runtime-engine/data-provider/account-routes | 玩法后端 | - | 提交 49cbcee9：新建 core/src/runtime/scene-log-store.ts（每账号每场景 200 条、jsonl 追加 + 2N 压缩、restaurant_read 成功噪声过滤、账号 ID 文件名净化防穿越），data-provider 新增可选 sceneLogs（getLogs 带 scene 走独立留存、clearLogs 一并清文件），runtime-engine onWorkerLog 入库并注入 provider，account-routes /api/logs 两条分支透传 scene。typecheck exit 0、eslint 0 告警、全量 core test 1064/1064/0（新增 9 条 scene-log-store.test.js）。 |
| F-45 | iOS Safari 视口适配：viewport-fit=cover + safe-area-inset-* + dvh | 面板前端 | - | 提交 ba7187ee（仅 web/）：viewport-fit=cover + 新增 utils/visual-viewport.ts 写 --vvh 到 html + .app-shell 改 fixed/inset 0 与 100vh→100dvh→var(--vvh) 三层回退 + body:has(.app-shell) 固定视口禁回弹 + 布局/侧栏/底部导航/弹窗安全区 + 新增 web/tests/ios-safari-viewport.test.mjs 6 条契约用例。验证：web typecheck 0 错、web test 154/154/0、web build 通过；CDP 按 iPhone 390x844 DPR3 实测 docScrollWidth=390 无横向溢出、--vvh=844px。未适用：本仓无 TopAccountMenu.vue，BaseSelect.vue 只是 NSelect 薄包装。真机待验三项：1) 地址栏收起/展开不出现整页拖动 2) 底部按钮不被 Safari 工具栏遮 3) 聚焦输入框键盘弹起时输入框不跑出屏幕。 |
| F-46 | 装修房间可视化比例/朝向渲染（数据已由 F-49 备好） | 面板前端 | F-49,F-51,F-52 | web 侧落地：room-view 等距预览 + 朝向 1..4 下拉校验 + preview mock；37c64ce5（含 log-filters 补「餐厅通知补领」）；typecheck/test 173/build 三绿，lint 无新增 error |
| F-47 | 新建 web/src/utils/runtime-log.ts 的 RUNTIME_EVENT_LABELS 中文事件名（约 80 条） | 面板前端 | - | bfca8812：新建 web/src/utils/runtime-log.ts（RUNTIME_EVENT_LABELS 36 条英文事件中文名 + format/display/hasCjkText），RunLogPanel 的 facets 补选项与事件行都走该映射表，后端 facets 的英文 label 不再当下拉文字；web typecheck 0 错 / test 161/161 / build 通过 |
| F-48 | 宠物旅行结伴协议修复（TravelGrowthFundOperateRequest 逐字段核） | 通信协议 | - | 逐字段核对上游 adb12e79/e40a050a：proto(BuyGoodsReply / TravelReceivedInvite.state 注释 / PlaceItem field 5)与 utils/proto.ts 已同步，travel.ts 9 个改动点全部在位，且 field 5 比上游更严（8103b413：不猜默认 1，按邀请 state 回填否则拒绝）。结论=等价，无协议缺口；本次只清 4 处合并孤儿注释 32b27f63。tsc 绿，travel-protocol 58/58，全量 core 1012/1012/0。GrowthFundOperateRequest 上游未改，无字段风险。 |
| F-49 | 取上游餐厅家具占格配置 RestaurantFurniture.json（72 条；RestaurantLevel.json 经核对不需要） | 通信协议 | - | 提交 61dc35bd（只含 core/src/gameConfig/restaurant/RestaurantFurniture.json）。结论反转：RestaurantLevel.json 只有 {level,exp}×100 级，与 catalog.levels 全等且已被 levelProgress 消费，故不取；F-46 真正缺的是占格——已取 RestaurantFurniture.json（72 条，sha256 与上游一致），增量=grid_size+canDrag。朝向映射 1..4（右上/右下/左下/左上，scaleX(-1) 镜像非旋转）与房间矩形常量表见 upstream-gap.md 8.5-8.7。验证：core tsc --noEmit exit 0；restaurant 相关 4 个用例 53/53。 |
| F-50 | buildTravelActivity 串行读：并发 7 个只读 RPC 把网关压到 forced offline | 通信协议 | - | 结论：buildTravelActivity 拆成串行闸门 + 逐条 await（8 个只读 RPC 顺序固定，trip 分区只走 3 个），外加 activityReadTail 把跨调用分区刷新（含 travel-auto.ts:371 自动化）串成一条链——逐条 await 挡不住两次调用各 7 条叠加。request-priority.ts 零改动并移出 scope：每账号一个 worker 进程（worker-manager.ts:134 fork）+ 进程内连接单例（network.ts:137 currentConnection），在途预算本来就是账号级（业务 3 + critical 2、farm/friend 各 1、background 1 仅空闲）。新增 core/tests/travel-activity-serial-read.test.js 3 条锁在途峰值=1。提交 2b59c68f（源码）/bdb25b94（测试）/c79c169f（文档）。验证：tsc --noEmit exit 0、全量 core test 1133/1133/0。证据：docs/dev-board/upstream-gap.md 第十节、docs/network-concurrency.md 新增「单个业务调用内的扇出」。 |
| F-51 | 新增 GET /api/restaurant/levels 暴露餐厅静态装饰配置（家具占格几何 + zone，供装修房间预览） | 面板前端 | F-49 | 提交 fc1b1c73：新增 core/src/controllers/admin/restaurant-levels.ts（GET /api/restaurant/levels DTO：floor/grid/directions/zones/furniture/sources），restaurant-routes.ts 挂路由（authRequired + x-account-id 校验，{ok,data}）。zones 7 条（boundsRule 按 cols/rows 重算，104 不可编辑无 bounds，allowedDirections 由 dirMask 展开），furniture 72 条带 furniture-geometry 的 geometry + gridSizeByDirection，grid 参数含 proj 公式。core typecheck exit 0、eslint 0、全量 test 1069/1069/0（新增 7 条 restaurant-levels.test.js）。 |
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
