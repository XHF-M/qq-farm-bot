# 开发看板

> 自动生成，别手改。改 [tasks.json](tasks.json) 后跑 `node tools/dev-board/board.mjs board`。

## 进行中

_空_

## 待办

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-33 | 活动 122 子字段逐字段降级容错（整包 decode 失败时保住能解的字段） | 通信协议 | - | 依据上游 c2e57985 / 48237bd9（transport.ts +399）。本仓 core/src/services/restaurant/transport.ts 现 118 行，grep 122|逐字段|fallback 零命中，无骨架。做法：整包 decode 抛错时按字段 try-catch 重建 message，单字段失败只丢该字段并记 warn；用例锁「f12 单字段坏掉时 level/pending_gifts 仍在」。 |
| F-34 | utils.ts 模块标签补餐厅/活动/宠物/好友（日志模块列不再全是 unknown） | 通信协议 | - | 依据上游 6eade882（+8 行）。core/src/utils/utils.ts:126-148 的 moduleMap 与 inferModuleFromTag 的 tagMap 缺 餐厅→restaurant / 活动→activity / 宠物→pet / 好友（close-friend→好友）。 |
| F-35 | RecallStudy 抛 1054111 有待缴学费时降级 settle 再继续（含学费钻石保护与阻塞态清理） | 玩法后端 | - | 依据上游 bdd1a070 / 7a15698c。本仓 core/src/services/restaurant/index.ts:2268 payStudyTuition RPC 已有（F-17 74583c00），1054111 全仓零命中。需：RecallStudy 抛 1054111 或文案「有待缴学费」→ 调 payStudyTuition 结算后继续；学费钻石扣费走 RESTAURANT_DIAMOND_PROTECTED（tuitionItem.id===1004）；阻塞态用 clearStudyTuitionBlock 清。有真机路径可验。 |
| F-36 | 极速偷师优先主菜：compareStudyCandidate 加 preferMain，priorityCapReached 追加 main 条件 | 玩法后端 | - | 依据上游 13b36246。core/src/services/restaurant/index.ts:2476 compareStudyCandidate(a,b) 现只比 dishUnlockLevel → totalProficiency → fee；上游改 compareStudyCandidate(a,b,preferMain) 且 preferMain = fastStudy，priorityCapReached = myLevel>0 && chosen.level>=myLevel && (!preferMain || chosen.dish?.type===main)。F-22 没覆盖这条。策略面板文案「优先主菜」同步（跨 web/ 需报跨车道）。 |
| F-37 | 爆单计划空领判定：groupLocked/claimedAllAvailable 修正 canClaim，负载高时 defer | 玩法后端 | - | 依据上游 72e8c207 / 1b6d78b1。上游在 mapGrowthTier 里算 groupLocked/claimedAllAvailable 再修正 canClaim；本仓 core/src/services/restaurant/index.ts 内 canClaim|claimable 零命中。另含 defer under load（负载高推迟本轮领奖）。 |
| F-38 | 偷师好友建档 + 菜系等级筛选 + 外菜系新菜自动收录 | 社交后端 | - | 依据上游 6eade882 / c6699a2a（auto-social.ts +635）。要点：好友侧建档（gid→餐厅快照）、按菜系等级筛偷师目标、偷师到本仓未收录的新菜自动写进 catalog。这是 F-36 的上下文依赖，建议先做 F-36。 |
| F-39 | 通知领取调度统一入口 + 同账号消费互斥（避免 auto-social/auto-staff 并发领） | 玩法后端 | - | 依据上游 39a7a279（restaurant-automation.ts/actions.ts/auto-budget.ts/round.ts/transport.ts 多点）。本仓无 auto-budget.ts/round.ts，auto-social.ts 与 auto-staff.ts 各自领通知。按看板口径不整文件替换：在单体布局里收敛成单一调度入口 + 同账号互斥。 |
| F-40 | 1000020 进场被拒按跳过处理，且不误发 LeaveScene | 社交后端 | - | 依据上游 ceaabbcc。本仓 core/src/services/restaurant/auto-social.ts:53 RETRY_USE_CODES = new Set([1000020, 1020001]) 把 1000020 当重试；1054101 已按跳过（index.ts:2457 STUDY_NOT_OPEN_CODE）。上游口径：1000020 跳过该好友且不发 LeaveScene，否则未进场就发离场刷失败。 |
| F-41 | 每日分享重复领取告警去重 + 未解锁图鉴/商店/场景轮询静默 | 面板后端 | - | 依据上游 b9dead2c / 70b90385。core/src/services/share.ts:95,138 已有「分享礼包今日已领取」静默；缺 core/src/utils/network.ts(+12) 的告警去重，以及 illustrated.ts(+10)/rare-shop-auto.ts(+17)/rare-shop.ts(+6) 遇未解锁直接跳过不刷日志。 |
| F-42 | 新建 scene-log-store 场景日志存储并接 runtime-engine/data-provider/account-routes | 面板后端 | - | 依据上游 21ab0907。本仓 core/src/runtime/scene-log-store.ts 不存在；上游 184 行等价物 + runtime-engine.ts(5)/data-provider.ts(8)/account-routes.ts(2)。只搬存储，不搬共享侧栏布局（那是既定选择，见 upstream-gap.md 第四节）。 |
| F-43 | 餐厅查询排队超时后前端不再转圈（transport 超时口径 + store 收敛） | 面板后端 | - | 依据上游 f3619589 / 81f41ee9。core/src/services/automation-lock.ts 已在本仓（107 行上游改动），缺 core/tests/restaurant-queue.test.js(135)、web/src/stores/restaurant.ts(31)、transport.ts(41) 的排队超时改造。跨 web/ 需报跨车道或改派。 |
| F-44 | 流水归因修正 + 经营/未归因拆分 + 筛选导出（currency-ledger/ledger-export） | 面板后端 | - | 依据上游 a3d56a49。本仓 currency-ledger.ts / ledger-export.ts 均不存在；上游 +396/+111 行，改 operation-ledger.ts(77)/commerce.ts(26)/mall.ts(41)/farm/api.ts(59) 等 15 文件。工作量最大，建议排最后。 |
| F-45 | iOS Safari 视口适配：viewport-fit=cover + safe-area-inset-* + dvh | 面板前端 | - | 依据上游 6adeeb3b / 28ed21e7，上游另有 docs/ios-safari-mobile-fix.md 82 行清单。本仓 web/index.html 与 web/src/App.vue 内 safe-area|dvh|Safari 零命中。优先级最高（手机用户直接用不了、改动独立）。 |
| F-46 | 装修房间可视化比例/朝向渲染 + RestaurantLevel.json 楼层数据 | 面板前端 | - | 依据上游 1d79f394 / bf77238c。本仓无可视化房间（只有 BuildPartition.vue 的「朝向」列 :156），缺 RestaurantLevel.json（上游 402 行）。数据文件在 core/src/gameConfig/ 属通信协议车道，需一起提跨车道。 |
| F-47 | 新建 web/src/utils/runtime-log.ts 的 RUNTIME_EVENT_LABELS 中文事件名（约 80 条） | 面板前端 | - | 依据上游 6eade882。本仓 web/src/utils/runtime-log.ts 不存在；只新建映射表并替换调用点，别处只引用。与 F-34（后端模块标签）配套。 |
| F-48 | 宠物旅行结伴协议修复（TravelGrowthFundOperateRequest 逐字段核） | 通信协议 | - | 依据上游 adb12e79 / e40a050a（travelpb.proto +14 / activity-center/travel.ts +280 / utils/proto.ts +1）。本仓 travel-carry.ts、travel-auto.ts 已在，协议侧不对。范围跨 proto 与 services/activity-center，需报跨车道。 |

