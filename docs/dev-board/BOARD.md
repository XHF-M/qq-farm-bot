# 开发看板

> 自动生成，别手改。改 [tasks.json](tasks.json) 后跑 `node tools/dev-board/board.mjs board`。

## 进行中

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-45 | iOS Safari 视口适配：viewport-fit=cover + safe-area-inset-* + dvh | 面板前端 | - | 依据上游 6adeeb3b / 28ed21e7，上游另有 docs/ios-safari-mobile-fix.md 82 行清单。本仓 web/index.html 与 web/src/App.vue 内 safe-area|dvh|Safari 零命中。优先级最高（手机用户直接用不了、改动独立）。 |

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
| F-46 | 装修房间可视化比例/朝向渲染 + RestaurantLevel.json 楼层数据 | 面板前端 | - | 依据上游 1d79f394 / bf77238c。本仓无可视化房间（只有 BuildPartition.vue 的「朝向」列 :156），缺 RestaurantLevel.json（上游 402 行）。数据文件在 core/src/gameConfig/ 属通信协议车道，需一起提跨车道。 |
| F-47 | 新建 web/src/utils/runtime-log.ts 的 RUNTIME_EVENT_LABELS 中文事件名（约 80 条） | 面板前端 | - | 依据上游 6eade882。本仓 web/src/utils/runtime-log.ts 不存在；只新建映射表并替换调用点，别处只引用。与 F-34（后端模块标签）配套。 |
| F-48 | 宠物旅行结伴协议修复（TravelGrowthFundOperateRequest 逐字段核） | 通信协议 | - | 依据上游 adb12e79 / e40a050a（travelpb.proto +14 / activity-center/travel.ts +280 / utils/proto.ts +1）。本仓 travel-carry.ts、travel-auto.ts 已在，协议侧不对。范围跨 proto 与 services/activity-center，需报跨车道。 |

## 阻塞

_空_

