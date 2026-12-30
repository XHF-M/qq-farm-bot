# 2026-12-30 Reqable 真机抓包解析（F-27）

抓包来源：`C:/Users/Administrator/AppData/Roaming/Reqable/capture`（2460 个 `.reqable`，约 145MB，**原文件不入库**）。
解析脚本：`tools/decode-reqable-capture.mjs`（Node 22，复用 `core/dist` 的 TSDK 运行时与 `core/src/proto` 定义）。

本目录产物：

| 文件 | 内容 |
| --- | --- |
| `evidence.jsonl` | 与本文六个议题相关的 106 帧（TaskInfo / ClaimTaskReward / ShareService / RestaurantStudyService / GetStaffCandidates / CloseFriendService / ActivityService.List+GetGroup），已打码 |
| `rpc-index.txt` | 全量 998 帧 / 9 个 websocket 文件的 RPC 频次索引 |
| `frames.jsonl` | 全量解码结果（≈1.3MB，可随时用脚本重生成，未入库） |
| `failed.json` | 145 帧 gate/解密失败的明细（帧头不齐或非 gamepb 负载） |

复现：

```bash
node tools/decode-reqable-capture.mjs --dir <capture目录> --out tools/capture-20261230 --summary
```

打码范围：gid / qq_group_id / 昵称 / 头像 URL / openid 一律掩码，`scene_ext_data`、`device_id`、`share_key`
这类字节内嵌昵称的字段整段替换为 `<redacted NB>`，未知类型的原始字节默认不落盘（`--raw` 只用于本地排查）。

---

## 0. 帧格式（实测）

```
[4B flag][6B 时间戳片段][4B BE 负载长度][负载]
flag = 0x00000001 客户端→服务端，0x01000001 服务端→客户端
负载 = gamepb.Message{ meta{service_name, method_name, message_type}, body }
message_type = 1 → 客户端请求，body 经 TSDK 加密（crypto-wasm）；2 → 服务端明文体。
```

---

## ① TaskInfo(global_scene_id=3) 逐字段与 share_multiple 实测

12 对 `TaskService.TaskInfo`，其中 5 个 REQ 带 `{"global_scene_id":3}`（bytes=2），其余 REQ 空体（bytes=0，走农场）。
关键：**回包外层是 `task_info`**（`TaskInfoReply.task_info`），不是裸 `tasks`；`{growth_tasks:[], daily_tasks:[], tasks:[...]}` 三个列表并存。

餐厅场景回包恒 4 条：1 条成长链（task_type=7）+ 3 条每日（task_type=8）。成长链一次只暴露一条并按进度推进：

| 任务 | desc | task_type | cond_type | params | progress | share_multiple | rewards |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 500074 | 摆放第11套桌椅 | 7 | 2007 | ["1","1"] | 10/11 | **2** | 1034:12600, 1036:20, 1104:15870, **80041:1** |
| 500075 | 餐厅提升至22级 | 7 | 2006 | [] | 22/22 | 1 | 1034:13100, 1036:20, 1104:16760, 80041:1 |
| 500076 | 9名顾客完成用餐 | 7 | 2002 | ["1","-1"] | 9/9 | 1 | 同上 |
| 500077 | 完成1次扩建 | 7 | 2008 | ["2"] | 1/1（progress 缺省） | 1 | 同上 |

每日任务三条（is_claimed 均为 true，故不重复领取）：

| 任务 | desc | cond_type | group | rewards | activity_rewards |
| --- | --- | --- | --- | --- | --- |
| 600001 | 进入自家餐厅 | 2013 | "3001" | 1036:50 | 1061:300 |
| 600002 | 接待5名顾客 | 2002 | "3002" | 1036:50 | 1061:300 |
| 600003 | 在好友餐厅进行1次互动 | 2011 | "3003" | 1036:50 | 1061:300 |

