# 客户端 98 版配置差异报告（雪乡围炉活动）

> 生成日期：2026-12-24 ｜ 对比基线：`core/src/gameConfig`（97 版已对齐，提交 `456fcb83` 时的状态）
> 数据来源：微信 PC 端缓存包 `wx5306c5978fdb76e4/98`（2026-12-24 09:14 落盘）
> 工具：`tools/wxapkg-unpack.js` → `tools/download-game-config.js` → `tools/diff-game-config.js` → `tools/fetch-item-texture.js` / `tools/download-mutant-images.js`
> 解包产物：`.capture/wxapkg-98` ｜ 拉取配置：`.capture/json98`（仅 mainscene，204 张）

---

## 0. 速览

| 项 | 值 |
| --- | --- |
| 解包产物 | `.capture/wxapkg-98`（APP 91 文件 / main 5 / mcboot 14 / cocos-js 3；`internal` 分包索引损坏未解开，160 KB） |
| 拉取的配置 | `.capture/json98`（mainscene 8 张主表 + allconfig 204 张） |
| 有差异的表 | **4 张**：`ItemInfo`、`MutantEffect`、`collections/MutantPublicity`、`collections/CollectionPedestal` |
| 无差异的表 | `Plant`、`Illustrated`、`BuffCfg`、`Goods`、`Land`、`LandLevelNeed`、`RoleLevel`、collections 其余 8 张、`ranch/BigFarmLevel`（`ranch/MC*` 本轮未拉 mcRes，未比对） |
| 新作物 / 新图鉴 | **没有**（雪乡种子礼包开出的腊梅花/款冬花/寒兰，`Plant.json` 与 `ItemInfo` 97 版已有） |
| TSDK | **二进制又变了**（161,013 B，`abcf078d…`），本地 `tsdk-wx.wasm` 仍是 97 版，本轮未换（见 §7） |
| 本地落地 | 已落地，提交 `72aff50d`（见 §6） |

### bundle 版本（98 版）

| bundle | 98 版 | 97 版 |
| --- | --- | --- |
| `mainscene` | `afb62` | `75c03` |
| `mcRes` | `1bc64` | `a679a` |
| `plant` | `a8366` | `36523` |
| `resources` | `6942b` | `b146f` |
| `extraRes` | `158ca` | `51b9d` |
| `delayRes` | `2bfee` | `a833b` |
| `animal` | `d0ba2` | `329a0` |
| `petdog` | `a01d2` | `fedd1` |
| `audio` | `eda8b` | `15c20` |
| `weather` / `commonRes` / `aiHead` | `eb03a` / `f3a73` / `9f787` | 同左 |
| `main` / `mcboot` / `internal` | `a5454` / `483ae` / `8278d` | `9b676` / `9092c` / `8278d` |

---

## 1. 差异总表

| 表 | 旧 → 新 | 新增 / 消失 / 变更 | 性质 |
| --- | --- | --- | --- |
| `ItemInfo.json` | 1388 → 1408 | +20 / 0 / 字段级 | 雪乡围炉活动道具 + 装扮；其余为 schema 补齐（新增 `yjbl_item` 列等） |
| `MutantEffect.json` | 18 → 19 | +1 / 0 / 0 | 新增 id 19「雪乡」变异 |
| `collections/MutantPublicity.json` | 19 → 20 | +1，另有 7 条 `order` 调整 | 新增 mutant_id 19 |
| `collections/CollectionPedestal.json` | 3 → 4 | +1 | 新增展台 610314「雪落琉璃」 |

---

## 2. 雪乡围炉活动（2026-12-24 10:00 ~ 2027-01-10 23:59:59）

### 2.1 活动标识

| 项 | 值 |
| --- | --- |
| 活动 ID | 主活动 `2026122201`（祈愿）、兑换商店 `2026122202`、有福同享 `2026122204` |
| 客户端枚举 | `SNOWVILLAGE_STOVE=211` / `SNOWVILLAGE_STOVE_SHOP=212` / `SNOWVILLAGE_STOVE_SHARE=215` / `EVENT_RANDOM_DROP=216` |
| UI | `SkinLotteryMainUI` 及 Store/Share/Draw/Record 等 19 组 UI prefab（另有 effect/scene），bundle `delayRes` |
| 入口 | `GotoJump` id 130 → `SkinLotteryMainUI`，`activityID=2026122201` |
| 时间 | 活动 2026-12-24 10:00 ~ 2027-01-10 23:59:59；兑换商店额外开放 72 小时（至 2027-01-13 23:59:59） |
| 每日上限 | `ActivityWishParams.daily_wish_limit = 300`，常规池 `group_ids = 1;2;3;4`，特殊池 `special_id = 101`，大奖 `200000` |

