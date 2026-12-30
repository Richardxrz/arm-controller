"""用 Zig 0.14.1 或带 wasm32 后端的 Clang 将 C++ 内核编译为内联模块。"""
from pathlib import Path
import subprocess, sys, tempfile, base64
root=Path(__file__).resolve().parent.parent
with tempfile.TemporaryDirectory() as tmp:
    output=Path(tmp)/'loads.wasm'
    cmd=sys.argv[1:] or ['zig','c++']
    subprocess.run(cmd+['--target=wasm32-freestanding' if 'zig' in cmd[0] else '--target=wasm32',
        '-std=c++20','-Oz','-nostdlib','-fno-exceptions','-fno-rtti','-ffreestanding',
        '-Wl,--no-entry','-Wl,--export=rig','-Wl,--export=samples','-Wl,--export=rows',
        '-Wl,--export=run','-Wl,--export-memory','-Wl,--strip-all',str(root/'native/load_wasm.cpp'),'-o',str(output)],check=True)
    raw=output.read_bytes()
    dest=root/'app/src/loadModule.ts'
    dest.write_text("// 由 tools/build_loads.py 从 native/loads.hpp 生成。\nexport const wasmBytes='"+base64.b64encode(raw).decode('ascii')+"'\n",encoding='utf8',newline='\n')
    print('核大小',len(raw),'字节')
