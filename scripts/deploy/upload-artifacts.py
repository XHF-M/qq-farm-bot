#!/usr/bin/env python3
"""把本机预构建产物打包上传到服务器，触发预构建镜像组装上线。

本地构建由 npm script `deploy:upload` 的 Node 入口完成，本脚本负责：
  1. 把 web/dist、core/dist、contract/dist 与运行时资源打成 tar.gz
  2. 生成 BUILD_INFO（commit / 时间 / 产物清单），便于上线后核对版本
  3. SFTP 上传压缩包与服务器端部署脚本
  4. 远端 setsid 后台组装镜像 + 重启 + 验证，本机增量跟进日志

**本机断网 / 关窗口不会中断部署**，重跑可 --attach 续看进度。

用法：
    python scripts/deploy/upload-artifacts.py
    python scripts/deploy/upload-artifacts.py --attach      # 不重新上传，只续看
    python scripts/deploy/upload-artifacts.py --build-only  # 只打包上传，不触发上线
"""
from __future__ import annotations

import argparse
import hashlib
import os
import subprocess
import sys
import tarfile
import time
from datetime import datetime
from pathlib import Path

try:
    import paramiko
except ImportError:                                       # pragma: no cover
    sys.exit("缺少 paramiko，用系统 Python 3.11：pip install paramiko")

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
import redeploy  # noqa: E402  （复用 load_conf / connect / sh / run_channel）

REMOTE_DEPLOY = "/root/servers/deploy-prebuilt.sh"
REMOTE_LOG = "/tmp/deploy-prebuilt-current.log"
REMOTE_PID = "/tmp/deploy-prebuilt.pid"
DONE_MARK = "__UPLOAD_DONE__"

# (本地路径, tar 内 arcname) —— arcname 与 Dockerfile.prebuilt 的 COPY 路径一一对应
ARTIFACTS: list[tuple[str, str]] = [
    ("web/dist", "_artifacts/web-dist"),
    ("core/dist", "_artifacts/core-dist"),
    ("core/client.js", "_artifacts/client.js"),
    ("core/src/gameConfig", "_artifacts/gameConfig"),
    ("core/src/proto", "_artifacts/proto"),
    ("core/src/activity-data", "_artifacts/activity-data"),
    ("core/src/utils/tsdk.wasm", "_artifacts/tsdk.wasm"),
    ("core/src/utils/tsdk-wx.wasm", "_artifacts/tsdk-wx.wasm"),
    ("packages/session-contract/dist", "_artifacts/contract-dist"),
    ("packages/session-contract/package.json", "_artifacts/contract-package.json"),
    ("core/Dockerfile.prebuilt", "core/Dockerfile.prebuilt"),
    ("docker-compose.prebuilt.yml", "docker-compose.prebuilt.yml"),
]


def say(msg: str) -> None:
    print(f"\n{redeploy.C_BLD}{redeploy.C_CYN}==> {msg}{redeploy.C_RST}", flush=True)


def git(*args: str) -> str:
    r = subprocess.run(["git", *args], cwd=ROOT, text=True, capture_output=True,
                       encoding="utf-8", errors="replace", check=False)
    return (r.stdout or "").strip()


def build_id() -> str:
    return datetime.now().strftime("%Y%m%d-%H%M%S")


def check_artifacts() -> list[str]:
    missing = []
    for rel, _ in ARTIFACTS:
        if not (ROOT / rel).exists():
            missing.append(rel)
    return missing


def make_build_info(bid: str) -> str:
    commit = git("rev-parse", "--short", "HEAD") or "unknown"
    commit_full = git("rev-parse", "HEAD") or "unknown"
    dirty = git("status", "--porcelain")
    lines = [
        f"build_id={bid}",
        f"commit={commit}",
        f"commit_full={commit_full}",
        f"built_at={datetime.now().isoformat(timespec='seconds')}",
        f"worktree={'dirty' if dirty else 'clean'}",
        f"builder=local-prebuilt",
    ]
    if dirty:
        shown = [ln for ln in dirty.splitlines() if not ln.startswith("??")]
        lines.append("note=工作区有未提交改动，未包含在 commit 中")
        for ln in shown[:15]:
            lines.append("  " + ln)
    return "\n".join(lines) + "\n"


