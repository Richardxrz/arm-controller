"""托管打包的允许范围及错误拒绝，不触发托管任务。"""
from contextlib import redirect_stdout
from hashlib import sha256
from io import StringIO
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest

from relay.lab.stage_macos import package
from relay.project.tools.macos_bundle import TESTS as MAC_TESTS

BASE = Path(__file__).resolve().parents[1]
LAB = BASE / "relay/lab"
VIDEO = dict(width=960, height=540, bars=6, cameraHidden=True, recordDisabled=True)
BAD_VIDEO = (None, dict(width=640), dict(height=480), dict(bars=5), dict(cameraHidden=False),
             dict(recordDisabled=False), dict(cameraHidden=1), dict(bars="6"))
BAD_COUNTS = (None, 0, 2, 4, True, "3", 3.0, [3])


class DistributionTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.artifacts = self.root / "artifacts"
        self.artifacts.mkdir()
        self.log = self.root / "logs/run-first"
        self.log.mkdir(parents=True)
        self.output = self.root / "download"
        self.arch = "arm64"
        self.version = "0.28.0"
        self.name = "Relay-0.28.0-macOS-arm64.dmg"
        (self.artifacts / self.name).write_bytes(b"synthetic")
        (self.artifacts / "private.txt").write_bytes(b"unlisted")
        self.proof = dict(complete=True, arch=self.arch, version=self.version, signing="ad-hoc",
                          signatureVerified=True, notarized=False, serialPort=True,
                          dmgCheck="hdiutil verify", zipVerified=True, profile=dict(qt="6.10.3",arch=self.arch),
                          ctest=sorted(MAC_TESTS), verify=dict(reports=4, observations=6, graphics="software", renderer="cpu",
                                                              cooperation=dict(sources=4,points=48,marks=25),
                                                              videoPreview=VIDEO, extensionCards=3, sharedProjectFrames=3),
                          sha256={self.name:sha256(b"synthetic").hexdigest()}, systemPath="unlisted")
        self.platform = dict(platform="macos",architecture="arm64",appVersion=self.version,qtVersion="6.10.3",serialPort=True)
        self.checked = dict(frames=3, ok=True, platformChecked=True, platformInfo=self.platform,
                            cooperation=dict(sources=4,points=48,marks=25), videoPreview=VIDEO, extensionCards=3, sharedProjectFrames=3)
        self.revision = "c" * 40

    def stage(self):
        (self.artifacts / "receipt.json").write_text(json.dumps(self.proof), encoding="utf8")
        (self.log / "project-qa.json").write_text(json.dumps(self.checked), encoding="utf8")
        with redirect_stdout(StringIO()):
            package(self.root, self.output, self.version, self.arch, self.revision)

    def test_mac_allowlisted_files(self):
        self.stage()
        self.assertEqual({f.name for f in self.output.iterdir()}, {self.name,"先读我.txt","receipt.json","SHA256SUMS.txt"})
        self.assertNotIn("unlisted", (self.output / "receipt.json").read_text(encoding="utf8"))
        checks = (self.output / "SHA256SUMS.txt").read_text(encoding="utf8").splitlines()
        self.assertEqual(len(checks),3)
        for line in checks:
            expected,name = line.split("  ", 1)
            self.assertEqual(sha256((self.output / name).read_bytes()).hexdigest(), expected)
        with self.assertRaises(FileExistsError):
            self.stage()

    def test_mac_incomplete_and_unverified(self):
        for key, bad in [("complete",False),("signing","unknown"),("version","0.23.0"),("signatureVerified",False),
                         ("serialPort",False),("dmgCheck",None),("zipVerified",False),("ctest",[]),
                         ("verify",dict(reports=3)),
                         ("verify",dict(reports=4, observations=6, graphics="software", renderer="cpu")),
                         ("verify",dict(reports=4, observations=6, graphics="software", renderer="webgl",
                                        cooperation=dict(sources=4,points=48,marks=25))),
                         ("ctest",list(range(8))),("arch","x86_64"),("notarized",True)]:
            old = self.proof[key]
            self.proof[key] = bad
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.stage()
            self.proof[key] = old
            self.assertFalse(self.output.exists())
        self.platform["architecture"]="x86_64"
        with self.assertRaisesRegex(ValueError,"架构"):
            self.stage()
        self.platform["architecture"]="arm64"
        (self.artifacts / self.name).write_bytes(b"wrong")
        with self.assertRaisesRegex(ValueError,"磁盘映像"):
            self.stage()

    def test_mac_requires_video_in_receipt_and_native_report(self):
        for label, record in (("receipt", self.proof["verify"]), ("native", self.checked)):
            for bad in BAD_VIDEO:
                if bad is None:
                    del record["videoPreview"]
                else:
                    record["videoPreview"] = {**VIDEO, **bad}
                with self.subTest(label=label, bad=bad), self.assertRaisesRegex(ValueError, "合成视频"):
                    self.stage()
                self.assertFalse(self.output.exists())
                record["videoPreview"] = VIDEO

    def test_share_requires_consistent_frame_count(self):
        names = self.proof["ctest"]
        for missing in ("share_dialog_test", "share_verify_test"):
            self.proof["ctest"] = [name for name in names if name != missing]
            with self.subTest(missing=missing), self.assertRaisesRegex(ValueError, "分享副本"):
                self.stage()
        self.proof["ctest"] = names
        for label, record in (("receipt", self.proof["verify"]), ("native", self.checked)):
            for bad in BAD_COUNTS:
                if bad is None:
                    del record["sharedProjectFrames"]
                else:
                    record["sharedProjectFrames"] = bad
                with self.subTest(label=label, bad=bad), self.assertRaisesRegex(ValueError, "分享副本"):
                    self.stage()
                self.assertFalse(self.output.exists())
                record["sharedProjectFrames"] = 3

    def test_mac_requires_card_test_and_both_export_counts(self):
        tests = self.proof["ctest"]
        self.assertIn("extension_manifest_test", tests)
        replaced = [name for name in tests if name != "extension_manifest_test"] + ["stub_test"]
        for invalid in (replaced, tests[:9], tests + ["extension_manifest_test"]):
            self.proof["ctest"] = invalid
            with self.subTest(tests=invalid), self.assertRaisesRegex(ValueError, "卡片模板解析"):
                self.stage()
        self.proof["ctest"] = tests
        for label, record in (("receipt", self.proof["verify"]), ("native", self.checked)):
            for bad in BAD_COUNTS:
                if bad is None:
                    del record["extensionCards"]
                else:
                    record["extensionCards"] = bad
                with self.subTest(label=label, bad=bad), self.assertRaisesRegex(ValueError, "卡片模板导出"):
                    self.stage()
                self.assertFalse(self.output.exists())
                record["extensionCards"] = 3

    @unittest.skipUnless(os.name == "nt" and shutil.which("pwsh"), "需要 Windows 和 PowerShell 7")
    def test_windows_reports_require_video_and_environment_cards(self):
        # 仅取便携脚本的报告读取函数，绝不执行解压、启动程序等顶层操作。
        root = self.root / "synthetic"
        project = dict(self.checked, platformInfo=dict(self.platform, platform="windows", architecture="x86_64"),
                       status="ready", frames=3, recordingFrames=3, clips=1, observationPoints=6, bytes=100,
                       mappingBytes=100, savedPoint=True, inputCsv=True, controllerCsv=True)
        reports = dict(relay=dict(backend=f"C++\nv{self.version}", status="60 Hz", issue=[], renderer="cpu",
                                  cards=5, joints=list(range(6)), driveInfo=True),
                       cad=dict(model="bracket.step", triangles="264", size="80"),
                       loads=dict(ok=True, csv=True, profile=True, status="ready", joint="IM6014",
                                  nm=list(range(6)), columns=6, cells=6), project=project)
        cases = [("ok", project)]
        for kind, key, values in (("video", "videoPreview", BAD_VIDEO), ("cards", "extensionCards", BAD_COUNTS),
                                  ("share", "sharedProjectFrames", BAD_COUNTS)):
            for bad in values:
                row = project.copy()
                if bad is None:
                    del row[key]
                else:
                    row[key] = {**VIDEO, **bad} if kind == "video" else bad
                cases.append((kind, row))
        for i, (_, row) in enumerate(cases):
            folder = root / str(i)
            folder.mkdir(parents=True)
            reports["project"] = row
            for name, report in reports.items():
                (folder / f"{name}-qa.json").write_text(json.dumps(report), encoding="utf8")
        script = r"""
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$tokens = $errors = $null
$tree = [System.Management.Automation.Language.Parser]::ParseFile($env:RELAY_TEST_SCRIPT, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw $errors[0] }
foreach ($name in 'Get-RelayLocalPath','Assert-RelayLocalFile','Test-RelayReports') {
    $fn = $tree.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name}, $false)
    . ([scriptblock]::Create($fn.Extent.Text))
}
foreach ($dir in Get-ChildItem -Directory) {
    try {
        $null = Test-RelayReports $dir.FullName $env:RELAY_TEST_VERSION '6.10.3'
        "ok $($dir.Name)"
    } catch {
        if ($_.Exception.Message -like '*合成视频*') { "video $($dir.Name)" }
        elseif ($_.Exception.Message -like '*环境卡片*') { "cards $($dir.Name)" }
        elseif ($_.Exception.Message -like '*分享副本*') { "share $($dir.Name)" }
        else { throw }
    }
}
"""
        result = subprocess.run([shutil.which("pwsh"), "-NoProfile", "-NonInteractive", "-Command", script],
                                cwd=root, env=dict(os.environ, RELAY_TEST_SCRIPT=str(LAB / "check_portable.ps1"),
                                                   RELAY_TEST_VERSION=self.version),
                                capture_output=True, encoding="utf8", timeout=20)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertCountEqual(result.stdout.splitlines(), [f"{kind} {i}" for i,(kind,_) in enumerate(cases)])

    def test_invalid_sources(self):
        for key, bad in [("revision","refs/heads/main"),("arch","../"),("version","0.28.0/../../")]:
            old=getattr(self,key)
            setattr(self,key,bad)
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.stage()
            setattr(self,key,old)
            self.assertFalse(self.output.exists())

    def test_manual_build_only(self):
        text=(BASE/".github/workflows/relay-desktop.yml").read_text(encoding="utf8")
        self.assertIn("workflow_dispatch:",text)
        self.assertNotRegex(text,r"\b(push|schedule|pull_request|workflow_run):")
        self.assertNotIn("secrets.",text)
        self.assertNotIn("contents: write", text)
        self.assertIn("persist-credentials: false",text)
        self.assertIn("retention-days: 7",text)
        self.assertIn("inputs.offer_mac",text)
        self.assertIn("default: false",text)
        self.assertEqual(text.count("uses: actions/upload-artifact@"),1)
        self.assertEqual(text.count("uses: "),len(re.findall(r"uses: actions/[\w-]+@[0-9a-f]{40}\b",text)))
        self.assertIn("path: ${{ runner.temp }}/relay-download/",text)
        self.assertNotIn("--makensis",text)
        self.assertIn('if [[ "$arch" == arm64 ]]; then set -- --verify-software; fi',text)

    def test_build_tool_hashes(self):
        lock=(LAB/"qt-build-requirements.txt").read_text(encoding="utf8").replace("\\\n","")
        lines=[line for line in lock.splitlines() if line and not line.startswith("#")]
        self.assertGreater(len(lines),0)
        self.assertTrue(any(line.startswith("aqtinstall==3.3.0 ") for line in lines))
        for line in lines:
            self.assertRegex(line,r"^[A-Za-z0-9._-]+==[0-9.]+(?:\s+--hash=sha256:[a-f0-9]{64})+$")