### 2.2 玩法规则（`ActivityWishText` 原文要点）

- **祈愿券 1056**：① 花 3 钻石买 1000 金币赠 1 张；② 触发雪乡异变后收获额外 +1（4 品及以上作物）；③ 每日分享商城祈愿券商品（`Mall` 1065「雪乡分享有礼」，2026-12-24 10:00 ~ 2027-01-10 23:59:59），好友点击助力后领 1 张，每日限 1 次；④ 祈愿过程概率额外掉落。永久保留，可带到后续活动。
- **消耗**：单抽 10 券、十抽 100 券；每累计 10 次赠送 1 次特殊祈愿（独立奖池，不扣券、不算十连）。
- **星尘 1055**：祈愿产出，永久保留，用于兑换商店（`activity 2026122202`）兑换装扮与道具；装扮/道具活动期间每人限 1（抽奖与兑换共用名额），稀有种子礼包不限量。
- **有福同享礼包 1059**：每购买 50 张祈愿券得 1 个，单包最多被领 5 次；分享到好友/群后，同一条链接每人限领 1 次、每人每天最多领 3 个礼包，每次随机 1~3 张券；每被领 1 次分享者福气值 +1，按档位领奖；活动结束未用礼包可在仓库出售得 10 点券（`cond_sells: 1002:10`，`sell_cond: 活动结束后:2026122204`）。
- **活动结束**：券、星尘永久保留；有福同享链接失效、余额可出售；达标未领的福气档位奖励自动发背包（满则邮件）。

### 2.3 奖池（`WishPoolItemConfig` / `WishSpecialConfig`）

**常规池**（组 1~4）：

| 组 | 奖品 | 权重 |
| --- | --- | --- |
| 1 | `200000` 雪乡围炉套装 | 1 |
| 2 | `610314` 雪落琉璃展台（199）、`204014` 雪乡盆栽（300） | 499 |
| 3 | `2170` 雪乡头像框、`401014` 雪乡铭牌、`501001` 雪乡信纸（各 300）、`5013` 珍品催化剂（200） | 1100 |
| 4 | `1055` 星尘 ×1 / ×2 / ×3 / ×5 | 4700 / 3000 / 400 / 300 |

**特殊池**（`WishSpecialConfig` id 101 → 组 5/6/7）：套装（10）、雪落琉璃（490）、星尘 ×12/18/38（4300/4700/500）。

### 2.4 新增道具（`ItemInfo` +20）

| 类别 | 道具 |
| --- | --- |
| 活动货币 / 礼包 | `1055` 星尘、`1056` 祈愿券、`1059` 有福同享礼包、`101628` 雪乡种子礼包（开启随机得腊梅花/款冬花/寒兰 ×1） |
| 农场互动道具 | `10024` 雪球（放雪）、`10025` 扫雪 |
| 套装 / 装扮（type 18/40） | `200000` 雪乡围炉（套装）、`201014` 小屋、`202014` 木牌、`203014` 栅栏、`204014` 盆栽、`205014` 狗屋、`206014` 仓库、`207014` 街道、`208014` 围栏、`209003` 梦幻雪乡 |
| 展台 | `610314` 雪落琉璃（type 34，30 级解锁珍藏室后可用） |
| 外观 / 社交 | `2170` 雪乡头像框、`401014` 雪乡铭牌、`501001` 雪乡信纸 |

### 2.5 雪乡变异

