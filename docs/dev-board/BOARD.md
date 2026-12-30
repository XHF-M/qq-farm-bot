# 开发看板

> 自动生成，别手改。改 [tasks.json](tasks.json) 后跑 `node tools/dev-board/board.mjs board`。

## 进行中

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-03 | 餐厅面板 UI 对齐 docs/restaurant-redesign/shots-v8 效果图 | 面板前端 | C-03,C-01 | v2…v8 六版效果图以 v8 为准。前置硬要求：RestaurantPanel.vue 是 7745 行单文件（9 分区 overview|business|friends|study|recipes|staff|build|mall|auto + 营业内订单/任务子 tab），先按分区拆组件再对齐效果图，否则每版改动都滚在同一个文件里。MEMORY 记的「5 页签」与实际 9 分区不一致，定稿时统一 docs 口径。另有 activity-center.ts 的 tab 白名单重复两处（detailTarget / gameplayTargets），该抽常量。 |
| F-17 | 自动交学费取错数据源：已学完的「待结算」dispatch 永远不会被自动交学费 | 玩法后端 | - | 用户 13:37 报：偷学已经学完（已经学过表里 奶汤蒲菜 待结算 +4，行内有「交学费」按钮），但自动化不交。初查：面板的交学费按钮按 dispatch 的 pendingProficiency > 0 触发（web/src/components/restaurant/RestaurantPanel.vue:3697 与 :3626），调用 /api/restaurant/study/tuition 传 dispatchId；而 auto.ts:290-303 的 studyTuition 分支吃的是 snapshot.study.payable，index.ts:2165-2171 与 :2001 把 payable 建在 state.learners（HostLearner.payable_tuition，别人在我这儿学的「待收学费」）上，不是我在学的 dispatch.pendingProficiency。两处数据源对不上 → 已学完的 dispatch 不在 payable 里，自动交学费永不触发（payableCount 通常为 0，日志会记「没有待交学费」）。修时注意：① payable 应以 dispatches 里 pendingProficiency > 0 为准（含已结束的），learners 的 payable_tuition 是否另需保留/改名要核；② getRestaurantStudy 的 payableCount 口径同错，一并改；③ 别把「待收学费」当「待交学费」重复付钱；④ 加用例锁「已结束 + pendingProficiency>0 的 dispatch 会触发 payStudyTuition」。 |

## 待办

_空_

## 阻塞

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-16 | 餐厅每日分享礼包（share_id=204）补自动化开关，参照牧场自动分享流程 | 玩法后端 | - | F-01 核对发现缺口：core/src/services/restaurant/share.ts 只有手动入口（share_id=204，固定奖 80041:1 餐厅外卖×1），无自动化开关；牧场侧有每日自动分享流程可参照。状态 blocked=待用户确认是否要做，确认后 claim 开工。 |

