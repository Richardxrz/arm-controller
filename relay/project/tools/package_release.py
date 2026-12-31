"""从预构建文件生成可离线使用的下载包。Python 3.11+，打包向导另需 NSIS。"""
from __future__ import annotations

import uuid
import argparse
import hashlib
import html
import json
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PLAN = json.loads((HERE / 'release-files.json').read_text(encoding='utf8'))
VERSION = json.loads((ROOT / 'project/app/package.json').read_text(encoding='utf8'))['version']
if not re.fullmatch(r'\d+\.\d+\.\d+', VERSION):
    raise ValueError('请使用三段式版本号')
URL = 'https://github.com/Richardxrz/arm-controller/releases/latest'


def sha(path: Path) -> str:
    with path.open('rb') as reader:
        return hashlib.file_digest(reader, 'sha256').hexdigest()


def safe_file(folder: Path, name: str) -> Path:
    rel = PurePosixPath(name)
    if (not name or rel.is_absolute() or not rel.parts or '..' in rel.parts
            or name != rel.as_posix() or re.search(r'[:\\$*?"<>|\x00-\x1f]', name)
            or any(p.startswith('.') or p.lower() in ('relaydata', 'node_modules', '__pycache__') for p in rel.parts)):
        raise ValueError('不允许的归档路径 ' + name)
    if rel.suffix.lower() in ('.stp', '.step') and rel.name != 'bracket.step':
        raise ValueError('禁止加入外部 STEP')
    file = folder / rel
    if not file.is_file() or file.resolve() != file or not file.resolve().is_relative_to(folder):
        raise ValueError('文件缺失或含路径跳转 ' + name)
    return file


def version_series(version: str) -> str:
    return version.rsplit('.', 1)[0]


def render_readme(template: str, version: str) -> str:
    # 只替换明确标记的字段，保留历史版本链接和示例中的测量数值。
    fields = {'@RELAY_VERSION@': version, '@PREVIEW_SERIES@': version_series(version)}
    if (not template.startswith('# Relay @RELAY_VERSION@ · ')
            or not re.search(r'^- Windows @PREVIEW_SERIES@ 试用安装包', template, re.M)
            or sorted(re.findall(r'@[A-Za-z_][A-Za-z0-9_]*@', template)) != sorted(fields)):
        raise ValueError('下载包说明.md.in 模板已过期或占位符错误。标题须有一个 @RELAY_VERSION@，'
                         'Windows 试用安装包说明须有一个 @PREVIEW_SERIES@。')
    for token, value in fields.items():
        template = template.replace(token, value)
    return template


def collect(portable: Path | None, staging: Path) -> tuple[dict, dict]:
    if json.loads(safe_file(ROOT,'project/app/relay-versions.json').read_text(encoding='utf8'))['web'] != VERSION:
        raise ValueError('版本清单与应用版本不一致')
    with safe_file(ROOT,'project/app/dist/index.html').open('rb') as page:
        if f'<meta name="relay-version" content="{VERSION}"'.encode('ascii') not in page.read(4096):
            raise ValueError('离线页面过期，请在 app 中重新构建')
    # 不扫描整个源工作区。文件表中没有的项目不会自动加入下载包。
    if PLAN['common'].count('README.md') != 1:
        raise ValueError('发布清单须包含且仅包含一份 README.md')
    common = {}
    for name in PLAN['common']:
        if name == 'README.md':
            template = safe_file(ROOT, 'project/tools/下载包说明.md.in').read_text(encoding='utf-8-sig')
            notes = render_readme(template, VERSION)
            with (staging / name).open('x', encoding='utf8', newline='\n') as output:
                output.write(notes)
            common[name] = safe_file(staging, name)
            continue
        origin = {'relay-versions.json': 'project/app/relay-versions.json', 'Relay.html': 'project/app/dist/index.html', 'Relay-CAD.js': 'project/app/dist/Relay-CAD.js',
                  'Relay-demo.csv': 'project/Relay-demo.csv'}.get(name, name)
        common[name] = safe_file(ROOT, origin)
    for name in PLAN['notices']:
        common[name] = safe_file(ROOT, 'project/' + name)
    mac = dict(common)
    mac.update((name, safe_file(ROOT, name)) for name in PLAN['mac'])
    win = {}
    if portable:
        win = dict(common)
        for name in PLAN['windows']:
            if Path(name).suffix.lower() == '.exe' and name not in (
                    'Relay.exe', 'RelayMass.exe', 'RelayLoad.exe', 'QtWebEngineProcess.exe'):
                raise ValueError('未知可执行文件 ' + name)
            win['Windows/' + name] = safe_file(portable, name)
        for name in PLAN['notices']:
            win['Windows/' + name] = common[name]
    for tree in (mac, win):
        if len(tree) != len(set(k.casefold() for k in tree)):
            raise ValueError('文件名在大小写不敏感的系统上相冲突')
    return mac, win


