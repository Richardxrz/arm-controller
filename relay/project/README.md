# Relay 0.29.0 · I/O 控制终端

Ubuntu 22.04 与 24.04 的 amd64 构建、验证和安装步骤见[Linux 试用说明](https://github.com/Richardxrz/arm-controller/blob/main/relay/Ubuntu%20试用.md)。两个系统使用不同的安装包。

以下命令均从源码包的 `project` 目录执行。关于带载模型的构建与复测，请参阅[更新工程数据](tools/负载构建.md)与[复测步骤](../lab/复测.md)。

工作台用虚拟控制器、两种虚拟板卡和窗口键鼠验证输入、映射、关节显示与回放。独立的「输入观察」可读游戏手柄状态、带时间戳的串口文本和日志文件。观察值不进入模拟映射，程序没有向执行器发指令的路径。

## 0.24 版本核对与桌面交付

- 网页和离线构建在 head 写入当前版本。构建时同时检查 package、锁文件与 TypeScript。桌面构建拒绝嵌入过期页面。网页版本和正式下载分别记录在 `app/relay-versions.json`，更新发布页时需核对两者。
- [版本面板](https://richardxrz.github.io/arm-controller/relay/#versions)从工作台设置、底部版本号或全局搜索进入。只有官网可选启动时检查。Qt 仅提供运行环境摘要，没有开放远程网页或下载权限。
- [桌面交付复核](../验证/桌面交付0.24.md)覆盖本机复测与 GitHub 手动构建。Windows 试用版按主次版本隔离。Mac 支持 `sh tools/build-macos.sh "$QTDIR" --dmg`，先阅读[构建步骤](../Mac%20构建.md)。
- [采集诊断复核](../验证/采集诊断0.23.md)及更早记录按各自的受测版本保留。

## 0.23 只读采集与交接

- 网页入口为 #diagnostics。设备中心、输入观察和搜索可直接打开。内置异常示例只在内存中生成 CSV，不查找实体设备。
- 接收端以非空数据块计数。Qt 提供观察时长、字节数、首次收到数据的时间、等待时间和可观测缓冲水位。网页无法取得的字段留空。观察数据不接入映射。
- 以原始记录顺序分析时间、序号与连续片段。快照交接使用 .relayio v1，Worker 只解析本地数据，取消时丢弃结果。Qt 保存前再校验字节数、字段与数值范围。
- [读数示例](../输入示例/环境监测.relayio)与[采集诊断验证](../验证/采集诊断0.23.md)包含浏览器交叉复测方式。

## 0.22 工作平台

- 离线包用 `npm run build` 构建。在线资源用 `npm run build:web`，模型流按原始字节还原，输入观察、诊断和主题等面板按需加载。网页构建测试执行 `node --test web/check.mjs`。
- `io/SourceCenter.tsx` 统一展示模拟输入、窗口输入和用户主动加入的快照。`io/comparison.ts` 按首帧与手填偏移比较两条曲线，区分时钟域、重复时刻和缺失样本。
- `RouteCanvas.tsx`、`RouteEdit.ts` 和 `RouteFiles.tsx` 管理草稿连线、撤销、重做与方案文件。工作台布局在 `WorkspaceLayout.tsx`，相机与参数依据见 `workspaceState.ts`。
- `captureContext.ts` 对每段记录保留设置版本与事件。`project.ts` 读取工程 v1/v2、完整片段 v1，`native/exchange.hpp` 在 Qt 写文件前检查封装、帧、切点与映射结构。二者不接受文件指定的外部资源。
- 录制期间，`mac/recovery.ts` 以每段独立键将最近片段写入本机，成功存档后再清理。`mac/storage.ts` 只向同源窗口通知目录变化，不广播工程文件或按键。
- `library/stepCache.ts` 校验本机内容、尺寸与索引后才复用网格。工作台的工程、透视及线框显示均不改动装配文件。
- 在仓库根目录执行 `python tools/build_pages.py --refresh-relay` 只更新已列明的资源。先按上面的顺序构建两个前端，核对快照与清单，再用 `python -m unittest tests.test_pages` 验证。浏览器验收命令见[工作平台复核](../验证/工作平台0.22.md)。

## 基础模块

- `app/src/controller/` 负责接收传感器文本、拆分字节流、标记重复时间与跳号、导出有效帧。浏览器通过 Web Serial 获取手动选择的端口，桌面版经 `native/port_observer.h` 以只读方式打开端口。桌面保存前使用 `native/controller_csv.hpp` 再验一次内容与上限。协议与例子见[操作说明](../使用说明.md)。
- `app/src/io/logWide.ts` 负责 CSV、TSV 的列匹配和时间换算。按文件、来源与时钟分组，先用整数纳秒求相对差，再转换到显示单位。
- `app/src/input/` 只在前台主动观察手柄，使用单调时间标记本次读取。导出为长表 CSV。在 Qt 端经过 `native/input_csv.hpp` 的数值、通道和时间边界检查再使用 QSaveFile 保存。
- `app/src/io/` 分文件、来源、时钟和通道分析 CSV，`measure.ts` 对工作台的固定频率模拟信号单独检查。手柄与文件读取均不能写入模拟映射。
- `RouteWorkspace.tsx`、`RouteGraph.tsx`、`RouteMap.ts` 显示已应用映射和草稿、定位编辑并提示冲突。`app/src/replay/` 以实际帧时间复核 A/B 选段，导出时保持原始片段不变。
- 旧版 .relay 格式为 v1，新版默认为 v2。恢复前可对比工作区和记录，保留本机副本。输入日志、控制器及手柄缓存和 A/B 标记不进入项目文件。

- 外观参数在 `app/src/appearance.ts`，控制层、面板和主题库在 `app/src/mac/`，透明度与交互高光不改变机械模型。
- `app/src/telemetry.ts` 提供只读通道快照，`MappingStore.ts` 管理本机命名方案。输入源仍使用原来的虚拟信号和本窗口键鼠。
- `app/src/project.ts` 定义项目格式。每帧依次存放时间、六轴角度和 0 或 1 的不连续点标记。原始精度由 JSON 数值保留。桌面端使用固定 .relay 后缀和 QSaveFile 提交文件。
- 在 `app/src/mac/storage.ts` 中，目录与正文通过同一 IndexedDB 事务写入，原有工作区轮换保存最近 3 份，另一个数据库 relay.keep.v1 保存 5 个命名副本。需要转移数据时请导出项目。
- Windows 自检通过实际界面触发项目导出，在测试目录写入 `project-qa.json`，验证格式与行数、本机保存点事务、合成手柄的 Qt 导出、内存端口的分块读取和日志导入。不会枚举硬件或打开系统保存框。

## 快速预览

直接打开 `app/dist/index.html`。请保留同目录的 `Relay-CAD.js`，仅导入 STEP 时需要它。浏览器使用 TypeScript 模拟源。Windows 桌面版和从源码构建的 Mac 桌面版使用 Qt 6 + C++ 模拟源，界面相同。

体验输入映射时，将 J2 的输入设备设为本机键盘，输入通道选择 S / W，再应用映射。回到工作台，按住 W 或 S 会显示不同方向的角度，松开回到 0°。再次进入输入映射，先点恢复默认，再应用映射。手动拖过滑杆的关节需恢复跟随后才受输入源控制。

## 本版变化

0.18.0 以 STEP 上部的三辐打印件为默认末端参考。腕部重新分组。J4 对应前臂双板内的纵向 4340，J5 对应末端横向 4340。原 M2006 仅作 J5 的随动件。工作台将 117 个原实体分为 41 组，另加 5 台电机与 18 组外载。桌面和浏览器加载同一份 C++ WebAssembly，命令行工具 RelayLoad 使用同源原生内核。

[六轴公式](../负载公式与校核.md)逐项解释重力矩、平动、角加速、陀螺和可选的 J2 等效惯量。软件把两项 IM6014 峰值和未知的持续额定值分开。可在末端载荷页保存 v2 参数，支持迁移旧 v1 质心。

源码包顶层的「负载示例/六轴负载对照.html」可直接比较两套参数与同一条动作。详见同层「电机负载说明.md」。重建路径、模型边界、独立核算和命令行接口见 project/tools/负载构建.md。

## 已有交互

输入映射增加六轴键盘和键鼠联控预设、单键和双键录入、连续调节、直接映射、保存与读取方案。模型库支持原始模型、URDF、STL 和 STEP 预览。具体试用方法请看包内「键鼠与模型库.md」。库内关节独立于输入映射。

工作台和回放各自保存视角与缩放。镜头以方位和俯仰两个角度做缓入缓出，顶部分页按切换方向轻移并淡入。系统和应用的减少动效偏好均会生效。

工作台底部的圆球打开皮肤库。七种基础材质共用原装配。「樱铠」使用随动的独立展示外壳，打开电机检视会切回最近一次使用的基础材质。「工作台设置」可关闭樱花渐变。模型位姿、录制与质量估计和皮肤相互独立。详细说明见随包的使用说明与安装说明。

## 资源重建

在 app 安装锁定依赖后，`npm run build` 自动调用 cad.mjs 打包本地解析组件。装配页另用 `npm run assembly`。`studio.bin` 是内置反射环境。如需改灯光，可在 project 目录使用带有 Playwright 和 WebKit 的 Python 执行 `python tools/bake.py`，再构建两份页面。

## 工程结构

| 位置 | 职责 |
| --- | --- |
| `native/loads.hpp`、`load_wasm.cpp`、`load_cli.cpp` | 速度和加速度拟合、分项逆动力学、Wasm 与原生批处理入口 |
| `native/trace_csv.hpp`、`rig.hpp` | 动作校验与默认六段刚体参数 |
| `app/src/loadRig.ts`、`loads.ts`、`LoadPanel.tsx` | 质量合并、估算、导出、动作峰值与姿态对比 |
| `assets/mass-groups.json`、`app/src/partData.ts` | 117 个实体的质量分组、局部重心与惯量 |
| `app/src/tool.ts`、`toolParts.ts`、`geometry.ts` | 组件材料、质量张量、关节坐标与统一预览变换 |
| `app/src/breakdown.ts`、`Formula.tsx`、`ToolPane.tsx`、`MountPreview.tsx` | 负载明细、接口三视图与参数编辑 |
| `tools/export_loads.mjs`、`tools/loaded_urdf.py` | 可审计的六轴报告与 URDF 输出 |
| `tools/compare`、`tools/compare_loads.mjs` | 共用计算模块的离线双方案对照工具 |
| `native/signal.hpp` | 可移植的 C++ 模拟波形和采样时钟。十路板卡模拟量按 100 Hz 生成 |
| `native/stream.h` | Qt 工作线程批量推送、界面桥接与 CSV 保存对话框 |
| `native/main.cpp` | 桌面窗口、资源白名单、本地存储与内存缓存、原生回归检查 |
| `app/src/library/` | URDF 连杆与关节、STEP 工作线程、STL、本机存储、独立检视 |
| `app/src/bindings.ts`、`Controls.tsx` | 自定义键对、按住调节、鼠标通道与方案管理 |
| `app/src/bridge.ts` | QWebChannel 接入与离线 HTML 模式 |
| `app/src/signal.ts` | 输入通道定义、映射、角度限制和 CSV 解析 |
| `app/src/engine.ts` | 窗口键鼠状态、用户接管、采集缓存、录制片段、日志和界面选项 |
| `app/src/Workbench.tsx`、`Pages.tsx` | 工作台、设备、映射、回放与设置 |
| `app/src/model.ts`、`world.ts`、`software.ts` | 模型装配、三维交互与无 WebGL 2 时的 CPU 渲染 |
| `app/src/Chart.tsx` | 波形、指定时间范围、读数和暂停 |
| `assets/preview` | arm2 预览 URDF 和已重分腕部归属的七个网格 |
| `app/src/motors.ts`、`app/assembly/` | 电机目录、模型装配、单独的装配检视与质量计算 |
| `native/drive_mass.hpp`、`drive_catalogue.hpp` | C++ 电机群质量、质心和惯量计算及生成的安装数据 |
| `tools` | Windows 和 Mac 构建脚本、示例动作、模型与字体处理工具 |
| `notices` | 第三方依赖、字体许可及 Qt 来源说明 |

## 生成下载包

完整构建后可从同一套预构建资源生成安装向导、免安装包、Mac 包和内置 STEP 解析器的独立网页。请参阅[发布说明](tools/发布说明.md)。

## 构建 Qt 桌面程序

已附上完整的 `app/dist/index.html`，只编译桌面端时无需运行 npm。使用 CMake 3.22 或更高版本和 C++20。当前 Windows 版验证环境为 Qt 6.10.3 MSVC 2022 x64 套件、MSVC 14.51、Ninja 和 CMake 3.31。Qt 至少需要 Widgets、WebEngineWidgets、WebChannel 及其依赖，含 Qt Quick、Positioning。可选的 Qt Serial Port 模块启用桌面端串口接收。模块装在另一处时，Windows 脚本可用 `-SerialPrefix` 指向同版本、同编译器的模块前缀目录。

### macOS

先在 Mac 上准备 Xcode 命令行开发工具、CMake 和匹配本机架构的 Qt 6 macOS 套件。用终端进入本目录，按实际 Qt 安装路径修改最后一个参数。

```sh
sh tools/build-macos.sh "$HOME/Qt/6.10.3/macos"
```

产物通常是 `build-macos/Relay.app`，多配置生成器也可能在 `build-macos/Release/Relay.app`。脚本用 `macdeployqt` 收集运行库并进行本机临时签名。向其他电脑分发前，由维护者在目标 Mac 上复核 QtWebEngineProcess、签名与启动流程。本次未在 Mac 上编译、签名、公证或启动原生版本。

如只需预览，将 Mac 包整体解压，用浏览器打开 `Relay.html`，同层的 `Relay-CAD.js` 用于导入 STEP。网页通过了 Windows 环境的 Edge 与 Playwright WebKit 离线检查，Mac 实机仍需复核。

参考 [Qt 官方 macOS 部署说明](https://doc.qt.io/qt-6/macos-deployment.html) 和 [Qt WebEngine 部署说明](https://doc.qt.io/qt-6/qtwebengine-deploying.html)。

### Windows

在 VS x64 开发者 PowerShell 中进入源码根目录，按实际安装路径调用下列命令。

```powershell
.\tools\build-windows.ps1 -QtPrefix 'C:\Qt\6.10.3\msvc2022_64'
```

构建结果位于 `build-windows/portable`。将整个文件夹一起保留。若要对发布目录做自检，在空的测试目录中启动 `Relay.exe --verify`。它会截取本程序自己的工作台，写入当前目录的 `relay-qa.png` 与 `relay-qa.json`，再检查 J2 手动录制与回放，导入示例 STEP，将观察值与截图写入 cad-qa.json、cad-qa.png。另在 1.5 秒处读取六轴负载并核对 IM6014、导出内容与参数格式，写入 loads-qa.json 和 loads-qa.png，再打开项目面板检查导出并写入 project-qa.json。成功退出码为 0。正常启动时不执行上述自检。

## 前端开发

使用 Node.js 24 和 npm，在 `app` 下运行以下命令。首轮安装需要获取锁定的依赖。

```sh
npm ci
npm test
npm run build
npm run assembly
npm run dev
```

`npm run build` 会进行 TypeScript 检查并生成单文件 HTML。`npm run assembly` 生成独立的 `app/assembly/dist/index.html`。修改前端后再构建桌面端，以便 Qt 重新嵌入页面。

### 可选资源更新

源包已附处理后的资源。需要更换资源时，在工程根目录操作。

- `python tools/prepare_model.py assets/preview/meshes` 需要 NumPy。再用 C++17 或更新的编译器生成 `tools/finish_mesh.cpp` 对应的可执行文件，运行 `finish_mesh model-intermediate.bin app/src/robot.bin`。现有打包器针对这组七个网格和当前配色。替换不同机构时同时核对坐标、单位、转轴和材质分组。
- `python tools/typeface.py` 需要 fonttools、brotli 和已安装的 npm 依赖。修改中文文案后可重建字形子集。
- `node tools/brand.mjs` 生成启动图标。
- `node --experimental-strip-types tools/example.mjs Relay-demo.csv` 可重建 16 秒模拟片段。

### 独立核对 C++ 采样

```sh
cmake -S . -B build-core -DRELAY_CORE_ONLY=ON
cmake --build build-core --config Release
ctest --test-dir build-core -C Release --output-on-failure
```

### 电机模型与离线质量估计

从工程根目录执行以下命令。Node 依赖与前端相同。更换安装位置之后重新生成数据头并编译 C++，在上一级目录按 lab/复测.md 核对预览 URDF 与负载报告。

```sh
python tools/export_physics.py motor-export
python tools/drive_header.py motor-export/drives.json native/drive_catalogue.hpp
python tools/typeface.py --assembly
```

RelayMass 从标准输入读取六轴 CSV，带 --four 时计算用户指定的四台电机，省略时包含交接资料中的 J1。位姿和惯量都用 SI 单位。整机连杆、线束、工具、驱动动态和碰撞模型不在计算范围内。

## 当前边界

- 六轴负载仅适用内置 arm2，导入的外部模型不自动套用本机参数。结果只用于动作与假设比较，未用实体标定。不确定的材料、J5 外传动比、达妙具体后缀均需复核。
- 采样时钟使用单调时间，目标 100 Hz，桌面端每约 30 ms 合并发送一批。状态栏显示最近一次实测采样速率，界面刷新和后台节流会使读数浮动。启动时波形由同一函数补出模拟历史。
- 既有 UTF-8 CSV 导出只包含相对时间和六轴角度，列名为 `time_s,J0_deg,J1_deg,J2_deg,J3_deg,J4_deg,J5_deg`。一个片段 2 至 12001 帧，从 0 秒开始递增，最多 120 秒，预览角度限制为 ±90°。一次会话最多保留 12 个自录或导入片段，另有内置示例。导入仅影响回放。
- 手动关节优先于映射。停用输入源后，对应的跟随关节使用预览基准角。键盘支持内置键对与自定义按键，鼠标支持窗口内的位置、按键和滚轮。没有系统级钩子。
- 机型和传输方式均为演示标签。J5 坐标为模型基坐标系内的关节原点，单位为毫米，未做实机工具中心标定。没有实物运动学验证、执行器控制、安全互锁、相机输入和多机同步。
- 扩展新设备时建议将现场适配器留在原生层，另设带时间戳和设备状态的信号接口。当前按键映射、录制和预览限幅由 TypeScript 完成，不能据此判断真实控制性能。

## 界面与项目文件回归

在已安装 Python Playwright、Edge 和 WebKit 的环境中，进入 project 目录后运行下面的命令。测试会在独立的离线上下文中录制模拟数据和下载临时 .relay 文件。输出目录请放在仓库外。

```sh
python ../lab/interface19.py --engine edge --out ../../../relay-check --gallery
python ../lab/interface19.py --engine webkit --out ../../../relay-check
```

旧版 0.21.0 的专项交互脚本用于对应版本的回归。以下命令使用 WebKit，可将 `webkit` 替换为 `edge` 运行另一套浏览器测试。所有测试都使用合成输入和临时浏览器环境。

```sh
python ../lab/controller21.py --engine webkit --page app/dist/index.html --out ../../../relay-check/controller
python ../lab/pad21.py --engine webkit --page app/dist/index.html --out ../../../relay-check/pad
python ../lab/logs21.py --engine webkit --page app/dist/index.html --out ../../../relay-check/logs
python ../lab/continuous21.py --engine webkit --page app/dist/index.html --out ../../../relay-check/continuous
node --experimental-strip-types ../lab/controller21-check.mjs ../../../relay-check/synthetic
python ../lab/interface20.py --engine webkit --feature input --page app/dist/index.html --out ../../../relay-check/input
python ../lab/interface20.py --engine webkit --feature projects --page app/dist/index.html --out ../../../relay-check/projects
python ../lab/routes20.py --engine webkit --page app/dist/index.html --out ../../../relay-check/routes
python ../lab/replay20.py --engine webkit --page app/dist/index.html --out ../../../relay-check/replay
```

在 interface19.py 中可用 `--page` 指定已打包的单文件或解压后的 Relay.html，默认指向 app/dist/index.html。在 Mac 上可把 edge 改为 chromium。各引擎只比较本地离线行为，不代替真实触控板和实际硬件验证。

## 合成输入专项复核

在 `project` 下使用 Node 24 和已安装的前端依赖。第一项用合成流检查时序、异常行与 .relay 记录，并将内存手柄的满通道缓存送入日志分析器。第二项使用具有 Edge、WebKit 的 Python Playwright 环境检查读取间隔和绘制间隔。性能数据取决于本机和图形环境，不能代替手柄或执行器实测。

```sh
node --experimental-strip-types ../lab/input20.mjs ../../../relay-check/timing
python ../lab/pad_speed.py app/dist/index.html ../../../relay-check/polling normal sweep
```
