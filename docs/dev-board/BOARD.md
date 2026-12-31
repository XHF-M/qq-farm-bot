# 开发看板

> 自动生成，别手改。改 [tasks.json](tasks.json) 后跑 `node tools/dev-board/board.mjs board`。

## 进行中

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-38 | 偷师好友建档 + 菜系等级筛选 + 外菜系新菜自动收录 | 社交后端 | - | 依据上游 6eade882 / c6699a2a（auto-social.ts +635）。要点：好友侧建档（gid→餐厅快照）、按菜系等级筛偷师目标、偷师到本仓未收录的新菜自动写进 catalog。这是 F-36 的上下文依赖，建议先做 F-36。

【挂载派单 2026-12-30 21:22】纯函数层已交付 e55835cb（core/src/services/restaurant/auto-social.ts + core/tests/restaurant-study-profile.test.js 10 条，1048/1048/0）。挂载点三处（含档案写入与 save）在 core/src/services/restaurant/index.ts 的 autoDispatchRestaurantStudy，属玩法后端车道，由玩法后端挂。首席裁定：菜系剪枝的 readRecipeProgress() 允许每轮多一次 RPC，但只在偷师调度轮（不是每次巡查）且同轮复用结果，不许重复读。 |
| F-56 | web 面板流水展示 + 筛选 + 导出按钮（接 F-44 的四条 /api/*-ledger 路由） | 面板前端 | F-44 | F-44 已落地的后端接口：GET /api/currency-ledger（分页/游标）、GET /api/currency-ledger/export（CSV，BOM + 公式注入转义）、GET /api/operation-ledger、GET /api/operation-ledger/export（农场/牧场两本）。前端要：流水列表（时间/方向/金额/余额/归因 reason/归因来源）、经营与未归因拆分视图、按 reason/keyword 筛选、导出按钮（走浏览器下载，不要自己拼 CSV）、以及 operation-ledger 两本账的切换。排在 F-43 之后。 |

## 待办

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-59 | 自动化页所有选项改为统一一个保存条/保存按钮（去掉每个分组各自的保存按钮） | 面板前端 | F-58 | 用户要求（2026-12-30 22:43）：所有自动化的所有选项修改完，只要一个保存按钮，不要每个单独一个。
现状：web/src/components/settings/AutomationSettingsForm.vue:1163 自己有保存按钮并 emit save；web/src/components/restaurant/RestaurantPanel.vue 也有保存条（:1060 注释：只改本地草稿、出现保存条再点保存）；web/src/views/Settings.vue:2268 与 web/src/views/RanchStrategy.vue:159/175 各有一套。
目标：整页只有一个落盘入口，任何改动汇总到同一份草稿，未保存时统一提示（含「有 N 项未保存」），路由离开前提示；保存一次落盘全部。F-58 回存已修，可以做这条。 |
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
| F-65 | 致命：周亲密度「字段缺失」被当 0，装饰花送花永远走「已满跳过」 | 社交后端 | - | 真机抓包（2026-12-31，见 F-64）证明：CheckIntimacyWeeklyLimit(item_id=6021) 回包 **没有 remaining 字段**（只有 uid/period_start/period_end/flag），
而 item_id=6011 的回包有 remaining="18"。

现在这条链路会把送花全部挡掉：
1. core/src/services/close-friend.ts:450 `const remaining = num(reply.remaining);`，num() 见 :133-136，toNum(undefined)=0 → remaining 变成 0；
2. core/src/services/restaurant/auto-social.ts 的 weeklyRemaining() 只判 Number.isFinite(remaining)，拿到 0 而非 null；
3. runGiftDecor 里 `remaining <= 0` → 打「本周亲密度已满，跳过」并 continue → 装饰花一束都送不出去。
core/src/core/worker.ts:983 的挂载没注入 deps.fetchWeeklyIntimacy，走真实 close-friend 实现，所以线上必然如此。

修的口径（用抓包定死，不要猜）：
- 回包「没有 remaining 字段」= 该道具没有周亲密度限额 → 可送（不是 0、不是已满）。
- 「有 remaining 且 <= 0」才是已满 → 跳过。
- 「RPC 抛错 / 解不出」仍是未知 → 记 warn 后照常尝试（保留现有行为）。
建议 fetchWeeklyIntimacy 返回 remaining: number|null 并另给 hasRemaining 布尔；注意 close-friend 内部 :537 的展示逻辑不能因 null 崩。

验收：先补失败用例（remaining 缺失 → 照常发 Use；remaining=0 → 跳过；RPC 抛错 → 照常尝试），再改代码；
core tsc --noEmit 0；全量不降（当前 1195/1195/0）；eslint 只跑自己改动文件。 |

## 阻塞

_空_

## 已完成（最近 10 条）

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-52 | 家具几何字段透传：furniture DTO 补 gridWidth/gridHeight/defaultDirection/directionMask/canDrag/placeLayer | 玩法后端 | F-49 | 提交 962ff202：新建 core/src/services/restaurant/furniture-geometry.ts（72 条 gameConfig 几何索引 + attachFurnitureGeometry 合入 DTO），index.ts 背包聚合行与 catalog.furniture 均带 geometry 子对象；dir=2/4 宽高互换、default_direction 中文转 1..4 按配置原样下发（18110001 掩码冲突仅标 defaultDirectionAllowed=false）、mask null 按全朝向、缺失配置 fallback 1×1+source。typecheck exit 0、eslint 0 告警、全量 core test 1038/1038/0（新增 10 条 restaurant-furniture-geometry.test.js）。 |
| F-53 | 活动中心 8 个服务补显式 ledgerAttribution 归因声明（F-44 拆分第 2 块的 activity-center 部分） | 通信协议 | F-44 | 0a840499：活动中心 7 个服务补显式归因（charity/pet-diary/qingmei/qixi/stellar/travel/yishuhuanfu），复用 ledger-attribution 构造器（键=域.来源模式.动作[:商品]）；travel rpc() 增加可选归因透传参数，16 处写操作补齐，只读请求不声明归因；本仓无 winter-wish.ts 故上游 7 文件中落地 7 个（winter-wish 缺席）；新增 core/tests/activity-ledger-attribution.test.js 7 条；core typecheck exit 0，全量 test 1189/1189/0，7 文件 eslint 与改前逐文件持平；文档 upstream-gap.md 第十一节 |
| F-54 | commerce / mall / skin-shop / warehouse 补 ledgerAttribution 归因声明（F-44 拆分第 2 块的商业线） | 玩法后端 | F-44 | 依据上游 a3d56a49。与 F-53/F-55 同批拆分，只做商业/商城/皮肤店/仓库四个文件的归因声明。排在 F-44 收口之后。 |
| F-55 | friend/api.ts 补 ledgerAttribution 归因声明（F-44 拆分第 2 块的好友线） | 社交后端 | F-44 | 依据上游 a3d56a49。与 F-53/F-54 同批拆分，只做好友接口的归因声明。排在 F-38 收口之后。

【收口 2026-12-30 22:41】提交 e31cbfc7，用例 core/tests/friend-ledger-attribution.test.js 5 条，全量 1142/0。direction 的 any 绕过等 F-53 把核心类型补成 in|out|none 后换回严格类型（已在 F-53 scope 内）。 |
| F-57 | 账本与归因的回归用例：四条 /api/*-ledger 路由 + 归因折叠 + 未归因拆分 | 质量医生 | - | cac66cba：+2 文件/11 条用例（查询夹取、游标失效、买种子最近匹配、HARVEST 键锚定、经营/未归因恒等、direction:none、导出 100 页 5 万行封顶、CSV 转义）；core 全量 1176/1176/0 |
| F-58 | 自动化页「补货阈值」改完保存、切菜单回来又变回 0（设置项不回存） | 面板前端 | - | 用户实测（2026-12-30 22:42）：自动化页面补货节奏填完保存，切换菜单回来又变回 0。
已核过的线索：字段 restaurant_restock_threshold_percent 在 core/src/types/config.ts:173、core/src/config/restaurant-automation.ts:34（RESTAURANT_RESTOCK_THRESHOLD_KEY）、core/src/models/store/shared-state.ts:218（默认 0）与 :561（数值键白名单）、core/src/models/store/account-config.ts:182 都有，持久化层看起来是通的。
web 侧：web/src/stores/setting.ts:212 有类型；web/src/components/settings/RestaurantAutomationCard.vue:58 定义 RESTOCK_THRESHOLD_KEY、:174 setRestockThreshold 做了 0..99 夹取、:202 绑定 modelValue[RESTOCK_THRESHOLD_KEY] ?? 0；卡片在 :973 用 Object.assign(settings.automation, next) 合并草稿；保存按钮 :1163 emit save；父级两处用法 web/src/views/Settings.vue:2268、web/src/views/RanchStrategy.vue:159/175。
优先怀疑：① 父级保存整个 settings.automation 时，后端 PUT 的 key 过滤或数值键白名单把它丢掉；② 保存后重新拉取又覆盖了本地值；③ 0 被当 falsy 丢弃（if (value) / || 默认）。
要求：先写一条失败用例把「存进去 → 重读还是原值」锁住，再修，别只改前端表象。若根因在后端，把最小复现报给 Chief 转玩法后端，不要自己跨车道改生产代码。 |
| F-62 | 动作类按钮点了只弹提示、页面状态不刷新（营业页清理为起点，全站排查同类） | 面板前端 | - | 用户实测（2026-12-30 22:44）：营业页面点清理按钮后页面状态没更新，只提示了而已；要求排查其他页面是否也这样，一起改。
方向：这类「发完动作只 toast、不重取快照」的问题多半是 runAction 之后没有重新拉当前页的数据源（餐厅 snapshot / 牧场 / 农场）。做法：先找 RestaurantPanel 的清理入口与它对应的数据源，动作成功后按分区重取（注意餐厅首屏 RPC 已由 F-50 改成串行 + 跨调用闸门 activityReadTail，别并发打一堆）；再扫全站 runAction / 动作调用点，列出「只 toast 不刷新」的清单逐条修，并补一条前端用例（mock 一次动作后断言对应 store 重新拉取过）。
同页的补货/雇佣/装修保存等动作一起看，别只修清理一个按钮。 |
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
