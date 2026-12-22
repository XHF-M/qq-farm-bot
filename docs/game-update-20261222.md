# 客户端 97 版配置差异报告

> 生成日期：2026-12-22 ｜ 对比基线：`core/src/gameConfig`（工作区当前状态，含未提交改动）
> 数据来源：微信 PC 端缓存包 `wx5306c5978fdb76e4/97`（本地打开小游戏后落盘）
> 工具：`tools/wxapkg-unpack.js` → `tools/download-game-config.js` → `tools/diff-game-config.js`

---

## 0. 速览

| 项 | 值 |
| --- | --- |
| 解包产物 | `C:/tmp/wx97`（APP 91 文件 / main 5 / mcboot 14 / cocos-js 3） |
| 拉取的配置 | `C:/tmp/json97`（mainscene 8 表 + allconfig 190 张，合并 mcRes 49 张 → allconfig 239 张） |
| 有差异的表 | **9 张**（共 30 张参与对比） |
| 无差异的表 | `Plant`、`Illustrated`、`RoleLevel`、`Land`、`LandLevelNeed`、collections 其余 9 张、ranch 其余 6 张 |
| 新作物 / 新图鉴 | **没有** |
| TSDK | **二进制变了**，需单独处理（见 §2） |

### bundle 版本（97 版）

| bundle | 97 版 | 89 版（上次记录） |
| --- | --- | --- |
| `mainscene` | `75c03` | `f7b25` |
| `plant` | `36523` | `d60b9` |
| `mcRes` | `a679a` | `c3770` |
| `resources` | `b146f` | `50e0e` |

其余：`main 9b676`、`mcboot 9092c`、`internal 8278d`、`animal 329a0`、`weather eb03a`、`petdog fedd1`、`extraRes 51b9d`、`commonRes f3a73`、`delayRes a833b`、`aiHead 9f787`、`audio 15c20`。

---

## 1. 差异总表

| 表 | 旧 → 新 | 新增 / 消失 / 变更 | 性质 |
| --- | --- | --- | --- |
| `ItemInfo.json` | 1308 → 1388 | +90 / -10 / 707 | 牧场动物 + 联名礼包为主，707 处「变更」绝大多数是字段补齐 |
| `BuffCfg.json` | 57 → 87 | +36 / -6 / 0 | 新增牧场变异图鉴属性、藏品属性；上期活动加成下架 |
| `ranch/BigFarmLevel.json` | 65 → 90 | +25 / 0 / 0 | 大农场等级上限 65 → 90 |
| `Goods.json` | 204 → 212 | +8 / 0 / 8 | 新增牧场动物商品；旅行商店门槛上调 |
| `ranch/MCItemInfo.json` | 1388 → 1388 | 0 / 0 / 6 | 官方改名纠错（6 条） |
| `ranch/MCAnimalConfig.json` | 36 → 36 | 0 / 0 / 2 | 与上表对应 |
| `ranch/MCTask.json` | 546 → 546 | 0 / 0 / 1 | 任务 id 300058 条件整体替换 |
| `MutantEffect.json` | 18 → 18 | 0 / 0 / 1 | 奶茶变异 `sort` 1 → 10 |
| `collections/CollectionParams.json` | 3 → 3 | 0 / 0 / 1 | 图鉴规则图高度 1065 → 1240 |

`EventPlants`、`LandLevel` 仍显示「新目录缺失」（CDN 已不下发），属正常，保留仓库旧文件。

---

## 2. TSDK

| | 大小 | sha256 |
| --- | --- | --- |
| 97 版包内 `tsdk.wasm` | 161,019 B | `8d7225d9b66fdd46287ff033f21e07ce3f7c7b41b72c71d0c23321548e204d92` |
| 仓库 `tsdk.wasm`（QQ 端） | 161,084 B | `01a47de9…` |
| 仓库 `tsdk-wx.wasm`（微信端） | 160,875 B | `a7bedecd…` |

- 三个哈希互不相同，官方又换了构建。
- 包内 `settings.*.json` 与 `tsdk.wasm` 均**没有明文版本号**（`TSDK_VERSION` 是代码运行时 `writeCString` 写入 wasm 再上报的），具体 build 号需从官方更新公告或 ACE 初始化日志确认。
- 落地时必须「二进制 + `TSDK_VERSION` + `TSDK_BUILDS`」同批修改，单独改一项会导致 ACE 初始化失败。

---

## 3. ItemInfo（1308 → 1388）

