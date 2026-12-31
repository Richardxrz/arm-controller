"""按对应版本的源码清单核对下载包。只读，不解压或启动安装器。"""
import argparse
import hashlib
import json
import mmap
import posixpath
import re
import struct
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
from urllib.parse import unquote
from zipfile import BadZipFile, ZipFile

BASE = Path(__file__).resolve().parents[1]
MODES = ('auto', 'web', 'portable', 'release', 'preview')
MAC, WEB, WIN = 'Relay-Mac.zip', 'Relay-Offline.html', 'Relay-Windows-x64.zip'


def digest(stream):
    return hashlib.file_digest(stream, 'sha256').hexdigest()


def unique(names):
    seen = set()
    for name in names:
        path = PurePosixPath(name)
        if (not path.parts or path.is_absolute() or path.as_posix() != name or '..' in path.parts
                or re.search(r'[:\\\x00-\x1f]', name) or name.casefold() in seen):
            raise ValueError('文件路径异常或重复 ' + name)
        seen.add(name.casefold())
    return set(names)


def checksums(text):
    pairs = []
    for line in text.splitlines():
        match = re.fullmatch(r'([0-9a-fA-F]{64})  (.+)', line)
        if not match:
            raise ValueError('摘要清单行格式不正确')
        pairs.append((match[2], match[1].lower()))
    unique([name for name, _ in pairs])
    return dict(pairs)


def identify(folder, version, mode, entries):
    basic = {WEB, MAC}
    portable = basic | {WIN}
    choices = {'web':basic, 'portable':portable, 'release':portable | {'Relay-Setup-x64.exe'},
               'preview':portable | {f'Relay-{version}-Preview-Setup-x64.exe'}}
    selected = next((k for k, files in choices.items() if files == set(entries)), None)
    if not selected or mode not in ('auto', selected):
        raise ValueError(f'未匹配 {mode} 发布组合，请检查缺件、混装或版本号（期望 {version}）')
    # 相同目录重复打包时，旧版安装器可能留在新清单外。
    for item in folder.iterdir():
        if re.fullmatch(r'Relay-.*\.(?:zip|exe|html)', item.name, re.I) and item.name not in entries:
            raise ValueError('发现清单外的发布文件 ' + item.name)
    for name, expected in entries.items():
        path = folder / name
        if path.is_symlink() or path.resolve().parent != folder:
            raise ValueError('发布文件路径跳转 ' + name)
        with path.open('rb') as f:
            if digest(f) != expected:
                raise ValueError('外层摘要不符 ' + name)
    return selected


def uninstall_product(version, mode):
    if mode not in ('preview','release'):
        return None
    key = 'Relay.ArmWorkbench'
    if mode == 'preview':
        major, minor, _ = map(int,version.split('.'))
        series = f'{major}.{minor}' if (major,minor)>=(0,24) else f'{major}{minor}'
        key += '.Preview' + series
    return key


def source_info(root):
    project = root / 'project'
    app = project / 'app'
    plan = json.loads((project / 'tools/release-files.json').read_text('utf8'))
    version = json.loads((app / 'package.json').read_text('utf8'))['version']
    if not re.fullmatch(r'\d+\.\d+\.\d+', version):
        raise ValueError('package.json 版本不正确')
    lock = app / 'package-lock.json'
    if lock.is_file():
        data = json.loads(lock.read_text('utf8'))
        if data.get('version') != version or data.get('packages', {}).get('', {}).get('version', version) != version:
            raise ValueError('package-lock.json 与 package.json 版本不同')
    ts = app / 'src/version.ts'
    if ts.is_file() and not re.search(r"""\bversion\s*=\s*['"]""" + re.escape(version) + r"""['"]""", ts.read_text('utf8')):
        raise ValueError('src/version.ts 与 package.json 版本不同')
    page = (app / 'dist/index.html').read_text('utf8')
    cad = (app / 'dist/Relay-CAD.js').read_text('utf8')
    if tuple(map(int,version.split('.')[:2])) >= (0,24):
        # 检查显式的前端标记。依赖和历史下载地址也可能包含版号。
        head = page[:4096].partition('<script')[0]
        versions = re.findall(r'<meta name="relay-version" content="([0-9.]+)"\s*/?>',head)
        if versions != [version] or head.count('name="relay-version"') != 1:
            raise ValueError('预构建页面版本标记无效，期望 ' + version)
        channels = (app/'relay-versions.json').read_bytes()
        data = json.loads(channels)
        if (not isinstance(data,dict) or not isinstance(data.get('stable'),str)
                or not re.fullmatch(r'(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}',data['stable'])
                or 'relay-versions.json' not in plan['common']):
            raise ValueError('缺少正式版号或版本清单')
        record = dict(format='relay-versions',schema=1,web=version,stable=data['stable'])
        if channels != (json.dumps(record,separators=(',',':')) + '\n').encode('ascii'):
            raise ValueError('版本清单与应用版本不同')
    else:
        # 当前 Vite 单文件构建保留版本字符串常量。优先核对声明，兼容旧版直接内联的值。
        declared = re.findall(r"""(?:const|let|var)\s+[\w$]+\s*=\s*['"]v?(\d+\.\d+\.\d+)['"]""", page)
        versions = [v for v in declared if v.startswith('0.')] or re.findall(r"""['"]v?(\d+\.\d+\.\d+)['"]""", page)
    if version not in versions:
        raise ValueError('预构建页面与 package.json 版本不同，期望 ' + version)
    if 'window.RelayCAD=' not in cad:
        raise ValueError('预构建 CAD 解析器缺失')
    return version, plan, page, cad