字段结论：
- **`share_multiple` 只出现在成长链（task_type=7）上**，每日任务（task_type=8）不带该字段；实测唯一 `=2` 的是 500074，其余全部 `=1`。→ F-09「餐厅成长任务存在 2 倍分享」成立，倍数为 2。
- `params` 是条件参数（cond_type=2007 桌椅套数、2008 扩建次数等），与分享无关；不会出现 `share_multiple` 缺省即 0 的情况，缺省就是 1。
- 对照农场（scene=0，7 对）：同样是 4 条 = 1 条成长链（101044 → 101047，`share_multiple` 均 `"1"`）+ 3 条每日（200019/200020/200021，已领、无 `share_multiple`）。
  `growth_tasks`/`daily_tasks` 两个列表在餐厅与农场回包里**始终为空数组**，任务只出现在 `tasks` 里——按列表名取数据会一条都拿不到。

### 附带证据：翻倍确实生效，且真机先 ReportShare 再 claim

同一次会话里三条 claim（`ClaimTaskReward`，REQ 明文 `08eac21e1001` = `{id:500074, do_shared:true}`）：

| 任务 | do_shared | 回包 items（实发） | 与 TaskInfo 的 rewards 比 |
| --- | --- | --- | --- |
| 500074 | **true** | 80041:2, 1034:25200, 1036:40, 1104:31740 | **全部恰好 ×2** |
| 500075 | false | 80041:1, 1034:13100, 1036:20, 1104:16760 | ×1（本身档位） |
| 500076 | false | 80041:1, 1034:13100, 1036:20, 1104:16760 | ×1 |

且 500074 的 claim（帧 #521）**紧跟在一发 `ReportShare` 之后**（帧 #513）：
`{share_id:201, params:["500074"], doc_id:3003}` —— 客户端是「先上报任务分享，再 do_shared=true 领取」。
仓库现在 `core/src/services/task.ts:49-56` 只置 `do_shared`、没有先发这条 ReportShare（跨车道，见文末建议）。

---

## ② 偷学四件套：抓包只覆盖 3 个 RPC

`RestaurantStudyService` 在本抓包里只出现 `GetStudyDispatches`(2 对)、`GetHostLearners`(1 对)、`RecallStudy`(1 对)；
**没有 `GetStudyCandidates` / `DispatchStudy` / `PayStudyTuition` 样本**（该会话没有派学与交学费动作）。

### GetStudyDispatches（REQ 空体）
回包 `{records[21], has_red_dot:true}`，state 分布 `{2:1, 3:20}`（枚举：1=LEARNING, 2=DONE, 3=SETTLED）。

唯一 state=2（已学完待结算）的样本，**这就是 F-17 要的 pending_proficiency 实例**：

```json
{"dispatch_id":"37","state":2,"host_gid":"27770","dish_id":"1902011",
 "start_at":"1798600598000","learned_sec":"1440","plan_study_sec":"1440",
 "protection_end_at":"1798601198000","expected_proficiency":"4",
 "pending_proficiency":"4","recall_ready_at":"1798600628000","host_type":1}
```

要点：**state=2 的 pending_proficiency=4，而 gained_proficiency 缺省**；state=3 的 20 条反过来——
`gained_proficiency` 齐全（1/2/3/4）且 `pending_proficiency` 缺省。即「待结算」只在 state=2 上体现，
结算完（state=3）pengding 清零、gained 落账。`host_type=1` 表示 NPC 宿主（`target.source` 同义）。

### RecallStudy
REQ `{dispatch_id:"37"}` → RESP：

```json
{"end_reason":2,"learned_sec":"1440",
 "gain_result":{"gained_proficiency":"4","total_proficiency":"4","proficiency_full":true}}
```

`end_reason=2` = `STUDY_END_REASON_PROFICIENCY_FULL`。即真机对「state=2 已学完」的 dispatch 走的是 **RecallStudy 召回结算**，
不是 PayStudyTuition。

### GetHostLearners（REQ 空体）
RESP 仅 9 字节：`{"learners":[],"daily_tuition_cap":{"id":"1034","count":"20000"}}`。
`daily_tuition_earned` 缺省，`learners` 为空（这次是「我去别人家学」，不是「别人来我家学」），
**所以 `HostLearner.payable_tuition` 在本抓包里没有任何实例**。

### 对 F-17 的口径提示
- 「待交学费的 dispatch」在真机上以 `state=2 + pending_proficiency>0` 出现，`learners[].payable_tuition` 是「别人在我家学、我该收的钱」，
  两者不是一回事——这点与本任务给的抓包证据一致，支持 F-17 里「payable 应以 dispatches 为准」的判断。
