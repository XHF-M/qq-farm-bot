# 2026-12-31 Reqable 真机抓包解析（F-64：好友送花 / 小兔子 / 周亲密度额度）

抓包来源：`C:/Users/Administrator/AppData/Roaming/Reqable/capture`（**原文件不入库**）。
用户触发场景（2026-12-31 09:11 报「我已抓包 给好友送花」）：在好友餐厅摆装饰花 + 给好友用小兔子。

| 项 | 值 |
| --- | --- |
| 连接数 / 帧数 | 14 个 `-websocket.reqable` 文件 / **2024 帧** |
| 抓包窗口 | 2026-12-31 09:09:04 – 09:10 前后（按文件名里的连接建立时刻，见下） |
| gate / event / decrypt 失败 | 147 帧（非 gate 帧，`failed.json`） |
| 类型未命中 | 199 帧（`FriendService.GetBriefInfo` / `MsgBoardService.GetMsgBoardProfile` 等，proto 里无对应 message） |

本目录产物：

| 文件 | 内容 |
| --- | --- |
| `evidence.jsonl` | 本文引用的 **54 帧**（`VisitService.Enter/EnterScene/Leave/LeaveScene`、`ItemService.Use`、`CheckIntimacyWeeklyLimit`、`CloseFriendIntimacyChangeNotify`、`FarmSocialEventsNotify`），已打码。超 2KB 的场景快照只留摘要（`decodedDropped`） |
| `rpc-index.txt` | 全量 2024 帧的 RPC 频次索引 |
| `frames.jsonl` | 全量解码结果（≈3MB，`tools/decode-reqable-capture.mjs` 可随时重生成，**不入库**） |
| `failed.json` | 147 帧 gate/解密失败明细（帧头不齐或非 gamepb 负载） |

复现：

```bash
export PATH="/c/Users/Administrator/.omo/codegraph/node.exe"   # 或任意 node ≥ 22
node tools/decode-reqable-capture.mjs \
  --dir "C:/Users/Administrator/AppData/Roaming/Reqable/capture" \
  --out tools/capture-20261231
node tools/extract-capture-evidence.mjs \
  --frames tools/capture-20261231/frames.jsonl \
  --out tools/capture-20261231/evidence.jsonl \
  --match 'CheckIntimacyWeeklyLimit|ItemService\.Use|CloseFriendIntimacyChangeNotify|FarmSocialEventsNotify|VisitService\.(Enter|Leave|EnterScene|LeaveScene)$'
```

打码范围与上一份（`tools/capture-20261230/README.md`）一致：gid / qq_group_id / 昵称 / 头像 URL / openid
一律掩码（`122****83`），`scene_ext_data` / `device_id` / `share_key` 整段替换为 `<redacted NB>`。

时间口径：文件名前缀是连接建立时刻的**微秒**时间戳（`1798679383562604` → 2026-12-31 09:09:43 Asia/Shanghai）。
帧头 6B 是会话内相对时钟，本文只用文件前缀 + 帧序号表达先后。

---

## ① 好友餐厅摆装饰花（6021「大麦」）：三帧链路 + 回包逐字段

文件 `1798679383562604-214-1-websocket.reqable`（09:09:43 起）：

```
[161] REQ  VisitService.EnterScene  {host_gid, global_scene_id: 3, reason: 2}
[173] REQ  CloseFriendService.CheckIntimacyWeeklyLimit  {gid, item_id: 6021}
[174] RESP CloseFriendService.CheckIntimacyWeeklyLimit  {uid, period_start, period_end, flag:"1"}   ← 没有 remaining
[190] REQ  CloseFriendService.CheckIntimacyWeeklyLimit  {gid, item_id: 6021}                        ← 客户端连查两次
[191] RESP CloseFriendService.CheckIntimacyWeeklyLimit  {uid, period_start, period_end, flag:"1"}
[192] REQ  ItemService.Use  {item:{id:"6021", count:"1"}, target:{host_gid, use_config_id:"602106"}}
[196] RESP ItemService.Use
[216] REQ  VisitService.LeaveScene  {host_gid, global_scene_id: 3}
[223] RESP VisitService.LeaveScene  （空体）
```

`UseReply`（[196]，逐字段原样）：

```jsonc
{
  "used_items": [{ "mutant_types": [], "id": "6021", "count": "1" }],
  "items": [{ "mutant_types": [], "id": "1104", "count": "30" }],   // 1104 = 餐厅经验（见 ③ 旁证）
  "compensated_items": [],
  "restaurant": {
    "trashes": [],
    "social_items": [{
      "instance_id": "41", "item_id": "6021",
      "placer_gid": "124****40",            // 摆放者 = 自己
      "expires_at": "1798765810",           // 2027-01-01 09:10:10，≈ 摆放时刻 + 24.01h
      "use_config_id": "602106",
      "x": "18", "y": "18",
      "placer_avatar_url": "https://thirdwx.qlogo.cn/mmo…(166B)"
    }]
  }
}
```

要点：

