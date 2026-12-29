# 机械臂客户端

在浏览器中查看六轴手柄的目标角、趋势和三维姿态。启动时使用模拟数据。切换到串口后，只有从设备收到的可用数据才会显示为实时值。

![六轴客户端的模拟界面](pages/asset/demo.png)

## 本机启动

需要 Python 3.10 或更新版本。模拟、单元测试和三维预览均可离线运行。连接串口另需在启动器使用的 Python 里安装 `pyserial`。

**Windows** 双击 `scripts-win\启动客户端.bat`。用同一目录的 `关闭客户端.bat` 结束服务。也可以在仓库根目录运行下面的命令。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts-win\start-web.ps1 -NoBrowser
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts-win\start-web.ps1 -Status
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts-win\start-web.ps1 -Stop
```

**macOS 和 Linux** 运行 `./start_web.sh`。通过 `./start_web.sh --status` 查询地址，`./start_web.sh --stop` 关闭服务。

服务仅监听 `127.0.0.1`。默认尝试 8765、18765，再由系统分配空闲端口。重复启动会打开当前目录的同一实例。`run/web.log` 记录启动信息。`run/` 含本地实例凭据，请勿分享。

## 界面和设备

- 模拟模式下可暂停、恢复、重新同步和修改标定。修改仅在当前模拟会话有效。三维简模由 40 个部件组成，转轴、中心和方向为近似值，不能用于判定真实行程或干涉。
- 只找到一个桥候选时会预选该端口，仍需手动连接。串口默认只读。设备名称和 VID/PID 只提供线索。收到有效数据后核对帧率、帧龄、序号缺口与各轴状态。未知的链路显示灰色，超时轴的模型保持最后姿态。
- 上行目标与电机反馈分开计时。有效角度帧中断 500 ms 后锁定下发。无效轴隐藏数值。串口接收速率与网页刷新率分别统计。
- 模拟急停、停止网页服务或关闭浏览器都不能保证设备停止。参数命令没有逐条回执，串口写入成功不能证明固件已执行。详见[链路说明](client_web/README_START.md)。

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
