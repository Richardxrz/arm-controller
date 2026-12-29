#!/usr/bin/env python3
"""
机械臂客户端（Web UI 版）—— 宿主进程

模拟只用 Python 标准库，连接串口另需 pyserial。
浏览器（或后续打包的窗口）打开 http://127.0.0.1:8765 即可。

架构：
    [UI: HTML/CSS/JS]  <--HTTP/JSON-->  [host.py]
                                          ├── MockBackend   （无硬件时给假数据，UI 可开发/演示）
                                          └── RealBackend   （接 ESP32-S3 串口 / 现有 esp32_link 模块）

API：
    GET  /api/state        完整状态快照，UI 优先使用 /api/stream
    POST /api/cmd          设备写入须携带当前状态的 session，默认只读
         enable / disable / estop / resync / set_zero / set_dir / set_gain / clear_fault
    GET  /api/ports        可用串口列表
    POST /api/connect      连接 {"mode": "real", "port": "..."} 或 {"mode": "mock"}
"""
from __future__ import annotations

import argparse
import json
import sys
import secrets
import re
import math
import random
import struct
import threading
import time
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import unquote, urlparse

PC = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PC))
from client_web.local_service import HOST, ROOT, LocalService

runtime = ROOT / ".runtime" / "python"
if runtime.is_dir():
    sys.path.insert(0, str(runtime))


PORT = 8765            # 优先端口，被占用则自动换端口
VIEWER_PORT = 8766     # 3D 视图（复用 pc/web_viewer 的 three.js + URDF）
UI_DIR = Path(__file__).resolve().parent / "ui"
CAL_FILE = Path(__file__).resolve().parent / "calibration.json"


def load_cal() -> dict:
    """客户端标定（零点/方向/比例）——和 S3 的 g_servo_zero 对齐用。"""
    try:
        raw = json.loads(CAL_FILE.read_text(encoding="utf-8-sig"))
        if not isinstance(raw, dict):
            return {}
        result = {}
        for key in ("zero", "dir", "gain"):
            values = raw.get(key)
            if values is None:
                continue
            if not isinstance(values, list) or len(values) != 6:
                return {}
            result[key] = [calibration_value("set_" + key, {"i": i, "v": v})[1]
                           for i, v in enumerate(values)]
        return result
    except (OSError, ValueError, OverflowError, TypeError, RecursionError):
        return {}


# 模拟修改只保留在当前会话，不覆盖随包附带的机械臂标定。
def calibration_value(name, params):
    i = params.get("i")
    v = params.get("v")
    if type(i) is not int or not 0 <= i < 6:
        raise ValueError("关节序号必须为 0 到 5 的整数")
    if type(v) not in (int, float) or not math.isfinite(v):
        raise ValueError("请输入有效数值")
    if name == "set_zero" and v == int(v) and 400 <= v <= 2600:
        return i, int(v)
    if name == "set_dir" and v in (-1, 1):
        return i, int(v)
    if name == "set_gain" and 0.01 <= v <= 100:
        return i, round(v, 3)
    raise ValueError({"set_zero": "零点必须是 400 至 2600 的整数",
                      "set_gain": "增益范围为 0.01 至 100",
                      "set_dir": "方向只能为 +1 或 -1"}[name])


def validated_cmd(func):
    def checked(self, name, params):
        try:
            if name in ("set_zero", "set_dir", "set_gain"):
                i, value = calibration_value(name, params)
                params = dict(params, i=i, v=value)
            with self._lock:
                return func(self, name, params)
        except (TypeError, ValueError, OverflowError) as exc:
            return {"ok": False, "msg": str(exc)}
    return checked


JOINT_NAMES = ["J0 肩转", "J1 肩俯仰", "J2 肘", "J3 腕转", "J4 腕俯仰", "J5 末端"]
JOINT_KEYS = ["J0", "J1", "J2", "J3", "J4", "J5"]


