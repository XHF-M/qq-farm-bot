# 接口错误码映射表（F-06 · 第 1 步：只出表，不改代码）

> 目的：把面板 `/api/**` 现在**靠文案字符串**传达的错误，收敛成一张稳定的 `code` 表，供前端按码分支、留给日志与告警做聚合。
> 本文件是第 2 步动 `core/src/controllers/**` 的施工图。**本步不改任何 controllers 代码。**
> 锚点约定：`现有 error 字符串原文` 一列逐字照抄（含标点），它是替换时的 grep 锚点；`位置` 给 `file:line`，多处的给首个 + 处数。

现状盘面（`core` 侧统计，2026-12-30）：

| 指标 | 数量 |
| --- | --- |
| 路由注册（`app.get/post/put/delete`） | 219 |
| `res.status(400)` 直接返错 | 108 |
| 走 `handleApiError` 的 catch | 100 |
| `202` 半成功（配置未确认） | 2（`farm-routes.ts:71`、`account-routes.ts:290`） |
| 固定中文/英文 error 文案 | 35 条（33 单引号 + 2 模板），其中 `'Missing x-account-id'` 重复 60 处 |
| 域内已存在的 code 体系 | 2 套（活动中心、商业/牧场），另有 3 处零散 `code` |

## 现状的四种返回形态

| 形态 | 例子 | 前端要做什么 |
| --- | --- | --- |
| A. 4xx/5xx + `{ok:false,error}` | `farm-routes.ts:63` `400 {\"ok\":false,\"error\":\"自动化配置格式无效\"}` | 看状态码 + 文案 |
| B. 200 + `{ok:false,error}`（软错） | `middleware.ts:89-92`（`账号未运行` / `API Timeout` 不升 status） | HTTP 层看不出失败，必须读 body |
| C. 200 + `{ok:false,error,errorCode}`（域内已结构化） | `activity-center/error-handler.ts:105`、`commerce-routes.ts:63` | 读 `errorCode`，但**类型是字符串** |
| D. 202 + `{ok:false,unconfirmed:true,error,code}`（半成功） | `farm-routes.ts:71-73`、`account-routes.ts:290-299` | 区分「没保存」与「保存了但 worker 没确认」 |

`handleApiError`（`core/src/controllers/admin/middleware.ts:80-92`）是 B 与「500」的分界：`isSoftRuntimeError`（`middleware.ts:58-61`，只认 `账号未运行`、`API Timeout`）与 `isGatewayProtocolError`（`middleware.ts:63-69`）走 200，其余**一律 500**。

## 1. 通用错误码主表

