"""从 Relay 工程或完整解压的 Mac 包构建本机 Qt 应用，使用内置样本验收。"""
import argparse
import contextlib
import hashlib
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import platform
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata
import xml.etree.ElementTree as ET

PROJECT = Path(__file__).resolve().parents[1]
ARCHES = ('arm64', 'x86_64')
TESTS = {'load_test', 'input_csv_test', 'controller_csv_test', 'signal_test', 'mass_test',
         'exchange_test', 'source_file_test', 'cooperation_test', 'extension_manifest_test', 'port_observer_test',
         'share_dialog_test', 'share_verify_test'}
NOTICES = (
    '说明.md', 'frontend/Third-party.txt', 'frontend/fflate-LICENSE.txt',
    'frontend/license.occt-import-js.txt', 'frontend/license.occt.txt',
    'qt/Apache-2.0.txt', 'qt/BSD-3-Clause.txt', 'qt/GPL-3.0-only.txt',
    'qt/LGPL-2.1-only.txt', 'qt/LGPL-3.0-only.txt',
    *(f'qt/{part}-notices.txt' for part in ('qtbase', 'qtdeclarative', 'qtpositioning',
        'qtserialport', 'qtsvg', 'qttranslations', 'qtwebchannel', 'qtwebengine-chromium-webengine', 'qtwebengine'))
)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def dump(data):
    return json.dumps(data, ensure_ascii=False, sort_keys=True, indent=2) + '\n'


def store(path, data):
    path.write_bytes(dump(data).encode())


def read(path):
    return json.loads(path.read_text('utf-8-sig'))


def sha(path):
    digest = hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda: f.read(1024*1024), b''):
            digest.update(block)
    return digest.hexdigest()


def regular(root, rel):
    path = root / rel
    require(path.is_file() and path.stat().st_size and path.resolve() == path,
            '文件缺失、为空或有路径跳转 ' + str(rel))
    return path


class PageVersion(HTMLParser):
    """只接受 head 中的发布标记，忽略脚本里的历史下载版本号。"""
    def __init__(self):
        super().__init__()
        self.in_head = False
        self.versions = []

    def handle_starttag(self, tag, attrs):
        if tag == 'head':
            self.in_head = True
        elif self.in_head and tag == 'meta' and ('name','relay-version') in attrs:
            self.versions.append(dict(attrs).get('content'))

    def handle_endtag(self, tag):
        if tag == 'head':
            self.in_head = False


def source(project):
    project = project.resolve()
    cmake = regular(project, 'CMakeLists.txt').read_text('utf-8-sig')
    match = re.search(r'project\s*\(\s*Relay\s+VERSION\s+(\d+\.\d+\.\d+)\b', cmake, re.I)
    require(match, '无法识别 Relay 工程版本')
    version = match[1]
    if (project/'app/package.json').exists():
        require(read(regular(project, 'app/package.json'))['version'] == version, 'package.json 与工程版本不同')
    page = PageVersion()
    page.feed(regular(project, 'app/dist/index.html').read_text('utf8'))
    page.close()
    require(page.versions == [version], '离线页面的 relay-version 缺失、重复或与工程版本不同')
    require('window.RelayCAD=' in regular(project, 'app/dist/Relay-CAD.js').read_text('utf8'),
            '缺少本地 CAD 解析器')
    inputs = {'CMakeLists.txt', 'app/dist/index.html', 'app/dist/Relay-CAD.js', 'examples/bracket.step',
              'native/main.cpp', 'native/relay.icns', 'native/relay.png', 'tools/build-macos.sh',
              'tools/macos_bundle.py'}
    inputs.update('notices/'+name for name in NOTICES)
    inputs.update('native/'+p.name for p in (project/'native').iterdir() if p.suffix in {'.cpp', '.h', '.hpp'})
    sums = {name:sha(regular(project, name)) for name in sorted(inputs)}
    # Mac 下载包只带预构建页面和原生工程。无需 package.json 或完整开发仓库。
    has_manifest = project.name == 'project' and (project.parent/'SHA256.txt').is_file()
    if has_manifest:
        listed = {}
        for line in regular(project.parent, 'SHA256.txt').read_text('utf-8-sig').splitlines():
            digest, sep, name = line.partition('  ')
            require(sep and re.fullmatch('[a-fA-F0-9]{64}', digest) and name not in listed,
                    '原始 Mac 校验表格式错误或重复')
            listed[name] = digest.lower()
        for name, digest in sums.items():
            require(listed.get('project/'+name) == digest, '原始 Mac 包内容不一致 ' + name)
    return {'version':version, 'inputFiles':len(sums), 'sourceManifestChecked':has_manifest,
            'inputsSha256':hashlib.sha256(dump(sums).encode()).hexdigest()}