## 阻塞

_空_

## 已完成（最近 10 条）

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-23 | 自动雇佣智能排班：特长品阶 + 岗位对口，含好友雇佣(source=2)与 StaffQuota.max=0 语义修正 | 玩法后端 | F-10 | 已实现并提交：4ca7938f（自动雇佣主功能 auto-staff.ts/actions.ts/auto.ts/index.ts/worker.ts/config/restaurant-automation.ts/types/config.ts）+ d0da9275（跨车道，Chief 授权：shared-state.ts 与 account-config.ts 补 5 个默认值及三处归一化）。要点：① staffVacancy 修正 StaffQuota.max===0 语义（0=无单岗上限、只受 max_staffs 总人数限制）；② 好友雇佣 source=2 放开 cfgId 下限（cfg_id=0 只按 gid 认人）；③ 候选人按特长 buff 与岗位对口打分排序（gradeGain→newTypeCount→peakGrade→exactRoleMatch→roleSpecialistCompetition→hasMatchingBuff→backupGrade→roleCount→wage），价格/档位记忆只对 NPC 记；④ 新开关 restaurant_auto_hire（默认关）排在领工资之后；⑤ 新配置键 restaurant_hire_roles/hours/limit/friend，三处归一化（normalizeAccountConfig/applyConfigSnapshot/cloneAccountConfig）均已接。验证：core typecheck/build 绿、eslint 无告警、core test 971/971/0（not ok 601 转绿）。面板 UI 由面板前端另做；质量医生可补 F-23 用例。 |
| F-24 | 指定好友送花：仓库餐厅鲜花装饰按配置送给指定好友，亲密度满额跳过 | 社交后端 | F-22 | 代码：23dfea6d(模块+配置) / 45d2af7a(面板默认值类型) / 3ea11a2e(前端控件) / c0b3f2de(挂载点) / d1d81a10(查不到周余量改照送) / 98c4a38a(真机校准：判定只看 Use 回包)。验收口径（真机 17:33 抓包）= ItemService.Use 回包 used_items 有 6021×1 且随后 GetRestaurant/GetRestaurantVisitorView 的 restaurant.social.social_items 多出一条 placer_gid=自己 的记录。不看花有效期、不数已有条数（用户口径：能送出去就送，重复送允许）；MAX_DECOR_GIFTS_PER_ROUND=3 只是本仓库单轮节流、不是服务端上限；1054003 语义未真机验证，按跳过处理；每日次数不是限制（ItemUseDailyNotify {6021: current 3 / limit 1000}），送不出去只会是背包没花。typecheck 绿 + core test 961/961/0。 |
| F-25 | 偷师 banner 文案与状态：进行中显示已积累熟练度，status=2 显示「已完成，待召回」 | 面板前端 | - | 00c207da；typecheck 0 错、web test 138/138、build 46.93s。缺口：岗位配额(StaffQuota)后端未透传，本仓库面板无该 UI，按在岗上限 limit=0→不限 处理。 |
| F-26 | 上游搬运配套用例：牧场回执 / 研发试配探测 / 好友缓存 / 极速偷师唤醒 / 招募空位语义 / 送花跳过 | 质量医生 | F-19,F-20,F-21,F-22,F-23,F-24,F-25 | 逐项锁行为：F-19 扣量/余量/目标三者不一致必须 unknown 且空背包不当作零；F-20 1054209 一次后 requiredCount 被记住、单轮不超过 8 次、池外 ingredient 被过滤；F-21 盘缓存命中后不再发请求且 name 缺省为 GID:<gid>；F-22 status=1 且剩余 0 秒时 10s 后重试、status=2 时立即唤醒、跨好友择优取最高等级；F-23 StaffQuota.max=0 允许继续招、max=1 招满即止；F-24 亲密度满额不发包。用例只写测试目录，实现改动交各车道。 |
| F-27 | 解析 2026-12-30 Reqable 真机抓包：TaskInfo(场景3)/偷学四件套/雇员候选/送花/成长基金礼包 | 通信协议 | - | 六项交付写进 tools/capture-20261230/README.md（+evidence.jsonl 106 帧 / rpc-index.txt 全量 998 帧索引），解析脚本 tools/decode-reqable-capture.mjs。① TaskInfo(场景3)：回包外层是 task_info，每日 600001-3 已领，成长链仅 500074 share_multiple=2，同会话 do_shared=true 实发奖励恰好×2，且真机先发 ReportShare{share_id:201,params:[taskId],doc_id:3003} 再 claim。② 偷学只有 GetStudyDispatches/GetHostLearners/RecallStudy 三个 RPC 样本：state=2(DONE) 的 dispatch 37 pending_proficiency=4 是真机 pending 实例，真机用 RecallStudy(end_reason=2) 结算；learners 为空，payable_tuition 无实例。③ 负结果：4 个 growth_fund 的 pending_gifts 全空、field 12 一次未出现，gift_id wire type 本抓包无法佐证（反证：改回 int64 同样整包成功）。④ 雇员候选 NPC(source=1,有 cfg_id) 与真人(source=2,有 gid/shop/end_at/employer_shop) 字段集合不同，hire_sec 恒 21600/43200/86400，wage 2970 与 ×1.1/×1.3。⑤ CloseFriendService 无送花接口，亲密度余量在 intimacy/intimacy_next（700+370=1070 证实）。⑥ sharepb 的 ReportShare 定义错、ranchpb 版才对；真机 ReportShare{204,doc_id=3005}（代码默认 3001），任务翻倍分享为 {201,params:[taskId],3003}。抓包原文件未入库，gid/昵称/头像已打码。typecheck 通过，core test 914/914 通过。 |
| F-28 | protobuf 回归用例：GrowthFundPendingGift.gift_id 为 string、pending_gifts 不再降级 | 质量医生 | F-18 | 照搬上游 d3dfc1c7 的 core/tests/restaurant-protocol.test.js 同款：用最小构造体（field1 为 string gift_id，带上 5/6/7/8/9 全字段）解 ActivityBodyGrowthFund，断言 level=8、pending_gifts.length=1、gift_id 是 string、confirm_deadline_at=1798650000、state=1；反向用临时 int64 schema 断言仍抛 invalid wire type。只写 core/tests/，不改 proto。 |
| F-29 | 成长任务分享翻倍：ClaimTaskReward 前补 ReportShare(share_id=201, params:[taskId], doc_id=3003) | 玩法后端 | - | 1c59e0a5。claimTaskReward(taskId,true) 先发 ReportShare{share_id:201,params:[taskId],doc_id:3003} 再 claim，失败只 warn 不阻断（最差 1 倍）。F-29 代码按通信协议给的口径落地，端到端翻倍效果待用户实机复核。 |
| F-30 | sharepb.proto 的 ReportShare 定义错：请求缺 params/channel，回包 map<int64,ShareInfo> 误写 bytes result=1 | 通信协议 | F-27 | sharepb ReportShareRequest/Reply 按 ranchpb 对齐（share_id/params/channel/doc_id + map<int64,ShareInfo> share_infos）。真机 204 回包 #234 解出 204/1/102/28 四条；#513 解出 params=[500074]。改后重跑解码脚本 8 帧全解出、请求 roundtrip 对得上真机 hex。evidence.jsonl 8 条 ReportShare 已重生成。消费点 5 处交玩法后端（share.ts:54-57/73-76/59、snow-wish.ts:174-177、yishuhuanfu.ts:1271-1272），现在会 encode 空包必须同步改。提交 e00f0138。typecheck 绿，test 920/920。 |
| F-31 | 老账号 restaurant_auto_seat_customers:true 一次性迁移（仅刷其余餐厅开关全 false 的账号，先备份） | 面板后端 | - | 提交 ea357a47（shared-state.ts 迁移实现）+ 494ffb81（5 条用例）。实现：planRestaurantSeatCustomersMigration 从落盘原始值判定（其余 restaurant_auto_* 全 false 才迁移）、applyAccountConfigMigrations 挂在既有 loadGlobalConfig 加载路径、标记 accountConfigMigrations['restaurant-seat-customers-default-off']=1 最后写、worker 进程不参与、describeAccountConfigMigrations 只读干跑、FARM_ACCOUNT_CONFIG_MIGRATION_DRY_RUN=1 可干跑。真机干跑：core/data/account-configs 仅 1.json，12 个餐厅开关全 true（用户手动开过），按口径不动 → 实际改动 0 个账号，只写标记，重跑幂等。备份 core/data/account-configs.bak-20261230。验证 typecheck 绿 + 全量 920/920/0（基线 914）。 |
| F-32 | sharepb 定义修正后 4 处 ReportShare 消费点必须同步改（field_1/field_4 现已编码 0 字节） | 玩法后端 | F-30 | 47ba63a6。share.ts reportShare→{share_id:1,doc_id:42}、reportActivityShare→{share_id:source,doc_id:scene}、snow-wish.ts reportShareOnce、yishuhuanfu 以薯换福→{28,2017}；reportShare 回包 share_infos 灌缓存。新增 core/tests/share-report-fields.test.js 3 条锁旧字段名 encode 0 字节+真机帧字节+回包多键。全量 923/923/0。 |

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
