# 资源与官方对齐体检（2026-12-22 · 微信第 97 版）

对象：`602832789/qq-farm-bot` 本地工作区 vs 微信小游戏第 97 版客户端缓存包（`C:/tmp/wx97`，`clientVersion=1.18.2.25_20261218`）。

## 0 结论速览

| 维度 | 结论 |
| -- | -- |
| 配置表（30 张） | ✅ **0 差异**（ItemInfo 1388 / Plant 347 / BuffCfg 87 / Goods 212 / MCTask 546 …全部逐条一致） |
| `EventPlants.json`、`LandLevel.json` | ⚠️ **官方 97 版已不再下发**，仓库仍在用；`EventPlants` 里还有 2 条引用了官方 ItemInfo 已删除的道具 id |
| TSDK 二进制 | ✅ 微信端与包内 `APP/tsdk/tsdk.wasm` **逐字节一致**（8d7225d9…，161019 B）；⚠️ 仓库里还留着 2 份旧版本 wasm |
| clientVersion | ✅ 双端均为 `1.18.2.25_20261218`，与 97 包同批 |
| 图鉴接口 | ✅ 农场图鉴 crop 235 / mutant 90、牧场图鉴 animals 36 —— **空图 0**（本轮补齐牧场 3 张） |
| `seed_images` 总覆盖 | ⚠️ ItemInfo 有 153 条没有对应 png；其中 **58 条可从官方 CDN 自动补**，**95 条在客户端资源里根本没有对应图** |
| 节令静态表 | ✅ 本地 `activity-data/solar-calendar.json` 20 个节令 / 3 个季度，id 与官方 `SolarTerms.json` `SolarSeason.json` 完全一致 |
| 官方另有 218 张配置表 | ℹ️ 仓库未收录（岗位/皮肤/旅行/邮件模板等），按需再拷 |

---

## 1 配置表：全对齐

```
node tools/diff-game-config.js --new C:/tmp/json97
[结论] 0 张表有差异。
```

30 张表逐条一致，包括 12 月新补的 `BuffCfg`（+36 藏品/变异属性）、`Goods`（+8 牧场动物）、`BigFarmLevel`（65→90）、`MCTask 300058`。

> 注意：`--new` 要传 **根目录**（`C:/tmp/json97`），不是 `C:/tmp/json97/allconfig`。传 allconfig 会让 8 张根目录表全部报「新目录缺失」。

## 2 官方已下架、仓库仍在用的表

| 表 | 仓库条数 | 97 官方 | 影响 |
| -- | -- | -- | -- |
| `EventPlants.json` | 33 | **不存在** | 活动作物名/种子/果实映射靠它；官方改为服务端下发后，这 33 条成了本地遗留 |
| `LandLevel.json` | 6 | **不存在**（只剩 `LandLevelNeed.json`） | 土地等级文案表，影响面小 |

`EventPlants` 里的 3 条 error 就来自这个断层：

| 活动作物 | id | 缺口 | 说明 |
| -- | -- | -- | -- |
| 金盏花 | 1060032 | 缺 `1060032.png` | 且 seed 26032 / fruit 46032 在 ItemInfo 里叫**月见草** —— 名称对不上 |
| 绣球花 | 1020207 | 缺 `1020207.png`、`40207.png` | 20207 / 40207 **都不在 ItemInfo**，背包会显示「物品20207」 |

审计脚本口径：`node tools/audit-asset-alignment.js` → `error 3 warn 2 info 35`。

## 3 TSDK

| 文件 | 大小 | sha256 前 16 | 结论 |
| -- | -- | -- | -- |
| 包内 `APP/tsdk/tsdk.wasm` | 161019 | `8d7225d9b66fdd46` | 基准 |
| `core/src/utils/tsdk-wx.wasm` | 161019 | `8d7225d9b66fdd46` | ✅ 一致 |
| `core/src/utils/tsdk-v3.9.0.1797585237.wasm` | 161019 | `8d7225d9b66fdd46` | 同一份的带版本副本 |
| `core/src/utils/tsdk.wasm`（QQ） | 161134 | `f8c532f8a58ef6bd` | QQ 端，微信包无法核对 |
| `core/src/utils/tsdk-v3.9.0.1796041765.wasm` | 160875 | `a7bedecd9690d9e4` | ⚠️ 12-02 的旧版残留 |
| `core/src/utils/tsdk-v3.9.0.1796042371.wasm` | 161084 | `01a47de91567f97c` | ⚠️ 12-02 的旧版残留 |

