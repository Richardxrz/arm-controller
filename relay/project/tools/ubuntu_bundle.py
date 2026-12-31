"""为两个 Ubuntu 版本分别构建本机试用包，只在匹配的原生构建机执行。

python3 -m relay.project.tools.ubuntu_bundle --help
不引入系统 Qt，不触碰用户现有应用目录。打包、安装后的验证和交付分开。
"""
from __future__ import annotations

import argparse
import json
import os
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path

from .macos_bundle import (NOTICES, PROJECT, TESTS, qa_results, read, regular, require,
                            sha, source, store, test_report)

NAME = 'relay-workbench'
PREFIX = Path('/opt') / NAME
QT_VERSION = '6.10.3'
TARGETS = {'22.04': (2, 35), '24.04': (2, 39)}
ARCH = 'amd64'
TOOLS = PROJECT/'tools/ubuntu'
REQUIRED = TESTS | {'linux_storage_test'}
PLUGIN_GLOBS = (
    'platforms/libqxcb.so', 'platforms/libqwayland*.so', 'xcbglintegrations/*.so',
    'wayland-shell-integration/*.so', 'wayland-decoration-client/*.so',
    'wayland-graphics-integration-client/*.so', 'imageformats/libqjpeg.so',
    'imageformats/libqsvg.so', 'imageformats/libqico.so', 'iconengines/libqsvgicon.so',
    'platforminputcontexts/*.so', 'platformthemes/libqxdgdesktopportal.so',
    'tls/libqopensslbackend.so', 'tls/libqcertonlybackend.so',
)
RESOURCES = ('icudtl.dat','qtwebengine_resources.pak','qtwebengine_resources_100p.pak',
             'qtwebengine_resources_200p.pak','qtwebengine_devtools_resources.pak','v8_context_snapshot.bin')
LOCALES = ('en-US','zh-CN','zh-TW')
LOCAL_SONAME = re.compile(r'lib(?:Qt6[A-Za-z0-9_]+|icu(?:uc|i18n|data|io|tu|test))\.so(?:\.[0-9]+)*\Z')
PROFILE = 'etc/apparmor.d/relay-workbench'


def run(*args, cwd=None, capture=False, timeout=300, env=None):
    result = subprocess.run([str(v) for v in args], check=True, text=True, encoding='utf8',
                            errors='replace', cwd=cwd, timeout=timeout, env=env,
                            stdout=subprocess.PIPE if capture else None)
    return result.stdout.strip() if capture else ''


def clean_env():
    # 编译套件提供的变量不能使缺件的安装包在构建机上侥幸启动。
    return {k:v for k,v in os.environ.items() if not k.startswith(
        ('QT_', 'QTWEBENGINE', 'QML', 'LD_', 'CHROME_', 'QTDIR', 'CMAKE_', 'XDG_DATA_DIRS'))}


def info(version, release, revision):
    require(isinstance(release,str) and release in TARGETS, '仅支持 Ubuntu 22.04 和 24.04')
    require(re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', version), '版本格式错误')
    require(re.fullmatch(r'[a-f0-9]{40}', revision), '需要 Git 提交号')
    return dict(format='relay-ubuntu-trial-v1', version=version, ubuntu=release,
                arch=ARCH, qt=QT_VERSION, revision=revision,
                debVersion=f'{version}~preview1+ubuntu{release}',
                filename=f'Relay-{version}-Ubuntu-{release}-{ARCH}.deb')


def environment(release, revision):
    meta = info(source(PROJECT)['version'],release,revision)
    require(sys.platform=='linux' and platform.machine()=='x86_64', '需要 Linux x86_64 原生环境')
    require(os.geteuid()!=0, '请以普通用户构建和验证')
    host = platform.freedesktop_os_release()
    require(host['ID']=='ubuntu' and host['VERSION_ID']==release, '实际 Ubuntu 版本与目标不同')
    require(run('dpkg','--print-architecture',capture=True)==ARCH, '构建机架构不符')
    require(run('git','-C',PROJECT,'rev-parse','HEAD',capture=True)==revision,'源码提交号不符')
    return meta


def put(src, dst, executable=False):
    require(src.is_file() and not dst.exists() and not dst.is_symlink(), '文件不存在或准备重复打包 '+str(dst))
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src,dst)
    dst.chmod(0o755 if executable else 0o644)


