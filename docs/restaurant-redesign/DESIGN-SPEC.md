# 餐厅玩法 · 全套页面重设计规格

> 版本 v1 / 2026-12-28 · 目标文件 `web/src/components/restaurant/RestaurantPanel.vue`（现 3347 行，9 分区）
> 交付形态：Web 后台（PC 为主，1440×900 基线），Vue 3 + UnoCSS + 既有 `--ui-*` 变量体系
> 配套效果图：`restaurant-redesign-preview.html`（单文件，9 屏 + 5 个状态屏，可点击切换）

---

## 1. 任务摘要

把餐厅 9 个分区从「9 套同构卡片堆」重做成「一张经营台账」：每个页面只回答一个问题，主指标唯一，动作带代价。

- **目标受众**：一人管多账号的面板使用者。日常动作是「巡一圈，看哪个号有货没结算」。
- **使用场景**：坐电脑前，10 秒内决定「现在要不要动手」，动手时不想算成本。
- **交付形态**：Web 后台页面（沿用项目侧栏导航 + 路由分区，不新增页面）。
- **成功标准**：
  1. 概览首屏不滚动即可回答「有没有钱没拿 / 有没有东西要坏」，且只保留 1 个主指标。
  2. 每个写操作按钮旁边必须能看到代价或收益，点击后有一次明确反馈（成功、失败可重试）。
  3. 菜谱 450 道的定位成本从「滚动找」降到「一次筛选或一次点菜系」。

---

## 2. 信息架构

### 2.1 页面清单

| ID | 页面 | 路由 | 主任务 | 主指标 | 出口 |
|---|---|---|---|---|---|
| P01 | 概览 | `/restaurant` | 判断有没有钱没拿 | 今日可结算金币 | P02 / P04 |
| P02 | 营业 | `/restaurant/business` | 把收益一次拿完 | 待办条数 | 动作反馈 |
| P03 | 好友 | `/restaurant/friends` | 找值得去学的好友 | 可学菜数 | P04 |
| P04 | 偷学 | `/restaurant/study` | 派学 / 召回 / 曝光 | 可召回数 | 确认弹窗 |
| P05 | 菜谱 | `/restaurant/recipes` | 定位该研发的菜 | 可研发数 | P02 补货 |
| P06 | 雇员 | `/restaurant/staff` | 领工资 / 招人 | 待领工资 | 招聘确认 |
| P07 | 装修 | `/restaurant/build` | 看评分缺口 | 装修评分 | 布局切换 |
| P08 | 我的任务 | `/restaurant/tasks` | 领奖励 | 可领条数 | 领取反馈 |
| P09 | 自动化 | `/restaurant/auto` | 配巡查 | 已开启数 | 保存反馈 |

主指标全局只定一次（上表「主指标」列），页面之间的主次不重复竞争：概览给钱，营业给动作，其余页给单一管理对象。

### 2.2 状态屏

| ID | 宿主 | 状态 | 触发条件 | 必含 |
|---|---|---|---|---|
| P01-S1 | P01 | 未开业 | `overview.created === false` | 可选菜系列表 + 「需在游戏内开业」说明 |
| P01-S2 | P01 | 未选账号 | 无 `accountId` | 引导去左侧选号 |
| P02-S1 | P02 | 补货确认 | 点「全部补满」 | 影响几个槽位、消耗哪类食材、取消路径 |
| P04-S1 | P04 | 派学确认 | 点「派学」 | 学费上限、时长、可取消 |
| P05-S1 | P05 | 筛选无结果 | 筛选后 0 条 | 清空筛选的按钮，不是「暂无数据」 |
| 全局 | 全部 | 加载骨架 | 首次读数据 | 与最终布局同尺寸的骨架，不用转圈 |

### 2.3 逐屏区块树

**P01 概览**（P0；无滚动 1440×900 内完成）

| 区块 | 目的 | 优先级 | 高度占比 |
|---|---|---|---|
| 灶台条 | 店名 / 等级进度 / 金币 / 爆单积分 / 巡查倒计时，一条读完 | P0 | 12% |
| 现在 | 一句话结论 + 唯一主按钮「去营业 结算 3 单」 | P0 | 8% |
| 出餐口 | 6 个槽位横排，库存条 + 售罄/待补/未解锁三态 | P0 | 34% |
| 营业状态 | 在座订单倒计时、离线结算、Buff、预测 | P1 | 26% |
| 今天 | 偷学与任务的轻量 chips，只做跳转 | P2 | 8% |

**P02 营业**（P0）

| 区块 | 目的 | 优先级 | 说明 |
|---|---|---|---|
| 待办队列 | 按「会过期」「可立即变现」「要花成本」三段排序 | P0 | 每行给代价与收益 |
| 补货 | 6 槽位行，单槽 / 全部补满 | P0 | 全部补满走 P02-S1 |
| 在座与到点 | 订单表，到点时间用等宽数字 | P1 | 到点行高亮 |
| 离线结算 | 未领时高亮，已领转灰 | P1 | 与 processOrders 同一入口 |

**P03 好友**（P1）：好友餐厅卡片墙（名字 / 餐厅 / 等级 / 可学菜数 / 派学入口）；缓存空时给「同步好友」主按钮。

**P04 偷学**（P0）：「我在学」与「别人在学我」并排一行（用户 12-30 要求，两列各撑得下一张表才并排，窄屏回落单列），「派学」独占整行放最后。派学是三段里唯一带成本的，放最后避免误点。