def standalone(dest: Path):
    source = safe_file(ROOT, 'project/app/dist/index.html').read_text(encoding='utf8')
    cad = safe_file(ROOT, 'project/app/dist/Relay-CAD.js').read_text(encoding='utf8')
    if source.count('</head>') != 1 or 'window.RelayCAD=' not in cad or '</script' in cad.lower():
        raise ValueError('页面或解析组件格式已变化，请复核')
    notices = ['Relay ' + VERSION + '\n' + URL]
    for name in PLAN['notices']:
        if name.startswith('notices/frontend/'):
            notices.append(name + '\n' + safe_file(ROOT, 'project/' + name).read_text(encoding='utf-8-sig'))
    # 只嵌入前端运行时和许可。页面先建立本地解析器，选择 STEP 时才初始化 Wasm。
    credits = '<template id="relay-third-party"><pre>' + html.escape('\n\n'.join(notices)) + '</pre></template>'
    body = source.replace('</head>', '<script>\n' + cad + '\n</script>\n</head>', 1)
    if body.count('</body>') != 1:
        raise ValueError('未找到唯一的正文结束位置')
    dest.write_text(body.replace('</body>', credits + '</body>'), encoding='utf8', newline='\n')


def manifest(items: dict) -> bytes:
    return ''.join(f'{sha(p)}  {name}\n' for name, p in sorted(items.items())).encode('utf8')


