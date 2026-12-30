# 网络并发模型：请求班次与优先级分层

Gateway 是一条 WebSocket 长连接，所有业务共用它。这份文档说明请求怎么排队、谁能插队、谁必须让路。

实现分三块：

- `core/src/utils/request-priority.ts` — 纯策略：班次定义、容量上限、调度选择函数。可单测，不碰任何运行时状态。
- `core/src/utils/request-context.ts` — `AsyncLocalStorage`：给「任务入口」打班次标记，任务内部发的请求自动继承。
- `core/src/utils/network.ts` — 排队与发送：`sendMsgAsync()` 解析班次、`takeDispatchableRequest()` 委托策略函数选下一个请求。

## 为什么要分层

以前只有 `low` / `normal` / `high` 三档，心跳和 ACE 是 `high`，其余全是 `normal`。问题是「其余」里既有用户在面板上点的操作，也有农场定时任务、好友巡查、宠物同步：

- 后台任务一开跑就把 `normal` 的 2 个并发槽占满，用户点一下要等好几秒；
- 好友巡查一轮几百个 `Enter`/`Leave` 全排在同一个队列里，队列和 `pending` 双双拉满；
- 服务端一旦变慢（请求挂十几秒不回包），队列只会越堆越长，最后连心跳都排不上，三次漏心跳直接下线。

## 五个班次

优先级从高到低：

| 班次 | 用途 | 在途上限 | 排队上限 |
| --- | --- | --- | --- |
| `critical` | 心跳、ACE AntiData | 2（两条通道各留 1 个专属槽位） | 8 |
| `foreground` | 用户在面板上的前台操作 | 3 | 60 |
| `farm` | 自己农场的后台定时任务 | 1 | 40 |
| `friend` | 好友农场的后台定时任务 | 1 | 30 |
| `background` | 宠物同步等补数据任务 | 1（且只在连接彻底空闲时） | 10 |

额外约束：

- 业务班次（`foreground` / `farm` / `friend`）总在途不超过 `MAX_BUSINESS_IN_FLIGHT = 3`；
- 其中非前台业务不超过 `MAX_NON_FOREGROUND_BUSINESS_IN_FLIGHT = 1`，后台定时任务最多占用一个业务槽位，前台操作至少保留两个可用槽位；
- 只要队列里还有前台请求，新的 `farm` / `friend` 请求就不会派发；已经在途的后台请求无法撤销，但它返回后的下一步会等待前台队列清空；
- `critical` 的两条通道各有一个专属槽位，ACE 挤不掉心跳，反之亦然；
- `background` 只在「没有任何在途请求、且队列里没有别的班次」时才发送——它是补数据，不是业务；
- 排队上限按班次独立计算：后台把自己的 10 个名额排满，也不影响心跳和前台的名额。

所以任何时刻最多 5 个业务/保命请求在飞（2 critical + 3 business），加上空闲时可能有的 1 个 background。

## 防饿死

严格按班次排序会让低优先班次在高优先班次不断到来时永远排不上。`selectDispatchIndex()` 的做法是：排队超过 `CLASS_STARVATION_MS = 4000` 的业务请求会被提升到队首（在同样满足容量约束的候选里挑等待最久的那个）。这个提升不会越过前台请求——只要队列里还有前台请求，新的后台业务请求就不会派发。

## 班次是怎么定下来的

`resolveRequestClass(options, ambientClass)` 的判定顺序：

1. `criticalLane`（`heartbeat` / `ace`）或 `priority: 'high'` → `critical`；
2. 显式 `requestClass` → 用它；
3. `priority: 'low'` → `background`（兼容旧调用）；
4. `AsyncLocalStorage` 里的环境班次 → 用它；
5. 都没有 → `foreground`。

**`priority: 'normal'` 被视为「调用方没表态」，走第 4 步。** 这一点很关键：项目里大量 API 封装（`friend/api.ts`、`friend/gid-manager.ts`、`services/interact.ts` 等）默认传 `'normal'`，如果把它当成明确的前台声明，后台定时任务发的请求就会全部伪装成前台流量，分层等于没做。

环境班次由 `services/scheduler.ts` 注入：`createScheduler(namespace)` 创建的定时器，任务体整体跑在 `classForSchedulerNamespace(namespace)` 里。

| 调度器命名空间 | 班次 |
| --- | --- |
| `network` / `ace` / `worker_manager` | 不注入（这些请求自己声明 `criticalLane`） |
| `friend-pet-sync` | `background` |
| 其它 `friend*`（`friend`、`friend-pet-cache`） | `friend` |
| 其它（`worker`、`farm`、`task`） | `farm` |

