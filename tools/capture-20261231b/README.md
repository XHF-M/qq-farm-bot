# 2026-12-31 Reqable 真机抓包解析·第二批（F-69：偷师 / RestaurantStudyService）

抓包来源：`C:/Users/Administrator/AppData/Roaming/Reqable/capture`（**原文件不入库**）。
用户触发场景（2026-12-31 10:19 报「F38，我应该在真机里有偷师的操作，你看下抓包有没有」）：把本机所有连接打包导出。

| 项 | 值 |
| --- | --- |
| 连接数 / 帧数 | 21 个 `-websocket.reqable` 文件 / **2386 帧** |
| 抓包窗口 | 2026-12-24 10:01:41 – 2026-12-31 10:15:48（5 段会话，见下） |
| gate / event / decrypt 失败 | 211 帧（`failed.json`，多数是 12-24 与 12-31 10:15 的短连接） |
| 类型未命中 | 238 帧（proto 里无对应 message，`typeKnown=false`） |

本目录产物：

| 文件 | 内容 |
| --- | --- |
| `evidence.jsonl` | 本文引用的 **30 帧**（`RestaurantStudyService.GetStudyDispatches` 8 对、`GetHostLearners` 6 对、`RecallStudy` 1 对），已打码 |
| `rpc-index.txt` | 全量 2386 帧的 RPC 频次索引 |
| `frames.jsonl` | 全量解码结果（≈3.4MB，可由 `decode-reqable-capture.mjs` 重生成，**不入库**） |
| `failed.json` | 211 帧 gate/解密失败明细 |

复现：

```bash
export PATH="/c/Users/Administrator/.omo/codegraph/node.exe:$PATH"   # 或任意 node ≥ 22
node tools/decode-reqable-capture.mjs \
  --dir "C:/Users/Administrator/AppData/Roaming/Reqable/capture" \
  --out tools/capture-20261231b
node tools/extract-capture-evidence.mjs \
  --frames tools/capture-20261231b/frames.jsonl \
  --out tools/capture-20261231b/evidence.jsonl \
  --match 'RestaurantStudyService\.(GetStudyDispatches|GetHostLearners|RecallStudy)$'
```

打码规则同前两份：gid / 昵称 / 头像 URL 一律掩码。解码器只对**长度 ≥ 6 的 gid** 打码
（`decode-reqable-capture.mjs:41` `maskGid`），所以 5 位短 gid `27770` / `21393` 原样保留——
它们正是 `host_type=1` 的 NPC 宿主（见 §②），玩家好友 gid 都是 `100****56` / `101****10` / `128****17` 这种掩码形态。
昵称 `п****` / `h*`，头像 URL 截成 `https://thirdwx.qlogo.cn/mmo…(154B)`。

时间口径：文件名前缀是连接建立时刻的**微秒**时间戳（`1798683334773425` → 2026-12-31 10:15:34 Asia/Shanghai）。
本文的 `214:178` 这种写法 = 文件 `1798679351073922-214-1-websocket.reqable` 的第 178 帧。

抓包会话时间线（按文件前缀）：

| 文件前缀 | 连接建立（+08） | 帧数 | 内容 |
| --- | --- | --- | --- |
| `1798077715656089` 等 4 个 | 12-24 10:01–10:12 | 439 | 旧会话，无偷师帧 |
| `1798610365741264` | 12-30 13:59:25 | 559 | **dispatch 37 待结算 → RecallStudy** |
| `1798623204624179` / `1798623219401694` | 12-30 17:33:24 / 17:33:39 | 381 | 37 已结算；HostLearners 有 1 人 |
| `1798679351073922` / `1798679383562604` | 12-31 09:09:11 / 09:09:43 | 620 | 45 在学（376/1800）；HostLearners 有 1 人 |
| `1798683334773425` | 12-31 10:15:34 | 154 | 47 在学（523→537→560）；45 已召回结算 |

---

## ① 总览：偷师只抓到 3 个 RPC，**发起偷师 / 召回(45) / 交学费 都在缺口里**