- 结算动作真机用的是 RecallStudy（`end_reason=2` 且 gain 全量到账）；PayStudyTuition 无样本，语义只能按 proto 注释（`cost` + `gain_result` + `abandoned_proficiency`）保留。

---

## ③ GrowthFundPendingGift.gift_id 的 wire type：**本抓包无法实测（负结果）**

做法：不走 protobufjs，直接从 `ActivityService.List` 回包的**原始字节**手工扫 varint，逐个记录顶层 tag，
再细扫 `growth_fund`(field 122) 负载内的 tag 与 wire type。

全库 `growth_fund`(122) 共 **4 个实例**，顶层 tag 统计：
`2/wt2 ×3`、`3/wt2 ×120`、`4/wt0 ×4`、`5/wt0 ×3`、`6/wt0 ×4`、`7/wt0 ×4`、`8/wt0 ×4`、`9/wt2 ×4`、`10/wt2 ×2`、`11/wt2 ×4`、`13/wt2 ×1`。

- **field 12（tag 0x62，`pending_gifts`）= 0 次出现**（4 个实例解出来都是 `pending_gifts: []`）。
- field 13（tag 0x6a，`gift_rules`）出现 1 次（12B）。

反证实验：把 `gift_id` 改回 `int64` 后重解，List 帧仍然整包成功、`growth_fund` 结果与 string 版逐字段一致。
原因是**这条链路上根本没有 gift_id 实例**——`pending_gifts` 为空时两种 schema 编解码完全同构。

结论：**本次抓包既不能佐证也不能反证 F-18**。F-18 把 `gift_id` 从 `int64` 改成 `string` 的依据仍然只有上游
`muyuewang/qq-farm-bot-404 d3dfc1c7` 那条实机日志（`f12` 子字段形态 `msg(1:2,5:0,6:2,7:0,8:0,9:0)`，即 field 1 是 length-delimited）。
本次实测只新增了一个事实：**field 12 在「没有待领礼包」时整字段缺省**（proto3 空 repeated 不序列化），
所以以后再抓时，只要 `pending_gifts` 非空就能一击确认 wire type。

四个实例的实际内容（可用于回归，也可判断「有礼包」长什么样）：

| 活动 | pass_type | level | score | 结构 |
| --- | --- | --- | --- | --- |
| 2026122501 川蜀（type 23） | 2 | 27 → 40 | 18828 → 30972 | tiers 40 档，`unlock_cost` 1004:360，`anim_played_tiers {1:27}` → `{1:40}` |
| 2026123001（type 23） | 3 | 11 | 2700 | `groups` 2×45 档，`offers` 4 个 `[{offer_id:1},{2 available:true},{3 available:true},{4}]`，`gift_rules:[{gift_rule_id:1060, coupon_cost:5}]`，`score_item_id:1061` |

`gift_rules` 的 `gift_rule_id=1060` / `coupon_cost=5` 都是 varint（wt0），与 pending_gifts 无关。

---

## ④ GetStaffCandidates 原始字段（佐证 F-10 映射）

10 对，REQ 全部空体；RESP 的 candidates 条数 `5,6,7,7,6,6,6,5,5,5`（每次刷新数量浮动，所以 UI 不能假设固定 5 条）。
两条形态（NPC 与真人）实样：

```json
// NPC：source=1，有 cfg_id，没有 gid/shop/end_at，state 恒 1
{"buffs":[],"hire_costs":[{"tier_id":"1","wage":"2970","hire_sec":"21600"},
 {"tier_id":"2","wage":"5940","hire_sec":"43200"},{"tier_id":"3","wage":"11880","hire_sec":"86400"}],
 "target":{"name":"唐*","avatar_id":"109","source":1},"state":1,"working_job":1,"cfg_id":"12"}

// 真人：source=2，有 gid/avatar_url/shop/end_at/employer_shop，wage 随对方店铺上浮
{"buffs":[{"type":5,"grade":"1","effect_value":"10000","day_start":"1798560000",
  "name":"明***","end_time":"1798646400","cfg_id":"13","scope_kind":"2","scope_role":"3"}],
 "hire_costs":[{"tier_id":"1","wage":"3267","hire_sec":"21600"},
  {"tier_id":"2","wage":"6534","hire_sec":"43200"},{"tier_id":"3","wage":"13068","hire_sec":"86400"}],
 "target":{"gid":"100****56","name":"h****","avatar_url":"https://thirdwx.qlogo.cn/mmo…(132B)","source":2},
 "shop":{"name":"川***","level":"21","created_at":"1798424437538","cuisine_id":"1","character_id":"1",
  "build_level":"1","build_score":"4085"},
 "state":2,"end_at":"1798629222",
 "employer_shop":{"name":"粤***","level":"20","created_at":"1798434065072","cuisine_id":"3",
  "character_id":"2","build_level":"1","build_score":"3979"},
 "working_job":2}
```

