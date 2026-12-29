#!/usr/bin/env python3
"""
机械臂客户端（Web UI 版）—— 宿主进程

零第三方依赖：只用 Python 标准库起一个本地 HTTP 服务，
浏览器（或后续打包的窗口）打开 http://127.0.0.1:8765 即可。

架构：
    [UI: HTML/CSS/JS]  <--HTTP/JSON-->  [host.py]
                                          ├── MockBackend   （无硬件时给假数据，UI 可开发/演示）
                                          └── RealBackend   （接 ESP32-S3 串口 / 现有 esp32_link 模块）

API：
    GET  /api/state        当前完整状态（UI 20~30 Hz 轮询）
    POST /api/cmd          控制命令 {"cmd": "...", ...}
         enable / disable / estop / resync / set_zero / set_dir / set_gain / clear_fault
    GET  /api/ports        可用串口列表
    POST /api/connect      连接 {"port": "..."} 或 {"mode": "mock"}
"""
from __future__ import annotations

import json
import math
import random
import struct
import threading
import time
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

HOST = "127.0.0.1"
PORT = 8765            # 新客户端 UI
VIEWER_PORT = 8766     # 3D 视图（复用 pc/web_viewer 的 three.js + URDF）
UI_DIR = Path(__file__).resolve().parent / "ui"
CAL_FILE = Path(__file__).resolve().parent / "calibration.json"


def load_cal() -> dict:
    """客户端标定（零点/方向/比例）——和 S3 的 g_servo_zero 对齐用。"""
    try:
        return json.loads(CAL_FILE.read_text())
    except Exception:  # noqa: BLE001
        return {}


def save_cal(zero, dirs, gain) -> None:
    CAL_FILE.write_text(json.dumps(
        {"zero": [int(x) for x in zero], "dir": [int(x) for x in dirs],
         "gain": [float(x) for x in gain]}, ensure_ascii=False, indent=1))

JOINT_NAMES = ["J0 肩转", "J1 肩俯仰", "J2 肘", "J3 腕转", "J4 腕俯仰", "J5 末端"]
JOINT_KEYS = ["J0", "J1", "J2", "J3", "J4", "J5"]


