# 开发看板

> 自动生成，别手改。改 [tasks.json](tasks.json) 后跑 `node tools/dev-board/board.mjs board`。

## 进行中

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-01 | 餐厅玩法行为确认：12 个 restaurant_auto_* 开关默认全关、12 个接口边界、额度与队列 | 玩法后端 | C-01 | 玩法后端 C-01 回报：实际已扩到 12 个 restaurant_auto_* 开关，不是 MEMORY/旧文档写的 5 个；「默认全关」口径不变。已有 9 个 restaurant 用例，先看覆盖缺口再补。 |
| F-02 | 穿书旅行收口：travel 协议字段与消费方一致性、顺风车/带物配置 | 玩法后端 | C-01,C-04 | 通信协议已给出 5 条 proto↔消费方不一致：① interact.ts:95 normalizeInteractRecord 只解旧扁平 records(1)，新回包是 events(2)/visitors(3)，新逻辑在 interact-records.ts:3-13，两条并存需确认线上跑哪条；② activity-center/travel.ts:1191 兜底 companionTripNumber ?? companionFlag ?? 1，与「field 5 必须是邀请行程序号、固定 1 回 1049018」冲突；③ mallpb.GetMallProfiles 全仓无消费方（餐厅礼包/限时商店 slot 8/9 协议就位未接后端）；④ careerpb 字段13 platform→authorized_status、taskpb 字段14 extra_rewards→activity_rewards，旧抓包脚本会静默拿默认值；⑤ globalscenepb.RestaurantSceneExtData 的 experiments(1)/mall_msg(3) 是 bytes 占位，restaurant/transport.ts:108 只解 restaurant 字段，要用得补类型。 |
| F-06 | 接口错误码统一：handleApiError 返回结构化 code，替代裸字符串 error | 面板后端 | F-05 | 第1步完成 a9ce04ad：docs/dev-board/api-error-codes.md（162 行），只含该文件。盘面 219 路由 / 108 处 res.status(400) / 100 处 handleApiError / 35 条固定文案。4 种返回形态：4xx+error；200+ok:false 软错（middleware.ts:89-92）；200+ok:false+errorCode（error-handler.ts:105、commerce-routes.ts:63，保留不改）；202+unconfirmed（farm-routes.ts:71、account-routes.ts:290）。主表 27 行 code/HTTP/触发/逐字文案/file:line；§4 双轨 {ok,error,code,upstreamCode?,retryable?}，HTTP 状态第2步不动；§6 施工顺序：新建 controllers/admin/api-error.ts → handleApiError 改薄封装 → 按文件替换直接 400（farm-routes 54、friend-routes 23、account-routes 15）→ 第3步才动状态码。第2步已派工（W8 续做）。 |
| F-13 | 菜谱「查看配方」只弹一句「已掌握菜谱」：返回值被丢弃，应展示食材清单并记住已揭示状态 | 面板前端 | - | 用户报（m00136 区）：「菜谱页面中的查看配方按钮，点完只提示已掌握菜谱，那这个按钮就没什么实际用途，一个提示没有实际功能」。主控已查证后端是好的：core/src/services/restaurant/actions.ts:177-189 doRevealRecipe 发 RevealRecipe 并返回 ingredientIds / ingredients（含食材名、图标、稀有度）/ costs / notice「已揭示配方：A、B、C」；proto core/src/proto/restaurantpb.proto:310-313 RevealRecipeReply = { repeated int64 ingredient_ids = 1; repeated corepb.Item costs = 2 }。问题在前端：web/src/components/restaurant/RestaurantPanel.vue:2143-2145 revealRecipe() 直接 operateAction('revealRecipe', { dishId }, '已揭示配方')，把返回的 ingredients/costs 全丢了，只把 notice 塞进 rest-msg 一行提示，所以用户看到的就是「一句提示」。要做的：1) 点「查看配方」后弹一个配方弹窗（复用现有 rest-modal），列出食材图标+名称+（若 proto 只有 id 没数量，至少列食材，并显示本次消耗 costs）；2) 揭示后菜谱行要能记住「已揭示」，别每次都能再点一次（先查 GetAllRecipeProgress 回包里有无 reveal 相关字段；若没有持久化字段，退化为「本次会话内记住 + 按钮文案改成已揭示」，并在 note 里说明需通信协议补字段）；3) 保持 recipe.trial?.canReveal 的显示条件（RestaurantPanel.vue:3741-3749 那块 v-if）。注意别改 trial 流程（试做）。web typecheck 不许新增错误。 |