| 项 | 值 |
| --- | --- |
| `MutantEffect` id 19 | `effect_name=雪乡`、`actions=2:4`、`activity_id=2026122201`、`tag=活动`、`icon=snowSkin`、`sort=117`、`tips=雪乡围炉活动期间概率触发` |
| 客户端枚举 | `confMutantCategory` 新增 10「雪乡变异」；`confMutantType` 新增 26「雪乡」 |
| `MutantPublicity` | 新增 `{mutant_id:19, rarity:null, public_probability:400, order:1000}` |
| `mutant_probability.json` | 18 个 `group_id` 配置了「雪乡变异」（2001/3001/4001/5001、1002/1003/1004、2002/2003/2004、3002/3003 等） |

---

## 3. 98 版新增的 allconfig 表（14 张）

| 分组 | 表 |
| --- | --- |
| 雪乡围炉活动 | `ActivityWishParams`、`ActivityWishText`、`WishPoolItemConfig`、`WishSpecialConfig`、`WishSceneEffectConfig` |
| 年度报告 | `AnnualReportDiyAvatar`、`AnnualReportDiyAvatarBg`、`AnnualReportItem`、`AnnualReportTerm`、`AnnualReportValue` |
| 皮肤 / 场景 | `SkinSceneUI`、`SkinSetCfg`、`SkinSetBackgroundMusicCfg` |
| 旅行 | `TravelTogetherBubble` |

> 97 版 allconfig 共 239 张（mainscene 190 + mcRes 49）；98 版只拉了 mainscene（204 张 = 190 + 14），所以对比里「消失 49 张 MC*」是 **mcRes 未拉取**，不是官方下架。`ranch/*` 本轮沿用本地 97 对齐版本。

## 4. 变更的 allconfig 表（28 张，节选）

| 表 | 变化 |
| --- | --- |
| `Mall.json` | 新增 1065「雪乡分享有礼」（`1056:1`，12-24 10:00 ~ 01-10 23:59） |
| `GotoJump.json` | 新增 130「雪乡围炉」→ `SkinLotteryMainUI` |
| `AvatarFrame.json` | 新增 2170 雪乡头像框、401014 雪乡铭牌、501001 雪人信纸 |
| `SkinCfg.json` / `SkinAttrCfg.json` / `SkinSetEffectCfg.json` / `EnvSubEnvironmentCfg.json` | 新增雪乡套装 9 件（201014~208014、209003）、雪乡主题效果、黑夜·雪乡属性、雪乡白天/夜晚环境（2003/2004） |
| `ShareDoc.json` | 新增 2019（type 31，activityId 2026122204「这里有祈愿券等你点击领取！」） |
| `CollectionPedestal.json` | 新增 3「雪落琉璃」610314 |
| `MutantPublicity.json` / `mutant_probability.json` | 雪乡变异（见 §2.5） |
| 其余 | `AudioDayNight`、`AudioEffect`、`DogCfg`、`EnvPropCfg`、`GiftMailMap`、`InteractResources`、`InteractResourcesItem`、`ItemUseConfig`、`MsgTemplate`、`Resources`、`Share`、`SkinEnvPlayCfg`、`SkinSetEnterEffectCfg`、`SkinSetPartCfg`、`SpinePlay`、`TravelBase`、`TravelToy` 等常规增量 |

---

## 5. 未收录的可选表

仓库 `core/src/gameConfig` 只维护运行必需的 30 张表；`Wish*` / `ActivityWish*` 等 204 张官方表仍留在 `.capture/json98/allconfig`，做对应活动接入时再按需拷入。

---

## 6. 本地落地记录（2026-12-24）

### 6.1 提交 `72aff50d`

`chore(game-config): 同步 98 版配置与贴图（雪乡围炉活动）`（25 个文件，+5175 / -1529）

| 文件 | 变化 |
| --- | --- |
| `core/src/gameConfig/ItemInfo.json` | 1388 → 1408，整份覆盖 98 版 |
| `core/src/gameConfig/MutantEffect.json` | 18 → 19，整份覆盖 98 版 |
| `core/src/gameConfig/collections/MutantPublicity.json` | 19 → 20，整份覆盖 98 版 |
| `core/src/gameConfig/collections/CollectionPedestal.json` | 3 → 4，整份覆盖 98 版 |
| `seed_images/<id>.png` × 20 | 1055、1056、1059、2170、10024、10025、101628、200000、201014~208014、209003、401014、501001、610314 |
| `mutant/19.png` | 雪乡变异图标 |