# --------------------------------------------------------------------------- #
#  后端
# --------------------------------------------------------------------------- #
class MockBackend:
    """无硬件时的模拟后端：数据平滑变化，行为与真机一致（含 resync 语义）。"""

    def __init__(self) -> None:
        self.t0 = time.time()
        self.enabled = True
        self.estop = False
        self.connected = False
        self.port = ""
        # 舵机角度（rad）：缓慢的正弦漂移，模拟操作手扳动
        self.servo = [0.0] * 6
        # 电机位置：= 参考点 + (舵机 - 基准)
        self.arm_ref = [0.0] * 6
        self.boot = [0.0] * 6
        self.joint = [0.0] * 6
        self.target = [0.0] * 6
        self.pwm = [1500] * 6
        self.zero = [500, 500, 500, 500, 1500, 1500]
        self.dir = [1, -1, 1, 1, 1, 1]
        self.gain = [1.0] * 6
        cal = load_cal()
        for k, attr in (("zero", "zero"), ("dir", "dir"), ("gain", "gain")):
            if isinstance(cal.get(k), list) and len(cal[k]) == 6:
                setattr(self, attr, list(cal[k]))
        self.links = {
            "s3": True,          # PC ↔ ESP32-S3 USB
            "radio": True,       # ESP-NOW
            "c3": True,          # 电机侧 C3
            "can1": True,        # 4340 总线
            "can2": True,        # 8009 总线
            "uart1": True,       # IM6014
            "f103": None,        # F103 直通模式下才点亮；Mock/旧 S3 模式不显示
        }
        self.rx_hz = 50.0
        self.latency_ms = 12.0
        self.logs: list[dict] = []
        self._last_up = time.time()
        self._log("模拟后端已启动（无硬件模式）", "info")
        self._lock = threading.Lock()

    # -- 内部 ---------------------------------------------------------------
    def _log(self, msg: str, level: str = "info") -> None:
        self.logs.append({"t": time.time(), "msg": msg, "level": level})
        self.logs = self.logs[-200:]

    def _update(self) -> None:
        now = time.time()
        # 按真实时间积分：不管界面轮询 5 Hz 还是 50 Hz，运动速度都一样
        dt = min(0.1, max(0.0, now - self._last_up))
        self._last_up = now
        t = now - self.t0
        with self._lock:
            # 一阶跟随（时间常数 ~0.12 s）+ 限速，模拟真实响应
            k = 1.0 - math.exp(-dt / 0.12)
            for i in range(6):
                # 舵机角度：不同频率/相位的小幅摆动，模拟手在动
                s = 0.55 * math.sin(t * (0.35 + 0.06 * i) + i * 1.1)
                s += 0.12 * math.sin(t * 1.7 + i * 2.3)
                self.servo[i] = s
                if not self.enabled or self.estop:
                    self.target[i] = self.joint[i]
                else:
                    self.target[i] = self.arm_ref[i] + (s - self.boot[i])
                    d = self.target[i] - self.joint[i]
                    step = d * k
                    lim = 8.0 * dt          # 8 rad/s 上限
                    self.joint[i] += max(-lim, min(lim, step))
            # 轻微链路抖动
            self.latency_ms = 11.0 + 1.5 * math.sin(t * 0.7) + random.uniform(-0.6, 0.6)
            self.rx_hz = 50.0 - min(3.0, abs(random.gauss(0, 0.5)))

    def state(self) -> dict:
        self._update()
        with self._lock:
            return {
                "mode": "mock",
                "connected": self.connected,
                "port": self.port or "MOCK",
                "enabled": self.enabled and not self.estop,
                "estop": self.estop,
                "links": dict(self.links),
                "rx_hz": round(self.rx_hz, 1),
                "latency_ms": round(self.latency_ms, 1),
                "joints": [
                    {
                        "name": JOINT_NAMES[i],
                        "key": JOINT_KEYS[i],
                        "servo": round(self.servo[i], 4),
                        "target": round(self.target[i], 4),
                        "pos": round(self.joint[i], 4),
                        "err": round(self.target[i] - self.joint[i], 4),
                        "pwm": self.pwm[i],
                        "zero": self.zero[i],
                        "dir": self.dir[i],
                        "gain": self.gain[i],
                    }
                    for i in range(6)
                ],
                "logs": self.logs[-40:],
                "boot": [round(x, 4) for x in self.boot],
            }

    def cmd(self, name: str, payload: dict) -> dict:
        with self._lock:
            if name == "enable":
                self.enabled = True
                self.estop = False
                self._log("电机使能", "ok")
            elif name == "disable":
                self.enabled = False
                self._log("电机失能", "warn")
            elif name == "estop":
                self.estop = True
                self.enabled = False
                self._log("急停触发", "err")
            elif name == "resync":
                # 只改基准，机械臂不动
                for i in range(6):
                    self.boot[i] = self.servo[i]
                self._log("重新同步：控制器当前姿态已锁为新基准", "ok")
            elif name == "set_zero":
                i = int(payload.get("i", 0))
                self.zero[i] = int(payload.get("v", self.zero[i]))
                save_cal(self.zero, self.dir, self.gain)
                self._log(f"{JOINT_KEYS[i]} 零点设为 {self.zero[i]}", "ok")
            elif name == "set_dir":
                i = int(payload.get("i", 0))
                self.dir[i] = int(payload.get("v", 1))
                save_cal(self.zero, self.dir, self.gain)
                self._log(f"{JOINT_KEYS[i]} 方向设为 {self.dir[i]:+d}", "ok")
            elif name == "set_gain":
                i = int(payload.get("i", 0))
                self.gain[i] = float(payload.get("v", 1.0))
                save_cal(self.zero, self.dir, self.gain)
                self._log(f"{JOINT_KEYS[i]} 比例设为 {self.gain[i]:.2f}", "ok")
            elif name == "clear_fault":
                self.estop = False
                self._log("故障已清除", "ok")
            else:
                return {"ok": False, "msg": f"未知命令 {name}"}
        return {"ok": True}


# --------------------------------------------------------------------------- #
#  帧编解码（与固件 rm_frame.c 一致，见 69-对接文档 §二）
# --------------------------------------------------------------------------- #
SOF = 0xA5
RAD_PER_PWM = 0.002356          # ZP10S：270° / 2000 单位


def crc8(d: bytes) -> int:
    c = 0xFF
    for b in d:
        c ^= b
        for _ in range(8):
            c = ((c >> 1) ^ 0x8C) if (c & 1) else (c >> 1)
    return c & 0xFF


def crc16(d: bytes) -> int:
    c = 0xFFFF
    for b in d:
        c ^= b << 8
        for _ in range(8):
            c = (((c << 1) ^ 0x1021) & 0xFFFF) if (c & 0x8000) else ((c << 1) & 0xFFFF)
    return c & 0xFFFF


def encode_frame(cmd: int, data: bytes, seq: int = 0) -> bytes:
    hdr = bytes([SOF, len(data) & 0xFF, (len(data) >> 8) & 0xFF, seq & 0xFF])
    body = hdr + bytes([crc8(hdr)]) + (cmd & 0xFFFF).to_bytes(2, "little") + data
    return body + crc16(body).to_bytes(2, "little")