全 2386 帧里 `RestaurantStudyService` 只有 30 帧：

| RPC | 对数 | 帧 |
| --- | --- | --- |
| `GetStudyDispatches` | 8 对 | `210/213`、`269/270`（12-30 13:59）、`125/130`、`186/187`（12-30 17:33）、`173/178`（12-31 09:09）、`14/32`、`106/107`、`152/153`（12-31 10:15） |
| `GetHostLearners` | 6 对 | `211/218`、`126/131`、`168/175`、`174/179`、`109/118`、`222/229` |
| `RecallStudy` | 1 对 | `285/286`（12-30 13:59，dispatch 37） |

**`DispatchStudy` / `GetStudyCandidates` / `PayStudyTuition` 在四批抓包里一帧都没有**
（12-30 那份、12-31 那份、本批都 0 命中；本批 2386 帧逐帧搜过）。

### 缺口在哪：用 `start_at` 反推，发起动作全落在没抓包的时段

| dispatch | 事件 | 时刻（+08） | 有没有抓到请求帧 |
| --- | --- | --- | --- |
| 37 | 发起 `DispatchStudy` | 12-30 11:16:38（`start_at`） | 无——12-30 第一段连接 13:59 才开 |
| 37 | `RecallStudy` | 12-30 13:59（`28:285`） | **有**（唯一一对） |
| 38–44 | 发起 | 12-30 15:06 – 12-31 07:58 | 无——12-30 17:33 之后到 12-31 09:09 之前没有连接 |
| 45 | 发起 | 12-31 09:03:14 | 无——早于 12-31 第一段连接 09:09:04 |
| 45 | 召回（`end_reason=3`） | ≈ 09:26:18（`start_at + learned_sec 1384`） | 无——09:09 那段连接到 10:15:06 之前是断档 |
| 46 | 发起 | 12-31 09:26:43（`1798680403000`） | 无——同上断档 |
| 47 | 发起 | 12-31 10:06:53（`1798682813000`） | 无——早于 10:15:06 那段连接 |

**结论**：用户「发起偷师」的操作是在**没被抓包的客户端（手机）**上点的，本机 Reqable 只录到轮询与查询。
`DispatchStudy` / `GetStudyCandidates` / `PayStudyTuition` 的请求/回包字段仍只能按 proto 保留，**不能说偷师协议已实测**。
要补：下次直接在抓包的客户端上点一次派学、一次召回、一次交学费。

---

## ② `GetStudyDispatches`：31 条 dispatch 的字段语义（8 个快照合并）

REQ 全部空体（`bytes=0`）。8 个回包合并后共 **31 条** distinct dispatch（`dispatch_id` 17..47），
每次回包最多 21 条、窗口随新记录滑动（`17..37` → `21..40` → `25..45` → `27..47`）。
`has_red_dot` 只在 12-30 13:59 那两次为 `true`（当时存在 state=2 的 37），37 结算后消失。

分布：

- `state`：`1`(LEARNING) ×1（47）、`3`(SETTLED) ×30；`2`(DONE) 只出现在 12-30 13:59 快照里的 37
- `end_reason`：`2`(PROFICIENCY_FULL) ×27、`3`(RECALLED) ×1（45）、`5`(EVICTED) ×2（18、36）、缺省 ×1（47）
- `host_type`：`1` ×19（host_gid 全是 5 位 NPC `27770`/`21393`）、缺省 ×12（host_gid 是掩码好友 `100****56`/`101****10`）→ `host_type=1` 是 NPC 宿主
- `tuition`：31 条里**一次都没出现**（字段 13）

### 字段语义（逐条实测，不是照抄 proto 注释）

1. **`plan_study_sec == 360 × expected_proficiency`**：31/31 条成立（360/1、720/2、1080/3、1440/4、1800/5）。每点熟练度 = 360 秒。
2. **`pending_proficiency == floor(learned_sec / 360)`**（进行中/待结算）：
   - 47：`learned_sec=560` → `pending=1`（560/360=1.55）
   - 45 @09:09：`learned_sec=376` → `pending=1`
   - 37 @13:59：`learned_sec=1440` → `pending=4`
