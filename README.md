# Relay 0.29.0 · 六轴机械臂工作台

**[打开在线工作台](https://richardxrz.github.io/arm-controller/relay/)**　·　[个人布局](https://richardxrz.github.io/arm-controller/relay/#layout)　·　[工程交接](https://richardxrz.github.io/arm-controller/relay/#share)　·　[设备与来源](https://richardxrz.github.io/arm-controller/relay/#devices)　·　[Ubuntu 试用](relay/Ubuntu%20试用.md)　·　[核对版本](https://richardxrz.github.io/arm-controller/relay/#versions)

Windows、macOS 和 Linux 可以使用同一版网页。内置示例无需连接设备。桌面试用包与正式下载分开标注。

[![Relay 0.29.0 工作台、六轴预览与实时波形](pages/asset/relay-0.29.0.jpg)](https://richardxrz.github.io/arm-controller/relay/)

## 从哪里开始

**先选一种工作方式。** 打开[工作台布局](https://richardxrz.github.io/arm-controller/relay/#layout)，选择常用面板、位置和大小，点「保存预览」。可保留 8 套个人布局。点「应用布局」后，队友从工程中能看到这套排列，个人布局名称留在你的电脑上。[使用说明](relay/使用说明.md#个人布局) · [界面示例](relay/检查图/个人布局.jpg) · [验证记录](relay/验证/工作台布局0.29.md)

**Linux 试用**　[Ubuntu 22.04 与 24.04 下载、校验及安装](relay/Ubuntu%20试用.md)　·　[后续构建记录](https://github.com/Richardxrz/arm-controller/actions/workflows/relay-ubuntu.yml)

两个 amd64 包均已在对应系统完成安装与虚拟桌面启动验证。登录 GitHub 后可下载通过验证的试用包，有效期 7 天。其他架构可先打开网页。

**保留常用排列和待导入的数据。** [输入映射](https://richardxrz.github.io/arm-controller/relay/#mapping)可在本机记住最近 24 份方案的节点位置。[设备与来源](https://richardxrz.github.io/arm-controller/relay/#devices)会显示快照余量。达到 8 份或总计 30 万点时，可原地管理记录并继续加入当前预览。

**分享工程前，先看会带走什么。** 从[合成示例](https://richardxrz.github.io/arm-controller/relay/#share)开始。另存副本会替换虚拟来源名、片段名和显示日期，清空当前与历史依据说明。时间、节点编号、配置和数值仍然保留。可按组比较两份工程的参数来源。[分享说明](relay/使用说明.md#分享前检查) · [截图](relay/检查图/分享前检查.jpg) · [验证记录](relay/验证/工程分享0.28.md)

**把观察方法交给队友。** 打开[扩展中心](https://richardxrz.github.io/arm-controller/relay/#extensions)，点「复制编辑」，选择温度最大值，预览会显示 25.44 °C。可导出 .relayext 供队友复用，不会带上本机读数。模板只保留在当前页面。[试用说明](relay/使用说明.md#扩展中心) · [卡片示例](relay/检查图/扩展中心.jpg) · [验证记录](relay/验证/扩展中心0.27.md)

**不接设备，试录几秒。** 打开[视频观察](https://richardxrz.github.io/arm-controller/relay/#video)，点「体验合成画面」→「录制短片」→「结束并回看」。视频静音、单独下载，不写进工程。摄像头需手动点击并授权。[使用说明](relay/使用说明.md#视频观察) · [界面截图](relay/检查图/视频观察.jpg) · [验证记录](relay/验证/视频观察0.26.md)

**在不同电脑间接着看。** 打开[四路合成示例](https://richardxrz.github.io/arm-controller/relay/#sync)，A 第 8 行为 20.75 °C，B 第 18 行为 20.50 °C。点「导出」将 .relaycoop 交给队友，对方选择「打开」后可从同一行继续。支持 2 至 4 份本地环境快照，遇到采样断点会暂停。[对时方法和示例文件](relay/使用说明.md#联合回放) · [检查图](relay/检查图/联合回放.jpg) · [验收记录](relay/验证/联合回放0.25.md)。

**与队友核对版本。** 在底栏点版本号，或从「工作台设置」进入[版本与更新](https://richardxrz.github.io/arm-controller/relay/#versions)。页面和正式下载分别列出。在线工作台可手动检查，启动检查默认关闭。离线工作台或 Qt 窗口可导入[官网版本清单](https://richardxrz.github.io/arm-controller/relay-versions.json)比对。文件只用于本地查看，不下载或安装程序。

**Mac 原生试用 0.24.0**　[Apple 芯片版](https://github.com/Richardxrz/arm-controller/actions/runs/53026929719/artifacts/18354943310) 和 [Intel 版](https://github.com/Richardxrz/arm-controller/actions/runs/52995985328/artifacts/18342697547)需登录 GitHub。北京时间 2027 年 1 月 8 日分别于 03:42 和 00:11 过期。使用临时签名，未公证。Apple 芯片托管机只验证了 CPU 绘制。详见[下载与核验](relay/验证/Mac原生复验0.24.md)。两包均早于联合回放，请用[网页](https://richardxrz.github.io/arm-controller/relay/#sync)打开 .relaycoop。

**定位异常。** 在「设备中心」打开「采集诊断」。 按 Ctrl + K 或 ⌘ K 搜索 relayio 也能打开。先试[合成环境读数](https://richardxrz.github.io/arm-controller/relay/#diagnostics)，检查重复时刻、时间倒序、长间隔和序号跳过。每份快照独立预览，确认后才加入本页。快照未随工程保存，刷新前请导出。读数与时序可能敏感，详见[交接说明](relay/使用说明.md#查找采样异常并交接读数)。

| 任务 | 操作 |
| --- | --- |
| [分享前检查](https://richardxrz.github.io/arm-controller/relay/#share) | 检查当前工程或预览中的保存点。先核对要隐藏的文字，再另存副本交给队友。 |
| [扩展中心](https://richardxrz.github.io/arm-controller/relay/#extensions) | 用 1 到 6 张卡片观察温度、湿度和光照。可导入模板预览、停用、撤销与重做。只接受固定格式的显示配置。 |
| [视频观察](https://richardxrz.github.io/arm-controller/relay/#video) | 预览合成画面，打开本地 WebM 或 MP4。在支持的浏览器中录制约一分钟以内的无声短片，最大 32 MiB。 |
| [联合回放](https://richardxrz.github.io/arm-controller/relay/#sync) | 用共同事件对齐温度、湿度、光照。记录分段检查，最多 30 万条。分享前先预览，临时对时结果需另存 .relaycoop。 |
| [核对版本与交接](https://richardxrz.github.io/arm-controller/relay/#versions) | 查看当前版本、网页及正式版，复制交接信息，或导出清单发给队友。详细操作见[版本说明](relay/使用说明.md#交接前核对版本) |
| [定位采样异常](https://richardxrz.github.io/arm-controller/relay/#diagnostics) | 点击示例第 114 行，检查 720 ms 间隔。切换通道或用方向键逐条核对。可导出 .relayio 与队友交换只读记录 |
| [查看设备与来源](https://richardxrz.github.io/arm-controller/relay/#devices) | 选择键鼠或虚拟设备，或点「串口示例」。拖动历史位置查看样本，在「来源对照」手填时间偏移 |
| [编辑输入映射](https://richardxrz.github.io/arm-controller/relay/#mapping) | 从输入端拖线到另一路转换节点。共用、交换、撤销和导入均先写到草稿，按「应用映射」生效 |
| [自定工作台](https://richardxrz.github.io/arm-controller/relay/#layout) | 从五个预设开始，调整面板显隐与大小。工作台右侧「显示模式」提供写实、工程、透视和线框 |
| [录制与回放](https://richardxrz.github.io/arm-controller/relay/#replay) | 停止录制后在「完整片段」定位到事件，检查当时的映射、来源与参数。单段交接使用 `.relayclip` |
| [导出工程](https://richardxrz.github.io/arm-controller/relay/#project) | Ctrl + S 或 ⌘ S 打开「项目与存档」。`.relay` v2 保留录制、配置、布局、视角和参数依据。旧版用户请选择「导出兼容版」 |
| [管理外部模型](https://richardxrz.github.io/arm-controller/relay/#library) | 搜索与收藏，查看 URDF 依赖。STEP 支持取消，并按原文件内容复用本机显示网格 |

在「数据回放」直接点「导出片段」可保留已有中断和历史。完整片段包含名称与说明。要隐藏这些文字，请另存分享工程。版本对照出现差异时可直接备份工程。

**交接演练**　打开[合成工程预览](https://richardxrz.github.io/arm-controller/relay/#handoff)，可以先导出预览副本。确认切换后，点「完整片段」里的第 61 帧。切换两版配置观察依据变化，或导出片段给另一人复核。七列 CSV 不保存中断点，不能单靠 CSV 重现这次切换。

工作台的模拟输入、外设观察和离线日志各自独立。真实手柄与串口要由用户主动开始读取。分享前请检查自定义名称和备注。外部模型、原始输入日志及本机方案库需单独保管。

[完整操作说明](relay/使用说明.md) · [手柄示例](https://richardxrz.github.io/arm-controller/relay/#gamepad-demo) · [控制器示例](https://richardxrz.github.io/arm-controller/relay/#controller-demo) · [日志示例](https://richardxrz.github.io/arm-controller/relay/#logs-demo) · [输入样本](relay/输入示例) · [原版演示](https://richardxrz.github.io/arm-controller/demo/)

## 下载与打开

本次 0.29.0 首选网页版。仓库快照中也可直接打开 `relay/Relay.html`，请保留同目录的 `project` 文件夹。独立的 Windows 试用版没有替换 GitHub 上的正式安装包。

以下文件属于 **0.21.0**。与新版本协作时请从新版导出兼容工程，旧版本不能读取新版录制上下文。

| 适用场景 | 下载 | 使用方法 |
| --- | --- | --- |
| **Windows 10 / 11 x64** | **[下载安装程序](https://github.com/Richardxrz/arm-controller/releases/download/relay-v0.21.0/Relay-Setup-x64.exe)** | 运行安装向导，选择安装目录。完成后从开始菜单打开「Relay 机械臂工作台」 |
| Windows 免安装 | [便携 ZIP](https://github.com/Richardxrz/arm-controller/releases/download/relay-v0.21.0/Relay-Windows-x64.zip) | 完整解压后双击 `Windows/Relay.exe`，保留同目录的运行库 |
| macOS | [Mac 离线包](https://github.com/Richardxrz/arm-controller/releases/download/relay-v0.21.0/Relay-Mac.zip) | 解压后双击 `Relay.html`，用浏览器打开。另附 Qt 本机构建文件 |
| 只想下载一个小文件 | [单文件离线版](https://github.com/Richardxrz/arm-controller/releases/download/relay-v0.21.0/Relay-Offline.html) | 保存到电脑后用浏览器打开，已内置 STEP 解析器，可断网使用 |

0.21.0 安装程序仅为当前用户安装，可选择 D 盘。Windows 桌面文件未做代码签名，Mac 包采用浏览器入口，未附编译好的 .app，尚未在 macOS 实机验证。可对照 [SHA-256 校验值](https://github.com/Richardxrz/arm-controller/releases/download/relay-v0.21.0/SHA256SUMS.txt) 核验下载。浏览器或系统限制运行时，可使用[在线工作台](https://richardxrz.github.io/arm-controller/relay/)。

## 模型与回放

1. 在「模型库」选择「已挂载 5.0」。J4 为前臂双板间的纵向 4340，J5 为靠近 M2006 的横向 4340。可对照[腕部标记图](relay/检查图/腕部关节与打印接口.jpg)。
2. 点工作台右侧关节面板底部的载荷质量，查看顶部打印件、材质、质心和惯量。预览保留三种朝向。
3. 到「负载 → 负载分析 → 计算公式」逐轴查看扭矩，也可打开[空载与挂载对照](https://richardxrz.github.io/arm-controller/relay/compare/)。
4. 「输入映射 → 六轴键盘 → 应用映射」可试用键盘操作。按住 A 或 D，观察 J0 与曲线。

[使用说明](relay/使用说明.md) · [键鼠与模型库](relay/键鼠与模型库.md) · [负载公式](relay/负载公式与校核.md) · [校核结果](relay/验证/复核结果.md) · [源码与构建](relay/README.md#开发与复测)

工作台使用模拟或导入的数据，质量和力矩为未对实机标定的离线估算。仓库原有的六轴手柄串口协议仍由下方的原版客户端处理。

### 同步团队更新

开发者可在 [main 的 relay 目录](https://github.com/Richardxrz/arm-controller/tree/main/relay)查看工程，或下载[main 源码快照](https://github.com/Richardxrz/arm-controller/archive/refs/heads/main.zip)。已有仓库副本时先检查 `git status` 并保存本地改动，确认 `origin` 指向本仓库后执行以下命令。

```sh
git fetch origin
git switch main
git pull --ff-only origin main
```

## 本机启动

以下步骤用于原版串口客户端。它显示六轴手柄的目标角、趋势和三维姿态，启动时使用模拟数据。切换到串口后，只有从设备收到的可用数据才会显示为实时值。

<details>
<summary>查看原版串口客户端界面</summary>

![原版客户端的模拟界面](pages/asset/demo.png)

</details>

需要 Python 3.10 或更新版本。模拟、单元测试和三维预览均可离线运行。连接串口另需在启动器使用的 Python 里安装 `pyserial`。

**Windows** 双击 `scripts-win\启动客户端.bat`。用同一目录的 `关闭客户端.bat` 结束服务。也可以在仓库根目录运行下面的命令。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts-win\start-web.ps1 -NoBrowser
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts-win\start-web.ps1 -Status
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts-win\start-web.ps1 -Stop
```

**macOS** 双击 `运行自检.command` 检查网页和串口环境，再双击 `启动客户端.command`。需要关闭后台时双击 `关闭客户端.command`。[Mac 使用说明](scripts-mac/使用说明.md) 中列出了标准库模拟、串口依赖和常用 Python 路径。

**macOS 和 Linux 终端** 使用 `sh ./start_web.sh`。加上 `--check` 执行自检，`--status` 显示地址，`--stop` 关闭后台。可用 `PYTHON` 指定解释器。

服务仅监听 `127.0.0.1`。默认尝试 8765、18765，再由系统分配空闲端口。重复启动会打开当前目录的同一实例。`run/web.log` 记录启动信息。`run/` 含本地实例凭据，请勿分享。

## 界面和设备

- 模拟模式下可暂停、恢复、重新同步和修改标定。修改仅在当前模拟会话有效。三维简模由 40 个部件组成，转轴、中心和方向为近似值，不能用于判定真实行程或干涉。
- 只找到一个桥候选时会预选该端口，仍需手动连接。串口默认只读。设备名称和 VID/PID 只提供线索。收到有效数据后核对帧率、帧龄、序号缺口与各轴状态。未知的链路显示灰色，超时轴的模型保持最后姿态。
- 上行目标与电机反馈分开计时。有效角度帧中断 500 ms 后锁定下发。无效轴隐藏数值。串口接收速率与网页刷新率分别统计。
- 模拟急停、停止网页服务或关闭浏览器都不能保证设备停止。参数命令没有逐条回执，串口写入成功不能证明固件已执行。详见[链路说明](client_web/README_START.md)。

## 制作离线演示和 Mac 包

在仓库根目录运行以下命令。生成器只用 Python 标准库。

```sh
python3 tools/build_offline.py
python3 tools/package_mac.py
```

- `dist/离线演示.html` 可直接双击。界面、40 个简模部件和脚本都在文件里，断网可用，仅演示合成数据。
- `dist/ArmClient-Mac.zip` 同时包含演示文件和支持串口的 Python 客户端。保留整个目录解压使用。默认不收录本机标定或运行状态。若要附带离线串口库，可在打包命令后添加 `--wheel` 和官方 `pyserial-3.5-py2.py3-none-any.whl` 文件路径。打包脚本会校验 SHA-256。已有同名 ZIP 时请另选输出路径。
- 这两个生成器也可以在 Windows 用 `python` 运行。Mac 包保留可执行位及 LF 换行。脚本需要电脑上已有 Python 3.10+。打包后的程序未在实机 macOS 上验收。

## 开发与测试

```powershell
python -m unittest discover -s tests -v
python tools/build_pages.py
python -m http.server 8000 --bind 127.0.0.1 --directory docs
```

最后一条启动[本机预览](http://127.0.0.1:8000/)，可分别打开 [Relay](http://127.0.0.1:8000/relay/)、[负载对照](http://127.0.0.1:8000/relay/compare/) 和[原版演示](http://127.0.0.1:8000/demo/)。`pages/demo-shim.js` 为原版演示生成模拟数据，不访问本地硬件服务。

[线上首页](https://richardxrz.github.io/arm-controller/) 由 `main` 的 Pages 工作流发布。修改 `pages/index.html`、原版前端或 Relay 预构建文件后，重新运行 `tools/build_pages.py` 并核对 `docs/` 的差异。生成器仅收录演示清单中的文件。

在 Windows 下制作免安装目录，先在打包用的 Python 环境安装 `pyinstaller` 和 `pyserial`，再运行 `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts-win\build-app.ps1`。成品在 `dist\ArmClient`，请保留整个目录。可用 `-Python` 指定解释器，`-Dist` 指定新的输出目录。

| 文件 | 用途 |
| --- | --- |
| `relay/` | Relay 工作台、Qt 桌面端、机械臂模型、负载分析和复测工具 |
| `client_web/host.py` | 串口收帧、模拟、HTTP 和 SSE |
| `client_web/local_service.py`、`scripts-win/manage_web.py` | 本机端口、实例核验和退出 |
| `client_web/ui/` | 六轴界面、三维简模和镜头控制 |
| `tests/` | 内存串口、帧解析、异常输入和本地服务回归 |
| `pages/lib/` | 本地 JS 依赖和许可文本 |

three.js r128 及配套加载器采用 [MIT 许可](pages/lib/LICENSE-three.txt)。URDFLoader 随附 [Apache 2.0 许可](pages/lib/LICENSE-urdf-loader.txt)。