def decode_stream(buf: bytearray) -> list[tuple[int, int, bytes]]:
    out: list[tuple[int, int, bytes]] = []
    while len(buf) >= 9:
        if buf[0] != SOF:
            buf.pop(0)
            continue
        dlen = buf[1] | (buf[2] << 8)
        total = dlen + 9
        if dlen > 300:
            buf.pop(0)
            continue
        if len(buf) < total:
            break
        if crc8(bytes(buf[:4])) != buf[4] or \
                crc16(bytes(buf[:total - 2])) != (buf[total - 2] | (buf[total - 1] << 8)):
            buf.pop(0)
            continue
        out.append((buf[5] | (buf[6] << 8), buf[3], bytes(buf[7:7 + dlen])))
        del buf[:total]
    return out


class RealBackend(MockBackend):
    """真机后端：PC ──USB── ESP32（直通桥）──UART── STM32F103 主控。

    两种链路自动识别，零配置：
    - **0x0311（60 B 数据段 = 6×float32 rad + buttons/flags/seq）**
      → F103 直通模式：帧里就是**已完成 dir/gain/零点换算**的关节角，客户端不得再乘一遍；
      `NaN` 表示该轴不可信（舵机未接/超时），UI 显示 `--` 并保留上一帧。
    - **0x0302（30 B 官方 CcUplink，uint16 PWM）**
      → 旧 ESP32-S3 模式：客户端用本地 `zero/dir/gain` 换算。
    - 另读 `0x0310`（电机回传）→ 实测位置/温度。

    命令通道（仅 F103 模式）：文本行写到串口 = F103 控制台命令；
    经 ESP32 直通桥时行首加 `>`（桥据此把文本转给 F103，而不是自己当命令吃掉）。
    """

    LINK_TIMEOUT_S = 0.5

    def __init__(self, port: str, baud: int = 115200) -> None:
        super().__init__()
        self.logs.clear()               # 真机日志从"打开串口"开始
        self.mode = "real"
        self.port = port
        self.connected = True
        self.ser = None
        self._stop = threading.Event()
        self._rx_end = 0.0
        self._frame_ts: list[float] = []
        self._motor = [None] * 6
        self._rx_0302_ts = 0.0
        self._rx_0311_ts = 0.0
        self._rx_0310_ts = 0.0
        self.link_mode = ""            # "" | "s3" | "f103"，由收到的帧决定
        self.nan_axes = [False] * 6    # F103 模式：哪些轴本帧不可信
        # 桥的空口副路状态（usb_uart_bridge v2 每 5 s 打一行 `… peer=linked|none`）：
        #   None = 桥上没这行（旧桥/直连 F103）→ 下游照旧显示灰
        self._bridge_peer = None
        self._text_tail = b""          # 从字节流里捞桥日志用的尾巴
        self.via_bridge = self._is_bridge_port(port)
        # ESP32 桥有两种形态：
        #   false = 透明管道（本项目 usb_uart_bridge：USB 字节原样进 UART）→ 发裸行
        #   true  = esp32_link 控制台（要求 `>` 前缀）→ 加前缀
        self.bridge_prefix = False
        self._fw_writes = 0
        self._mode_logged = ""
        self.temp = [0.0] * 6          # 0x0310 的温度字段（_on_0310 里会写）
        self._buf = bytearray()
        self._seq = 0
        self.t0 = time.time()
        # 真机：链路由帧实测决定，先全部置灰，收到帧再点亮
        self.links = {k: False for k in self.links}
        try:
            import serial  # 延迟导入：无 pyserial 时降级为"仅状态"
            self.ser = serial.Serial(port, baud, timeout=0.02)
            self._log(f"打开串口 {port} @ {baud}", "info")
        except Exception as exc:  # noqa: BLE001
            self.connected = False
            self._log(f"串口打开失败：{exc}", "err")
            return
        threading.Thread(target=self._rx_loop, daemon=True).start()

    @staticmethod
    def _is_bridge_port(port: str) -> bool:
        """串口是不是 ESP32 直通桥（VID 0x303A）——决定命令要不要加 `>` 前缀。"""
        try:
            from serial.tools import list_ports  # type: ignore
        except Exception:
            return False
        for p in list_ports.comports():
            if p.device == port:
                return p.vid == 0x303A
        return False

    def _enter_mode(self, mode: str) -> None:
        """首次收到某类帧时切换链路模式，只记一次日志。"""
        if self.link_mode == mode:
            return
        self.link_mode = mode
        if mode == "f103":
            self._log("链路：F103 直通（0x0311，角度由固件换算，本端不再二次标定）", "info")
        else:
            self._log("链路：旧 ESP32-S3（0x0302 PWM，用本端 zero/dir/gain 换算）", "warn")
        self._mode_logged = mode

    def _update(self) -> None:
        """真机数据全部来自串口帧，这里不产生模拟运动。"""
        return

    def _sniff_bridge(self, data: bytes) -> None:
        """从帧流里顺便捞桥的 `peer=linked|none`（桥只往 USB 打文本，没有专门状态帧）。"""
        if b"peer=" not in data and b"peer=" not in self._text_tail[-16:]:
            self._text_tail = (self._text_tail + data)[-64:]
            return
        tail = self._text_tail + data
        self._text_tail = tail[-64:]
        i = tail.rfind(b"peer=")
        token = tail[i + 5:i + 9]
        if token.startswith(b"link"):
            if self._bridge_peer is not True:
                self._bridge_peer = True
                self._log("空口副路：桥上 ESP-NOW 已建链（板1 侧 C3 在线）", "ok")
        elif token.startswith(b"none"):
            if self._bridge_peer is not False:
                self._bridge_peer = False
                self._log("空口副路：桥未建链（板1 侧 C3 不在线？仍在尝试广播）", "warn")

    # ---- 接收线程 ----------------------------------------------------------
    def _rx_loop(self) -> None:
        while not self._stop.is_set():
            try:
                data = self.ser.read(256)
            except Exception as exc:  # noqa: BLE001
                self._log(f"串口读取中断：{exc}", "err")
                self.connected = False
                return
            if not data:
                continue
            self._buf += data
            self._sniff_bridge(data)
            for cmd, _seq, payload in decode_stream(self._buf):
                if cmd == 0x0311:
                    self._on_0311(payload)
                elif cmd == 0x0302:
                    self._on_0302(payload)
                elif cmd == 0x0310:
                    self._on_0310(payload)

    def _on_0302(self, d: bytes) -> None:
        if len(d) < 14:
            return
        self._enter_mode("s3")
        pwm = [d[2 + 2 * i] | (d[3 + 2 * i] << 8) for i in range(6)]
        now = time.time()
        self._rx_end = now
        self._rx_0302_ts = now
        self._frame_ts.append(now)
        self._frame_ts = self._frame_ts[-100:]
        with self._lock:
            for i in range(6):
                self.pwm[i] = pwm[i]
                self.servo[i] = (pwm[i] - self.zero[i]) * RAD_PER_PWM * self.dir[i] * self.gain[i]
                self.target[i] = self.servo[i]
                self.nan_axes[i] = False
            self.links["s3"] = self.links["radio"] = self.links["c3"] = True

    def _on_0311(self, d: bytes) -> None:
        """0x0311（F103 直通）：60 B 数据段 = 6×float32 rad + buttons(24) + flags(25) + seq(59)。

        角度**已由 F103 做完 dir/gain/零点换算**，本端直接显示，绝不再乘一次标定；
        `NaN` = 该轴不可信（舵机未接/总线超时/模糊区），沿用上一帧并在 UI 打 `--`。
        """
        if len(d) < 24:
            return
        vals = struct.unpack_from("<6f", d, 0)
        now = time.time()
        self._rx_end = now
        self._rx_0311_ts = now
        self._frame_ts.append(now)
        self._frame_ts = self._frame_ts[-100:]
        self._enter_mode("f103")
        with self._lock:
            for i in range(6):
                v = vals[i]
                bad = not math.isfinite(v)
                self.nan_axes[i] = bad
                if bad:
                    continue            # 保留上一帧可用角度，UI 侧按 nan_axes 显示 --
                self.servo[i] = v
                self.target[i] = v
                self.joint[i] = v
            # 直通模式下 0x0311 只能证明「桥→PC」和「F103→桥」两段活着，下游不可见
            self.links["s3"] = True
            self.links["f103"] = True
            for k in ("radio", "c3", "can1", "can2", "uart1"):
                self.links[k] = None
            # 例外：桥 v2 的空口副路会自报 peer，于是 ESP-NOW/C3 这两格能真知道
            if self._bridge_peer is not None:
                self.links["radio"] = self.links["c3"] = self._bridge_peer

    def _on_0310(self, d: bytes) -> None:
        if len(d) < 62:
            return
        self._rx_0310_ts = time.time()
        for i in range(6):
            pos_urad = int.from_bytes(d[2 + 4 * i: 6 + 4 * i], "little", signed=True)
            self._motor[i] = pos_urad / 1e6
            self.temp[i] = d[50 + i]
        seen = [x is not None for x in self._motor]
        with self._lock:
            self.joint = [self._motor[i] if self._motor[i] is not None else self.joint[i]
                          for i in range(6)]
            self.links["can1"] = seen[0] and seen[1] and seen[2]
            self.links["can2"] = seen[3] and seen[4] and seen[5]
            self.links["uart1"] = seen[5]

    # ---- 状态 --------------------------------------------------------------
    def state(self) -> dict:
        now = time.time()
        alive = (now - self._rx_end) < self.LINK_TIMEOUT_S
        if not alive:
            with self._lock:
                self.links["s3"] = self.links["radio"] = self.links["c3"] = False
        ts = self._frame_ts
        hz = 0.0
        if len(ts) >= 2 and ts[-1] > ts[0]:
            hz = min(200.0, (len(ts) - 1) / (ts[-1] - ts[0]))
        snap = super().state()          # 内部自带锁；这里绝不能再持锁
        f103 = self.link_mode == "f103"
        if f103:
            for i, j in enumerate(snap["joints"]):
                bad = self.nan_axes[i]
                ang = self.servo[i]
                m = self._motor[i]
                if bad or ang is None:
                    j["servo"] = j["target"] = j["pos"] = j["err"] = None
                else:
                    j["servo"] = round(ang, 4)
                    j["target"] = j["servo"]
                    j["pos"] = None if m is None else round(m, 4)
                    j["err"] = None if m is None else round(ang - m, 4)
                j["pwm"] = None                          # 直通帧里没有 PWM
                j["zero"] = j["dir"] = j["gain"] = None  # 标定在 F103 里，本端不回显
        else:
            for i, j in enumerate(snap["joints"]):
                if self._motor[i] is None:
                    j["pos"] = None
                    j["err"] = None
        # 诊断：电机回传有、舵机帧没有 → S3 的 usbmirror=0（0x0302 不再打到 USB）
        now2 = time.time()
        n_bad = sum(1 for b in self.nan_axes if b)
        if f103 and n_bad:
            self.err = (f"{n_bad} 轴不可信（帧内为 NaN）：舵机未接 / 总线超时 / 读数在模糊区，"
                        "F103 板1 会保持这些轴的上一位置")
        elif f103:
            self.err = ""
        elif (self._rx_0310_ts > 0 and now2 - self._rx_0310_ts < 1.0
                and now2 - self._rx_0302_ts > 1.5):
            self.err = ("收到 0x0310 但没有 0x0302：S3 的 usbmirror 被关了。"
                        "在串口里发 usbmirror 1（或重启 S3）即可恢复。")
        snap.update({
            "mode": "real",
            "connected": self.connected,
            "port": self.port,
            "link_mode": self.link_mode or "unknown",
            "nan_axes": list(self.nan_axes) if f103 else [False] * 6,
            "cal_source": "f103" if f103 else "client",
            "air_peer": self._bridge_peer,
            "fw_writes": self._fw_writes,
            "rx_hz": round(hz, 1),
            "latency_ms": None,          # 单程延迟不可测（无回环），显示 --
            "logs": self.logs[-40:],
        })
        if f103:
            # 直通模式：帧里没有 PWM，旧 UI 的「舵机 PWM」一栏也没有意义
            snap["links"] = dict(self.links)
        return snap

    # ---- 命令 --------------------------------------------------------------
    # 命令分层（2026-12-26 修正，原来的 0x0320 是"假成功"）：
    #   * S3 只解析 0x0302 / 0x0310，**不解析 0x0320 任何子命令**（0x01 RESYNC
    #     也没有）= 发出去后端毫无反应。所以这里既不写串口，也不谎报成功：
    #     - resync：如实返回 ok=False，提示该命令未实现已跳过；
    #     - set_zero/set_dir/set_gain：保留本地标定表的修改（UI 立刻生效），
    #       但返回 local_only=True 并说明"未下发"，不伪装成固件已确认；
    #     - estop/enable/disable/clear_fault：本来就是本地状态，日志已注明。
    def cmd(self, name: str, payload: dict) -> dict:
        if self.link_mode == "f103":
            return self._cmd_f103(name, payload)
        with self._lock:
            if name == "resync":
                msg = "RESYNC（0x0320/0x01）S3 固件未实现，已跳过——本端未发送任何数据"
                self._log(msg, "err")
                return {"ok": False, "msg": msg}
            if name == "estop":
                self.estop = True
                self.enabled = False
                self._log("急停：本地已停止跟随（固件侧急停待实现）", "err")
                return {"ok": True}
            if name == "clear_fault":
                self.estop = False
                self._log("故障已清除", "ok")
                return {"ok": True}
            if name in ("enable", "disable"):
                self.enabled = (name == "enable")
                self._log(f"{'使能' if self.enabled else '失能'}（固件未实现该子命令，仅本地状态）", "warn")
                return {"ok": True}
            if name in ("set_zero", "set_dir", "set_gain"):
                i = int(payload.get("i", 0))
                v = payload.get("v")
                if not 0 <= i < len(JOINT_KEYS):
                    return {"ok": False, "msg": f"关节序号非法：i={i}"}
                if name == "set_zero":
                    self.zero[i] = int(v)
                elif name == "set_dir":
                    self.dir[i] = int(v)
                else:
                    self.gain[i] = float(v)
                msg = f"{JOINT_KEYS[i]} {name} → 已改本地标定（0x0320 S3 未实现，未下发）"
                self._log(msg, "warn")
                return {"ok": True, "local_only": True, "msg": msg}
        return {"ok": False, "msg": f"未知命令 {name}"}

    # ---- F103 模式命令：文本行下发到 F103 控制台 --------------------------
    def _local_only(self, name: str) -> dict:
        with self._lock:
            if name == "estop":
                self.estop = True
                self.enabled = False
                self._log("急停：本端已停止跟随；F103 没有急停命令"
                          "（真要松力矩用 console: release，注意机械臂会掉）", "err")
            elif name == "clear_fault":
                self.estop = False
                self._log("故障已清除（仅本端标记）", "ok")
            else:
                self.enabled = (name == "enable")
                self._log(f"{'使能' if self.enabled else '失能'}：仅本端显示状态，"
                          "F103 侧始终跟随舵机", "warn")
        return {"ok": True, "local_only": True}

    def _fw_write(self, lines: list[str]) -> tuple[bool, str]:
        """经 `>` 前缀（桥）或裸行（F103 直连 USB）把控制台命令写到串口。"""
        if self.ser is None:
            return False, "串口未打开"
        prefix = ">" if self.bridge_prefix else ""
        try:
            for line in lines:
                self.ser.write((prefix + line + "\r\n").encode())
                self._fw_writes += 1
        except Exception as exc:  # noqa: BLE001
            return False, str(exc)
        return True, ""

    def _cmd_f103(self, name: str, payload: dict) -> dict:
        """F103 有真正的控制台：命令真下发；但链路**无回读**，成功与否看下一帧角度。"""
        lines: list[str] = []
        note = ""
        if name == "console":
            line = str(payload.get("line", "")).strip()
            if not line:
                return {"ok": False, "msg": "console 命令为空"}
            if line.startswith("!bridgeprefix"):
                # 本地开关，不下发给 F103：esp32_link 形态的桥才需要 `>`
                parts = line.split()
                if len(parts) >= 2:
                    self.bridge_prefix = parts[1] not in ("0", "off", "false")
                    msg = f"桥前缀 = {'开' if self.bridge_prefix else '关'}"
                else:
                    msg = f"桥前缀当前 = {'开' if self.bridge_prefix else '关'}"
                self._log(msg)
                return {"ok": True, "msg": msg}
            lines = [line]
            note = f"控制台：{line}"
        elif name == "resync":
            lines = [f"zero {i}" for i in range(6)]
            for i in range(6):
                self.boot[i] = self.servo[i]
            note = "已把当前姿态记为 6 轴零点（zero 0..5），F103 会写 flash"
        elif name in ("set_zero", "set_dir", "set_gain"):
            i = int(payload.get("i", 0))
            v = payload.get("v")
            if not 0 <= i < 6:
                return {"ok": False, "msg": f"关节序号非法：i={i}"}
            if name == "set_zero":
                pwm = int(v)
                if not 400 <= pwm <= 2600:
                    return {"ok": False, "msg": "零点 PWM 必须 400..2600"}
                self.zero[i] = pwm
                lines = [f"zeroset {i} {pwm}"]
                note = f"{JOINT_KEYS[i]} 零点 {pwm}（zeroset，F103 侧持久化）"
            elif name == "set_dir":
                d = int(v)
                if d not in (-1, 1):
                    return {"ok": False, "msg": "方向只能 ±1"}
                self.dir[i] = d
                lines = [f"dir {i} {d}"]
                note = f"{JOINT_KEYS[i]} 方向 {d:+d}"
            else:
                g = float(v)
                if not 0.01 <= g <= 100.0:
                    return {"ok": False, "msg": "gain 必须 0.01..100"}
                self.gain[i] = g
                lines = [f"gain {i} {g:.3f}"]
                note = f"{JOINT_KEYS[i]} 比例 {g:.3f}"
        elif name == "save":
            lines = ["save"]
            note = "save（F103 参数落 flash）"
        elif name == "release":
            return {"ok": False,
                    "msg": "release 会松掉全部舵机力矩、机械臂会因自重下坠；"
                           "如确实要松，发控制台命令 console: release"}
        elif name in ("estop", "enable", "disable", "clear_fault"):
            return self._local_only(name)
        else:
            return {"ok": False, "msg": f"未知命令 {name}"}

        ok, why = self._fw_write(lines)
        if not ok:
            self._log(f"下发失败（{note}）：{why}", "err")
            return {"ok": False, "msg": f"串口写入失败：{why}"}
        self._log(f"已下发 F103：{note}（无回读，看下一帧角度确认）", "ok")
        return {"ok": True, "msg": "已下发，等待下一帧确认"}


