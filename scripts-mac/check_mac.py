"""Mac 启动自检。只用内存串口和临时本地回环服务，无设备访问。"""
import os
from pathlib import Path
import platform
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]


def main():
    os.chdir(ROOT)
    sys.path.insert(0, str(ROOT))
    sys.path.insert(0, str(ROOT / "tests"))
    print(f"系统 {platform.system()} {platform.machine()}，Python {platform.python_version()}", flush=True)
    if sys.version_info < (3, 10):
        sys.exit("请使用 Python 3.10 或更新版本。")
    if os.name == "posix":
        import fcntl  # noqa: F401
    try:
        import serial
        from serial.tools import list_ports  # noqa: F401
        if not hasattr(serial, "Serial"):
            raise ImportError("当前 serial 模块未提供 pyserial 接口")
        print(f"串口库 pyserial {serial.__version__}，未打开串口。", flush=True)
    except (ImportError, OSError, AttributeError) as exc:
        print(f"串口库暂不可用，仍可模拟。详情 {exc}", flush=True)
        if (ROOT / "scripts-win/wheels/pyserial-3.5-py2.py3-none-any.whl").is_file():
            return 1
    from client_web import host
    for item in ("index.html", "app.js", "style.css", "camera-fit.js", "arm3d.html"):
        if not (host.UI_DIR / item).is_file():
            sys.exit(f"缺少界面资源 {item}")
    if (ROOT / "web_viewer/index.html").is_file():
        from web_viewer import server  # noqa: F401
        model = host.UI_DIR / "models/arm2"
        lite = (model / "preview/model.urdf").is_file()
        meshes = (model / "preview") if lite else (model / "meshes")
        files = [meshes / f"{k}.stl" for k in ["base", *[f"J{i}" for i in range(6)]]]
        files.append(meshes / "model.urdf" if lite else model / "model.urdf")
        library = ROOT / "web_viewer/lib"
    else:
        files = [host.UI_DIR / f"models/arm/part_{i:02}.stl" for i in range(40)]
        library = ROOT / "pages/lib"
    for path in [*files, *(library / name for name in ("three-r128.min.js", "STLLoader-umd.js", "OrbitControls.js"))]:
        if not path.is_file() or path.stat().st_size < 84:
            sys.exit(f"缺少三维资源 {path.name}")
    print("页面与三维资源检查通过。开始协议和网页服务回归测试。", flush=True)
    suite = unittest.TestSuite()
    for name in ("test_f103_link", "test_web_regression"):
        suite.addTests(unittest.defaultTestLoader.loadTestsFromName(name))
    result = unittest.TextTestRunner(verbosity=1).run(suite)
    if not result.wasSuccessful() or not result.testsRun or result.skipped:
        return 1
    print(f"自检通过，共 {result.testsRun} 项。未连接设备。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