def capture(*argv):
    env = {k:os.environ[k] for k in ('PATH','DEVELOPER_DIR','HOME','TMPDIR') if k in os.environ}
    return subprocess.run(argv, check=True, capture_output=True, text=True, timeout=60, env=env).stdout.strip()


def resolve_qt(prefix):
    prefix = prefix or os.environ.get('QTDIR') or os.environ.get('QT_ROOT_DIR')
    if not prefix:
        for query in ('qtpaths6', 'qtpaths'):
            if shutil.which(query):
                prefix = capture(query, '--query', 'QT_INSTALL_PREFIX')
                if prefix:
                    break
    require(prefix, '请传入 Qt 套件目录或设置 QTDIR，例如 $HOME/Qt/6.10.3/macos')
    qt = Path(prefix).expanduser().resolve()
    for name in ('Qt6', 'Qt6Widgets', 'Qt6WebEngineWidgets', 'Qt6WebChannel'):
        require((qt/'lib/cmake'/name/(name+'Config.cmake')).is_file(), '所选 Qt 套件缺少 ' + name)
    deploy = qt/'bin/macdeployqt'
    require(deploy.is_file() and os.access(deploy, os.X_OK), '没有可运行的 macdeployqt')
    return qt


def check_host(arch, host, translated):
    require(arch in ARCHES and arch == host and not translated,
            '请在目标架构的原生 macOS 会话中构建，不能混用转换进程和跨架构套件')


def toolchain(qt, arch):
    check_host(arch, platform.machine(), capture('/usr/sbin/sysctl', '-in', 'sysctl.proc_translated') == '1')
    query = next((qt/'bin'/name for name in ('qtpaths6','qtpaths') if (qt/'bin'/name).is_file()), None)
    require(query, '工具套件中没有 qtpaths')
    version = capture(query, '--query', 'QT_VERSION')
    require(re.fullmatch(r'6\.\d+\.\d+', version) and int(version.split('.')[1]) >= 8, '需要 Qt 6.8 或以上的 6.x 套件')
    engine = qt/'lib/QtWebEngineCore.framework/QtWebEngineCore'
    require(arch in capture('/usr/bin/lipo', '-archs', engine).split(), 'Qt WebEngine 不含所选架构')
    compiler = capture('/usr/bin/xcrun', '--find', 'clang++')
    return {'arch':arch, 'host':capture('/usr/bin/sw_vers', '-productVersion'), 'python':platform.python_version(),
            'sdk':capture('/usr/bin/xcrun', '--sdk', 'macosx', '--show-sdk-version'),
            'compiler':capture(compiler, '--version').splitlines()[0], 'qt':version,
            'cmake':capture('cmake', '--version').splitlines()[0], 'ctest':capture('ctest', '--version').splitlines()[0],
            'macdeployqtSha256':sha(qt/'bin/macdeployqt'), 'webEngineCoreSha256':sha(engine)}


def test_report(path):
    cases = ET.parse(path).findall('.//testcase')
    names = [case.attrib['name'] for case in cases]
    require(len(names) == len(set(names)), 'CTest 报告包含重名测试')
    missing = sorted(TESTS - set(names))
    require(not missing, 'CTest 缺少 ' + ', '.join(missing))
    for case in cases:
        require(case.get('status','run').lower() in ('run','passed') and not any(
            case.find(tag) is not None for tag in ('failure','error','skipped')), 'CTest 未通过 ' + case.get('name'))
    return sorted(names)


