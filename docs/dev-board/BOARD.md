# 开发看板

> 自动生成，别手改。改 [tasks.json](tasks.json) 后跑 `node tools/dev-board/board.mjs board`。

## 进行中

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-38 | 偷师好友建档 + 菜系等级筛选 + 外菜系新菜自动收录 | 社交后端 | - | 依据上游 6eade882 / c6699a2a（auto-social.ts +635）。要点：好友侧建档（gid→餐厅快照）、按菜系等级筛偷师目标、偷师到本仓未收录的新菜自动写进 catalog。这是 F-36 的上下文依赖，建议先做 F-36。

【挂载派单 2026-12-30 21:22】纯函数层已交付 e55835cb（core/src/services/restaurant/auto-social.ts + core/tests/restaurant-study-profile.test.js 10 条，1048/1048/0）。挂载点三处（含档案写入与 save）在 core/src/services/restaurant/index.ts 的 autoDispatchRestaurantStudy，属玩法后端车道，由玩法后端挂。首席裁定：菜系剪枝的 readRecipeProgress() 允许每轮多一次 RPC，但只在偷师调度轮（不是每次巡查）且同轮复用结果，不许重复读。

【2026-12-31 10:12 更新】玩法后端三处挂载已落地（5f53eeff），不再 blocked；等用户真机验证后标 done。

【2026-12-31 10:20 真机数据校验】用户 10:17 报真机有偷师操作，第二批抓包 capture-20261231b 里 dispatch 41–47 的 state/end_reason/pending_proficiency/recall_ready_at 语义与 index.ts:2069-2120 的判定一致（2=学满、3=已召回；predicted 与 gained 对齐）。缺口：抓包里没有 DispatchStudy 请求帧，dispatch 47（10:06:53）应是在手机端点的一次，PC 客户端只抓到 GetStudyDispatches 轮询。 |

## 待办

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-69 | 归档 2026-12-31 10:16 第二批抓包：偷师 dispatch 记录语义 + RecallStudy 回包（缺 DispatchStudy 请求） | 通信协议 | F-64 | 用户 10:17 报「真机里有偷师操作」。已解 C:/Users/Administrator/AppData/Roaming/Reqable/capture → tools/capture-20261231b（21 websocket / 2386 帧）。
结论：**全库四批抓包里没有任何 DispatchStudy / GetStudyCandidates / PayStudyTuition 请求**，只有 GetStudyDispatches / GetHostLearners / RecallStudy；dispatch 47 的 start_at=10:06:53 落在抓包时间窗内却没有请求帧，说明发起偷师是在没被抓的那个客户端（手机）点的。
可归档的实证：
- state：1=进行中、3=已结算；dispatch 47(state1) learned_sec 560/plan 720、expected_proficiency 2 / pending_proficiency 1、recall_ready_at=start+30s、protection_end_at=start+600s（10 分钟保护期）、host_type 1。
- end_reason：2=学满（learned==plan、gained==expected）、3=已召回（dispatch 45 learned 1384/1800 gained 3<5），与 web/src/components/restaurant/RestaurantPanel.vue:623-635 的文案映射一致。
- RecallStudy：REQ {dispatch_id:"37"} → RESP {end_reason:2, learned_sec:"1440", gain_result:{gained_proficiency:"4", total_proficiency:"4", proficiency_full:true}}。
交付：tools/capture-20261231b/README.md（打码，frames.jsonl 已 .gitignore）+ docs 补一节，并明确「DispatchStudy 请求样本仍缺、需要在被抓的客户端上点一次」。 |

## 阻塞

_空_

