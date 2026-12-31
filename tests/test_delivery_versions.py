"""版本来源和试用版标记的回归检查。不安装程序也不写入注册表。"""
import json
import re
import unittest
import tempfile
from pathlib import Path
from zipfile import ZipFile
from relay.project.tools import package_release as pkg
from tools import build_pages as pages


class DeliveryVersions(unittest.TestCase):
    def test_preview_separate(self):
        current = pkg.preview_defines(pkg.VERSION)
        self.assertEqual(current[0], '/DRELAY_TRIAL')
        self.assertIn('/DPREVIEW_SERIES=' + pkg.VERSION.rsplit('.', 1)[0], current)
        marked = set()
        for series in ('0.24', '0.25', '1.1', '11.0', '1.10'):
            options = pkg.preview_defines(series + '.0')
            self.assertEqual(options, pkg.preview_defines(series + '.555'))
            self.assertRegex(options[2], r'^/DPREVIEW_PRODUCT=\{[A-F0-9-]{36}\}$')
            self.assertNotIn(options[2], marked)
            marked.add(options[2])
        nsis = (pkg.HERE / 'setup.nsi').read_text('utf8')
        self.assertIn('Relay.ArmWorkbench.Preview${PREVIEW_SERIES}', nsis)
        self.assertIn('Relay-${PREVIEW_SERIES}-Preview', nsis)
        self.assertIn('!define PRODUCT "${PREVIEW_PRODUCT}"', nsis)
        self.assertIn('!define PRODUCT "{C64B45CB-934D-4E49-A4ED-C80CE70C25EA}"', nsis)
        self.assertNotIn('Preview023', nsis)

    def test_reject_mixed_version(self):
        for value in ('0.23.1', '0.24', '0.24.0-dev', '0.24.0.1', '00.24.0', '0.24.1\n', '65536.0.1'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                pkg.preview_defines(value)

    def test_reproducible_zip(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            data = folder / 'build.sh'
            data.write_bytes(b'#!/bin/sh\\n')
            first, second = (folder / name for name in ('first.zip','second.zip'))
            for output in (first,second):
                pkg.archive(output,'Relay',{'build.sh':data})
            self.assertEqual(first.read_bytes(),second.read_bytes())
            with ZipFile(first) as archive:
                self.assertEqual({entry.date_time for entry in archive.infolist()},{(1980,1,1,0,0,0)})
                self.assertEqual(archive.getinfo('Relay/SHA256.txt').external_attr>>16,0o100644)
                self.assertEqual(archive.getinfo('Relay/build.sh').external_attr>>16,0o100755)

    def test_app_lock_matches_manifest(self):
        app=pkg.ROOT / 'project/app'
        manifest=json.loads((app/'package.json').read_text('utf8'))
        lock=json.loads((app/'package-lock.json').read_text('utf8'))
        self.assertEqual(manifest['version'],pkg.VERSION)
        self.assertEqual(lock['version'],pkg.VERSION)
        for key in ('name','version','dependencies','devDependencies'):
            self.assertEqual(lock['packages'][''][key],manifest[key])
        # 只更新应用本身的版本。发布时不能把相同数字写进第三方依赖的声明。
        modules=lock['packages']
        for parent,name in [('react-dom','scheduler'),('vite','esbuild')]:
            requirement=modules['node_modules/'+parent]['dependencies'][name]
            version=modules['node_modules/'+name]['version']
            alternatives=requirement.split(' || ')
            self.assertEqual(len(alternatives),len(set(alternatives)))
            # 当前两项使用 ^x.y.z。换用其他范围时以 npm ci 的依赖解析为准。
            if all(re.fullmatch(r'\^\d+\.\d+\.\d+',v) for v in alternatives):
                installed=tuple(map(int,version.split('.')))
                def accepts(spec):
                    lo=tuple(map(int,spec[1:].split('.')))
                    width=1 if lo[0] else (2 if lo[1] else 3)
                    return installed>=lo and installed[:width]==lo[:width]
                self.assertTrue(any(accepts(item) for item in alternatives),parent)

    def test_source_versions(self):
        self.assertEqual(pkg.VERSION, pages.VERSION)
        home = (pages.PAGES / 'index.html').read_text('utf8')
        self.assertEqual(pages.version_file(home), pkg.ROOT / 'project/app/relay-versions.json')
        cmake = (pkg.ROOT / 'project/CMakeLists.txt').read_text('utf8')
        self.assertRegex(cmake, r'project\(Relay VERSION ' + re.escape(pkg.VERSION) + ' ')
        self.assertIn('RELAY_VERSION_OFFSET LESS 0', cmake)
        self.assertIn('relay-versions.json', pkg.PLAN['common'])
        for kind in ('mac', 'common'):
            files = pkg.PLAN[kind]
            self.assertEqual(len(files), len(set(map(str.casefold, files))))
        self.assertIn('project/tools/macos_bundle.py', pkg.PLAN['mac'])
