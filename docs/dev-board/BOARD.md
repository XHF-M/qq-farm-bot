# 开发看板

> 自动生成，别手改。改 [tasks.json](tasks.json) 后跑 `node tools/dev-board/board.mjs board`。

## 进行中

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-38 | 偷师好友建档 + 菜系等级筛选 + 外菜系新菜自动收录 | 社交后端 | - | 依据上游 6eade882 / c6699a2a（auto-social.ts +635）。要点：好友侧建档（gid→餐厅快照）、按菜系等级筛偷师目标、偷师到本仓未收录的新菜自动写进 catalog。这是 F-36 的上下文依赖，建议先做 F-36。

【挂载派单 2026-12-30 21:22】纯函数层已交付 e55835cb（core/src/services/restaurant/auto-social.ts + core/tests/restaurant-study-profile.test.js 10 条，1048/1048/0）。挂载点三处（含档案写入与 save）在 core/src/services/restaurant/index.ts 的 autoDispatchRestaurantStudy，属玩法后端车道，由玩法后端挂。首席裁定：菜系剪枝的 readRecipeProgress() 允许每轮多一次 RPC，但只在偷师调度轮（不是每次巡查）且同轮复用结果，不许重复读。 |
| F-58 | 自动化页「补货阈值」改完保存、切菜单回来又变回 0（设置项不回存） | 面板前端 | - | 用户实测（2026-12-30 22:42）：自动化页面补货节奏填完保存，切换菜单回来又变回 0。
已核过的线索：字段 restaurant_restock_threshold_percent 在 core/src/types/config.ts:173、core/src/config/restaurant-automation.ts:34（RESTAURANT_RESTOCK_THRESHOLD_KEY）、core/src/models/store/shared-state.ts:218（默认 0）与 :561（数值键白名单）、core/src/models/store/account-config.ts:182 都有，持久化层看起来是通的。
web 侧：web/src/stores/setting.ts:212 有类型；web/src/components/settings/RestaurantAutomationCard.vue:58 定义 RESTOCK_THRESHOLD_KEY、:174 setRestockThreshold 做了 0..99 夹取、:202 绑定 modelValue[RESTOCK_THRESHOLD_KEY] ?? 0；卡片在 :973 用 Object.assign(settings.automation, next) 合并草稿；保存按钮 :1163 emit save；父级两处用法 web/src/views/Settings.vue:2268、web/src/views/RanchStrategy.vue:159/175。
优先怀疑：① 父级保存整个 settings.automation 时，后端 PUT 的 key 过滤或数值键白名单把它丢掉；② 保存后重新拉取又覆盖了本地值；③ 0 被当 falsy 丢弃（if (value) / || 默认）。
要求：先写一条失败用例把「存进去 → 重读还是原值」锁住，再修，别只改前端表象。若根因在后端，把最小复现报给 Chief 转玩法后端，不要自己跨车道改生产代码。 |