`worker` 命名空间的统一 tick 同时驱动农场和好友两种任务，所以三个真正的入口各自再显式包一层：

- `core/src/core/worker.ts` 的 `runFarmTick()` → `runWithRequestClass('farm', ...)`
- `core/src/core/worker.ts` 的 `runFriendTick()` → `runWithRequestClass('friend', ...)`
- `core/src/services/friend/pet-sync.ts` 的 `runFriendPetSync()` → `runWithRequestClass('background', ...)`

面板 HTTP 请求和 Socket.IO 事件不经过调度器，没有环境班次，因此天然落到 `foreground`——那边确实有人在等结果。

## 后台任务的两道闸门

协议层的 `background` 槽位只保证「不抢先」，不保证「不叠加」。所以后台任务自己还要主动让路：

- `waitForGatewayIdle(maxWaitMs)`（`utils/network.ts`）——发请求之前先观察网关，等不到空闲就整轮让路。只观察不排队，等待期间一点压力都不加。判定口径在 `utils/low-priority-gate.ts` 的 `isGatewayIdleForLowPriority()`：队列里有非 `background` 请求、有业务请求在飞、已经有 `background` 在飞、心跳漏过一次、或有在途请求卡了 5 秒以上，都算「不空闲」。
- 队列等待上限——`background` 请求在队列里最多等 `LOW_PRIORITY_QUEUE_WAIT_MS = 8000`，之后抛 `GatewayBusyError`（`isGatewayYieldError()` 能识别），让调用方把剩下的活留给下一轮，而不是一路熬到请求超时刷一屏日志。

## 定时任务的健康度退避

服务端静默时的形态是：请求全部 `stage=pending` 挂十几秒、心跳开始漏拍，最后 3/3 心跳失败掉线。这种时候客户端再按 3~5s / 12~15s 的固定间隔发定时任务，只会把 pending 拉满、把心跳一起挤到超时。

所以 `runFarmTick()` / `runFriendTick()`（`core/src/core/worker.ts`）在入口检查 `isGatewayHealthyForBusiness()`：

- 判据只有两条——`heartbeatMisses > 0`，或有在途请求超过 `GATEWAY_STALL_PENDING_MS = 5000` 没回包。比后台闸门宽松得多，队列里有活、有业务请求在飞都不算不健康，定时任务本来就该和前台操作正常竞争槽位。
- 不健康就跳过本轮，并把 `nextFarmRunAt` / `nextFriendRunAt` 指数退避：首次 30 秒，之后翻倍封顶 60 秒（`nextBusinessBackoffMs()`）。farm 和 friend 各自记账，互不影响。
- 网关一恢复退避立即清零，回到正常间隔。日志只在进入退避（`网关无回包，农场定时任务退避 30s (...)`）和恢复（`网关已恢复，...回到正常间隔`）时各打一次，不刷屏。

退避期间连接上只剩心跳和 ACE 上报——它们有独立保留槽位，能安静地把连接救回来。

## 压力日志

`Gateway 请求压力: ...` 只在队列里有**非 `background`** 请求时才打（`utils/request-pressure.ts`）。队列里只剩后台补数据是正常运行，不算拥塞。

`queuedMethods` 里的前缀标记：`!H:` 心跳、`!A:` ACE、无前缀前台、`#` 自己农场、`&` 好友农场、`~` 后台补数据。

## 登录后的启动序列

`core/src/core/worker.ts` 的 `runStartupSequence()`。以前是四个错峰定时器（农场 2s / 好友 8s / 每日领取 45s / 神秘商店 60s），每日礼包要等一分钟才领，而那时农场和好友循环已经在跑，几件事叠在一起反而把连接打满。

现在登录动作一结束先串行跑完 `await runDailyRoutines(true)`（邮件 / 每日分享 / 月卡 / 免费礼包 / VIP）→ `await checkAndClaimTasks()`，然后才挂上农场/好友主循环和后续周期性定时器。串行意味着登录启动期同一时刻只有一个业务请求在飞，既领得及时，也不会和心跳抢连接。神秘商人不再参与登录首查；只有“自动购买”或“到货提醒”开启时，才每 2 小时定时检查一次。

## 自动任务全局互斥

`core/src/services/automation-lock.ts` 提供进程内的自动任务互斥队列：

- 所有后台自动任务入口都通过 `runExclusiveAutomationTask()` 串行执行；
- 同一任务链内部的嵌套调用可重入，不会自锁；
- 心跳、ACE/AntiData、面板前台操作不进这个互斥队列，保留原有优先级和响应体验；
- 队列只约束“自动任务”，不约束用户手动操作；如果某个自动任务长时间不返回，后续自动任务会排队等待。