3. **`recall_ready_at == start_at + 30000`**（30 秒）：31/31 条成立，无例外。
4. **`protection_end_at − start_at` 不是常量**：实测三种值 300000(5min) / 360000(6min) / 600000(10min)。
   - 12-29：300s×11、360s×2、600s×2
   - 12-30：360s×2、600s×9
   - 12-31：600s×5
   即「10 分钟保护期」只对 12-30 起的大部分记录成立；与 `expected_proficiency` / `host_type` / 宿主都看不出对应关系，
   像是服务端配置调整，**没有证据定因**。结论：**别把 600s 当常量**，直接用字段值（和 `expires_at` +24.01h 那次是同一个教训）。
5. **`learned_sec` ≈ 墙钟经过秒数**：47 于 10:06:53 开始，10:15:34 打开的那条连接里三次快照（`287:32`/`287:107`/`287:153`）
   读到 523 → 537 → 560（连接建立 10:15:34 距 start 521s，与 523 只差 2s；同一连接内继续涨）。
6. **`end_reason` 三种实测语义**：
   - `2` = 学满结算（27 条）：`learned_sec == plan_study_sec` 且 `gained == expected`（如 44：1800/1800，5/5）
   - `3` = 主动召回（45）：`learned_sec=1384` < `plan=1800`，`gained=3` < `expected=5`；`floor(1384/360)=3` 与 `gained` 一致
   - `5` = 被清退（18、36）：两条都 `learned_sec == plan_study_sec` 且 `gained == expected`（1080/1080，3/3）——
     即**学满之后被清退，熟练度仍全量落账**，不是「清退就没收」
   - 与 `web/src/components/restaurant/RestaurantPanel.vue:623-635` 的 `studyEndReasonText` 映射一致
     （1 到期未召回 / 2 熟练度学满 / 3 已召回 / 4 菜系变更 / 5 被清退 / 6 研发完成 / 7 主动放弃 / 8 被曝光）。
7. **state=2 → state=3 的结算链**（37 全链路，本批 + 12-30 同一对帧）：
   - `28:213`：37 `state=2`、`learned=1440/1440`、`pending=4`、无 `gained`、无 `end_reason`
   - `28:285` REQ `{dispatch_id:"37"}` → `28:286` RESP `{end_reason:2, learned_sec:"1440", gain_result:{gained_proficiency:"4", total_proficiency:"4", proficiency_full:true}}`
   - 之后快照（`116:130`）37 `state=3`、`gained=4`、`end_reason=2`、`pending` 消失
   - 即「待结算」= `state=2 + pending_proficiency>0 + 无 gained`；结算后 pending 清零、gained 落账。

---

## ③ `RecallStudy`

唯一一对：

```
28:285 REQ  {"dispatch_id":"37"}
28:286 RESP {"end_reason":2,"learned_sec":"1440",
             "gain_result":{"gained_proficiency":"4","total_proficiency":"4","proficiency_full":true}}
```

- 45 的召回（`end_reason=3`，learned 1384）**没有抓到帧**——那次是在断档期（≈09:26:18）由另一客户端点的。
- `PayStudyTuition` 四批抓包 0 帧，语义仍只能按 proto 保留（`cost` + `gain_result` + `abandoned_proficiency`）。

---

## ④ `GetHostLearners`：`payable_tuition` 首次有实例（12-30 说「无实例」→ 本批补上）

6 个回包：