建议删掉最后两份（`TSDK_BUILDS` 只引用 `tsdk.wasm` / `tsdk-wx.wasm`，另两份是按版本命名的存档）。

## 4 贴图覆盖

`seed_images_named/seed_images` 现存 1592 张（`<id>.png` 纯数字命名）。按 `ItemInfo.type` 统计缺图：

| type | 含义 | 缺 / 总数 | 能否从 CDN 补 |
| -- | -- | -- | -- |
| 5 / 6 / 17 | 种子 / 果实 / 黄金果实 | **0 / 599** | — |
| 105 | 牧场动物 | **0 / 76** | — |
| 106 | 巨大化动物 | 7 / 72 | ✅ animal bundle |
| 107 | 幼崽 / 闪耀变体 | 10 / 72 | ✅ animal bundle |
| 25 | 礼包（多为「BD微信蓝包测试礼包」） | 36 / 39 | ✅ extraRes |
| 11 / 12 / 19 / 24 / 38 | 闪耀礼包 / 收藏点 / 兑换券 / 游记积分 / 绣花 | 各 1 | ✅ extraRes / mcRes |
| 14 | 花卉「种子解锁卡」 | **40 / 40** | ❌ 资源不存在 |
| 37 | 游记内容（茶馆/变脸/火锅/麻将…） | **40 / 40** | ❌ 资源不存在 |
| 16 | 自选礼包（100111–100151） | 10 / 10 | ❌ 资源不存在 |
| 10 | 头像框 1/2/3 | 3 / 41 | ❌ 资源不存在 |
| 18 / 32 | 默认盆栽 / 空 | 各 1 | ❌ 资源不存在 |

合计 **153 条缺图：58 可补、95 无源**。另有 358 张 png 没有对应 ItemInfo 条目（历史活动货币/素材，正常）。

### 4.1 能自动补的 58 条

```
node tools/fetch-item-texture.js --ids <列表>     # 默认落 seed_images/<id>.png
```

例：`1070013 小袋鼠 <- animal:texture/1070013`、`300001 闪耀礼包 <- extraRes:gui/texture/icon/pack_colorMutant`。

### 4.2 无源的 95 条

这批在 11 个 bundle 的 manifest 里都搜不到 `asset_name` / `icon_res` 对应路径，多是：
- 纯服务端概念（解锁卡、游记内容、自选礼包），客户端只有文字没有独立贴图；
- 图标复用（如头像框走 `AvatarFrame` 表而不是物品贴图）。

**不影响图鉴**（图鉴接口已 0 缺图），只影响背包里这些条目的图标，前端有 `@error` 占位兜底，不会崩。

## 5 节令

- 本地 `core/src/activity-data/solar-calendar.json`：20 events（101–409）/ 3 seasons，id 与官方 `SolarTerms.json`、`SolarSeason.json` **完全一致**，无缺无多。
- 官方 `SolarSeason` 本身**不含 `event_ids`**，季度归属完全由服务端 `GetSolarTermsV2` 下发（当前只到 405 大雪，406 冬至等 4 条未归属）—— 所以「面板看不到冬至」是前端按季度过滤的问题，已在 `web/src/views/SolarCalendar.vue` 修掉。

## 6 建议

| 优先级 | 事项 |
| -- | -- |
| P0 | 无（配置、TSDK、图鉴均对齐）。 |
| P1 | 处理 `EventPlants` 的 3 条 error：要么补 `1060032.png` / `1020207.png` / `40207.png`（raw.githubusercontent 现在不通，需另找来源），要么把这两条标记为 legacy 并从自动种植里摘掉。同时修 `26032/46032` 的「金盏花 vs 月见草」名称冲突。 |
| P1 | 删掉 2 份旧 TSDK wasm（`v3.9.0.1796042371` / `v3.9.0.1796041765`）。 |
| P2 | 跑一次 `fetch-item-texture.js` 补 58 张（17 张牧场变体最有价值，直接消掉牧场图鉴巨大/闪耀 tab 的潜在空白）。 |
| P2 | 95 条无源缺口不用管，属服务端概念或无独立贴图。 |
| P3 | 官方另有 218 张表未收录（`TravelCity` / `SkinCfg` / `MailConfig` 等），需要哪个功能再单独拷。 |

## 7 复现命令