| code | HTTP | 触发条件 | 现有 error 字符串原文 | 位置 |
| --- | --- | --- | --- | --- |
| `UNAUTHORIZED` | 401 | 缺 `x-admin-token`，或 token 不在 `ctx.tokens` | `Unauthorized` | `core/src/controllers/admin/middleware.ts:33` |
| `UNAUTHORIZED`（改密后旧 token） | 401 | 改密成功后 `ctx.tokens.clear()`，旧 token 立即失效 | `Unauthorized` | `core/src/controllers/admin/auth-routes.ts:65-70` → `middleware.ts:33` |
| `LOGIN_MISSING_FIELDS` | 401 | 登录缺用户名或密码（历史原因用 401，非 400） | `请输入用户名和密码` | `core/src/controllers/admin/auth-routes.ts:28` |
| `LOGIN_INVALID_CREDENTIALS` | 401 | 用户名/密码错 | `用户名或密码错误，剩余尝试次数: ${attempt.remainingAttempts}` | `core/src/models/admin-store.ts:80`（`errorType:'invalid_credentials'`） |
| `LOGIN_LOCKED` | 423 | 连续失败触发锁定 | `attempt.message`（动态） | `core/src/models/admin-store.ts:74-76`、`auth-routes.ts:34-42`（`errorType:'locked'`） |
| `LOGIN_RATE_LIMITED` | 429 | 同 IP 频率超限 | `rateLimit.message`（动态） | `core/src/models/admin-store.ts:71`、`auth-routes.ts:34-42`（`errorType:'rate_limit'`） |
| `PASSWORD_CHANGE_MISSING_FIELDS` | 400 | 改密缺字段 | `请提供原密码和新密码` | `core/src/controllers/admin/auth-routes.ts:61` |
| `PASSWORD_INVALID` | 200 (`ok:false`) | 旧密码错 | `当前密码错误` | `core/src/models/admin-store.ts:93` |
| `PASSWORD_WEAK` | 200 (`ok:false`) | 新密码不合规 | `validation.errors.join('；')`（动态） | `core/src/models/admin-store.ts:95`（校验见 `:94`） |
| `MISSING_ACCOUNT_ID` | 400 | 缺 `x-account-id`（**73 处**） | `Missing x-account-id` | 首处 `core/src/controllers/admin/restaurant-routes.ts:21`；`farm-routes.ts:26` 原为 200 例外，已在 456191d0 改 400（§5 风险 2 已消） |
| `MISSING_ACCOUNT_ID`（变体） | 400 | 缺 `accountId` 字段（**5 处**） | `Missing accountId` | 首处 `core/src/controllers/admin/farm-routes.ts:202` |
| `ACCOUNT_NOT_FOUND` | 404 | 账号 id 不存在 | `Account not found` | `core/src/controllers/admin/account-routes.ts:45`、`:75`、`farm-routes.ts:611`、`:626` |
| `NOT_FOUND` | 404 | `/api/**` 与 `/game-config/**` 未命中路由 | `Not Found` | `core/src/controllers/admin/index.ts:153` |
| `INVALID_CONFIG` | 400 | 自动化配置不是对象/是数组 | `自动化配置格式无效` | `core/src/controllers/admin/farm-routes.ts:64` |
| `INVALID_CONFIG`（推送渠道） | 400 | 渠道列表非数组 / 项缺 `enabled` / 渠道重复 / 开关值非布尔 | `推送渠道列表格式无效`、`推送渠道配置格式无效`、`推送渠道重复`、`通知类型的开关值无效` | `core/src/controllers/admin/account-routes.ts:318`、`:321`、`:323`、`:337` |
| `INVALID_CONFIG`（推送前置） | 400 | 没配可用渠道就点测试发送 | `请先配置并启用推送渠道` | `core/src/controllers/admin/account-routes.ts:379` |
| `CONFIG_UNCONFIRMED` | 202 | 配置已落盘，worker 未 ACK（半成功） | `配置已保存，但 worker 尚未确认应用` | `core/src/controllers/admin/account-routes.ts:298`（202 分支起于 `:290`）、`farm-routes.ts:73`（202 起于 `:71`）；`code` 取值 `CONFIG_ACK_TIMEOUT` / `CONFIG_ACK_FAILED` 见 `core/src/runtime/data-provider.ts:600` |
| `ACCOUNT_OFFLINE` | 200（软错） | worker 不存在或未运行 | `账号未运行` | 抛出 `core/src/runtime/worker-manager.ts:582`；兜底 `core/src/runtime/data-provider.ts:696`；判软错 `middleware.ts:58-61` |
| `UPSTREAM_TIMEOUT` | 200（软错） | worker RPC 超时 | `API Timeout` | `core/src/runtime/worker-manager.ts:594`；网络层 `请求超时: ${methodName} (stage=…, pending=…, queued=…, active=…)` `core/src/utils/network.ts:558` |
| `UPSTREAM_FAILED` | 500 | 其它任何 worker/服务层异常 | 上游原样 message | `middleware.ts:80-92`（默认分支） |
| `CONNECTION_CLOSED` | 200（软错） | WebSocket 未打开时发请求 | `连接未打开: ${methodName}` | `core/src/utils/network.ts:256`、`:459`、`:514`；`发送失败: ${methodName}` `:284` |
| `NOT_LOGGED_IN` | 200（软错） | 连接在但账号未登录 | `账号尚未登录: ${methodName}` | `core/src/utils/network.ts:518` |
| `PROTO_DECODE_FAILED` | 200（软错）/ 日志 | proto 解码失败、登录回包不完整、proto 未加载 | `解码失败: ${e.message}`、`游戏场景登录回包不完整`、`restaurantpb.proto 未加载` | `core/src/utils/network.ts:987`、`:1040`（仅日志）、`:384`、`core/src/utils/proto.ts:578` |
| `BUSY` | 200（软错） | 请求队列满 / 操作过频 | `请求队列已满`（按包含匹配） | `core/src/controllers/admin/activity-center/error-handler.ts:90`（唯一判定处；商业侧同类文案在 `commerce-routes.ts:44-50` 只有离线/超时两种映射） |
| `GATEWAY_PROTOCOL_ERROR` | 200（软错） | 网关回包自带 `code=NNN` 业务拒绝 | `err.errorMessage` 或 message 尾部 `code=NNN <原因>` | `middleware.ts:63-78`、`:87-91`；`errorCode` 以**数字**下发 |
| `UPSTREAM_BAD_GATEWAY` | 502 | 微信扫码登录链路（外部服务）失败 | 上游 `error.message`（动态） | `core/src/controllers/admin/wx-login-routes.ts:57`、`:65`、`:66`、`:67` |
| `LOGIN_TASK_NOT_FOUND` | 404 | 扫码登录任务不存在/过期 | `Login task not found or expired` | `core/src/controllers/admin/wx-login-routes.ts:23`、`:61` |
| `INVALID_ARGUMENT` | 400 | 参数校验（35 条文案，见附录 A） | 见附录 A | 见附录 A |
| `RESTAURANT_FLAG_INVALID` | 400 | `?study=` / `?research=` 取值非法（F-05 新增） | `${name} 取值无效：${raw}（可用 1/0）` | `core/src/controllers/admin/restaurant-routes.ts:44`（模板），命中即 `:66` 的 400 |
| `INVALID_ARGUMENT`（餐厅 flag） | 400 | 餐厅 flag 参数解析失败（原 `RESTAURANT_UPSTREAM_ERROR` 错位，d0bd83a7 收口） | `e.message`（`${name} 取值无效：${raw}（可用 1/0）`） | `core/src/controllers/admin/restaurant-routes.ts:66` |

