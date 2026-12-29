#!/usr/bin/env python3
"""MQTT 桥：把 6 关节角发布成 CustomControl，并收 CustomByteBlock（第 1 步：真数据接入）。

复用旧客户端现成的 `mqtt_link.py`（协议常量、protobuf 包装、QoS 都在里面），
这里只做"状态 → 30 字节帧 → broker"的搬运，以及回传状态统计。

用法（独立测试，不依赖 Web 宿主）：
    python3 -c "from mqtt_bridge import MqttBridge; b=MqttBridge('127.0.0.1'); \\
                b.start(); b.push_joints([0,0,0,0,0,0]); print(b.status())"

被 host.py 使用时的契约：
    bridge = MqttBridge(host=..., port=...)
    bridge.start()                     # 后台线程连接；失败不抛，status() 里能看到
    bridge.push_joints(rad6)           # 20~50 Hz 调；内部做 30 字节编码
    bridge.status()                    # → dict，直接塞进 /api/state["mqtt"]
"""
from __future__ import annotations

import threading
import time
from pathlib import Path
import sys

PC_DIR = Path(__file__).resolve().parents[1]      # pc/
if str(PC_DIR) not in sys.path:
    sys.path.insert(0, str(PC_DIR))

PWM_MIN, PWM_MAX = 500, 2500
RAD_PER_PWM = 0.002356


class MqttBridge:
    def __init__(self, host: str = "127.0.0.1", port: int = 1883,
                 zero=None, dirs=None) -> None:
        self.host, self.port = host, port
        self.zero = list(zero or [1500] * 6)
        self.dirs = list(dirs or [1] * 6)
        self.link = None
        self.err = ""
        self.pub = 0
        self.rx = 0
        self.last_rx = 0.0
        self._stop = threading.Event()

    # ---- 生命周期 ----
    def start(self) -> bool:
        try:
            import mqtt_link  # 旧客户端的实现，直接复用
        except Exception as exc:  # noqa: BLE001
            self.err = f"导入 mqtt_link 失败：{exc}"
            return False
        try:
            self.link = mqtt_link.MqttLink(self.host, self.port)
            self.link.start()
            return True
        except Exception as exc:  # noqa: BLE001
            self.err = f"MQTT 连接失败：{exc}"
            self.link = None
            return False

    def stop(self) -> None:
        self._stop.set()
        if self.link is not None:
            try:
                self.link.stop()
            except Exception:  # noqa: BLE001
                pass

    # ---- 数据 ----
    def joints_to_pwm(self, rad6) -> list[int]:
        out = []
        for i, r in enumerate(list(rad6)[:6]):
            pwm = 1500 + self.dirs[i] * (r / RAD_PER_PWM)
            out.append(int(max(PWM_MIN, min(PWM_MAX, round(pwm)))))
        while len(out) < 6:
            out.append(1500)
        return out

    def push_joints(self, rad6) -> bool:
        if self.link is None:
            return False
        try:
            import payload

            up = payload.Uplink()
            up.joints = self.joints_to_pwm(rad6)
            frame = payload.encode_uplink(up)      # 30 字节 CustomControl
            ok = self.link.publish_control(frame)
            if ok:
                self.pub += 1
            return bool(ok)
        except Exception as exc:  # noqa: BLE001
            self.err = f"发布失败：{exc}"
            return False

    def status(self) -> dict:
        linked = bool(self.link is not None and getattr(self.link, "connected", True))
        return {
            "connected": linked,
            "host": f"{self.host}:{self.port}",
            "published": self.pub,
            "received": self.rx,
            "age_ms": None if not self.last_rx else round((time.time() - self.last_rx) * 1000),
            "err": self.err,
        }


if __name__ == "__main__":
    b = MqttBridge()
    ok = b.start()
    print("start:", ok, b.status())
    time.sleep(0.5)
    for _ in range(3):
        b.push_joints([0.0] * 6)
        time.sleep(0.1)
    print("after push:", b.status())
    b.stop()