def binary_version(data, version, label, installer=False):
    """读取 VS_VERSION_INFO 的固定版本字段，不加载被检文件。"""
    marker = 'VS_VERSION_INFO\0'.encode('utf-16-le')
    pos = data.find(marker)
    while pos >= 6:
        start = pos - 6
        size, value_size, kind = struct.unpack_from('<HHH', data, start)
        fixed = (pos + len(marker) + 3) & ~3
        if (data[:2] == b'MZ' and kind == 0 and value_size == 52 and fixed + 52 <= start + size <= len(data)
                and data[fixed:fixed+4] == b'\xbd\x04\xef\xfe'):
            break
        pos = data.find(marker, pos+1)
    else:
        raise ValueError('缺少 Windows 版本资源 ' + label)
    major, minor, patch = map(int, version.split('.'))
    expected = (major << 16 | minor, patch << 16)
    if struct.unpack_from('<4I', data, fixed+8) != expected + expected:
        raise ValueError('Windows 二进制文件版本不同 ' + label)
    if installer:
        resource = data[start:start+size]
        key = 'ProductName\0'.encode('utf-16-le')
        offset = resource.find(key)
        if offset < 6:
            raise ValueError('安装器缺少产品名')
        length = struct.unpack_from('<H', resource, offset-4)[0]
        value = (offset + len(key) + 3) & ~3
        product = resource[value:value+2*length].decode('utf-16-le').rstrip('\0')
        title = 'Relay 机械臂工作台'
        if label == 'preview':
            title += f' {major}.{minor} 试用版'
        if product != title:
            raise ValueError('安装器产品名与发布类型不一致 ' + product)


