"""Manage only the loopback service started from this copy of ArmClient."""
import argparse
import http.client
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import webbrowser

PC = Path(__file__).resolve().parents[1]
ROOT = PC.parent if PC.name == "pc" and (PC.parent / "firmware").is_dir() else PC
if getattr(sys, "frozen", False):
    ROOT = Path(sys.executable).resolve().parent
RUN = ROOT / "run"
STATE = RUN / "instance.json"
LOG = RUN / "web.log"


def request(port, path, token=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=1.5)
    try:
        if token:
            conn.request("POST", path, b"{}", {"Content-Type": "application/json",
                                               "X-Arm-Stop": token})
        else:
            conn.request("GET", path)
        res = conn.getresponse()
        if res.status != 200:
            return {}
        return json.loads(res.read(4096))
    finally:
        conn.close()


def current():
    if not STATE.exists():
        return None
    try:
        info = json.loads(STATE.read_text(encoding="utf-8"))
        if not 1 <= int(info["port"]) <= 65535:
            return None
        health = request(int(info["port"]), "/api/health")
        if (health.get("app") == "ArmClient" and health["instance"] == info["instance"]
                and health["pid"] == info["pid"]):
            return info
    except (OSError, ValueError, KeyError, TypeError, AttributeError, http.client.HTTPException):
        pass
    return None


def run(args):
    info = current()
    if info and args.port and info["port"] != args.port:
        raise RuntimeError(f"这个目录的客户端已使用端口 {info['port']}。如需更换，请先关闭它。")
    if args.stop:
        if not info:
            print("当前目录没有可识别的运行实例，未关闭其他进程。")
            return 0
        reply = request(info["port"], "/api/shutdown", info["token"])
        if not reply.get("ok"):
            raise RuntimeError("关闭请求未获确认。")
        for _ in range(80):
            if not STATE.exists():
                print("已关闭本目录的网页客户端及三维服务。")
                return 0
            time.sleep(0.1)
        raise RuntimeError("服务还在退出中，请查看 run/web.log。")
    if args.status and not info:
        print("未运行")
        return 1
    if not info:
        env = os.environ.copy()
        env["ARM_CLIENT_MANAGED"] = "1"
        if getattr(sys, "frozen", False):
            command = [sys.executable, "--serve"]
            env["PYINSTALLER_RESET_ENVIRONMENT"] = "1"
        else:
            command = [sys.executable, "-u", "-X", "utf8", str(PC / "client_web" / "host.py")]
        with LOG.open("ab") as log:
            proc = subprocess.Popen(
                [*command, "--port", str(args.port)],
                cwd=PC, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                start_new_session=(os.name != "nt"),
            )
        for _ in range(120):
            if proc.poll() is not None:
                break
            info = current()
            if info and info["pid"] == proc.pid:
                break
            time.sleep(0.1)
        if not info or info["pid"] != proc.pid:
            raise RuntimeError(f"启动未完成，请查看 {LOG}")
    url = f"http://127.0.0.1:{info['port']}/"
    print(f"机械臂客户端  {url}  PID {info['pid']}")
    if not args.status and not args.no_browser and not webbrowser.open(url):
        raise RuntimeError(f"浏览器未自动打开，请手动访问 {url}")
    return 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=0)
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--stop", action="store_true")
    ap.add_argument("--status", action="store_true")
    args = ap.parse_args()
    if not 0 <= args.port <= 65535:
        ap.error("端口超出范围")
    RUN.mkdir(mode=0o700, exist_ok=True)
    with (RUN / "launcher.lock").open("a+b") as lock:
        lock.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            return run(args)
        finally:
            lock.seek(0)
            if os.name == "nt":
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(lock, fcntl.LOCK_UN)


if __name__ == "__main__":
    if getattr(sys, "frozen", False) and sys.argv[1:2] == ["--serve"]:
        del sys.argv[1]
        from client_web.host import main as serve
        serve()
        sys.exit(0)
    try:
        sys.exit(main())
    except (OSError, RuntimeError, http.client.HTTPException) as exc:
        if getattr(sys, "frozen", False) and os.name == "nt":
            import ctypes
            ctypes.windll.user32.MessageBoxW(0, f"操作未完成。{exc}", "机械臂客户端", 0x10)
        sys.exit(f"操作未完成。{exc}")