def find_ports() -> list[dict]:
    """列出串口，并按 VID/PID 标注设备身份，供 UI 自动选中控制器。

    已知设备（本项目，按推荐优先级排序）：
      0x303A:0x1001  Espressif        → **ESP32 直通桥（要连这个）**：命令自动加 `>` 前缀
      0x0483:0x5740  STM32 CDC        → F103 裸 USB 直连（台架调试）：命令裸行下发
      0x1A86:0x55D3  CH343            → ESP-NOW 桥 / 电机侧 C3（不是控制器）
      0xFAED:0x4870  Horco CMSIS-DAP  → DAP 调试器（不是串口设备）
      无 VID                          → macOS 内置端口（debug-console / 蓝牙），永远不选
    """
    KNOWN = {
        (0x303A, 0x1001): ("ESP32 直通桥（PC←→F103）", "bridge", 0),
        (0x0483, 0x5740): ("STM32F103 控制器（USB 直连）", "f103", 1),
        (0x1A86, 0x55D3): ("ESP-NOW 桥（C3）", "other", 2),
        (0xFAED, 0x4870): ("DAP 调试器", "other", 3),
    }
    try:
        from serial.tools import list_ports  # type: ignore
    except Exception:
        return []
    out = []
    for p in list_ports.comports():
        label, kind, rank = "未知设备", "other", 9
        if p.vid is None:
            label, rank = "系统端口（勿选）", 99
        elif (p.vid, p.pid or 0) in KNOWN:
            label, kind, rank = KNOWN[(p.vid, p.pid or 0)]
        out.append({
            "device": p.device,
            "label": label,
            "kind": kind,                      # s3 = 控制器
            "rank": rank,
            "desc": p.description or "",
            "vid": f"0x{p.vid:04X}" if p.vid else "",
            "pid": f"0x{p.pid:04X}" if p.pid else "",
        })
    out.sort(key=lambda x: x["rank"])
    return out


