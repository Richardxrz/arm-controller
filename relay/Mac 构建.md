# 在 Mac 上打开 Relay

从仓库下载并完整解压后，在 Finder 中打开 `relay/Relay.html` 即可预览。网页也能从 `relay/project/app/dist/index.html` 打开，请保留同层的 `Relay-CAD.js`。在独立 Mac 交接包中，直接打开同层的 `Relay.html`。装配可单独打开 `电机模型/装配检视.html`。预览使用模拟数据，无需安装编译工具。

本版也可离线查看六轴扭矩。[双方案对照](负载示例/六轴负载对照.html) 可直接在浏览器中比较空载与挂载。工作台右侧切到「负载」，或在「数据回放」导入 [动作示例](负载示例/01-姿态与转速.csv)。打开「负载分析 → 末端载荷」导入 [参数示例](负载示例/02-偏心载荷250g.json) 并应用。5 秒时 J1 应约为 −10.65 N·m。内置计算模块需要浏览器允许 WebAssembly，前端无需安装编译器。详见 [电机负载说明](电机负载说明.md)。

首次体验模型导入时建议先打开「模型库」，选择「模型示例」中的 bracket.step。初始包围盒应为 80 × 45 × 12 mm。再试「输入映射 → 六轴键盘 → 应用映射」，长按 D 检查 J0。浏览器版的文件存储受隐私设置影响。Qt 桌面版使用单独的本机目录。

## 本机 Qt 程序

包内已包含本次构建的前端页面。要使用 Qt 6 和 C++ 后端，需要在 Mac 上准备 Xcode 命令行工具、CMake 3.22 以上、Qt 6.8 及以上的 macOS 套件，含 WebEngineWidgets、Widgets、WebChannel 及依赖。建议使用与 Windows 一致的 Qt 6.10.3。套件架构需匹配本机。

在终端中进入含有 CMakeLists.txt 的目录。仓库中的位置是 `relay/project`，独立 Mac 交接包中是 `Relay-Mac`。按实际安装位置更改命令中的 Qt 目录。

```sh
sh tools/build-macos.sh "$HOME/Qt/6.10.3/macos"
```

脚本会执行 CMake、CTest 和 macdeployqt，打印本机应用位置。常见产物为 build-macos/Relay.app 或 build-macos/Release/Relay.app。脚本只为本机构建作临时签名。Mac 包没有预编译、经签名公证的 .app。

请在目标机器上验证启动、键盘与触控板、模型旋转、六轴负载、参数 JSON 和 CSV 导入导出和 WebEngine 子进程。Windows 上的 WebKit 离线检查覆盖页面逻辑，无法代替这一步。无需关闭系统保护。

[Qt 的 macOS 部署文档](https://doc.qt.io/qt-6/macos-deployment.html) 和 [WebEngine 部署说明](https://doc.qt.io/qt-6/qtwebengine-deploying.html) 可用于排查运行库问题。
