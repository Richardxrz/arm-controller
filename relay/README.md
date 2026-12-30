# Relay 0.18.0

**[Windows 安装程序](https://github.com/Richardxrz/arm-controller/releases/latest/download/Relay-Setup-x64.exe)** · [Mac 离线包](https://github.com/Richardxrz/arm-controller/releases/latest/download/Relay-Mac.zip) · [单文件版](https://github.com/Richardxrz/arm-controller/releases/latest/download/Relay-Offline.html) · [完整 Release](https://github.com/Richardxrz/arm-controller/releases/tag/relay-v0.18.0) · [在线预览](https://richardxrz.github.io/arm-controller/relay/)

Relay 支持键鼠映射、模型导入、动作回放和六轴负载估算。桌面程序使用 Qt 6 和 C++ 采样。网页使用本地模拟输入，两种界面共用同一份计算模块。要连接串口，请查看[原版客户端](../README.md#本机启动)。

## 离线打开

| 适用场景 | 下载 | 使用方法 |
| --- | --- | --- |
| **Windows 10 / 11 x64** | **[下载安装程序](https://github.com/Richardxrz/arm-controller/releases/download/relay-v0.18.0/Relay-Setup-x64.exe)** | 运行安装向导，选择安装目录。完成后从开始菜单打开「Relay 机械臂工作台」 |
| Windows 免安装 | [便携 ZIP](https://github.com/Richardxrz/arm-controller/releases/download/relay-v0.18.0/Relay-Windows-x64.zip) | 完整解压后双击 `Windows/Relay.exe`，保留同目录的运行库 |
| macOS | [Mac 离线包](https://github.com/Richardxrz/arm-controller/releases/download/relay-v0.18.0/Relay-Mac.zip) | 解压后双击 `Relay.html`，用浏览器打开。另附 Qt 本机构建文件 |
| 只想下载一个小文件 | [单文件离线版](https://github.com/Richardxrz/arm-controller/releases/download/relay-v0.18.0/Relay-Offline.html) | 保存到电脑后用浏览器打开，已内置 STEP 解析器，可断网使用 |

使用仓库源码时请保留 `relay` 整个文件夹。双击 `先读我.html` 查看图文索引，或打开 `Relay.html`。入口会转到 `project/app/dist/index.html`，请保留同层的 Relay-CAD.js。

## 新版模型

- J4 绑定双板间的纵向 4340，J5 绑定末端横向 4340。原 M2006 仅计随动质量和惯量。六列角度的顺序不变。
- 已挂载的 5.0 组件按上部打印件确定参考点，35 个计重实例归为 18 组。前侧为预览初值，实物角度待核。[查看接口](检查图/顶部打印接口.jpg)与[三种朝向](检查图/三种朝向.jpg)。
- 宇树 IM6014 的两种峰值按扭矩和速度方向区分。持续额定值未知时标记为待标定。组件内部按相对静止处理。
- [六轴负载对照](https://richardxrz.github.io/arm-controller/relay/compare/)可以比较同一条轨迹的空载与带载输出。结果只供离线比较，未接入实物执行器，不能据此判断实物承载能力。

## 目录

| 位置 | 内容 |
| --- | --- |
| [使用说明](使用说明.md) · [键鼠与模型库](键鼠与模型库.md) | 输入、预览、导入、录制与回放 |
| [电机负载说明](电机负载说明.md) · [计算公式](负载公式与校核.md) | 参数依据、假设、分项与算例 |
| [电机模型](电机模型/安装说明.md) · [模型示例](模型示例) | URDF、STL、GLB 与简单 STEP。导入带载 URDF 时同时选择 18 个网格 |
| [负载示例](负载示例) · [动力学校核](动力学校核) | 参考轨迹、参数 JSON、分组和逐轴结果 |
| [验证](验证/复核结果.md) · [复测](lab/复测.md) | 本版数值、界面和性能回归，旧版评估单独保留 |
| [project](project/README.md) · [发布说明](project/tools/发布说明.md) | 前端、Qt 后端、内核和可重复执行的打包工具 |
| [第三方声明](project/notices/说明.md) | 模型来源与许可 |

## 开发与复测

在仓库根目录执行。开发前端使用 Node.js 24 和 npm。已有预构建页面，只编译原生模块时可以省略前端步骤。

```sh
cd relay/project/app
npm ci
npm test
npm run build
npm run assembly
```

在仓库根目录另开终端，使用 CMake 3.22 以上版本和 C++20 编译器单独测试计算模块。

```sh
cmake -S relay/project -B relay/project/build-core -DRELAY_CORE_ONLY=ON -DCMAKE_BUILD_TYPE=Release
cmake --build relay/project/build-core --config Release
ctest --test-dir relay/project/build-core -C Release --output-on-failure
```

桌面版的 Qt 套件需包含 WebEngineWidgets 和 WebChannel。参阅 [Windows 构建](project/README.md#windows)、[Mac 构建](Mac%20构建.md)和[负载模块构建](project/tools/负载构建.md)。Mac 浏览器预览与原生构建分开验证，当前尚未在 macOS 实机检验原生应用。

[回到仓库首页](../README.md)