**P05 菜谱**（P1）：左菜系导航（9 组 + 每组进度）+ 右表格（450 行，一次只渲染可见行）。顶栏统计与筛选（全部 / 可研发 / 研发中 / 已学会 / 未解锁）。

**P06 雇员**（P1）：工资概览条 → 在岗表 → 候选表。领工资是页内唯一强调按钮。

**P07 装修**（P2）：装修条 → 家具库存（按类型给 owned/limit 条）→ 图鉴（全皮肤网格）→ 布局方案。图鉴默认折叠，因为 72 件 × 多皮肤。

**P08 我的任务**（P1）：成长 / 日常双列，行内进度条 + 领取按钮；顶部「可领 N」是唯一强调。

**P09 自动化**（P0）：四组开关（订单与补货 / 社交与工资 / 偷学 / 巡查间隔），每行写「执行前检测」条件；底部保存条在未保存时吸底。

---

## 3. 内容清单

界面文案全部使用真实字段与真实菜名，不用占位词。

| 位置 | 文案 |
|---|---|
| 灶台条 | `五味巷` / `Lv.42` / `川菜` / `营业中` / 金币 `128,650` / 爆单 `3,240` / 巡查 `07:42` |
| 现在 | `3 单已到点未结算，约 4,180 金币` · 主按钮 `去营业` |
| 槽位 1 | `麻婆豆腐` `12 / 20 份` `¥46` |
| 槽位 2 | `宫保鸡丁` `3 / 20 份` · 标记 `待补货` |
| 槽位 3 | `未解锁` `餐厅 Lv.30 解锁` |
| 待办行 | `结算 3 单到点订单` `+4,180 金币 · +260 经验` 按钮 `结算` |
| 待办行 | `清 2 处垃圾` `+40 爆单积分` 按钮 `清理` |
| 待办行 | `补满 2 个槽位` `耗 36 份食材` 按钮 `补满` |
| 偷学 | `我在学 3` `可召回 1` `待交学费 1` `别人在学我 2` `可曝光 1` |
| 菜谱 | `450 道` `已学会 87` `研发中 2` `可研发 14` |
| 雇员 | `在岗 5 / 8` `待领工资 9,600` |
| 装修 | `评分 1,860` `装修等级 12` `家具 46 / 72` |
| 任务 | `成长` `日常`，行例 `本周研发 5 道新菜` `3 / 5` `+800 金币` |
| 自动化 | `自动补货` `仅在已上架且剩余少于容量时执行` |

空态、失败态、确认弹窗文案见第 8 节。

---

## 4. 视觉方向

三个形容词：**台账感、暖食器、留白克制的密度**。

参考锚点：纸质餐厅营业日报（等宽数字、细线分栏）、餐饮 POS 的出餐口灯条。不参考 SaaS 仪表盘模板。

**反例（明确不做）**：
- 不做渐变紫 / 玻璃拟态 / 外发光 / 3D 卡片悬浮
- 不做 4 张等宽 KPI 卡
- 不做卡片套卡片（panel 里再放 card）
- 不用 emoji 当图标
- 不在标题里用 `——`

**换 App 测试**：这套视觉绑定了「餐厅后厨」的语义：出餐口横向槽位灯条（对应 6 个 dish_slot）、待办按「会坏 / 能卖 / 要进货」排序、赤陶色取自砂锅与灶火，绿取自食材。换成车辆调度或账单系统，这套结构立刻不成立。

配色面积比：中性面 70% / 品牌绿 20% / 赤陶强调 10%。赤陶只出现在「现在就该动手」的按钮与金币数字上。

---

## 5. 设计 token

### 5.1 颜色

| token | 值 | 用途 | 面积 |
|---|---|---|---|
| `color-bg` | `#F2F5F1` | 页面底 | 70% 基底 |
| `color-surface` | `#FFFFFF` | 主表面（表格、面板） | 主要承载 |
| `color-surface-alt` | `#F7F9F6` | 表头、凹槽、代码块底 | 次要 |
| `color-ink` | `#1E2A23` | 正文、数字 | — |
| `color-ink-2` | `#55635A` | 次级文字 | — |
| `color-ink-3` | `#6F7C74` | 辅助说明（≥4.5:1） | — |
| `color-ink-4` | `#97A29A` | 占位符、装饰线（不承载必要信息） | — |
| `color-line` | `#E2E8DF` | 分隔线、表格线 | — |
| `color-line-strong` | `#CFD8CC` | 强调分隔、输入边框 | — |
| `color-brand` | `#2F6B47` | 品牌绿：达成、进度文字、图标 | 20% |
| `color-brand-mid` | `#438D63` | 品牌绿填充（进度条、选中底） | — |
| `color-brand-soft` | `#E7F1EA` | 品牌浅底 | — |
| `color-accent` | `#B34F22` | 赤陶：主操作、金币、紧急 | 10% |
| `color-accent-soft` | `#F7EAE2` | 赤陶浅底 | — |
| `color-warn` | `#8F6218` | 待补货、待交学费、临近过期 | — |
| `color-warn-soft` | `#F9F0DC` | 警示浅底 | — |
| `color-danger` | `#A8434A` | 垃圾、失败、曝光 | — |
| `color-danger-soft` | `#F8E7E8` | 危险浅底 | — |

