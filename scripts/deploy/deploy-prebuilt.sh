#!/usr/bin/env bash
# 服务器端：用本机上传的预构建产物组装镜像并上线。
# 由 upload-artifacts.py 通过 SSH 上传到 /root/servers/deploy-prebuilt.sh 后调用。
# 与 redeploy.sh 的区别：跳过服务器上的 vite / tsc 编译，只做依赖安装 + COPY + 重启 + 验证。
#
# 用法: bash deploy-prebuilt.sh <BUILD_ID>
#   BUILD_ID 是产物目录名（/root/docker/qq-farm-bot/.prebuilt/<BUILD_ID>/）
# 结束时写 __UPLOAD_DONE__ rc=<0|1>，供本机轮询判断。
set -uo pipefail

APP_DIR="${APP_DIR:-/root/docker/qq-farm-bot}"
BACKUP_DIR="${BACKUP_DIR:-/root/backups}"
LOG="${LOG:-/tmp/deploy-prebuilt.log}"
BUILD_ID="${1:-latest}"
PID_FILE="${PID_FILE:-/tmp/deploy-prebuilt.pid}"

RED=$'\033[31m'; GRN=$'\033[32m'; YEL=$'\033[33m'; CYN=$'\033[36m'; BLD=$'\033[1m'; RST=$'\033[0m'
step() { printf '\n%s==> %s%s\n' "$BLD$CYN" "$*" "$RST"; }
ok()   { printf '%s  OK  %s%s\n' "$GRN" "$*" "$RST"; }
err()  { printf '%s FAIL %s%s\n' "$RED" "$*" "$RST"; }
warn() { printf '%s WARN %s%s\n' "$YEL" "$*" "$RST"; }
die()  { err "$*"; echo "__UPLOAD_DONE__ rc=1"; exit 1; }

echo $$ > "$PID_FILE" 2>/dev/null || true
trap 'rm -f "$PID_FILE"' EXIT
START_TS=$(date +%s)

PREBUILT="$APP_DIR/.prebuilt/$BUILD_ID"

step "0/6 环境检查"
[ -d "$APP_DIR/.git" ] || die "$APP_DIR 不是 git 仓库"
cd "$APP_DIR" || die "无法进入 $APP_DIR"
echo "应用目录: $APP_DIR"
echo "产物批次: $BUILD_ID"
[ -d "$PREBUILT" ] || die "产物目录不存在: $PREBUILT"
[ -f "$PREBUILT/core/Dockerfile.prebuilt" ] || die "缺 Dockerfile.prebuilt"

# 关键：服务器本地的 docker-compose.override.yml 才是权威配置（web-net 网络、
# healthcheck 用 127.0.0.1、ports reset、mem_limit 600m）。一旦显式用 -f 指定
# 文件，compose 就不会自动加载它；漏掉会导致容器不在 web-net、nginx 解析不到
# upstream "qq-farm-bot" 而进入重启循环（2026-12-07 实测事故）。
# 因此必须三层叠加：主 compose + 服务器 override + 预构建 override（最后覆盖 dockerfile）。
[ -f docker-compose.override.yml ] || die "缺 docker-compose.override.yml（web-net/healthcheck 配置在其中）"
COMPOSE_ARGS="-f docker-compose.yml -f docker-compose.override.yml -f docker-compose.prebuilt.yml"

# 把预构建产物摆放成 Dockerfile 期望的布局：
#   .prebuilt/<BUILD_ID>/_artifacts/*        -> APP_DIR/_artifacts/
#   .prebuilt/<BUILD_ID>/docker-compose.prebuilt.yml -> APP_DIR/
#   .prebuilt/<BUILD_ID>/core/Dockerfile.prebuilt    -> APP_DIR/core/Dockerfile.prebuilt
step "1/6 备份当前 compose 与 Dockerfile"
TS="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"
cp -f docker-compose.yml "$BACKUP_DIR/compose-prebuilt.${TS}" 2>/dev/null && ok "compose -> $BACKUP_DIR/compose-prebuilt.${TS}"
cp -f core/Dockerfile "$BACKUP_DIR/Dockerfile-orig.${TS}" 2>/dev/null && ok "Dockerfile -> $BACKUP_DIR/Dockerfile-orig.${TS}"

step "2/6 摆放预构建产物"
mkdir -p "$APP_DIR/_artifacts"
# 先清旧产物，避免已删除的 chunk 残留（本地构建每次全量覆盖）
find "$APP_DIR/_artifacts" -mindepth 1 -maxdepth 1 -exec rm -rf {} + 2>/dev/null || true
cp -a "$PREBUILT/_artifacts/." "$APP_DIR/_artifacts/" || die "复制 _artifacts 失败"
cp -f "$PREBUILT/docker-compose.prebuilt.yml" "$APP_DIR/docker-compose.prebuilt.yml" || die "复制 compose override 失败"
cp -f "$PREBUILT/core/Dockerfile.prebuilt" "$APP_DIR/core/Dockerfile.prebuilt" || die "复制 Dockerfile 失败"
echo "产物清单:"
find "$APP_DIR/_artifacts" -maxdepth 1 -printf '    %f\n' | sort
if [ -f "$APP_DIR/_artifacts/BUILD_INFO" ]; then
  echo "  构建信息: $(head -1 "$APP_DIR/_artifacts/BUILD_INFO")"