def inspect_binary(path, arch):
    slices = set(capture('/usr/bin/lipo', '-archs', path).split())
    deps = capture('/usr/bin/otool', '-arch', arch, '-L', path).splitlines()[1:]
    paths = [line.strip().split(' (compatibility version')[0] for line in deps if line.strip()]
    commands = capture('/usr/bin/otool', '-arch', arch, '-l', path)
    paths.extend(re.findall(r'\bcmd LC_RPATH\s+cmdsize \d+\s+path (.+?) \(offset \d+\)', commands))
    return slices, paths


def inventory(root):
    require(root.is_dir() and not root.is_symlink(), '缺少独立的交付目录')
    root = root.resolve()
    result = {}
    for path in root.rglob('*'):
        name = unicodedata.normalize('NFC', path.relative_to(root).as_posix())
        require(name not in result, '同名文件冲突 ' + name)
        if path.is_symlink():
            link = os.readlink(path)
            # Qt frameworks 内含 Versions/Current 等相对链接，必须原样保留。
            bound = root/'Relay.app' if name.startswith('Relay.app/') else root
            require(not Path(link).is_absolute() and path.resolve(strict=True).is_relative_to(bound),
                    '包内链接指向外部 ' + name)
            result[name] = {'link':link}
        elif path.is_file():
            result[name] = {'sha256':sha(path), 'execute':bool(path.stat().st_mode & 0o111)}
        else:
            require(path.is_dir(), '未知文件类型 ' + name)
    return result


def audit(bundle, profile, serial, probe=inspect_binary):
    require(bundle.is_dir() and not bundle.is_symlink(), '没有独立的 Relay.app')
    bundle = bundle.resolve()
    info = plistlib.loads(regular(bundle, 'Contents/Info.plist').read_bytes())
    require(info.get('CFBundleExecutable') == 'Relay' and info.get('CFBundleIdentifier') == 'local.relay.workbench',
            '应用标识或入口不匹配')
    require(info.get('CFBundleVersion') == info.get('CFBundleShortVersionString') == profile['version'],
            '应用版本与工程不同')
    main = regular(bundle, 'Contents/MacOS/Relay')
    regular(bundle, 'Contents/Resources/relay.icns')
    files = [p for p in (bundle/'Contents').rglob('*') if not p.is_symlink() and p.is_file() and p.stat().st_size]
    helpers = [p for p in files if p.parts[-4:] == ('QtWebEngineProcess.app','Contents','MacOS','QtWebEngineProcess')]
    require(len(helpers) == 1, '须有一个 Qt WebEngine Helper')
    helper = helpers[0]
    helper_info = plistlib.loads(regular(helper.parents[1], 'Info.plist').read_bytes())
    require(helper_info.get('CFBundleExecutable') == helper.name, 'Helper 入口与声明不同')
    require(os.access(main, os.X_OK) and os.access(helper, os.X_OK), '主程序或 Helper 缺少执行位')
    present = {p.name for p in files}
    for name in ('QtWebEngineCore','QtWebEngineWidgets','libqcocoa.dylib','qtwebengine_resources.pak',
                 'qtwebengine_resources_100p.pak','qtwebengine_resources_200p.pak'):
        require(name in present, '缺少运行组件 ' + name)
    require(any(p.suffix == '.pak' and ('qtwebengine_locales' in p.parts or p.name == 'locale.pak') for p in files),
            '缺少 WebEngine 语言包')
    require(not serial or 'QtSerialPort' in present, '构建启用了 Qt SerialPort，但包内没有对应框架')
    binaries = {main, helper}
    binaries.update(p for p in files if p.suffix == '.dylib' or p.name+'.framework' in p.parts)
    arch = profile['arch']
    for path in sorted(binaries):
        slices, deps = probe(path, arch)
        require(arch in slices and (path != main or slices == {arch}), '二进制架构不匹配 ' + path.name)
        for dep in deps:
            require(dep in ('@loader_path','@executable_path') or
                    dep.startswith(('/System/Library/', '/usr/lib/', '@rpath/', '@loader_path/', '@executable_path/')),
                    '依赖指向开发机或非常规位置 ' + path.name)
    return {'helper':helper.relative_to(bundle).as_posix(), 'checkedBinaries':len(binaries),
            'bundledIcu':'icudtl.dat' in present}