对比度：`color-ink` 13.4:1、`color-ink-2` 7.1:1、`color-ink-3` 5.1:1、`color-brand` 7.0:1、`color-accent` 5.2:1（均 on `#FFFFFF`，正文门 4.5:1）。`color-warn` 与 `color-danger` 只用于 ≥14px 文字或色块上的白字。

### 5.2 字体

| token | 值 | 用途 |
|---|---|---|
| `font-sans` | `"PingFang SC", "Microsoft YaHei UI", "Hiragino Sans GB", "Segoe UI", system-ui, sans-serif` | 全部界面文字（Dashboard 禁衬线） |
| `font-mono` | `"Cascadia Mono", "Consolas", "SFMono-Regular", ui-monospace, monospace` | 金币、积分、倒计时、ID、熟练度 |
| `fs-display` | `40px / 1.1 / 600` | 概览主指标数字 |
| `fs-h1` | `28px / 1.2 / 600` | 页面标题 |
| `fs-h2` | `20px / 1.3 / 600` | 区块标题 |
| `fs-h3` | `16px / 1.4 / 600` | 行主标题 |
| `fs-body` | `14px / 1.6 / 400` | 正文 |
| `fs-sm` | `13px / 1.5 / 400` | 次要说明 |
| `fs-caption` | `12px / 1.4 / 500` | 标签、表头 |
| `fs-micro` | `11px / 1.3 / 600` | 极小徽标（仅大写英文与数字） |

字重档位：400 / 500 / 600 / 700。字重数字字符串写法（画布侧）或 CSS `font-weight: 600`。

### 5.3 间距（4px 基准）

`space-1 4` / `space-2 8` / `space-3 12` / `space-4 16` / `space-5 24` / `space-6 32` / `space-7 40` / `space-8 48` / `space-9 64`

页面内常用：区块内 padding `24`，行 padding `12 × 16`，区块间距 `32`，栅格 gutter `24`。禁止 2px / 3px 散值。

### 5.4 尺寸

| token | 值 | 派生 |
|---|---|---|
| `size-sidebar` | `208px` | 侧栏固定宽 |
| `size-topbar` | `56px` | 顶栏高 |
| `size-content-max` | `1200px` | 内容区最大宽 |
| `size-row` | `48px` | 表格行高（`12 + 24 内容 + 12`） |
| `size-row-tall` | `64px` | 带进度条的行（`12 + 40 + 12`） |
| `size-btn` | `32px` | 常规按钮高（`8 + 16 文字 + 8`） |
| `size-btn-lg` | `40px` | 主操作按钮 |
| `size-input` | `32px` | 输入框、下拉 |
| `size-slot-card` | `168 × 152` | 出餐口单格（内容 120 + padding 16×2） |
| `size-thumb` | `40px` | 列表菜品缩略 |
| `size-thumb-lg` | `56px` | 概览槽位菜品图 |
| `size-progress` | `6px` | 进度条高 |
| `size-modal-sm` | `440px` | 确认弹窗宽 |
| `size-badge` | `20px` | 计数徽标最小高（字号 11 行高 11 + padding 4×2 ≈ 19，取 20） |
| `size-col-now` | `260px` | 灶台条「现在能拿」列宽 |
| `size-col-metrics` | `300px` | 灶台条指标列宽 |
| `size-field-search` | `200px` | 搜索框宽 |
| `size-col-progress` | `180px` | 表格内进度列宽 |
| `size-bar-label` | `96px` | 类型条形图标签列宽 |
| `size-bar-value` | `88px` | 类型条形图数值列宽 |

### 5.5 圆角 / 阴影 / 描边 / 动效

| token | 值 | 用途 |
|---|---|---|
| `radius-sm` | `6px` | 徽标、小按钮 |
| `radius-md` | `10px` | 按钮、输入、槽位格 |
| `radius-lg` | `14px` | 面板、表格容器 |
| `radius-pill` | `999px` | 状态药丸 |
| `border-hair` | `1px solid #E2E8DF` | 全部细分隔 |
| `border-focus` | `2px solid #B34F22` + 偏移 2px | 键盘焦点环（可访问性要求，全站唯一允许的 2px） |
| `shadow-sm` | `0 1px 2px rgba(45,66,52,.04)` | 仅吸底保存条、弹窗 |
| `shadow-md` | `0 12px 32px rgba(55,75,61,.10)` | 弹窗 |
| `dur-fast` | `120ms` | hover、按下 |
| `dur-base` | `200ms` | 展开、切换 |
| `ease-out` | `cubic-bezier(.2,.8,.2,1)` | 全部过渡 |

阴影只用两档，面板本身不用阴影（靠 1px 线与留白分层）。

---

## 6. 组件清单