## 已完成（最近 10 条）

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-07 | /restaurant/study 样式优化：「别人在学我」与「我在学」并排一行显示，rest-panel--history 表格改滚动或分页加载 | 面板前端 | F-04 | 用户 12-30 11:2x 需求：偷学页面两个模块并排（建议 grid 两列、窄屏回落单列）；rest-panel--history（web/src/components/restaurant/RestaurantPanel.vue:3454 模板 / :4853 样式）表格列表加滚动容器或分页。等 F-04 收工后开工，避免同一人并行两个 UI 任务。 |
| F-08 | 餐厅偷学自动化不生效：4 个偷学开关全开，巡查时不执行偷学动作 | 玩法后端 | C-01 | 根因：studyingCount 用 !canRecall 反推，把已结算/已中断历史记录当成在学，永久挡住派学；已按 state/end_reason 与学时过期修正，auto.ts 透传真实失败原因；新增 4 条用例，typecheck 绿，全量 880/868/12 与基线一致；代码 ac2880a3，用例在 qa 车道待入库 |
| F-09 | 餐厅成长任务自动分享翻倍奖励：排查是否已实现，缺失则参照农场/牧场逻辑补齐 | 玩法后端 | F-08 | 代码层结论已交主控：翻倍链路存在且餐厅已被覆盖（task.ts:373 getRestaurantTaskSnapshot 已扫 sceneId=3，task.ts:401 claimRestaurantTasks 复用同一 doClaim，task.ts:542-545 shareMultiple>1 时发 do_shared；ranch/actions.ts:522 的 reportShare 是牧场自己的分享记账，非翻倍前置）。不新增代码。唯一待补证据：share_multiple 由运行期 TaskInfo 回包下发（静态 Task.json 429 条餐厅任务无该字段，现有抓包农场任务全是 1），需一条 TaskInfo(global_scene_id=3) 真机回包才能判定服务端是否会给 >1。为解 F-12 与 F-09 的 restaurant-automation.ts 车道冲突先行收工。 |
| F-10 | 餐厅候选雇员全是空/未定：GetStaffCandidates 回包字段映射与 proto 不符 | 玩法后端 | F-08 | 用户报：雇员页「候选雇员 5」五条全是 聘/未定/档位 0/代价 —。根因已定位（主控查证）：core/src/services/restaurant/index.ts:1141-1157 按不存在的字段名读 StaffCandidate，而 core/src/proto/restaurantpb.proto:1042-1052 的 StaffCandidate = { target: Profile, shop, buffs, state, end_at, employer_shop, hire_costs: repeated HireCostPreview(tier_id, wage, hire_sec), working_job, cfg_id }。逐项：name/gid/avatar_url/source 应读 candidate.target.*（现在读 candidate.profile.* → 空）；job 应读 candidate.working_job（现在读 candidate.job → 0 → 前端「未定」）；hireState 应读 candidate.state（现在读 candidate.hire_state）；档位应取 candidate.hire_costs[].tier_id（现在读 candidate.tier_id，StaffCandidate 无此字段 → tierName 空 → 前端 `档位 ${candidate.job}` 显示「档位 0」）；代价应取 hire_costs[] 的 tier_id/wage/hire_sec 映射成前端契约 hireCost{itemId,count}（现在读 candidate.hire_cost → null → 「—」）；staffId 现在读 candidate.staff_id（不存在，应取 target.gid，否则前端 :key 全重复）。注 keepCase:true（core/src/utils/proto.ts:72），解码后就是下划线字段名。还要确认 HireStaff.targets（proto:1062-1070: source/target_id/tier_id/job/ark_token/cfg_id）里 source/job 从候选哪些字段来，并把 hireCost 的 itemId 与金币口径对上前端 web/src/components/restaurant/RestaurantPanel.vue:2163-2180 confirmHire 的 payload。要求真实回包样例（或测试夹具）证明字段对上；core typecheck 绿、全量测试不新增失败（876/864/12）。 |
| F-11 | 餐厅候选雇员前端兜底口径：档位回退用 tierId 而不是 job，key 去重 | 面板前端 | F-10 | 95540352 候选档位/代价兜底 + key 改 cfgId+gid；预览 mock 对齐 F-10 DTO。typecheck 0 / test 132 / build 通过 |
| F-12 | 餐厅自动补货改为按库存百分比阈值触发（新增可配置百分比） | 玩法后端 | F-08 | 已落地：6a988eb2（services 四文件，DEV_BOARD_ALLOW_MULTI_LANE=1 因 types/config.ts 跨声明）+ ffa0ad45（面板后端 models 两文件）+ 831e7d44（qa 用例，主控代提交）。新键 restaurant_restock_threshold_percent：整数 0-99、默认 0=旧行为；判定 Math.round(remaining/capacity*100) <= 阈值才补且补满；快照加 dishSlotFills/restockThresholdPercent；跳过日志写阈值与各槽位百分比；阈值在 getRestaurantAutomationSnapshot 内部解析，worker.ts:913 / data-provider.ts:396 / restaurant-routes.ts:70 三条路径口径一致。验证 888 条 876 通过 12 失败。 |
| F-13 | 菜谱「查看配方」只弹一句「已掌握菜谱」：返回值被丢弃，应展示食材清单并记住已揭示状态 | 面板前端 | - | 已落地 8f37d9da：揭示配方弹窗展示食材清单与消耗，并记住已揭示状态（本次会话+按钮文案）。 |
| F-14 | 餐厅页提示从常驻 rest-msg 改为 toast 自动消失 | 面板前端 | - | commit b3de47b5：RestaurantPanel.vue 的 actionNotice/actionError 全部改走 useToastStore（runAction/operateAction/研发/加速/上架替换/装修/进好友餐厅/开店校验），删掉顶部常驻 banner 与两个 ref；需用户处理的加载态错误（replaceError/friendsError/mall.error/activities.error/restaurantTasksError/autoSettingsError）保留分区内静态 banner；顺手把同模式的 SnowWishActivityPanel.vue 常驻提示条也改成 toast 并删样式。web typecheck 0、test 132/132、build 通过。 |
| F-15 | 餐厅自动化设置面板加「补货阈值百分比」输入 | 面板前端 | F-12 | commit 77b12cef：阈值键类型 + 设置卡独立分组 + 自动化页「补货与节奏」阈值行；clampRestockThreshold 缺键按 0；前端只做整数输入约束，判定语义交给后端 isRestockNeeded，另加 slotFillPercent/slotRestockDue 预览「这一轮会补几个」。web typecheck 0 / test 132-132 / build 通过。 |
| D-02 | 修掉 12 条历史失败用例（11 条用例过期 + 1 条环境相关），把基线缺口清零 | 质量医生 | D-01 | 已清零 1c3fd9a5（8 文件 +29/-12，只落 core/tests）。pnpm -C core test 899 通过 / 0 失败，typecheck 绿。逐条：charity field138 query->agreement；email-claim-schedule 改 JSON 深拷贝；email-daily vm process.once；fertilize mock types.FertilizeReply；land-upgrade:5 新条件语义+landsMap；land-upgrade:37 用 level_need:0+landsMap 命中 unknown 分支，无需玩法后端改实现；milk-tea 补子活动时间；milk-tea:92 settlement 期兑换照常开放改断言；network/player-scene 补 getServerTimeSec + formatDateKeyInTimeZone（只补前者不够）。baseline.md 已由主控刷新为 899/899/0（门槛=0 失败）。 |

## 车道分工

| lane | 负责人 | 目录范围 |
| --- | --- | --- |
| `proto-net` | 通信协议 | `core/src/proto/**`<br>`core/src/utils/**`<br>`core/src/session/**`<br>`core/src/gameConfig/**`<br>`core/src/activity-data/**`<br>`tools/download-*.js` |
| `backend-gameplay` | 玩法后端 | `core/src/services/**`<br>`core/src/core/**`<br>`core/src/config/**` |
| `panel-api` | 面板后端 | `core/src/controllers/**`<br>`core/src/runtime/**`<br>`core/src/models/**`<br>`core/src/types/**`<br>`core/client.ts` |
| `web-panel` | 面板前端 | `web/**` |
| `qa` | 质量医生 | `core/tests/**`<br>`web/tests/**` |
| `docs` | Chief | `docs/**`<br>`README.md`<br>`tools/dev-board/**` |
