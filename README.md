# 机械臂客户端（Web 版）

浏览器操控 6 轴机械臂的上位机：`host.py` 起本地服务（默认 `http://127.0.0.1:8765`），
页面轮询 `/api/state` 显示关节角/舵机 PWM，命令走 `/api/cmd`。

```
浏览器 ──HTTP/SSE──> client_web/host.py ──USB CDC 921600──> ESP32-S3 桥 ──UART──> STM32F103 ──> 6× 舵机
```

## 在线演示（GitHub Pages）

- 演示页：**https://richardxrz.github.io/arm-controller/demo/** —— 真实前端 + 合成数据，无后端无硬件
- 落地页：https://richardxrz.github.io/arm-controller/
- 本地重新生成站点：`python3 tools/build_pages.py`（产物在 `docs/`，推 main 后由 `.github/workflows/pages.yml` 自动发布）

## 跑起来

需要 Python 3.10+ 和 `pyserial`（只读状态时可不装，装了才能连串口）。

```bash
pip install pyserial
./start_web.sh              # mac / linux：起服务并开浏览器
./start_web.sh --stop       # 关闭
```

Windows：双击 `scripts-win\启动客户端.bat`（关闭用 `关闭客户端.bat`），或
`powershell -ExecutionPolicy Bypass -File scripts-win\start-web.ps1`。

没接硬件也能跑：自动进入**演示（mock）模式**，关节角随时间摆动，用来调页面。

## 目录

| 路径 | 说明 |
|---|---|
| `client_web/host.py` | 全部后端：串口线程、0x0311 上行解析、0x0310/0x0311 下行命令、HTTP API、标定读写 |
| `client_web/ui/` | 页面：`index.html` / `app.js` / `style.css`，3D 看板 `arm3d.html`，部件标注 `label.html` |
| `client_web/ui/models/arm` | 4.3 MB 简化模型（`arm3d.html` 用） |
| `client_web/tools/` | STEP→URDF / 拆分网格等离线脚本 |
| `tests/test_f103_link.py` | 主机侧单测（0x0311 解析、NaN 轴、命令前缀、下发字节） |
| `scripts-win/` | Windows 启动/关闭/打包脚本 |
| `calibration.example.json` | 标定文件示例；实际用 `client_web/calibration.json`（已 gitignore，各机器自己生成） |

## 协议（与固件契约，改前先对齐）

- 串口 **921600**，F103 以 ~77 Hz 发 `0x0311` 上行帧（60 B 载荷，6×float 关节角 + 6×pwm + 夹爪 + 按键 + 标志）。
- 下行：`0x0310` 关节/夹爪目标；`0x0311` 控制台文本（`dir`/`gain`/`zero`/`scale` 等）。
- 命令**无回执**，验证看下一帧数据。

## 已知限制

- 精细 3D 模型（`ui/models/arm2`，141 MB，URDF+网格）不在仓库里：3D 看板需要它时另行提供；
  没有它时页面其余功能不受影响（`arm3d.html` 用仓库内的 4.3 MB 简化模型仍可看姿态）。
- 串口号自动探测：mac `/dev/cu.usbmodem*`、Windows `COM*`；探测不到时在页面里手选。

## 测试

```bash
python3 -m unittest discover -s tests -v
```