贴图全部来自 98 版 `extraRes@158ca`：道具图用 `tools/fetch-item-texture.js --settings .capture/wxapkg-98/APP/src/settings.8127f.json --ids ...`；变异图用 `tools/download-mutant-images.js --input .capture/json98 --source .capture/wxapkg-98/APP --output .capture/mutant98`（id 14 因 `PATH_AMBIGUOUS` 失败，仓库已有旧图，未覆盖）。

### 6.2 验证结果

| 验证 | 结果 |
| --- | --- |
| `tools/diff-game-config.js --new .capture/json98` | **0 张表有差异**（`EventPlants`/`LandLevel`/`ranch/MC*` 为「新目录缺失」跳过） |
| `tools/audit-asset-alignment.js` | `error 0 / warn 2 / info 35` |
| 运行时抽查 | 13 个新道具 `getItemImageById` 全部返回 `seed_images/<id>.png`；`MutantEffect` 加载 19 种，id 19 为「雪乡」（tag 活动、activityId 2026122201） |
| `node --test tests/*.test.js`（core） | 696 项 / **685 过 / 11 失败**（与基线一致，均为历史红点） |
| `node --test tests/*.test.mjs`（web） | 98 项 / **97 过 / 1 失败**（`purchase-count` 历史红点） |

### 6.3 注意事项

1. `MutantEffect` id 19 `tag=活动`，`collections.getMutationCatalog()` 只展示 `tag=无/装扮` 的变异，不会出现在图鉴变异目录（6/8/10/12 等活动变异同样不展示），属既有口径。
2. `ItemInfo` 97→98 字段级变化主要是 `yjbl_item` 列（1388 条补齐为 `null`）与空字段补齐；真正内容变化是新道具 20 条 + 少量 `desc`/图标调整。
3. 新增 3 个农场互动类型：`snowfall`（雪球）、`snowclearing`（扫雪），对应物品 `10024/10025`；核心的互动道具判定（land-analysis / warehouse / friend-interaction-items）尚未按这两个类型专门适配，后续若做雪球/扫雪自动化需单独核对。

---

## 7. TSDK 与 clientVersion

| | 大小 | sha256 |
| --- | --- | --- |
| 98 包内 `APP/tsdk/tsdk.wasm` | 161,013 B | `abcf078d50669831aaf327ec3aa8a581a5e2a053c813747fc5cc1a7a612afc1c` |
| 仓库 `tsdk-wx.wasm`（微信端，97 版） | 161,019 B | `8d7225d9…` |
| 仓库 `tsdk.wasm`（QQ 端） | 161,134 B | `f8c532f8…` |

- 98 版官方又换了一次微信端构建；包内无明文版本号（`TSDK_VERSION` 运行时写入 wasm 再上报）。
- 本轮**未换** TSDK：换二进制必须与 `TSDK_VERSION` / `TSDK_BUILDS` 成对修改，且需登录 + 心跳实测，单独换会 ACE 初始化失败。
- 包内 `game.js` 未出现 `1.18.x` 明文 `clientVersion`（与 97 同理），本地仍是 `1.18.2.25_20261218`。

---

## 8. 祈愿自动化评估前置（抓包清单）

### 8.1 客户端已知协议线索

客户端统一走 `requestOperateActivity(activityId, cmd, param)`（`OperateRequest` 外层带 `id=activityId`、`cmd` 与对应字段）。祈愿相关 Operate cmd：

| cmd | 枚举 | 请求字段 | 说明 |
| --- | --- | --- | --- |
| 106 | `WISH_DO` | `wish_do.count`（单抽 1 / 十连 10） | 祈愿，回包 `WishDoRsp` |
| 107 | `WISH_GET_HISTORY` | 空 | 祈愿记录 `WishGetHistoryRsp.records[]` |
| 108 | `WISH_SET_SKIP_ANIM` | `wish_set_skip_anim.skip_anim` | 跳过动画 |
| 109 | `WISH_SET_SETTLE_SHOWN` | `wish_set_settle_shown.settle_shown` | 结算弹窗已读 |

客户端活动数据模型（`ActivityBodyWishModel`）字段：`total_wish_count`、`daily_wish_count`、`special_progress`、`owned_goods[]`、`skip_anim`、`settle_shown`。