## 已完成（最近 10 条）

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-62 | 动作类按钮点了只弹提示、页面状态不刷新（营业页清理为起点，全站排查同类） | 面板前端 | - | 用户实测（2026-12-30 22:44）：营业页面点清理按钮后页面状态没更新，只提示了而已；要求排查其他页面是否也这样，一起改。
方向：这类「发完动作只 toast、不重取快照」的问题多半是 runAction 之后没有重新拉当前页的数据源（餐厅 snapshot / 牧场 / 农场）。做法：先找 RestaurantPanel 的清理入口与它对应的数据源，动作成功后按分区重取（注意餐厅首屏 RPC 已由 F-50 改成串行 + 跨调用闸门 activityReadTail，别并发打一堆）；再扫全站 runAction / 动作调用点，列出「只 toast 不刷新」的清单逐条修，并补一条前端用例（mock 一次动作后断言对应 store 重新拉取过）。
同页的补货/雇佣/装修保存等动作一起看，别只修清理一个按钮。 |
| F-59 | 自动化页所有选项改为统一一个保存条/保存按钮（去掉每个分组各自的保存按钮） | 面板前端 | F-58 | 范围收窄（用户确认）：只保留餐厅玩法自动化（AutoPartition 去两处内联保存按钮只留底部保存条 + RestaurantPanel 离开守卫），回退设置页/牧场策略并删除 AutomationSaveBar/automation-draft 工具与用例；a724e398，typecheck 0 / test 208 / build 绿 |
| F-60 | 手动雇佣可选时长 6/12/24 小时（后端 HireStaffRequest 传时长） | 玩法后端 | - | 用户要求（2026-12-30 22:44）：候选列表手动雇佣可选 6/12/24 小时。
实现（676a9d65）：HireStaffRequest 没有独立时长字段，时长由 HireTarget.tier_id 表示（staff_tiers：1=6h / 2=12h / 3=24h，按 hireSec 换算）。手动雇佣传 hours（也接受 hireHours / hire_hours），只认 {6,12,24}，换算成 tier_id 传 RPC；不传时沿用旧逻辑（默认 1 = 6h）。非法值或 hours 与显式 tierId 冲突 → RESTAURANT_INVALID_INPUT 且不发 RPC。回包新增 tierId 与 hours。自动雇佣的 restaurant_hire_hours 未改。用例 6 条，全量 1182/0。 |
| F-61 | 雇员候选列表手动雇佣加 6/12/24 小时选择器（接 F-60） | 面板前端 | F-60 | 实现（a85d0916）：雇用确认弹窗加「雇佣时长」单选 6/12/24 小时（默认候选主档），切档即时更新档位与代价，并列各档报价；只传 hours 不传 tierId。restaurant-hire.mjs 新增 hireCostForHours() / defaultHireHours() + 3 条用例。顺带修原有移动端 bug：.rest-modal 加 grid-template-columns: minmax(0,1fr)，390px 视口弹窗 440px 溢出 → 342px。web test 190/190、typecheck 0 错、build 过。 |
| F-63 | ledger-export 三处缺陷：csvCell 漏 - 号、formatDateTime 每格新建、非法时区兜底不输出本地时间 | 玩法后端 | - | 质量医生在 F-57 回归用例（cac66cba）里报的三条生产侧发现，交 F-44 车道修。
1. core/src/services/ledger-export.ts:11 的 csvCell 正则是 /^[=+@]/，漏了 - ：CSV 公式注入还能从「-1+1」进来。要改成覆盖 - 号（注意：纯负数金额是否也该转义，一并想清楚并在用例里定死口径）。
2. formatDateTime（ledger-export.ts:24-38）每格新建 Intl.DateTimeFormat，5 万行导出耗时 8.1 秒；按 timeZone 缓存实例即可。
3. 同函数非法时区兜底只返回日期，注释里说的「本地时间」没输出——要么改代码输出本地时间，要么改注释对齐实际，但得在用例里锁住行为。
4. 顺带（质量医生的建议，你定要不要做）：网络层 5 秒归因窗口没有可注入测试缝，只能源码断言兜住；可考虑导出 __getRecentCompletedForTest() 之类的测试钩子，让行为用例能真跑。
验收：先补失败用例（CSV 的 - 开头转义、时区缓存复用、非法时区行为），再修；核心全量不降。
【完成 2026-12-30】4c7160da：三条全修——csvCell 覆盖 - 号（纯数字 -1200/-12.5 不转义，口径写进用例）、formatDateTime 按 timeZone 缓存实例（老写法 50k 次构造 6114ms → 整张 50k 行导出 654ms）、非法时区降级到 CONFIG.timeZone 仍输出完整「YYYY-MM-DD HH:mm:ss」。
22cd7c82：道具商店归因改走 buildLedgerAttribution（farm.manual|auto.buy_props:<id>），currency-ledger 读取时把新键与历史 farm.props.buy:<id> 一起折到 farm.buy_props:<id>，历史流水不分裂。
43307511：可选第 4 条做了——network.ts 抽出 trimRecentCompletedRequests + 三个 __*ForTest 钩子，新增 2 条行为用例跑通 5 秒裁剪/40 条上限/方向过滤。
验证：core tsc --noEmit 0；全量 1195/1195/0；eslint 改动文件 0。 |
| F-64 | 归档 2026-12-31 真机抓包（好友送花 6021 / 小兔子 6011 / CheckIntimacyWeeklyLimit）并补文档 | 通信协议 | - | 用户 2026-12-31 09:11 报「我已抓包 给好友送花」。抓包在 C:/Users/Administrator/AppData/Roaming/Reqable/capture，
已用 /c/Users/Administrator/.omo/codegraph/node.exe tools/decode-reqable-capture.mjs 解到 tools/capture-20261231/（14 个 websocket 文件 / 2024 帧；147 帧 gate 解失败，属非 gate 帧）。

