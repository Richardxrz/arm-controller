# 在 Mac 上打开 Relay 0.28.0

## 直接查看

本版网页和本机离线包均为 0.28.0。GitHub 上 0.21.0 的历史包仍使用旧格式。按 ⌘ K 打开搜索，按 ⌘ S 进入项目面板。可在右侧「手势设置」选择触控板。系统或浏览器拦截组合键时，请用顶部状态区的「项目与存档」。Relay-Mac.zip 提供离线页面与本机构建文件，原生试用包单独下载。Windows 上的 WebKit 兼容性测试不能代替 macOS 实机验证。

可直接用浏览器打开单文件 Relay-Offline.html。如需使用图文指南、示例或 Qt，先将 Relay-Mac.zip 完整解压，在 Finder 中进入 Relay-Mac-0.28.0，使用 Safari 或 Chrome 打开 [Relay.html](Relay.html)。请让 Relay-CAD.js 与它保持在同一层。日常预览、示例回放、扭矩分析和模型库均可在本地使用，无需安装 Qt。浏览器需要允许 WebAssembly。文件副本的保留取决于浏览器本地存储设置。

1. 工作台第一次打开时已挂上 5.0 组件。点右侧关节面板底部的质量，切至「接口与朝向 → 对照照片」，查看顶部三辐打印件。可对照[检查图](检查图/顶部打印接口.jpg)。
2. 在「数据回放」导入[示例动作](负载示例/01-姿态与转速.csv)，将[默认参数](负载示例/07-上部打印接口.json)导入「末端载荷」并应用。第 5 秒 J1 约 −15.791 N·m。也可直接打开[六轴负载对照](负载示例/六轴负载对照.html)。
3. 打开「模型库 → 已挂载 5.0」，分别查看 J4 和 J5。试导入模型时可先使用「模型示例」中的 bracket.step。初始包围盒应为 80 × 45 × 12 mm。

## 获取原生试用包

[打开 GitHub Actions](https://github.com/Richardxrz/arm-controller/actions/workflows/relay-desktop.yml)，登录后选择已成功的 Relay 构建。展开对应运行页底部的 Artifacts。只有维护者明确选择保留产物，才会出现试用下载。[GitHub 的下载说明](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts)解释了登录及访问要求。

在「关于本机」里确认芯片。Apple Silicon 选 `arm64`，Intel 选 `x86_64`。试用包保留 7 天，请以 Actions 运行页的到期时间为准。过期后仍可使用[工作台网页版](https://richardxrz.github.io/arm-controller/relay/)。正式下载仍为 0.21.0。

先完整解压 Actions 下载文件。在解压目录里运行 `shasum -a 256 -c SHA256SUMS.txt`，逐项确认通过后再打开其中的磁盘映像。将 Relay.app 和同目录说明保留在单独文件夹中，不要覆盖自己的旧应用。试用包只用本机临时签名，没有 Developer ID 分发签名，也没有经过 Apple 公证。遇到安全提示阻止打开时，请使用网页版。

用「版本与更新」核对程序和前端版本、平台与架构。托管环境中的自测使用合成数据，实际 Mac 的触控板、文件权限和设备兼容性仍需分别确认。

## 换电脑继续

给队友发工程前，打开[分享前检查](Relay.html#share)预览合成示例。按 ⌘ S 可以检查自己的工程，在 macOS 保存对话框选择一个新文件名。详见[分享说明](使用说明.html#share)。

打开[扩展中心](Relay.html#extensions)查看环境示例或导入 .relayext。浏览器和本版 Qt 都可以导出卡片模板。模板只在当前页面内存保留，退出前请确认文件已保存。详见[卡片指南](使用说明.html#extensions)。

在浏览器打开[视频观察](Relay.html#video)，可以先点「体验合成画面」。相机权限和录制能力由浏览器与系统决定。录制后请单独下载短片，详见[试录指南](使用说明.html#video)。本版 Qt 桌面窗口提供合成预览和兼容文件回看。0.24 的 Mac 试用包仍保留原功能。

使用 0.25 起提供的[联合回放](Relay.html#sync)检查队友发来的 .relaycoop。对照 A 的第 8 行和 B 的第 18 行，详见[对时指南](使用说明.html#sync)。0.24 的两种原生试用包支持单份 .relayio。需要比较多份记录时，请打开[在线工作台](https://richardxrz.github.io/arm-controller/relay/#sync)。

在 Mac 上按 ⌘ K 搜索「采集诊断」，可检查 Windows 队友发来的 .relayio 快照。导入前核对通道与样本数，确认后通过原行号查找异常。只读快照不随 .relay 工程保存。

请先在原电脑导出 .relay，转移时单独保留外部模型和日志。在 Mac 端选择「项目与存档 → 打开文件」，核对差异后再切换。自动存档和命名保存点仅保存在创建它们的本机工作区。

在「设备中心 → 输入观察」打开[模拟手柄](Relay.html#gamepad-demo)、[控制器示例](Relay.html#controller-demo)或[数据日志](Relay.html#logs-demo)。能否读取真实游戏手柄或串口取决于浏览器和设备。缺少 Web Serial 时仍可粘贴数据或匹配 CSV、TSV 文件。观察面板不向设备发送指令。

## 在 Mac 上本机构建 Qt 窗口

解压的 Relay-Mac.zip 或仓库中的 `relay/project` 包含已生成的前端。本机构建需要 Xcode 命令行工具、Python 3.9 以上、CMake 3.22 以上和本机架构的 Qt 6.8 以上 macOS 套件。托管构建选用 Qt 6.10.3，包含 Widgets、WebEngineWidgets、WebChannel 及依赖。SerialPort 可选，缺少时仍可用离线样本。

在终端进入 `project` 目录。第一条命令检查输入，不会构建或签名。最后一条按实际位置更改 Qt 目录。

```sh
python3 tools/macos_bundle.py --inspect
python3 tools/test_macos_bundle.py
sh tools/build-macos.sh "$HOME/Qt/6.10.3/macos" --dmg
```

已设置 `QTDIR` 时可直接运行 `sh tools/build-macos.sh`。脚本在本机架构下构建，核对 CTest、WebEngine Helper、归档解压和应用自测。不带 `--dmg` 时仅生成应用和 ZIP。可用 `--output` 选择一个新的产出目录。已有其他构建目录时请指定新目录，避免覆盖原文件。

默认产物在 `build-macos/Relay.app`。`build-macos/artifacts` 内有对应芯片的 ZIP、可选 DMG、receipt.json 与 SHA256SUMS.txt。出错时在 `build-macos/logs` 查看本轮记录。本地脚本不提交 Apple 公证。

可参阅 [Qt 的 macOS 部署说明](https://doc.qt.io/qt-6/macos-deployment.html) 与 [WebEngine 部署说明](https://doc.qt.io/qt-6/qtwebengine-deploying.html)。