### 3.1 新增 90 条，按 type 分布

| type | 数量 | 内容 |
| --- | --- | --- |
| 105 | 20 | 牧场动物：小熊猫 / 穿山甲 / 雉鸡 / 安哥拉兔 / 袋鼠 / 猴子 / 长颈鹿 / 羚羊（含巨大版、闪耀版幼崽） |
| 106 | 16 | 上表的「巨大 / 闪耀」成年形态 |
| 107 | 16 | 上表的崽 / 蛋 / 毛等产出物（`1060017` 小熊猫崽、`1060019` 雉鸡蛋、`1060020` 兔毛…） |
| 25 | 36 | 联名零食礼包：川娃子烧椒酱、棒棒娃牛肉粒、美好零食套餐 1/2、大龙燚火锅套餐、棒棒娃牛肉套餐；另有 `101629–101640 BD微信蓝包测试礼包1~12`（**测试数据，正式环境不会出现，入库时建议忽略**） |
| 19 | 1 | `1050 邀友活动兑换券` |
| 38 | 1 | `70110000 绣花` |

### 3.2 消失 10 条

| id | 名称 | type |
| --- | --- | --- |
| `101614` | 展台惊喜礼包 | 33 |
| `610201`～`610206` | 旋苔石径 / 幸运四叶 / 蜜酪甜台 / 花绣绒毯 / 野趣红砖 / 茸爪树墩 | 34 |
| `610301`～`610303` | 清荷水榭 / 星砂浅滩 / 星絮云团 | 34 |

这 10 条在**仓库 HEAD 里是存在的**（不是本地未提交新增），说明官方新版已不再下发。按 SOP 口径：**先别删**，需确认是被改名还是活动下线。

### 3.3 「变更 707」的真实构成

| 字段 | 变更条数 | 说明 |
| --- | --- | --- |
| `drawPackAni` | 676 | 旧表无此字段，新版补齐为 `null` |
| `extra_show` / `bundle_name` | 91 / 91 | 同上，null 字段补齐 |
| `activity_id` / `to_see` | 89 / 89 | 同上 |
| `warehouse_jumps` / `jumps_dtype` / `ware_scale` | 86 / 84 / 84 | 同上 |
| `show_tab_ids` | 56 | 背包页签归类调整 |
| `desc` | 25 | 文案改写 |
| `jumps` | 24 | 跳转目标调整 |
| `rarity` / `rarity_color` | 9 / 9 | 品质重定 |

结论：**707 条变更里约 690 条是 schema 对齐噪声，真正需要关注的是 `jumps`、`show_tab_ids`、`desc`、`rarity` 这几类**（合计约 100 处）。

---

## 4. BuffCfg（57 → 87）

| 分组 | id | 说明 |
| --- | --- | --- |
| 新增 · 超变升级 | `26`–`30` | 收获经验加成 600/650、偷菜额外翻倍 1100 |
| 新增 · 藏品属性 | `10023` | 蓝晶土地经验提升 250 |
| 新增 · 牧场变异图鉴属性 | `20001`–`20030` | 牧场经验加成、节省罐头等，共 30 条 |
| 消失 · 活动加成 | `1005`、`1007`–`1011` | 均属 `source_param=2026092201` 上期活动，属正常下架 |

⚠️ 如果代码里按 id 硬编码过 Buff（尤其 `1005`/`1007` 这类活动加成），会读到 `undefined`，需跑一遍相关测试。

---

## 5. Goods（204 → 212）

### 新增 8 个（`10030`–`10037`）

全部来自 `shop_id=5`（大农场商店）、`price_id=1007`、单价 2~3 万，售卖对象是新牧场动物（`60017` 小熊猫、`60018` 穿山甲、`70013` 袋鼠、`70014` 猴子…），门槛 `最低大农场等级: 69 / 72 / 75 / 77 / 79…` —— 与 `BigFarmLevel` 扩到 90 级配套。

### 变更 8 个：旅行商店门槛上调

| 商品 | conds 旧 → 新 |
| --- | --- |
| `30005`、`30008` | 最低旅行等级 4 → 6 |
| `30009`、`30012` | 7 → 11 |
| `30013`、`30016` | 10 → 16 |
| `30017`、`30020` | 13 → 21 |

---

## 6. 牧场

**`BigFarmLevel` 65 → 90**：新增 `level 66`–`90` 的经验表（66 级 5,514,700 → 90 级 13,023,100）。