## 待办

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-56 | web 面板流水展示 + 筛选 + 导出按钮（接 F-44 的四条 /api/*-ledger 路由） | 面板前端 | F-44 | F-44 已落地的后端接口：GET /api/currency-ledger（分页/游标）、GET /api/currency-ledger/export（CSV，BOM + 公式注入转义）、GET /api/operation-ledger、GET /api/operation-ledger/export（农场/牧场两本）。前端要：流水列表（时间/方向/金额/余额/归因 reason/归因来源）、经营与未归因拆分视图、按 reason/keyword 筛选、导出按钮（走浏览器下载，不要自己拼 CSV）、以及 operation-ledger 两本账的切换。排在 F-43 之后。 |
| F-62 | 动作类按钮点了只弹提示、页面状态不刷新（营业页清理为起点，全站排查同类） | 面板前端 | - | 用户实测（2026-12-30 22:44）：营业页面点清理按钮后页面状态没更新，只提示了而已；要求排查其他页面是否也这样，一起改。
方向：这类「发完动作只 toast、不重取快照」的问题多半是 runAction 之后没有重新拉当前页的数据源（餐厅 snapshot / 牧场 / 农场）。做法：先找 RestaurantPanel 的清理入口与它对应的数据源，动作成功后按分区重取（注意餐厅首屏 RPC 已由 F-50 改成串行 + 跨调用闸门 activityReadTail，别并发打一堆）；再扫全站 runAction / 动作调用点，列出「只 toast 不刷新」的清单逐条修，并补一条前端用例（mock 一次动作后断言对应 store 重新拉取过）。
同页的补货/雇佣/装修保存等动作一起看，别只修清理一个按钮。 |

## 阻塞

_空_

## 已完成（最近 10 条）

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| F-47 | 新建 web/src/utils/runtime-log.ts 的 RUNTIME_EVENT_LABELS 中文事件名（约 80 条） | 面板前端 | - | bfca8812：新建 web/src/utils/runtime-log.ts（RUNTIME_EVENT_LABELS 36 条英文事件中文名 + format/display/hasCjkText），RunLogPanel 的 facets 补选项与事件行都走该映射表，后端 facets 的英文 label 不再当下拉文字；web typecheck 0 错 / test 161/161 / build 通过 |
| F-48 | 宠物旅行结伴协议修复（TravelGrowthFundOperateRequest 逐字段核） | 通信协议 | - | 逐字段核对上游 adb12e79/e40a050a：proto(BuyGoodsReply / TravelReceivedInvite.state 注释 / PlaceItem field 5)与 utils/proto.ts 已同步，travel.ts 9 个改动点全部在位，且 field 5 比上游更严（8103b413：不猜默认 1，按邀请 state 回填否则拒绝）。结论=等价，无协议缺口；本次只清 4 处合并孤儿注释 32b27f63。tsc 绿，travel-protocol 58/58，全量 core 1012/1012/0。GrowthFundOperateRequest 上游未改，无字段风险。 |
| F-49 | 取上游餐厅家具占格配置 RestaurantFurniture.json（72 条；RestaurantLevel.json 经核对不需要） | 通信协议 | - | 提交 61dc35bd（只含 core/src/gameConfig/restaurant/RestaurantFurniture.json）。结论反转：RestaurantLevel.json 只有 {level,exp}×100 级，与 catalog.levels 全等且已被 levelProgress 消费，故不取；F-46 真正缺的是占格——已取 RestaurantFurniture.json（72 条，sha256 与上游一致），增量=grid_size+canDrag。朝向映射 1..4（右上/右下/左下/左上，scaleX(-1) 镜像非旋转）与房间矩形常量表见 upstream-gap.md 8.5-8.7。验证：core tsc --noEmit exit 0；restaurant 相关 4 个用例 53/53。 |
| F-50 | buildTravelActivity 串行读：并发 7 个只读 RPC 把网关压到 forced offline | 通信协议 | - | 结论：buildTravelActivity 拆成串行闸门 + 逐条 await（8 个只读 RPC 顺序固定，trip 分区只走 3 个），外加 activityReadTail 把跨调用分区刷新（含 travel-auto.ts:371 自动化）串成一条链——逐条 await 挡不住两次调用各 7 条叠加。request-priority.ts 零改动并移出 scope：每账号一个 worker 进程（worker-manager.ts:134 fork）+ 进程内连接单例（network.ts:137 currentConnection），在途预算本来就是账号级（业务 3 + critical 2、farm/friend 各 1、background 1 仅空闲）。新增 core/tests/travel-activity-serial-read.test.js 3 条锁在途峰值=1。提交 2b59c68f（源码）/bdb25b94（测试）/c79c169f（文档）。验证：tsc --noEmit exit 0、全量 core test 1133/1133/0。证据：docs/dev-board/upstream-gap.md 第十节、docs/network-concurrency.md 新增「单个业务调用内的扇出」。 |
| F-51 | 新增 GET /api/restaurant/levels 暴露餐厅静态装饰配置（家具占格几何 + zone，供装修房间预览） | 面板前端 | F-49 | 提交 fc1b1c73：新增 core/src/controllers/admin/restaurant-levels.ts（GET /api/restaurant/levels DTO：floor/grid/directions/zones/furniture/sources），restaurant-routes.ts 挂路由（authRequired + x-account-id 校验，{ok,data}）。zones 7 条（boundsRule 按 cols/rows 重算，104 不可编辑无 bounds，allowedDirections 由 dirMask 展开），furniture 72 条带 furniture-geometry 的 geometry + gridSizeByDirection，grid 参数含 proj 公式。core typecheck exit 0、eslint 0、全量 test 1069/1069/0（新增 7 条 restaurant-levels.test.js）。 |
| F-52 | 家具几何字段透传：furniture DTO 补 gridWidth/gridHeight/defaultDirection/directionMask/canDrag/placeLayer | 玩法后端 | F-49 | 提交 962ff202：新建 core/src/services/restaurant/furniture-geometry.ts（72 条 gameConfig 几何索引 + attachFurnitureGeometry 合入 DTO），index.ts 背包聚合行与 catalog.furniture 均带 geometry 子对象；dir=2/4 宽高互换、default_direction 中文转 1..4 按配置原样下发（18110001 掩码冲突仅标 defaultDirectionAllowed=false）、mask null 按全朝向、缺失配置 fallback 1×1+source。typecheck exit 0、eslint 0 告警、全量 core test 1038/1038/0（新增 10 条 restaurant-furniture-geometry.test.js）。 |
| F-53 | 活动中心 8 个服务补显式 ledgerAttribution 归因声明（F-44 拆分第 2 块的 activity-center 部分） | 通信协议 | F-44 | 0a840499：活动中心 7 个服务补显式归因（charity/pet-diary/qingmei/qixi/stellar/travel/yishuhuanfu），复用 ledger-attribution 构造器（键=域.来源模式.动作[:商品]）；travel rpc() 增加可选归因透传参数，16 处写操作补齐，只读请求不声明归因；本仓无 winter-wish.ts 故上游 7 文件中落地 7 个（winter-wish 缺席）；新增 core/tests/activity-ledger-attribution.test.js 7 条；core typecheck exit 0，全量 test 1189/1189/0，7 文件 eslint 与改前逐文件持平；文档 upstream-gap.md 第十一节 |
| F-54 | commerce / mall / skin-shop / warehouse 补 ledgerAttribution 归因声明（F-44 拆分第 2 块的商业线） | 玩法后端 | F-44 | 依据上游 a3d56a49。与 F-53/F-55 同批拆分，只做商业/商城/皮肤店/仓库四个文件的归因声明。排在 F-44 收口之后。 |
| F-55 | friend/api.ts 补 ledgerAttribution 归因声明（F-44 拆分第 2 块的好友线） | 社交后端 | F-44 | 依据上游 a3d56a49。与 F-53/F-54 同批拆分，只做好友接口的归因声明。排在 F-38 收口之后。

【收口 2026-12-30 22:41】提交 e31cbfc7，用例 core/tests/friend-ledger-attribution.test.js 5 条，全量 1142/0。direction 的 any 绕过等 F-53 把核心类型补成 in|out|none 后换回严格类型（已在 F-53 scope 内）。 |
| F-57 | 账本与归因的回归用例：四条 /api/*-ledger 路由 + 归因折叠 + 未归因拆分 | 质量医生 | - | cac66cba：+2 文件/11 条用例（查询夹取、游标失效、买种子最近匹配、HARVEST 键锚定、经营/未归因恒等、direction:none、导出 100 页 5 万行封顶、CSV 转义）；core 全量 1176/1176/0 |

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
