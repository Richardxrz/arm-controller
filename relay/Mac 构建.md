# 在 Mac 上打开 Relay 0.23.0

## 直接查看

本版网页和本机离线包均为 0.23.0。GitHub 上 0.21.0 的历史包仍使用旧格式。按 ⌘ K 打开搜索，按 ⌘ S 进入项目面板。可在右侧「手势设置」选择触控板。系统或浏览器拦截组合键时，请用顶部状态区的「项目与存档」。Mac 包提供离线页面与本机构建文件，未附带已签名的 .app。Windows 上的 WebKit 兼容性测试不能代替 macOS 实机验证。

可直接用浏览器打开单文件 Relay-Offline.html。如需使用图文指南、示例或 Qt，先将 Relay-Mac.zip 完整解压，在 Finder 中进入 Relay-Mac-0.23.0，使用 Safari 或 Chrome 打开 [Relay.html](Relay.html)。请让 Relay-CAD.js 与它保持在同一层。日常预览、示例回放、扭矩分析和模型库均可在本地使用，无需安装 Qt。浏览器需要允许 WebAssembly。文件副本的保留取决于浏览器本地存储设置。

1. 工作台第一次打开时已挂上 5.0 组件。点右侧关节面板底部的质量，切至「接口与朝向 → 对照照片」，查看顶部三辐打印件。可对照[检查图](检查图/顶部打印接口.jpg)。
2. 在「数据回放」导入[示例动作](负载示例/01-姿态与转速.csv)，将[默认参数](负载示例/07-上部打印接口.json)导入「末端载荷」并应用。第 5 秒 J1 约 −15.791 N·m。也可直接打开[六轴负载对照](负载示例/六轴负载对照.html)。
3. 打开「模型库 → 已挂载 5.0」，分别查看 J4 和 J5。试导入模型时可先使用「模型示例」中的 bracket.step。初始包围盒应为 80 × 45 × 12 mm。

## 换电脑继续

在 Mac 上按 ⌘ K 搜索「采集诊断」，可检查 Windows 队友发来的 .relayio 快照。导入前核对通道与样本数，确认后通过原行号查找异常。只读快照不随 .relay 工程保存。

请先在原电脑导出 .relay，转移时单独保留外部模型和日志。在 Mac 端选择「项目与存档 → 打开文件」，核对差异后再切换。自动存档和命名保存点仅保存在创建它们的本机工作区。

在「设备中心 → 输入观察」打开[模拟手柄](Relay.html#gamepad-demo)、[控制器示例](Relay.html#controller-demo)或[数据日志](Relay.html#logs-demo)。能否读取真实游戏手柄或串口取决于浏览器和设备。缺少 Web Serial 时仍可粘贴数据或匹配 CSV、TSV 文件。观察面板不向设备发送指令。

## 在 Mac 上本机构建 Qt 窗口

包内已有编译后的前端。原生窗口需要 Xcode 命令行工具、CMake 3.22 以上、Qt 6.8 及以上的 macOS 套件，包含 WebEngineWidgets、Widgets、WebChannel 和对应依赖。建议使用与 Windows 一致的 Qt 6.10.3，套件架构需匹配本机。需要原生串口接收时，在同一 Qt 套件中添加 Qt Serial Port 模块。缺少该模块时可继续使用示例、粘贴数据和离线日志。

在终端中进入解压目录的 `project` 文件夹，按实际安装位置更改 Qt 目录。

```sh
sh tools/build-macos.sh "$HOME/Qt/6.10.3/macos"
```

脚本执行 CMake、CTest 和 macdeployqt，完成后打印本机应用位置。常见产物为 build-macos/Relay.app 或 build-macos/Release/Relay.app。脚本处理本机临时签名。此包没有预编译或经签名公证的 .app。

本次在 Windows 的 Edge、WebKit 和 Qt 窗口上验证过页面。尚未在 Mac 实机编译或运行，触控板、浏览器文件权限和原生 WebEngine 子进程仍待复核。可查阅 [Qt 的 macOS 部署文档](https://doc.qt.io/qt-6/macos-deployment.html) 和 [WebEngine 部署说明](https://doc.qt.io/qt-6/qtwebengine-deploying.html)。