fi

step "3/6 构建镜像（仅 COPY，跳过 vite/tsc）"
BUILD_LOG="/tmp/build-prebuilt-${TS}.log"
BUILD_TS=$(date +%s)
docker compose $COMPOSE_ARGS build >"$BUILD_LOG" 2>&1 &
BUILD_PID=$!
while kill -0 "$BUILD_PID" 2>/dev/null; do
  sleep 8
  LAST=$(grep -E '^#[0-9]+ ' "$BUILD_LOG" | tail -1)
  [ -n "$LAST" ] && echo "  ... ${LAST:0:110}"
done
wait "$BUILD_PID"
BUILD_RC=$?
if [ "$BUILD_RC" -ne 0 ]; then
  tail -40 "$BUILD_LOG"
  die "镜像组装失败，日志 $BUILD_LOG"
fi
ok "镜像组装完成（$(( $(date +%s) - BUILD_TS ))s，日志 $BUILD_LOG）"

step "4/6 重启容器"
UP_OK=0
for attempt in 1 2 3; do
  if timeout 300 docker compose $COMPOSE_ARGS up -d --force-recreate 2>&1 | tail -5; then
    UP_OK=1
    break
  fi
  echo "  第 ${attempt} 次 compose up 未成功，10 秒后重试"
  sleep 10
done
[ "$UP_OK" -eq 1 ] || die "容器无法启动"
ok "容器已启动"

step "5/6 等待健康检查"
HEALTH=unknown
for i in $(seq 1 60); do
  HEALTH=$(docker inspect -f '{{.State.Health.Status}}' qq-farm-bot 2>/dev/null || echo missing)
  [ "$HEALTH" = "healthy" ] && break
  [ "$HEALTH" = "missing" ] && die "容器不存在"
  sleep 3
done
if [ "$HEALTH" = "healthy" ]; then ok "容器 healthy"; else err "容器状态 $HEALTH（继续验证）"; fi

step "6/6 nginx reload + 端到端验证"
NGX_OK=0
if docker exec nginx-gateway nginx -t >/dev/null 2>&1; then
  if docker exec nginx-gateway nginx -s reload >/dev/null 2>&1; then
    ok "nginx reloaded"; NGX_OK=1
  else
    warn "nginx reload 失败"
  fi
else
  warn "nginx -t 校验不通过"
fi
if [ "$NGX_OK" -eq 0 ]; then
  warn "改为重启 nginx-gateway"
  docker restart nginx-gateway >/dev/null 2>&1 && ok "nginx-gateway 已重启" || err "nginx-gateway 重启失败"
  for _ in $(seq 1 10); do docker exec nginx-gateway nginx -t >/dev/null 2>&1 && break; sleep 1; done
fi
sleep 2

D="farm.yisuu.com.cn"
FAIL=0
chk() {
  local name="$1" want="$2"; shift 2
  local code
  code=$(curl -s -o /dev/null -w '%{http_code}' --resolve "$D:443:127.0.0.1" --max-time 15 "$@")
  if [ "$code" = "$want" ]; then ok "$name HTTP $code"; else err "$name HTTP $code（期望 $want）"; FAIL=1; fi
}
chk "首页"           200 "https://$D/"
chk "game-version"   200 "https://$D/api/game-version"
chk "socket.io 握手" 200 "https://$D/socket.io/?EIO=4&transport=polling"
chk "WebSocket 升级" 101 -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
    -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
    "https://$D/socket.io/?EIO=4&transport=websocket"
echo "    版本接口: $(curl -s --resolve "$D:443:127.0.0.1" --max-time 10 "https://$D/api/game-version")"

# 容器内产物核对
if docker exec qq-farm-bot sh -c 'test -f BUILD_INFO.txt' >/dev/null 2>&1; then
  ok "容器内 BUILD_INFO: $(docker exec qq-farm-bot sh -c 'head -1 BUILD_INFO.txt' 2>/dev/null)"
else
  warn "容器内没有 BUILD_INFO.txt（可能不是预构建镜像）"
fi
if docker exec qq-farm-bot sh -c 'grep -q friend_item_auto_place dist/models/store/account-config.js 2>/dev/null || grep -rql friend_item_auto_place dist 2>/dev/null | head -1' >/dev/null 2>&1; then
  ok "自动投放代码已在镜像内"
else
  err "自动投放代码未在镜像内"
  FAIL=1
fi

if [ "$FAIL" -ne 0 ]; then
  err "验证有失败项，容器日志尾部："
  docker logs --tail 30 qq-farm-bot 2>&1 | sed 's/^/    /'
fi

COST=$(( $(date +%s) - START_TS ))
printf '\n%s完成，耗时 %d 分 %d 秒%s\n' "$BLD" $((COST/60)) $((COST%60)) "$RST" 2>/dev/null || true
echo "提示: 容器重启后账号不会自动启动，需到面板手动点「启动」。"
echo "__UPLOAD_DONE__ rc=$FAIL"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