def qa_results(folder, version):
    state = read(regular(folder, 'relay-qa.json'))
    project = read(regular(folder, 'project-qa.json'))
    cad = read(regular(folder, 'cad-qa.json'))
    loads = read(regular(folder, 'loads-qa.json'))
    require('C++' in state['backend'] and re.search(r'(?<![\d.])'+re.escape(version)+r'(?![\d.])',state['backend'])
            and state.get('issue') == [] and state.get('renderer') and 'Hz' in state['status'],
            '界面后端、版本或布局检查失败')
    require(cad.get('model') == 'bracket.step' and str(cad['triangles']) == '264', '内置 CAD 示例检查失败')
    require(all(loads.get(k) is True for k in ('ok','csv','profile')), '导出检查失败')
    require(all(project.get(k) is True for k in ('ok','inputCsv','controllerCsv','savedPoint'))
            and project.get('observationPoints') == 6 and project['frames'] == project['recordingFrames'] >= 2,
            '临时工程或合成快照检查失败')
    require(project.get('cooperation') == dict(sources=4, points=48, marks=25), '联合回放的四路交接结果不符')
    video = project.get('videoPreview')
    expected = dict(width=960, height=540, bars=6, cameraHidden=True, recordDisabled=True)
    require(video == expected and all(type(video[k]) is type(v) for k, v in expected.items()),
            '合成视频画面或桌面限制不符')
    require(type(project.get('extensionCards')) is int and project['extensionCards'] == 3,
            '原生端未通过三张环境卡片的模板导出检查')
    require(type(project.get('sharedProjectFrames')) is int and type(project.get('frames')) is int
            and project['sharedProjectFrames'] == project['frames'], '分享副本与原始记录帧数不符')
    return {'sharedProjectFrames':project['sharedProjectFrames'], 'reports':4, 'observations':project['observationPoints'], 'renderer':state['renderer'],
            'cooperation':project['cooperation'], 'videoPreview':video, 'extensionCards':project['extensionCards']}


def isolated_env(directory, build=False):
    env = {'PATH':'/usr/bin:/bin:/usr/sbin:/sbin', 'LANG':'en_US.UTF-8'}
    if build:
        env['PATH'] = os.environ['PATH']
        if os.environ.get('DEVELOPER_DIR'):
            env['DEVELOPER_DIR'] = os.environ['DEVELOPER_DIR']
    for key, name in [('HOME','home'),('TMPDIR','tmp'),('XDG_CONFIG_HOME','config'),
                      ('XDG_CACHE_HOME','cache'),('XDG_DATA_HOME','data')]:
        path = directory/name
        path.mkdir(mode=0o700, parents=True)
        env[key] = str(path)
    env['CFFIXED_USER_HOME'] = env['HOME']
    return env


def invoke(log, argv, cwd, env, timeout=1200):
    # 将编译详情放在本机日志中。终端只显示阶段、状态及失败日志位置。
    with log.open('xb') as stream:
        try:
            subprocess.run(argv, stdin=subprocess.DEVNULL, stdout=stream, stderr=subprocess.STDOUT,
                           check=True, cwd=cwd, env=env, timeout=timeout)
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError(f'{Path(argv[0]).name} 超过 {timeout} 秒，请查看 {log}') from exc
        except subprocess.CalledProcessError as exc:
            raise RuntimeError(f'{Path(argv[0]).name} 退出码 {exc.returncode}，请查看 {log}') from exc
        except OSError as exc:
            raise RuntimeError(f'无法启动 {Path(argv[0]).name}，{exc.strerror}') from exc