## 待办

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-03 | 餐厅面板 UI 对齐 docs/restaurant-redesign/shots-v8 效果图 | 面板前端 | C-03,C-01 | v2…v8 六版效果图以 v8 为准。前置硬要求：RestaurantPanel.vue 是 7745 行单文件（9 分区 overview|business|friends|study|recipes|staff|build|mall|auto + 营业内订单/任务子 tab），先按分区拆组件再对齐效果图，否则每版改动都滚在同一个文件里。MEMORY 记的「5 页签」与实际 9 分区不一致，定稿时统一 docs 口径。另有 activity-center.ts 的 tab 白名单重复两处（detailTarget / gameplayTargets），该抽常量。 |
| F-07 | /restaurant/study 样式优化：「别人在学我」与「我在学」并排一行显示，rest-panel--history 表格改滚动或分页加载 | 面板前端 | F-04 | 用户 12-30 11:2x 需求：偷学页面两个模块并排（建议 grid 两列、窄屏回落单列）；rest-panel--history（web/src/components/restaurant/RestaurantPanel.vue:3454 模板 / :4853 样式）表格列表加滚动容器或分页。等 F-04 收工后开工，避免同一人并行两个 UI 任务。 |
| F-11 | 餐厅候选雇员前端兜底口径：档位回退用 tierId 而不是 job，key 去重 | 面板前端 | F-10 | 后端 F-10 修好字段映射后前端改两处：1) web/src/components/restaurant/RestaurantPanel.vue:3930 `candidate.tierName || `档位 ${candidate.job}`` 回退到岗位号是错的（显示「档位 0」），应回退 tierId 或「未知档位」；2) :3927 `:key="candidate.staffId"` 在 staffId 为空时会重复，键改用 cfgId+gid。雇佣代价展示随 F-10 的 hireCost 契约走，若代价从 {itemId,count} 变为 wage 口径同步改 :3931。 |
| F-15 | 餐厅自动化设置面板加「补货阈值百分比」输入 | 面板前端 | F-12 | 依赖已解除：键名 restaurant_restock_threshold_percent、范围 0-99、服务端夹值就位。要改 web/src/components/settings/RestaurantAutomationCard.vue 与 RestaurantPanel.vue:1099-1131 的 clamp。 |

## 阻塞

_空_

