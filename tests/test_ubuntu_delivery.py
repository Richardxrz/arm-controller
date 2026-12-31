"""Ubuntu 双发行版安装包的边界检查。全部输入均为合成文件，不运行安装器。"""
from copy import deepcopy
from pathlib import Path
import os
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from relay.project.tools import ubuntu_bundle as pkg


class UbuntuDelivery(TestCase):
    def setUp(self):
        self.tmp=TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name).resolve()
        self.build=self.root/'checked'
        self.build.mkdir()
        self.out=self.root/'download'
        self.version=pkg.read(pkg.PROJECT/'app/package.json')['version']
        self.meta=pkg.info(self.version,'22.04','1'*40)
        self.platform=dict(platform='linux',architecture='x86_64',qtVersion=pkg.QT_VERSION,appVersion=self.version,serialPort=True)
        self.project=dict(platformInfo=self.platform,platformChecked=True)
        self.web=dict(expected=self.version,system='Linux',passed=True,runs=[
            dict(mode=mode,passed=True,version='v'+self.version,cancelled=True,
                 navigation=['设备中心','输入映射','数据回放','模型库','工作台'],
                 demo=dict(count=195,anomalies=5,selected=80),devices=0,external=0,errors=0,
                 storage='temporary' if mode=='offline' else 'saved',renderer='cpu') for mode in ('web','offline')])

    def test_distinct_builds(self):
        a,b=(pkg.info(self.version,x,'d'*40) for x in pkg.TARGETS)
        self.assertNotEqual(a['filename'],b['filename'])
        for m in (a,b):
            self.assertIn(m['ubuntu'],m['filename'])
            self.assertIn(m['ubuntu'],m['debVersion'])
            self.assertIn('sudo apt install ./'+m['filename'],pkg.release_note(m))
            self.assertEqual(m['arch'],'amd64')
            self.assertEqual('AppArmor' in pkg.release_note(m),m['ubuntu']=='24.04')
        for args in [('1.0.0','20.04','a'*40),('1.0.0','24.04','main'),('1.0.0/..','24.04','c'*40)]:
            with self.assertRaises(ValueError):
                pkg.info(*args)

    def test_no_abi_mix(self):
        table=' 2: GLIBC_2.2.5  3: GLIBCXX_3.4.30 4: GLIBC_2.35'
        self.assertEqual(pkg.check_abi(table,'22.04'),(2,35))
        with self.assertRaises(ValueError):
            pkg.check_abi(table+' GLIBC_2.38','22.04')
        self.assertEqual(pkg.check_abi(table+' GLIBC_2.39','24.04'),(2,39))
        with self.assertRaises(ValueError):
            pkg.check_abi('GLIBC_2.40','24.04')
        self.assertTrue(pkg.LOCAL_SONAME.fullmatch('libQt6XcbQpa.so.6'))
        self.assertTrue(pkg.LOCAL_SONAME.fullmatch('libicui18n.so.73'))
        self.assertIsNone(pkg.LOCAL_SONAME.fullmatch('libc.so.6'))
        self.assertEqual(pkg.needed('0x (NEEDED) Shared library: [libQt6Core.so.6]\n  (NEEDED) Shared library: [libc.so.6]'),
                         {'libQt6Core.so.6','libc.so.6'})

    def test_icu_data_without_needed(self):
        data='  0x000000000000000e (SONAME)  Library soname: [libicudata.so.73]'
        self.assertEqual(pkg.library_names(data,'libicudata.so.73'),set())
        normal=' (NEEDED) Shared library: [libicudata.so.73]'
        self.assertEqual(pkg.library_names(normal,'libicuuc.so.73'),{'libicudata.so.73'})
        for row,name in [('', 'libicudata.so.73'),(data,'libicudata.so.72'),(data,'Relay'),
                         (data+'\n (NEEDED) unknown','libicudata.so.73'),
                         (data+'\n (NEEDED) Shared library: [/tmp/a.so]','libicudata.so.73'),
                         (' (NEEDED) Shared library: [../lib/a.so]','Relay')]:
            with self.assertRaises(ValueError):
                pkg.library_names(row,name)

    def test_no_external_kit_path(self):
        kit=self.root/'Qt'
        kit.mkdir()
        (self.root/'private').write_bytes(b'private')
        with self.assertRaises(ValueError):
            pkg.kit_path(kit,'../private')
        with self.assertRaises(FileNotFoundError):
            pkg.kit_path(kit,'missing')

    def test_launchers_and_system_defaults(self):
        desktop=pkg.regular(pkg.TOOLS,'relay-workbench.desktop').read_text('utf8')
        self.assertIn('Exec=relay-workbench\n',desktop)
        self.assertIn('Terminal=false',desktop)
        self.assertIn('Icon=relay-workbench\n',desktop)
        profile=pkg.regular(pkg.TOOLS,'relay-workbench.apparmor').read_text('utf8')
        self.assertEqual(profile.count('userns,'),2)
        self.assertNotIn('*',profile)
        self.assertEqual(re.findall(r'(?m)^(/[^ ]+) flags=',profile),
                         ['/opt/relay-workbench/bin/Relay','/opt/relay-workbench/libexec/QtWebEngineProcess'])
        for file in ('postinst','prerm'):
            script=pkg.regular(pkg.TOOLS,file).read_text('utf8')
            self.assertIn('/etc/apparmor.d/relay-workbench',script)
            self.assertNotRegex(script,'sysctl|chmod|sudo|/etc/apt/|curl|wget|--no-sandbox')
            if sys.platform=='linux':
                subprocess.run(['/bin/sh','-n',str(pkg.TOOLS/file)],check=True)
        with patch.dict(os.environ, {'LD_LIBRARY_PATH':'old','QT_PLUGIN_PATH':'old','QTWEBENGINEPROCESS_PATH':'old',
                                      'QTDIR':'old','QTWEBENGINE_CHROMIUM_FLAGS':'old'}):
            self.assertFalse(any(v=='old' and k.startswith(('QT','LD_')) for k,v in pkg.clean_env().items()))

    def test_native_receipt(self):
        pkg.match_platform(self.project,self.meta)
        for key,invalid in [('platform','windows'),('architecture','arm64'),('appVersion','0.0.1'),
                            ('qtVersion','6.8.3'),('serialPort',False),('serialPort',1)]:
            with self.assertRaises(ValueError):
                pkg.match_platform(dict(platformChecked=True,platformInfo={**self.platform,key:invalid}),self.meta)
        with self.assertRaises(ValueError):
            pkg.match_platform(dict(platformChecked=1,platformInfo=self.platform),self.meta)

    def test_web_report(self):
        pkg.verify_web(self.web,self.meta)
        for key,bad in [('expected','v1'),('system','Windows'),('passed',False),('runs',self.web['runs'][:1])]:
            with self.assertRaises(ValueError):
                pkg.verify_web({**self.web,key:bad},self.meta)
        for key,bad in [('devices',1),('external',1),('errors',1),('passed',False),('mode','web'),
                        ('storage','saved'),('renderer','webgl'),('version','v0.0.1'),('cancelled',False),('navigation',[])]:
            data=deepcopy(self.web)
            data['runs'][1][key]=bad
            with self.assertRaises(ValueError):
                pkg.verify_web(data,self.meta)

    def prepare(self):
        dest=self.build/self.meta['filename']
        dest.write_bytes(b'debian example')
        (self.build/'private.txt').write_bytes(b'not for distribution')
        self.report=dict(sha256=pkg.sha(dest),elfs=42,glibc='2.35')
        pkg.store(self.build/'web.json',self.web)
        for backend in ['xcb','wayland']:
            folder=self.build/f'隔离验证 {backend}'
            folder.mkdir()
            pkg.store(folder/'project-qa.json',self.project)
            pkg.store(self.build/(backend+'.json'),dict(**self.meta,verified=True,backend=backend,reports=4,renderer='cpu'))

    def offer(self):
        with patch.object(pkg,'checked_build',return_value=self.report):
            pkg.offer(self.build,self.meta,self.out)

    def test_archive_allowlist(self):
        self.prepare()
        self.offer()
        self.assertEqual({f.name for f in self.out.iterdir()},
                         {'先读我.txt','receipt.json','SHA256SUMS.txt',self.meta['filename']})
        receipt=pkg.read(self.out/'receipt.json')
        self.assertEqual(receipt['backends'],['xcb','wayland'])
        self.assertIn('linux_storage_test',receipt['ctest'])
        self.assertFalse(receipt['physicalDevicesTested'])
        sums=(self.out/'SHA256SUMS.txt').read_text('utf8').splitlines()
        self.assertEqual(len(sums),3)
        for line in sums:
            expected,name=line.split('  ',1)
            self.assertEqual(pkg.sha(self.out/name),expected)
        with self.assertRaises(FileExistsError):
            self.offer()

    def test_requires_verified_install(self):
        self.prepare()
        result=self.build/'wayland.json'
        original=pkg.read(result)
        for key,value in [('verified',False),('backend','xcb'),('reports',3),('ubuntu','24.04'),('renderer','unknown')]:
            pkg.store(result,{**original,key:value})
            with self.assertRaises(ValueError):
                self.offer()
            self.assertFalse(self.out.exists())
        result.unlink()
        with self.assertRaises(ValueError):
            self.offer()
        self.assertFalse(self.out.exists())

    def test_workflow_is_manual_and_bounded(self):
        path=pkg.PROJECT.parents[1]/'.github/workflows/relay-ubuntu.yml'
        text=path.read_text('utf8')
        self.assertIn('workflow_dispatch:',text)
        self.assertNotRegex(text,r'\b(push|schedule|pull_request|workflow_run):')
        self.assertIn("github.ref == 'refs/heads/main'",text)
        self.assertNotIn('secrets.',text)
        self.assertIn('persist-credentials: false',text)
        self.assertIn('contents: read',text)
        self.assertNotIn('contents: write',text)
        self.assertIn('if: success() && inputs.offer_linux',text)
        self.assertIn('default: false',text)
        self.assertIn('retention-days: 7',text)
        self.assertEqual(text.count('uses: actions/upload-artifact@'),1)
        self.assertIn('path: ${{ runner.temp }}/relay-ubuntu-download/',text)
        self.assertEqual(text.count('uses: '),len(re.findall(r'uses: actions/[\w-]+@[0-9a-f]{40}\b',text)))
        self.assertIn('["22.04","24.04"]',text)
        self.assertNotRegex(text,'--no-sandbox|QTWEBENGINE_DISABLE_SANDBOX|sysctl')
        self.assertIn('xvfb-run',text)
        self.assertIn('weston --backend=headless-backend.so',text)
        self.assertIn('--require-hashes',text)
        self.assertIn('setup-node@',text)