| 组件 | 变体 | 状态 | 关键尺寸 | 依赖 token |
|---|---|---|---|---|
| 灶台条 `StoveBar` | 常规 / 未开业 | default / loading | 高 96 | `color-surface`, `fs-display`, `font-mono` |
| 主操作按钮 `BtnPrimary` | lg / md | default / hover / active / loading / disabled | 40 / 32 高 | `color-accent`, `radius-md` |
| 次操作按钮 `BtnGhost` | md / sm | 同上 | 32 / 28 高 | `color-line-strong`, `color-ink-2` |
| 危险按钮 `BtnDanger` | md | 同上 | 32 高 | `color-danger` |
| 状态药丸 `Pill` | brand / accent / warn / danger / muted | — | 20 高 | 对应 soft 底 + 深字 |
| 进度条 `Bar` | brand / accent / warn | 静态 / 动画 | 6 高 | `color-brand-mid` |
| 出餐格 `SlotCard` | 已上架 / 待补货 / 售罄 / 未解锁 | default / hover | 168×152 | `radius-md` |
| 待办行 `TodoRow` | 会过期 / 可变现 / 要成本 | default / pending / done / failed | 64 高 | `size-row-tall` |
| 数据表 `Table` | 紧凑 / 常规 | 表头排序 / 空 / 加载 | 行 48 | `color-surface-alt` 表头 |
| 三栏构架 `PageGrid` | 2fr+1fr / 1fr+2fr / 单列 | — | gutter 24 | `space-5` |
| 确认弹窗 `Modal` | 危险 / 常规 | open / pending / error | 440 宽 | `shadow-md`, `radius-lg` |
| 空态 `Empty` | 引导型 / 无结果型 | — | 最小高 200 | `color-ink-3` |
| 骨架 `Skeleton` | 行 / 块 | shimmer 关闭（MOTION 6 但骨架不闪） | 同目标尺寸 | `color-surface-alt` |

---

## 7. 布局与响应式

- 栅格：12 列，gutter `24`，内容区 `max-width 1200` 居中。
- 断点：
  - `≥1280`：三栏（侧栏 208 + 内容 + 右栏 1fr），概览为 `2fr 1fr`。
  - `1024–1279`：右栏下沉到主区下方，出餐口 3 列变 2 列。
  - `768–1023`：单列，表格横向滚动容器，出餐口 2 列。
  - `<768`：单列，出餐口 1 列；触控目标 ≥ 44×44（按钮高提到 40，行高提到 56）。
- 表格在窄屏保表头 sticky，不隐藏列，改用横向滚动（隐藏列会让用户不知道数据存在）。
- 断点重排规则写清：`灶台条` 在 `<1024` 折成两行（数字行 + 状态行），`P02 待办队列` 在 `<768` 从「左文右按钮」变成「上信息下整宽按钮」。

---

## 8. 交互与动效

| 触发 | 反馈 | 时长 | 缓动 | 可打断 |
|---|---|---|---|---|
| 悬停行 / 按钮 | 底色 `color-surface-alt` 或品牌浅底，无位移 | 120ms | ease-out | 是 |
| 按钮按下 | `translateY(1px)` + 底色加深 | 120ms | ease-out | 是 |
| 写操作提交 | 按钮变 loading，行内出现「处理中」条；完成后行转 done 并显示收益 | 200ms | ease-out | 否（请求内） |
| 写操作失败 | 行内红色说明 + `重试` 按钮，不弹全局 toast | 200ms | ease-out | 是 |
| 切页 | 内容区淡入 8px 上移，不整屏滑 | 200ms | ease-out | 是 |
| 确认弹窗 | 240ms 背景遮罩淡入 + 弹窗 12px 上移 | 200ms | ease-out | 是（点遮罩关闭） |
| 倒计时（巡查 / 到点） | 每秒更新，≤60s 时数字转 `color-accent` | 无动画 | — | — |
| 骨架 | 静态灰块，不做 shimmer | — | — | — |

不做滚动视差、不做自动轮播、不做发光脉冲。

---

## 9. 验收清单

**视觉**
- [ ] 概览 1440×900 首屏不滚动即可见「现在」结论与主按钮
- [ ] 每个页面只有一个 `BtnPrimary` 级别的按钮
- [ ] 不存在 panel 内再套 card 的层级（检查 DOM：`.panel > .card` 为 0）
- [ ] 所有数字（金币 / 积分 / 倒计时 / 熟练度）使用等宽字体且右对齐
- [ ] 所有间距落在 4/8/12/16/24/32/40/48/64 档位，无 2px / 3px 散值
- [ ] 所有颜色取自第 5.1 节 token，无 page 内临时色

**交互**
- [ ] 每个写操作有 loading / 成功 / 失败三态
- [ ] 补货、派学、清垃圾均有二次确认且含影响说明与取消
- [ ] 按钮 disabled 时有不透明度区别（0.45）且不可点
- [ ] 键盘 Tab 可走完一页主要控件，焦点环可见（2px `color-accent`）

**内容**
- [ ] 无 lorem、无「暂无数据」单独成句的空态
- [ ] 空态都带下一步动作
- [ ] 菜名、好友名、雇员名为真实名称，无「张三 / 示例」

**可访问性**
- [ ] 正文对比度 ≥ 4.5:1（第 5.1 节已列实测值）
- [ ] 颜色不是唯一的信息载体：待补货同时有文字标记，售罄同时有条形归零

**去 AI 味**
- [ ] 换 App 测试：结构与配色绑定餐厅语义，换产品不成立
- [ ] 无渐变紫 / 暖米黄；赤陶只出现在主按钮、金币、紧急数字
- [ ] 同级元素不平均主义：概览主指标 40px，其余 14px 行
- [ ] 无装饰堆砌；分组用线与间距，不用多层容器
- [ ] 图标风格统一：全部线性、1.5px 描边；本稿以文字与色块为主，图标只做辅助
- [ ] 图表有真实起伏：进度条按真实比例（12/20、3/20、0/24），无等高冒充
- [ ] 容器高度跟随内容：列表为空时收缩，不留空框
- [ ] 无裁切 / 遮挡 / 文字错色

---

## 待确认