# --------------------------------------------------------------------------- #
#  3D 视图：直接复用 pc/web_viewer（three.js + rebot URDF）
# --------------------------------------------------------------------------- #
VIEWER = None


def start_viewer() -> str | None:
    """启动 URDF 3D 查看器；失败不影响主界面。"""
    global VIEWER
    try:
        import sys as _sys
        from pathlib import Path as _P

        _sys.path.insert(0, str(_P(__file__).resolve().parents[1]))
        from web_viewer.server import ViewerServer  # type: ignore

        # 优先用"我自己的臂"（STEP 转出来的 URDF），没有就回退开源 B601
        model = _P(__file__).resolve().parent / "ui" / "models" / "arm2"
        if not model.is_dir():
            web = _P(__file__).resolve().parents[1] / "web_viewer"
            model = web / "models" / "rebot"
            if not model.is_dir():
                model = web / "models" / "demo"
        VIEWER = ViewerServer(str(model), None, VIEWER_PORT)
        VIEWER.start()
        print(f"(旧 reBot 查看器已停用)")
        return f"http://{HOST}:{VIEWER_PORT}/"
    except Exception as exc:  # noqa: BLE001
        print(f"3D 视图启动失败（不影响主界面）：{exc}")
        VIEWER = None
        return None


def push_viewer_angles(joints) -> None:
    """把当前关节角推给 3D 查看器（进程内直接改全局，不走 HTTP）。"""
    if VIEWER is None:
        return
    try:
        from web_viewer import server as vs  # type: ignore

        with vs.LOCK:
            vs.ANGLES = [float(j.get("pos") if j.get("pos") is not None else j.get("servo", 0.0))
                         for j in joints][:6]
    except Exception:
        pass


