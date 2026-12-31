"""只暂存通过验收的单架构 Mac 镜像、公开摘要和使用提示。"""
from __future__ import annotations

import argparse
from hashlib import file_digest
import json
from pathlib import Path
import re
import shutil


def need(condition, message):
    if not condition:
        raise ValueError(message)


def digest(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def package(source: Path, output: Path, version: str, arch: str, revision: str):
    need(arch in ("arm64", "x86_64") and re.fullmatch(r"\d+\.\d+\.\d+", version), "无效的目标版本或架构")
    need(re.fullmatch("[0-9a-f]{40}", revision), "须记录完整的来源提交")
    artifacts = source / "artifacts"
    receipt = artifacts / "receipt.json"
    need(receipt.is_file() and receipt.resolve() == receipt and receipt.stat().st_size < 32768, "回执路径异常")
    item = json.loads(receipt.read_text(encoding="utf8"))
    need(item.get("complete") is True and item["arch"] == arch and item["version"] == version, "不匹配的构建回执")
    need(item.get("signing") == "ad-hoc" and item.get("signatureVerified") is True and item.get("notarized") is False, "须为已校验的本机临时签名")
    need(item.get("serialPort") is True and item.get("dmgCheck") == "hdiutil verify" and item.get("zipVerified") is True, "模块或归档检查不完整")
    need(item["profile"]["qt"] == "6.10.3" and item["profile"]["arch"] == arch, "工具链不一致")
    need(item["verify"].get("reports") == 4 and item["verify"].get("observations") == 6, "缺少 UI 自测结果")
    tests = item.get("ctest")
    need(isinstance(tests, list) and all(isinstance(name, str) for name in tests) and
         len(set(tests)) == len(tests) >= 10 and "extension_manifest_test" in tests, "缺少原生自测或卡片模板解析测试")
    need({"share_dialog_test", "share_verify_test"} <= set(tests), "缺少分享副本保存或回调测试")
    need(item["verify"].get("cooperation") == dict(sources=4, points=48, marks=25), "联合回放自测结果不符")
    graphics = item["verify"].get("graphics")
    renderer = item["verify"].get("renderer")
    need(graphics in ("default","software") and renderer in ("cpu","webgl") and
         (graphics != "software" or renderer == "cpu"), "缺少可信的图形验证结果")
    reports = list((source / "logs").glob("run-*/project-qa.json"))
    need(len(reports) == 1, "托管构建须使用新目录")
    checks = json.loads(reports[0].read_text(encoding="utf8"))
    expected = dict(platform="macos", architecture=arch, qtVersion="6.10.3", appVersion=version, serialPort=True)
    need(checks.get("ok") is True and checks.get("platformChecked") is True and checks["platformInfo"] == expected, "原生版号、架构或模块不符")
    need(checks.get("cooperation") == item["verify"]["cooperation"], "交接验证结果与归档不一致")
    expected_video = dict(width=960, height=540, bars=6, cameraHidden=True, recordDisabled=True)
    for report in (item["verify"], checks):
        video = report.get("videoPreview")
        need(video == expected_video and all(type(video[k]) is type(v) for k, v in expected_video.items()),
             "构建回执或原生报告的合成视频预览记录不符")
        need(type(report.get("extensionCards")) is int and report["extensionCards"] == 3,
             "构建回执或原生报告的卡片模板导出结果不符")
        need(type(report.get("sharedProjectFrames")) is int and type(checks.get("frames")) is int
             and report["sharedProjectFrames"] == checks["frames"] >= 2, "分享副本自检记录不符")
    name = f"Relay-{version}-macOS-{arch}.dmg"
    file = artifacts / name
    need(file.is_file() and file.resolve() == file and digest(file) == item["sha256"][name], "磁盘映像校验失败")
    output.mkdir(exist_ok=False)
    dest = output / name
    shutil.copyfile(file, dest)
    need(digest(dest) == item["sha256"][name], "暂存后的镜像校验失败")
    # 只提交本次下载涉及的字段。日志、设备数据及工作机路径不随包上传。
    proof = dict(version=version, architecture=arch, revision=revision, qt=expected["qtVersion"],
                 signedWith="ad-hoc", notarized=False, tests=len(item["ctest"]), nativeChecks=4,
                 verifiedDmg=True, verificationMode=graphics, renderer=renderer, files={name:item["sha256"][name]})
    summary = output / "receipt.json"
    summary.write_text(json.dumps(proof, indent=2) + "\n", encoding="utf8")
    about = output / "先读我.txt"
    graphics_note = ("本次托管自测使用 CPU 绘制，未验证硬件加速。正常启动仍使用系统默认图形模式。"
                     if graphics == "software" else "本次托管自测使用默认图形配置。")
    about.write_text(
        f"Relay {version} · macOS {arch} · 原生试用版\n"
        "先完整解压。请在这个目录运行 shasum -a 256 -c SHA256SUMS.txt 核对下载内容。\n"
        "双击磁盘映像，保留其中的 Relay.app 及随附说明，勿覆盖以前的应用或原工程。\n"
        "应用使用本机临时签名，没有 Developer ID 签名，未经 Apple 公证。\n"
        "若 macOS 阻止运行，请使用网页版 https://richardxrz.github.io/arm-controller/relay/ 。\n"
        f"{graphics_note}\n"
        "验证基于合成数据，未测试你的外设。版本信息见工作台底栏。\n"
        f"对应源码 https://github.com/Richardxrz/arm-controller/tree/{revision}/relay\n", encoding="utf8")
    (output / "SHA256SUMS.txt").write_text(
        "".join(f"{digest(p)}  {p.name}\n" for p in [dest, summary, about]),encoding="utf8")
    print(json.dumps(proof,ensure_ascii=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("arch", choices=("arm64", "x86_64"))
    parser.add_argument("revision")
    args = parser.parse_args()
    app = Path(__file__).resolve().parents[1] / "project/app/package.json"
    package(args.source.resolve(), args.output, json.loads(app.read_text(encoding="utf8"))["version"],
            args.arch, args.revision)
