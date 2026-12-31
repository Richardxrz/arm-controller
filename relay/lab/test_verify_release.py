"""仅使用临时合成清单和无执行代码的版本字段，绝不运行安装器。"""
import hashlib
import json
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile, ZipInfo

if __package__:
    from .verify_release import MAC, WEB, WIN, verify, uninstall_product
else:
    from verify_release import MAC, WEB, WIN, verify, uninstall_product


def checksum(items):
    return ''.join(f'{hashlib.sha256(blob).hexdigest()}  {key}\n' for key, blob in sorted(items.items()))


def metadata(version, product='Relay'):
    """只构造 VS_VERSION_INFO 固定字段和产品名字节，不创建可运行的 PE。"""
    a, b, c = map(int, version.split('.'))
    words = (a << 16 | b, c << 16)
    fixed = struct.pack('<13I', 0xfeef04bd, 0x10000, *words, *words, *([0]*7))
    title = (product + '\0').encode('utf-16-le')

    def block(key, value, text):
        head = (key+'\0').encode('utf-16-le')
        head += bytes(-(6+len(head)) % 4)
        return struct.pack('<3H', 6+len(head)+len(value), len(value)//(2 if text else 1), int(text)) + head + value

    prop = block('ProductName', title, True)
    root = block('VS_VERSION_INFO', fixed+prop, False)
    return b'MZ'+bytes(6)+root[:2]+struct.pack('<H',len(fixed))+root[4:]


class DownloadTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix='relay-release-')
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.source = self.base/'合成源码'
        self.app = self.source/'project/app'
        self.dist = self.app/'dist'
        self.dist.mkdir(parents=True)
        (self.app/'src').mkdir()
        tools = self.source/'project/tools'
        tools.mkdir()
        self.version = '0.23.0'
        self.preview = 'Relay-0.23.0-Preview-Setup-x64.exe'
        self.release = 'Relay-Setup-x64.exe'
        self.product = 'Relay 机械臂工作台'
        self.page = '<html><head><script>const v="0.23.0"</script></head><body>Relay</body></html>'
        self.cad = 'window.RelayCAD={};\n'
        (self.dist/'index.html').write_bytes(self.page.encode())
        (self.dist/'Relay-CAD.js').write_bytes(self.cad.encode())
        (self.app/'src/version.ts').write_text("export const version='0.23.0'\n", encoding='utf8')
        for name in ('package.json','package-lock.json'):
            (self.app/name).write_text(json.dumps({'version':self.version}), encoding='utf8')
        self.common = {'Relay.html':self.page.encode(), 'Relay-CAD.js':self.cad.encode(),
                       'README.md':b'# Relay 0.23.0\n[Open](Relay.html#demo)\n', 'shared.txt':b'data'}
        self.mac = {'project/app/dist/index.html':self.page.encode(), 'project/app/dist/Relay-CAD.js':self.cad.encode(),
                    'project/CMakeLists.txt':b'project(Relay VERSION 0.23.0 LANGUAGES CXX)',
                    'project/tools/build-macos.sh':b'#!/bin/sh\n', 'project/notices/info.md':b'test'}
        self.windows = {'Relay.exe':metadata(self.version)}
        self.notices = {'notices/info.md':b'test'}
        plan = {'common':list(self.common),'mac':list(self.mac),'windows':list(self.windows),'notices':list(self.notices)}
        (tools/'release-files.json').write_text(json.dumps(plan), encoding='utf8')
        credits = '<template id="relay-third-party"><pre>Relay 0.23.0\ncredits</pre></template>'
        embedded = self.page.replace('</head>', '<script>\n'+self.cad+'\n</script>\n</head>')
        self.single = embedded.replace('</body>',credits+'</body>').encode()

    def output(self, mode='preview', *, win_extra=None, product=None, duplicate=False, wrong_root=False, missing_web=False):
        out = self.base/mode
        out.mkdir(exist_ok=True)

        def archive(filename, platform, files):
            root = 'Relay-'+platform+('-0.22.0/' if wrong_root else '-0.23.0/')
            checks = checksum(files)
            if duplicate:
                checks += checks.splitlines()[0]+'\n'
            with ZipFile(out/filename, 'w') as z:
                for key, data in files.items():
                    item = ZipInfo(root+key)
                    item.external_attr = (0o100755 if key.endswith('.sh') else 0o100644) << 16
                    z.writestr(item,data)
                z.writestr(root+'SHA256.txt',checks)

        if not missing_web:
            (out/WEB).write_bytes(self.single)
        common = self.common | self.notices
        archive(MAC, 'Mac', common | self.mac)
        if mode != 'web':
            nested = {'Windows/'+k:v for k,v in (self.windows | self.notices).items()}
            archive(WIN, 'Windows', common | nested | (win_extra or {}))
        if mode in ('release','preview'):
            name = self.release if mode == 'release' else self.preview
            title = self.product + (' 0.23 试用版' if mode == 'preview' else '')
            (out/name).write_bytes(metadata(self.version,product or title))
        blobs = {p.name:p.read_bytes() for p in out.iterdir() if p.name != 'SHA256SUMS.txt'}
        if missing_web:
            blobs[WEB] = self.single
        (out/'SHA256SUMS.txt').write_text(checksum(blobs),encoding='utf8')
        return out

    def test_preview_series_key(self):
        self.assertEqual(uninstall_product("0.23.0","preview"), "Relay.ArmWorkbench.Preview023")
        self.assertEqual(uninstall_product("0.24.5","preview"), "Relay.ArmWorkbench.Preview0.24")
        self.assertNotEqual(uninstall_product("1.10.0","preview"),uninstall_product("11.0.0","preview"))
        self.assertEqual(uninstall_product("0.24.5","release"), "Relay.ArmWorkbench")
        self.assertIsNone(uninstall_product("0.24.5","portable"))

    def test_modes(self):
        for mode, count in [('release',4), ('preview',4), ('portable',3), ('web',2)]:
            with self.subTest(mode=mode):
                folder = self.output(mode)
                info = verify(folder,self.source)
                self.assertEqual((info['mode'],len(info['artifacts'])),(mode,count))
                self.assertEqual(verify(folder,self.source,mode), info)
                with self.assertRaisesRegex(ValueError,'发布组合'):
                    verify(folder,self.source,'preview' if mode == 'release' else 'release')

    def test_unlisted_or_mixed_installers(self):
        out = self.output()
        (out/self.release).write_bytes(b'old')
        with self.assertRaisesRegex(ValueError,'清单外'):
            verify(out,self.source)
        with self.assertRaisesRegex(ValueError,'发布组合'):
            verify(self.output(),self.source)

    def test_renamed_installer_and_stale_binary(self):
        with self.assertRaisesRegex(ValueError,'产品名'):
            verify(self.output(product=self.product),self.source)
        self.windows['Relay.exe'] = metadata('0.22.0')
        with self.assertRaisesRegex(ValueError,'二进制文件版本'):
            verify(self.output('portable'),self.source)

    def test_outer_and_inner_checksums(self):
        out = self.output()
        (out/WEB).write_bytes(b'wrong')
        with self.assertRaisesRegex(ValueError,'外层摘要'):
            verify(out,self.source)
        out = self.output(duplicate=True)
        with self.assertRaisesRegex(ValueError,'重复'):
            verify(out,self.source)
        outer = out/'SHA256SUMS.txt'
        data = outer.read_text('utf8')
        outer.write_text(data+data,encoding='utf8')
        with self.assertRaisesRegex(ValueError,'重复'):
            verify(out,self.source)

    def test_missing_and_old_installer(self):
        out = self.output()
        (out/'Relay-0.22.0-Preview-Setup-x64.exe').write_bytes(metadata('0.22.0'))
        with self.assertRaisesRegex(ValueError,'清单外'):
            verify(out,self.source)
        with self.assertRaises(FileNotFoundError):
            verify(self.output('web',missing_web=True),self.source)

    def test_mac_project_and_html_titles(self):
        self.mac['project/CMakeLists.txt'] = b'project(Relay VERSION 0.22.0 LANGUAGES CXX)'
        with self.assertRaisesRegex(ValueError,'Mac 工程版本'):
            verify(self.output('web'),self.source)
        self.mac['project/CMakeLists.txt'] = b'project(Relay VERSION 0.23.0 LANGUAGES CXX)'
        self.common['先读我.html'] = b'<title>Relay 0.22.0</title>'
        manifest = self.source/'project/tools/release-files.json'
        plan = json.loads(manifest.read_text('utf8'))
        plan['common'].append('先读我.html')
        manifest.write_text(json.dumps(plan),encoding='utf8')
        with self.assertRaisesRegex(ValueError,'标题版本'):
            verify(self.output('web'),self.source)

    def test_unsafe_path_and_wrong_root(self):
        out = self.output(wrong_root=True)
        with self.assertRaisesRegex(ValueError,'根目录版本'):
            verify(out,self.source)
        (out/'SHA256SUMS.txt').write_text('0'*64+'  ../private\n',encoding='utf8')
        with self.assertRaisesRegex(ValueError,'路径异常'):
            verify(out,self.source)

    def test_stale_frontend_or_lock(self):
        out = self.output('web')
        (self.dist/'index.html').write_text(self.page.replace('0.23.0','0.22.0'),encoding='utf8')
        with self.assertRaisesRegex(ValueError,'预构建页面'):
            verify(out,self.source)
        (self.app/'package-lock.json').write_text('{"version":"0.18.0"}',encoding='utf8')
        with self.assertRaisesRegex(ValueError,'package-lock'):
            verify(out,self.source)

    def test_embedded_app_and_license(self):
        single = self.single
        self.single = single.replace(b'<body>',b'<body>old')
        with self.assertRaisesRegex(ValueError,'单文件版页面'):
            verify(self.output('web'),self.source)
        self.single = single.replace(b'Relay 0.23.0',b'Relay 0.22.0')
        with self.assertRaisesRegex(ValueError,'许可声明'):
            verify(self.output('web'),self.source)

    def test_mac_copy_and_cross_package_drift(self):
        with self.assertRaisesRegex(ValueError,'公共文件不同'):
            verify(self.output(win_extra={'shared.txt':b'mismatch'}),self.source)
        self.mac['project/app/dist/index.html'] = b'stale'
        with self.assertRaisesRegex(ValueError,'工程副本'):
            verify(self.output('web'),self.source)

    def test_mac_script_and_user_guide(self):
        self.mac['project/tools/build-macos.sh'] = b'#!/bin/sh\r\n'
        with self.assertRaisesRegex(ValueError,'非 LF'):
            verify(self.output('web'),self.source)
        self.mac['project/tools/build-macos.sh'] = b'#!/bin/sh\n'
        self.common['README.md'] = b'# Relay 0.22.0'
        with self.assertRaisesRegex(ValueError,'标题版本'):
            verify(self.output('web'),self.source)
        self.common['README.md'] = b'# Relay 0.23.0\n[Missing](missing.md)'
        with self.assertRaisesRegex(ValueError,'未找到引用'):
            verify(self.output('web'),self.source)

    @unittest.skipUnless(shutil.which('pwsh'),'需要 PowerShell 7')
    def test_powershell_read_only_portable(self):
        out = self.output('portable')
        script = Path(__file__).with_name('verify_installer.ps1')
        result = subprocess.run(['pwsh','-NoProfile','-NonInteractive','-File',str(script),'-CheckOnly',
                                 '-Package',str(out),'-Source',str(self.source),'-Mode','Portable',
                                 '-PythonExe',sys.executable],check=True,capture_output=True)
        self.assertEqual(json.loads(result.stdout),verify(out,self.source))


if __name__ == '__main__':
    unittest.main()
