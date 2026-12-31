#!/usr/bin/env python3
"""从 pages、Relay 预构建文件和原版客户端生成 GitHub Pages 站点（docs/）。

产物：
  docs/index.html   新旧客户端入口
  docs/relay-versions.json 网站及正式下载版本（只包含编号）
  docs/relay/       Relay 预览、STEP 解析器与负载对照
  docs/demo/        真实前端 + demo-shim.js（把 /api/* 换成本地合成数据）
  docs/.nojekyll

用法：python3 tools/build_pages.py
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
from pathlib import Path

if __package__:
    from . import relay_web
else:
    import relay_web

ROOT = Path(__file__).resolve().parents[1]
UI = ROOT / "client_web" / "ui"
OUT = ROOT / "docs"
DEMO = OUT / "demo"
PAGES = ROOT / "pages"
RELAY = ROOT / "relay"
SHIM = PAGES / "demo-shim.js"
VERSION = json.loads((relay_web.APP / "package.json").read_text(encoding="utf8"))["version"]
if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", VERSION):
    raise ValueError("工作台版本格式异常")
COVER = f"asset/relay-{VERSION}.jpg"

# 前端页面：只带演示需要的
FILES = ["index.html", "app.js", "style.css", "arm3d.html", "camera-fit.js"]


def inject_shim(html: str) -> str:
    """在 app.js 之前插入 shim，让它先于前端接管 fetch/EventSource。"""
    if "demo-shim.js" in html:
        return html
    return html.replace('<script src="app.js"></script>',
                        '<script src="demo-shim.js"></script>\n<script src="app.js"></script>')


def add_relay_link(html: str) -> str:
    """只在原版线上演示中加入新版入口，保留本机和离线客户端的原始标题。"""
    title = "<h1>机械臂客户端</h1>"
    if html.count(title) != 1:
        raise ValueError("未找到原版演示标题")
    link = ('<a href="../relay/" style="display:inline-block;color:#ffbad7;'
            'font-size:12px;white-space:nowrap;margin-left:5px;'
            f'text-underline-offset:3px">新版 Relay {VERSION} ↗</a>')
    return html.replace(title, title.replace("</h1>", f" {link}</h1>"))


def version_file(home: str) -> Path:
    # 输出内容必须与固定格式逐字节一致，避免额外字段或拼接外部地址。
    path = relay_web.APP / "relay-versions.json"
    if path.resolve() != path or not path.is_file() or path.stat().st_size > 1024:
        raise ValueError("版本清单缺失或路径异常")
    content = path.read_bytes()
    releases = set(re.findall(r'/releases/tag/relay-v((?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2})(?=")', home))
    if len(releases) != 1:
        raise ValueError("入口须明确唯一的正式版下载")
    stable = releases.pop()
    if f"/releases/download/relay-v{stable}/" not in home:
        raise ValueError("正式版入口与下载版本不一致")
    payload = {"format": "relay-versions", "schema": 1, "web": VERSION, "stable": stable}
    if content != (json.dumps(payload, separators=(",", ":")) + "\n").encode("ascii"):
        raise ValueError("版本清单与网页、正式下载不一致")
    return path


def build_site() -> None:
    home = (PAGES / "index.html").read_text(encoding="utf8")
    if f'<span class="version">{VERSION}</span>' not in home or f'src="{COVER}"' not in home:
        raise ValueError("入口版本或封面与工作台版本不一致")
    # 只打包演示需要的资源。缺失或多余的文件需先核对，避免把本机文件一并发布。
    assets = {
        "index.html": PAGES / "index.html",
        "relay-versions.json": version_file(home),
        "asset/relay-0.23.0.jpg": PAGES / "asset" / "relay-0.23.0.jpg",
        "asset/relay-0.24.0.jpg": PAGES / "asset" / "relay-0.24.0.jpg",
        "asset/relay-0.25.0.jpg": PAGES / "asset" / "relay-0.25.0.jpg",
        "asset/relay-0.26.0.jpg": PAGES / "asset" / "relay-0.26.0.jpg",
        "asset/relay-0.27.0.jpg": PAGES / "asset" / "relay-0.27.0.jpg",
        "asset/relay-0.28.0.jpg": PAGES / "asset" / "relay-0.28.0.jpg",
        COVER: PAGES / COVER,
        "asset/relay-0.22.0.jpg": PAGES / "asset" / "relay-0.22.0.jpg",
        "asset/relay-0.21.0.jpg": PAGES / "asset" / "relay-0.21.0.jpg",
        "asset/relay-0.18.0.jpg": PAGES / "asset" / "relay-0.18.0.jpg",
        "asset/relay-0.17.0.jpg": PAGES / "asset" / "relay-0.17.0.jpg",
        **relay_web.public_files(),
        "relay/compare/index.html": RELAY / "负载示例" / "六轴负载对照.html",
        "demo/demo-shim.js": SHIM,
        "asset/demo.png": PAGES / "asset" / "demo.png",
    }
    for name in ("three-r128.min.js", "STLLoader-umd.js", "OrbitControls.js",
                 "ColladaLoader.js", "URDFLoader.js", "LICENSE-three.txt", "LICENSE-urdf-loader.txt"):
        assets["demo/lib/" + name] = PAGES / "lib" / name
    for name in ("parts.json", "arm_model.json", *(f"part_{n:02}.stl" for n in range(40))):
        assets["demo/models/arm/" + name] = UI / "models" / "arm" / name
    frontend = {"demo/" + name: UI / name for name in FILES}
    sources = {**assets, **frontend}
    known = set(sources) | {".nojekyll"}
    for path in OUT.rglob("*"):
        if (path.is_symlink() or path.resolve() != path or
                (path.is_file() and path.relative_to(OUT).as_posix() not in known)):
            raise ValueError(f"请先检查 docs 内的额外文件或链接 {path.name}")
    for name, src in sources.items():
        if not src.is_file() or src.resolve() != src:
            raise ValueError(f"演示资源缺失或路径无效 {name}")
    DEMO.mkdir(parents=True, exist_ok=True)
    for name in FILES:
        text = (UI / name).read_text(encoding="utf-8")
        if name == "index.html":
            text = add_relay_link(inject_shim(text))
            if "demo-shim.js" not in text:
                raise ValueError("未找到演示模式脚本插入点")
        elif name == "arm3d.html":
            text = text.replace("/models/", "models/").replace("/lib/", "lib/")
            text = text.replace("</head>", '<script src="demo-shim.js"></script>\n</head>')
        (DEMO / name).write_text(text, encoding="utf-8", newline="\n")
    for name, src in assets.items():
        dst = OUT / name
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--refresh-relay", action="store_true", help="从已构建的 dist-web 更新获准的网页资源及校验清单")
    args = parser.parse_args()
    if OUT.is_symlink() or OUT.resolve() != ROOT.resolve() / "docs":
        raise ValueError("站点输出目录必须是项目内的 docs")
    OUT.mkdir(parents=True, exist_ok=True)
    if args.refresh_relay:
        relay_web.refresh(OUT)
    build_site()
    (OUT / ".nojekyll").write_text("", encoding="utf-8")
    n = sum(1 for _ in OUT.rglob("*") if _.is_file())
    print(f"docs/ 生成完成：{n} 个文件")


if __name__ == "__main__":
    main()
