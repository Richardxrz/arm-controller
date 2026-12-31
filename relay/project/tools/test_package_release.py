"""合成打包回归，使用现有只读验包器，不构建、不运行程序或安装器。"""
import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

if __package__:
    from . import package_release as package
else:
    import package_release as package

with patch.object(sys, 'path', [str(package.ROOT/'lab'), *sys.path]):
    import verify_release as verifier

TEMPLATE = (package.HERE/'下载包说明.md.in').read_text(encoding='utf-8-sig')
LINKS = '[联合回放](Relay.html#sync) · [对时指南](使用说明.html#sync) · [合成示例](输入示例/environment.relaycoop)'
NOTE = '核对 A 第 8 行和 B 第 18 行的 0.25 °C 温差。用 .relaycoop 单独交接，切换工程前先导出。'


class ReadmeTest(unittest.TestCase):
    def test_versions_and_local_links(self):
        approved = set(package.PLAN['common'] + package.PLAN['notices'])
        for version in (package.VERSION, '0.25.17', '1.12.3'):
            with self.subTest(version=version):
                notes = package.render_readme(TEMPLATE, version)
                series = '.'.join(version.split('.')[:2])
                self.assertTrue(notes.startswith(f'# Relay {version} · '))
                self.assertIn(f'- Windows {series} 试用安装包', notes)
                self.assertIn('/DPREVIEW_SERIES='+series, package.preview_defines(version))
                self.assertIn('[个人布局](Relay.html#layout)', notes)
                self.assertIn('[分享前检查](Relay.html#share)', notes)
                self.assertIn('[扩展中心](Relay.html#extensions)', notes)
                self.assertIn('[示例模板](输入示例/环境概览.relayext)', notes)
                self.assertIn('[视频观察](Relay.html#video)', notes)
                self.assertIn('[试录指南](使用说明.html#video)', notes)
                self.assertIn(LINKS, notes)
                self.assertIn(NOTE, notes)
                self.assertIn('releases/tag/relay-v0.18.0', notes)
                self.assertNotRegex(notes, r'@[A-Za-z_][A-Za-z0-9_]*@')
                verifier.check_links('README.md', notes, approved, version)

    def test_old_or_ambiguous_template(self):
        for broken in (
            package.render_readme(TEMPLATE, '0.24.0'),
            TEMPLATE.replace('@RELAY_VERSION@', '0.24.0'),
            TEMPLATE.replace('@PREVIEW_SERIES@', '0.24'),
            TEMPLATE.replace('@RELAY_VERSION@', '0.24.0') + '\n@RELAY_VERSION@',
            TEMPLATE + '\n@PREVIEW_SERIES@',
            TEMPLATE + '\n@UNKNOWN@',
        ):
            with self.assertRaisesRegex(ValueError, '下载包说明.*模板'):
                package.render_readme(broken, '1.12.3')

    def test_verifier_still_rejects_an_old_title(self):
        stale = package.render_readme(TEMPLATE, '0.24.0')
        with self.assertRaisesRegex(ValueError, '随包说明标题版本已过期'):
            verifier.check_links('README.md', stale, set(), '0.25.0')


class BundleTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix='relay-readme-')
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name).resolve()
        self.root = base/'合成源码'
        self.portable = base/'便携测试'
        self.output = base/'测试输出'
        self.notes = self.root/'project/tools/下载包说明.md.in'
        self.version = '1.12.3'
        # 只合成模板引用的占位文件和入口，不读取实际构建或用户文件。
        assets = ['使用说明.html', '先读我.html', 'Mac 构建.html', '键鼠与模型库.html',
                  '验证/控制器与日志复核.html', '检查图/版本与更新.jpg', '检查图/采集诊断.jpg', '检查图/视频观察.jpg',
                  '检查图/个人布局.jpg', '检查图/分享前检查.jpg', '检查图/扩展中心.jpg', '输入示例/环境概览.relayext',
                  '输入示例/环境监测.relayio', '输入示例/environment.relaycoop']
        self.plan = dict(common=['README.md', 'Relay.html', 'Relay-CAD.js', 'relay-versions.json', *assets],
                         mac=[], windows=['fixture.bin'], notices=['notices/说明.md'])

        def put(path, text='fixture'):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(text.encode('utf8'))

        for name in assets:
            put(self.root/name)
        put(self.notes, '\ufeff'+TEMPLATE.replace('\n', '\r\n'))
        put(self.root/'project/tools/release-files.json', json.dumps(self.plan))
        put(self.root/'project/notices/说明.md')
        app = self.root/'project/app'
        put(app/'package.json', json.dumps(dict(version=self.version)))
        record = dict(format='relay-versions', schema=1, web=self.version, stable='0.21.0')
        put(app/'relay-versions.json', json.dumps(record, separators=(',', ':'))+'\n')
        put(app/'dist/index.html', f'<html><head><meta name="relay-version" content="{self.version}"/>'
                                  '</head><body>Example</body></html>')
        put(app/'dist/Relay-CAD.js', 'window.RelayCAD={};')
        put(self.portable/'fixture.bin')
        put(self.root/'README.md', 'personal local note')
        put(self.portable/'RelayData/private.txt', 'personal local note')

    def build(self, portable=True):
        argv = ['package_release.py', str(self.output)]
        if portable:
            argv.extend(['--portable', str(self.portable)])
        with patch.multiple(package, ROOT=self.root, VERSION=self.version, PLAN=self.plan), \
                patch.object(sys, 'argv', argv), contextlib.redirect_stdout(io.StringIO()), \
                patch.object(package.subprocess, 'run', side_effect=AssertionError('不能启动外部程序')):
            package.main()

    def test_portable_and_web_archives(self):
        original = self.notes.read_bytes()
        expected = package.render_readme(TEMPLATE, self.version).encode('utf8')
        for portable in (False, True):
            with self.subTest(portable=portable):
                self.build(portable)
                result = verifier.verify(self.output, self.root, 'portable' if portable else 'web')
                self.assertEqual(set(p.name for p in self.output.iterdir()),
                                 {'SHA256SUMS.txt', *result['artifacts']})
                for platform, asset in [('Mac', verifier.MAC), ('Windows', verifier.WIN)]:
                    if asset in result['artifacts']:
                        with ZipFile(self.output/asset) as archive:
                            self.assertEqual(archive.read(f'Relay-{platform}-{self.version}/README.md'), expected)
                self.assertEqual(self.notes.read_bytes(), original)
                self.assertEqual((self.root/'README.md').read_text('utf8'), 'personal local note')

    def test_reject_old_template_before_writing_any_artifacts(self):
        self.notes.write_text(package.render_readme(TEMPLATE, '0.24.0'), encoding='utf8')
        with self.assertRaisesRegex(ValueError, '下载包说明.*模板'):
            self.build()
        self.assertFalse(list(self.output.iterdir()))

    def test_require_one_approved_readme(self):
        common = self.plan['common']
        for missing_or_duplicate in (common[1:], common + ['README.md']):
            self.plan['common'] = missing_or_duplicate
            with self.assertRaisesRegex(ValueError, '发布清单.*README'):
                self.build()
            self.assertFalse(list(self.output.iterdir()))


if __name__ == '__main__':
    unittest.main()