## 已完成（最近 10 条）

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-28 | protobuf 回归用例：GrowthFundPendingGift.gift_id 为 string、pending_gifts 不再降级 | 质量医生 | F-18 | 照搬上游 d3dfc1c7 的 core/tests/restaurant-protocol.test.js 同款：用最小构造体（field1 为 string gift_id，带上 5/6/7/8/9 全字段）解 ActivityBodyGrowthFund，断言 level=8、pending_gifts.length=1、gift_id 是 string、confirm_deadline_at=1798650000、state=1；反向用临时 int64 schema 断言仍抛 invalid wire type。只写 core/tests/，不改 proto。 |
| F-29 | 成长任务分享翻倍：ClaimTaskReward 前补 ReportShare(share_id=201, params:[taskId], doc_id=3003) | 玩法后端 | - | 1c59e0a5。claimTaskReward(taskId,true) 先发 ReportShare{share_id:201,params:[taskId],doc_id:3003} 再 claim，失败只 warn 不阻断（最差 1 倍）。F-29 代码按通信协议给的口径落地，端到端翻倍效果待用户实机复核。 |
| F-30 | sharepb.proto 的 ReportShare 定义错：请求缺 params/channel，回包 map<int64,ShareInfo> 误写 bytes result=1 | 通信协议 | F-27 | sharepb ReportShareRequest/Reply 按 ranchpb 对齐（share_id/params/channel/doc_id + map<int64,ShareInfo> share_infos）。真机 204 回包 #234 解出 204/1/102/28 四条；#513 解出 params=[500074]。改后重跑解码脚本 8 帧全解出、请求 roundtrip 对得上真机 hex。evidence.jsonl 8 条 ReportShare 已重生成。消费点 5 处交玩法后端（share.ts:54-57/73-76/59、snow-wish.ts:174-177、yishuhuanfu.ts:1271-1272），现在会 encode 空包必须同步改。提交 e00f0138。typecheck 绿，test 920/920。 |
| F-31 | 老账号 restaurant_auto_seat_customers:true 一次性迁移（仅刷其余餐厅开关全 false 的账号，先备份） | 面板后端 | - | 提交 ea357a47（shared-state.ts 迁移实现）+ 494ffb81（5 条用例）。实现：planRestaurantSeatCustomersMigration 从落盘原始值判定（其余 restaurant_auto_* 全 false 才迁移）、applyAccountConfigMigrations 挂在既有 loadGlobalConfig 加载路径、标记 accountConfigMigrations['restaurant-seat-customers-default-off']=1 最后写、worker 进程不参与、describeAccountConfigMigrations 只读干跑、FARM_ACCOUNT_CONFIG_MIGRATION_DRY_RUN=1 可干跑。真机干跑：core/data/account-configs 仅 1.json，12 个餐厅开关全 true（用户手动开过），按口径不动 → 实际改动 0 个账号，只写标记，重跑幂等。备份 core/data/account-configs.bak-20261230。验证 typecheck 绿 + 全量 920/920/0（基线 914）。 |
| F-32 | sharepb 定义修正后 4 处 ReportShare 消费点必须同步改（field_1/field_4 现已编码 0 字节） | 玩法后端 | F-30 | 47ba63a6。share.ts reportShare→{share_id:1,doc_id:42}、reportActivityShare→{share_id:source,doc_id:scene}、snow-wish.ts reportShareOnce、yishuhuanfu 以薯换福→{28,2017}；reportShare 回包 share_infos 灌缓存。新增 core/tests/share-report-fields.test.js 3 条锁旧字段名 encode 0 字节+真机帧字节+回包多键。全量 923/923/0。 |
| F-33 | 活动 122 子字段逐字段降级容错（整包 decode 失败时保住能解的字段） | 通信协议 | - | 提交 5b26e136。transport.ts 加 decodeReplyIsolated（整包 decode 抛错时按 wire 逐字段重建，子消息递归一层，单字段失败只丢该字段）+ actions.ts rawRpc 接上降级（活动 List/Operate/商城）；同一坏字段组合 5 分钟内只记一条 warn（event=restaurant_decode_degraded）。用例 +4 条：样本真实抛错 / f12 坏礼品时 level+score+好礼品仍在 / 正常包不降级且无 warn / 轮询去重。scope 追加 actions.ts。typecheck 绿、eslint 绿、core 全量 1012/1012/0。 |
| F-34 | utils.ts 模块标签补餐厅/活动/宠物/好友（日志模块列不再全是 unknown） | 通信协议 | - | 提交 8dcb2896。utils.ts 两张表补 restaurant/activity/pet/dog/close-friend；新增 core/tests/log-module-tag-restaurant.test.js 4 条。typecheck 绿，core test 998/998/0（基线 994+4）。 |
| F-35 | RecallStudy 抛 1054111 有待缴学费时降级 settle 再继续（含学费钻石保护与阻塞态清理） | 玩法后端 | - | index.ts 落 1054111 降级结清+钻石保护+阻塞态（clearStudyTuitionBlock、快照 tuitionBlockedCount）、auto.ts 给阻塞跳过原因；新增 tests/restaurant-study-tuition.test.js 4 条用例全过。commit ed9f7583。全量 1004 pass / 3 fail（失败在通信协议车道未提交的 transport.ts）。scope 由 auto-social.ts 更正为 auto.ts + 该测试文件，crossLane=true。 |
| F-36 | 极速偷师优先主菜：compareStudyCandidate 加 preferMain，priorityCapReached 追加 main 条件 | 玩法后端 | - | 提交 9c4c457f；typecheck/build/eslint 绿，core 1000/1000/0 |
| F-37 | 爆单计划空领判定：groupLocked/claimedAllAvailable 修正 canClaim，负载高时 defer | 玩法后端 | - | worker.ts 餐厅巡查改 background 班次 + 网关空闲闸门（定时巡查让路、偷学准点唤醒不让），auto.ts 让路不计失败并整轮收尾；新增 tests/restaurant-auto-yield.test.js 4 条用例全过。commit eec4f381。爆单计划 canClaim/空领回读本仓已在 actions.ts（a1f9c4f9），未改。全量 1012 pass / 0 fail。 |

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