# --------------------------------------------------------------------------- #
#  后端
# --------------------------------------------------------------------------- #
class MockBackend:
    """无硬件时的模拟后端：数据平滑变化，行为与真机一致（含 resync 语义）。"""

    def __init__(self, *, use_calibration=False) -> None:
        self.t0 = time.monotonic()
        self.session_id = secrets.token_hex(12)
        self.sim_time = 0.0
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
        self.zero = [500, 500, 500, 500, 1500, 1500] if use_calibration else [1500] * 6
        self.dir = [1, -1, 1, 1, 1, 1]
        self.gain = [1.0] * 6
        cal = load_cal() if use_calibration else {}
        for k, attr in (("zero", "zero"), ("dir", "dir"), ("gain", "gain")):
            if isinstance(cal.get(k), list) and len(cal[k]) == 6:
                setattr(self, attr, list(cal[k]))
        self.sim_center = list(self.zero)
        self.sim_dirs = list(self.dir)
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
        self._last_up = self.t0
        self._log("模拟后端已启动（无硬件模式）", "info")
        self._lock = threading.RLock()
        self.err = ""
        self.rx_count = 0
        self.invalid_frames = 0
        self._peer_ts = 0.0
        self._thread = None
        self._last_seq = None
        self.missing = 0
        self.writable = False

    # -- 内部 ---------------------------------------------------------------
    def _log(self, msg: str, level: str = "info") -> None:
        self.logs.append({"t": time.time(), "msg": msg, "level": level})
        self.logs = self.logs[-200:]

    def _update(self) -> None:
        with self._lock:
            now = time.monotonic()
            dt = min(0.1, max(0.0, now - self._last_up))
            self._last_up = now
            if not self.enabled or self.estop:
                return
            self.sim_time += dt
            t = self.sim_time
            # 一阶跟随（时间常数 ~0.12 s）+ 限速，模拟真实响应
            k = 1.0 - math.exp(-dt / 0.12)
            for i in range(6):
                # 舵机角度：不同频率/相位的小幅摆动，模拟手在动
                s = 0.55 * math.sin(t * (0.35 + 0.06 * i) + i * 1.1)
                s += 0.12 * math.sin(t * 1.7 + i * 2.3)
                # 先生成虚拟编码器读数，再按本次模拟的标定换算。暂停时保留整组快照。
                self.pwm[i] = max(400, min(2600, round(self.sim_center[i] + self.sim_dirs[i] * s / RAD_PER_PWM)))
                s = (self.pwm[i] - self.zero[i]) * RAD_PER_PWM * self.dir[i] * self.gain[i]
                self.servo[i] = s
                self.target[i] = self.arm_ref[i] + (s - self.boot[i])
                step = (self.target[i] - self.joint[i]) * k
                lim = 8.0 * dt
                self.joint[i] += max(-lim, min(lim, step))
            # 轻微链路抖动
            self.latency_ms = 11.0 + 1.5 * math.sin(t * 0.7) + random.uniform(-0.6, 0.6)
            self.rx_hz = 50.0 - min(3.0, abs(random.gauss(0, 0.5)))

    def state(self) -> dict:
        self._update()
        with self._lock:
            return {
                "mode": "mock",
                "session": self.session_id,
                "writable": self.writable,
                "rx": None,
                "hz": None,
                "age_ms": None,
                "fresh": None,
                "missing": None,
                "error": self.err,
                "connected": self.connected,
                "port": self.port or "MOCK",
                "enabled": self.enabled and not self.estop,
                "estop": self.estop,
                "links": {key: None for key in self.links},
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

    @validated_cmd
    def cmd(self, name: str, payload: dict) -> dict:
        with self._lock:
            if name == "enable":
                self._last_up = time.monotonic()
                self.enabled = True
                self.estop = False
                self._log("已继续模拟", "ok")
            elif name == "disable":
                self.enabled = False
                self._log("已暂停模拟", "warn")
            elif name == "estop":
                self.estop = True
                self.enabled = False
                self._log("模拟急停已触发", "err")
            elif name == "resync":
                # 只改基准，机械臂不动
                for i in range(6):
                    self.boot[i] = self.servo[i]
                    self.arm_ref[i] = self.joint[i]
                    self.target[i] = self.joint[i]
                self._log("重新同步：控制器当前姿态已锁为新基准", "ok")
            elif name == "set_zero":
                i = int(payload.get("i", 0))
                self.zero[i] = int(payload.get("v", self.zero[i]))
                self._log(f"{JOINT_KEYS[i]} 零点设为 {self.zero[i]}", "ok")
            elif name == "set_dir":
                i = int(payload.get("i", 0))
                self.dir[i] = int(payload.get("v", 1))
                self._log(f"{JOINT_KEYS[i]} 方向设为 {self.dir[i]:+d}", "ok")
            elif name == "set_gain":
                i = int(payload.get("i", 0))
                self.gain[i] = float(payload.get("v", 1.0))
                self._log(f"{JOINT_KEYS[i]} 比例设为 {self.gain[i]:.2f}", "ok")
            elif name == "clear_fault":
                self.estop = False
                self._log("已解除模拟急停，可点“恢复模拟”继续。", "ok")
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


def payload_ok(data: bytes, length: int, crc_at: int) -> bool:
    """历史 PWM/电机反馈包还有独立的内部校验，60 B 角度包不走这里。"""
    return (len(data) == length and
            crc16(data[:crc_at]) == int.from_bytes(data[crc_at:crc_at + 2], "little"))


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
        if dlen > 300 or crc8(bytes(buf[:4])) != buf[4]:
            buf.pop(0)
            continue
        if len(buf) < total:
            break
        if crc16(bytes(buf[:total - 2])) != (buf[total - 2] | (buf[total - 1] << 8)):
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
    仅老版 esp32_link 桥需手动开启行首 `>`（桥据此把文本转给 F103，而不是自己当命令吃掉）。
    """

    LINK_TIMEOUT_S = 0.5

    def __init__(self, port: str, baud: int = 921600) -> None:
        super().__init__(use_calibration=True)
        self.logs.clear()               # 真机日志从"打开串口"开始
        self.mode = "real"
        self.port = port
        self.connected = False
        self.ser = None
        self.enabled = False
        self._stop = threading.Event()
        self._rx_end = 0.0
        self._frame_ts: list[float] = []
        self._motor = [None] * 6
        self.buttons = self.flags = None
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
        # 真机：链路由帧实测决定，先全部置灰，收到帧再点亮
        self.links = {k: None for k in self.links}
        try:
            import serial  # 延迟导入：无 pyserial 时降级为"仅状态"
            self.ser = serial.Serial(port, baud, timeout=0.02, write_timeout=0.25)
            self.connected = True
            self._log(f"打开串口 {port} @ {baud}", "info")
        except Exception as exc:  # noqa: BLE001
            self.connected = False
            self.err = f"串口打开失败，请核对设备和端口占用。{exc}"
            self._log(self.err, "err")
            return
        self._thread = threading.Thread(target=self._rx_loop, daemon=True, name="arm-rx")
        self._thread.start()

    def close(self):
        self._stop.set()
        with self._lock:
            self.connected = self.writable = False
            if self.ser is not None:
                try:
                    self.ser.close()
                except OSError:
                    pass
        if self._thread and self._thread is not threading.current_thread():
            self._thread.join(timeout=0.5)

    @staticmethod
    def _is_bridge_port(port: str) -> bool:
        """串口是不是 ESP32 直通桥（VID 0x303A），仅作候选提示，不决定是否加 `>` 前缀。"""
        try:
            from serial.tools import list_ports  # type: ignore
            ports = list_ports.comports()
        except Exception:
            return False
        for p in ports:
            if p.device == port:
                return p.vid == 0x303A
        return False

    def _enter_mode(self, mode: str) -> None:
        """首次收到某类帧时切换链路模式，只记一次日志。"""
        if self.link_mode == mode:
            return
        if self.link_mode:
            self.writable = False
            self._frame_ts.clear()
            self._last_seq = None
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
        tail = self._text_tail + data
        # 只保留可能尚未读完的关键字，避免旧日志持续刷新链路状态。
        self._text_tail = tail[-224:]
        matches = list(re.finditer(rb"\[bridge\] [ -~]{0,190}?\bpeer=(linked|none)(?=[\r\n])|\[bridge\] peer lost", tail))
        if not matches:
            return
        match = matches[-1]
        self._text_tail = tail[match.end():][-224:]
        self._peer_ts = time.monotonic()
        linked = match.group(1) == b"linked"
        if self._bridge_peer is not linked:
            self._bridge_peer = linked
            self._log("桥报告无线对端已连接" if linked else "桥报告无线对端未连接",
                      "ok" if linked else "warn")

    def _rx_loop(self) -> None:
        while not self._stop.is_set():
            try:
                # 无数据时最多等 20 ms，已有字节立即读，避免等满 256 B。
                data = self.ser.read(max(1, min(1024, self.ser.in_waiting)))
            except Exception as exc:
                if not self._stop.is_set():
                    with self._lock:
                        self.err = f"串口已断开。{exc}"
                        self._log(self.err, "err")
                    self.close()
                return
            if data:
                self.receive(data)

    def receive(self, data: bytes):
        """真实串口和回放测试走同一条解析路径。"""
        with self._lock:
            self._buf += data
            if self.via_bridge:
                self._sniff_bridge(data)
            for cmd, seq, payload in decode_stream(self._buf):
                if cmd == 0x0311 and len(payload) == 60 and payload[59] == seq:
                    self._on_0311(payload)
                elif cmd == 0x0302 and payload_ok(payload, 30, 28):
                    self._on_0302(payload)
                elif cmd == 0x0310 and payload_ok(payload, 300, 66):
                    self._on_0310(payload)
                    continue
                else:
                    self.invalid_frames += 1
                    continue
                if self._last_seq is not None:
                    distance = (seq - self._last_seq) & 0xff
                    if 1 < distance < 128:
                        self.missing += distance - 1
                self._last_seq = seq

    def _mark_frame(self, mode):
        now = time.monotonic()
        self._enter_mode(mode)
        if self._rx_end and now - self._rx_end >= self.LINK_TIMEOUT_S:
            self._frame_ts.clear()
            self._last_seq = None
            self.writable = False
        self._rx_end = now
        self.rx_count += 1
        self._frame_ts.append(now)
        self._frame_ts = self._frame_ts[-100:]
        return now

    def _on_0302(self, d: bytes) -> None:
        if len(d) != 30:
            return
        pwm = struct.unpack_from("<6H", d, 2)
        self._rx_0302_ts = self._mark_frame("s3")
        with self._lock:
            for i in range(6):
                self.nan_axes[i] = not 400 <= pwm[i] <= 2600
                if self.nan_axes[i]:
                    self.pwm[i] = None
                    continue
                self.pwm[i] = pwm[i]
                self.servo[i] = (pwm[i] - self.zero[i]) * RAD_PER_PWM * self.dir[i] * self.gain[i]
                self.target[i] = self.servo[i]
                self.nan_axes[i] = False
            self.links["s3"] = True
            for k in ("radio", "c3", "f103", "can1", "can2", "uart1"):
                self.links[k] = None

    def _on_0311(self, d: bytes) -> None:
        """0x0311（F103 直通）：60 B 数据段 = 6×float32 rad + buttons(24) + flags(25) + seq(59)。

        角度**已由 F103 做完 dir/gain/零点换算**，本端直接显示，绝不再乘一次标定；
        `NaN` = 该轴不可信（舵机未接/总线超时/模糊区），沿用上一帧并在 UI 打 `--`。
        """
        if len(d) != 60:
            return
        vals = struct.unpack_from("<6f", d, 0)
        self._rx_0311_ts = self._mark_frame("f103")
        with self._lock:
            self.buttons, self.flags = d[24], d[25]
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
            # 桥日志只表示对端心跳，不能据此推断电机在跟随。
            if self._bridge_peer is not None:
                self.links["radio"] = self.links["c3"] = self._bridge_peer

    def _on_0310(self, d: bytes) -> None:
        if len(d) < 62:
            return
        self._rx_0310_ts = time.monotonic()
        for i in range(6):
            pos_urad = int.from_bytes(d[2 + 4 * i: 6 + 4 * i], "little", signed=True)
            self._motor[i] = pos_urad / 1e6
            self.temp[i] = d[50 + i]
        # 一帧回传不能分别证明每条总线都正常，不凭数值点亮 CAN/UART 灯。

    def state(self) -> dict:
        with self._lock:
            now = time.monotonic()
            age = now - self._rx_end if self._rx_end else None
            fresh = self.connected and age is not None and age < self.LINK_TIMEOUT_S
            motor_ok = (self.connected and self._rx_0310_ts > 0 and
                        now - self._rx_0310_ts < self.LINK_TIMEOUT_S)
            if not fresh:
                self.writable = False
            ts = self._frame_ts
            hz = 0.0
            if fresh and len(ts) >= 2 and ts[-1] > ts[0]:
                hz = (len(ts) - 1) / (ts[-1] - ts[0])
            snap = super().state()
            f103 = self.link_mode == "f103"
            peer = self._bridge_peer if fresh and now - self._peer_ts <= 11 else None
            links = {k: None for k in self.links}
            links["s3"] = fresh if self.via_bridge else None
            links["f103"] = fresh if f103 else None
            links["radio"] = links["c3"] = peer
            for i, j in enumerate(snap["joints"]):
                valid = fresh and not self.nan_axes[i]
                ang = self.servo[i] if valid else None
                m = self._motor[i] if motor_ok else None
                j["servo"] = j["target"] = None if ang is None else round(ang, 4)
                j["pos"] = None if m is None else round(m, 4)
                j["err"] = None if m is None or ang is None else round(ang - m, 4)
                if f103 or not fresh:
                    j["pwm"] = j["zero"] = j["dir"] = j["gain"] = None
            bad = sum(self.nan_axes)
            if self.connected:
                if not fresh:
                    self.err = ("未收到有效角度帧，请核对设备和端口。F103 原生 USB 默认不镜像数据。"
                                if age is None else "角度帧已超时，已锁定写入，三维图仅显示上次姿态。")
                elif bad:
                    self.err = f"{bad} 轴不可信，已隐藏无效角度，模型保留这些轴的上次姿态。"
                else:
                    self.err = ""
            snap.update(mode="real", connected=self.connected, port=self.port, links=links,
                        link_mode=self.link_mode or "unknown", via_bridge=self.via_bridge,
                        nan_axes=list(self.nan_axes), cal_source="f103" if f103 else "client",
                        air_peer=peer, fw_writes=self._fw_writes, rx_hz=round(hz, 1),
                        hz=round(hz, 1), rx=self.rx_count, fresh=fresh, latency_ms=None,
                        age_ms=None if age is None else round(age * 1000, 1),
                        seq=self._last_seq if fresh else None,
                        buttons=self.buttons if fresh and f103 else None,
                        flags=self.flags if fresh and f103 else None,
                        missing=self.missing, invalid_frames=self.invalid_frames, error=self.err,
                        motor_fresh=motor_ok, writable=self.writable)
            return snap

    # 下行只在有新鲜 0x0311，且本次连接经用户明确解锁后允许。
    @validated_cmd
    def cmd(self, name: str, payload: dict) -> dict:
        if name in ("estop", "enable", "disable", "clear_fault"):
            if name == "estop":
                self.estop = True
                self.writable = False
            elif name == "clear_fault":
                self.estop = False
            msg = "仅本地标记，未发送硬件急停、使能或失能指令。"
            self._log(msg, "warn")
            return {"ok": True, "local_only": True, "msg": msg}
        if name == "lock":
            self.writable = False
            self._log("已锁定本次连接的参数写入")
            return {"ok": True, "local_only": True}
        if not self.connected or time.monotonic() - self._rx_end >= self.LINK_TIMEOUT_S:
            self.writable = False
            return {"ok": False, "msg": "未收到新鲜的角度数据，已锁定参数写入。"}
        if self.link_mode == "s3" and name in ("set_zero", "set_dir", "set_gain"):
            i, v = payload["i"], payload["v"]
            {"set_zero": self.zero, "set_dir": self.dir, "set_gain": self.gain}[name][i] = v
            msg = f"{JOINT_KEYS[i]} 仅调整本次会话的本地换算，未下发。"
            self._log(msg, "warn")
            return {"ok": True, "local_only": True, "msg": msg}
        if self.link_mode != "f103":
            return {"ok": False, "msg": "当前链路不支持 F103 命令。"}
        if name == "unlock" and payload.get("port") == self.port and not self.estop:
            self.writable = True
            self._log("已允许本次连接下发 F103 标定命令。串口无执行回执。", "warn")
            return {"ok": True, "local_only": True}
        if not self.writable or self.estop:
            return {"ok": False, "msg": "当前只读，请先核对端口和固件版本。"}
        if name == "resync" and any(self.nan_axes):
            return {"ok": False, "msg": "存在不可信的关节，未发送六轴置零。"}
        return self._cmd_f103(name, payload)

    def _fw_write(self, lines: list[str]) -> tuple[bool, str]:
        """透明桥和直连用裸行，旧控制台桥可显式启用 > 前缀。"""
        if self.ser is None:
            return False, "串口未打开"
        prefix = ">" if self.bridge_prefix else ""
        try:
            for line in lines:
                data = (prefix + line + "\r\n").encode("ascii")
                if self.ser.write(data) != len(data):
                    self.writable = False
                    return False, "串口未完整写入，请检查设备后重新连接"
                self._fw_writes += 1
        except Exception as exc:  # noqa: BLE001
            self.writable = False
            return False, str(exc)
        return True, ""

    def _cmd_f103(self, name: str, payload: dict) -> dict:
        """F103 有真正的控制台：命令真下发；但链路**无回读**，成功与否看下一帧角度。"""
        lines: list[str] = []
        note = ""
        if name == "console":
            line = str(payload.get("line", ""))
            if not line.isascii() or not line.isprintable() or len(line) > 64:
                return {"ok": False, "msg": "请输入一条简短的 ASCII 命令。"}
            line = line.strip()
            parts = line.split()
            if not parts:
                return {"ok": False, "msg": "请输入命令。"}
            op = parts[0]
            if op == "!bridgeprefix" and line in ("!bridgeprefix", "!bridgeprefix 0", "!bridgeprefix 1"):
                if len(parts) == 2:
                    self.bridge_prefix = parts[1] == "1"
                msg = "桥前缀" + ("已开启" if self.bridge_prefix else "已关闭")
                self._log(msg)
                return {"ok": True, "local_only": True, "msg": msg}
            if op in ("dir", "zeroset", "gain") and len(parts) == 3:
                cmd = {"dir": "set_dir", "zeroset": "set_zero", "gain": "set_gain"}[op]
                if not re.fullmatch(r"[0-5]", parts[1]) or not re.fullmatch(r"[-+]?\d+(?:\.\d+)?", parts[2]):
                    return {"ok": False, "msg": "关节编号或参数格式不正确。"}
                return self.cmd(cmd, {"i": int(parts[1]), "v": float(parts[2])})
            if line == "save":
                return self.cmd("save", {})
            if re.fullmatch(r"zero [0-5]", line):
                if self.nan_axes[int(line[-1])]:
                    return {"ok": False, "msg": "当前轴读数不可信，未发送置零。"}
            elif line not in ("stats", "stat", "link", "zeroq", "dir", "help"):
                return {"ok": False, "msg": "网页版只提供状态查询、标定和保存命令。"}
            lines = [line]
            note = line
        elif name == "resync":
            lines = [f"zero {i}" for i in range(6)]
            note = "请求将六轴当前位置设为零点"
        elif name in ("set_zero", "set_dir", "set_gain"):
            i = int(payload.get("i", 0))
            v = payload.get("v")
            if not 0 <= i < 6:
                return {"ok": False, "msg": f"关节序号非法：i={i}"}
            if name == "set_zero":
                pwm = int(v)
                if not 400 <= pwm <= 2600:
                    return {"ok": False, "msg": "零点 PWM 必须 400..2600"}
                lines = [f"zeroset {i} {pwm}"]
                note = f"{JOINT_KEYS[i]} 请求设置零点 {pwm}"
            elif name == "set_dir":
                d = int(v)
                if d not in (-1, 1):
                    return {"ok": False, "msg": "方向只能 ±1"}
                lines = [f"dir {i} {d}"]
                note = f"{JOINT_KEYS[i]} 方向 {d:+d}"
            else:
                g = float(v)
                if not 0.01 <= g <= 100.0:
                    return {"ok": False, "msg": "gain 必须 0.01..100"}
                lines = [f"gain {i} {g:.3f}"]
                note = f"{JOINT_KEYS[i]} 比例 {g:.3f}"
        elif name == "save":
            lines = ["save"]
            note = "save（F103 参数落 flash）"
        elif name == "release":
            return {"ok": False, "msg": "网页版不提供释力指令。"}
        else:
            return {"ok": False, "msg": f"未知命令 {name}"}

        ok, why = self._fw_write(lines)
        if not ok:
            self._log(f"下发失败（{note}）：{why}", "err")
            return {"ok": False, "msg": f"串口写入失败：{why}"}
        msg = f"已写入串口 · {note}。无回执，尚未确认执行。"
        self._log(msg, "warn")
        return {"ok": True, "sent": True, "confirmed": False, "msg": msg}


def find_ports() -> list[dict]:
    """列出串口，并按 VID/PID 标注设备身份，供 UI 自动选中控制器。

    已知设备（本项目，按推荐优先级排序）：
      0x303A:0x1001  Espressif        → ESP32 桥候选，默认不加 `>` 前缀
      0x0483:0x5740  STM32 CDC        → F103 裸 USB 直连（台架调试）：命令裸行下发
      0x1A86:0x55D3  CH343            → ESP-NOW 桥 / 电机侧 C3（不是控制器）
      0xFAED:0x4870  Horco CMSIS-DAP  → DAP 调试器（不是串口设备）
      无 VID                          → macOS 内置端口（debug-console / 蓝牙），永远不选
    """
    KNOWN = {
        (0x303A, 0x1001): ("ESP32 USB（可能是 S3 桥）", "bridge", 0),
        (0x0483, 0x5740): ("STM32 串口（F103 或 C 板，需核对）", "f103", 1),
        (0x1A86, 0x55D3): ("ESP-NOW 桥（C3）", "other", 2),
        (0xFAED, 0x4870): ("DAP 调试器", "other", 3),
    }
    try:
        from serial.tools import list_ports  # type: ignore
        ports = list_ports.comports()
    except Exception:
        return []
    out = []
    for p in ports:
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
    if not (PC / "web_viewer" / "index.html").is_file():
        return None
    try:
        from web_viewer.server import ViewerServer  # type: ignore

        # 优先用"我自己的臂"（STEP 转出来的 URDF），没有就回退开源 B601
        model = UI_DIR / "models" / "arm2"
        if not model.is_dir():
            web = PC / "web_viewer"
            model = web / "models" / "rebot"
            if not model.is_dir():
                model = web / "models" / "demo"
        try:
            VIEWER = ViewerServer(str(model), None, VIEWER_PORT)
        except OSError:
            VIEWER = ViewerServer(str(model), None, 0)
        VIEWER.httpd.read_only = True
        VIEWER.start()
        print(f"三维服务 {VIEWER.url}  模型 {model.name}")
        return VIEWER.url
    except (Exception, SystemExit) as exc:
        print(f"3D 视图启动失败（不影响主界面）：{exc}")
        VIEWER = None
        return None


def push_viewer_angles(joints) -> None:
    """把当前关节角推给 3D 查看器（进程内直接改全局，不走 HTTP）。"""
    if VIEWER is None:
        return
    from web_viewer import server as vs
    with vs.LOCK:
        for i, joint in enumerate(joints[:6]):
            val = joint["pos"] if joint.get("pos") is not None else joint.get("servo")
            if val is not None and math.isfinite(val):
                vs.ANGLES[i] = float(val)


# --------------------------------------------------------------------------- #
#  HTTP
# --------------------------------------------------------------------------- #
BACKEND: MockBackend = MockBackend()
BACKEND_LOCK = threading.RLock()


def connect(body):
    global BACKEND
    mode = body.get("mode")
    port = body.get("port")
    with BACKEND_LOCK:
        previous = BACKEND
        if mode == "mock":
            new = MockBackend()
        elif mode == "real" and isinstance(port, str) and port:
            if isinstance(previous, RealBackend) and previous.port == port and previous.connected:
                previous.cmd("lock", {})
                return {"ok": True, "mode": mode, "port": port}
            if port not in [p["device"] for p in find_ports() if p["rank"] != 99]:
                return {"ok": False, "msg": "设备不在当前串口列表，请刷新后核对。"}
            new = RealBackend(port)
            if not new.connected:
                new.close()
                return {"ok": False, "msg": new.err or "连接未建立。"}
        else:
            return {"ok": False, "msg": "请选择模拟模式或一个可用串口。"}
        BACKEND = new
        if isinstance(previous, RealBackend):
            previous.close()
        if VIEWER:
            from web_viewer import server as vs
            with vs.LOCK:
                vs.ANGLES = [0.0] * 6
        return {"ok": True, "mode": mode, "port": new.port}


def snapshot(push=False):
    with BACKEND_LOCK:
        snap = BACKEND.state()
        if push:
            push_viewer_angles(snap["joints"])
        return snap


def static_file(root, rel):
    try:
        if "\\" in rel or ":" in rel or "\x00" in rel or ".." in rel.split("/"):
            return None
        file = (root / rel).resolve()
        if file.is_relative_to(root.resolve()) and file.is_file():
            return file
    except (OSError, ValueError):
        pass
    return None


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
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN" if ctype == "text/html" else "DENY")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj: dict, code: int = 200) -> None:
        self._send(code, json.dumps(obj, ensure_ascii=False, allow_nan=False).encode())

    def _read_json(self):
        n = int(self.headers.get("Content-Length", "0"))
        if not 0 < n <= 4096 or self.headers.get_content_type() != "application/json":
            raise ValueError
        self.connection.settimeout(3.0)
        obj = json.loads(self.rfile.read(n).decode("utf-8"))
        if not isinstance(obj, dict):
            raise ValueError
        return obj

    def do_GET(self) -> None:
        if not self.server.accepts_host(self.headers.get("Host", "")):
            self._json({"ok": False}, 403)
            return
        path = unquote(urlparse(self.path).path)
        if path == "/api/health":
            self._json(self.server.info)
            return
        if path == "/api/state":
            self._json(snapshot(push=True))
            return
        if path == "/api/stream":
            # SSE 只推界面快照，独立于串口接收频率。
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()
            period = 1.0 / 60.0
            k = 0
            # 按单调时钟调度，落后时不补发过期快照。
            next_t = time.perf_counter()
            try:
                while True:
                    snap = snapshot(push=k % 3 == 0)
                    k += 1
                    body = json.dumps(snap, ensure_ascii=False, allow_nan=False).encode()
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
            preview = UI_DIR / "models" / "arm2" / "preview"
            lite = (UI_DIR / "models" / "arm" / "arm_model.json").is_file()
            url = VIEWER.url + "?follow=1&embed=1" if VIEWER else "/arm3d.html?embed=1" if lite else None
            self._json({"url": url, "approx": not VIEWER and lite,
                        "preview": bool(VIEWER) and all((preview / f"{stem}.stl").is_file()
                                                       for stem in ["base", *JOINT_KEYS])})
            return
        if path == "/api/ports":
            self._json({"ports": find_ports()})
            return
        rel = "index.html" if path in ("/", "") else path.lstrip("/")
        if path.startswith("/lib/"):
            f = (static_file(PC / "web_viewer" / "lib", path[5:]) or
                 static_file(PC / "pages" / "lib", path[5:]) or static_file(UI_DIR / "lib", path[5:]))
        elif path.startswith("/models/"):
            f = static_file(UI_DIR / "models", path[8:])
        else:
            f = static_file(UI_DIR, rel)
        if f is None:
            self._send(404, b"not found", "text/plain")
            return
        ctype = {
            ".html": "text/html",
            ".stl": "model/stl",
            ".json": "application/json",
            ".css": "text/css",
            ".js": "application/javascript",
            ".svg": "image/svg+xml",
            ".png": "image/png",
            ".woff2": "font/woff2",
        }.get(f.suffix, "application/octet-stream")
        self._send(200, f.read_bytes(), ctype)

    def do_POST(self) -> None:
        host = self.headers.get("Host", "")
        origin = self.headers.get("Origin")
        if (not self.server.accepts_host(host) or (origin and origin != f"http://{host}")
                or self.headers.get("Sec-Fetch-Site", "same-origin") not in ("same-origin", "none")):
            self._json({"ok": False, "msg": "只接受本地客户端的请求。"}, 403)
            return
        path = urlparse(self.path).path
        try:
            body = self._read_json()
        except (ValueError, OSError, RecursionError):
            self._json({"ok": False, "msg": "请求必须是有效的 JSON 对象。"}, 400)
            return
        if path == "/api/cmd":
            with BACKEND_LOCK:
                if isinstance(BACKEND, RealBackend) and body.get("session") != BACKEND.session_id:
                    res = {"ok": False, "msg": "设备会话已切换，请重新核对端口。"}
                else:
                    res = BACKEND.cmd(str(body.get("cmd", "")), body)
            self._json(res)
        elif path == "/api/connect":
            self._json(connect(body))
        elif path == "/api/shutdown" and self.server.can_stop(self.headers.get("X-Arm-Stop", "")):
            self._json({"ok": True})
            self.server.shutdown()
        else:
            self._json({"ok": False, "msg": "unknown"}, 404)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=0)
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("端口超出范围")
    srv = LocalService.bind_port(args.port, Handler)
    try:
        start_viewer()
        srv.publish()
        print(f"机械臂客户端已启动  http://{HOST}:{srv.server_port}/")
        srv.serve_forever(poll_interval=0.1)
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
        with BACKEND_LOCK:
            if isinstance(BACKEND, RealBackend):
                BACKEND.close()
        if VIEWER:
            VIEWER.stop()
        srv.forget()


if __name__ == "__main__":
    main()