实测要点：
- `state` 只见过 1（可聘，NPC）与 2（已被别家雇，真人），与 proto 注释一致；`end_at`（解雇时间）只在被雇的真人上出现。
- **NPC（source=1）与真人（source=2）的字段集合不同**：NPC 有 `cfg_id`、无 `gid`/`shop`/`end_at`；真人反之。
  解析时不能用同一套默认值兜，否则 NPC 条目会缺少 `cfg_id`、真人条目会缺少 `shop`。
- `working_job` 见过 1/2/3；`buffs[].scope_kind` 实测恒 `"2"`，`buffs[].cfg_id` 见过 9/10/13，`buffs[].type` 见过 3/4/5，
  `buffs[].scope_role` 见过 1/2/3（与 `working_job` 取值域相同，但两者是否一一对应尚未验证）。
- `hire_costs` 恒 3 档，`hire_sec` 恒 `21600/43200/86400`（6h/12h/24h）；`wage` 三档实测两种：NPC 恒 `2970/5940/11880`
  （= 2970 × 1/2/4），真人 `3267/6534/13068`（×1.1）或 `3861/7722/15444`（×1.3）。
  **倍率与档位跳变都是服务端算好下发的，前端不能自己乘。**
- `target.name` 是打码名（`唐*`/`h****`），**中文名首字+星号说明服务端对非好友做了脱敏**，不能拿 name 当唯一键，唯一键只有 `target.gid`。

---

## ⑤ CloseFriendService：没有送花接口，亲密度余量在 `intimacy`/`intimacy_next`

抓包里 CloseFriendService 只有 3 个读接口，各 3 对：

| RPC | REQ | RESP |
| --- | --- | --- |
| `GetCloseFriends` | 空体 | 好友 + 统计 + 头像框 |
| `GetCloseFriendApplications` | 空体 | 空体（无待处理申请） |
| `GetCloseFriendInteractions` | `{"page":"1"}` | 空体（无互动记录） |

`GetCloseFriends` 实样：

```json
{"friends":[{"equip_avatar_frames":[{"frame_id":…,"status":…,"expire_time":…}],
  "gid":"122****09","relation_type":"1","name":"非*","avatar_url":"https://thirdwx.qlogo.cn/mmo…",
  "status":"1","intimacy":"700","intimacy_next":"370",
  "stats":{"days":"1","stolen_crops":"158726","farm_tended":"5495","item_interactions":"10"},
  "level":"148","remark":""}],
 "total":"1"}
```

- **亲密度余量 = `intimacy` / `intimacy_next` 两个字段**（700 + 370 = 1070 = 下一级累计门槛），不需要额外 RPC 也能算进度；
  proto 注释里「intimacy + intimacy_next = 下一级累计门槛」被真机回包证实（`700+370=1070`，另一条 `130+500=630`）。
- `relation_type` 实测见过 `"1"` 与 `"3"`（proto 已确认 3 = 兄弟）；按「面板顺序 1=恋人」推断 `1` 是恋人，**但本抓包未与界面截图对拍，仍属推断**。
- `status` 值 1/2 都出现过；`remark` 空串。
- **抓包与 proto 里都没有任何送花/赠礼 RPC**。CloseFriendService 的写接口只有 Apply/Accept/Reject/Dissolve/SetRemark/MarkViewed，
  每周额度校验是 `closefriendpb.CheckIntimacyWeeklyLimit{gid,item_id}`（`core/src/proto/closefriendpb.proto:32`），
  送花本身走道具 Use（`core/src/services/close-friend-auto.ts` 的既有注释：普通好友即可放道具）。
  → F-24 的「送花」不要往 CloseFriendService 里找新接口，正确链路是「道具 Use + 额度校验先行」。

