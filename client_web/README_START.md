# 启动方式（2026-12-17 加）

| 方式 | 操作 |
|---|---|
| **双击 App**（推荐） | `~/Applications/机械臂客户端Web.app` → 自动起服务 + 开浏览器；已在跑则直接开页面（不重启，保住串口连接） |
| 关闭 | `~/Applications/关闭机械臂客户端.app`（或 `pkill -f client_web/host.py`） |
| 命令行 | `~/Documents/Embedded/custom_controller_ai/pc/start_web.sh` |
| 只关 | `.../pc/start_web.sh --stop` |

把 `机械臂客户端Web.app` 拖到 Dock 就是一次点击启动。

日志：`/tmp/arm_client.log`（启动失败时看这里）
