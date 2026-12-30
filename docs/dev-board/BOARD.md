# 开发看板

> 自动生成，别手改。改 [tasks.json](tasks.json) 后跑 `node tools/dev-board/board.mjs board`。

## 进行中

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| C-01 | 玩法后端 WIP checkpoint：services/core/config 的 22 个未提交文件验证后提交 | 玩法后端 | - | 只 git add 自己 lane 的文件；不许 git add -A |
| D-01 | 12 条历史失败用例定性：按 5 组给出真 bug / 用例过期 / 环境相关的结论（只读分析，先不改代码） | 质量医生 | C-05 | 产物 docs/dev-board/triage-12.md，每条给归属车道 |
| F-04 | 概览页面布局优化：对齐 docs/overview-redesign/shots 的效果图 | 面板前端 | C-03 | Dashboard.vue 已重写为 1110 行，新增 utils/dashboard-countdown.ts 单调时钟倒计时槽 + stores/status.ts 的 statusReceivedAtMono；先确认当前改动就是要的效果再对齐 shots。 |
| F-05 | 面板接口收口：重新提交 11 个 WIP 文件 + researchable flag 透传 + AutomationConfig 补 4 键 + /api/automation 路由级鉴权 | 面板后端 | - | 第1步已提交 f0edb9c0（11 文件，448+/20-）。第2步含路由级 authRequired；碰撞 qa 的 restaurant-queue.test.js:9（假 app post(url,fn) 只接第2参 → 中间件被当 handler，假 ctx 无 tokens/x-admin-token → 401，[writes,revision,calls]=[0,0,0]），已授权面板后端对 core/tests/restaurant-queue.test.js 做一次性临时编辑（补 tokens 集合 + x-admin-token header），单独一条 qa lane 提交，不撤中间件。 |

## 待办

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-03 | 餐厅面板 UI 对齐 docs/restaurant-redesign/shots-v8 效果图 | 面板前端 | C-03,C-01 | v2…v8 六版效果图以 v8 为准。前置硬要求：RestaurantPanel.vue 是 7745 行单文件（9 分区 overview|business|friends|study|recipes|staff|build|mall|auto + 营业内订单/任务子 tab），先按分区拆组件再对齐效果图，否则每版改动都滚在同一个文件里。MEMORY 记的「5 页签」与实际 9 分区不一致，定稿时统一 docs 口径。另有 activity-center.ts 的 tab 白名单重复两处（detailTarget / gameplayTargets），该抽常量。 |
| F-01 | 餐厅玩法行为确认：5 个自动化开关默认关、12 个接口边界、额度与队列 | 玩法后端 | C-01 | 已有 9 个 restaurant 用例，先看覆盖缺口再补 |
| F-02 | 穿书旅行收口：travel 协议字段与消费方一致性、顺风车/带物配置 | 玩法后端 | C-01,C-04 | 通信协议已给出 5 条 proto↔消费方不一致：① interact.ts:95 normalizeInteractRecord 只解旧扁平 records(1)，新回包是 events(2)/visitors(3)，新逻辑在 interact-records.ts:3-13，两条并存需确认线上跑哪条；② activity-center/travel.ts:1191 兜底 companionTripNumber ?? companionFlag ?? 1，与「field 5 必须是邀请行程序号、固定 1 回 1049018」冲突；③ mallpb.GetMallProfiles 全仓无消费方（餐厅礼包/限时商店 slot 8/9 协议就位未接后端）；④ careerpb 字段13 platform→authorized_status、taskpb 字段14 extra_rewards→activity_rewards，旧抓包脚本会静默拿默认值；⑤ globalscenepb.RestaurantSceneExtData 的 experiments(1)/mall_msg(3) 是 bytes 占位，restaurant/transport.ts:108 只解 restaurant 字段，要用得补类型。 |
| F-06 | 接口错误码统一：handleApiError 返回结构化 code，替代裸字符串 error | 面板后端 | F-05 | 影响全部接口返回体，需先出映射表再改，前端同步解析 |
| B-01 | purchase-count 口径定性：余额不足一份时购买数量下限是 1 还是 0 | 质量医生 | - | web/tests/purchase-count.test.mjs:76 期望下限 1，web/src/utils/purchase-count.ts 实测返回 0；用例与实现都在 HEAD 未被改动，是既有失败。先定口径（业务上余额不足一份到底给不给买），再决定改用例还是改实现，改实现需面板前端配合。 |

## 阻塞

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| C-02 | 面板后端 WIP checkpoint：controllers/runtime/models/types 的 11 个未提交文件验证后提交 | 面板后端 | - | 00b38202（含这 11 个文件）被 reset 丢弃，文件回到未提交状态；并入 F-05 重新提交 |

## 已完成（最近 10 条）

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| C-03 | 面板前端 WIP checkpoint：web 的 40 个未提交文件（含 3 个 web/tests）验证后提交，并修掉 4 个 web typecheck 错误 | 面板前端 | - | 提交 23702f6f，681 文件（web/**，含 641 个餐厅贴图），web typecheck 4→0，build 通过，web 测试 131/132（既有失败 purchase-count.test.mjs:76 转 B-01） |
| C-04 | 通信协议 WIP checkpoint：11 个 proto 同步改动 + 2 个下载脚本验证后提交 | 通信协议 | - | 提交 8f962be7，17 文件 |
| C-05 | 测试用例 WIP checkpoint：22 个 core/tests 未提交文件验证后提交 | 质量医生 | - | 提交 da3fd226，22 文件；全量 876/864/12 未恶化 |
| C-06 | 文档与设计稿入库：docs 改动 + 3 个 .miora 设计稿 + .preview 截图是否入库决策 | Chief | - | 提交 c083a2b8 + 762b1960；.miora 设计稿暂未入库，待用户定 |

## 车道分工

| lane | 负责人 | 目录范围 |
| --- | --- | --- |
| `proto-net` | 通信协议 | `core/src/proto/**`<br>`core/src/utils/**`<br>`core/src/session/**`<br>`core/src/gameConfig/**`<br>`core/src/activity-data/**`<br>`tools/download-*.js` |
| `backend-gameplay` | 玩法后端 | `core/src/services/**`<br>`core/src/core/**`<br>`core/src/config/**` |
| `panel-api` | 面板后端 | `core/src/controllers/**`<br>`core/src/runtime/**`<br>`core/src/models/**`<br>`core/src/types/**`<br>`core/client.ts` |
| `web-panel` | 面板前端 | `web/**` |
| `qa` | 质量医生 | `core/tests/**`<br>`web/tests/**` |
| `docs` | Chief | `docs/**`<br>`README.md`<br>`tools/dev-board/**` |
