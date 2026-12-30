# 开发看板

> 自动生成，别手改。改 [tasks.json](tasks.json) 后跑 `node tools/dev-board/board.mjs board`。

## 进行中

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-04 | 概览页面布局优化：对齐 docs/overview-redesign/shots 的效果图 | 面板前端 | C-03 | Dashboard.vue 已重写为 1110 行，新增 utils/dashboard-countdown.ts 单调时钟倒计时槽 + stores/status.ts 的 statusReceivedAtMono；先确认当前改动就是要的效果再对齐 shots。 |
| F-09 | 餐厅成长任务自动分享翻倍奖励：排查是否已实现，缺失则参照农场/牧场逻辑补齐 | 玩法后端 | F-08 | 用户 12-30 需求：餐厅成长任务是否已有「自动分享→奖励翻倍」。主控初查结论：翻倍机制本身是通用的——core/src/services/task.ts:49-56 claimTaskReward(taskId, doShared) 发 do_shared 字段；task.ts:542-545 自动领取时 useShare = task.shareMultiple > 1，即任务若带 share_multiple>1 就自动按翻倍领。牧场手点路径同口径在 core/src/services/ranch/actions.ts:525。餐厅成长任务 = sceneId 3 / 500001+（task.ts:35-37）。所以真正要查三件事：①自动领取循环有没有扫 sceneId=3；②餐厅成长任务服务端返回的 share_multiple 是否 >1（=1 说明服务端没给餐厅开这个活动）；③是否需要先上报分享再领（ranch/daily-share.ts 那套 ReportShare+ClaimShareReward）。core/src/services/restaurant/share.ts 只有每日分享 share_id=204 固定奖 80041:1，没有翻倍。缺失就补，新增开关默认关。 |