---

## ⑥ ShareService：share_id=204 的请求/回包与奖励实例（F-16 前置）

抓包 4 对 `ReportShare`、4 对 `CheckCanShare`（RESP 恒 `{"can_share":true}`）、9 对 `GetInviteInfo`；**没有 `ClaimShareReward`**。

### ⚠ 先说结论：sharepb 的 proto 原本是错的，ranchpb 那份才对（已按 F-30 修正）

仓库 `core/src/proto/sharepb.proto` 原先把 `ReportShareRequest` 定成 `{int32 field_1=1; int32 field_4=4}`、
`ReportShareReply` 定成 `{bytes result=1}`。用真机回包验证：**这两份是猜测值，语义都错了**。
已按 `core/src/proto/ranchpb.proto` 的同名定义改成 `{share_id(1), params(2), channel(3), doc_id(4)}`
+ `{map<int64, ShareInfo> share_infos = 1}`（F-30），下面的 hex 就是用改后的定义跑通的。

回包按 `gamepb.ranchpb.ReportShareReply{map<int64, gamepb.userpb.ShareInfo> share_infos = 1}` 解，
4 个字段全部命中且与 `PlayerLogin.basic.share_infos` 完全同形；按 sharepb 的 `bytes result=1` 解，
protobufjs 只会保留**最后一条**（`CBwSAA==` 只是 4 字节），把另外 3 条静默丢掉。
请求侧同理：`08c9011203eac21e20bb17` 里的 `12 03 eac21e` 是 `params=[500074]`，sharepb 的 schema 装不下。

### 四组请求（解密后明文 hex）与回包

| # | REQ 明文 | 解出（ranchpb.ReportShareRequest） | RESP（ranchpb.ReportShareReply） |
| --- | --- | --- | --- |
| 1 | `081f20d20f` | `{share_id:31, doc_id:2002}` | `{28:{}, 1:{share_count:1,is_claimed:true}, 102:{}}` |
| 2 | `081f20d20f` | 同上（重复上报） | 同上 |
| 3 | `08cc0120bd17` | **`{share_id:204, doc_id:3005}`** | `{204:{share_count:2,is_claimed:true}, 1:{2,true}, 102:{1,true}, 28:{}}` |
| 4 | `08c9011203eac21e20bb17` | `{share_id:201, params:[500074], doc_id:3003}` | `{28:{}, 204:{2,true}, 1:{2,true}, 102:{1,true}}` |

`ShareInfo{int64 share_count=1; bool is_claimed=2}`（`core/src/proto/userpb.proto:151-154`）。
回包是**全量 share_infos 快照**，不是本 share_id 的增量，所以任意一发 ReportShare 都能顺便刷新全部分享状态。

### share_id=204 的完整链路（F-16 直接可用）

1. 分享前 `PlayerLogin.basic.share_infos` = `{1:{1,true}, 28:{}, 102:{}}`，**没有 204 条目**；
2. 客户端发 `ReportShare{share_id:204, doc_id:3005}`（帧 #233）；
3. 回包 `share_infos[204] = {share_count:2, is_claimed:true}`（帧 #234，说明这个号当天已领过，服务端只是记账）；
4. 之后的 `BasicNotify.basic.share_infos` 里 204 稳定为 `{share_count:2, is_claimed:true}`。

奖励实例：`Share.json share_id=204 → share_type=201`，奖励 `80041:1`（餐厅外卖 ×1），与 `core/src/services/restaurant/share.ts:4` 的记录一致。
（`ClaimShareReward` 本地没有样本，回包形状 `rewards[] + share_infos{} + compensated_items[]` 仍按 proto 注释。）

### 与仓库代码的两处偏差（跨车道，交 F-16 处理）

1. **`doc_id` 真机是 3005，代码默认 3001**（`core/src/services/restaurant/share.ts:20 const DEFAULT_DOC_ID = 3001`）。
   两个都在 ShareDoc 的 3001–3007 这批文案里，服务端是否挑剔未验证；但既然真机用 3005，默认值应改成 3005 再实测一遍。