## 2. 域内已有 code 体系（第 2 步只对齐、不重写）

两套 map 已经把「上游 code → 用户可读中文」做完，新体系应当**保留它们的 code 字符串**，只统一外层字段名与类型。

| 域 | 表 | 处理函数 | 返回形态 |
| --- | --- | --- | --- |
| 活动中心（星砂/鹊桥/公益/天气/游记/星宿） | `core/src/controllers/admin/activity-center/error-handler.ts:3-71`（`ACTIVITY_ERROR_MESSAGES`，40+ 键，含协议数字码 `1034014` 等） | `activityErrorResponse` `:73-101`、`handleActivityApiError` `:103-106` | **200** + `{ok:false,error:<中文>,errorCode:<string>}` |
| 商业/牧场/雪乡围炉 | `core/src/controllers/admin/commerce-routes.ts:8-36`（`ERROR_MESSAGES`） | `friendlyError` `:38-54`、`withAccount` `:56-66` | **200** + `{ok:false,error,errorMessage,errorCode:<string>}` |
| 好友操作 | 直通 provider 的结构化错误 | `core/src/controllers/admin/friend-routes.ts:141-150` | 200 + `{ok:false,error,...,errorCode}`（透传 `data.errorCode` / `data.reason`） |
| 系统更新 | 直通 `services/system-update` 的 `statusCode` | `sendUpdateError` `core/src/controllers/admin/system-update-routes.ts:7-16` | 自定义状态码 + `{ok:false,error,code}` |
| 稀有小店/雪乡围炉参数错 | `throw Object.assign(new Error(...), {code})` | `core/src/controllers/admin/commerce-routes.ts:79`（`MISSING_GID`）、`:81`（`INVALID_ARGUMENT`）、`:132`（`INVALID_SNOW_WISH_ACTION`） | 经 `friendlyError` 转 200 + string code |

