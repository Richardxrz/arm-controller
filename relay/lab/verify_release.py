"""校验公开文件与打包清单，不启动安装器。"""
from pathlib import Path
from zipfile import ZipFile
import argparse
import hashlib
import json
import re
from urllib.parse import unquote
import posixpath
from html.parser import HTMLParser

BASE = Path(__file__).resolve().parents[1]
PLAN = json.loads((BASE / 'project/tools/release-files.json').read_text('utf8'))
VERSION = json.loads((BASE / 'project/app/package.json').read_text('utf8'))['version']


def digest(stream):
    return hashlib.file_digest(stream, 'sha256').hexdigest()


class References(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs = set()

    def handle_starttag(self, tag, attrs):
        self.refs.update(v for k, v in attrs if v and k in ('href', 'src', 'data-img'))


def archive(file, name, expected):
    root = 'Relay-' + name + '-' + VERSION + '/'
    with ZipFile(file) as z:
        files = {root + s for s in expected}
        if set(z.namelist()) != files | {root + 'SHA256.txt'} or len(z.namelist()) != len(files) + 1:
            raise ValueError('归档名单不匹配 ' + name)
        lookup = {}
        for line in z.read(root + 'SHA256.txt').decode().splitlines():
            h, key = line.split('  ', 1)
            lookup[root + key] = h
        if set(lookup) != files:
            raise ValueError('校验表不完整 ' + name)
        for path in sorted(files):
            with z.open(path) as reader:
                if digest(reader) != lookup[path]:
                    raise ValueError('摘要不匹配 ' + path)
            if path.endswith('.sh') and not z.getinfo(path).external_attr >> 16 & 0o111:
                raise ValueError('Mac 脚本缺少执行位')
            if path.endswith('.md') or (path.endswith('.html') and z.getinfo(path).file_size < 500000):
                text = z.read(path).decode('utf-8-sig')
                links = References()
                if path.endswith('.md'):
                    links.refs.update(re.findall(r'\[[^]]+\]\(([^)]+)\)', text))
                else:
                    links.feed(text)
                for link in links.refs:
                    if link.startswith(('http:', 'https:', 'data:', '#')):
                        continue
                    actual = posixpath.normpath(posixpath.join(posixpath.dirname(path), unquote(link.split('#')[0])))
                    if actual not in files:
                        raise ValueError(f'未找到引用 {path} → {link}')
        for key, dist in (('Relay.html', 'index.html'), ('Relay-CAD.js', 'Relay-CAD.js')):
            if z.read(root + key) != (BASE / 'project/app/dist' / dist).read_bytes():
                raise ValueError('入口与仓库预构建版本不同')
    print(name, len(files), '个文件及本地链接通过')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('folder', type=Path)
    out = p.parse_args().folder
    entries = set()
    for line in (out / 'SHA256SUMS.txt').read_text('utf8').splitlines():
        h, item = line.split('  ', 1)
        if item not in ('Relay-Setup-x64.exe', 'Relay-Mac.zip', 'Relay-Windows-x64.zip', 'Relay-Offline.html') or item in entries:
            raise ValueError('不识别或重复的文件名')
        entries.add(item)
        with (out / item).open('rb') as f:
            if h != digest(f):
                raise ValueError('外层摘要不符 ' + item)
    if len(entries) != 4:
        raise ValueError('需要全部四个发布文件')
    common = set(PLAN['common'] + PLAN['notices'])
    archive(out / 'Relay-Mac.zip', 'Mac', common | set(PLAN['mac']))
    archive(out / 'Relay-Windows-x64.zip', 'Windows',
            common | {'Windows/' + name for name in PLAN['windows'] + PLAN['notices']})
    single = (out / 'Relay-Offline.html').read_bytes()
    if (BASE / 'project/app/dist/Relay-CAD.js').read_bytes() not in single or b'relay-third-party' not in single:
        raise ValueError('单文件版缺少解析器或许可信息')
    print('四项外部摘要与离线解析器通过')


if __name__ == '__main__':
    main()
