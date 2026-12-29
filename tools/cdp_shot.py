#!/usr/bin/env python3
"""用 Chrome DevTools Protocol 给页面截图（可等待动画/异步资源加载完成）。

用法：
    python3 tools/cdp_shot.py URL 输出.png [--width 1500] [--height 1050] [--wait 3.0] [--port 9333]

为什么不用 `chrome --screenshot`：它页面 load 事件一到就截，比 SSE 首帧、
three.js 模型加载、CSS 入场动画都早；`--virtual-time-budget` 又会被 /api/stream
这种长连接卡死。CDP 可以显式 sleep 再抓图。
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

import websocket  # websocket-client

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"


def free_port(preferred: int) -> int:
    s = socket.socket()
    try:
        s.bind(("127.0.0.1", preferred))
        return preferred
    except OSError:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]
    finally:
        s.close()


def wait_json(url: str, timeout: float = 15.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1) as r:
                return json.load(r)
        except Exception:
            time.sleep(0.15)
    raise RuntimeError(f"CDP 未就绪：{url}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("url")
    ap.add_argument("out")
    ap.add_argument("--width", type=int, default=1500)
    ap.add_argument("--height", type=int, default=1050)
    ap.add_argument("--wait", type=float, default=3.0, help="导航后等待秒数（等异步资源/动画）")
    ap.add_argument("--port", type=int, default=9333)
    ap.add_argument("--profile", default="")
    args = ap.parse_args()

    port = free_port(args.port)
    profile = args.profile or tempfile.mkdtemp(prefix="cdp-shot-")
    proc = subprocess.Popen(
        [CHROME, "--headless=new", f"--remote-debugging-port={port}",
         f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check",
         "--hide-scrollbars", f"--window-size={args.width},{args.height}", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        targets = wait_json(f"http://127.0.0.1:{port}/json/list")
        page = next(t for t in targets if t.get("type") == "page")
        ws = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=20)
        n = 0

        def call(method: str, params: dict | None = None) -> dict:
            nonlocal n
            n += 1
            ws.send(json.dumps({"id": n, "method": method, "params": params or {}}))
            while True:
                msg = json.loads(ws.recv())
                if msg.get("id") == n:
                    if "error" in msg:
                        raise RuntimeError(f"{method}: {msg['error']}")
                    return msg.get("result", {})

        call("Emulation.setDeviceMetricsOverride",
             {"width": args.width, "height": args.height,
              "deviceScaleFactor": 1, "mobile": False})
        call("Page.enable")
        call("Page.navigate", {"url": args.url})
        time.sleep(args.wait)
        res = call("Page.captureScreenshot", {"format": "png", "captureBeyondViewport": False})
        with open(args.out, "wb") as f:
            f.write(base64.b64decode(res["data"]))
        print(f"{args.out}  {args.width}x{args.height}")
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
        if not args.profile:
            shutil.rmtree(profile, ignore_errors=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