三条证据（本地已解出，字段原样抄录）：
1) 好友餐厅摆装饰花：VisitService.EnterScene{host_gid,global_scene_id:3,reason:2} → ItemService.Use{item:{id:"6021",count:"1"},target:{host_gid,use_config_id:"602106"}} → VisitService.LeaveScene{host_gid,global_scene_id:3}。
   UseReply: used_items[{id:"6021",count:"1"}] + items[{id:"1104",count:"30"}] + restaurant.social_items[{instance_id:"41",item_id:"6021",placer_gid,expires_at:"1798765810",use_config_id:"602106",x:"18",y:"18",placer_avatar_url}]。
2) 小兔子（农场级放置道具，不是花）：ItemService.Use{item:{id:"6011",count:"1",uid:"11160"},target:{host_gid,use_config_id:"0"}} → UseReply used_items 6011×1 + social_reward{item_id:"6011",items:[{id:"1101",count:"30"}]}。
3) CheckIntimacyWeeklyLimit 两次回包差异是关键（见 F-65）：item_id=6011 → {uid, remaining:"18", period_start:"1798387200", period_end:"1798992000", flag:"1"}；item_id=6021 → {uid, period_start, period_end, flag}，**没有 remaining 字段**。

交付：tools/capture-20261231/README.md（gid/昵称/头像打码）+ rpc-index.txt 入库，frames.jsonl 不入库（.gitignore 已加）；
在既有协议文档补一节，写清「餐厅装饰花没有周亲密度限额」这条结论及其证据帧。
规矩：路径限定 git add；抓包原文件与 frames.jsonl 绝不入库。 |
| F-65 | 致命：周亲密度「字段缺失」被当 0，装饰花送花永远走「已满跳过」 | 社交后端 | - | 修复：fetchWeeklyIntimacy 用 hasOwnProperty 判 remaining 是否真的下发（proto3 0 会被省略），缺字段→hasRemaining:false/remaining:null；auto-social.ts 三态 weeklyGate（limited/unlimited/unknown），缺字段照常送、<=0 才跳过、抛错照常试；close-friend-auto.ts 同步判定。core tests 1199/1199/0（+4），tsc/eslint 新增代码干净。 |
| F-66 | auto-social.ts 文件头注释过时：expires_at 应 +24h、日限 100 且三色共享、装饰花无周亲密度限额 | 通信协议 | F-64 | 提交 a23bf3a6：auto-social.ts 文件头注释按 F-64 抓包定论改准（+24.01h / limit 100 三色共享 / 无周亲密度限额 / 回包无 social_reward），docs §9 与 capture README 同步。只改注释与文档，core tsc exit 0，restaurant-gift-decor 21/21。 |
| F-67 | 按 F-64 定论清掉面板残留旧口径：「每人每周亲密度满了自动跳过」（装饰花无周限额） | 面板前端 | F-64 | 两处文案还写着「每人每周亲密度满了自动跳过，每轮最多送 3 束」，与 2026-12-31 抓包定论冲突（装饰花 6021/6022/6023 没有周亲密度限额，日限 100 次三色共享）：web/src/components/settings/RestaurantAutomationCard.vue:281、web/src/components/restaurant/RestaurantPanel.vue:951。改成「同一好友每餐厅最多同时摆 3 束，每日 100 次三色共享」之类的准确说法即可，不动逻辑。 |
| F-68 | core/tests/restaurant-gift-decor.test.js:251 用例标题还写「每餐厅每 placer 3 条」，按 F-64 定论改正 | 通信协议 | F-64 | 提交 6ab5a627：core/tests/restaurant-gift-decor.test.js:251 用例标题改为「回包带 social_items（同批未过期花快照）不影响扣花计数」，断言与测试体零改动；该文件 21/21 绿。 |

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