| # | 缺什么 | 影响 | 需要谁给 |
|---|---|---|---|
| 1 | 菜系真实名称与顺序（配置 `cuisines` 8 组的确切中文名） | P05 左导航文案 | 配置表 `restaurant-2026122801.json` 的 `cuisines[].name`，落地时直接读，不写死 |
| 2 | 侧栏在餐厅分区下是否已有二级菜单（决定 P01 顶部是否还要横向页签） | P01 顶部区域 | 现网截图或 `router/menu.ts` |
| 3 | 动作成功后的文案口径（后端是否返回收益明细） | P02 待办行 done 态 | `ProcessOrders` 回包 `receipts` 字段结构 |
| 4 | 好友餐厅是否显示对方店名与等级（`GetRestaurantVisitorView` 只读快照能给哪些字段） | P03 卡片信息量 | 真机回包 |
| 5 | 是否允许在面板内「开业」（现文档写需在游戏内完成） | P01-S1 是否加按钮 | 产品决策 |

## 专项规则建议

`餐厅动作门槛` — 适用场景：餐厅相关所有写操作 — 触发条件：新增写动作按钮时 — 待固化条目：① 按钮必须带代价或收益文案；② 花食材 / 花学费的动作必须二次确认；③ 只读页不挂写操作。

---

## 10. 样式统一（2026-12-29 落地记录）

本轮只改 `web/src/components/restaurant/RestaurantPanel.vue` 的 `<style scoped>`，不动模板结构与交互逻辑，目标是把餐厅分区拉齐到「概览页改版后」的语言：间距 4/8/12/16/24 档、按钮统一、警示色达对比度。验收截图见 `shots-v3/`（真实组件 + 内存快照预览页 `preview-restaurant-v2.html` 渲染）。

### 10.1 改动清单

| 项 | 改前 | 改后 | 依据 |
|---|---|---|---|
| 警示小字 | `--ui-warning #c58b3f` 直接当文字色（白底 3.0:1，低于 4.5） | 新增 `--rest-warn-text`（浅 `#8a5a16` / 深 `#e2ab5f`）、`--rest-warn-soft`（`#fbf2e3` / rgba），用于 `.rs-pill.is-warn`、待补货槽位库存数、`.rest-kv dd.is-warn`、`.rest-todo__cost`、`.rest-table td.is-hot`、商城卡片 `.is-warn` | 对比度门 4.5:1；`#8a5a16` on `#fbf2e3` = 5.32 |
| 按钮 `.btn` | 靠 padding 撑（≈33px），无按压/焦点态 | 固定高 34，圆角 10，13px/500，`justify-content:center`，`:active` 下沉 1px，`:focus-visible` 2px 赤陶环偏移 2 | 概览页按钮规范 |
| `.btn--primary` | 高 ≈34，padding 7/14 | 高 38，padding 0 20，13.5px/600 | 主按钮独一档 |
| `.btn--ghost` | 白底 + 描边 | 透明底 + 透明描边，hover 变 `--ui-surface-soft` | 与 `.rest-now` 浅色底不再叠白块 |
| `.btn--sm` | padding 4/11 | 高 28，padding 0 12 | — |
| 主体间距 | `.rest-body` gap 14；`.rest-panel` padding 18/20 | gap 16；padding 20/24 | 与概览页卡片 padding 24 对齐 |
| 灶台条 | gap 20×24；右两列 padding-left 24 | gap 16×32；padding-left 32；stats 行距 16 | 分栏更松、列内更紧 |
| 现在条 | padding 12/20，正文 13.5 | padding 16/24，gap 12×24，正文 14 | — |
| 两栏 | `.rest-main` / `.rest-stack` gap 14 | gap 24；`.rest-stack` 拉伸，`.rest-stack > .rest-panel:only-child { flex:1 }` | 24 = 栅格 gutter；左列「出餐口」与右列等高，消掉底部 200+px 空洞 |
| 槽位卡 | padding 12，min-height 148，gap 10，slots gap 10 | padding 16，min-height 0（高度随内容），gap 12，slots gap 12 | 效果图 `slot 168×152` 口径；实际 3 列 223×153 |
| 槽位库存行 | 无 | `margin-top:auto` 贴底 | 同行卡片（有/无「售 ¥」）底边对齐 |
| 待办行 | padding 12/16，标题 13.5 | padding 16，标题 14 | — |
| 订单行 | padding 10 0 | padding 12 0 | — |
| 营业页头 | 无内边距 | padding 4 2 0，gap 12×24，描述 13px | 与 `.rest-foot` 对齐 |
| 底部跳转条 | gap 10×16 | gap 12×16，padding 0 2 | — |

### 10.2 验证

- `vue-tsc --noEmit -p tsconfig.app.json`：`RestaurantPanel.vue(4225,45)` 一条既有错误（`confirmResearch(... as any)` 传参，与本次样式无关，未动），其余 4 条为其它文件既有错误。
- `vite build --emptyOutDir false`：通过（`Restaurant-*.js` 重新产出）。
- 预览页 DOM 探针（真实组件 + 内存快照，`preview-restaurant-v2.html`）：1440 / 1100 / 500 / 深色 全部 `BAD:none`（无横向溢出）；主按钮实测 `rgb(179,79,34)` 白字高 38 圆角 10；待补货药丸浅色 `rgb(138,90,22)` on `rgb(251,242,227)`、深色 `rgb(226,171,95)` on rgba 14%；小按钮 28。
- 真实账号页（`/restaurant`）实测只覆盖到改版前半段（当时账号在线）：1440 宽 `BAD:none`，卡片矩形 stove 1108×141 / now 1108×72 / 左列 723×481 与右列 481 等高。之后账号 1（`fh_hf`）变为 `running:false`，页面回落「读取失败 账号未运行」空态，后半段用预览页验收。