## 待办

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-03 | 餐厅面板 UI 对齐 docs/restaurant-redesign/shots-v8 效果图 | 面板前端 | C-03,C-01 | v2…v8 六版效果图以 v8 为准。前置硬要求：RestaurantPanel.vue 是 7745 行单文件（9 分区 overview|business|friends|study|recipes|staff|build|mall|auto + 营业内订单/任务子 tab），先按分区拆组件再对齐效果图，否则每版改动都滚在同一个文件里。MEMORY 记的「5 页签」与实际 9 分区不一致，定稿时统一 docs 口径。另有 activity-center.ts 的 tab 白名单重复两处（detailTarget / gameplayTargets），该抽常量。 |
| F-01 | 餐厅玩法行为确认：12 个 restaurant_auto_* 开关默认全关、12 个接口边界、额度与队列 | 玩法后端 | C-01 | 玩法后端 C-01 回报：实际已扩到 12 个 restaurant_auto_* 开关，不是 MEMORY/旧文档写的 5 个；「默认全关」口径不变。已有 9 个 restaurant 用例，先看覆盖缺口再补。 |
| F-02 | 穿书旅行收口：travel 协议字段与消费方一致性、顺风车/带物配置 | 玩法后端 | C-01,C-04 | 通信协议已给出 5 条 proto↔消费方不一致：① interact.ts:95 normalizeInteractRecord 只解旧扁平 records(1)，新回包是 events(2)/visitors(3)，新逻辑在 interact-records.ts:3-13，两条并存需确认线上跑哪条；② activity-center/travel.ts:1191 兜底 companionTripNumber ?? companionFlag ?? 1，与「field 5 必须是邀请行程序号、固定 1 回 1049018」冲突；③ mallpb.GetMallProfiles 全仓无消费方（餐厅礼包/限时商店 slot 8/9 协议就位未接后端）；④ careerpb 字段13 platform→authorized_status、taskpb 字段14 extra_rewards→activity_rewards，旧抓包脚本会静默拿默认值；⑤ globalscenepb.RestaurantSceneExtData 的 experiments(1)/mall_msg(3) 是 bytes 占位，restaurant/transport.ts:108 只解 restaurant 字段，要用得补类型。 |
| F-06 | 接口错误码统一：handleApiError 返回结构化 code，替代裸字符串 error | 面板后端 | F-05 | 影响全部接口返回体，需先出映射表再改，前端同步解析 |
| F-07 | /restaurant/study 样式优化：「别人在学我」与「我在学」并排一行显示，rest-panel--history 表格改滚动或分页加载 | 面板前端 | F-04 | 用户 12-30 11:2x 需求：偷学页面两个模块并排（建议 grid 两列、窄屏回落单列）；rest-panel--history（web/src/components/restaurant/RestaurantPanel.vue:3454 模板 / :4853 样式）表格列表加滚动容器或分页。等 F-04 收工后开工，避免同一人并行两个 UI 任务。 |
| F-10 | 餐厅候选雇员全是空/未定：GetStaffCandidates 回包字段映射与 proto 不符 | 玩法后端 | F-08 | 用户报：雇员页「候选雇员 5」五条全是 聘/未定/档位 0/代价 —。根因已定位（主控查证）：core/src/services/restaurant/index.ts:1141-1157 按不存在的字段名读 StaffCandidate，而 core/src/proto/restaurantpb.proto:1042-1052 的 StaffCandidate = { target: Profile, shop, buffs, state, end_at, employer_shop, hire_costs: repeated HireCostPreview(tier_id, wage, hire_sec), working_job, cfg_id }。逐项：name/gid/avatar_url/source 应读 candidate.target.*（现在读 candidate.profile.* → 空）；job 应读 candidate.working_job（现在读 candidate.job → 0 → 前端「未定」）；hireState 应读 candidate.state（现在读 candidate.hire_state）；档位应取 candidate.hire_costs[].tier_id（现在读 candidate.tier_id，StaffCandidate 无此字段 → tierName 空 → 前端 `档位 ${candidate.job}` 显示「档位 0」）；代价应取 hire_costs[] 的 tier_id/wage/hire_sec 映射成前端契约 hireCost{itemId,count}（现在读 candidate.hire_cost → null → 「—」）；staffId 现在读 candidate.staff_id（不存在，应取 target.gid，否则前端 :key 全重复）。注 keepCase:true（core/src/utils/proto.ts:72），解码后就是下划线字段名。还要确认 HireStaff.targets（proto:1062-1070: source/target_id/tier_id/job/ark_token/cfg_id）里 source/job 从候选哪些字段来，并把 hireCost 的 itemId 与金币口径对上前端 web/src/components/restaurant/RestaurantPanel.vue:2163-2180 confirmHire 的 payload。要求真实回包样例（或测试夹具）证明字段对上；core typecheck 绿、全量测试不新增失败（876/864/12）。 |
| F-11 | 餐厅候选雇员前端兜底口径：档位回退用 tierId 而不是 job，key 去重 | 面板前端 | F-10 | 后端 F-10 修好字段映射后前端改两处：1) web/src/components/restaurant/RestaurantPanel.vue:3930 `candidate.tierName || `档位 ${candidate.job}`` 回退到岗位号是错的（显示「档位 0」），应回退 tierId 或「未知档位」；2) :3927 `:key="candidate.staffId"` 在 staffId 为空时会重复，键改用 cfgId+gid。雇佣代价展示随 F-10 的 hireCost 契约走，若代价从 {itemId,count} 变为 wage 口径同步改 :3931。 |
| F-12 | 餐厅自动补货改为按库存百分比阈值触发（新增可配置百分比） | 玩法后端 | F-08 | 用户需求（m00127 区）：「自动补货目前是什么逻辑，什么时候补货，新增一个自动化设置，可以设置按百分比补货，不用每次巡查都补货」。现状（主控已查证）：开关 restaurant_auto_restock（core/src/types/config.ts:167-168，默认关）→ auto.ts:176-186 每轮巡查读 snapshot.restockSlotCount，>0（或 undefined 老快照）就调 restockAll → worker.ts:916 restaurant.restockRestaurantDish(undefined, true) → index.ts:1395-1455 逐个槽位 RestockDish，count = capacity - remaining 直接补满；预检在 index.ts:2033-2037，条件是 已解锁 && dishId 非空 && capacity>0 && remaining<capacity（即「只要不满就补」，不管少 1 份还是少 99 份）。要做的：新增设置键 restaurant_restock_threshold_percent（整数 0-99，默认 0 = 保持现状「不满就补」，行为不变），语义 = 仅当某槽位 remaining/capacity*100 <= 阈值 时才补；补货量仍补满到 capacity（用户只要求触发条件，不要求补到部分）。快照 index.ts:2117 restockSlotCount 与 restockSlots[]（已带 remaining/capacity）按同一阈值过滤，避免「预检说不用补、RPC 前又补」的口径分裂；auto.ts 的 skip 日志要把阈值和每条槽位的百分比写出来（现在只说「所有槽位都已满仓」，阈值生效后要能看出为什么跳过）。注意老快照没有该键时按 0 处理（不能因为配置缺失就永远不补）。前端设置 UI 见 F-15。要测试：core/tests/restaurant-auto.test.js 已有补货用例，补一条阈值边界（刚好等于阈值要补、低于阈值不补、0 阈值等价旧行为）；typecheck 绿、全量测试不新增失败。 |
| F-13 | 菜谱「查看配方」只弹一句「已掌握菜谱」：返回值被丢弃，应展示食材清单并记住已揭示状态 | 面板前端 | - | 用户报（m00136 区）：「菜谱页面中的查看配方按钮，点完只提示已掌握菜谱，那这个按钮就没什么实际用途，一个提示没有实际功能」。主控已查证后端是好的：core/src/services/restaurant/actions.ts:177-189 doRevealRecipe 发 RevealRecipe 并返回 ingredientIds / ingredients（含食材名、图标、稀有度）/ costs / notice「已揭示配方：A、B、C」；proto core/src/proto/restaurantpb.proto:310-313 RevealRecipeReply = { repeated int64 ingredient_ids = 1; repeated corepb.Item costs = 2 }。问题在前端：web/src/components/restaurant/RestaurantPanel.vue:2143-2145 revealRecipe() 直接 operateAction('revealRecipe', { dishId }, '已揭示配方')，把返回的 ingredients/costs 全丢了，只把 notice 塞进 rest-msg 一行提示，所以用户看到的就是「一句提示」。要做的：1) 点「查看配方」后弹一个配方弹窗（复用现有 rest-modal），列出食材图标+名称+（若 proto 只有 id 没数量，至少列食材，并显示本次消耗 costs）；2) 揭示后菜谱行要能记住「已揭示」，别每次都能再点一次（先查 GetAllRecipeProgress 回包里有无 reveal 相关字段；若没有持久化字段，退化为「本次会话内记住 + 按钮文案改成已揭示」，并在 note 里说明需通信协议补字段）；3) 保持 recipe.trial?.canReveal 的显示条件（RestaurantPanel.vue:3741-3749 那块 v-if）。注意别改 trial 流程（试做）。web typecheck 不许新增错误。 |
| F-14 | 餐厅页提示从常驻 rest-msg 改为 toast 自动消失 | 面板前端 | - | 用户需求（m00198 区）：「目前所有页面的提示都是在 rest-msg 提示，占据了页面高度，改成 toast 等提示，定时自动关掉」。现状：只有 web/src/components/restaurant/RestaurantPanel.vue 用 rest-msg（12 处），actionNotice / actionError 由 operateAction（:2055-2082）写入并常驻渲染，占页面高度。已有现成基建别自造：web/src/stores/toast.ts 的 useToastStore，已有 success/error/warning/info，默认 duration 3000/5000/4000 且自带同消息去重与 2 秒防抖，main.ts 已在用。要做的：operateAction / quietAction / 各处 actionNotice 写入改成 toast.success / toast.error，删掉 rest-msg 的模板与样式；异常（actionError）用 toast.error，成功用 toast.success；需要保留的长期状态（例如「未开业」「余额不足」这类需要用户处理的）可以留一条静态 banner，但普通操作回执一律 toast。web typecheck 不许新增错误。 |
| F-15 | 餐厅自动化设置面板加「补货阈值百分比」输入 | 面板前端 | F-12 | 配合 F-12 的 restaurant_restock_threshold_percent（0-99，0 = 不满就补）。参考现有数字项写法：web/src/components/settings/RestaurantAutomationCard.vue:42 CHECK_MIN_KEY = restaurant_check_minutes 那套（RestaurantPanel.vue:1099-1131 有同样的 clamp 逻辑，两处都要改，否则两套面板口径不一致）；开关列表在 RestaurantAutomationCard.vue:29-30、RestaurantPanel.vue:1150-1151。要求：输入框 clamp 到 0-99 整数、默认 0，旁边一句话说明「库存低于该百分比才补货，0 表示不满就补」；保存后触发自动刷新（同 :1201 的 dirty 判断）；web/src/stores/setting.ts:172 的 Restaurant 类型补上该键。 |