对齐结论：**这 5 处已经是目标形态，第 2 步不改它们的行为**，只做两件事——把 `errorCode` 的类型在 §4 里钉成 `string`，并把它们纳入统一的 `ok:false` 语义（是否升 HTTP 状态见 §5 风险 4）。

## 3. 上游原始错误 → code 归类规则

`handleApiError` 现在只有两条规则（软错 / 网关错），第 2 步应扩成一张可测的判定表，**顺序敏感**：

1. `err.code` 已是本表 code（`MISSING_GID`、`INVALID_ARGUMENT`、`SNOW_WISH_*` 等）→ 原样透出，HTTP 按表；
2. `err.name === 'GatewayError'` 或 message 匹配 `^([\w-]+\.)+[\w-]+(?:\s+.*?)?\bcode=\d+`（`middleware.ts:67`）→ `GATEWAY_PROTOCOL_ERROR`，200，`upstreamCode` 放数字码；
3. message 恰为 `账号未运行` → `ACCOUNT_OFFLINE`，200；
4. message 恰为 `API Timeout` 或以 `请求超时: ` 开头 → `UPSTREAM_TIMEOUT`，200；
5. message 以 `连接未打开: ` / `发送失败: ` 开头 → `CONNECTION_CLOSED`，200；
6. message 以 `账号尚未登录: ` 开头 → `NOT_LOGGED_IN`，200；
7. message 含 `请求队列已满` → `BUSY`，200；
8. message 以 `解码失败: ` 开头 / 含 `回包不完整` / 含 `proto 未加载` → `PROTO_DECODE_FAILED`，200；
9. 其余 → `UPSTREAM_FAILED`，500（维持现状，避免把未知异常说成 200 成功）。

## 4. 兼容策略

**双轨返回，一个淘汰条件。**

- 所有错误响应统一为 `{ ok: false, error: <原文案>, code: <稳定码>, upstreamCode?: <数字或域内码>, retryable?: boolean }`。
- `error` 文案**保留原样不动**（逐字），老前端零改动；新前端只认 `code`。
- `code` 一律大写下划线字符串；`upstreamCode` 承载协议数字码（如 `1034014`）与 worker 的 `CONFIG_ACK_*`，不再往 `errorCode` 里塞数字——`errorCode` 作为字段**降级为 `code` 的别名并标注 deprecated**（见 §5 风险 1）。
- `retryable` 由 code 决定：`ACCOUNT_OFFLINE`/`UPSTREAM_TIMEOUT`/`CONNECTION_CLOSED`/`NOT_LOGGED_IN`/`BUSY`/`CONFIG_UNCONFIRMED` = true，参数类 = false，让前端不再靠文案猜「要不要给重试按钮」。
- HTTP 状态**第 2 步不改**（B/C 形态保持 200，避免前端 axios 拦截器改动）。状态码归位放到第 3 步，届时前端已按 code 分支，状态变更不再破坏判断。
- 淘汰条件（写进 CLAUDE.md/F-06 验收）：`web/**` 里对 `error` 文案的 `includes('…')` 判断清零，且面板发版 ≥ 2 个版本后，才允许删 `error` 文案、把软错改回 4xx/5xx。

## 5. 风险清单（需要前端与 CLAUDE 对口径）