- **`use_config_id` 必须带**，且与 `core/src/config/restaurant-automation.ts:63` 的映射一致（`6021 → 602106`，
  另两色 `6022 → 602206`、`6023 → 602306`）。这与小兔子 6011 的 `use_config_id: "0"` 是两种不同玩法。
- 回包**没有** `social_reward`，也**没有**任何亲密度变化推送（见 ③）。
- `restaurant.social_items` 是「摆上了」的直接证据；`expires_at` 该束装饰的到期时刻。

---

## ② 小兔子 6011：农场级互动道具，不需要停在目标好友的场景里

文件 `1798679351073922-196-1-websocket.reqable`（09:09:11 起）：

```
[128] REQ  CheckIntimacyWeeklyLimit  {gid: 122****83, item_id: 6011}
[129] RESP CheckIntimacyWeeklyLimit  {uid, remaining:"18", period_start:"1798387200", period_end:"1798992000", flag:"1"}
[130] REQ  ItemService.Use  {item:{id:"6011", count:"1", uid:"11160"}, target:{host_gid: 122****83, use_config_id:"0"}}
[132] NOTIFY CloseFriendIntimacyChangeNotify  {uid, intimacy_gained:"1322", weekly_gained:"10", item_id:"6011", item_count:"1", weekly_remaining:"8"}
[133] RESP ItemService.Use
[136] NOTIFY FarmSocialEventsNotify  {social_events:[{item_id:"6011", visitor_gid:"124****40", timestamp:"1798679366", expire_time:"1798938566"}], host_gid:"122****83"}
```

`UseReply`（[133]）：

```jsonc
{
  "used_items": [{ "mutant_types": [], "id": "6011", "count": "1", "uid": "11160" }],
  "items": [],
  "compensated_items": [],
  "social_reward": { "items": [{ "mutant_types": [], "id": "1101", "count": "30" }], "item_id": "6011" }
}
```

要点：

- 6011 的奖励走 `social_reward`（+30 种植经验，`1101`），装饰花走 `items`（+30 餐厅经验，`1104`），
  **两条互不重叠**，可以据此在回包里区分「互动道具」与「装饰花」。
- 6011 的 `item.uid` = 背包实例 id（`11160`），有 uid；装饰花没有 uid。
  `core/src/services/restaurant/auto-social.ts:183-186` 的「先带 uid、失败再不带」候选顺序与之吻合。
- **亲密度推送先到（[132]），`UseReply` 后到（[133]）**：判定送没送成不能只看推送顺序。
- 这一帧的 `Enter/Leave`（[101]/[113]）用的 host 是 `128****17`，而 Use 的 `target.host_gid` 是 `122****83`
  —— 两者不是同一个人。所以 6011 的 `Use` **不要求「处于该好友场景内」**；需要进场景的是装饰花（餐厅，`global_scene_id:3`）。
- **农场侧另有 `FarmSocialEventsNotify`**（[136]）：`visitor_gid` = 摆放者（这里 `124****40` 是自己），
  `host_gid` = 农场主，`expire_time − timestamp = 259200s = 72h`。也就是说小兔子在别人农场挂 **3 天**，
  而装饰花在餐厅挂 **24 小时**（① 的 `expires_at`）——两者有效期不是一个数。
- 反方向也抓到了：`214:72` 是**别人**（`122****83`）在我（`124****40`）农场放了 6011，
  `214:75` 随之推 `CloseFriendIntimacyChangeNotify`。同一对好友、同一道具，`196:132` 那次还带
  `weekly_remaining:"8"`，这次**整条没有 `weekly_remaining`** —— 8 被这发用光后归零，proto3 不序列化零值。
  这条是「缺字段 = 0」的直接对照，不是孤儿帧。

---

## ③ `CheckIntimacyWeeklyLimit`：`remaining` 只在「该道具有周亲密度额度」时出现

本抓包一共 3 次调用，差异就是本条的全部结论：

| 帧 | `item_id` | 回包 | `remaining` |
| --- | --- | --- | --- |
| `196:129` | `6011`（小兔子） | `{uid, remaining:"18", period_start:"1798387200", period_end:"1798992000", flag:"1"}` | **有**，18 |
| `214:174` | `6021`（装饰花） | `{uid, period_start:"1798387200", period_end:"1798992000", flag:"1"}` | **无** |
| `214:191` | `6021`（装饰花） | 同上 | **无** |

周期：`period_start=1798387200` = **2026-12-28 00:00**（周一），`period_end=1798992000` = **2027-01-04 00:00**（下周一）
→ 周额度按**自然周（周一起）**重置，不是滚动 7 天。

额度语义（6011）：同一批抓包里 `196:129` 返 `remaining=18`，随后这发用掉后 `196:132` 的推送写
`weekly_remaining:"8"`（18 − 10 = 8，`weekly_gained=10`）；再到 `214:75` 的推送 `weekly_gained:"8"`
且**整条没有 `weekly_remaining` 字段** —— 8 − 8 = 0，proto3 不序列化零值，所以**缺字段 = 0**。