## 已完成（最近 10 条）

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| D-01 | 12 条历史失败用例定性：按 5 组给出真 bug / 用例过期 / 环境相关的结论（只读分析，先不改代码） | 质量医生 | C-05 | 产物 docs/dev-board/triage-12.md，每条给归属车道 |
| F-04 | 概览页面布局优化：对齐 docs/overview-redesign/shots 的效果图 | 面板前端 | C-03 | Dashboard.vue 已重写为 1110 行，新增 utils/dashboard-countdown.ts 单调时钟倒计时槽 + stores/status.ts 的 statusReceivedAtMono；先确认当前改动就是要的效果再对齐 shots。 |
| F-05 | 面板接口收口：重新提交 11 个 WIP 文件 + researchable flag 透传 + AutomationConfig 补 4 键 + /api/automation 路由级鉴权 | 面板后端 | - | 三条提交：f0edb9c0（11 文件 WIP 重提）、68228e50（第2步 4 文件：farm-routes/restaurant-routes/data-provider/config.ts）、ec67a32b（qa 假 ctx 鉴权建模）。68228e50 是主控按用户「分批提交」要求打的 checkpoint 顺手带进去的，内容=面板后端第2步 4 文件，无串味。researchable/research flag 已透传：study/research 认 1/true/yes/on 与 0/false/no/off，其它值 400 {"ok":false,"error":"<name> 取值无效：<value>（可用 1/0）"}；/automation/researchable 的 research 恒 true、study 可叠。POST /api/automation 已加路由级 authRequired，无 token 401。验证：typecheck 绿、test 876/864/12 与 baseline 同名同号、4 文件 eslint exit 0。qa 用例为支持链式中间件把假 app 改成按序跑 handlers（1 文件 3 处）。 |
| B-01 | purchase-count 口径定性：余额不足一份时购买数量下限是 1 还是 0 | 质量医生 | - | web/tests/purchase-count.test.mjs:76 期望下限 1，web/src/utils/purchase-count.ts 实测返回 0；用例与实现都在 HEAD 未被改动，是既有失败。先定口径（业务上余额不足一份到底给不给买），再决定改用例还是改实现，改实现需面板前端配合。 |
| F-08 | 餐厅偷学自动化不生效：4 个偷学开关全开，巡查时不执行偷学动作 | 玩法后端 | C-01 | 根因：studyingCount 用 !canRecall 反推，把已结算/已中断历史记录当成在学，永久挡住派学；已按 state/end_reason 与学时过期修正，auto.ts 透传真实失败原因；新增 4 条用例，typecheck 绿，全量 880/868/12 与基线一致；代码 ac2880a3，用例在 qa 车道待入库 |
| F-09 | 餐厅成长任务自动分享翻倍奖励：排查是否已实现，缺失则参照农场/牧场逻辑补齐 | 玩法后端 | F-08 | 代码层结论已交主控：翻倍链路存在且餐厅已被覆盖（task.ts:373 getRestaurantTaskSnapshot 已扫 sceneId=3，task.ts:401 claimRestaurantTasks 复用同一 doClaim，task.ts:542-545 shareMultiple>1 时发 do_shared；ranch/actions.ts:522 的 reportShare 是牧场自己的分享记账，非翻倍前置）。不新增代码。唯一待补证据：share_multiple 由运行期 TaskInfo 回包下发（静态 Task.json 429 条餐厅任务无该字段，现有抓包农场任务全是 1），需一条 TaskInfo(global_scene_id=3) 真机回包才能判定服务端是否会给 >1。为解 F-12 与 F-09 的 restaurant-automation.ts 车道冲突先行收工。 |
| F-10 | 餐厅候选雇员全是空/未定：GetStaffCandidates 回包字段映射与 proto 不符 | 玩法后端 | F-08 | 用户报：雇员页「候选雇员 5」五条全是 聘/未定/档位 0/代价 —。根因已定位（主控查证）：core/src/services/restaurant/index.ts:1141-1157 按不存在的字段名读 StaffCandidate，而 core/src/proto/restaurantpb.proto:1042-1052 的 StaffCandidate = { target: Profile, shop, buffs, state, end_at, employer_shop, hire_costs: repeated HireCostPreview(tier_id, wage, hire_sec), working_job, cfg_id }。逐项：name/gid/avatar_url/source 应读 candidate.target.*（现在读 candidate.profile.* → 空）；job 应读 candidate.working_job（现在读 candidate.job → 0 → 前端「未定」）；hireState 应读 candidate.state（现在读 candidate.hire_state）；档位应取 candidate.hire_costs[].tier_id（现在读 candidate.tier_id，StaffCandidate 无此字段 → tierName 空 → 前端 `档位 ${candidate.job}` 显示「档位 0」）；代价应取 hire_costs[] 的 tier_id/wage/hire_sec 映射成前端契约 hireCost{itemId,count}（现在读 candidate.hire_cost → null → 「—」）；staffId 现在读 candidate.staff_id（不存在，应取 target.gid，否则前端 :key 全重复）。注 keepCase:true（core/src/utils/proto.ts:72），解码后就是下划线字段名。还要确认 HireStaff.targets（proto:1062-1070: source/target_id/tier_id/job/ark_token/cfg_id）里 source/job 从候选哪些字段来，并把 hireCost 的 itemId 与金币口径对上前端 web/src/components/restaurant/RestaurantPanel.vue:2163-2180 confirmHire 的 payload。要求真实回包样例（或测试夹具）证明字段对上；core typecheck 绿、全量测试不新增失败（876/864/12）。 |
| F-12 | 餐厅自动补货改为按库存百分比阈值触发（新增可配置百分比） | 玩法后端 | F-08 | 已落地：6a988eb2（services 四文件，DEV_BOARD_ALLOW_MULTI_LANE=1 因 types/config.ts 跨声明）+ ffa0ad45（面板后端 models 两文件）+ 831e7d44（qa 用例，主控代提交）。新键 restaurant_restock_threshold_percent：整数 0-99、默认 0=旧行为；判定 Math.round(remaining/capacity*100) <= 阈值才补且补满；快照加 dishSlotFills/restockThresholdPercent；跳过日志写阈值与各槽位百分比；阈值在 getRestaurantAutomationSnapshot 内部解析，worker.ts:913 / data-provider.ts:396 / restaurant-routes.ts:70 三条路径口径一致。验证 888 条 876 通过 12 失败。 |
| F-14 | 餐厅页提示从常驻 rest-msg 改为 toast 自动消失 | 面板前端 | - | commit b3de47b5：RestaurantPanel.vue 的 actionNotice/actionError 全部改走 useToastStore（runAction/operateAction/研发/加速/上架替换/装修/进好友餐厅/开店校验），删掉顶部常驻 banner 与两个 ref；需用户处理的加载态错误（replaceError/friendsError/mall.error/activities.error/restaurantTasksError/autoSettingsError）保留分区内静态 banner；顺手把同模式的 SnowWishActivityPanel.vue 常驻提示条也改成 toast 并删样式。web typecheck 0、test 132/132、build 通过。 |
| D-02 | 修掉 12 条历史失败用例（11 条用例过期 + 1 条环境相关），把基线缺口清零 | 质量医生 | D-01 | 12 条历史失败全部清零：core test 899/899 通过、0 失败（原 864/876），core typecheck 绿。8 个测试文件改动，commit 1c3fd9a5，只落 core/tests；land-upgrade 未知条件按当前实现口径改写，无需实现侧改动。 |

## 车道分工

| lane | 负责人 | 目录范围 |
| --- | --- | --- |
| `proto-net` | 通信协议 | `core/src/proto/**`<br>`core/src/utils/**`<br>`core/src/session/**`<br>`core/src/gameConfig/**`<br>`core/src/activity-data/**`<br>`tools/download-*.js` |
| `backend-gameplay` | 玩法后端 | `core/src/services/**`<br>`core/src/core/**`<br>`core/src/config/**` |
| `panel-api` | 面板后端 | `core/src/controllers/**`<br>`core/src/runtime/**`<br>`core/src/models/**`<br>`core/src/types/**`<br>`core/client.ts` |
| `web-panel` | 面板前端 | `web/**` |
| `qa` | 质量医生 | `core/tests/**`<br>`web/tests/**` |
| `docs` | Chief | `docs/**`<br>`README.md`<br>`tools/dev-board/**` |
