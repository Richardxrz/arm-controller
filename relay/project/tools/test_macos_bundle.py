"""仅使用临时合成文件。禁止实际调用构建工具、自测程序或系统镜像工具。"""
import contextlib
import io
import os
import shutil
import subprocess
from zipfile import ZipFile
from pathlib import Path
import plistlib
import tempfile
import unittest
from unittest.mock import patch

if __package__:
    from . import macos_bundle as m
else:
    import macos_bundle as m

HERE = Path(__file__).resolve().parent
SCRIPT = HERE/'build-macos.sh'
VERSION = '0.29.0'
VIDEO = dict(width=960, height=540, bars=6, cameraHidden=True, recordDisabled=True)


def put(root, name, data=b'fixture'):
    p = root/name
    p.parent.mkdir(exist_ok=True,parents=True)
    p.write_bytes(data if isinstance(data,bytes) else data.encode())
    return p


def project(path):
    put(path,'CMakeLists.txt',f'project(Relay VERSION {VERSION} LANGUAGES CXX)')
    put(path,'app/dist/index.html',f'<head><meta name="relay-version" content="{VERSION}"/>'
        '<script>const old="0.21.0"</script></head>')
    put(path,'app/dist/Relay-CAD.js','window.RelayCAD={}')
    for name in ('native/main.cpp','native/relay.icns','native/relay.png','examples/bracket.step',
                 'tools/build-macos.sh','tools/macos_bundle.py'):
        put(path,name)
    for name in m.NOTICES:
        put(path,'notices/'+name)


def bundle(path, omit='', app_version=VERSION, serial=False):
    info = {'CFBundleExecutable':'Relay','CFBundleIdentifier':'local.relay.workbench',
            'CFBundleVersion':app_version,'CFBundleShortVersionString':app_version}
    put(path,'Contents/Info.plist',plistlib.dumps(info))
    put(path,'Contents/Resources/relay.icns')
    put(path,'Contents/MacOS/Relay').chmod(0o755)
    root = path/'Contents/Frameworks/QtWebEngineCore.framework/Versions/A'
    helper = path/'Contents/Helpers/QtWebEngineProcess.app/Contents'
    put(helper,'Info.plist',plistlib.dumps({'CFBundleExecutable':'QtWebEngineProcess'}))
    if omit != 'helper':
        put(helper,'MacOS/QtWebEngineProcess').chmod(0o755)
    put(root,'QtWebEngineCore')
    if serial:
        put(path,'Contents/Frameworks/QtSerialPort.framework/Versions/A/QtSerialPort')
    put(path,'Contents/Frameworks/QtWebEngineWidgets.framework/Versions/A/QtWebEngineWidgets')
    put(path,'Contents/PlugIns/platforms/libqcocoa.dylib')
    for name in ('icudtl.dat','qtwebengine_resources.pak','qtwebengine_resources_100p.pak',
                 'qtwebengine_resources_200p.pak','qtwebengine_locales/zh-CN.pak'):
        if name != omit:
            put(root,'Resources/'+name)


def probe(path, arch):
    return ({arch} if path.name == 'Relay' else m.ARCHES), ['@rpath/QtCore','/usr/lib/libSystem.B.dylib']


def reports(path, observations=6):
    m.store(path/'relay-qa.json',{'backend':'Qt C++ v'+VERSION,'renderer':'test','issue':[],'status':'60 Hz'})
    m.store(path/'project-qa.json',{'ok':True,'frames':5,'recordingFrames':5,'inputCsv':True,'controllerCsv':True,
                                     'savedPoint':True,'observationPoints':observations,
                                     'cooperation':dict(sources=4,points=48,marks=25), 'videoPreview':VIDEO,
                                     'extensionCards':3,'sharedProjectFrames':5})
    m.store(path/'cad-qa.json',{'model':'bracket.step','triangles':'264'})
    m.store(path/'loads-qa.json',{'ok':True,'csv':True,'profile':True})


class MacTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='m ',dir=os.environ.get('RELAY_MAC_TEST_TMP'))
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name).resolve()
        self.project,self.qt = self.folder/'project',self.folder/'qt'
        self.app = self.folder/'Relay.app'
        self.out = self.folder/'output'
        self.config = {'version':VERSION,'arch':'arm64','qt':'6.10.3'}
        self.guard = patch.object(subprocess, 'run', side_effect=AssertionError('合成测试禁止启动任何外部程序'))
        self.guard.start()
        self.addCleanup(self.guard.stop)

    def test_source_from_mac_zip_or_repo(self):
        project(self.project)
        expected = m.source(self.project)
        self.assertEqual(expected['version'], VERSION)
        m.store(self.project/'app/package.json',{'version':VERSION})
        self.assertEqual(m.source(self.project),expected)
        put(self.project,'native/main.cpp','changed')
        self.assertNotEqual(m.source(self.project)['inputsSha256'],expected['inputsSha256'])

    def test_stale_frontend_and_missing_cad(self):
        project(self.project)
        put(self.project,'app/dist/index.html','const v="0.23.0"')
        with self.assertRaisesRegex(ValueError,'离线页面'):
            m.source(self.project)
        project(self.project)
        put(self.project,'app/dist/Relay-CAD.js',b'')
        with self.assertRaisesRegex(ValueError,'文件缺失'):
            m.source(self.project)

    def test_only_version_meta_in_head_is_authoritative(self):
        project(self.project)
        tag = f'<meta name="relay-version" content="{VERSION}"/>'
        for candidate in ('',tag+tag,tag.replace(VERSION,'0.21.0')):
            # 即使脚本和正文中含有当前版本的字符串、标签，也不能替代唯一的 head 标记。
            put(self.project,'app/dist/index.html',f'<head>{candidate}<script>const v="{VERSION}"</script>'
                f'</head><body>{tag}</body>')
            with self.assertRaisesRegex(ValueError,'relay-version'):
                m.source(self.project)

    def test_host_arch_and_translation(self):
        for arch in m.ARCHES:
            m.check_host(arch,arch,False)
        for arch,host,translated in [('x86_64','arm64',False),('x86_64','x86_64',True),('other','other',False)]:
            with self.assertRaisesRegex(ValueError,'原生'):
                m.check_host(arch,host,translated)

    def test_synthetic_bundle_and_frameworks_both_arches(self):
        bundle(self.app)
        for arch in m.ARCHES:
            report = m.audit(self.app,{**self.config,'arch':arch},False,probe)
            self.assertIn('QtWebEngineProcess.app',report['helper'])
            self.assertEqual(report['checkedBinaries'],5)

    def test_helper_locale_and_resources_required(self):
        for i,missing in enumerate(('helper','qtwebengine_locales/zh-CN.pak','qtwebengine_resources.pak')):
            app = self.folder/f'{i}.app'
            bundle(app,omit=missing)
            with self.subTest(missing=missing), self.assertRaises(ValueError):
                m.audit(app,self.config,False,probe)

    def test_wrong_app_version_and_execute_permission(self):
        bundle(self.app,app_version='0.23.0')
        with self.assertRaisesRegex(ValueError,'应用版本'):
            m.audit(self.app,self.config,False,probe)
        bundle(self.app)
        with patch('os.access',return_value=False), self.assertRaisesRegex(ValueError,'执行位'):
            m.audit(self.app,self.config,False,probe)

    def test_wrong_helper_slice_and_external_framework(self):
        bundle(self.app)
        def wrong_helper(path,arch):
            if path.name == 'QtWebEngineProcess':
                return {'x86_64'},[]
            return probe(path,arch)
        with self.assertRaisesRegex(ValueError,'架构不匹配 QtWebEngineProcess'):
            m.audit(self.app,self.config,False,wrong_helper)
        with self.assertRaisesRegex(ValueError,'开发机'):
            m.audit(self.app,self.config,False,lambda p,a: ({a},['/opt/Qt/lib/QtCore']))
        with self.assertRaisesRegex(ValueError,'架构不匹配 Relay'):
            m.audit(self.app,self.config,False,lambda p,a: (m.ARCHES,[]))

    def test_qa_reports_and_private_profile(self):
        env = m.isolated_env(self.folder)
        self.assertEqual(set(env),{'HOME','CFFIXED_USER_HOME','TMPDIR','XDG_CONFIG_HOME','XDG_CACHE_HOME',
                                   'XDG_DATA_HOME','PATH','LANG'})
        self.assertTrue(Path(env['HOME']).is_relative_to(self.folder))
        reports(self.folder)
        self.assertEqual(m.qa_results(self.folder,VERSION)['reports'],4)
        project = self.folder/'project-qa.json'
        m.store(project,{**m.read(project), 'cooperation':dict(sources=4,points=48,marks=0)})
        with self.assertRaisesRegex(ValueError,'联合回放'):
            m.qa_results(self.folder,VERSION)
        reports(self.folder,5)
        with self.assertRaisesRegex(ValueError,'合成快照'):
            m.qa_results(self.folder,VERSION)

    def test_video_preview_requires_rendered_pattern_and_desktop_controls(self):
        reports(self.folder)
        path = self.folder/'project-qa.json'
        project = m.read(path)
        self.assertEqual(m.qa_results(self.folder, VERSION)['videoPreview'], VIDEO)
        del project['videoPreview']
        for bad in (None, dict(width=640), dict(height=480), dict(bars=5), dict(cameraHidden=False),
                    dict(recordDisabled=False), dict(recordDisabled=1), dict(width='960')):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, '合成视频'):
                m.store(path, project if bad is None else dict(project, videoPreview={**VIDEO, **bad}))
                m.qa_results(self.folder, VERSION)

    def test_environment_cards_require_native_export(self):
        reports(self.folder)
        path = self.folder/'project-qa.json'
        project = m.read(path)
        self.assertEqual(m.qa_results(self.folder, VERSION)['extensionCards'], 3)
        del project['extensionCards']
        for bad in (None, 0, 2, 4, True, '3', 3.0, [3]):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, '环境卡片'):
                m.store(path, project if bad is None else dict(project, extensionCards=bad))
                m.qa_results(self.folder, VERSION)

    def test_share_requires_reopened_frames(self):
        reports(self.folder)
        path = self.folder/'project-qa.json'
        project = m.read(path)
        self.assertEqual(m.qa_results(self.folder, VERSION)['sharedProjectFrames'], 5)
        del project['sharedProjectFrames']
        for bad in (None, 0, 4, 6, True, '5', 5.0, [5]):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, '分享副本'):
                m.store(path, project if bad is None else dict(project, sharedProjectFrames=bad))
                m.qa_results(self.folder, VERSION)

    def test_optional_serial_module(self):
        bundle(self.app)
        m.audit(self.app,self.config,False,probe)
        with self.assertRaisesRegex(ValueError,'SerialPort'):
            m.audit(self.app,self.config,True,probe)
        bundle(self.app,serial=True)
        self.assertEqual(m.audit(self.app,self.config,True,probe)['checkedBinaries'],6)

    def test_original_mac_source_archive(self):
        project(self.project)
        rows = [m.sha(p)+'  '+p.relative_to(self.folder).as_posix()
                for p in self.project.rglob('*') if p.is_file()]
        put(self.folder,'SHA256.txt','\n'.join(rows))
        self.assertTrue(m.source(self.project)['sourceManifestChecked'])
        put(self.project,'tools/build-macos.sh','newer')
        with self.assertRaisesRegex(ValueError,'原始 Mac 包内容不一致'):
            m.source(self.project)

    def test_qt_argument_and_environment(self):
        for name in ('Qt6','Qt6Widgets','Qt6WebEngineWidgets','Qt6WebChannel'):
            put(self.qt,'lib/cmake/'+name+'/'+name+'Config.cmake')
        put(self.qt,'bin/macdeployqt').chmod(0o755)
        with patch.object(os,'environ',{'QTDIR':str(self.qt),'QT_ROOT_DIR':'wrong'}):
            self.assertEqual(m.resolve_qt(m.arguments([]).qt), self.qt)
        with patch.object(os,'environ',{'QTDIR':'wrong'}):
            args = m.arguments([str(self.qt),'--arch','x86_64','--dmg','--output',str(self.out)])
            self.assertEqual((m.resolve_qt(args.qt),args.arch,args.dmg,args.output),(self.qt,'x86_64',True,self.out))
        with patch.object(os,'environ',{}), patch.object(shutil,'which',return_value='qtpaths'), \
                patch.object(m,'capture',return_value=str(self.qt)):
            self.assertEqual(m.resolve_qt(None),self.qt)

    def test_junit_requires_real_runs(self):
        names = sorted(m.TESTS)
        self.assertIn('extension_manifest_test',names)
        self.assertTrue({'share_dialog_test','share_verify_test'} <= set(names))
        tests = ['<testcase name="'+name+'" status="run"/>' for name in names]
        def check(items):
            path = put(self.folder,'report.xml','<testsuite>'+''.join(items)+'</testsuite>')
            return m.test_report(path)
        self.assertEqual(check(tests),names)
        for bad in [tests[:-1],tests+[tests[0]],[row for row in tests if 'extension_manifest_test' not in row],
                    tests[:-1]+[tests[-1].replace('/>','><skipped/></testcase>')],
                    tests[:-1]+[tests[-1].replace('run','notrun')]]:
            with self.assertRaises(ValueError):
                check(bad)

    def test_unmanaged_output_and_exclusive_run(self):
        marker = put(self.out,'user.txt','keep')
        with self.assertRaisesRegex(ValueError,'其他文件'), m.workspace(self.out):
            self.fail('不能复用其他目录')
        self.assertEqual(marker.read_text('utf8'),'keep')
        fresh = self.folder/'fresh'
        with self.assertRaisesRegex(ValueError,'interrupted'), m.workspace(fresh):
            with self.assertRaisesRegex(ValueError,'构建锁'), m.workspace(fresh):
                self.fail('不能并行写同一位置')
            raise ValueError('interrupted')
        self.assertFalse(m.read(fresh/'status.json')['complete'])
        with m.workspace(fresh):
            pass
        self.assertTrue(m.read(fresh/'status.json')['complete'])

    def test_rpath_and_repacked_executable(self):
        fake = ('arm64','binary:\n\t@rpath/QtCore (compatibility version 6.0.0)',
                'Load command 3\n cmd LC_RPATH\n cmdsize 32\n path /opt/Qt/lib (offset 12)')
        with patch.object(m,'capture',side_effect=fake):
            self.assertIn('/opt/Qt/lib',m.inspect_binary(self.app,'arm64')[1])
        path = put(self.folder,'unpacked/Test/Relay.app/Contents/MacOS/Relay')
        original = m.inventory(self.folder/'unpacked/Test')
        path.write_bytes(b'drift')
        with self.assertRaisesRegex(ValueError,'解压后清单'):
            m.verify_unpacked(self.folder/'unpacked','Test',original)

    def test_publish_rollback_preserves_previous_app_and_files(self):
        old = put(self.out,'Relay.app/original')
        previous = put(self.out,'artifacts/original')
        new = put(self.folder,'new/Relay.app/replacement')
        artifacts = put(self.folder,'new/artifacts/checksums').parent
        rename = Path.rename

        def fail_last_move(path, target):
            if path == artifacts:
                raise OSError('simulated full disk')
            return rename(path,target)

        with patch.object(Path,'rename',fail_last_move), contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(OSError,'full disk'):
                m.publish(self.out,new.parent,artifacts)
        self.assertTrue(old.is_file() and previous.is_file() and new.is_file())
        self.assertFalse((self.out/'Relay.app/replacement').exists())

    def test_sig_type_and_self_test_failure_stop_the_build(self):
        def wrong_identity(log, args, *unused, **kwargs):
            if log.name == 'identity.log':
                log.write_bytes(b'Signature=other\n')
        with patch.object(m,'invoke',side_effect=wrong_identity), self.assertRaisesRegex(ValueError,'临时签名'):
            m.verify_signature(self.app,self.folder,self.folder,{})

        def interrupted(log, args, cwd, env, timeout):
            put(cwd,'relay-qa.json',b'{}')
            put(cwd,'verify-failure.json',b'{"exitCode":8,"stage":"cad"}')
            put(cwd,'unexpected.json',b'{}')
            raise RuntimeError('simulated failure')
        log = self.folder/'verify.log'
        with patch.object(m,'invoke',side_effect=interrupted), self.assertRaisesRegex(RuntimeError,'simulated failure'):
            m.smoke(self.app,self.folder,log,VERSION)
        self.assertTrue((self.folder/'relay-qa.json').is_file())
        self.assertEqual(m.read(self.folder/'verify-failure.json'),{'exitCode':8,'stage':'cad'})
        self.assertFalse((self.folder/'unexpected.json').exists())

    def test_explicit_software_verification_is_scoped_and_real(self):
        def run(log, args, cwd, env, timeout):
            self.assertEqual(args[-1], '--verify')
            self.assertEqual(env.get('QTWEBENGINE_CHROMIUM_FLAGS'), '--disable-gpu --disable-webgl')
            reports(cwd)
            report = cwd/'relay-qa.json'
            m.store(report,{**m.read(report),'renderer':renderer})
        for renderer in ('webgl','cpu'):
            work = self.folder/renderer
            work.mkdir()
            with patch.object(m,'invoke',side_effect=run):
                if renderer == 'cpu':
                    proof = m.smoke(self.app,work,work/'verify.log',VERSION,True)
                    self.assertEqual((proof['graphics'], proof['renderer']), ('software','cpu'))
                else:
                    with self.assertRaisesRegex(ValueError,'CPU'):
                        m.smoke(self.app,work,work/'verify.log',VERSION,True)

    def test_invoke_handles_timeout_without_external_process(self):
        with patch.object(subprocess,'run',side_effect=subprocess.TimeoutExpired('fixture',90)), \
                self.assertRaisesRegex(RuntimeError,'超过 90 秒'):
            m.invoke(self.folder/'timeout.log',['fixture'],self.folder,{},timeout=90)

    def test_build_commands_keep_optional_serial_and_isolation(self):
        def fake(log, args, cwd, env, timeout=0):
            self.assertFalse(any('DISABLE_FIND_PACKAGE_Qt6SerialPort' in str(p) for p in args))
            if log.name == 'configure.log':
                log.write_text('Relay read-only serial input enabled',encoding='utf8')
            elif log.name == 'ctest.log':
                self.assertIn('--no-tests=error',args)
                put(log.parent,'ctest.xml','<testsuite>'+''.join(f'<testcase name="{n}"/>' for n in m.TESTS)+'</testsuite>')
            elif log.name == 'deploy.log':
                self.assertIn('-codesign=-',args)
        with patch.object(m,'invoke',side_effect=fake), contextlib.redirect_stdout(io.StringIO()):
            app,serial,passed = m.build_app(self.project,self.qt,self.config,self.folder/'work',self.folder)
        self.assertEqual(app.name,'Relay.app')
        self.assertTrue(serial)
        self.assertEqual(set(passed),m.TESTS)

    def test_local_packaging_and_optional_dmg(self):
        project(self.project)
        profile = {**self.config, **m.source(self.project)}
        for dmg in (False,True):
            with self.subTest(dmg=dmg):
                out = self.folder/('dmg' if dmg else 'zip')
                log_names = []
                def fake(log,args,cwd,env,timeout=0):
                    log_names.append(log.name)
                    if log.name == 'zip.log':
                        src = args[-2]
                        with ZipFile(args[-1],'w') as archive:
                            for entry in src.rglob('*'):
                                if entry.is_file():
                                    archive.write(entry,entry.relative_to(src.parent).as_posix())
                    elif log.name == 'unpack.log':
                        with ZipFile(args[-2]) as archive:
                            for entry in archive.infolist():
                                put(args[-1],entry.filename,archive.read(entry))
                    elif log.name == 'signature.log':
                        self.assertIn('--verify',args)
                    elif log.name == 'identity.log':
                        self.assertIn('--display',args)
                        log.write_bytes(b'Signature=adhoc\n')
                    elif log.name == 'verify.log':
                        self.assertEqual(args[-1],'--verify')
                        self.assertIn('离线 验收',args[0].parts)
                        self.assertTrue(Path(env['HOME']).is_relative_to(cwd))
                        self.assertEqual(timeout,90)
                        self.assertNotIn('QTWEBENGINE_CHROMIUM_FLAGS',env)
                        reports(cwd)
                    elif log.name == 'dmg.log':
                        self.assertEqual(args[1],'create')
                        args[-1].write_bytes(b'dmg-stub')
                    elif log.name == 'image-check.log':
                        self.assertEqual(args[1],'verify')
                    else:
                        self.fail('未预期的构建调用 '+log.name)

                with m.workspace(out) as (work,logs), patch.object(m,'invoke',side_effect=fake), \
                        patch.object(m,'audit',return_value={'helper':'stub'}), contextlib.redirect_stdout(io.StringIO()):
                    app = work/'stage/Relay.app'
                    put(app,'Contents/MacOS/Relay')
                    m.checked_package(self.project,out,work,logs,profile,app,False,sorted(m.TESTS),dmg)
                self.assertTrue((out/'Relay.app/Contents/MacOS/Relay').is_file())
                result = out/'artifacts'
                receipt = m.read(result/'receipt.json')
                self.assertFalse(receipt['notarized'])
                self.assertTrue(receipt['signatureVerified'])
                self.assertEqual(receipt['verify']['reports'],4)
                self.assertEqual(receipt['verify']['videoPreview'], VIDEO)
                self.assertEqual(receipt['verify']['extensionCards'], 3)
                self.assertEqual('image-check.log' in log_names,dmg)
                self.assertEqual(len(receipt['sha256']),1+int(dmg))
                for line in (result/'SHA256SUMS.txt').read_text('utf8').splitlines():
                    h, filename = line.split('  ')
                    self.assertEqual(m.sha(result/filename),h)
                with ZipFile(result/f'Relay-{VERSION}-macOS-arm64.zip') as archive:
                    readme = archive.read(f'Relay-{VERSION}-macOS-arm64/先读我.txt').decode()
                    self.assertIn('未提交 Apple 公证',readme)
                    self.assertIn(f'Relay-{VERSION}-macOS-arm64/notices/说明.md',archive.namelist())
                    self.assertFalse(any('logs/' in n for n in archive.namelist()))

    def test_shell_is_local_and_noninteractive(self):
        shell = SCRIPT.read_bytes()
        self.assertNotIn(b'\r',shell)
        self.assertTrue(shell.startswith(b'#!/bin/sh\n'))
        self.assertIn(b'macos_bundle.py',shell)
        helper = Path(m.__file__).read_text('utf8')
        for forbidden in ('--no-sandbox','QTWEBENGINE_DISABLE_SANDBOX','xattr ','spctl ','notarytool ',
                          'curl ','wget ','sudo ','CMAKE_DISABLE_FIND_PACKAGE_Qt6SerialPort'):
            self.assertNotIn(forbidden,helper)


if __name__ == '__main__':
    unittest.main(verbosity=2)