def archive(dest: Path, prefix: str, files: dict):
    checklist = manifest(files)
    with zipfile.ZipFile(dest, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for name, src in sorted(files.items()):
            meta = zipfile.ZipInfo(prefix + '/' + name)
            meta.create_system = 3
            meta.external_attr = (stat.S_IFREG | (0o755 if name.endswith('.sh') else 0o644)) << 16
            z.writestr(meta, src.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
        summary = zipfile.ZipInfo(prefix + '/SHA256.txt')
        summary.create_system = 3
        summary.external_attr = (stat.S_IFREG | 0o644) << 16
        z.writestr(summary, checklist, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
    with zipfile.ZipFile(dest) as z:
        if z.testzip() or len(z.namelist()) != len(files) + 1:
            raise RuntimeError('压缩包完整性检查失败')
        for line in checklist.decode().splitlines():
            expected, name = line.split('  ', 1)
            with z.open(prefix + '/' + name) as stream:
                if expected != hashlib.file_digest(stream, 'sha256').hexdigest():
                    raise RuntimeError('归档内容变化 ' + name)


def preview_defines(version: str) -> list[str]:
    # 0.24 起每个主次版本独立安装。同系列补丁复用安装标记，保留原正式版与 0.23 目录。
    if not re.fullmatch(r'(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}',version):
        raise ValueError('试用版版本号无效')
    major, minor, patch = map(int, version.split('.'))
    if (major, minor) < (0, 24) or max(major,minor,patch) > 65535:
        raise ValueError('试用版版本号超出范围')
    series = version_series(version)
    product = uuid.uuid5(uuid.NAMESPACE_URL, 'https://github.com/Richardxrz/arm-controller/preview/' + series)
    return ['/DRELAY_TRIAL', '/DPREVIEW_SERIES=' + series, '/DPREVIEW_PRODUCT={' + str(product).upper() + '}']


def setup(dest: Path, files: dict, compiler: Path, *, trial: bool = False):
    def nspath(name):
        return str(name).replace('/', '\\').replace('$', '$$')

    install, remove, dirs = [], [], set()
    last = None
    for name, src in sorted(files.items()):
        path = PurePosixPath(name)
        parent = '' if path.parent == PurePosixPath('.') else '\\' + nspath(path.parent)
        if parent != last:
            install.append('SetOutPath "$INSTDIR' + parent + '"')
            last = parent
        install.append('File "/oname=' + path.name + '" "' + nspath(src) + '"')
        remove.append('Delete "$INSTDIR\\' + nspath(path) + '"')
        dirs.update(p for p in path.parents if p.parts)
    for directory in sorted(dirs, key=lambda k: (-len(k.parts), str(k))):
        remove.append('RMDir "$INSTDIR\\' + nspath(directory) + '"')
    size = sum((p.stat().st_size + 1023) // 1024 for p in files.values())
    with tempfile.TemporaryDirectory(prefix='relay-nsis-', dir=dest.parent) as folder:
        for name, lines in [('install', install), ('uninstall', remove)]:
            (Path(folder) / (name + '.nsh')).write_text('\n'.join(lines) + '\n', encoding='utf-8-sig')
        subprocess.run([str(compiler), '/INPUTCHARSET', 'UTF8', '/V2', '/DVERSION=' + VERSION,
                        *(preview_defines(VERSION) if trial else []),
                        '/DBUNDLE=' + folder, '/DOUTPUT=' + str(dest), '/DSIZE_KIB=' + str(size),
                        str(HERE / 'setup.nsi')], cwd=HERE, check=True)
    if not dest.is_file() or dest.stat().st_size < 1_000_000:
        raise RuntimeError('安装包生成失败')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='在仓库外生成发布文件')
    parser.add_argument('--portable', type=Path, help='已部署的 Windows x64 应用目录')
    parser.add_argument('--makensis', type=Path, help='NSIS 的 Bin/makensis.exe')
    parser.add_argument('--trial', action='store_true',help='按主次版本隔离的试用安装包，独立于正式版')
    args = parser.parse_args()
    if args.trial and not args.makensis:
        parser.error('--trial 须指定 --makensis 和 --portable')
    if args.makensis and not args.portable:
        parser.error('创建安装包时需要 --portable')
    dest = args.output.resolve()
    if dest.is_relative_to(ROOT):
        parser.error('请在源码目录以外生成安装包')
    dest.mkdir(parents=True, exist_ok=True)
    result = {}

    def path(name):
        result[name] = dest / name
        return result[name]

    # 同一份说明供归档、校验表和安装包使用。临时文件不写入源码，也不在交付目录散落副本。
    with tempfile.TemporaryDirectory(prefix='relay-notes-', dir=dest) as folder:
        mac, win = collect(args.portable.resolve() if args.portable else None, Path(folder))
        standalone(path('Relay-Offline.html'))
        archive(path('Relay-Mac.zip'), 'Relay-Mac-' + VERSION, mac)
        if win:
            archive(path('Relay-Windows-x64.zip'), 'Relay-Windows-' + VERSION, win)
            if args.makensis:
                filename = 'Relay-' + VERSION + '-Preview-Setup-x64.exe' if args.trial else 'Relay-Setup-x64.exe'
                setup(path(filename), win, args.makensis.resolve(), trial=args.trial)
    (dest / 'SHA256SUMS.txt').write_bytes(manifest(result))
    for name, file in result.items():
        print(name, file.stat().st_size, sha(file), flush=True)


if __name__ == '__main__':
    main()
