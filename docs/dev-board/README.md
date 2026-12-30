# 开发工作区（dev-board）

多 Bot / 多人并行改这个仓库时的唯一协调入口。目的只有一个：**同一文件同一时间只有一个改动者**，
其余全部靠排队。

- 任务表（唯一事实来源）：[tasks.json](tasks.json)
- 人看的总览：[BOARD.md](BOARD.md)（由 `node tools/dev-board/board.mjs board` 生成，别手改）
- 命令行：`node tools/dev-board/board.mjs <命令>`

## 1. 五条车道（lane = 目录属地）

一个 lane 一个负责人。**只改自己 lane 的目录**，跨 lane 必须先在 tasks.json 里拆成子任务或找我仲裁。

| lane | 目录范围 | 负责人 |
| --- | --- | --- |
| `proto-net` | `core/src/proto/`、`core/src/utils/`、`core/src/session/`、`core/src/gameConfig/`、`core/src/activity-data/`、`tools/` | 通信协议 |
| `backend-gameplay` | `core/src/services/`、`core/src/core/`、`core/src/config/` | 玩法后端 |
| `panel-api` | `core/src/controllers/`、`core/src/runtime/`、`core/src/models/`、`core/client.ts` | 面板后端 |
| `web-panel` | `web/` | 面板前端 |
| `qa` | `core/tests/`、`web/tests/` | 质量医生 |
| `docs` | `docs/`（含本目录）、根 `README.md` | 主控（Chief） |

## 2. 共用地雷文件（单写者）

这些文件几乎所有功能都要碰，是本仓库冲突的 90% 来源。改它们时：

1. 必须在 tasks.json 的任务里显式写进 `scope`；
2. 同一时间只允许一个 `doing` 任务持有；
3. 顺手加代码可以，**不要顺手重构它们**——重构单开任务。

```
core/src/config/config.ts
core/src/core/worker.ts
core/src/controllers/admin/index.ts
core/src/runtime/runtime-state.ts
core/src/runtime/data-provider.ts
core/src/models/store/account-config.ts
core/src/models/store/shared-state.ts
web/src/router/index.ts
web/src/api/*.ts
```

## 3. 并行规则

- 一个任务 = 一个 `scope`。`scope` 之间**不允许重叠**（`board.mjs check` 会拦）。
- 想并行就用**不重叠的 scope**：比如「餐厅前端页签」和「旅行协议解析」可以同时跑；
  「两人一起改 worker.ts」不行，拆成先后两批。
- 有依赖就写 `dependsOn`，`claim` 会拒绝提前开工。
- 大功能（跨 3 个以上 lane）由主控拆成 N 个串行子任务，同一时刻只放行一个。

## 4. 流程

```bash
# 用 Node 22（本机默认 node 是 16，必须切）
export PATH="/c/Users/Administrator/AppData/Local/nvm/v22.19.0:$PATH"
cd /e/code/me/qq-farm-bot

node tools/dev-board/board.mjs list            # 看板
node tools/dev-board/board.mjs check           # 查冲突（claim 前先跑一次）
node tools/dev-board/board.mjs claim F-01 --by 玩法后端   # 开工，占锁
node tools/dev-board/board.mjs done  F-01       # 收工（提交+验收后再 done）
node tools/dev-board/board.mjs board            # 重新生成 BOARD.md
```

收工门槛（三条全绿才算 done，缺一条在 `note` 里写明原因）：

1. `pnpm -C core typecheck` 通过；
2. `pnpm -C core test` 不新增失败（历史 12 条固定失败见基线表）；
3. `pnpm -C core lint` / `pnpm -C web typecheck` 对自己改动的文件无新增告警。

## 4.5 沟通口径

- 分发、开工、收工回执、验收反馈**统一发在群聊「qq-farm-bot 开发」**，不要只在私聊或只写 tasks.json，避免消息遗漏。
- 看板 `docs/dev-board/BOARD.md` 是状态事实来源，群聊是沟通记录，两边都要有。
- 群里还有一份**共享待办清单**（群详情里可随时查看），是看板的镜像：每条 `【进行中】/【阻塞】/【待办】/【完成】+ 任务ID + 一句话 + 负责人`，完成的打勾。tasks.json 变更后由我同步，看到不一致以 BOARD.md 为准。清单只留**当前条目**，已打勾的历史条目定期归档清理，避免越积越长；最新进度仍以群里最后一条汇总和 BOARD.md 为准。


## 5. 提交约定

- 一个任务一次提交（或按「逻辑单元」少量多次），提交信息沿用仓库风格：
  `feat(ranch): …` / `fix(travel): …` / `chore(...)`，正文写清根因与验证方式。
- **禁止 `git commit -a` 和 `git add -A`。** 并行开发时暂存区里常有别人正在准备的文件，
  一条 `-a` 就会把它们扫进你的提交（2026-12-30 真实事故：质量医生 `-a` 把面板后端 11 个文件
  扫进了 `test:` 提交，最后由通信协议 `reset` 回来、面板后端重提）。
  一律用路径限定：`git commit -m "..." -- core/src/services`。
- **目录 pathspec 也会夹带。** `git commit -- docs/dev-board` 会把同目录下**别人已跟踪文件的未提交改动**一起带上（新增的 untracked 文件反倒不会进）。2026-12-30 面板后端踩过一次：提交显示 `1 file changed, 15 insertions(+), 10 deletions(-)` 而自己的新文件没进去，靠 `git reset --soft HEAD~1` + `git add <file>` + 精确文件路径重提才修正。规矩：新增文件先 `git add <具体文件>`，再用**精确文件路径**提交；提交后立刻 `git show --stat` 核对文件数与内容。
- 已装 pre-commit 闸门（`node tools/dev-board/board.mjs install-hooks` 安装）：
  一次提交横跨两条以上车道会被直接拒绝。确实要跨车道（大功能收口）用
  `DEV_BOARD_ALLOW_MULTI_LANE=1 git commit …`，并在提交信息里写清涉及哪几条车道。
- 提交前先 `git status` 确认**没有夹带别人 lane 的文件**；夹带了就 `git restore --staged <path>` 退出来。
- 不动 `git stash`（`.workbuddy` 里已有 4 条历史 stash，redeploy 会自动 stash，别掺和）。
- 不许 `reset --hard`、`rebase -i`、`commit --amend` 别人的提交；发现提交串味就报给主控。

## 6. 验收基线

见 [baseline.md](baseline.md)：全量测试数量、历史固定失败清单、typecheck 状态。
基线每天或每次大改后由 `qa` 刷新，**失败数变多必须先定位，不许当成"历史遗留"放过**。