## 阻塞

_空_

## 已完成（最近 10 条）

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| C-01 | 玩法后端 WIP checkpoint：services/core/config 的 22 个未提交文件验证后提交 | 玩法后端 | - | 提交 a1f9c4f9（mahf 11:32:41 落库，内容=玩法后端 lane 27 文件，含我 11:16-11:22 的 4 处 lint 修正）；typecheck ✅；全量 test 876/864/12 与 baseline 12 条完全一致（含 restaurant-queue 582 复跑通过，该条是 panel-api 路由级鉴权 + qa 假 app 的耦合假阳性）；lint 对改动文件 0 新增（余 14 条均为 HEAD 既有） |
| C-02 | 面板后端 WIP checkpoint：controllers/runtime/models/types 的 11 个未提交文件验证后提交 | 面板后端 | - | 11 个文件已随 f0edb9c0 入库（面板后端路径限定重提），typecheck/test 绿。 |
| C-03 | 面板前端 WIP checkpoint：web 的 40 个未提交文件（含 3 个 web/tests）验证后提交，并修掉 4 个 web typecheck 错误 | 面板前端 | - | 提交 23702f6f，681 文件（web/**，含 641 个餐厅贴图），web typecheck 4→0，build 通过，web 测试 131/132（既有失败 purchase-count.test.mjs:76 转 B-01） |
| C-04 | 通信协议 WIP checkpoint：11 个 proto 同步改动 + 2 个下载脚本验证后提交 | 通信协议 | - | 提交 8f962be7，17 文件 |
| C-05 | 测试用例 WIP checkpoint：22 个 core/tests 未提交文件验证后提交 | 质量医生 | - | 提交 da3fd226，22 文件；全量 876/864/12 未恶化 |
| C-06 | 文档与设计稿入库：docs 改动 + 3 个 .miora 设计稿 + .preview 截图是否入库决策 | Chief | - | 提交 c083a2b8 + 762b1960；.miora 设计稿暂未入库，待用户定 |
| D-01 | 12 条历史失败用例定性：按 5 组给出真 bug / 用例过期 / 环境相关的结论（只读分析，先不改代码） | 质量医生 | C-05 | 产物 docs/dev-board/triage-12.md，每条给归属车道 |
| F-05 | 面板接口收口：重新提交 11 个 WIP 文件 + researchable flag 透传 + AutomationConfig 补 4 键 + /api/automation 路由级鉴权 | 面板后端 | - | 三条提交：f0edb9c0（11 文件 WIP 重提）、68228e50（第2步 4 文件：farm-routes/restaurant-routes/data-provider/config.ts）、ec67a32b（qa 假 ctx 鉴权建模）。68228e50 是主控按用户「分批提交」要求打的 checkpoint 顺手带进去的，内容=面板后端第2步 4 文件，无串味。researchable/research flag 已透传：study/research 认 1/true/yes/on 与 0/false/no/off，其它值 400 {"ok":false,"error":"<name> 取值无效：<value>（可用 1/0）"}；/automation/researchable 的 research 恒 true、study 可叠。POST /api/automation 已加路由级 authRequired，无 token 401。验证：typecheck 绿、test 876/864/12 与 baseline 同名同号、4 文件 eslint exit 0。qa 用例为支持链式中间件把假 app 改成按序跑 handlers（1 文件 3 处）。 |
| B-01 | purchase-count 口径定性：余额不足一份时购买数量下限是 1 还是 0 | 质量医生 | - | web/tests/purchase-count.test.mjs:76 期望下限 1，web/src/utils/purchase-count.ts 实测返回 0；用例与实现都在 HEAD 未被改动，是既有失败。先定口径（业务上余额不足一份到底给不给买），再决定改用例还是改实现，改实现需面板前端配合。 |
| F-08 | 餐厅偷学自动化不生效：4 个偷学开关全开，巡查时不执行偷学动作 | 玩法后端 | C-01 | 根因：studyingCount 用 !canRecall 反推，把已结算/已中断历史记录当成在学，永久挡住派学；已按 state/end_reason 与学时过期修正，auto.ts 透传真实失败原因；新增 4 条用例，typecheck 绿，全量 880/868/12 与基线一致；代码 ac2880a3，用例在 qa 车道待入库 |

## 车道分工

| lane | 负责人 | 目录范围 |
| --- | --- | --- |
| `proto-net` | 通信协议 | `core/src/proto/**`<br>`core/src/utils/**`<br>`core/src/session/**`<br>`core/src/gameConfig/**`<br>`core/src/activity-data/**`<br>`tools/download-*.js` |
| `backend-gameplay` | 玩法后端 | `core/src/services/**`<br>`core/src/core/**`<br>`core/src/config/**` |
| `panel-api` | 面板后端 | `core/src/controllers/**`<br>`core/src/runtime/**`<br>`core/src/models/**`<br>`core/src/types/**`<br>`core/client.ts` |
| `web-panel` | 面板前端 | `web/**` |
| `qa` | 质量医生 | `core/tests/**`<br>`web/tests/**` |
| `docs` | Chief | `docs/**`<br>`README.md`<br>`tools/dev-board/**` |
