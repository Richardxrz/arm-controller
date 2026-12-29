#!/usr/bin/env python3
"""从 client_web/ui 生成 GitHub Pages 站点（docs/）。

产物：
  docs/index.html   落地页
  docs/demo/        真实前端 + demo-shim.js（把 /api/* 换成本地合成数据）
  docs/.nojekyll

用法：python3 tools/build_pages.py
"""
from __future__ import annotations

import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
UI = ROOT / "client_web" / "ui"
OUT = ROOT / "docs"
DEMO = OUT / "demo"
SHIM = ROOT / "pages" / "demo-shim.js"

# 前端页面：只带演示需要的
FILES = ["index.html", "app.js", "style.css", "arm3d.html", "camera-fit.js"]


def inject_shim(html: str) -> str:
    """在 app.js 之前插入 shim，让它先于前端接管 fetch/EventSource。"""
    if "demo-shim.js" in html:
        return html
    return html.replace('<script src="app.js"></script>',
                        '<script src="demo-shim.js"></script>\n<script src="app.js"></script>')


def build_demo() -> None:
    # 只打包演示需要的资源。缺失或多余的文件需先核对，避免把本机文件一并发布。
    assets = {
        "demo/demo-shim.js": SHIM,
        "asset/demo.png": ROOT / "pages" / "asset" / "demo.png",
    }
    for name in ("three-r128.min.js", "STLLoader-umd.js", "OrbitControls.js",
                 "ColladaLoader.js", "URDFLoader.js", "LICENSE-three.txt", "LICENSE-urdf-loader.txt"):
        assets["demo/lib/" + name] = ROOT / "pages" / "lib" / name
    for name in ("parts.json", "arm_model.json", *(f"part_{n:02}.stl" for n in range(40))):
        assets["demo/models/arm/" + name] = UI / "models" / "arm" / name
    known = set(assets) | {"index.html", ".nojekyll"} | {"demo/" + name for name in FILES}
    for path in OUT.rglob("*"):
        if (path.is_symlink() or path.resolve() != path or
                (path.is_file() and path.relative_to(OUT).as_posix() not in known)):
            raise ValueError(f"请先检查 docs 内的额外文件或链接 {path.name}")
    DEMO.mkdir(parents=True, exist_ok=True)
    for name in FILES:
        text = (UI / name).read_text(encoding="utf-8")
        if name == "index.html":
            text = inject_shim(text)
            if "demo-shim.js" not in text:
                raise ValueError("未找到演示模式脚本插入点")
        elif name == "arm3d.html":
            text = text.replace("/models/", "models/").replace("/lib/", "lib/")
            text = text.replace("</head>", '<script src="demo-shim.js"></script>\n</head>')
        (DEMO / name).write_text(text, encoding="utf-8", newline="\n")
    for name, src in assets.items():
        if not src.is_file() or src.resolve() != src:
            raise ValueError(f"演示资源缺失或路径无效 {name}")
        dst = OUT / name
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)


LANDING = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>机械臂客户端（Web 版）· 演示</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 32px;
         background: radial-gradient(1200px 600px at 20% -10%, #14283c 0%, #070a10 55%, #04060a 100%);
         color: #e8eef7; font: 15px/1.6 -apple-system, "PingFang SC", system-ui, sans-serif; }
  .card { width: min(760px, 100%); border: 1px solid rgba(143,212,255,.18); border-radius: 18px;
          background: rgba(12,18,28,.72); padding: 36px 34px; backdrop-filter: blur(10px);
          box-shadow: 0 24px 60px rgba(0,0,0,.45); }
  .tag { display: inline-block; font-size: 12px; letter-spacing: .12em; color: #7fd0ff;
         border: 1px solid rgba(127,208,255,.35); border-radius: 999px; padding: 3px 10px; margin-bottom: 18px; }
  h1 { margin: 0 0 6px; font-size: 30px; letter-spacing: .01em; }
  .shot { display: block; width: 100%; border-radius: 12px; margin: 4px 0 22px;
          border: 1px solid rgba(143,212,255,.16); box-shadow: 0 12px 34px rgba(0,0,0,.4); }
  .sub { color: #93a3b8; margin-bottom: 26px; }
  .links { display: flex; flex-wrap: wrap; gap: 12px; margin: 26px 0 30px; }
  a.btn { text-decoration: none; padding: 11px 18px; border-radius: 10px; font-weight: 600; font-size: 14px;
          border: 1px solid rgba(127,208,255,.45); color: #05121c; background: linear-gradient(180deg,#8fe0ff,#4cc9f0); }
  a.btn.ghost { background: transparent; color: #9fd6f5; border-color: rgba(127,208,255,.28); }
  pre { margin: 0; padding: 14px 16px; border-radius: 12px; background: #060a11;
        border: 1px solid rgba(143,212,255,.14); overflow-x: auto; font-size: 13px; color: #a9c7dd; }
  ul { padding-left: 20px; color: #b9c8d8; }
  footer { margin-top: 26px; color: #6f8299; font-size: 12.5px; }
</style>
</head>
<body>
  <main class="card">
    <span class="tag">RM2027 · 自定义控制器</span>
    <h1>机械臂客户端（Web 版）</h1>
    <p class="sub">查看六轴目标角与模拟跟随效果，试用暂停、同步和标定。网页没有硬件急停功能。<br />
       在线演示使用<b>合成数据</b>，所有操作只在当前页面生效。</p>

    <a href="demo/"><img class="shot" src="asset/demo.png" alt="客户端界面截图（合成数据演示）" /></a>

    <div class="links">
      <a class="btn" href="demo/">▶ 打开在线演示</a>
      <a class="btn ghost" href="https://github.com/Richardxrz/arm-controller">源码仓库</a>
      <a class="btn ghost" href="demo/arm3d.html">3D 姿态</a>
    </div>

    <ul>
      <li>后端 <code>client_web/host.py</code>：串口线程 + 0x0311 上行解析 + HTTP/SSE API</li>
      <li>前端 <code>client_web/ui/</code>：原生 JS，无构建步骤、无第三方框架</li>
      <li>演示页用 <code>pages/demo-shim.js</code> 接管 <code>/api/*</code>，每秒生成 30 次状态更新</li>
    </ul>

    <pre>git clone https://github.com/Richardxrz/arm-controller.git
cd arm-controller
# Windows 双击 scripts-win 里的“启动客户端.bat”
# macOS / Linux 运行 ./start_web.sh</pre>

    <footer>演示页只加载本站资源。简化模型的转轴为估算值，仅供预览。</footer>
  </main>
</body>
</html>
"""


def main() -> None:
    if OUT.is_symlink() or OUT.resolve() != ROOT.resolve() / "docs":
        raise ValueError("站点输出目录必须是项目内的 docs")
    OUT.mkdir(parents=True, exist_ok=True)
    build_demo()
    (OUT / "index.html").write_text(LANDING, encoding="utf-8", newline="\n")
    (OUT / ".nojekyll").write_text("", encoding="utf-8")
    n = sum(1 for _ in OUT.rglob("*") if _.is_file())
    print(f"docs/ 生成完成：{n} 个文件")


if __name__ == "__main__":
    main()
