# Relay 0.21.0 · 六轴机械臂工作台

**[下载 Windows 安装包](https://github.com/Richardxrz/arm-controller/releases/latest/download/Relay-Setup-x64.exe)**　·　**[在线打开工作台](https://richardxrz.github.io/arm-controller/relay/)**　·　[0.21.0 发布说明](https://github.com/Richardxrz/arm-controller/releases/tag/relay-v0.21.0)　·　[原版演示](https://richardxrz.github.io/arm-controller/demo/)

使用键盘和鼠标预览六轴模型，导入 URDF、STL 或 STEP，复核录制和负载。在「设备中心 → 输入观察」还能单独查看游戏手柄、自定义控制器和多台设备的记录。无需连接硬件即可试用示例。

[![Relay 0.21.0 工作台、六轴模型与实时波形](pages/asset/relay-0.21.0.jpg)](https://richardxrz.github.io/arm-controller/relay/)

## 下载与打开

选择一个包即可使用，无需另装开发工具。

| 适用场景 | 下载 | 使用方法 |
| --- | --- | --- |
| **Windows 10 / 11 x64** | **[下载安装程序](https://github.com/Richardxrz/arm-controller/releases/latest/download/Relay-Setup-x64.exe)** | 运行安装向导，选择安装目录。完成后从开始菜单打开「Relay 机械臂工作台」 |
| Windows 免安装 | [便携 ZIP](https://github.com/Richardxrz/arm-controller/releases/latest/download/Relay-Windows-x64.zip) | 完整解压后双击 `Windows/Relay.exe`，保留同目录的运行库 |
| macOS | [Mac 离线包](https://github.com/Richardxrz/arm-controller/releases/latest/download/Relay-Mac.zip) | 解压后双击 `Relay.html`，用浏览器打开。另附 Qt 本机构建文件 |
| 只想下载一个小文件 | [单文件离线版](https://github.com/Richardxrz/arm-controller/releases/latest/download/Relay-Offline.html) | 保存到电脑后用浏览器打开，已内置 STEP 解析器，可断网使用 |

本版安装程序仅为当前用户安装，可选择 D 盘。Windows 桌面文件未做代码签名，Mac 包采用浏览器入口，未附编译好的 .app，尚未在 macOS 实机验证。可对照 [SHA-256 校验值](https://github.com/Richardxrz/arm-controller/releases/latest/download/SHA256SUMS.txt) 核验下载。浏览器或系统限制运行时，可使用[在线工作台](https://richardxrz.github.io/arm-controller/relay/)。

## 新版体验

| 想试什么 | 从这里开始 |
| --- | --- |
| 看控制器曲线 | 按 Ctrl + K 或 ⌘ K 搜索「自定义控制器」，点「查看示例」。切换温度、湿度、光照，展开异常记录 |
| 体验游戏手柄 | 在「手柄观察 → 体验示例」拖动摇杆，试试压力值、按键和死区 |
| 打开自己的表格 | 到「数据日志 → 匹配列」，选择 CSV 或 TSV。按来源和时钟单独查看曲线，可对照原始行号与时间 |
| 保存与回放 | 用 Ctrl + S 或 ⌘ S 打开项目面板，创建保存点或导出 `.relay`。在回放里标记选段、逐帧查看 |
| 查看输入去向 | 「输入映射 → 连接图」可以对照生效设置和草稿。主题库可调整颜色、材质和小组件的玻璃效果 |

真实手柄和串口需主动开始读取。自定义控制器接收带时间戳的 ASCII CSV，支持最多 16 个测量通道。浏览器缺少相应接口时，可使用粘贴数据或离线分析。输入观察不向执行器发送指令，临时记录不会随项目保存，请另行导出 CSV。

[操作说明与格式](relay/使用说明.md) · [输入示例](relay/输入示例) · [本版验证记录](relay/验证/控制器与日志复核.md) · [上一公开版 0.18.0](https://github.com/Richardxrz/arm-controller/releases/tag/relay-v0.18.0)

## 模型与回放

1. 在「模型库」选择「已挂载 5.0」。J4 为前臂双板间的纵向 4340，J5 为靠近 M2006 的横向 4340。可对照[腕部标记图](relay/检查图/腕部关节与打印接口.jpg)。
2. 点工作台右侧关节面板底部的载荷质量，查看顶部打印件、材质、质心和惯量。预览保留三种朝向。
3. 到「负载 → 负载分析 → 计算公式」逐轴查看扭矩，也可打开[空载与挂载对照](https://richardxrz.github.io/arm-controller/relay/compare/)。
4. 「输入映射 → 六轴键盘 → 应用映射」可试用键盘操作。按住 A 或 D，观察 J0 与曲线。

[使用说明](relay/使用说明.md) · [键鼠与模型库](relay/键鼠与模型库.md) · [负载公式](relay/负载公式与校核.md) · [校核结果](relay/验证/复核结果.md) · [源码与构建](relay/README.md#开发与复测)

工作台使用模拟或导入的数据，质量和力矩为未对实机标定的离线估算。仓库原有的六轴手柄串口协议仍由下方的原版客户端处理。

### 同步团队更新

开发者可在 [main 的 relay 目录](https://github.com/Richardxrz/arm-controller/tree/main/relay)查看工程，或下载[本版固定源码](https://github.com/Richardxrz/arm-controller/archive/refs/tags/relay-v0.21.0.zip)。已有仓库副本时先检查 `git status` 并保存本地改动，确认 `origin` 指向本仓库后执行以下命令。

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
