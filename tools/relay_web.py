"""核对、更新 Relay 网页的可发布资源。生产构建只读取经过核对的快照。"""
from __future__ import annotations

import hashlib
import json
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "relay" / "project" / "app"
SOURCE = APP / "dist-web"
WEB = ROOT / "pages" / "relay-web"
MANIFEST = ROOT / "pages" / "relay-web.json"
CAD = APP / "dist" / "Relay-CAD.js"
# 新入口、模型、图片或脚本须在此列明。不能将目录下碰巧存在的文件全部发布。
LAYOUT_022 = {
    "js": {"index", "main", "three", "interface", "geometry", "Sheet", "Scenery", "InputLab", "Themes",
           "SourceCenter", "sourceData", "sourceShelf", "telemetry"},
    "css": {"main", "han"},
    "bin": {"scene", "meshes"},
    "woff2": {"geist-latin-wght-normal", "ibm-plex-mono-latin-500-normal"},
    "webp": {"sky", "plates"},
}
LAYOUT_023 = {
    **LAYOUT_022,
    "js": LAYOUT_022["js"] | {"comparison", "DiagnosticLaunch", "Diagnostics", "preload-helper"},
    "css": LAYOUT_022["css"] | {"InputLab", "Diagnostics"},
}
LAYOUT_024 = {
    **LAYOUT_023,
    "js": LAYOUT_023["js"] | {"Versions", "versionService"},
    "css": LAYOUT_023["css"] | {"Versions"},
}
LAYOUT_025 = {
    **LAYOUT_024,
    "js": LAYOUT_024["js"] | {"Cooperation", "Deferred", "Launch", "logSeries", "observationJob"},
    "css": LAYOUT_024["css"] | {"Cooperation"},
}
LAYOUT_026 = {
    **LAYOUT_025,
    "js": LAYOUT_025["js"] | {"VideoPanel"},
    "css": LAYOUT_025["css"] | {"VideoPanel"},
}
LAYOUT_028 = {
    **LAYOUT_026,
    "js": LAYOUT_026["js"] | {"ExtensionCenter", "diagnosticSeries", "clock"},
    "css": LAYOUT_026["css"] | {"ExtensionCenter"},
}
EXPECTED = {
    **LAYOUT_028,
    "js": (LAYOUT_028["js"] - {"Deferred"}) | {"SourcePin"},
    "css": LAYOUT_028["css"] | {"SourcePin"},
}
HASHED = re.compile(r"assets/([a-zA-Z0-9_-]+)-([a-f0-9]{12})\.([a-z0-9]+)")
META = {"index.html", "Relay-CAD.js"}


def fingerprint(path: Path) -> dict:
    if path.is_symlink() or not path.is_file() or path.resolve() != path:
        raise ValueError(f"网页资源缺失或包含链接 {path.name}")
    size = path.stat().st_size
    if not 0 < size <= 5_000_000:
        raise ValueError(f"请核对网页资源大小 {path.name}")
    return {"bytes": size, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}


def inspect_web(folder: Path, *, layout=None, previous_version=None) -> dict:
    if folder.resolve() != folder or not folder.is_dir():
        raise ValueError("需先生成网页，且网页目录不能为链接")
    files = {}
    expected = {(name, ext) for ext, names in (EXPECTED if layout is None else layout).items() for name in names}
    for path in sorted(folder.rglob("*")):
        name = path.relative_to(folder).as_posix()
        if name == "assets" and path.is_dir() and not path.is_symlink() and path.resolve() == path:
            continue
        if name not in META:
            m = HASHED.fullmatch(name)
            if not m or (m[1], m[3]) not in expected:
                raise ValueError(f"未允许的网页资源 {name}")
            expected.remove((m[1], m[3]))
        files[name] = fingerprint(path)
    if expected or not META.issubset(files):
        raise ValueError(f"网页资源不完整 {sorted(expected)}")
    if files["Relay-CAD.js"] != fingerprint(CAD):
        raise ValueError("网页 STEP 解析器与已发布的解析器不一致")
    html = (folder / "index.html").read_text(encoding="utf8")
    version = previous_version or json.loads((APP / "package.json").read_text(encoding="utf8"))["version"]
    if html.count('name="relay-version"') != 1 or f'<meta name="relay-version" content="{version}"' not in html:
        raise ValueError("网页快照与源码版本不同，请重新构建")
    if files["index.html"]["bytes"] >= 32768 or "Relay-CAD.js" in html:
        raise ValueError("请检查入口大小与 CAD 按需加载")
    urls = re.findall(r'\b(?:href|src)="([^"]*)"', html)
    for url in urls:
        if url.startswith("data:image/svg+xml,"):
            continue
        if not url.startswith("./assets/") or url[2:] not in files:
            raise ValueError(f"入口包含无效资源 {url[:100]}")
    if not any(url.startswith("./assets/index-") for url in urls):
        raise ValueError("入口脚本缺失")
    return files


def public_files(*, previous=False) -> dict[str, Path]:
    if MANIFEST.is_symlink() or MANIFEST.resolve() != MANIFEST:
        raise ValueError("网页资源清单不能为链接")
    # 发布只用当版清单。迁移时允许上一版，但旧文件仍需全部满足原清单及内容摘要。
    try:
        files = inspect_web(WEB)
    except ValueError:
        if not previous:
            raise
        files = inspect_web(WEB, layout=LAYOUT_028, previous_version="0.28.0")
    if json.loads(MANIFEST.read_text(encoding="utf8")) != files:
        raise ValueError("网页资源校验失败，请复核构建产物")
    return {f"relay/{name}": WEB / name for name in files}


def refresh(out: Path) -> None:
    """仅手动更新快照时调用。核对上次清单后只清理已过期且内容一致的哈希文件。"""
    incoming = inspect_web(SOURCE)
    previous = public_files(previous=True) if MANIFEST.exists() else {}
    if not previous and (WEB.exists() or WEB.is_symlink() or MANIFEST.is_symlink()):
        raise ValueError("已有网页快照缺少清单")
    if out.resolve() != ROOT / "docs" or out.is_symlink() or WEB.resolve() != WEB:
        raise ValueError("站点目录无效")
    stale = []
    for rel, src in previous.items():
        name = rel.removeprefix("relay/")
        if name in incoming or not HASHED.fullmatch(name):
            continue
        dst = out / rel
        if dst.exists() or dst.is_symlink():
            if fingerprint(dst) != fingerprint(src):
                raise ValueError(f"生成目录有额外修改 {rel}")
            stale.append(dst)
        stale.append(src)
    for name in incoming:
        target = WEB / name
        if target.is_symlink() or target.resolve() != target:
            raise ValueError(f"无效网页输出路径 {name}")
        target.parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(SOURCE / name, target)
    for path in stale:
        path.unlink()
    MANIFEST.write_text(json.dumps(incoming, indent=2, sort_keys=True) + "\n", encoding="utf8", newline="\n")
    public_files()