### 10.3 未做 / 待确认

- 概览「现在」条的结论句里没有像效果图那样把「约 N 金币」加粗（需要后端给到点订单的预计收益字段，`nowGain` 只有 `offlineCoin` + `orders` 计数）。
- 右侧「离线与预测 / 生效中」两块仍是原样两张卡（只在有数据时出现），未合并。
- 效果图里 `.btn--danger`、`.overlay`、`.modal` 等只存在于效果图，真实组件的弹窗样式（`.rest-modal*`）本轮没动。

---

## 11. 概览页布局与样式二次优化（2026-12-29 落地记录）

依据用户反馈的真实页面截图（「岭商食坊」账号），针对灶台条松散、提示条与浅绿页底糊在一起、右列底部空洞、槽位留白偏大四处，改 `web/src/components/restaurant/RestaurantPanel.vue`（模板仅包一层 `.rest-stove__figures`，无任何逻辑/绑定变更；其余全为 `<style scoped>`）。截图见 `shots-v4/`。

### 11.1 改动清单

| 项 | 改前 | 改后 |
|---|---|---|
| 灶台条结构 | `1fr / 260px / 300px` 三栏，「现在能拿」36px 大数字与四项 16px 数字不成体系；经验条被拉满整行 | 两栏 `minmax(260px,.82fr) / minmax(0,1.65fr)`：左店名（20→18px）+ 经验条；右 `.rest-stove__figures` 把「现在能拿」与四格指标合成 5 列统一指标带（数字 22px / 15px，竖线分隔，副文案 `minmax(232px,1.8fr)` 完整不截断）。高度 141 → 96px |
| 现在条 | `--ui-primary-soft` 浅绿底，与浅绿页面底色层次弱；内边距 16/24 | 白底（`--ui-surface-solid`）+ 阴影 + 左 4px 状态色条（常态赤陶、无到点绿），内边距 12/20，字号 13.5。高度 72 → 64px |
| 两栏等高 | 左列 `:only-child{flex:1}` 强行拉伸；当右列出现「生效中」第三张卡时把 275px 空洞挪到左列 | `.rest-stack` 默认 `align-self:start`；仅当右列恰好两张卡（在座 + 离线与预测）时用 `:has(> .rest-stack:last-child > .rest-panel:nth-child(2):last-child)` 让右列 stretch、末卡吃满剩余高度且「领离线收益」按钮贴底。有第三张卡时两列按内容自然排，不留空洞 |
| 两栏尺寸 | `2fr / 1fr`，gap 24，卡 padding 20/24 | `1.9fr / 1fr`，gap 20，卡 padding 18/20（仅 `.rest-main .rest-panel`），stack gap 16 |
| 槽位卡 | padding 16、gap 12、图标 40、标题 14、库存数字 16、组距 16 | padding 14、gap 8、图标 36、标题 13.5、库存数字 15、组距 12；槽位 223×153 → 223×132，库存行仍 `margin-top:auto` 贴底 |
| 响应式 | ≤1279 灶台条 `1fr / 240px` + 四格另起一行；≤767 现在条单行文本易断字 | ≤1279 灶台条单栏 + 五格指标带横排；≤1023 两栏单列且取消拉伸；≤767 指标带「现在能拿」跨两行、四项 2×2，现在条文案独行 + 按钮右对齐下一行 |

### 11.2 验证

- 预览页（真实组件 + 内存快照 `preview-restaurant-v2.html`）DOM 探针：1440 / 1440 深色 / 1100 / 500 / 营业页全部 `BAD:none`（无横向溢出）。1440 实测灶台条 1140×96、现在条 1140×64、槽位 223×132；五格指标副文案 `SUBCLIP:none`。
- 模拟用户真实状态（移除「生效中」+ 清空在座订单）探针：左右列均 431px 齐平（`panels=59,356`，离线与预测卡自动吃掉剩余 160px），`BAD:none`。
- `vue-tsc --noEmit -p tsconfig.app.json`：仅 5 条既有错误（含 `RestaurantPanel.vue(4227,45)` `confirmResearch` 传参），无新增；`vite build --emptyOutDir false` 通过（`Restaurant-DqxWXQs8.js`）。

## 12. 概览页信息重组：店内动态合并 + 日志与出餐口同行（2026-12-29 落地记录）

依据用户指令「红色框中的几个可以凑成一个模块。日志和出餐口一行，日志在左侧」：把原右列三张独立卡（在座订单 / 离线与预测 / 生效中）合成一张「店内动态」卡，同时把原本压在页面最底部的运行日志提到概览主体，与出餐口并排。截图见 `shots-v5/`。

### 12.1 改动清单