2. **任务翻倍分享是 `share_id=201 + params:[taskId] + doc_id=3003`**（帧 #513，紧跟 500074 的 `do_shared:true` claim）。
   `share_id=201` 与 204 是两条不同的分享；`params` 里的任务 ID 说明服务端要靠它认「哪条任务的分享」。
   仓库目前完全没有这条调用（`core/src/services/task.ts:49-56`），只置 `do_shared`。

---

## ⑦ F-24 送花：`CheckIntimacyWeeklyLimit` 只读探针（需要用户在真机账号上跑）

**要回答的问题**：`core/src/services/restaurant/auto-social.ts` 的 `runGiftDecor` 送花前先查周亲密度余量。
如果这发查询对**普通好友**（非密友）直接报错，那「查不到就跳过」会把普通好友全挡住。本抓包里
`CheckIntimacyWeeklyLimit` 没有样本（会话内没触发过），必须真机复现。

**脚本**：`tools/probe-intimacy-weekly.mjs`（只发 `gamepb.closefriendpb.CloseFriendService.CheckIntimacyWeeklyLimit`
一个查询 RPC；不发 `Use`、不进场景、不写文件）。

```bash
export PATH="/c/Users/Administrator/AppData/Local/nvm/v22.19.0:$PATH"
cd /e/code/me/qq-farm-bot
pnpm -C core build:ts    # 只在 core/dist 过期时需要
node tools/probe-intimacy-weekly.mjs <普通好友gid> <密友gid> [--item 6021] [--account 1]
```

**用户侧准备**：面板里得有一个登录中的账号（脚本复用其存的 code，过期就先重登）；一个普通好友 gid
+ 一个密友 gid；跑前把面板里同一账号停掉（同一 code 不能开两条连接，也别跟自动巡查抢配额）。

**每个 gid 打印什么**：是否报错 / 错误码 / 错误文案；`remaining`（本周剩余可获额度，上限 500）、
`limit`、已获额度 = `limit - remaining`；`period_start` / `period_end`（周期起止）；
`flag`；`uid`；回包原始 hex。

**什么算通过 / 结论怎么读**：

| 观察结果 | 结论 |
| --- | --- |
| 普通好友和密友都返回 `remaining/limit`，都不报错 | 「查不到就跳过」不会挡普通好友，现状可直接用 |
| 密友正常、普通好友报错（记下 code 与文案） | 「查不到就跳过」会把普通好友全静默跳过 → F-24 必须放宽成「查不到也照送，由 `Use` 回包裁决」 |
| 两者都报错 | 更可能是 code 失效 / `--item` 不对 / 账号当日状态问题，先核参数再下结论 |

请求编码自检（离线可做，不连服务器）：`{gid:1224669173, item_id:6011}` 应编码成
`08f5effbc70410fb2e`，与本抓包里那一发 `CheckIntimacyWeeklyLimit` 的明文一致；
6021/6022/6023（大麦/满堂红/彩蝶迎宾）分别是 `…10852f` / `…10862f` / `…10872f`。

---

## ⑧ 2026-12-30 17:33 补抓：场景背包解码 + 送花链路五条实测

补抓文件：`1798623219401694-127-1-websocket.reqable`（216 帧，本机 17:33:39，账号 `124****40`），
另加同一时段 `1798623204624179-116-1-websocket.reqable`（164 帧）。解码产物在 `tools/capture-20261230b/`
（`frames.jsonl` / `rpc-index.txt` / `failed.json`）。

### 8.0 先修解码：`GetBag` / `GetBagTab` 回包此前为什么是「未知类型」

`core/src/proto/itempb.proto` 里 **没有任何 `service` 声明**，`ItemService` 的请求/回包只能靠
`tools/decode-reqable-capture.mjs` 的同名启发解析；而 `GetBagRequest/Reply`、`GetBagTabRequest/Reply`
在 `core/src/proto/ranchpb.proto:101-126` 和 `core/src/proto/restaurantpb.proto:1535-1563` **各有一份同名消息**，
全局候选 2 个 → 唯一性启发失效 → `typeKnown:false`（请求和回包都解不出来）。

