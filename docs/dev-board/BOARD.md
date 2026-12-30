# 开发看板

> 自动生成，别手改。改 [tasks.json](tasks.json) 后跑 `node tools/dev-board/board.mjs board`。

## 进行中

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-49 | 新增 core/src/gameConfig/restaurant/RestaurantLevel.json 楼层数据（上游 1d79f394，402 行） | 通信协议 | - | 【核对结论：该取的是 RestaurantFurniture.json，不是 RestaurantLevel.json】RestaurantLevel.json 只有 {level,exp}×100 级，本仓 core/src/activity-data/restaurant-2026122801.json 的 levels 逐级 exp 全等（0 差异，lv100=2930429600）且已被 core/src/services/restaurant/index.ts:157 levelProgress 消费，再取一份=双份真相，故不取。F-46 要的占格/朝向/比例在 RestaurantFurniture.json（72 条）：已逐字节取自上游 1d79f394/bf77238c（sha256 0f96a2ab…），与 catalog.furniture 交叉验证 72/72 id 对齐、default_direction/direction_mask/place_layer 全等，增量=grid_size+canDrag(+points/stateMap/default_block_mask)。字段契约与坑（中文方向名、isNoraml 拼写、stateMap/points 是字符串、dir=2/4 宽高互换）写进 docs/dev-board/upstream-gap.md 第八节。打包无需改配置（pkg.assets 已通配 src|dist/gameConfig/**）。遗留：本仓餐厅 DTO 无 gridWidth/gridHeight/defaultDirection/directionMask/canDrag/placeLayer，需玩法后端按上游 model.ts buildFurnitureGeometryMap 透传后 F-46 才能真跑（面板前端在那之前按上游 FALLBACK_FURNITURE_SPECS 兜底）。 【追加要求（Chief）】顺带把上游 web/src/components/RestaurantDecorRoom.vue 里 direction 0..9 → 朝向/角度的映射抠出来，作为证据贴在本 note 里。面板前端做 F-46 要用，禁止它按 dir×45° 硬猜——硬猜会画反。只需贴映射与出处行号，不要搬那个 .vue 文件。 |

## 待办

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-38 | 偷师好友建档 + 菜系等级筛选 + 外菜系新菜自动收录 | 社交后端 | - | 依据上游 6eade882 / c6699a2a（auto-social.ts +635）。要点：好友侧建档（gid→餐厅快照）、按菜系等级筛偷师目标、偷师到本仓未收录的新菜自动写进 catalog。这是 F-36 的上下文依赖，建议先做 F-36。 |
| F-39 | 通知领取调度统一入口 + 同账号消费互斥（避免 auto-social/auto-staff 并发领） | 玩法后端 | - | 依据上游 39a7a279（restaurant-automation.ts/actions.ts/auto-budget.ts/round.ts/transport.ts 多点）。本仓无 auto-budget.ts/round.ts，auto-social.ts 与 auto-staff.ts 各自领通知。按看板口径不整文件替换：在单体布局里收敛成单一调度入口 + 同账号互斥。 |
| F-40 | 1000020 进场被拒按跳过处理，且不误发 LeaveScene | 社交后端 | - | 依据上游 ceaabbcc。本仓 core/src/services/restaurant/auto-social.ts:53 RETRY_USE_CODES = new Set([1000020, 1020001]) 把 1000020 当重试；1054101 已按跳过（index.ts:2457 STUDY_NOT_OPEN_CODE）。上游口径：1000020 跳过该好友且不发 LeaveScene，否则未进场就发离场刷失败。 |
| F-41 | 每日分享重复领取告警去重 + 未解锁图鉴/商店/场景轮询静默 | 面板后端 | - | 依据上游 b9dead2c / 70b90385。core/src/services/share.ts:95,138 已有「分享礼包今日已领取」静默；缺 core/src/utils/network.ts(+12) 的告警去重，以及 illustrated.ts(+10)/rare-shop-auto.ts(+17)/rare-shop.ts(+6) 遇未解锁直接跳过不刷日志。 |
| F-42 | 新建 scene-log-store 场景日志存储并接 runtime-engine/data-provider/account-routes | 面板后端 | - | 依据上游 21ab0907。本仓 core/src/runtime/scene-log-store.ts 不存在；上游 184 行等价物 + runtime-engine.ts(5)/data-provider.ts(8)/account-routes.ts(2)。只搬存储，不搬共享侧栏布局（那是既定选择，见 upstream-gap.md 第四节）。 |
| F-43 | 餐厅查询排队超时后前端不再转圈（transport 超时口径 + store 收敛） | 面板后端 | - | 依据上游 f3619589 / 81f41ee9。core/src/services/automation-lock.ts 已在本仓（107 行上游改动），缺 core/tests/restaurant-queue.test.js(135)、web/src/stores/restaurant.ts(31)、transport.ts(41) 的排队超时改造。跨 web/ 需报跨车道或改派。 |
| F-44 | 流水归因修正 + 经营/未归因拆分 + 筛选导出（currency-ledger/ledger-export） | 面板后端 | - | 依据上游 a3d56a49。本仓 currency-ledger.ts / ledger-export.ts 均不存在；上游 +396/+111 行，改 operation-ledger.ts(77)/commerce.ts(26)/mall.ts(41)/farm/api.ts(59) 等 15 文件。工作量最大，建议排最后。 |
| F-46 | 装修房间可视化比例/朝向渲染（数据已由 F-49 备好） | 面板前端 | F-49,F-51 | 依据上游 1d79f394 / bf77238c。本仓无可视化房间（只有 BuildPartition.vue 的「朝向」列 :156）。数据前提已解决：F-49 把 core/src/gameConfig/restaurant/RestaurantFurniture.json（72 条，占格/朝向/层级）取进本仓，字段契约见 docs/dev-board/upstream-gap.md 第八节——注意 RestaurantLevel.json 是等级经验表、与可视化无关，本仓 catalog.levels 已有同值数据，不需要它。前端要拿到 gridWidth/gridHeight/defaultDirection/directionMask/canDrag/placeLayer 得等 F-51（玩法后端在 DTO 透传）；在那之前只能按上游 RestaurantDecorRoom.vue:39 FALLBACK_FURNITURE_SPECS 按基 id 硬编码兜底。 |
| F-50 | buildTravelActivity 串行读：并发 7 个只读 RPC 把网关压到 forced offline | 通信协议 | - | 通信协议在 F-48 核对时发现：本仓 core/src/services/activity-center/travel.ts:888 buildTravelActivity 仍是 Promise.all 并发发 7 个只读 RPC，上游同一函数已改串行读；上游注释给的证据是并发把网关压到整段无回包、心跳连续 miss 5 次后账号 forced offline（2026-12-19 03:54 实测）。本仓 core/src/utils/request-priority.ts 没有每账号 in-flight 上限。归通信协议（有上游 diff 与网关上下文），travel.ts 属玩法后端车道需 crossLane 声明。 |
| F-51 | 新增 GET /api/restaurant/levels 暴露餐厅楼层/房间数据（供装修房间预览，web 不耦合 core 目录） | 面板后端 | F-49 | F-46 的数据通路（面板前端提的两种方案里选这个：web 不 import core JSON，避免动 vite server.fs.allow + tsconfig 且不把 402 行 JSON 打进 bundle）。做法：新建 core/src/controllers/admin/restaurant-levels.ts，只读 require core/src/gameConfig/restaurant/RestaurantLevel.json 并做 DTO 归一化（楼层 id/名称、房间矩形 width/height/比例、zone 对应关系），在 restaurant-routes.ts 挂 GET /api/restaurant/levels（走既有 mountGet 模式与鉴权）；不唤醒 worker，不占账号队列。数据文件由 F-49 提供，F-49 done 前不要开工。响应统一 { ok, data } 且错误走 F-06 的 { ok, error, code } 口径。 |

## 阻塞

_空_

## 已完成（最近 10 条）

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-31 | 老账号 restaurant_auto_seat_customers:true 一次性迁移（仅刷其余餐厅开关全 false 的账号，先备份） | 面板后端 | - | 提交 ea357a47（shared-state.ts 迁移实现）+ 494ffb81（5 条用例）。实现：planRestaurantSeatCustomersMigration 从落盘原始值判定（其余 restaurant_auto_* 全 false 才迁移）、applyAccountConfigMigrations 挂在既有 loadGlobalConfig 加载路径、标记 accountConfigMigrations['restaurant-seat-customers-default-off']=1 最后写、worker 进程不参与、describeAccountConfigMigrations 只读干跑、FARM_ACCOUNT_CONFIG_MIGRATION_DRY_RUN=1 可干跑。真机干跑：core/data/account-configs 仅 1.json，12 个餐厅开关全 true（用户手动开过），按口径不动 → 实际改动 0 个账号，只写标记，重跑幂等。备份 core/data/account-configs.bak-20261230。验证 typecheck 绿 + 全量 920/920/0（基线 914）。 |
| F-32 | sharepb 定义修正后 4 处 ReportShare 消费点必须同步改（field_1/field_4 现已编码 0 字节） | 玩法后端 | F-30 | 47ba63a6。share.ts reportShare→{share_id:1,doc_id:42}、reportActivityShare→{share_id:source,doc_id:scene}、snow-wish.ts reportShareOnce、yishuhuanfu 以薯换福→{28,2017}；reportShare 回包 share_infos 灌缓存。新增 core/tests/share-report-fields.test.js 3 条锁旧字段名 encode 0 字节+真机帧字节+回包多键。全量 923/923/0。 |
| F-33 | 活动 122 子字段逐字段降级容错（整包 decode 失败时保住能解的字段） | 通信协议 | - | 提交 5b26e136。transport.ts 加 decodeReplyIsolated（整包 decode 抛错时按 wire 逐字段重建，子消息递归一层，单字段失败只丢该字段）+ actions.ts rawRpc 接上降级（活动 List/Operate/商城）；同一坏字段组合 5 分钟内只记一条 warn（event=restaurant_decode_degraded）。用例 +4 条：样本真实抛错 / f12 坏礼品时 level+score+好礼品仍在 / 正常包不降级且无 warn / 轮询去重。scope 追加 actions.ts。typecheck 绿、eslint 绿、core 全量 1012/1012/0。 |
| F-34 | utils.ts 模块标签补餐厅/活动/宠物/好友（日志模块列不再全是 unknown） | 通信协议 | - | 提交 8dcb2896。utils.ts 两张表补 restaurant/activity/pet/dog/close-friend；新增 core/tests/log-module-tag-restaurant.test.js 4 条。typecheck 绿，core test 998/998/0（基线 994+4）。 |
| F-35 | RecallStudy 抛 1054111 有待缴学费时降级 settle 再继续（含学费钻石保护与阻塞态清理） | 玩法后端 | - | index.ts 落 1054111 降级结清+钻石保护+阻塞态（clearStudyTuitionBlock、快照 tuitionBlockedCount）、auto.ts 给阻塞跳过原因；新增 tests/restaurant-study-tuition.test.js 4 条用例全过。commit ed9f7583。全量 1004 pass / 3 fail（失败在通信协议车道未提交的 transport.ts）。scope 由 auto-social.ts 更正为 auto.ts + 该测试文件，crossLane=true。 |
| F-36 | 极速偷师优先主菜：compareStudyCandidate 加 preferMain，priorityCapReached 追加 main 条件 | 玩法后端 | - | 提交 9c4c457f；typecheck/build/eslint 绿，core 1000/1000/0 |
| F-37 | 爆单计划空领判定：groupLocked/claimedAllAvailable 修正 canClaim，负载高时 defer | 玩法后端 | - | worker.ts 餐厅巡查改 background 班次 + 网关空闲闸门（定时巡查让路、偷学准点唤醒不让），auto.ts 让路不计失败并整轮收尾；新增 tests/restaurant-auto-yield.test.js 4 条用例全过。commit eec4f381。爆单计划 canClaim/空领回读本仓已在 actions.ts（a1f9c4f9），未改。全量 1012 pass / 0 fail。 |
| F-45 | iOS Safari 视口适配：viewport-fit=cover + safe-area-inset-* + dvh | 面板前端 | - | 提交 ba7187ee（仅 web/）：viewport-fit=cover + 新增 utils/visual-viewport.ts 写 --vvh 到 html + .app-shell 改 fixed/inset 0 与 100vh→100dvh→var(--vvh) 三层回退 + body:has(.app-shell) 固定视口禁回弹 + 布局/侧栏/底部导航/弹窗安全区 + 新增 web/tests/ios-safari-viewport.test.mjs 6 条契约用例。验证：web typecheck 0 错、web test 154/154/0、web build 通过；CDP 按 iPhone 390x844 DPR3 实测 docScrollWidth=390 无横向溢出、--vvh=844px。未适用：本仓无 TopAccountMenu.vue，BaseSelect.vue 只是 NSelect 薄包装。真机待验三项：1) 地址栏收起/展开不出现整页拖动 2) 底部按钮不被 Safari 工具栏遮 3) 聚焦输入框键盘弹起时输入框不跑出屏幕。 |
| F-47 | 新建 web/src/utils/runtime-log.ts 的 RUNTIME_EVENT_LABELS 中文事件名（约 80 条） | 面板前端 | - | bfca8812：新建 web/src/utils/runtime-log.ts（RUNTIME_EVENT_LABELS 36 条英文事件中文名 + format/display/hasCjkText），RunLogPanel 的 facets 补选项与事件行都走该映射表，后端 facets 的英文 label 不再当下拉文字；web typecheck 0 错 / test 161/161 / build 通过 |
| F-48 | 宠物旅行结伴协议修复（TravelGrowthFundOperateRequest 逐字段核） | 通信协议 | - | 逐字段核对上游 adb12e79/e40a050a：proto(BuyGoodsReply / TravelReceivedInvite.state 注释 / PlaceItem field 5)与 utils/proto.ts 已同步，travel.ts 9 个改动点全部在位，且 field 5 比上游更严（8103b413：不猜默认 1，按邀请 state 回填否则拒绝）。结论=等价，无协议缺口；本次只清 4 处合并孤儿注释 32b27f63。tsc 绿，travel-protocol 58/58，全量 core 1012/1012/0。GrowthFundOperateRequest 上游未改，无字段风险。 |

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