# --------------------------------------------------------------------------- #
#  HTTP
# --------------------------------------------------------------------------- #
BACKEND: MockBackend = MockBackend()


class Handler(BaseHTTPRequestHandler):
    server_version = "ArmClientWeb/1.0"

    def log_message(self, fmt: str, *args) -> None:  # 静默访问日志
        pass

    # -- 工具 ---------------------------------------------------------------
    def _send(self, code: int, body: bytes, ctype: str = "application/json") -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj: dict, code: int = 200) -> None:
        self._send(code, json.dumps(obj, ensure_ascii=False).encode())

    def _read_json(self) -> dict:
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0:
            return {}
        try:
            return json.loads(self.rfile.read(n).decode())
        except Exception:
            return {}

    # -- 路由 ---------------------------------------------------------------
    def do_GET(self) -> None:
        global BACKEND
        path = urlparse(self.path).path
        if path == "/api/state":
            snap = BACKEND.state()
            push_viewer_angles(snap.get("joints", []))
            self._json(snap)
            return
        if path == "/api/stream":
            # SSE：一条长连接按 120 Hz 推状态，浏览器不用轮询
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()
            period = 1.0 / 120.0
            k = 0
            # 绝对时间基准：把"干活耗时"从周期里扣掉，否则 sleep+work 累积 → 只有 ~100 Hz
            next_t = time.perf_counter()
            try:
                while True:
                    snap = BACKEND.state()
                    if k % 3 == 0:
                        push_viewer_angles(snap.get("joints", []))
                    k += 1
                    body = json.dumps(snap).encode()
                    self.wfile.write(b"data: " + body + b"\n\n")
                    self.wfile.flush()
                    next_t += period
                    delay = next_t - time.perf_counter()
                    if delay > 0:
                        time.sleep(delay)
                    else:
                        next_t = time.perf_counter()
            except Exception:  # 客户端断开 / 服务停止
                return
        if path == "/api/viewer":
            self._json({"url": (VIEWER.url + "?follow=1&embed=1") if VIEWER else None})
            return
        if path == "/api/ports":
            self._json({"ports": find_ports()})
            return
        # three.js 等前端库从 pc/web_viewer/lib 直供
        if path.startswith("/lib/"):
            # 前端库：优先旧路径 web_viewer/lib，其次自带的 ui/lib（离线/交接用，必须两者都在）
            rel = path[len("/lib/"):]
            for base in (Path(__file__).resolve().parents[1] / "web_viewer" / "lib",
                         UI_DIR / "lib"):
                base = base.resolve()
                lib = (base / rel).resolve()
                if str(lib).startswith(str(base)) and lib.is_file():
                    ctype = {".js": "application/javascript",
                             ".css": "text/css"}.get(lib.suffix, "application/octet-stream")
                    self._send(200, lib.read_bytes(), ctype)
                    return
            self._send(404, b"not found", "text/plain")
            return
        # 标注页/3D 资源：/models/... → ui/models/...
        if path.startswith("/models/"):
            f = UI_DIR / path.lstrip("/")
            if f.is_file():
                ctype = {".json": "application/json", ".stl": "model/stl"}.get(
                    f.suffix, "application/octet-stream")
                self._send(200, f.read_bytes(), ctype)
                return
            self._send(404, b"not found", "text/plain")
            return
        # 静态文件
        rel = "index.html" if path in ("/", "") else path.lstrip("/")
        f = (UI_DIR / rel).resolve()
        if not str(f).startswith(str(UI_DIR.resolve())) or not f.is_file():
            self._send(404, b"not found", "text/plain")
            return
        ctype = {
            ".html": "text/html",
            ".css": "text/css",
            ".js": "application/javascript",
            ".svg": "image/svg+xml",
            ".png": "image/png",
            ".woff2": "font/woff2",
        }.get(f.suffix, "application/octet-stream")
        self._send(200, f.read_bytes(), ctype)

    def do_POST(self) -> None:
        global BACKEND
        path = urlparse(self.path).path
        body = self._read_json()
        if path == "/api/cmd":
            name = str(body.get("cmd", ""))
            res = BACKEND.cmd(name, body)
            self._json(res)
            return
        if path == "/api/connect":
            mode = body.get("mode", "mock")
            if mode == "mock":
                BACKEND = MockBackend()
                self._json({"ok": True, "mode": "mock"})
            else:
                port = str(body.get("port", ""))
                BACKEND = RealBackend(port)
                self._json({"ok": True, "mode": "real", "port": port})
            return
        self._json({"ok": False, "msg": "unknown"}, 404)


def main() -> None:
    start_viewer()
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"机械臂客户端已启动： http://{HOST}:{PORT}")
    print("按 Ctrl+C 退出")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