class References(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs = set()

    def handle_starttag(self, tag, attrs):
        self.refs.update(v for k, v in attrs if v and k in ('href', 'src', 'data-img'))


def check_links(path, text, files, version):
    links = References()
    if path.endswith('.md'):
        links.refs.update(re.findall(r'\[[^]]+\]\(([^)]+)\)', text))
    else:
        links.feed(text)
    if path.split('.')[0] in ('README', '先读我', '使用说明', 'Mac 构建'):
        heading = text.splitlines()[0] if path.endswith('.md') and text else ''
        if path.endswith('.html'):
            heading = ' '.join(re.findall(r'<(?:title|h1)\b[^>]*>(.*?)</(?:title|h1)>', text, re.I | re.S))
        for found in re.findall(r'\b(?:v)?(\d+\.\d+\.\d+)\b', heading):
            if found != version:
                raise ValueError('随包说明标题版本已过期 ' + path)
    for link in links.refs:
        if link.startswith(('http:', 'https:', 'data:', '#')):
            continue
        actual = posixpath.normpath(posixpath.join(posixpath.dirname(path), unquote(link.split('#')[0])))
        if actual not in files:
            raise ValueError(f'未找到引用 {path} → {link}')


def archive(file, name, expected, version, source):
    prefix = 'Relay-' + name + '-' + version + '/'
    files = unique(expected)
    with ZipFile(file) as z:
        expected_paths = {prefix + item for item in files} | {prefix + 'SHA256.txt'}
        if unique(z.namelist()) != expected_paths:
            raise ValueError('归档名单或根目录版本不匹配 ' + name)
        lookup = checksums(z.read(prefix + 'SHA256.txt').decode('utf-8-sig'))
        if set(lookup) != files:
            raise ValueError('校验表不完整 ' + name)
        for path in sorted(files):
            info = z.getinfo(prefix + path)
            if (info.external_attr >> 16) & 0o170000 == 0o120000:
                raise ValueError('压缩包中存在符号链接 ' + path)
            with z.open(info) as reader:
                if digest(reader) != lookup[path]:
                    raise ValueError('摘要不匹配 ' + path)
            if path.endswith('.sh') and (not (info.external_attr >> 16 & 0o111) or b'\r' in z.read(info)):
                raise ValueError('Mac 脚本缺少执行位或使用了非 LF 换行')
            if path.endswith('.md') or (path.endswith('.html') and info.file_size < 500000):
                check_links(path, z.read(info).decode('utf-8-sig'), files, version)
            if path == 'relay-versions.json':
                if z.read(info) != (source/'project/app/relay-versions.json').read_bytes():
                    raise ValueError('包内版本清单与源码不同')
            if path == 'Windows/Relay.exe':
                binary_version(z.read(info), version, path)
            if path == 'project/CMakeLists.txt':
                text = z.read(info).decode('utf-8-sig')
                if not re.search(r'project\s*\(\s*Relay\s+VERSION\s+'+re.escape(version)+r'(?=[\s)])', text, re.I):
                    raise ValueError('Mac 工程版本不匹配')
        for entry, dist in (('Relay.html', 'index.html'), ('Relay-CAD.js', 'Relay-CAD.js')):
            with (source/'project/app/dist'/dist).open('rb') as f:
                current = digest(f)
            duplicate = 'project/app/dist/' + dist
            if lookup[entry] != current or (duplicate in lookup and lookup[duplicate] != current):
                raise ValueError('下载入口或 Mac 工程副本与预构建文件不同 ' + entry)
    return lookup


def standalone(path, page, cad, version):
    text = path.read_text('utf8')
    marker = '<template id="relay-third-party"><pre>'
    begin = text.rfind(marker)
    end = text.find('</pre></template>', begin)
    if begin < 0 or end < 0 or not text.startswith(marker + 'Relay ' + version + '\n', begin):
        raise ValueError('单文件版缺少对应版本的许可声明')
    stripped = text[:begin] + text[end+len('</pre></template>'):]
    expected = page.replace('</head>', '<script>\n'+cad+'\n</script>\n</head>', 1)
    if page.count('</head>') != 1 or stripped != expected:
        raise ValueError('单文件版页面或内嵌解析器与预构建文件不同')


def verify(folder, source=BASE, mode='auto'):
    folder, source = Path(folder).resolve(), Path(source).resolve()
    version, plan, page, cad = source_info(source)
    entries = checksums((folder/'SHA256SUMS.txt').read_text('utf-8-sig'))
    selected = identify(folder, version, mode, entries)
    common = plan['common'] + plan['notices']
    mac = archive(folder/MAC, 'Mac', common + plan['mac'], version, source)
    windows = {}
    if WIN in entries:
        paths = common + ['Windows/'+name for name in plan['windows'] + plan['notices']]
        windows = archive(folder/WIN, 'Windows', paths, version, source)
        for path in common:
            if windows[path] != mac[path]:
                raise ValueError('Windows 与 Mac 的公共文件不同 ' + path)
    for lookup, prefix in ((windows,'Windows/'), (mac,'project/')):
        for path in plan['notices']:
            if prefix+path in lookup and lookup[prefix+path] != lookup[path]:
                raise ValueError('第三方声明副本不一致 ' + prefix+path)
    standalone(folder/WEB,page,cad,version)
    installer = next((file for file in entries if file.endswith('.exe')), None)
    if installer:
        with (folder/installer).open('rb') as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as data:
            binary_version(data, version, selected, installer=True)
    return {'version':version, 'mode':selected, 'installer':installer,
            'productKey':uninstall_product(version, selected),
            'installerSha256':entries.get(installer), 'macFiles':len(mac), 'windowsFiles':len(windows),
            'artifacts':sorted(entries)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--source', type=Path, default=BASE, help='下载包对应版本的 relay 源码目录')
    parser.add_argument('--mode', choices=MODES, default='auto', help='指定预期组合，默认按完整清单自动识别')
    parser.add_argument('--json', action='store_true', help='仅输出机器可读的 JSON 摘要')
    args = parser.parse_args()
    try:
        result = verify(args.folder, args.source, args.mode)
    except (BadZipFile, OSError, ValueError, RuntimeError, KeyError) as exc:
        parser.error(str(exc))
    if args.json:
        print(json.dumps(result))
    else:
        print('Relay', result['version'], result['mode'], '外层摘要、内部清单、本地链接与离线入口通过')
        print('Mac', result['macFiles'], 'Windows', result['windowsFiles'], '个文件，未执行安装器')


if __name__ == '__main__':
    main()