判别点：真机回包每个道具条目都带 **field 12 = 10**，只有 `gamepb.ranchpb.Item`
（`core/src/proto/ranchpb.proto:57-69`，`int64 tab_id = 12`）有这个字段；
`gamepb.restaurantpb.GetBagReply` 用的是 `corepb.Item`（`core/src/proto/corepb.proto:18-30`，没有 `tab_id`）。
且 `tab_id = 10` 正好与 `GetBagTabReply` 里那个 tab 的 `tab_id = 10`（「餐厅道具」）对得上
→ **`itempb.ItemService.GetBag` 用的就是 ranchpb 那套消息**。

已按此在 `TYPE_ALIASES` 里加两条别名（`gamepb.itempb.ItemService.GetBag → ranchpb.GetBagRequest/Reply`、
`…GetBagTab → ranchpb.GetBagTabRequest/Reply`），回归锁在 `core/tests/item-bag-proto.test.js`（3 条用例）。
（`core/src/services/restaurant/actions.ts:949` 目前发的是 `RestaurantGetBagRequest`，字段号与 ranchpb 版一致，
只丢 `tab_id`，不影响取 uid —— 留在本车道不动。）

### 8.1 场景背包真机回包（帧 #65 / #183，各 286 字节，字节一致）

| 字段 | 实测值 |
| --- | --- |
| `physical_items` | 6 条：`6020×5`(uid 10732)、`80041×101`(uid 10729)、`80042×1`(uid 10988, is_new)、`390002×2`(10749)、`390003×5`(10760, is_new)、`390004×2`(10757)，**全部 `tab_id=10`** |
| `virtual_items` | 15 条货币：`1101×45612014`、`1001×115406281`、`1007×5914032`、`7003×2573135` … |
| 网格 | `max_grid_num=210`、`curr_grid_num=6`、`global_scene_id=3` |
| 请求 | `0803` = `{global_scene_id:3}`（本轮 28 次请求全是场景 3） |

`GetBagTab` 回包（帧 #53，24 字节）：`tabs=[{tab_id:10, tab_name:"餐厅道具", item_count:6, has_red_dot:true}]`、
`global_scene_id=3`。`item_count` 与 `curr_grid_num` 都是 6，互相对得上。

**关键事实：背包里根本没有 6021 / 6022 / 6023。** 场景背包没有，主背包
`itempb.ItemService.Bag` 回包（帧 #113 75 条 / #124 50 条，`capacity=210`，`used_slots` 60 与 32）也没有。
→ 用户「今天没有鲜花可以送了」是**事实**，这才是送不出去的原因，不是每日次数、也不是协议问题。

### 8.2 EnterScene / LeaveScene 请求体（F-24 进场景协议过关）

- `EnterScene` 请求实测 `{host_gid, global_scene_id:3, reason:2}`，**10 字节，没有 `host_type`**
  （proto3 零值省略；`core/src/proto/visitpb.proto:64-87` 里 `EnterSceneRequest.host_type = 5` 是可选字段）。
  本轮 4 次（#96 / #113 / #127 / #141），host 依次 `122****83`、`101****10`、`100****56`、`122****83`，
  全部 `global_scene_id=3` + `reason=2`，与 `core/src/services/restaurant/auto-social.ts:132-146` 发的完全一致
  （`reason=2` = 好友列表点进来）。
- `LeaveScene` 请求 `{host_gid, global_scene_id:3}`（8 字节，帧 #162），回包 **0 字节**（帧 #169）。
- 进场景回包 4632 / 2398 / 3371 / 4570 字节，但只解出 `{global_scene_id:3}`（host 侧数据在 field 2/3 的
  bytes 里未展开），**不能**当作「回包没东西」。

### 8.3 每日使用次数：不是瓶颈

`ItemUseDailyNotify` 里鲜花**按 `use_config_id` 分组**，一次就是三件：

```
previous: {"type":"602106","value":{"item_ids":["602106","602206","602306"],"current":"3","limit":"100"}}
current:  {"type":"602106","value":{"item_ids":["602106","602206","602306"],"current":"3","limit":"1000"}}
```

三次会话里服务端把 `limit` 从 **100 推到 1000**，`current` 始终是 **3**。
即今日已用 3 次、上限 1000 —— 每日次数不是送不出去的原因（口径同 `core/src/config/restaurant-automation.ts:32-47`：
6021 大麦 / 6022 满堂红 / 6023 彩蝶迎宾，`use_config_id` 分别 602106 / 602206 / 602306）。