兑换商店（活动 2026122202）走 `shopActivityModel`，有福同享（2026122204）走分享/ARK 链路，两者具体 Operate cmd 与嵌套字段尚未确认。

### 8.2 需要抓的操作（按顺序，尽量同一次会话）

1. 打开活动主界面（拉取活动 2026122201 状态与奖池）。
2. 单抽 1 次 + 十连 1 次（如有特殊祈愿，触发并抽 1 次）。
3. 打开祈愿记录 / 兑换记录（各点一次）。
4. 打开兑换商店（2026122202）并兑换 1 个星尘商品（如条件允许）。
5. 商城购买「雪乡分享有礼」/ 3 钻买 1000 金币的祈愿券商品（各点一次）。
6. 每日分享助力：发起分享 → 好友点击 → 回来领取（至少抓「领取」请求与回包）。
7. 有福同享：生成/分享礼包 → 领取别人的礼包 1 次 → 查看领取日志 → 领取福气值档位奖励（如已有档位）。
8. 触发雪乡变异并收获一块地（看额外祈愿券的掉落通知/背包变化）。

### 8.3 交付与解码

- 交付：HAR 或 WebSocket 帧目录（`.bin`），并标注各步骤的大致时间点；抓包含凭据/Token，先存本地副本，不要提交进仓库。
- 现有解码入口：`pnpm -C core exec node ../tools/decode-latest-protocols.js "<抓包目录>"`，必要时新增 `tools/audit-wish-flow.js` 对照上述流程。
- 需要从抓包确认的字段：外层协议号与 `OperateRequest` 编码、106/107/108/109 回包完整字段（含未知字段）、活动 body 中 `wish` 结构、兑换商店与有福同享的 Operate cmd、分享 ARK 链接参数与每日助力状态字段、雪乡变异收获掉券的触发位置（服务端回包/背包变更通知）。

### 8.4 预评估（抓包后细化为实施方案）

| 候选能力 | 价值 | 风险/成本 | 初步判断 |
| --- | --- | --- | --- |
| 活动状态只读查询（券/星尘/奖池/记录） | 中 | 低 | 可先做 |
| 福气值档位奖励领取 | 中 | 低 | 有达标项则可自动，需确认协议 |
| 领取有福同享礼包（每天 3 次） | 中 | 中 | 依赖好友分享/ARK 链接池，实现成本较高 |
| 每日分享助力领 1 券 | 中 | 中 | 需好友助力，单账号只能完成分享与查询 |
| 雪乡变异收获额外券 | 低（被动） | 无 | 正常收菜即获得；可评估是否活动期间优先种 4 品以上作物（暂不改变策略） |
| 自动购券（3 钻 → 1000 金币 + 1 券） | 中 | 高（消耗钻石） | 需明确开关 + 限额 |
| 自动祈愿 / 十连 | 中 | 高（消耗券、产出不可逆） | 不建议默认开启，必须显式配置与上限 |

---

## 9. 复现命令

```bash
# 1) 解包 98 版缓存（PC 微信用过小游戏后）
node tools/wxapkg-unpack.js --appid wx5306c5978fdb76e4 \
  --in "C:/Users/Administrator/AppData/Roaming/Tencent/xwechat/radium/users/<hash>/applet/packages/wx5306c5978fdb76e4/98" \
  --out .capture/wxapkg-98

# 2) 按 98 版 settings 拉 mainscene 配置
node tools/download-game-config.js --source .capture/wxapkg-98/APP --output .capture/json98

# 3) 对比
node tools/diff-game-config.js --new .capture/json98
node tools/diff-game-config.js --new .capture/json98 --only ItemInfo,MutantEffect --full

# 4) 补新图
node tools/fetch-item-texture.js \
  --ids 1055,1056,1059,2170,10024,10025,101628,200000,201014,202014,203014,204014,205014,206014,207014,208014,209003,401014,501001,610314 \
  --settings .capture/wxapkg-98/APP/src/settings.8127f.json
node tools/download-mutant-images.js --input .capture/json98 --source .capture/wxapkg-98/APP --output .capture/mutant98

# 5) 体检
node tools/audit-asset-alignment.js
```