def write(path, text, executable=False):
    path.parent.mkdir(parents=True,exist_ok=True)
    with path.open('x',encoding='utf8',newline='\n') as f:
        f.write(text)
    path.chmod(0o755 if executable else 0o644)


def kit_path(qt, rel):
    path=(qt/rel).resolve(strict=True)
    require(path.is_relative_to(qt) and path.is_file(), 'Qt 文件不在指定套件内 '+str(rel))
    return path


def needed(text):
    return set(re.findall(r'\(NEEDED\)\s+Shared library: \[([^\]]+)\]',text))


def library_names(text, name):
    # ICU 的纯数据共享对象可以没有 DT_NEEDED。校验 SONAME，避免误接收其他空依赖或损坏的输出。
    names=needed(text)
    pure_data=(re.fullmatch(r'libicudata\.so\.\d+', name)
               and re.findall(r'\(SONAME\)\s+Library soname: \[([^\]]+)\]',text)==[name]
               and '(NEEDED)' not in text)
    require((names or pure_data) and all('/' not in item for item in names),'存在无效的运行库路径 '+name)
    return names


def check_abi(text, release):
    versions={tuple(map(int,v.split('.'))) for v in re.findall(r'\bGLIBC_(\d+\.\d+(?:\.\d+)?)\b',text)}
    require(not versions or max(versions)<=TARGETS[release], '存在高于目标系统版本的 glibc 依赖')
    return max(versions,default=(0,0))


def runtime(qt, installed, dest):
    """按 ELF 的实际依赖闭包复制 Qt 和 ICU。系统库由 apt 提供，其他构建目录不打包。"""
    put(regular(installed,'bin/Relay'),dest/'bin/Relay',True)
    put(kit_path(qt,'libexec/QtWebEngineProcess'),dest/'libexec/QtWebEngineProcess',True)
    for sub in ('bin','libexec'):
        put(regular(TOOLS,'qt.conf'),dest/sub/'qt.conf')
    for item in RESOURCES:
        put(kit_path(qt,'resources/'+item),dest/'resources'/item)
    for tag in LOCALES:
        item='translations/qtwebengine_locales/'+tag+'.pak'
        put(kit_path(qt,item),dest/item)
    for part in ('qtbase','qtwebengine'):
        for tag in ('zh_CN','zh_TW'):
            item='translations/'+part+'_'+tag+'.qm'
            if (qt/item).is_file():
                put(kit_path(qt,item),dest/item)
    plugins=set()
    for pattern in PLUGIN_GLOBS:
        plugins.update(path.relative_to(qt) for path in (qt/'plugins').glob(pattern))
    for rel in sorted(plugins):
        put(kit_path(qt,rel),dest/rel,True)
    require((dest/'plugins/platforms/libqxcb.so').is_file(),'缺失 X11 后端')
    require(any((dest/'plugins/platforms').glob('libqwayland*.so')),'缺失 Wayland 后端')
    pending=[dest/'bin/Relay',dest/'libexec/QtWebEngineProcess',*(dest/k for k in sorted(plugins))]
    files=[]
    while pending:
        path=pending.pop()
        files.append(path)
        dependencies=library_names(run('readelf','-W','-d',path,capture=True),path.name)
        for name in sorted(dependencies):
            target=dest/'lib'/name
            if LOCAL_SONAME.fullmatch(name) and not target.is_file():
                put(kit_path(qt,'lib/'+name),target)
                pending.append(target)
    return files