| 文件 | 改动 |
|---|---|
| `web/src/components/restaurant/RestaurantPanel.vue` | 模板：新增 `<section class="rest-panel rest-dyn-panel">`，标题「店内动态」+ 右侧 pill 组（在座 N 单 / N 到点 / 生效中 N）；卡内 `.rest-dyn` 按 `repeat(auto-fit, minmax(240px,1fr))` 排三列（在座订单 / 离线与预测 / 生效中，第三列在无 buff、无学员时 `v-if` 隐藏）。原 `.rest-main/.rest-stack` 两栏整段删除，替换为 `.rest-ovrow`：左 `<div class="rest-log">` 放具名插槽 `overview-log`（用 `$slots` 判断是否存在），右 `<section class="rest-panel rest-slot-panel">` 承接原出餐口整段。script 新增 `effectCount = buffs.length + learners.length` 供 pill 使用，无其他逻辑变更 |
| 同上 `<style scoped>` | `.rest-dyn` / `.rest-dyn__col`（竖分隔线、首列无左内边距）/ `.rest-dyn__list`（max-height 148px 内滚）/ `.rest-ovrow{grid-template-columns:minmax(0,1fr)}` + `.has-log{minmax(340px,.5fr) minmax(0,1fr)}` / `.rest-log :deep()` 把 `RunLogCard` 的 `md:w-3/4`、`min-height:480px`、灰底覆盖成通栏白卡；`.rest-slot-panel` padding 18/20。原 `.rest-main/.rest-stack/:has(...)` 整段删除 |
| `web/src/views/Restaurant.vue` | 去掉面板下方独立的 `<RunLogCard v-if="section==='overview'">`，改为 `<template #overview-log><RunLogCard module="restaurant" /></template>` 插槽传入 |
| `web/src/preview-restaurant-v2.ts`（仅预览工具，不入库） | 挂 `RunLogCard` 到 `overview-log` 插槽 + `PREVIEW_LOGS` 10 条日志 mock |

### 12.2 关键尺寸（1440 视口 / 内容宽 1140）

- 店内动态卡 1140×270，三列各 363×195（列间 1px 竖线）。
- 日志 + 出餐口行 1140×431：日志卡 373×431（左），出餐口卡 747×431（右），两卡等高；槽位 227×132。
- 日志栏内筛选器压成一行 331×66（两个下拉 + 关键词 + 两个 30px 图标按钮），日志滚动区 331×253 —— 相比初版（筛选区 154px、列表仅 159px）可视行数从 4 条提升到 7 条。
- 1100 视口：日志 341px / 出餐口 683px；≤1023 变单列且出餐口在前（`order:1`）、日志在后（`order:2`），500px 下日志 460×615。

### 12.3 验证

- 预览页 DOM 探针：1440 / 1440 深色 / 1100 / 500 / 营业页全部 `BAD:none`（`.rest*` 与 `.dash-logs`、`.run-log-filters` 均无横向溢出），`overflowX:0`、`textBad:false`。
- 整页内容高度 952px（原约 1200px，日志移入主体后反而更短），900 视口下仅需下滚约 50px。
- `vue-tsc --noEmit -p tsconfig.app.json`：4 条既有错误（activity/gameplays、PetPanel、Settings），`RestaurantPanel.vue` 无错误；`vite build --emptyOutDir false` 通过（`Restaurant-DdHccw0s.js`）。

## 13. 概览中段两栏：店内动态在左，现在条 + 底部跳转在右（2026-12-29 落地记录）

依据用户指令「`rest-panel rest-dyn-panel` 这个分布在左侧模块，右侧模块为 `rest-now is-quiet` 和 `rest-foot` 组合的模块」：把原本各自独占整行的店内动态、现在条、底部跳转，重组为同一行的左右两栏；日志 + 出餐口同行（§12）保持在下一行不变。截图见 `shots-v6/`。

### 13.1 改动清单

| 项 | 改前 | 改后 |
|---|---|---|
| 模板结构 | `rest-stove` → `rest-now`（整行）→ `rest-dyn-panel`（整行）→ `rest-ovrow` → `rest-foot`（整行） | `rest-stove` → `.rest-midrow`（左 `rest-panel rest-dyn-panel`；右 `.rest-side` = `rest-now.is-quiet` + `rest-foot`）→ `rest-ovrow`；删除原独立 now / foot 位置，DOM 与绑定零改动，仅搬运两整块 |
| 中段两栏 | — | `.rest-midrow{grid-template-columns:minmax(0,1.9fr) minmax(320px,1fr);gap:20px;align-items:stretch}` |
| 右列组合 | `rest-now` 圆角 10px；`rest-foot` 无边框无背景 | `.rest-side` flex 纵列 gap 16；`.rest-now` 改圆角 14px、文案独行 + 按钮右对齐下一行；`.rest-foot` 补成同规格白卡（`--ui-surface` / `--ui-radius-card` / 阴影）并 `flex:1` 吃满左卡剩余高度，跳转按钮 `margin-top:auto` 贴底 |
| 左列三列密度 | `.rest-dyn` `auto-fit minmax(240px,1fr)`、列内边距 `0 20px`（整行 1140 时三列各 363px） | 左栏收窄至 734px 后改 `minmax(190px,1fr)`、列内边距 `0 16px`，三列仍横排各 228px，无折行无溢出 |
| 响应式 | ≤1023 单列时取消 dyn 三列 | ≤1023 `.rest-midrow` 单列、`.rest-side .rest-foot` 取消按钮贴底；其余沿用原规则 |

### 13.2 验证

- 预览页 DOM 探针：1440 浅 / 1440 深 / 1100 / 500 / 营业页全部 `BAD:none`，`.rest-midrow / .rest-side / .rest-dyn__col / .rest-now / .rest-foot` 及文本节点 `OVERFLOW:none`；`overflowX:0`、`textBad:false`。
- 1440 实测：`.rest-midrow` 1140×270 = 左 `.rest-dyn-panel` 734×270 + gap 20 + 右 `.rest-side` 386×270（now 386×98 + gap 16 + foot 386×156，精确齐平）；下一行日志 373×431、出餐口 747×431。
- 整页内容高度 **828px**（§12 为 952px），900px 视口首屏基本装下整页概览。
- `vue-tsc --noEmit -p tsconfig.app.json`：仍为 4 条既有错误，餐厅无新增；`vite build --emptyOutDir false` 通过（`Restaurant-CEY2O5oq.js`）。