1. **`errorCode` 字段一名三义。** 数字（`middleware.ts:87-88` 的 `Number(err?.code)`、`core/src/services/snow-wish.ts:294` 的 `toNum(error?.code)`）、字符串（`activity-center/error-handler.ts:105`、`commerce-routes.ts:63`）、以及 `code`（202 分支 `farm-routes.ts:72`、`system-update-routes.ts:12`）。前端写 `if (body.errorCode === 1034002)` 与 `=== '1034002'` 都会有人写错，**必须先定类型再谈统一**。建议：`code` = string 稳定码，`upstreamCode` = 数字/域内码，`errorCode` 冻结为 string 别名。
2. **同一文案两种状态码。** `Missing x-account-id` 在 60 处是 400，`farm-routes.ts:26` 却是 200（`res.json` 无 status）。前端若按状态码判断会漏。第 2 步顺手把这处改成 400（唯一位于自己车道的单行修改）。
3. **400 但语义是上游失败。** `restaurant-routes.ts:66` 把 worker 抛出的业务拒绝（可能是 `code=NNN`）压成 400 + 原始 message，前端无法区分「我参数错了」与「服务端说不行」。建议 `RESTAURANT_UPSTREAM_ERROR` 走 200 软错 + `upstreamCode`，与活动中心一致。
4. **500 承载业务语义。** `handleApiError` 默认分支让「已领取/次数上限」这类正常业务拒绝变成 500，日志噪音与告警误报都出在这里。第 2 步用 `GATEWAY_PROTOCOL_ERROR`/域内 code 先吃掉大头，剩余再逐接口收。
5. **200 + `ok:false` 对 HTTP 中间件不可见。** 活动中心、商业、好友操作、以及软错全走这条。任何基于状态码的监控/重试/埋点都会漏掉这部分失败——这是 C 形态的固有代价，需在 CLAUDE.md 里写明「面板接口成功与否只看 `ok`」。
6. **中文文案即协议。** 35 条固定文案里 20 余条是中文，`admin-store.ts:80` 还带变量（`剩余尝试次数: ${n}`）。文案一改，前端 `includes` 全废；也挡住 i18n。
7. **协议数字码当业务 code 用。** `activity-center/error-handler.ts` 的 map 键混着 `'1034014'` 与 `CHARITY_*`，值都是中文。统一后要拆成 `code`（稳定语义）+ `upstreamCode`（协议码），否则同一语义在不同版本上游会换码。
8. **无 `errorCode` 的分支仍是多数。** 219 条路由里只有 5 处带结构化码，其余全靠文案。第 2 步必须**按 code 表逐条替换**，不能只改 `handleApiError`（它只能覆盖 catch 分支，108 处直接 400 一个都盖不到）。
9. **`services/**` 的抛出点不在本车道。** 上游错误文案来自 `core/src/utils/network.ts`、`core/src/runtime/worker-manager.ts`（本车道）与 `core/src/services/**`（玩法后端）。第 2 步只做「消费侧映射」，不改服务层抛出点；需要服务层配合的（如 travel 的 `TRAVEL_REJECTED`）另行提给玩法后端。

## 6. 下一步（第 2 步改法，供确认后排期）

1. 新增 `core/src/controllers/admin/api-error.ts`：`API_ERRORS` 常量表（本文件 §1）+ `toApiError(err)`（§3 判定表）+ `sendApiError(res, err)`（统一 `{ok:false,error,code,upstreamCode?,retryable?}`）。
2. `handleApiError` 改为 `sendApiError` 的薄封装（保持既有签名，100 处 catch 不动）。
3. 按文件替换直接 400：先 `farm-routes.ts`（54 处）、`friend-routes.ts`（23 处）、`account-routes.ts`（15 处），每文件一提交，跑 `pnpm -C core test` 对齐基线 876/864/12。
4. `activity-center` / `commerce` 两套 map 只做「`errorCode` → `code` + `upstreamCode`」字段改名，中文表一行不动。
5. 全部替换完再开第 3 步（HTTP 状态归位、`error` 文案淘汰）。

## 7. 落地状态（第 2 步完成 · 2026-12-30）

第 2 步按 §6 全部落地，`error` 文案与 HTTP 状态**逐字未改**（只加字段，不删字段）。提交（均为 panel-api 车道，路径限定，逐条 `pnpm -C core typecheck` + `eslint` + 全量 `core test` 通过）：