def audit(files, root, release):
    require(all((root/'lib'/('libQt6'+lib+'.so.6')).is_file() for lib in
                ('Core','WebEngineCore','WebChannel','WebEngineWidgets','SerialPort','Widgets')),
            'Qt 运行库不完整')
    minimum=(0,0)
    env={**clean_env(),'LC_ALL':'C'}
    for elf in files:
        with elf.open('rb') as f:
            header=f.read(20)
        require(header[:6]==b'\x7fELF\x02\x01' and header[18:]==b'\x3e\x00','不是 amd64 ELF '+elf.name)
        version=check_abi(run('readelf','-W','-V',elf,capture=True),release)
        minimum=max(minimum,version)
        output=run('ldd',elf,capture=True,env=env)
        require('not found' not in output,elf.name+' 存在未解析的依赖 '+output[:2000])
        for line in output.splitlines():
            if ' => ' not in line:
                continue
            name,linked=line.strip().split(' => ',1)
            linked=Path(linked.rsplit(' (0x',1)[0]).resolve()
            if LOCAL_SONAME.fullmatch(name):
                require(linked==root/'lib'/name,'未从包内加载 '+name+'，调用者 '+elf.name)
            else:
                require(linked.is_relative_to('/usr/lib') or linked.is_relative_to('/lib'),
                        '发现非系统依赖 '+name)
    return '.'.join(map(str,minimum))


def dependencies(files, dest, work):
    debian=work/'debian'
    debian.mkdir()
    write(debian/'control', f"""Source: {NAME}
Section: science
Priority: optional
Maintainer: Relay contributors <noreply@users.noreply.github.com>

Package: {NAME}
Architecture: amd64
Description: Relay offline workbench
""")
    # 私有运行库没有系统包清单，所有 ELF 在此之前已逐项经 ldd 审核。
    line=run('dpkg-shlibdeps','--ignore-missing-info','-O','-l'+str(dest/'lib'),*files,
             capture=True,cwd=work,env={**clean_env(),'LC_ALL':'C'})
    row=next((s.removeprefix('shlibs:Depends=') for s in line.splitlines() if s.startswith('shlibs:Depends=')), '')
    require('libc6' in row and 'libstdc++6' in row and 'libqt6' not in row.lower(), '系统依赖不完整或混入系统 Qt')
    extras=['libxcb-cursor0','libgl1','libegl1','libxkbcommon-x11-0','libnss3','fonts-noto-cjk']
    return ', '.join([row]+[e for e in extras if not re.search(r'(?:^|, )'+re.escape(e)+r'(?: |,|$)',row)])


