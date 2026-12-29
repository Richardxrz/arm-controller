#!/usr/bin/env python3
"""生成可直接双击的离线模拟网页。资源限定为公开界面、浏览器库和 40 件简模。"""
import argparse
import base64
import html
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
UI = ROOT / "client_web/ui"
LIB = ROOT / "pages/lib"
if not LIB.is_dir():
    LIB = ROOT / "web_viewer/lib"


def read(path):
    return path.read_text(encoding="utf-8-sig")


def once(src, before, after):
    if src.count(before) != 1:
        raise ValueError("网页结构已变化，请检查离线生成器 " + before[:55])
    return src.replace(before, after)


def inline(js):
    return "<script>" + re.sub(r"</script", r"<\\/script", js, flags=re.I) + "</script>"


def viewer():
    page = read(UI / "arm3d.html")
    for name in ("three-r128.min.js", "STLLoader-umd.js", "OrbitControls.js"):
        page = once(page, f'<script src="/lib/{name}"></script>', inline(read(LIB / name)))
    page = once(page, '<script src="camera-fit.js"></script>', inline(read(UI / "camera-fit.js")))
    meshes = []
    for i in range(40):
        data = (UI / f"models/arm/part_{i:02}.stl").read_bytes()
        if len(data) < 84 or len(data) != 84 + 50 * int.from_bytes(data[80:84], "little"):
            raise ValueError(f"简模部件 {i} 长度错误")
        meshes.append(base64.b64encode(data).decode("ascii"))
    page = once(page, "const embedded = new URLSearchParams(location.search).get('embed') === '1' && parent !== window;",
                "const embedded = true;\nconst localMeshes = " + json.dumps(meshes, separators=(",", ":")) + ";")
    page = once(page, "const geometry = await loader.loadAsync(path);",
                "const geometry = loader.parse(Uint8Array.from(atob(localMeshes[id]), c=>c.charCodeAt(0)).buffer);")
    # 本地文件与内嵌 srcdoc 可能是不同的不透明源。只处理父窗口的模拟角度和复位。
    page = once(page, "e.source !== parent || e.origin !== location.origin", "e.source !== parent")
    page = once(page, "parent.postMessage('arm-preview-failed', location.origin)",
                "parent.postMessage('arm-preview-failed', '*')")
    return page


def build():
    page = read(UI / "index.html")
    css = read(UI / "style.css")
    page = once(page, '<link rel="stylesheet" href="style.css" />', '<style>' + css + '</style>')
    page = once(page, 'id="btn-connect" title=', 'id="btn-connect" hidden title=')
    page = once(page, "正在连接本机服务", "离线演示 · 合成数据")
    page = once(page, "<title>", "<title>离线演示 · ")
    policy = ("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
              "img-src data:; frame-src 'self' about:; connect-src 'none'; base-uri 'none'; form-action 'none'")
    page = once(page, '<meta charset="utf-8" />', '<meta charset="utf-8" />\n'
                '<meta http-equiv="Content-Security-Policy" content="' + policy + '">')
    shim = read(ROOT / "pages/demo-shim.js").replace("在线演示", "离线演示")
    shim = once(shim, "const original = window.fetch.bind(window);", "")
    shim = once(shim, "return original(input,options);", "return json({ok:false},404);")
    app = read(UI / "app.js").replace("在线演示", "离线演示")
    app = once(app, "}, location.origin);", "}, '*');")
    app = once(app, "e.source === el('viewer3d').contentWindow && e.origin === location.origin &&",
               "e.source === el('viewer3d').contentWindow &&")
    app = once(app, "if (frame.src.startsWith('http://127.0.0.1:') || frame.src.startsWith(location.origin + '/')) "
               "frame.contentWindow.postMessage('arm-reset-view', new URL(frame.src).origin);",
               "frame.contentWindow.postMessage('arm-reset-view', '*');")
    data = json.dumps(viewer(), ensure_ascii=False).replace("<", "\\u003c")
    app = once(app, "el('viewer3d').src = target.href;", "el('viewer3d').srcdoc = " + data + ";")
    page = once(page, '<script src="app.js"></script>', inline(shim) + "\n" + inline(app))
    license_text = html.escape(read(LIB / "LICENSE-three.txt"))
    page = once(page, "</body>", '<pre hidden id="license-three">' + license_text + '</pre>\n</body>')
    if re.search(r'<script\s+src=|<link rel="stylesheet"', page):
        raise ValueError("存在未内嵌资源")
    return page


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", nargs="?", type=Path, default=ROOT / "dist/离线演示.html")
    out = parser.parse_args().output
    if out.suffix.lower() != ".html":
        parser.error("输出文件须以 .html 结尾")
    content = build()
    out.parent.mkdir(exist_ok=True, parents=True)
    out.write_text(content, encoding="utf-8", newline="\n")
    print(f"已写入 {out}，内嵌 40 件简模和本地脚本，无需启动服务。")
