# 机械臂客户端

在浏览器中查看六轴手柄的目标角、趋势和三维姿态。启动时使用模拟数据。切换到串口后，只有从设备收到的可用数据才会显示为实时值。

![六轴客户端的模拟界面](pages/asset/demo.png)

## Relay 0.17.0 离线工作台

[打开 Relay 目录与使用指南](relay/README.md) · [键鼠与模型库](relay/键鼠与模型库.md) · [六轴负载估算](relay/电机负载说明.md)

在 Windows 或 Mac 上克隆仓库或完整解压下载的 ZIP，双击 `relay/Relay.html` 即可预览。Relay 提供键鼠映射、URDF 和 STEP 模型库、动作回放及电机负载分析。它使用模拟或导入数据。需要串口连接时，请按下文启动原客户端。

## 本机启动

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

最后一条用于在 [本机预览静态演示](http://127.0.0.1:8000/demo/)。`pages/demo-shim.js` 只生成模拟数据，不访问本地硬件服务。`docs/` 由脚本按清单生成，修改前端后请重新生成并检查差异。[线上演示](https://richardxrz.github.io/arm-controller/demo/) 由主分支的 Pages 工作流发布，开发分支与线上版本可能不同。

在 Windows 下制作免安装目录，先在打包用的 Python 环境安装 `pyinstaller` 和 `pyserial`，再运行 `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts-win\build-app.ps1`。成品在 `dist\ArmClient`，请保留整个目录。可用 `-Python` 指定解释器，`-Dist` 指定新的输出目录。

| 文件 | 用途 |
| --- | --- |
| `client_web/host.py` | 串口收帧、模拟、HTTP 和 SSE |
| `client_web/local_service.py`、`scripts-win/manage_web.py` | 本机端口、实例核验和退出 |
| `client_web/ui/` | 六轴界面、三维简模和镜头控制 |
| `tests/` | 内存串口、帧解析、异常输入和本地服务回归 |
| `pages/lib/` | 本地 JS 依赖和许可文本 |

three.js r128 及配套加载器采用 [MIT 许可](pages/lib/LICENSE-three.txt)。URDFLoader 随附 [Apache 2.0 许可](pages/lib/LICENSE-urdf-loader.txt)。
