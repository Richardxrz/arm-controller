#!/usr/bin/env python3
"""按固定清单生成 Mac 客户端。ZIP 保留入口的 LF 和可执行位，不收录运行目录或私人标定。"""
import argparse
import hashlib
from pathlib import Path
import stat
import zipfile

from build_offline import ROOT, build

WHEEL = "scripts-win/wheels/pyserial-3.5-py2.py3-none-any.whl"
SERIAL_HASH = "c4451db6ba391ca6ca299fb3ec7bae67a5c55dde170964c7a14ceefec02f2cf0"
COMMANDS = ("启动客户端.command", "关闭客户端.command", "运行自检.command", "start_web.sh")
UI = "client_web/ui/"
BASE = ("scripts-mac/check_mac.py", "scripts-mac/使用说明.md", "scripts-win/manage_web.py",
        "client_web/host.py", "client_web/local_service.py", "client_web/README_START.md",
        "tests/test_web_regression.py", "tests/test_f103_link.py", "tests/serial_fixture.py")


def files(use_lite, wheel):
    payload = {}
    def add(dest, src=None):
        file = ROOT / (src or dest)
        if not file.is_file() or file.is_symlink() or not file.resolve().is_relative_to(ROOT):
            raise ValueError(f"源文件不存在或超出范围 {file.name}")
        blob = file.read_bytes()
        if file.suffix not in (".stl", ".whl"):
            blob = blob.replace(b"\r\n", b"\n")
        if dest in COMMANDS and (not blob.startswith(b"#!/bin/sh\n") or b"\r" in blob):
            raise ValueError(f"脚本格式无效 {dest}")
        payload[dest] = blob

    for path in COMMANDS + BASE:
        add(path)
    for name in ("index.html", "style.css", "app.js", "arm3d.html", "camera-fit.js"):
        add(UI + name)
    for name in ("three-r128.min.js", "STLLoader-umd.js", "OrbitControls.js", "LICENSE-three.txt"):
        add(("web_viewer/lib/" if use_lite else "pages/lib/") + name)
    if use_lite:
        for name in ("__init__.py", "server.py", "index.html", "style.css", "app.js",
                     "lib/ColladaLoader.js", "lib/URDFLoader.js", "lib/LICENSE-urdf-loader.txt"):
            add("web_viewer/" + name)
        model = UI + "models/arm2/"
        add(model + "model.urdf", model + "preview/model.urdf")
        for stem in ["base", *[f"J{i}" for i in range(6)]]:
            add(model + "meshes/" + stem + ".stl", model + "preview/" + stem + ".stl")
    else:
        for name in ["arm_model.json", *[f"part_{i:02}.stl" for i in range(40)]]:
            add(UI + "models/arm/" + name)
    if wheel is not None:
        if not wheel.is_file() or wheel.stat().st_size > 200000:
            raise ValueError("找不到小型 pyserial 3.5 wheel")
        data = wheel.read_bytes()
        if hashlib.sha256(data).hexdigest() != SERIAL_HASH:
            raise ValueError("串口库版本或 SHA256 不匹配")
        payload[WHEEL] = data
        add('LICENSE-pyserial.txt', 'scripts-win/LICENSE-pyserial.txt')
    payload["先读我.md"] = payload["scripts-mac/使用说明.md"]
    model_info = "轻量模型，7 个网格" if use_lite else "公开简模，40 个部件"
    serial_info = "已附 pyserial 3.5，离线使用" if wheel else "需自行准备 pyserial 才能连接串口"
    payload["打开方式.txt"] = (
        "先把整个压缩包解压到一个可写目录。\n\n"
        "只看模拟   双击 离线演示.html，无需 Python 或网络。\n"
        "本地客户端   Python 3.10+，双击 运行自检.command，再双击 启动客户端.command。\n"
        "关闭后台   双击 关闭客户端.command。\n"
        "详细步骤见 先读我.md。请不要发送 run 文件夹。\n\n"
        f"本地服务使用{model_info}。{serial_info}。\n"
        "从模拟模式启动，不自动打开设备。尚需在实际 Mac、串口和机械臂上验收。\n"
    ).encode("utf-8")
    payload["离线演示.html"] = build().encode("utf-8")
    payload["SHA256SUMS.txt"] = "".join(
        f"{hashlib.sha256(data).hexdigest()}  {path}\n" for path, data in sorted(payload.items())
    ).encode("utf-8")
    return payload


def package(dst, payload):
    dst.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(dst, "x", compression=zipfile.ZIP_DEFLATED) as z:
        for path, data in sorted(payload.items()):
            zi = zipfile.ZipInfo("ArmClient-Mac/" + path, date_time=(2026, 12, 29, 0, 0, 0))
            zi.create_system = 3
            zi.external_attr = (stat.S_IFREG | (0o755 if path in COMMANDS else 0o644)) << 16
            z.writestr(zi, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
    with zipfile.ZipFile(dst) as z:
        if len(z.infolist()) != len(payload):
            raise ValueError("ZIP 文件数不匹配")
        for rel, data in payload.items():
            item = z.getinfo("ArmClient-Mac/" + rel)
            mode = (item.external_attr >> 16) & 0o777
            if data != z.read(item) or mode != (0o755 if rel in COMMANDS else 0o644):
                raise ValueError(f"ZIP 验证失败 {rel}")
    print(f"已验证 {len(payload)} 个文件及四个启动脚本权限。输出 {dst}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("output", type=Path, nargs="?", default=ROOT / "dist/ArmClient-Mac.zip")
    ap.add_argument("--local-preview", action="store_true", help="仅限本地交接工程，使用配套轻量模型")
    ap.add_argument("--wheel", type=Path, help="可选的 pyserial 3.5 纯 Python wheel")
    args = ap.parse_args()
    if args.output.suffix.lower() != ".zip":
        ap.error("输出文件须以 .zip 结尾")
    if args.output.exists():
        ap.error("输出已存在，请另选新文件名。")
    wheel = args.wheel or (ROOT / WHEEL if (ROOT / WHEEL).is_file() else None)
    package(args.output, files(args.local_preview, wheel))
