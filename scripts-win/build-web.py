"""把本地 Web 客户端打包为 Windows 免安装目录。严格按清单收集资源。"""
import argparse
import importlib.util
from pathlib import Path
import shutil
import subprocess
import sys

PC = Path(__file__).resolve().parents[1]
ap = argparse.ArgumentParser()
ap.add_argument("--dist", type=Path, default=PC / "dist")
ap.add_argument("--work", type=Path, default=PC / "build" / "windows")
ap.add_argument("--local-preview", action="store_true", help="使用本地配套 URDF 和轻量网格")
args = ap.parse_args()
if sys.platform != "win32":
    sys.exit("请在 Windows 下构建。")
if not importlib.util.find_spec("PyInstaller") or not importlib.util.find_spec("serial"):
    sys.exit("打包用的 Python 需要安装 pyinstaller 和 pyserial。")
dist, build = args.dist.resolve(), args.work.resolve()
build.mkdir(exist_ok=True, parents=True)
product = dist / "ArmClient"
if product.exists() and any(product.iterdir()):
    sys.exit("目标目录已存在，请选择空的 -Dist 目录，避免覆盖正在使用的版本。")
cmd = [sys.executable, "-m", "PyInstaller", "--onedir", "--windowed", "--name", "ArmClient",
       "--distpath", str(dist), "--workpath", str(build), "--specpath", str(build),
       "--paths", str(PC), "--hidden-import", "serial.tools.list_ports",
       "--exclude-module", "tkinter", "--exclude-module", "numpy", "--exclude-module", "paho",
       "--exclude-module", "playwright", "--exclude-module", "platformio"]


def asset(src, dest=None):
    if not (PC / src).is_file():
        sys.exit("找不到打包资源 " + str(src))
    cmd.extend(["--add-data", str(PC / src) + ";" + str(dest or Path(src).parent)])


ui = Path("client_web/ui")
for filename in ("index.html", "style.css", "app.js", "arm3d.html", "camera-fit.js"):
    asset(ui / filename)
if args.local_preview:
    cmd.extend(["--hidden-import", "web_viewer.server"])
    for filename in ("index.html", "app.js", "style.css"):
        asset(Path("web_viewer") / filename)
    library = Path("web_viewer/lib")
    model = ui / "models/arm2"
    asset(model / "model.urdf")
    for stem in ["base", *["J" + str(i) for i in range(6)]]:
        asset(model / "preview" / (stem + ".stl"), model / "meshes")
else:
    library = Path("pages/lib") if (PC / "pages/lib").is_dir() else Path("web_viewer/lib")
    for i in range(40):
        asset(ui / "models/arm" / f"part_{i:02}.stl")
    asset(ui / "models/arm/arm_model.json")
for filename in ("three-r128.min.js", "STLLoader-umd.js", "OrbitControls.js"):
    asset(library / filename)
if args.local_preview:
    for filename in ("ColladaLoader.js", "URDFLoader.js"):
        asset(library / filename)
cmd.append(str(Path(__file__).with_name("manage_web.py")))
subprocess.run(cmd, cwd=PC, check=True)
for filename in ("LICENSE", "LICENSE.txt", "LICENSE-three.txt", "LICENSE-urdf-loader.txt"):
    if (PC / library / filename).is_file():
        shutil.copy2(PC / library / filename, product / filename)
shutil.copy2(PC / "scripts-win/LICENSE-pyserial.txt", product / "LICENSE-pyserial.txt")
python_license = Path(sys.base_prefix) / "LICENSE.txt"
if python_license.is_file():
    shutil.copy2(python_license, product / "LICENSE-Python.txt")
from importlib.metadata import distribution
pyinstaller = distribution("pyinstaller")
for item in pyinstaller.files or ():
    if item.name == "COPYING.txt" and ".dist-info/" in item.as_posix():
        shutil.copy2(pyinstaller.locate_file(item), product / "COPYING-PyInstaller.txt")
        break
(product / "关闭客户端.bat").write_bytes(
    b'@echo off\r\nstart "" /wait "%~dp0ArmClient.exe" --stop\r\n')
(product / "使用说明.txt").write_text(
    "请把整个文件夹解压后使用，双击 ArmClient.exe 打开网页。重复启动会复用当前实例。\n"
    "双击 关闭客户端.bat 结束后台服务。关闭网页不会停止硬件。\n"
    "这是本地模拟及监看工具，未接设备也可以运行。运行状态保存在本目录的 run 文件夹。\n"
    "首次运行前请确认下载来源。保留 _internal 文件夹和程序在一起。\n"
    + ("此包只含轻量显示网格。原始网格请在完整工程内查看。\n" if args.local_preview
       else "此包使用简化模型，转轴为估算值，仅供预览。\n"),
    encoding="utf-8-sig")
print("已生成", product / "ArmClient.exe")