| 提交 | 内容 |
| --- | --- |
| `456191d0` | 新增 `core/src/controllers/admin/api-error.ts`（§3 判定表 + `sendApiError`），`handleApiError` 改薄封装；`farm-routes.ts:26` 200→400 |
| `a61bc4e9` | `API_ERRORS` 码表成为唯一真源（`status`/`retryable`/`soft` 派生），`sendApiErrorCode` 默认状态码取表，`isGatewayMessage` 拆两步 |
| `6442d965` | `farm-routes.ts` 52 处裸 400 收口（`MISSING_ACCOUNT_ID` 39 / `INVALID_ARGUMENT` 13） |
| `51f5e56b` | `friend-routes.ts` 22 处裸 400 收口（`MISSING_ACCOUNT_ID` 17 / `INVALID_ARGUMENT` 5） |
| `9f84245b` + `d786bb46` | `sendApiErrorCode` 支持 `data` 透传；`account-routes.ts` 15 处裸 4xx/5xx 收口（`ACCOUNT_NOT_FOUND` 2 / `CONFIG_UNAVAILABLE` 1 / `INVALID_ARGUMENT` 10 / `MISSING_ACCOUNT_ID` 2） |
| `b56be247` | `activity-center/error-handler.ts`、`commerce-routes.ts` 的 `errorCode` 旁补同值 `code`（`errorCode` 保留，前端 `web/src/stores/activity-center.ts:1697` 仍在读） |
| `7682162d` | 401 鉴权失败 → `AUTH_UNAUTHORIZED`；`api-error` require 提至 `middleware.ts` 顶部 |
| `ca9ebc14` | `farm-routes.ts` 两处 404 → `ACCOUNT_NOT_FOUND`；`admin/index.ts:153` SPA fallback 404 补 `code: 'NOT_FOUND'` |
| `ded05e90` | `activity-center/context.ts` 缺账号 → `MISSING_ACCOUNT_ID`；`weather-routes.ts` / `stellar-routes.ts` 参数校验 → `INVALID_ARGUMENT` |
| `102c49cd` / `76e2ce11` / `d0bd83a7` | `close-friend-routes.ts` 9 处、`giftcode-routes.ts` 3 处、`restaurant-routes.ts` 5 处收口 |
| `9c3721a9` / `ac6e4bd7` | `wx-login-routes.ts` 7 处（`LOGIN_TASK_NOT_FOUND` / `INVALID_ARGUMENT` / `UPSTREAM_BAD_GATEWAY`）；`auth-routes.ts` 登录/改密分派补 `LOGIN_*` / `PASSWORD_CHANGE_MISSING_FIELDS`（保留 `errorType`、`remainingMs`） |
| `2ad5a55f` | 协议错响应补回旧字段 `errorMessage`（与 `error` 同值，兼容既有消费方） |

收口结果：`core/src/controllers/admin/**` 内裸 `res.status(4xx/5xx)` 已清零（仅 `admin/index.ts:153` 显式带 `code` 的 404）；仍保留动态状态分支未动：`account-routes.ts:292`、`farm-routes.ts:73`（202/200 配置确认）、`auth-routes.ts:41`（动态 `statusCode`）、`system-update-routes.ts:10`（`err.statusCode`）、`api-error.ts` 的 202 分支。

**第 3 步（未做，等前端清完 `error.includes()`）**：`toApiError` 仍按旧策略「软错 200 / 其余 500」；HTTP 状态归位（把上表各码改回表里的 `status`）、`error` 文案淘汰、`errorMessage` 字段删除，均留待第 3 步。

## 附录 A：参数/配置类文案全量清单（33 条单引号文案 + 2 条模板，逐字；重复处已合并计处数）