| 帧 | 内容 |
| --- | --- |
| `28:218` | `{"learners":[],"daily_tuition_cap":{"mutant_types":[],"id":"1034","count":"20000"}}` |
| `116:131`、`127:175` | 1 个 learner：profile `gid:"101****10"` `name:"п****"` `source:2`；`dispatch_id:"1"`、`dish_id:"1903004"`、`learned_sec:"1200"`/`plan:"1200"`、`protection_end_at:"1798617078000"`、`expected:3`/`pending:3`；`payable_tuition {id:"1034", count:"1000"}`；`daily_tuition_cap 20000` |
| `196:179`、`214:118`、`214:229` | 1 个 learner：profile `gid:"128****17"` `name:"h*"`；`dispatch_id:"1"`、`dish_id:"1903003"`、`learned_sec:"720"`/`plan:"720"`、`protection_end_at:"1798624823000"`、`expected:2`/`pending:2`；`payable_tuition {id:"1034", count:"600"}`；`daily_tuition_cap 20000` |

- `daily_tuition_earned` 在 6 个回包里都没出现（零值省略）。
- `HostLearner.dispatch_id` 恒为 `"1"`，**和我自己的 dispatch 编号不是同一套**，不能拿来 join。
- `payable_tuition` 是「别人在我家学、我该收的钱」（货币 1034，1000 / 600），和 `GetStudyDispatches` 里
  「我该交的学费」（`tuition` 字段本批 0 实例）是两回事——与 12-30 README §② 的口径一致。
- `learned==plan` 且 `pending==expected` 的 learner 仍留在 `learners` 里，说明「学满未结算」期间宿主还能看到。

---

## ⑤ 与既有文档 / 代码的对齐

| 旧口径（出处） | 本批结论 |
| --- | --- |
| 12-30 README §②「`GetHostLearners` 空、`payable_tuition` 无实例」 | 本批出现 2 个实例（1000 / 600），已补进 §④ |
| 12-30 README §②「state=2 带 pending 无 gained；state=3 反之」 | 8 个快照复现，成立 |
| 12-30 README §②「结算动作是 RecallStudy，不是 PayStudyTuition」 | 本批仍只有 37 这一对（同一对帧），无新样本；`PayStudyTuition` 依旧 0 帧 |
| 12-30 README §②「`end_reason=2` 且 gain 全量到账」 | 成立；另补 `end_reason=3`（部分到账 `floor(learned/360)`）、`end_reason=5`（学满后被清退仍全量到账） |
| 12-30 README §② 没写 `protection_end_at` 与 `recall_ready_at` 的差值 | 本批量化：`recall_ready_at = start+30s`（恒成立）；`protection_end_at` 差值有 300/360/600s 三种，**非常量** |
| 旧简报/口头「保护期 = start+600s」 | 只对 12-30 起的大部分记录成立，12-29 多数是 300s；以字段值为准 |
| `web/src/components/restaurant/RestaurantPanel.vue:623-635` 文案映射 | 与 `end_reason` 实测值一致 |
| `core/src/services/restaurant/index.ts:2090-2121`（`endReason` / `isStudyDispatchFinished`） | 与「`end_reason>0` 即结束」一致；本批 18/36（5）、45（3）、27 条（2）都带 `end_reason` |
| `core/src/services/restaurant/index.ts:2179-2197`（`studyTuitionDue`：`pendingProficiency>0` 且 `!canRecall`） | 与「state=2 才 pending>0」一致；47 进行中 pending=1 但 `canRecall` 已到点（30s）→ 不会被当待交学费 |
| `core/src/services/restaurant/index.ts:2200-2227`（`hostLearnerDto.payableTuition`） | 本批首次有实例，字段名/结构对得上（`itemDto(payable_tuition)` → 1034:1000 / 1034:600） |

## ⑥ 未解与待补

- `DispatchStudy` / `GetStudyCandidates` / `PayStudyTuition`：四批抓包 0 帧；缺口见 §①，需在抓包客户端上实操一次。
- dispatch 45 的召回帧（`end_reason=3`）没抓到。
- `protection_end_at` 差值 300/360/600s 的成因无证据；`daily_tuition_earned` 无实例；`tuition` 字段无实例。
- 47 的 `learned_sec` 到 10:15 仍在涨（560/720），结算形态未观测到。