def package_data(meta, stage, installed, depends):
    put(regular(installed,'share/applications/relay-workbench.desktop'),stage/'usr/share/applications/relay-workbench.desktop')
    icon='share/icons/hicolor/256x256/apps/relay-workbench.png'
    put(regular(installed,icon),stage/'usr'/icon)
    write(stage/'usr/bin'/NAME,'#!/bin/sh\nexec /opt/relay-workbench/bin/Relay "$@"\n',True)
    docs=stage/'usr/share/doc'/NAME
    for name in NOTICES:
        put(regular(PROJECT/'notices',name),docs/'notices'/name)
    write(docs/'copyright',f"""Relay {meta['version']} Ubuntu {meta['ubuntu']} trial, commit {meta['revision']}.
Source: https://github.com/Richardxrz/arm-controller/tree/{meta['revision']}/relay
Qt {QT_VERSION} is dynamically linked. Qt libraries are separate replaceable files.
Qt sources: https://download.qt.io/official_releases/qt/6.10/{QT_VERSION}/submodules/
See notices/ for Qt, Chromium, CAD, fonts and other component notices.
Qt Wayland: https://doc.qt.io/qt-6/qtwaylandcompositor-index.html
ICU: https://github.com/unicode-org/icu/blob/main/LICENSE
""")
    control=stage/'DEBIAN'
    if meta['ubuntu']=='24.04':
        put(regular(TOOLS,'relay-workbench.apparmor'),stage/PROFILE)
        write(control/'conffiles','/'+PROFILE+'\n')
        for script in ('postinst','prerm'):
            put(regular(TOOLS,script),control/script,True)
    size=sum((p.stat().st_size+1023)//1024 for p in stage.rglob('*') if p.is_file())
    write(control/'control',f"""Package: {NAME}
Version: {meta['debVersion']}
Architecture: {ARCH}
Section: science
Priority: optional
Maintainer: Relay contributors <noreply@users.noreply.github.com>
Installed-Size: {size}
Depends: {depends}
Homepage: https://github.com/Richardxrz/arm-controller
Description: Relay workbench preview for Ubuntu {meta['ubuntu']}
 Local Qt desktop client with an embedded interface and offline examples.
""")


def fileset(root):
    result={}
    for p in sorted(root.rglob('*')):
        relative=p.relative_to(root).as_posix()
        require(not p.is_symlink() and (p.is_file() or p.is_dir()),'不允许链接或特殊文件 '+relative)
        if p.is_file() and p.parts[len(root.parts)]!='DEBIAN':
            require(not p.stat().st_mode & 0o6022, '文件访问权限过宽 '+relative)
            result[relative]=[sha(p),p.stat().st_mode & 0o777]
    return result


def build(work, qt, meta):
    qt=qt.resolve(strict=True)
    require((qt/'lib/cmake/Qt6SerialPort/Qt6SerialPortConfig.cmake').is_file(),'缺少 Qt SerialPort')
    require(run(qt/'bin/qtpaths','--qt-version',capture=True)==QT_VERSION,'Qt 版本不符')
    work.mkdir(parents=True,exist_ok=False)
    cmake=work/'cmake'
    installed=work/'install'
    env={**clean_env(),'LC_ALL':'C.UTF-8'}
    run('cmake','-S',PROJECT,'-B',cmake,'-G','Ninja','-DBUILD_TESTING=ON',
        '-DCMAKE_BUILD_TYPE=Release','-DCMAKE_PREFIX_PATH='+str(qt),env=env)
    run('cmake','--build',cmake,'--parallel','2',env=env,timeout=1500)
    run('ctest','--test-dir',cmake,'--output-on-failure','--no-tests=error',
        '--output-junit',work/'results.xml',env=env,timeout=360)
    tests=test_report(work/'results.xml')
    require(REQUIRED<=set(tests),'未执行 Linux 存储保护测试')
    run('cmake','--install',cmake,'--prefix',installed,env=env)
    stage=work/'stage'
    root=stage/PREFIX.relative_to('/')
    files=runtime(qt,installed,root)
    glibc=audit(files,root,meta['ubuntu'])
    depends=dependencies(files,root,work)
    print('系统依赖',depends,flush=True)
    package_data(meta,stage,installed,depends)
    run('desktop-file-validate',stage/'usr/share/applications/relay-workbench.desktop')
    if meta['ubuntu']=='24.04':
        run('/usr/sbin/apparmor_parser','-Q','-T',stage/PROFILE)
    result=work/meta['filename']
    run('dpkg-deb','--build','--root-owner-group','-Zxz','-z4',stage,result,timeout=480)
    run('dpkg-deb','--extract',result,work/'extracted')
    inventory=fileset(stage)
    require(fileset(work/'extracted')==inventory,'复解后的内容或权限不一致')
    for key,value in [('Package',NAME),('Architecture',ARCH),('Version',meta['debVersion'])]:
        require(run('dpkg-deb','--field',result,key,capture=True)==value,'Debian 描述字段不符')
    store(work/'build.json',dict(**meta,sha256=sha(result),ctest=tests,elfs=len(files),glibc=glibc,
                                  extracted=True,files=inventory))
    print(meta['filename'],len(tests),'CTest',len(files),'ELF',glibc,flush=True)


def checked_build(work, meta):
    report=read(regular(work,'build.json'))
    require(all(report.get(k)==v for k,v in meta.items()),'构建记录与提交不匹配')
    require(report['sha256']==sha(regular(work,meta['filename'])),'安装包已变化')
    require(report.get('extracted') is True and REQUIRED<=set(report['ctest']),'构建记录不完整')
    require(run('dpkg-query','-W','-f=${Status} ${Version} ${Architecture}',NAME,capture=True)==
            'install ok installed '+meta['debVersion']+' '+ARCH,'系统安装状态不符')
    inventory=fileset(work/'extracted')
    require(inventory==report['files'] and 'opt/relay-workbench/bin/Relay' in inventory,'校验清单不符')
    for relative, (digest, mode) in inventory.items():
        installed=regular(Path('/'),relative)
        stat=installed.stat()
        require(stat.st_uid==0 and stat.st_mode&0o7777==mode and sha(installed)==digest,'已安装内容不同 '+relative)
    return report


def smoke(work, meta, backend):
    checked_build(work,meta)
    home=work/('隔离验证 '+backend)
    runtime_dir=home/'runtime'
    home.mkdir(mode=0o700)
    runtime_dir.mkdir(mode=0o700)
    env={'PATH':'/usr/bin:/bin','LANG':'C.UTF-8','LC_ALL':'C.UTF-8',
         'HOME':str(home),'XDG_DATA_HOME':str(home/'data'),'XDG_CACHE_HOME':str(home/'cache'),
         'XDG_CONFIG_HOME':str(home/'config'),'XDG_RUNTIME_DIR':str(runtime_dir),'TMPDIR':str(home),
         'QT_QPA_PLATFORM':backend,'QT_SCALE_FACTOR':'1','QT_QUICK_BACKEND':'software',
         'LIBGL_ALWAYS_SOFTWARE':'1','QTWEBENGINE_CHROMIUM_FLAGS':'--disable-gpu --disable-webgl'}
    if backend=='xcb':
        env.update(DISPLAY=os.environ['DISPLAY'],XAUTHORITY=os.environ['XAUTHORITY'])
    elif backend=='wayland':
        env['WAYLAND_DISPLAY']=os.environ['WAYLAND_DISPLAY']
        require(Path(env['WAYLAND_DISPLAY']).is_socket(),'虚拟 Wayland 服务不可用')
    else:
        raise ValueError('不支持的图形平台')
    try:
        run('dbus-run-session','--','/usr/bin/relay-workbench','--verify',env=env,cwd=home,timeout=110)
    except (subprocess.CalledProcessError,subprocess.TimeoutExpired):
        failure=home/'verify-failure.json'
        if failure.is_file():
            row=read(failure)
            print('阶段',str(row.get('stage',''))[:100],'错误',str(row.get('reason',''))[:100])
        raise
    checked=qa_results(home,meta['version'])
    require(checked['renderer']=='cpu','预期验证软件绘制路径')
    project=read(regular(home,'project-qa.json'))
    match_platform(project,meta)
    store(work/(backend+'.json'),dict(**meta,backend=backend,verified=True,
                                      reports=checked['reports'],renderer=checked['renderer']))
    print(backend,'已安装程序自测通过',checked['reports'],'份报告',flush=True)


def match_platform(project,meta):
    platform_info=project.get('platformInfo')
    expected=dict(platform='linux',architecture='x86_64',qtVersion=QT_VERSION,appVersion=meta['version'],serialPort=True)
    require(project.get('platformChecked') is True and platform_info==expected and
            platform_info['serialPort'] is True,'界面回读的平台、架构或 Qt 版本不符')


def verify_web(result,meta):
    rows=result.get('runs',[])
    require(result.get('system')=='Linux' and result.get('expected')==meta['version'] and
            result.get('passed') is True and len(rows)==2 and {v.get('mode') for v in rows}=={'web','offline'},
            '网页或离线页未在 Linux 上检查')
    for row in rows:
        require(row.get('version')=='v'+meta['version'] and row.get('passed') is True and
                row.get('cancelled') is True and row.get('navigation')==['设备中心','输入映射','数据回放','模型库','工作台']
                and row.get('demo')==dict(count=195,anomalies=5,selected=80)
                and all(type(row.get(k)) is int and row[k]==0 for k in ('external','errors','devices')),
                '网页检查记录不符合预期')
        if row['mode']=='offline':
            require(row.get('storage')=='temporary' and row.get('renderer')=='cpu','未覆盖离线回退')


def release_note(meta):
    extra=('此包附带两个固定程序路径的 AppArmor 规则，供 Qt WebEngine 的渲染沙箱使用。'
           '没有更改全局用户命名空间或浏览器沙箱开关。\n' if meta['ubuntu']=='24.04' else '')
    return f"""Relay {meta['version']} · Ubuntu {meta['ubuntu']} amd64 试用版

请在对应版本的 64 位 Intel 或 AMD Ubuntu 桌面上解压全部文件。
在解压目录打开终端，先校验，再用系统的软件安装程序或 APT 安装。

sha256sum -c SHA256SUMS.txt
sudo apt install ./{meta['filename']}

从应用列表打开 Relay，或用普通用户运行 relay-workbench。
主程序与 Qt 位于 /opt/relay-workbench，首次安装时 APT 可能需要联网补充系统组件。
{extra}本地存档通常在 ~/.local/share/Relay 下，设置 XDG_DATA_HOME 后跟随它。工作完成后建议单独导出 .relay 文件。
如存档目录不可用或是符号链接，界面会提示进入临时会话。
移除程序可用 sudo apt remove relay-workbench，用户目录和已导出的工程会保留。
切换系统版本前先导出工程，再安装对应版本的安装包。

这是未签名的预览包。校验值用于发现传输损坏，请确认下载来自指定仓库。
自动检查使用合成输入和虚拟图形会话，未验证真实显卡、外设或整机联调。
组件说明见 /usr/share/doc/relay-workbench/notices/。
网页入口 https://richardxrz.github.io/arm-controller/relay/
源代码 https://github.com/Richardxrz/arm-controller/tree/{meta['revision']}/relay
"""


def offer(work, meta, destination):
    report=checked_build(work,meta)
    verify_web(read(regular(work,'web.json')),meta)
    backends=['xcb','wayland']
    for backend in backends:
        row=read(regular(work,backend+'.json'))
        require(all(row.get(k)==v for k,v in meta.items()) and row['backend']==backend and
                row['verified'] is True and row['reports']==4 and row['renderer']=='cpu',
                '缺少已安装程序的独立验证 '+backend)
        match_platform(read(regular(work/f'隔离验证 {backend}','project-qa.json')),meta)
    require(re.fullmatch(r'2\.[0-9]{1,2}(?:\.[0-9]+)?',report['glibc']) and
            type(report['elfs']) is int and 10<=report['elfs']<=250,'缺少 ELF 审查结果')
    # 下载目录仅允许固定的四个文件。构建路径、日志、图像和用户配置不跟随。
    destination.mkdir(parents=True,exist_ok=False)
    put(regular(work,meta['filename']),destination/meta['filename'])
    require(sha(destination/meta['filename'])==report['sha256'],'暂存后哈希变化')
    write(destination/'先读我.txt',release_note(meta))
    store(destination/'receipt.json',dict(**meta,complete=True,sha256=report['sha256'],ctest=sorted(REQUIRED),
           elfCount=report['elfs'],glibc=report['glibc'],extracted=True,installed=True,
           backends=backends,renderer='cpu',web=True,offline=True,physicalDevicesTested=False))
    lines=''.join(f'{sha(p)}  {p.name}\n' for p in sorted(destination.iterdir()))
    write(destination/'SHA256SUMS.txt',lines)
    print('交付核对通过',meta['filename'],report['sha256'],flush=True)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=['build','xcb','wayland','offer'])
    parser.add_argument('--ubuntu',choices=TARGETS,required=True)
    parser.add_argument('--work',type=Path,required=True)
    parser.add_argument('--revision',required=True)
    parser.add_argument('--qt',type=Path)
    parser.add_argument('--output',type=Path)
    args=parser.parse_args()
    if not __debug__:
        parser.error('请保留 Python 断言')
    meta=environment(args.ubuntu,args.revision)
    work=args.work.resolve()
    require(not work.is_relative_to(PROJECT.parents[1]),'请指定仓库外部的新目录')
    if args.action=='build':
        if not args.qt:
            parser.error('构建需要 --qt 指定 Qt 套件')
        build(work,args.qt,meta)
    elif args.action=='offer':
        if not args.output:
            parser.error('交付需要 --output 指定新目录')
        destination=args.output.resolve()
        require(not destination.is_relative_to(PROJECT.parents[1]) and not destination.is_relative_to(work),
                '下载目录应独立于源码和构建目录')
        offer(work,meta,destination)
    else:
        smoke(work,meta,args.action)


if __name__=='__main__':
    main()