### 8.4 餐厅 `social` 实测结构（摆花就是往这里加条目）

`GetRestaurant` / `GetRestaurantVisitorView` 的 `restaurant.social`（proto 见
`core/src/proto/restaurantpb.proto:359-368`）：

```
"social": {
  "trashes": [],
  "social_items": [{
    "instance_id": "38", "item_id": "6021", "placer_gid": "124****40",
    "expires_at": "1798647525", "use_config_id": "602106",
    "x": 17, "y": 18, "placer_avatar_url": "https://..."
  }, …]
}
```

- 本账号（`124****40`）在好友 `122****83` 餐厅摆了 **3 条 6021**：instance_id 38 / 39 / 40，
  坐标 (17,18) / (17,17) / (16,18)，`expires_at` 1798647525 = **2026-12-31 00:18:45**；
- 好友 `122****83` 在本账号餐厅也摆了 3 条：instance_id 4 / 5 / 6，坐标 (18,17) / (18,15) / (16,17)，
  `expires_at` 1798647556 = **00:19:16**；
- 抓包时间 17:33:39 → 有效期 ≈ **+6.76 小时**（不是 24h）；每个 placer 在同一餐厅**都是 3 条**；
- 这与 `ItemUseDailyNotify` 的 `current=3` 完全吻合：**今天的花其实已经送出去 3 束了，花是送成功了才空的背包。**

注意 `expires_at` 是**秒**级 10 位，而 `mooch_status.next_mooch_at_ms` 是**毫秒** 13 位，别混用。

### 8.5 纠错：花位余量**不在** `restaurant.remaining_capacity`

`restaurant.remaining` / `restaurant.capacity` 是 **`dish_slots.main_slot[].remaining/capacity`**，
是**菜品份量**（本账号实测 2039/2050，好友餐厅 1455/2050），与花位无关；
`GetRestaurantVisitorView` 的 `restaurant` 里**根本没有 `remaining_capacity` 这个字段**。
先前「验收看 `restaurant.remaining_capacity`」的说法是错的。

**正确验收口径**：`itempb.ItemService.Use` 回包的 `used_items` 里有 `6021×1`，
且随后 `social_items` 多出一条该 `placer_gid` 的记录（`instance_id` 递增、`expires_at ≈ now + 6.76h`）。

> 附注：`RestaurantItemUseResult`（`core/src/proto/restaurantpb.proto:370-375`，即 `UseReply.restaurant` = field 101）
> 确实声明了 `remaining_capacity = 4`、`remaining_throw_times = 2`、`social_items = 3`、`trashes = 1`，
> 但**本轮抓包里 `ItemService.Use` 帧数为 0**（两个会话文件都没有），既没法验证它有值、也没法验证它的语义。
> 谁想用它做验收，先补一发真机 `Use` 样本。

### 8.6 `mooch_status`（备查，与送花无关）

`GetRestaurantVisitorView.social.mooch_status` 实测：
`{enabled:true, next_mooch_at_ms:"1798628683326"(19:04:43), block_reason:2, stage_id:2}`，
`can_mooch` 缺省（= false）。`GetRestaurant`（自己的餐厅）里没有这个字段。

---

## 附：本次未能取证的项（避免误引）
| 项 | 原因 |
| --- | --- |
| `GrowthFundPendingGift.gift_id` wire type | 4 个 growth_fund 实例的 `pending_gifts` 全为空，field 12 一次都没出现（见 ③） |
| `ClaimShareReward` 请求/回包 | 该号当天已领过，客户端没发 |
| `GetStudyCandidates` / `DispatchStudy` / `PayStudyTuition` | 会话内无派学、无交学费动作 |
| `HostLearner.payable_tuition` 实例 | `GetHostLearners.learners` 为空 |
| 送花/赠礼 RPC | CloseFriendService 与全量 66 个 service 里都不存在 |
| ~130 帧「无已知类型」 | 多为 `acepb.AntiData`、`ActivityService.Operate` 等 proto 未定义的消息；`GetBagTab` / `GetBag` 已在 ⑧8.0 修好解码（capture-20261230b 里剩 132 帧未命中），不影响上述结论 |
