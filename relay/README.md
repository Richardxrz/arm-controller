# Relay 0.29.0 · 六轴机械臂工作台

[在线工作台](https://richardxrz.github.io/arm-controller/relay/) · [历史下载 0.21.0](https://github.com/Richardxrz/arm-controller/releases/tag/relay-v0.21.0) · [离线图文入口](先读我.html) · [项目及快捷操作](使用说明.md) · [工作台布局复核](验证/工作台布局0.29.md) · [工程分享复核](验证/工程分享0.28.md) · [扩展中心复核](验证/扩展中心0.27.md) · [视频观察复核](验证/视频观察0.26.md) · [联合回放复核](验证/联合回放0.25.md) · [Mac 原生试用核验](验证/Mac原生复验0.24.md) · [采集诊断复核](验证/采集诊断0.23.md) · [0.22 平台复核](验证/工作平台0.22.md)

[Ubuntu 22.04 / 24.04 试用说明](Ubuntu%20试用.md) · [Linux 构建记录](https://github.com/Richardxrz/arm-controller/actions/workflows/relay-ubuntu.yml)

**0.29 在线试用**　[分享前检查](https://richardxrz.github.io/arm-controller/relay/#share) · [扩展中心](https://richardxrz.github.io/arm-controller/relay/#extensions) · [视频观察](https://richardxrz.github.io/arm-controller/relay/#video) · [联合回放](https://richardxrz.github.io/arm-controller/relay/#sync) · [版本与更新](https://richardxrz.github.io/arm-controller/relay/#versions) · [采集诊断](https://richardxrz.github.io/arm-controller/relay/#diagnostics) · [设备与来源](https://richardxrz.github.io/arm-controller/relay/#devices) · [节点映射](https://richardxrz.github.io/arm-controller/relay/#mapping) · [工作台布局](https://richardxrz.github.io/arm-controller/relay/#layout) · [交接示例](https://richardxrz.github.io/arm-controller/relay/#handoff)

[个人布局](Relay.html#layout) · [使用方法](使用说明.html#personal) · [布局示例](检查图/个人布局.jpg)

可以把常用排列保存成最多 8 套个人布局。点名称先预览，点「应用布局」后生效。工程携带已应用的排列，个人名称和节点位置留在本机。

[分享前检查](Relay.html#share) · [分享说明](使用说明.html#share) · [检查界面](检查图/分享前检查.jpg)

在「项目与存档」中检查当前项目或预览副本。另存时隐藏来源名、片段名、显示日期和依据说明。文件仍含时间、编号、设置和数值。确认内容合适后再自行发送。

[扩展中心](Relay.html#extensions) · [卡片指南](使用说明.html#extensions) · [示例模板](输入示例/环境概览.relayext) · [卡片截图](检查图/扩展中心.jpg)

在「环境概览」点「复制编辑」，把温度主数值改成最大值。点「预览」核对 25.44 °C，确认后单独导出 .relayext。模板只保留在本页，不带读数。

[视频观察](Relay.html#video) · [试录指南](使用说明.html#video) · [预览截图](检查图/视频观察.jpg)

用浏览器打开「体验合成画面」，试录几秒并回看。下载列表中确认保存后再关闭，视频不会存进工程。Qt 桌面预览支持合成画面和兼容文件回看。

[打开联合回放](Relay.html#sync) · [对时指南](使用说明.html#sync) · [合成示例](输入示例/environment.relaycoop)

对照 A 第 8 行和 B 第 18 行。两路温度相差 0.25 °C。请用 .relaycoop 单独交接，刷新或切换工程前先导出。

在工作台右下角点版本号，或按 ⌘ K / Ctrl + K 搜索「版本与更新」。[0.24 Mac 试用构建](https://github.com/Richardxrz/arm-controller/actions/workflows/relay-desktop.yml)分为 arm64 和 x86_64。原生包未公证，使用范围见 [Mac 构建说明](Mac%20构建.md)。正式下载仍为 0.21.0。

采集诊断示例每个通道 195 个读数，点击第 114 行可核对 720 ms 长间隔。交接单个来源请用 .relayio，导入需预览确认。快照仅保留在当前页内存，读数和时序可能敏感。

打开 121 帧示例可先导出预览副本。切换后在「完整片段」定位到第 61 帧，核对中断和两版配置。交接一条录制请用 .relayclip，交接配置和录制请用 .relay。与旧版协作请选「与 0.19–0.21 版协作」。请单独保存外部模型和输入日志。

按 Ctrl + K（Mac 用 ⌘ K）搜索「自定义控制器」，点「查看示例」就能看温度、湿度和光照曲线。切到「手柄观察 → 体验示例」可拖动虚拟摇杆。在「数据日志 → 匹配列」用「环境示例」预览自己的表格该怎么导入。三种体验都不需要连接设备。

右上角主题库可调整六套外观、模型材质、交互高光和背景浓度。按 Ctrl + K 或 ⌘ K 搜索命令，按 Ctrl + S 或 ⌘ S 导出项目。数据只在本机处理。

Windows 安装版可选目录，便携版请完整解压后打开 Windows/Relay.exe。Mac 解压后打开 Relay.html，另附 Qt 本机构建文件。单文件版可直接打开 Relay-Offline.html。需要回到旧版时，可下载[上次公开的 0.18.0](https://github.com/Richardxrz/arm-controller/releases/tag/relay-v0.18.0)。

使用仓库源码时请保留 `relay` 整个文件夹。双击 `先读我.html` 查看图文索引，或打开 `Relay.html`。入口会转到 `project/app/dist/index.html`，请保留同层的 Relay-CAD.js。

## 沿用的模型与参数

- J4 绑定双板间的纵向 4340，J5 绑定末端横向 4340。原 M2006 仅计随动质量和惯量。六列角度的顺序不变。
- 已挂载的 5.0 组件按上部打印件确定参考点，35 个计重实例归为 18 组。前侧为预览初值，实物角度待核。[查看接口](检查图/顶部打印接口.jpg)与[三种朝向](检查图/三种朝向.jpg)。
- 宇树 IM6014 的两种峰值按扭矩和速度方向区分。持续额定值未知时标记为待标定。组件内部按相对静止处理。
- [六轴负载对照](https://richardxrz.github.io/arm-controller/relay/compare/)可以比较同一条轨迹的空载与带载输出。结果只供离线比较，未接入实物执行器，不能据此判断实物承载能力。

## 目录

| 位置 | 内容 |
| --- | --- |
| [输入示例](输入示例) · [验收方案](lab/输入接入验收方案.md) · [复核数据](验证/控制器与日志复核.json) | 控制器输入格式、双时钟样本、软件验收 |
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

桌面版的 Qt 套件需包含 WebEngineWidgets 和 WebChannel。要在桌面端使用串口接收，请同时安装匹配的 Qt Serial Port 模块。参阅 [Windows 构建](project/README.md#windows)、[Mac 构建](Mac%20构建.md)和[负载模块构建](project/tools/负载构建.md)。Mac 浏览器预览与原生构建分开验证，当前尚未在 macOS 实机检验原生应用。

[回到仓库首页](../README.md)