def pack(bid: str, workdir: Path) -> Path:
    """把所有产物打进 tar.gz，返回压缩包路径。"""
    build_info = make_build_info(bid)
    info_file = workdir / "BUILD_INFO"
    info_file.write_text(build_info, encoding="utf-8")

    archive = workdir / f"prebuilt-{bid}.tar.gz"
    manifest: list[str] = []
    with tarfile.open(archive, "w:gz", compresslevel=6) as tf:
        for rel, arcname in ARTIFACTS:
            src = ROOT / rel
            if not src.exists():
                redeploy.warn(f"跳过不存在: {rel}")
                continue
            tf.add(src, arcname=arcname, recursive=True)
            manifest.append(f"{arcname}  <-  {rel}")
        tf.add(info_file, arcname="_artifacts/BUILD_INFO")
        manifest.append("_artifacts/BUILD_INFO  <-  (generated)")

    size_mb = archive.stat().st_size / 1024 / 1024
    say("打包完成")
    print(f"  压缩包: {archive}")
    print(f"  大小:   {size_mb:.1f} MB")
    print(f"  批次:   {bid}")
    print("  构建信息:")
    for ln in build_info.splitlines():
        print("    " + ln)
    print("  产物清单:")
    for ln in manifest:
        print("    " + ln)
    return archive


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def upload(client: paramiko.SSHClient, archive: Path, bid: str) -> None:
    say("上传产物到服务器")
    app_dir = current_app_dir(client)
    remote_dir = f"{app_dir}/.prebuilt/{bid}"
    redeploy.sh(client, f"mkdir -p {remote_dir}")

    remote_arc = f"/tmp/prebuilt-{bid}.tar.gz"
    sftp = client.open_sftp()
    try:
        def progress(sent: int, total: int) -> None:
            if total and sent % (8 << 20) < (1 << 20):
                print(f"  ... {sent / 1024 / 1024:.0f} / {total / 1024 / 1024:.0f} MB", flush=True)
        sftp.put(str(archive), remote_arc, callback=progress)
        sftp.chmod(remote_arc, 0o644)
    finally:
        sftp.close()
    ok = redeploy.sh(client, f"cd {remote_dir} && tar -xzf {remote_arc} && rm -f {remote_arc} && echo UNPACKED")
    if "UNPACKED" not in ok[0]:
        sys.exit(f"远端解压失败: {ok[0][:500]!r}")
    redeploy.ok(f"产物已就位: {remote_dir}")

    say("上传服务器端部署脚本")
    sftp = client.open_sftp()
    try:
        sftp.put(str(HERE / "deploy-prebuilt.sh"), REMOTE_DEPLOY)
        sftp.chmod(REMOTE_DEPLOY, 0o755)
    finally:
        sftp.close()
    redeploy.ok(f"脚本已就位: {REMOTE_DEPLOY}")


def current_app_dir(client: paramiko.SSHClient) -> str:
    conf = redeploy.load_conf()
    return conf.get("APP_DIR", "/root/docker/qq-farm-bot")


def start_remote(client: paramiko.SSHClient, bid: str) -> bool:
    say("启动服务器部署任务")
    out, _ = redeploy.sh(client, f"test -f {REMOTE_PID} && kill -0 $(cat {REMOTE_PID}) 2>/dev/null && echo alive || echo dead")
    if "alive" in out:
        redeploy.warn("已有部署任务在跑，接管其进度")
        return False
    cmd = (f"cd /root/docker/qq-farm-bot && rm -f {REMOTE_LOG} && "
           f"setsid bash {REMOTE_DEPLOY} {bid} >{REMOTE_LOG} 2>&1 < /dev/null & echo STARTED")
    # 注意：后台进程会继承 SSH 通道 fd，out.read() 会一直不 EOF 直到 socket.timeout。
    # 用 run_channel（非阻塞收数据 + settle 后主动关通道），原 redeploy.sh 的 out.read()
    # 在这里必超时——2026-12-07 实测本机假失败就是这个原因，服务器任务其实已启动。
    redeploy.run_channel(client, cmd, settle=3.0)
    time.sleep(2)
    redeploy.ok("已启动")
    return True


def follow(client: paramiko.SSHClient) -> int:
    """增量读日志，直到出现 DONE_MARK。"""
    sftp = client.open_sftp()
    pos = 0
    last_size = 0
    idle = 0
    try:
        while True:
            try:
                size = sftp.stat(REMOTE_LOG).st_size
            except OSError:
                size = 0
            if size > pos:
                with sftp.open(REMOTE_LOG, "rb") as fh:
                    fh.seek(pos)
                    chunk = fh.read(size - pos)
                pos = size
                text = chunk.decode("utf-8", "replace")
                for line in text.splitlines():
                    if line.startswith(DONE_MARK):
                        print(f"\n{line}", flush=True)
                        return 0 if "rc=0" in line else 1
                    print(line, flush=True)
                idle = 0
                last_size = size
            else:
                idle += 1
                if idle % 10 == 0 and idle > 0:
                    print(f"  ... 等待中（日志 {size} 字节）", flush=True)
                if idle > 30 * 60:  # 30 分钟无输出视为卡死
                    redeploy.bad("30 分钟无新输出，疑似卡死")
                    return 2
            time.sleep(2)
    finally:
        sftp.close()


def main() -> int:
    ap = argparse.ArgumentParser(description="本地预构建产物上传部署")
    ap.add_argument("--attach", action="store_true", help="不重新上传，只续看当前部署日志")
    ap.add_argument("--build-only", action="store_true", help="只打包上传，不触发上线")
    ap.add_argument("--build-id", help="指定批次号（默认当前时间）")
    args = ap.parse_args()

    conf = redeploy.load_conf()
    bid = args.build_id or build_id()
    client = redeploy.connect(conf)
    try:
        if args.attach:
            say(f"续看部署日志（批次由服务器当前任务决定）")
            return follow(client)

        missing = check_artifacts()
        if missing:
            sys.exit("缺少构建产物，请先跑本地构建（npm run deploy:upload 或 pnpm deploy:upload）：\n  "
                     + "\n  ".join(missing))

        workdir = ROOT / ".prebuilt-local"
        workdir.mkdir(exist_ok=True)
        archive = pack(bid, workdir)

        upload(client, archive, bid)
        redeploy.ok(f"产物 sha256: {sha256(archive)[:16]}…")

        if args.build_only:
            say("完成（--build-only：产物已上传，未上线）")
            print(f"    稍后上线：ssh 到服务器执行 bash {REMOTE_DEPLOY} {bid}")
            return 0

        started = start_remote(client, bid)
        rc = follow(client)
        if rc == 0:
            redeploy.ok("预构建部署完成，端到端验证通过")
            print("提示: 容器重启后账号不会自动启动，需到面板手动点「启动」。")
        return rc
    finally:
        client.close()


if __name__ == "__main__":
    sys.exit(main())
