"""验证 Pages 的公开文件清单、新旧入口和相对路径。"""
from __future__ import annotations

import json
import shutil
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from tools import build_pages as pages, relay_web as web


class PagesTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        # Windows 的文件索引器会短暂占用刚写入的图片。仅对清理临时目录时的共享冲突限次重试。
        def cleanup():
            for attempt in range(5):
                try:
                    tmp.cleanup()
                    return
                except PermissionError as error:
                    if getattr(error, "winerror", None) != 32 or attempt == 4:
                        raise
                    time.sleep(0.05 * (2 ** attempt))
        self.addCleanup(cleanup)
        self.out = Path(tmp.name).resolve() / "docs"
        self.out.mkdir()
        target = patch.multiple(pages, OUT=self.out, DEMO=self.out / "demo")
        target.start()
        self.addCleanup(target.stop)

    def test_entry_points(self) -> None:
        pages.build_site()
        home = (self.out / "index.html").read_text(encoding="utf-8")
        for link in ("relay/", "relay/compare/", "demo/", "demo/arm3d.html"):
            self.assertIn(f'href="{link}"', home)
            target = self.out / link
            self.assertTrue((target / "index.html" if link.endswith("/") else target).is_file())
        demo = (self.out / "demo/index.html").read_text(encoding="utf-8")
        self.assertIn('href="../relay/"', demo)
        self.assertEqual(demo.count('src="demo-shim.js"'), 1)
        self.assertLess(demo.index('src="demo-shim.js"'), demo.index('src="app.js"'))
        self.assertNotIn('../relay/', (pages.UI / "index.html").read_text(encoding="utf-8"))

    def test_relay_public_files(self) -> None:
        pages.build_site()
        relay = self.out / "relay"
        expected = {
            **{rel.removeprefix("relay/"): src for rel, src in web.public_files().items()},
            "compare/index.html": pages.RELAY / "负载示例" / "六轴负载对照.html",
        }
        files = {p.relative_to(relay).as_posix() for p in relay.rglob("*") if p.is_file()}
        self.assertEqual(files, set(expected))
        for name, source in expected.items():
            self.assertTrue((relay / name).read_bytes() == source.read_bytes(), name)

    def test_reject_unknown_output_before_writing(self) -> None:
        (self.out / "relay").mkdir()
        unexpected = self.out / "relay" / "local.zip"
        unexpected.write_bytes(b"local")
        with self.assertRaisesRegex(ValueError, "local.zip"):
            pages.build_site()
        self.assertFalse((self.out / "index.html").exists())
        self.assertEqual(unexpected.read_bytes(), b"local")

    def test_prior_snapshot_only_during_refresh(self) -> None:
        folder = self.out.parent / "old"
        shutil.copytree(web.WEB, folder)
        entry = folder / "index.html"
        current = entry.read_text(encoding="utf8")
        entry.write_text(current.replace(f'name="relay-version" content="{pages.VERSION}"',
                                         'name="relay-version" content="0.28.0"'), encoding="utf8")
        # 旧资源必须与旧版号配对。只改入口文字无法混入新资源。
        with patch.object(web, "WEB", folder):
            with self.assertRaisesRegex(ValueError, "未允许"):
                web.public_files(previous=True)
        next(folder.glob("assets/SourcePin-*.css")).unlink()
        next(folder.glob("assets/SourcePin-*.js")).rename(folder / "assets/Deferred-001122334455.js")
        old = web.inspect_web(folder, layout=web.LAYOUT_028, previous_version="0.28.0")
        self.assertIn("index.html", old)
        with self.assertRaisesRegex(ValueError, "未允许"):
            web.inspect_web(folder)
        with self.assertRaisesRegex(ValueError, "快照与源码版本不同"):
            web.inspect_web(folder, layout=web.LAYOUT_028, previous_version="0.0.1")
        with patch.object(web, "WEB", folder):
            with self.assertRaisesRegex(ValueError, "校验失败"):
                web.public_files(previous=True)

    def test_release_channels(self) -> None:
        pages.build_site()
        home = (self.out / "index.html").read_text(encoding="utf8")
        self.assertIn('href="relay-versions.json"', home)
        self.assertEqual(json.loads((self.out / "relay-versions.json").read_bytes()),
                         {"format":"relay-versions","schema":1,"web":pages.VERSION,"stable":"0.21.0"})
        self.assertIn(f'<meta name="relay-version" content="{pages.VERSION}"',
                      (self.out / "relay/index.html").read_text(encoding="utf8"))
        with self.assertRaisesRegex(ValueError, "版本清单"):
            pages.version_file(home.replace("relay-v0.21.0", "relay-v0.19.0"))
        with self.assertRaisesRegex(ValueError, "下载版本"):
            pages.version_file(home.replace("download/relay-v0.21.0", "download/relay-v0.19.0"))

    def test_online_first(self) -> None:
        pages.build_site()
        home = (self.out / "index.html").read_text(encoding="utf8")
        self.assertIn('class="action primary" href="relay/"', home)
        for key in ("share", "extensions", "video", "sync", "versions", "project", "handoff", "diagnostics", "devices", "mapping", "layout", "library", "replay", "smooth", "gamepad-demo", "controller-demo", "logs-demo"):
            self.assertIn(f'href="relay/#{key}"', home)
        self.assertIn('href="https://github.com/Richardxrz/arm-controller/blob/main/relay/Ubuntu%20试用.md"', home)
        self.assertIn("Windows、Mac 和 Linux 均可在线使用", home)
        self.assertNotIn(".exe", home)
        self.assertNotIn("archive/refs/heads", home)
        self.assertIn("/releases/tag/relay-v0.21.0", home)
        self.assertIn("/releases/download/relay-v0.21.0/Relay-Mac.zip", home)
        photo = pages.COVER
        self.assertIn(f'src="{photo}"', home)
        self.assertTrue((self.out / photo).is_file())
        self.assertIn(f'<span class="version">{pages.VERSION}</span>', home)
        self.assertIn("输入观察", home)
        self.assertEqual(json.loads((web.APP / "package.json").read_text(encoding="utf8"))["version"], pages.VERSION)
        for older in ("0.17.0", "0.18.0", "0.21.0", "0.22.0", "0.23.0", "0.24.0", "0.25.0", "0.26.0", "0.27.0", "0.28.0"):
            name = f"asset/relay-{older}.jpg"
            self.assertEqual((self.out / name).read_bytes(), (pages.PAGES / name).read_bytes())
        self.assertIn(f"新版 Relay {pages.VERSION}", (self.out / "demo/index.html").read_text(encoding="utf8"))

    def test_require_diagnostic_and_cooperation_chunks_and_current_cover(self) -> None:
        folder = self.out.parent / "missing-panel"
        shutil.copytree(web.WEB, folder)
        for group in ("Diagnostics", "Cooperation", "VideoPanel", "ExtensionCenter", "SourcePin"):
            for kind in ("js", "css"):
                with self.subTest(group=group, kind=kind):
                    chunk = next(folder.glob("assets/" + group + "-*." + kind))
                    chunk.unlink()
                    with self.assertRaisesRegex(ValueError, "不完整"):
                        web.inspect_web(folder)
                    shutil.copyfile(web.WEB / "assets" / chunk.name, chunk)
        with patch.object(pages, "VERSION", "0.0.1"):
            with self.assertRaisesRegex(ValueError, "版本"):
                pages.build_site()

    def test_reject_unapproved_resource_and_changed_bytes(self) -> None:
        folder = self.out.parent / "copy"
        shutil.copytree(web.WEB, folder)
        with patch.object(web, "WEB", folder):
            web.public_files()
            for extra in ("photo.jpg", "assets/anything-0123456789ab.js", "assets/debug.map", "private.stEp"):
                path = folder / extra
                path.write_bytes(b"local")
                with self.assertRaisesRegex(ValueError, "未允许"):
                    pages.build_site()
                self.assertFalse((self.out / "relay").exists())
                path.unlink()
            with next(folder.glob("assets/main-*.js")).open("ab") as f:
                f.write(b"edited")
            with self.assertRaisesRegex(ValueError, "校验失败"):
                pages.build_site()

    def test_reject_other_paths_in_web_entry(self) -> None:
        folder = self.out.parent / "copy"
        shutil.copytree(web.WEB, folder)
        path = folder / "index.html"
        source = path.read_text(encoding="utf8")
        for target in ("../private", "https://example.invalid/", "./assets/missing.js"):
            path.write_text(source + f'<script src="{target}"></script>', encoding="utf8")
            with self.assertRaisesRegex(ValueError, "无效资源"):
                web.inspect_web(folder)

    def test_generation_is_repeatable(self) -> None:
        def snapshot():
            return {p.relative_to(self.out): web.fingerprint(p) for p in self.out.rglob("*") if p.is_file()}
        pages.build_site()
        initial = snapshot()
        pages.build_site()
        self.assertEqual(snapshot(), initial)