**`MCItemInfo` / `MCAnimalConfig` 改名纠错（6 + 2 条）**：

| id | 旧名 | 新名 |
| --- | --- | --- |
| `70013` | 猫头鹰 | 袋鼠 |
| `70015` | 长尾兔 | 长颈鹿 |
| `75013` | 巨大猫头鹰幼崽 | 巨大袋鼠幼崽 |
| `75015` | 巨大长尾兔幼崽 | 巨大长颈鹿幼崽 |
| `2070013` | 猫头鹰 | 袋鼠 |
| `2070015` | 长尾兔 | 长颈鹿 |

上一版配置这两个 id 的名称是错位的。**若有按动物名匹配的逻辑（前端展示、日志、任务条件文案），需检查是否受影响。**

**`MCTask` id `300058` 整条替换**：

| 字段 | 旧 | 新 |
| --- | --- | --- |
| desc | 完成6次收获 | 解锁"动物培育所" |
| condition | 收获 N 次（主副都算） | 拥有X建筑N座 |
| total_progress | 6 | 1 |

---

## 7. 无差异的表

`Plant`（347 条）、`Illustrated`（361 条）、`RoleLevel`（280）、`Land`（24）、`LandLevelNeed`（120）、`collections/*` 其余 9 张、`ranch/*` 其余 6 张。

→ **本期没有新作物、新图鉴条目**，`plant` bundle 版本虽然从 `d60b9` 变成 `36523`，但作物数据未动，暂不需要补阶段图。

---

## 8. 未收录的可选表（218 张）

`allconfig` 共 239 张，其中 218 张仓库未收录，集中在：

- **宠物寻宝活动（8 张）**：`ActivityPetTreasureHuntBase / HuntChalleng / HuntCharm / HuntFight / CharmGroup / CharmRefresh / Position`
- **问卷活动（3 张）**：`ActivitySurveyQuestion / Option / OptionScore`
- **邀请好友（2 张）**、**新手引导（2 张）**
- **旅行系统**：`TravelCity / TravelCityPool / TravelEvent / TravelLevel / TravelFood / TravelLetter / TravelSkill / TravelTitleType / TravelToy`
- **宠物狗行为树**：`TravelPetDogBehaviorTree / BehaviorBase / Animation / Bubble / TreeNodes`

需要做对应活动时再按需拷入，不要整批塞。

---

## 9. 落地建议

### 优先级

| 优先级 | 动作 | 说明 |
| --- | --- | --- |
| P0 | `BigFarmLevel`、`MCItemInfo`、`MCAnimalConfig`、`MCTask`、`Goods`、`BuffCfg` | 纯官方数据，直接覆盖；覆盖前先确认无本地补丁行 |
| P0 | `ItemInfo` | **不能直接覆盖**：工作区有未提交改动（`id=300001 闪耀礼包` 新增、若干 `rarity` 修正），需先手工合并再落 |
| P1 | TSDK 换版 | 单开一个提交，二进制与版本号同批改，改完跑「登录 + 心跳 10 分钟」验证 |
| P2 | 218 张可选表 | 按需，做活动时再拷 |

### 风险点

1. **`ItemInfo` 本地有未提交改动**（`300001 闪耀礼包` + rarity 修正），整体覆盖会丢失；本次 diff 的基线就是这份改后的文件，对比结果已含此因素。
2. **9 件庭院装饰消失**（`610201`–`610303`、`101614`），若前端/服务端有引用，会取不到配置。
3. **`BuffCfg` 删了 6 条活动加成**，硬编码 id 的代码需检查。
4. **牧场动物改名**（猫头鹰→袋鼠、长尾兔→长颈鹿），按名称判断的逻辑需排查。

---

## 10. 复现命令

