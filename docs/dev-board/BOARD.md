# 开发看板

> 自动生成，别手改。改 [tasks.json](tasks.json) 后跑 `node tools/dev-board/board.mjs board`。

## 进行中

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-38 | 偷师好友建档 + 菜系等级筛选 + 外菜系新菜自动收录 | 社交后端 | - | 依据上游 6eade882 / c6699a2a（auto-social.ts +635）。要点：好友侧建档（gid→餐厅快照）、按菜系等级筛偷师目标、偷师到本仓未收录的新菜自动写进 catalog。这是 F-36 的上下文依赖，建议先做 F-36。

【挂载派单 2026-12-30 21:22】纯函数层已交付 e55835cb（core/src/services/restaurant/auto-social.ts + core/tests/restaurant-study-profile.test.js 10 条，1048/1048/0）。挂载点三处（含档案写入与 save）在 core/src/services/restaurant/index.ts 的 autoDispatchRestaurantStudy，属玩法后端车道，由玩法后端挂。首席裁定：菜系剪枝的 readRecipeProgress() 允许每轮多一次 RPC，但只在偷师调度轮（不是每次巡查）且同轮复用结果，不许重复读。

【2026-12-31 10:12 更新】玩法后端三处挂载已落地（5f53eeff），不再 blocked；等用户真机验证后标 done。 |

## 待办

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-67 | 按 F-64 定论清掉面板残留旧口径：「每人每周亲密度满了自动跳过」（装饰花无周限额） | 面板前端 | F-64 | 两处文案还写着「每人每周亲密度满了自动跳过，每轮最多送 3 束」，与 2026-12-31 抓包定论冲突（装饰花 6021/6022/6023 没有周亲密度限额，日限 100 次三色共享）：web/src/components/settings/RestaurantAutomationCard.vue:281、web/src/components/restaurant/RestaurantPanel.vue:951。改成「同一好友每餐厅最多同时摆 3 束，每日 100 次三色共享」之类的准确说法即可，不动逻辑。 |
| F-68 | core/tests/restaurant-gift-decor.test.js:251 用例标题还写「每餐厅每 placer 3 条」，按 F-64 定论改正 | 通信协议 | F-64 | 用例标题「送花：回包带 social_items（每餐厅每 placer 3 条）不影响扣花计数」里的「3 条硬上限」是旧说法——用户 12-30 已纠正（三条 expires_at 相同只是同批未过期花快照，到期会消失），F-66 已把 auto-social.ts 文件头改准。只改标题措辞，断言不动。 |

## 阻塞

_空_

## 已完成（最近 10 条）

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-57 | 账本与归因的回归用例：四条 /api/*-ledger 路由 + 归因折叠 + 未归因拆分 | 质量医生 | - | cac66cba：+2 文件/11 条用例（查询夹取、游标失效、买种子最近匹配、HARVEST 键锚定、经营/未归因恒等、direction:none、导出 100 页 5 万行封顶、CSV 转义）；core 全量 1176/1176/0 |
| F-58 | 自动化页「补货阈值」改完保存、切菜单回来又变回 0（设置项不回存） | 面板前端 | - | 用户实测（2026-12-30 22:42）：自动化页面补货节奏填完保存，切换菜单回来又变回 0。
已核过的线索：字段 restaurant_restock_threshold_percent 在 core/src/types/config.ts:173、core/src/config/restaurant-automation.ts:34（RESTAURANT_RESTOCK_THRESHOLD_KEY）、core/src/models/store/shared-state.ts:218（默认 0）与 :561（数值键白名单）、core/src/models/store/account-config.ts:182 都有，持久化层看起来是通的。
web 侧：web/src/stores/setting.ts:212 有类型；web/src/components/settings/RestaurantAutomationCard.vue:58 定义 RESTOCK_THRESHOLD_KEY、:174 setRestockThreshold 做了 0..99 夹取、:202 绑定 modelValue[RESTOCK_THRESHOLD_KEY] ?? 0；卡片在 :973 用 Object.assign(settings.automation, next) 合并草稿；保存按钮 :1163 emit save；父级两处用法 web/src/views/Settings.vue:2268、web/src/views/RanchStrategy.vue:159/175。
优先怀疑：① 父级保存整个 settings.automation 时，后端 PUT 的 key 过滤或数值键白名单把它丢掉；② 保存后重新拉取又覆盖了本地值；③ 0 被当 falsy 丢弃（if (value) / || 默认）。
要求：先写一条失败用例把「存进去 → 重读还是原值」锁住，再修，别只改前端表象。若根因在后端，把最小复现报给 Chief 转玩法后端，不要自己跨车道改生产代码。 |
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