> 反过来说：**「回包里没有 `remaining`」在 proto3 下有两种含义**（本道具没有该维度 / 该维度已归零）。
> 单看字段无法区分，必须按 `item_id` 分类（见 ④ 与给 F-65 的口径）。

旁证 `1104`：`CleanTrash` 的回包 `rewards` 也是 `{id:"1104",count:"5"}` 反复出现（`196:222`），
配合 `ItemInfo.json` 里 1101 种植经验 / 1102 牧场经验 / 1103 探险经验 的同族命名，判定 1104 = 餐厅经验。
（`ItemInfo.json` **没有** 1104 / 6021 / 6022 / 6023 条目，所以花名来自 `restaurant-automation.ts` 的硬编码表。）

---

## ④ 定论：餐厅装饰花（6021/6022/6023）没有周亲密度限额，走的是**日限**

三条独立证据：

1. **不产生亲密度**：全抓包 2024 帧里 `CloseFriendIntimacyChangeNotify` 只出现 **2 次，`item_id` 全是 6011**。
   装饰花 `Use` 前后（`214:192` → `216`）没有任何亲密度推送。
2. **额度字段不填**：同一时刻看，6011 的回包填 `remaining`，6021 的回包不填（③ 表格）。若装饰花真有周额度，
   客户端没必要在同一次摆放前连查两次却拿不到数字。
3. **它自己的限额在别的分组**：`ItemUseDailyNotify` 里 `type=602106` 的条目
   `{"item_ids":["602106","602206","602306"],"limit":"100"}` —— 三色花**共享一个每日 100 次**的计数。
   摆设前（`214:13`/`214:74`）没有 `current`（= 0），摆完（`214:193`）立刻变成 `current:"1"`。
   计数键是 `use_config_id`（`602106`），不是道具 id。

所以「送不出去」的原因集合里**不含**「本周亲密度已满」：

| 真实拦截条件 | 证据 |
| --- | --- |
| 背包里没有 6021/6022/6023 | `ItemService.Use` 前的背包快照 |
| 每日 100 次用尽（三色共享） | `ItemUseDailyNotify[602106].current >= limit` |
| 不是好友 / 对方餐厅未创建 | `EnterScene` 报错（`1054003` / `1000020` 等） |
| 花位满 / 重复限制 | 未见相应错误样本，仍待抓包 |

---

## ⑤ 对既有文档的两处修正

1. **`expires_at` 不是固定 +6.7 小时**。本抓包 6021 的 `expires_at=1798765810`，相对摆放时刻是 **+24.01h**。
   旧注释那条「≈ 摆放时刻 +6.7 小时」只在 2026-12-30 那批样本上成立，不能当常量用，更不能拿它算花位释放时间。
   已按本节改准（F-66，`core/src/services/restaurant/auto-social.ts:25`）。
2. **日限是 `limit:"100"` 不是 1000**。本抓包 4 个连接里的 `type=602106` 条目全是 100
   （`28:8`、`116:7`、`127:8`、`214:13`）。旧注释里的 `limit:"1000"` 是笔误，
   已按本节改准（F-66，`core/src/services/restaurant/auto-social.ts:37`），并写明三色共享每日 100 次。

---

## ⑥ 给 F-65 的口径提醒（`remaining` 缺失不能一律当 0）

> 状态：F-65 已修（`e3b3be46`，三态门 `limited`/`unlimited`/`unknown`），本节保留作证据记录。

`core/src/services/close-friend.ts:450` 现在把 `reply.remaining` 经 `num()`（`:136-139`，`toNum(undefined)=0`）
压成数字，于是**装饰花查额度永远得 0** → `auto-social.ts` 的 `remaining <= 0` 分支把它判成「本周已满」并跳过。
本抓包给出的正确口径是：

- `item_id` 属于**装饰花**（`6021/6022/6023`，限额在 `use_config_id` 日限组 602106/602206/602306）→ 回包本来就没有
  `remaining`，应视为**该道具不受周亲密度约束**（`hasRemaining:false`），送花流程不要读这个字段；
- `item_id` 属于**农场互动道具**（`6011` 等，会产生亲密度）→ 回包有 `remaining` 时按数字用；
  **回包里没有 `remaining` 时是「已归零」**（`214:75` 那一帧就是 0 被 proto3 省略）。

也就是说：**「缺字段」的解释必须按道具类别分支**，不能只看字段在不在。

---

## ⑦ 未解与待补

- 花位上限（同一 placer 在同一餐厅是否恒为 3 束）本抓包只有 1 条 `social_items`，无法复验；
  `auto-social.ts:24` 的「恒 3 条」口径仍缺证据。
- `weekly_gained` 与 `intimacy_gained` 的关系没弄清：`196:132` 是 `intimacy_gained=1322 / weekly_gained=10`，
  `214:75` 是 `1330 / 8`。前者远大于周额度增量，怀疑 `intimacy_gained` 里还含非每周口径的加成，待专项抓包。
- `failed.json` 里 147 帧集中在非 gate 负载（会话建立前的二进制握手段），继续按「非 gate 帧」处理。