def smoke(bundle, work, log, version, software=False):
    # 仅使用新解压的本机构建，--verify 在应用内启用临时配置和 TEST-CSV 内存端口。
    qa = work/'本机自测'
    qa.mkdir()
    env = isolated_env(qa)
    # 无可用 GPU 的托管机可独立验证 CPU 路径。只传给隔离测试进程，不改动应用或用户设置。
    if software:
        env['QTWEBENGINE_CHROMIUM_FLAGS'] = '--disable-gpu --disable-webgl'
    print('隔离复验图形模式', '软件绘制' if software else '系统默认', flush=True)
    completed = []
    try:
        invoke(log, [bundle/'Contents/MacOS/Relay','--verify'], qa, env, timeout=90)
    finally:
        # 仅保留本次自测的合成摘要，出错时也可定位最后一个通过的阶段。
        for name in ('relay-qa.json','cad-qa.json','loads-qa.json','project-qa.json','verify-failure.json'):
            file = qa/name
            if file.is_file() and not file.is_symlink() and file.stat().st_size <= 1024*1024:
                shutil.copyfile(file, log.parent/name)
                completed.append(name)
        print('隔离复验报告', ', '.join(completed) or '未生成', flush=True)
    result = qa_results(qa, version)
    if software:
        require(result['renderer'] == 'cpu', '未实际进入 CPU 绘制模式')
    print('实际绘制路径', result['renderer'], flush=True)
    return {**result, 'graphics':'software' if software else 'default'}


def verify_signature(bundle, work, logs, env):
    # 只在归档复解后验证签名完整性和类型，不在这里修改签名或查询在线服务。
    invoke(logs/'signature.log', ['/usr/bin/codesign','--verify','--deep','--strict','--verbose=2',bundle],
           work, env, timeout=120)
    identity = logs/'identity.log'
    invoke(identity, ['/usr/bin/codesign','--display','--verbose=4',bundle], work, env, timeout=45)
    details = identity.read_text('utf8',errors='replace')
    require(re.search(r'(?mi)^(?:Signature=adhoc\s*$|CodeDirectory .*\bflags=.*\badhoc\b)',details),
            '未确认本机临时签名类型，详见 '+str(identity))


@contextlib.contextmanager
def workspace(out):
    """只发布到空目录或由此工具管理的目录。重复构建保留上次成功的输出。"""
    out.mkdir(parents=True, exist_ok=True)
    status = out/'status.json'
    kind = 'relay-macos-build-v1'
    if any(p.name != '.DS_Store' for p in out.iterdir()):
        prior = read(status) if not status.is_symlink() and status.is_file() else None
        require(isinstance(prior,dict) and prior.get('format') == kind,
                '输出位置已有其他文件，请用 --output 指定新的目录')
    for name in ('Relay.app','artifacts','logs','status.json'):
        require(not (out/name).is_symlink(), '输出中存在链接 ' + name)
    lock = out/'.relay-build.lock'
    require(not lock.exists(), '输出目录已有构建锁，请确认没有其他进程在使用同一目录')
    with lock.open('x'):
        pass
    try:
        store(status, {'format':kind,'complete':False})
        (out/'logs').mkdir(exist_ok=True)
        logs = Path(tempfile.mkdtemp(prefix='run-',dir=out/'logs'))
        with tempfile.TemporaryDirectory(prefix='.relay-work-',dir=out) as folder:
            yield Path(folder), logs
        store(status, {'format':kind,'complete':True})
    finally:
        lock.unlink()


def publish(out, app, artifacts):
    previous = [out/name for name in ('Relay.app','artifacts') if (out/name).exists()]
    moved = []
    try:
        if previous:
            backup = Path(tempfile.mkdtemp(prefix='previous-',dir=out))
            for item in previous:
                moved.append((item,item.rename(backup/item.name)))
            print('上次产物已保留在',backup,flush=True)
        for item in (app,artifacts):
            moved.append((item,item.rename(out/item.name)))
    except OSError:
        for before,after in reversed(moved):
            after.rename(before)
        raise


