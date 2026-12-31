"""验证 Pages 的公开文件清单、新旧入口和相对路径。"""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tools import build_pages as pages


class PagesTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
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
            "index.html": pages.DIST / "index.html",
            "Relay-CAD.js": pages.DIST / "Relay-CAD.js",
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

    def test_installers_and_release(self) -> None:
        pages.build_site()
        home = (self.out / "index.html").read_text(encoding="utf-8")
        root = "https://github.com/Richardxrz/arm-controller/releases/latest"
        self.assertIn(f'href="{root}"', home)
        for asset in ("Relay-Setup-x64.exe", "Relay-Mac.zip", "Relay-Windows-x64.zip",
                      "Relay-Offline.html", "SHA256SUMS.txt"):
            self.assertIn(f'href="{root}/download/{asset}"', home)
        self.assertNotIn("archive/refs/heads", home)
        photo = "asset/relay-0.21.0.jpg"
        self.assertIn(f'src="{photo}"', home)
        self.assertTrue((self.out / photo).is_file())
        self.assertIn('<span class="version">0.21.0</span>', home)
        self.assertIn("输入观察", home)
        self.assertIn("0.21.0", (pages.RELAY / "project/app/package.json").read_text(encoding="utf8"))
        for older in ("0.17.0", "0.18.0"):
            name = f"asset/relay-{older}.jpg"
            self.assertEqual((self.out / name).read_bytes(), (pages.PAGES / name).read_bytes())
        self.assertIn("新版 Relay 0.21.0", (self.out / "demo/index.html").read_text(encoding="utf-8"))
