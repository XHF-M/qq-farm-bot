# 开发看板

> 自动生成，别手改。改 [tasks.json](tasks.json) 后跑 `node tools/dev-board/board.mjs board`。

## 进行中

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| C-01 | 玩法后端 WIP checkpoint：services/core/config 的 22 个未提交文件验证后提交 | 玩法后端 | - | 只 git add 自己 lane 的文件；不许 git add -A |
| C-02 | 面板后端 WIP checkpoint：controllers/runtime/models/types 的 11 个未提交文件验证后提交 | 面板后端 | - | controllers/admin/index.ts 是共用地雷文件，本批独占 |
| C-03 | 面板前端 WIP checkpoint：web 的 40 个未提交文件（含 3 个 web/tests）验证后提交，并修掉 4 个 web typecheck 错误 | 面板前端 | - | 验收标准：pnpm -C web typecheck 归零 |
| C-04 | 通信协议 WIP checkpoint：11 个 proto 同步改动 + 2 个下载脚本验证后提交 | 通信协议 | - | proto 只同步官方版本，不许夹带业务改动 |
| C-05 | 测试用例 WIP checkpoint：22 个 core/tests 未提交文件验证后提交 | 质量医生 | - | 餐厅 9 个、旅行 3 个、交互记录等新用例；跑通再提交，失败的要说明。web/tests 归面板前端（C-03） |
| C-06 | 文档与设计稿入库：docs 改动 + 3 个 .miora 设计稿 + .preview 截图是否入库决策 | Chief | - | .preview/ 已被 gitignore 忽略，只做说明不改策略 |

## 待办

| ID | 任务 | 负责人 | 依赖 | 备注 |
| --- | --- | --- | --- | --- |
| D-01 | 12 条历史失败用例定性：按 5 组给出真 bug / 用例过期 / 环境相关的结论（只读分析，先不改代码） | 质量医生 | C-05 | 产物 docs/dev-board/triage-12.md，每条给归属车道 |
| F-04 | 概览页面布局优化：对齐 docs/overview-redesign/shots 的效果图 | 面板前端 | C-03 | Dashboard.vue 已有 920 行 WIP，先确认当前改动是否就是要的效果 |
| F-03 | 餐厅面板 UI 对齐 docs/restaurant-redesign/shots-v8 效果图 | 面板前端 | C-03,C-01 | v2…v8 六版效果图，以 v8 为准 |
| F-01 | 餐厅玩法行为确认：5 个自动化开关默认关、12 个接口边界、额度与队列 | 玩法后端 | C-01 | 已有 9 个 restaurant 用例，先看覆盖缺口再补 |
| F-02 | 穿书旅行收口：travel 协议字段与消费方一致性、顺风车/带物配置 | 玩法后端 | C-01,C-04 | protocol 侧由通信协议配合，协调走任务板 |

## 阻塞

_空_

## 已完成（最近 10 条）

_空_

## 车道分工

| lane | 负责人 | 目录范围 |
| --- | --- | --- |
| `proto-net` | 通信协议 | `core/src/proto/**`<br>`core/src/utils/**`<br>`core/src/session/**`<br>`core/src/gameConfig/**`<br>`core/src/activity-data/**`<br>`tools/**` |
| `backend-gameplay` | 玩法后端 | `core/src/services/**`<br>`core/src/core/**`<br>`core/src/config/**` |
| `panel-api` | 面板后端 | `core/src/controllers/**`<br>`core/src/runtime/**`<br>`core/src/models/**`<br>`core/src/types/**`<br>`core/client.ts` |
| `web-panel` | 面板前端 | `web/**` |
| `qa` | 质量医生 | `core/tests/**`<br>`web/tests/**` |
| `docs` | Chief | `docs/**`<br>`README.md` |