def build_app(project, qt, profile, work, logs):
    env = isolated_env(work/'toolchain', build=True)
    build = work/'build'
    configure = ['cmake','-S',project,'-B',build,'-G','Unix Makefiles',
                 '-DCMAKE_BUILD_TYPE=Release','-DBUILD_TESTING=ON','-DRELAY_CORE_ONLY=OFF',
                 '-DCMAKE_INSTALL_RPATH=@executable_path/../Frameworks',
                 '-DCMAKE_OSX_ARCHITECTURES='+profile['arch'], '-DCMAKE_PREFIX_PATH='+str(qt),
                 '-DQt6_DIR='+str(qt/'lib/cmake/Qt6'), '-DCMAKE_FIND_USE_PACKAGE_REGISTRY=OFF',
                 '-DCMAKE_FIND_USE_SYSTEM_PACKAGE_REGISTRY=OFF']
    invoke(logs/'configure.log', configure, work, env)
    text = (logs/'configure.log').read_text('utf8',errors='replace')
    serial = 'Relay read-only serial input enabled' in text
    require(serial or 'Qt SerialPort not found' in text, '未能确认 Qt SerialPort 配置，详见 '+str(logs/'configure.log'))
    print('[2/6] 构建原生应用，Qt SerialPort '+('已包含' if serial else '未安装，保留离线功能'),flush=True)
    invoke(logs/'build.log', ['cmake','--build',build,'--config','Release','--parallel','4'], work, env)
    print('[3/6] 核对 CTest 与合成输入',flush=True)
    junit = logs/'ctest.xml'
    invoke(logs/'ctest.log', ['ctest','--test-dir',build,'-C','Release','--timeout','90',
           '--output-on-failure','--no-tests=error','--output-junit',junit], work, env)
    passed = test_report(junit)
    print(f'[4/6] {len(passed)} 项测试通过，部署 Qt 和 WebEngine Helper',flush=True)
    stage = work/'stage'
    invoke(logs/'install.log', ['cmake','--install',build,'--config','Release','--prefix',stage], work, env)
    # 使用原有 macdeployqt 本机临时签名，不传入开发者身份或提交公证。
    app = stage/'Relay.app'
    invoke(logs/'deploy.log', [qt/'bin/macdeployqt',app,'-always-overwrite','-codesign=-'], work, env)
    return app, serial, passed


def payload(project, app, dest, profile, serial):
    dest.mkdir()
    app.rename(dest/'Relay.app')
    for rel in NOTICES:
        target = dest/'notices'/rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(regular(project, 'notices/'+rel),target)
    (dest/'先读我.txt').write_text(
        f"Relay {profile['version']} · macOS {profile['arch']} · Qt {profile['qt']}\n"
        '请完整解压，保留 Relay.app 与 notices 目录。第三方声明见 notices/说明.md。\n'
        '仅做本机临时签名，没有 Developer ID 分发签名，未提交 Apple 公证。\n'
        '本机测试通过不能保证其他电脑可以启动。如系统阻止，请停止并联系维护者。\n'
        + ('已包含 Qt SerialPort。' if serial else '未包含 Qt SerialPort，可用离线样本和日志。')
        + '自测只用合成输入，没有验证真实设备。\n',encoding='utf8')


def verify_unpacked(unpack, name, original):
    restored = unpack/name
    require(list(unpack.iterdir()) == [restored], 'ZIP 根目录不符合预期')
    require(inventory(restored) == original, '解压后清单、包内链接或执行位不同')
    return restored/'Relay.app'


def checked_package(project, out, work, logs, profile, app, serial, passed, dmg, software=False):
    version, arch = profile['version'],profile['arch']
    name = f'Relay-{version}-macOS-{arch}'
    candidate = work/name
    artifacts = work/'artifacts'
    artifacts.mkdir()
    payload(project, app, candidate, profile, serial)
    original = inventory(candidate)
    audit(candidate/'Relay.app', profile, serial)
    print('[5/6] 复核 ZIP 解压内容，并运行隔离的 --verify', flush=True)
    archive = artifacts/(name+'.zip')
    env = isolated_env(work/'packager')
    invoke(logs/'zip.log', ['/usr/bin/ditto','-c','-k','--keepParent',candidate,archive], work, env)
    unpack = work/'离线 验收'
    unpack.mkdir()
    invoke(logs/'unpack.log', ['/usr/bin/ditto','-x','-k',archive,unpack], work, env)
    restored = verify_unpacked(unpack, name, original)
    components = audit(restored, profile, serial)
    verify_signature(restored, work, logs, env)
    qa = smoke(restored, work, logs/'verify.log', version, software)
    files = [archive]
    if dmg:
        print('[6/6] 创建并验证只读 DMG 镜像', flush=True)
        image = artifacts/(name+'.dmg')
        invoke(logs/'dmg.log', ['/usr/bin/hdiutil','create','-format','UDZO','-fs','HFS+',
               '-volname',name,'-srcfolder',candidate,image], work, env)
        invoke(logs/'image-check.log', ['/usr/bin/hdiutil','verify',image], work, env)
        files.append(image)
    else:
        print('[6/6] 核对输入并写入验收回执', flush=True)
    require(all(profile[k] == value for k,value in source(project).items()), '构建期间工程输入发生变化')
    hashes = {f.name:sha(f) for f in files}
    receipt = {'complete':True,'version':version,'arch':arch,'profile':profile,'serialPort':serial,
               'signing':'ad-hoc','signatureVerified':True,'notarized':False,'ctest':passed,'webEngine':components,'verify':qa,
               'zipVerified':True,'dmgCheck':'hdiutil verify' if dmg else None,'sha256':hashes}
    store(artifacts/'receipt.json',receipt)
    hashes['receipt.json'] = sha(artifacts/'receipt.json')
    (artifacts/'SHA256SUMS.txt').write_bytes(''.join(f'{h}  {n}\n' for n,h in sorted(hashes.items())).encode())
    publish(out, candidate/'Relay.app',artifacts)