| 现有 error 字符串原文 | 位置 | 建议 code |
| --- | --- | --- |
| `Missing remark` | `core/src/controllers/admin/account-routes.ts:50` | `INVALID_ARGUMENT` |
| `autoStart 必须是布尔值` | `core/src/controllers/admin/account-routes.ts:78` | `INVALID_ARGUMENT` |
| `账号备注不能为空` | `core/src/controllers/admin/account-routes.ts:97` | `INVALID_ARGUMENT` |
| `无法获取默认配置` | `core/src/controllers/admin/account-routes.ts:444` | `CONFIG_UNAVAILABLE`（500） |
| `请先配置并启用推送渠道` | `core/src/controllers/admin/account-routes.ts:379` | `INVALID_CONFIG` |
| `通知类型的开关值无效` | `core/src/controllers/admin/account-routes.ts:337` | `INVALID_CONFIG` |
| `推送渠道列表格式无效` | `core/src/controllers/admin/account-routes.ts:318` | `INVALID_CONFIG` |
| `推送渠道配置格式无效` | `core/src/controllers/admin/account-routes.ts:321` | `INVALID_CONFIG` |
| `推送渠道重复` | `core/src/controllers/admin/account-routes.ts:323` | `INVALID_CONFIG` |
| `请提供原密码和新密码` | `core/src/controllers/admin/auth-routes.ts:61` | `PASSWORD_CHANGE_MISSING_FIELDS` |
| `请输入用户名和密码` | `core/src/controllers/admin/auth-routes.ts:28` | `LOGIN_MISSING_FIELDS` |
| `Missing x-account-id`（60 处） | 首处 `core/src/controllers/admin/restaurant-routes.ts:21` | `MISSING_ACCOUNT_ID` |
| `Missing accountId`（5 处） | 首处 `core/src/controllers/admin/farm-routes.ts:202` | `MISSING_ACCOUNT_ID` |
| `Missing seedId`（2 处） | `core/src/controllers/admin/farm-routes.ts:217`、`:245` | `INVALID_ARGUMENT` |
| `seedIds must be an array` | `core/src/controllers/admin/farm-routes.ts:273` | `INVALID_ARGUMENT` |
| `缺少 itemId`（2 处） | `core/src/controllers/admin/farm-routes.ts:347`、`:522` | `INVALID_ARGUMENT` |
| `缺少出售物品列表` | `core/src/controllers/admin/farm-routes.ts:363` | `INVALID_ARGUMENT` |
| `缺少物品 UID 列表` | `core/src/controllers/admin/farm-routes.ts:427` | `INVALID_ARGUMENT` |
| `locked 必须为布尔值` | `core/src/controllers/admin/farm-routes.ts:430` | `INVALID_ARGUMENT` |
| `缺少 dogId 或 goodsId` | `core/src/controllers/admin/farm-routes.ts:506` | `INVALID_ARGUMENT` |
| `缺少 dogId`（2 处） | `core/src/controllers/admin/farm-routes.ts:536`、`:549` | `INVALID_ARGUMENT` |
| `化肥类型必须是 normal 或 organic` | `core/src/controllers/admin/farm-routes.ts:651` | `INVALID_ARGUMENT` |
| `自动化配置格式无效` | `core/src/controllers/admin/farm-routes.ts:64` | `INVALID_CONFIG` |
| `Missing gid` | `core/src/controllers/admin/friend-routes.ts:233` | `INVALID_ARGUMENT` |
| `GID 无效` | `core/src/controllers/admin/friend-routes.ts:342` | `INVALID_ARGUMENT` |
| `GID 列表无效` | `core/src/controllers/admin/friend-routes.ts:368` | `INVALID_ARGUMENT` |
| `无效的好友 GID` | `core/src/controllers/admin/friend-routes.ts:163` | `INVALID_ARGUMENT` |
| `请输入口令码` | `core/src/controllers/admin/giftcode-routes.ts:48` | `INVALID_ARGUMENT` |
| `请选择要兑换的账号` | `core/src/controllers/admin/giftcode-routes.ts:51` | `INVALID_ARGUMENT` |
| `一次最多兑换 ${MAX_ACCOUNTS_PER_REQUEST} 个账号` | `core/src/controllers/admin/giftcode-routes.ts:53` | `INVALID_ARGUMENT` |
| `nodeId 必须是正十进制整数` | `core/src/controllers/admin/activity-center/weather-routes.ts:20` | `INVALID_ARGUMENT` |
| `termId 必须是正十进制整数` | `core/src/controllers/admin/activity-center/stellar-routes.ts:15` | `INVALID_ARGUMENT` |
| `Missing x-account-id`（activity-center 版） | `core/src/controllers/admin/activity-center/context.ts:11` | `MISSING_ACCOUNT_ID` |
| `Unsupported app_id` | `core/src/controllers/admin/wx-login-routes.ts:57` | `INVALID_ARGUMENT` |

> 备注：`services/**` 内部还会抛 `TRAVEL_REJECTED`（`core/src/services/activity-center/travel.ts:315` 等）这类域内 code，属玩法后端车道，本表只登记消费侧归类，不在此展开。