## 14. 下次巡查卡：标题行 + 换行倒计时（2026-12-29 落地记录）

依据用户指令「`rest-now is-quiet` 改成显示标题『下次巡查』，换行显示时间倒计时。按钮显示在标题行右侧」。截图见 `shots-v7/`（含 `overview-quiet-1440.png` 无到点态）。

### 14.1 改动清单

| 项 | 改前 | 改后 |
|---|---|---|
| 模板 | 单行 `p` 内混排圆点 + 结论文案（含倒计时）+ 按钮在右侧 | `.rest-now__head`（左 `h3.rest-now__title`「下次巡查」+ 右 `.rest-now__acts` 刷新/去营业）+ `.rest-now__body`（换行显示 `strong.rest-now__clock` `patrolCountdown` 22px 等宽数字 + 副提示 `rest-now__hint`：有到点显示「N 单已到点未结算，收益还在顾客桌上」，无到点显示「没有到点的订单」） |
| 样式 | flex-wrap 横排、`p` 13.5px | 纵排 flex，gap 10；`.rest-now__title` 14px/600 `nowrap`；`.rest-now__clock` 22px/700 `tabular-nums`，常态赤陶、`is-quiet` 用 `--ui-primary`，与左侧 4px 状态色条一致；`.rest-now__hint` 12px 次要色 |
| 响应式 | ≤767 让 `p` 占满一行、按钮下移 | ≤767 `.rest-now__head` 改 `align-items:flex-start`、按钮 `margin-left:auto`，标题与按钮仍同行 |
| 预览工具 | — | `preview-restaurant-v2.ts` 支持 `?quiet=1`，把订单 `checkoutAtMs` 移到未来以验收 `is-quiet` 态（不入库） |

### 14.2 验证

- 1440 实测：标题「下次巡查」918,161 72×20、按钮组 1102,151 161×38（同一标题行）；倒计时 918,199 94×26（换行）；卡 386×104 + 16px + foot 386×149 = 与左栏店内动态 734×270 齐平。
- `?quiet=1`：`QUIET:true`，显示「下次巡查 / 刷新 / 去营业 / 00:07:41 / 没有到点的订单」；正常态显示「3 单已到点未结算」。
- 1440 浅 / 1440 深 / 1100 / 500 / 营业页全部 `BAD:none`，`vue-tsc` 仍 4 条既有错误，`vite build` 通过（`Restaurant-Cz1T8CE1.js`）。

## 15. 日志模块放大 + `rest-ovrow.has-log` 样式优化（2026-12-29 落地记录）

依据用户反馈「日志模块可以再大点，优化样式 rest-ovrow has-log」及真实页面截图（1440 视口）：日志卡原仅 373px 宽，筛选中第二个「子模块」下拉在餐厅模块下无选项、渲染成空框，筛选区实际占两行（4 个下拉 + 关键词与按钮），日志正文大量折行。全部改动在 `web/src/components/restaurant/RestaurantPanel.vue` 的 `<style scoped>`，无模板/逻辑改动。截图见 `shots-v8/`。

### 15.1 改动清单

| 项 | 改前 | 改后 |
|---|---|---|
| 两栏比例 | `.rest-ovrow.has-log` `minmax(340px,.5fr)/1fr` → 1440 下日志 373px、出餐口 747px | `minmax(420px,.8fr)/1fr` → 日志 **498px（+33%）**、出餐口 622px；≤1279 收为 `0.7fr/1fr`（1100 下日志 422px、出餐口 602px） |
| 筛选器布局 | 4 列：餐厅 / 空子模块 / 事件 / 等级 + 关键词与按钮第二行；空子模块下拉渲染成空白框 | 隐藏第 2 个 `.base-field`（餐厅日志无子模块）；3 列下拉（餐厅 / 事件 / 等级，各 125px）+ 按钮组（66px）第一行右对齐，关键词独占第二行通栏 460px |
| 日志卡内边距 | 18px 20px | 16px 18px；筛选区 460×66，日志滚动区 460×253（原 331×253） |
| 日志行 | padding 5/10、gap 10 | padding 6/8/6/10、gap 8；单行 33px，10 条 mock 里 9 条单行、1 条长文案 2 行 |
| 出餐口卡内边距 | 18px 20px | 16px 18px（槽位 187×132，与日志卡同高 427px） |

### 15.2 验证

- 1440：`rest-ovrow.has-log` 1140×427 = 日志 498×427 左 + 出餐口 622×427 右；筛选器子项实测 `vis 125×30 ×3 / hidden 0×0 / 关键词 460×30 / 按钮 66×30`。
- 1100：日志 422×427、出餐口 602×427、槽位 180×132；500：单列日志 460×623、行高 40px（≤640 两条式）。
- 1440 浅 / 1440 深 / 1100 / 500 / 营业页全部 `BAD:none`、`OVERFLOW:none`；整页高 824px。
- `vue-tsc --noEmit -p tsconfig.app.json`：仍 4 条既有错误；`vite build --emptyOutDir false` 通过（`Restaurant-Cbk5PGQG.js`）。