def arguments(argv):
    parser = argparse.ArgumentParser(description=__doc__, prog='sh tools/build-macos.sh')
    parser.add_argument('qt', nargs='?', help='Qt macOS 套件目录，依次回退到 QTDIR、QT_ROOT_DIR 和 qtpaths')
    parser.add_argument('--arch', choices=ARCHES, help='默认使用本机原生架构')
    parser.add_argument('--output', type=Path, default=PROJECT/'build-macos', help='输出目录，默认 project/build-macos')
    parser.add_argument('--dmg', action='store_true', help='额外生成并验证 DMG，未公证')
    parser.add_argument('--verify-software', action='store_true', help='仅在隔离复验中使用 CPU 绘制，应用仍使用系统默认图形模式')
    parser.add_argument('--inspect', action='store_true', help='仅核对工程输入，可在非 Mac 系统执行')
    parser.add_argument('--profile', type=Path, help='可选。要求工具链和工程输入与已核对的 receipt.json 一致')
    args = parser.parse_args(argv)
    if args.inspect and (args.dmg or args.profile or args.verify_software):
        parser.error('--inspect 不构建产物，请单独运行')
    return args


def main(argv):
    require(sys.version_info >= (3,9), '请使用 Python 3.9 或以上版本')
    args = arguments(argv)
    inputs = source(PROJECT)
    if args.inspect:
        print(dump(inputs),end='')
        return
    require(sys.platform == 'darwin', '请在原生 macOS 构建机运行。仅检查输入时可用 --inspect')
    arch = args.arch or platform.machine()
    qt = resolve_qt(args.qt)
    profile = {**inputs, **toolchain(qt, arch)}
    if args.profile:
        expected = read(args.profile)
        require(isinstance(expected,dict) and expected.get('complete') is True and expected.get('profile') == profile,
                '当前工程或构建工具与参照回执不同')
    out = args.output.expanduser().resolve()
    require(not PROJECT.is_relative_to(out) and not qt.is_relative_to(out) and not out.is_relative_to(qt),
            '输出不能覆盖工程或 Qt 套件')
    print(f"[1/6] Relay {profile['version']} · {arch} · Qt {profile['qt']}",flush=True)
    with workspace(out) as (work, logs):
        print('构建日志',logs,flush=True)
        app, serial, passed = build_app(PROJECT,qt,profile,work,logs)
        checked_package(PROJECT,out,work,logs,profile,app,serial,passed,args.dmg,args.verify_software)
    print('本机验收通过，采用临时签名，未公证。')
    print('应用',out/'Relay.app')
    print('下载文件与回执',out/'artifacts')


if __name__ == '__main__':
    try:
        main(sys.argv[1:])
    except (OSError, ValueError, RuntimeError, KeyError, TypeError, subprocess.SubprocessError,
            plistlib.InvalidFileException, ET.ParseError) as exc:
        sys.exit('macOS 构建未完成。'+str(exc))