```bash
# 1) 解包（微信 PC 端打开过小游戏后）
node tools/wxapkg-unpack.js --appid wx5306c5978fdb76e4 \
  --in "C:/Users/<你>/AppData/Roaming/Tencent/xwechat/radium/users/<hash>/applet/packages/wx5306c5978fdb76e4/97" \
  --out "C:/tmp/wx97"

# 2) 自检
node -e "const fs=require('fs'),c=require('crypto');const d='C:/tmp/wx97/APP';const s=JSON.parse(fs.readFileSync(d+'/src/settings.0af0c.json','utf8'));console.log(s.assets.bundleVers);const w=fs.readFileSync(d+'/tsdk/tsdk.wasm');console.log(w.length,c.createHash('sha256').update(w).digest('hex'));"

# 3) 拉 mainscene 配置
node tools/download-game-config.js --source "C:/tmp/wx97/APP" --output "C:/tmp/json97"

# 4) 拉 mcRes 并合并进同一目录
node tools/download-game-config.js --source "C:/tmp/wx97/APP" --output "C:/tmp/mc97" --bundle mcRes
cp C:/tmp/mc97/allconfig/*.json C:/tmp/json97/allconfig/   # 需支持 --bundle 的脚本版本

# 5) 对比
node tools/diff-game-config.js --new C:/tmp/json97
node tools/diff-game-config.js --new C:/tmp/json97 --only ItemInfo,BuffCfg,Goods --full
node tools/diff-game-config.js --new C:/tmp/json97 --json report-97.json
```

> 注：仓库当前 `tools/download-game-config.js` 尚不支持 `--bundle mcRes`（那是上游 fork `602832789/qq-farm-bot` 的增强），本次 mcRes 表是用上游版本临时拉的，如需固化可考虑合入该改动。

---

## 11. 落地记录（2026-12-22）

### 11.1 已落地的文件

| 文件 | 变化 | 方式 |
| --- | --- | --- |
| `core/src/gameConfig/BuffCfg.json` | 57 → 87 | 整份覆盖 |
| `core/src/gameConfig/Goods.json` | 204 → 212 | 整份覆盖 |
| `core/src/gameConfig/MutantEffect.json` | id 17 `sort` 1 → 10 | 整份覆盖 |
| `core/src/gameConfig/collections/CollectionParams.json` | 规则图高 1065 → 1240 | 整份覆盖 |
| `core/src/gameConfig/ranch/BigFarmLevel.json` | 65 → 90 | 整份覆盖 |
| `core/src/gameConfig/ranch/MCItemInfo.json` | 6 处改名 | 整份覆盖 |
| `core/src/gameConfig/ranch/MCAnimalConfig.json` | 2 处改名 | 整份覆盖 |
| `core/src/gameConfig/ranch/MCTask.json` | id 300058 换条件 | 整份覆盖 |
| `core/src/gameConfig/ItemInfo.json` | 1308 → 1388 | 对齐后与官方 97 完全一致（该文件的对齐已由提交 `b52b45c7` 完成，本轮仅核对） |

`Plant` / `Illustrated` / `RoleLevel` / `Land` / `LandLevelNeed` / 其余 collections 与 ranch 表未动（与官方本就一致）。

### 11.2 验证结果

| 验证 | 结果 |
| --- | --- |
| `tools/diff-game-config.js --new C:/tmp/json97` | **0 张表有差异**（`EventPlants`/`LandLevel` 仍为「新目录缺失」，属 CDN 不下发） |
| `tsc`（tsconfig.json + tsconfig.client.json） | 两个都通过，无错误 |
| `node --test tests/*.test.js` | 666 个测试 / **653 通过 / 13 失败** |
| 基线对照（`git worktree` 检出 `b52b45c7` 独立编译后跑同一套测试） | 666 / 652 / **14** |

→ 落地后失败数**比基线少 1**，无回归。剩下的 13 项在 HEAD 上同样是红的（公益小红花、邮箱时刻、施肥、晶辉变异、互动道具分类、土地 21 条件、未知条件、奶茶商店限额、平台版本固定、时钟跳变、QQ/微信进场与单段登录），属既有历史红点。

### 11.3 注意事项

1. **整份覆盖的代价已确认**：本次没有需要保留的本地补丁行。`ItemInfo` 里 `id=1032 蜜薯` 原先的本地口径（`layer=26` + 「以薯换福」文案）已被 97 版官方口径（`activity_id=2026110708`）取代，对应测试也已同步更新。
2. **TSDK 与 `clientVersion` 不是本轮改的**：工作区里 `tsdk-runtime.ts`、`tsdk.wasm`、`tsdk-wx.wasm`、`core/src/config/config.ts`（客户端版本升到 `1.18.2.25_20261218`）及各 TSDK 相关测试，是同一时间段另一路改动，本次未触碰。
3. `tsdk-wx.wasm` 与 97 版包内 `APP/tsdk/tsdk.wasm` **逐字节一致**（sha256 `8d7225d9…`），TSDK 侧对齐无误。
4. 218 张未收录表（宠物寻宝、问卷、旅行、宠物狗行为树等）按需再拷，本次未落。