当前已接入互斥的自动入口包括：登录启动序列、每日例行、农场巡检、好友巡查、推送触发巡田、好友申请处理、宠物同步、任务领取、神秘商人、化肥购买与立即施肥、收获后出售、宠物礼包拾取。

## 单个业务调用内的扇出：串行读纪律

队长站在「进程内所有连接共享一个队列」这一层，管不住**一个调用内部**一次扇出多少个请求。分层队列只保证在途总数不超过 3 个业务请求，它管不住「谁把这 3 个槽位一口气占满」。

实测事故（2026-12-19 03:54）：进宠物旅行首屏时 `core/src/services/activity-center/travel.ts` 的 `buildTravelActivity()` 用 `Promise.all` 一次并发发出 7 个只读 RPC（`GetTravelInfo` / `CardBook GetCardBook` / `DogService GetDogInfo` / `CardBook GetDailyQuota` / `GetDiaries` / `GetMap` / 邀请列表两条）。网关整段无回包，心跳连续 miss 5 次后账号被 forced offline——心跳有独立保留槽位也救不回来，因为服务端侧是同一账号的限流窗口被打满，而不是客户端没发心跳。

所以补一条调用方纪律：**一个逻辑读操作同一时刻只允许 1 个 RPC 在途**。

- `buildTravelActivity()` 拆成「串行闸门 + 逐条 `await`」两层：
  - 函数体内不再用 `Promise.all`，7 个读一条一条发，顺序按「重→轻」排（`GetTravelInfo` 先发，`trip` 分区只走 3 个 RPC，不读日记/卡册/地图）；
  - `buildTravelActivity()` 外面套一层 promise 链（`activityReadTail`），把**跨调用**的并发也串起来：面板总览 + 行程/明信片两个分区同时刷新、或面板刷新撞上自动化的 `getTravelActivity()`（`core/src/services/travel-auto.ts:371`）时，网关侧同一时刻仍只有 1 个在途只读请求。
- 契约测试 `core/tests/travel-activity-serial-read.test.js` 用「在途计数器」锁死这条纪律：单次首屏的在途峰值必须为 1，三个分区并发进来也必须为 1，`trip` 分区不得读日记/卡册/地图。

新加活动服务（明信片、藏品、慈善红花等）时照同样口径写：先串行 `await`，再做跨调用闸门；不要用 `Promise.all` 把多个只读 RPC 一起打出去——`Promise.allSettled` 更糟，它会把限流失败静默当空数组，界面上直接变成「数据没了」。

### 关于「每账号 in-flight 上限」的结论：不需要单独加

看板 F-50 原本假设要在 `core/src/utils/request-priority.ts` 里补一个「每账号在途上限」。核对后确认**不需要**，理由是运行模型里不存在「一个进程多条连接、多个账号同抢一个队列」：

- 每个账号一个 worker 进程（`core/src/runtime/worker-manager.ts:134 createWorkerProcess()` → `fork()`），面板 HTTP / Socket.IO 只通过 `callWorkerApi` 转发到对应账号的进程；
- 每个 worker 进程里连接是单例：`core/src/utils/network.ts:137 let currentConnection: ConnectionContext | null = null`，`isCurrentConnection()`（`core/src/utils/network.ts:436`）拿 `currentConnection === context` 判定；
- 因此在途预算是**进程级**的、也就是**账号级**的：业务 3（`MAX_BUSINESS_IN_FLIGHT`）+ critical 2，`farm` / `friend` 各 1，`background` 1 且仅空闲时。再叠一层「每账号上限」只是把同一个数字写在两个地方，出问题时反而不知道该信哪个。

真正的风险在扇出（上面的 7 并发事故）而不是在账号维度，所以修在调用方（travel.ts）而不是修在排队层。

## 相关文件

- `core/src/utils/request-priority.ts` — 班次、容量、调度选择（纯函数）
- `core/src/utils/request-context.ts` — 环境班次（`AsyncLocalStorage`）
- `core/src/utils/network.ts` — 排队、发送、`getGatewayLoad()`、`waitForGatewayIdle()`
- `core/src/utils/low-priority-gate.ts` — 后台任务的空闲判定、定时任务的健康度退避、让路错误分类
- `core/src/utils/request-pressure.ts` — 压力日志节流
- `core/src/services/automation-lock.ts` — 自动任务全局互斥
- `core/tests/request-priority.test.js` — 分层与容量的契约测试
- `core/tests/low-priority-gate.test.js` — 让路闸门与定时任务退避的契约测试
- `core/tests/low-priority-gate.test.js` — 空闲判定与让路错误分类
- `core/tests/travel-activity-serial-read.test.js` — 首屏只读 RPC 串行与跨调用闸门的契约测试