```bash
# 配置表
node tools/diff-game-config.js --new C:/tmp/json97

# 资源审计
node tools/audit-asset-alignment.js
node tools/audit-asset-alignment.js --json   # 明细

# TSDK 字节对比
node -e "const c=require('crypto'),f=require('fs'),h=p=>c.createHash('sha256').update(f.readFileSync(p)).digest('hex');console.log(h('C:/tmp/wx97/APP/tsdk/tsdk.wasm')===h('core/src/utils/tsdk-wx.wasm'))"

# 缺图清单 + 可补性探测
node tools/fetch-item-texture.js --ids <id列表> --dry-run --force
```

---

## 8 落地记录（2026-12-22 · 同日执行）

按 §6 建议逐项落地，结果如下。

### 8.1 活动作物 3 张图：已补（按仓库既有约定，未改动数据）

上游仓库（`muyuewang/qq-farm-bot-404`）经 jsDelivr 三个镜像确认**没有**这三张图（`gcore` 404、`cdn/fastly` 跳转后 404），`raw.githubusercontent.com` 全程 000，所以改走「同图约定」补齐：

| 新文件 | 来源 | 依据 |
| -- | -- | -- |
| `1060032.png`（金盏花） | `46032.png` | `1026030/26030/46030` 三件套实测 sha256 完全相同（`92e5bf5b3c7b`），本仓库作物图/种子图/果实图同图是既有约定；`1060032.png` 15868 B 也与 `Crop_6032_Seed`（plant bundle，`bdab6f07…`）同尺寸 |
| `1020207.png`（绣球花） | `20207.png` | 同上 |
| `40207.png`（绣球花果实） | `20207.png` | 同上 |

### 8.2 「金盏花 vs 月见草」名称冲突：**不改**（原判断有误）

跑全表比对后，`EventPlants` 与 `ItemInfo` 名称不一致的有 **8 / 33 条**，是系统性设计而非个别错漏：

```
1021353 粉樱花  vs 紫薇      1020264 红色郁金香 vs 帝王血
1021404 白牵牛花 vs 月光花    1060032 金盏花     vs 月见草
1021050 卷丹百合 vs 萱草      1021251 紫玫瑰     vs 紫茉莉
1021380 米兰花  vs 梧桐      1020207 绣球花     vs（无条目）
```

`EventPlants.name` 是**活动包装名**，`ItemInfo.name` 是**作物物品名**，两者本就不同。所以不动名字。

### 8.3 旧 TSDK：已删

```
D core/src/utils/tsdk-v3.9.0.1796041765.wasm   (160875 B, a7bedecd…)
D core/src/utils/tsdk-v3.9.0.1796042371.wasm   (161084 B, 01a47de9…)
```

`TSDK_BUILDS` 只引用 `tsdk.wasm` / `tsdk-wx.wasm`，全仓库无残留引用。按版本命名的两份新档（`1797585237` / `1797585980`）保留。

### 8.4 58 张可解析贴图：已补

```
node tools/fetch-item-texture.js --ids <58 个 id>
—— 成功 58 / 失败 0 ——
```

分布：`animal` 17（牧场巨大/幼崽/闪耀变体）、`extraRes` 39（BD 蓝包实物图、绣花、闪耀礼包 `pack_colorMutant` 等）、`mcRes` 2（收藏点 `star`、游记积分 `icon_saijiExp`）。

### 8.5 验证

| 项目 | 结果 |
| -- | -- |
| `tools/audit-asset-alignment.js` | **error 0** / warn 2 / info 35（原 error 3）；PNG 1592 → **1653** |
| `tools/diff-game-config.js --new C:/tmp/json97` | **0 张表有差异** |
| `tsc --incremental false` + `tsc -p tsconfig.client.json` | 两套编译均通过 |
| `node --test tests/*.test.js` | 666 项 / **655 通过 / 11 失败** —— 与历史基线（11 红）一致，无回归 |

### 8.6 还剩什么

- **95 条无源缺图不动**：type 14 解锁卡 40 / type 37 游记内容 40 / type 16 自选礼包 10 / type 10 头像框 3 / type 18+32 各 1，客户端资源里确实没有对应贴图，前端有 `@error` 占位兜底。
- **新图需重启 core 才生效**：`core/src/config/gameConfig.ts` 的 `itemImageIds` 只在 `loadConfigs()` 扫一次目录。重启会断线重连，账号可能需重新扫码，所以交给使用方选时机。
- **218 张官方表**（`TravelCity` / `SkinCfg` / `MailConfig` …）仍未收录，按功能需要再单独拷。

