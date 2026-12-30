# Relay 0.17.0

**[在线打开工作台](https://richardxrz.github.io/arm-controller/relay/)** · [六轴负载对照](https://richardxrz.github.io/arm-controller/relay/compare/) · [原版演示](https://richardxrz.github.io/arm-controller/demo/) · [使用说明](使用说明.md)

Relay 可在线预览，也可下载后离线运行，支持键鼠映射、模型导入、六轴数据回放和电机负载估算。网页使用 TypeScript 模拟输入，桌面版使用 Qt 6 和 C++ 采样。需要连接串口时，使用[仓库原客户端](../README.md#本机启动)。

## Windows 和 Mac 快速开始

1. 在 GitHub 切换到 `main`，选择 **Code → Download ZIP** 并完整解压，或用 Git 克隆仓库。只想预览时，直接打开上方工作台即可。
2. 打开 `relay` 文件夹，双击 `Relay.html`。也可直接用浏览器打开 `project/app/dist/index.html`。保留它旁边的 `Relay-CAD.js` 以导入 STEP。
3. 点工作台右侧的「负载」，选择任意一轴查看重力矩和运动项。依次点「输入映射」→「六轴键盘」→「应用映射」，按住 D 或 A，观察 J0 和相应曲线。

想快速比较两种载荷，可进入[在线对照页](https://richardxrz.github.io/arm-controller/relay/compare/) 或在本机打开 `负载示例/六轴负载对照.html`，选择 J1，在收臂与伸臂之间切换。示例中挂载 250 g 偏心件的保持扭矩约为 +0.61 和 −10.65 N·m。正负表示方向。加载动作和自定义质量的步骤见[电机负载说明](电机负载说明.md)。

## 目录

| 位置 | 内容 |
| --- | --- |
| [project](project/README.md) | React、TypeScript、Three.js 前端，Qt 6 桌面端，C++ 动力学模块、预构建页面与构建工具 |
| [模型示例](模型示例) | 供模型库导入的 STEP、URDF 与 STL 示例。导入六轴机械臂时同时选中 URDF 及同目录 17 个 STL |
| [电机模型](电机模型/安装说明.md) | 装配检视、四台和五台附加电机的 URDF、网格、GLB 与安装参数 |
| [负载示例](负载示例) | 动作 CSV、两套参数、参考输出、质量图册和交互对照页 |
| [lab](lab/复测.md) | 复测脚本、验收目标和离线校核 |
| [评估](评估/负载估算复核.md) | 采样频率与质量误差对估算的影响 |
| [第三方声明](project/notices/说明.md) | 模型来源、前端与桌面依赖许可 |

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

## 估算边界

模型内 J2 使用宇树 IM6014，J5 由两块前臂板之间的 4340 驱动，M2006 只计随动质量和惯量。外部传动比暂按 1∶1。4 mm 玻纤板、CNC 铝合金和打印件的质量仍需实测校准。这里只用模拟或导入数据，没有发送执行器指令的路径。估算结果不能用来判断实物承载上限。

[使用说明](使用说明.md) · [键鼠与模型库](键鼠与模型库.md) · [回到仓库首页](../README.md)
