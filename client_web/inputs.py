"""T1 输入事件层：键鼠 + 手柄 → 统一「键鼠语义」。

「键鼠语义」照抄官方 KeyboardMouseControl 的七个字段（通信协议 V1.0.0 §2.2.1 p.50-51）：
    mouse_x/mouse_y/mouse_z (int32 速度)、左/右/中键 (bool)、
    keyboard_value (uint32，实际只用 bit0..15)

本模块只用标准库：事件模型 + 聚合状态 + 固定频率泵 + MockSource（测试/回放）。
真机捕获（pynput 键鼠、pygame 手柄）在文件末尾，属于可选扩展：没装只会缺这两个 Source。
"""

import json
import sys
import threading
import time
from collections import deque

# ---------------------------------------------------------------- 协议常量
# 官方 bit0..15 顺序（逐条核对 zz_通信协议.txt:2520 起）
KEY_BITS = ("W", "S", "A", "D", "SHIFT", "CTRL", "Q", "E", "R", "F",
            "G", "Z", "X", "C", "V", "B")
KEY_INDEX = {name: bit for bit, name in enumerate(KEY_BITS)}

MOUSE_BUTTONS = ("L", "R", "M")


class InputEvent:
    """一次原始输入。t = time.monotonic() 捕获时刻，用于算端到端延迟。

    kind: key(键入/抬起) | mouse(位移增量) | wheel(滚轮增量) | button(鼠标键)
    """

    __slots__ = ("t", "kind", "code", "value")

    def __init__(self, kind, code, value, t=None):
        self.t = time.monotonic() if t is None else t
        self.kind = kind
        self.code = code
        self.value = value

    def __repr__(self):
        return f"InputEvent({self.kind},{self.code},{self.value})"


class KeyMouseState:
    """聚合状态：按键位掩码 + 待发送的鼠标增量 + 鼠标键。"""

    def __init__(self):
        self.keys = 0
        self.mx = 0.0
        self.my = 0.0
        self.mz = 0.0
        self.buttons = set()

    def apply(self, ev):
        if ev.kind == "key":
            bit = KEY_INDEX.get(ev.code)
            if bit is None:
                return
            if ev.value:
                self.keys |= 1 << bit
            else:
                self.keys &= ~(1 << bit)
        elif ev.kind == "mouse":
            if ev.code == "x":
                self.mx += ev.value
            elif ev.code == "y":
                self.my += ev.value
            else:
                self.mz += ev.value
        elif ev.kind == "wheel":
            self.mz += ev.value
        elif ev.kind == "button":
            if ev.code in MOUSE_BUTTONS:
                (self.buttons.add if ev.value else self.buttons.discard)(ev.code)

    def peek(self):
        return {"mouse_x": int(round(self.mx)), "mouse_y": int(round(self.my)),
                "mouse_z": int(round(self.mz)), "left_button_down": "L" in self.buttons,
                "right_button_down": "R" in self.buttons, "mid_button_down": "M" in self.buttons,
                "keyboard_value": self.keys}

    def take(self):
        """取一帧快照并清掉鼠标增量（按键状态是持久的，不清）。"""
        frame = self.peek()
        self.mx = self.my = self.mz = 0.0
        return frame


class InputHub:
    """固定频率泵：consume 事件 → 聚合 → 每 tick 吐一帧「键鼠语义」。

    on_frame(frame, stats) 每个 tick 回调一次；frame 即 KeyMouseState.take() 的结果。
    """

    def __init__(self, hz=120, on_frame=None, capacity=4096):
        self.hz = hz
        self.on_frame = on_frame
        self._cap = capacity
        self._q = deque()
        self._lock = threading.Lock()
        self._sources = []
        self._state = KeyMouseState()
        self.dropped = 0          # 队列满被丢弃的事件数（判据要求 0）
        self.received = 0         # 进入队列的事件数
        self.frames = 0           # 已输出帧数
        self.latencies = deque(maxlen=8192)  # 每个事件的 捕获→出帧 延迟(ms)
        self._stop = threading.Event()
        self._thr = None
        self._t_start = None

    # ---------------------------------------------------------- 事件入口
    def add_source(self, src):
        self._sources.append(src)
        return src

    def submit(self, ev):
        with self._lock:
            if len(self._q) >= self._cap:
                self.dropped += 1
                return False
            self._q.append(ev)
            self.received += 1
            return True

    def drain(self, now=None):
        """消费队列 → 更新状态并返回该帧（线程内用）。"""
        now = time.monotonic() if now is None else now
        with self._lock:
            batch = list(self._q)
            self._q.clear()
        for ev in batch:
            self._state.apply(ev)
            self.latencies.append((now - ev.t) * 1000.0)
        frame = self._state.take()
        self.frames += 1
        return frame

    # ---------------------------------------------------------- 线程
    def start(self):
        if self._thr:
            return self
        self._t_start = time.monotonic()
        self._thr = threading.Thread(target=self._run, name="input-hub", daemon=True)
        self._thr.start()
        return self

    def stop(self):
        self._stop.set()
        if self._thr:
            self._thr.join(timeout=1.0)
            self._thr = None

    def _run(self):
        period = 1.0 / float(self.hz)
        next_t = time.monotonic()
        while not self._stop.is_set():
            now = time.monotonic()
            for src in self._sources:
                try:
                    src.poll(self.submit)
                except Exception:  # 单个 Source 崩了不拖垮泵
                    pass
            frame = self.drain()
            if self.on_frame:
                try:
                    self.on_frame(frame, self.stats())
                except Exception:
                    pass
            next_t += period
            sleep = next_t - time.monotonic()
            if sleep > 0:
                time.sleep(sleep)
            else:              # 落后了就跟上，不补跑
                next_t = time.monotonic()

    # ---------------------------------------------------------- 指标
    def stats(self):
        lat = sorted(self.latencies)
        elapsed = (time.monotonic() - self._t_start) if self._t_start else 0.0

        def pct(p):
            if not lat:
                return 0.0
            idx = min(len(lat) - 1, int(round((len(lat) - 1) * p)))
            return lat[idx]

        return {"received": self.received, "dropped": self.dropped, "frames": self.frames,
                "hz_actual": round(self.frames / elapsed, 1) if elapsed > 0 else 0.0,
                "p50_ms": round(pct(0.50), 2), "p95_ms": round(pct(0.95), 2),
                "p99_ms": round(pct(0.99), 2), "max_ms": round(lat[-1], 2) if lat else 0.0}


class MockSource:
    """按时间表注事件：script = [(delay_s, kind, code, value), ...]（delay 升序）。

    事件的 t 取「计划捕获时刻」（t0 + delay），而不是真正提交的时刻 —— 这样
    p99 延迟里包含「等到下一个 tick 才被消费」的那段等待，和真机捕获一致。
    """

    def __init__(self, script):
        self.script = list(script)
        self._i = 0
        self._t0 = None

    def poll(self, submit):
        now = time.monotonic()
        if self._t0 is None:
            self._t0 = now
        while self._i < len(self.script) and self.script[self._i][0] <= now - self._t0:
            _delay, kind, code, value = self.script[self._i]
            submit(InputEvent(kind, code, value, t=self._t0 + _delay))
            self._i += 1


# ---------------------------------------------------------------- 手柄 → 键鼠语义
# 手感先用这套默认，等实测再调；全部可覆盖（不写死在逻辑里）
GAMEPAD_BUTTONS = {0: "SHIFT", 1: "CTRL", 2: "Z", 3: "X", 4: "Q", 5: "E",
                   6: "W", 7: "S", 8: "A", 9: "D", 10: "R", 11: "F"}
GAMEPAD_DPAD = {"up": "W", "down": "S", "left": "A", "right": "D"}


class GamepadMapper:
    """把 (axes, buttons, dpad, dt) 翻译成键鼠语义事件。

    axes: {0: 左摇杆x -1..1, 1: 左摇杆y, 2: 右摇杆x, 3: 右摇杆y}
    buttons: set[int]；dpad: set[str]；dt: 距上次 poll 的秒数
    左摇杆 → 鼠标位移增量（px/tick），右摇杆 y → 滚轮，扳机键按 GAMEPAD_BUTTONS 映射成键位。
    """

    def __init__(self, deadzone=0.12, mouse_speed=900.0, wheel_speed=6.0,
                 buttons=None, dpad=None):
        self.deadzone = deadzone
        self.mouse_speed = mouse_speed      # px/s（满摇杆）
        self.wheel_speed = wheel_speed      # 格/s
        self.buttons = GAMEPAD_BUTTONS if buttons is None else buttons
        self.dpad = GAMEPAD_DPAD if dpad is None else dpad
        self._pressed = set()
        self._dpad_on = set()

    def _axis(self, axes, i):
        v = float(axes.get(i, 0.0))
        return 0.0 if abs(v) < self.deadzone else max(-1.0, min(1.0, v))

    def poll(self, axes, buttons, dpad, dt, submit):
        now = time.monotonic()
        ax, ay = self._axis(axes, 0), self._axis(axes, 1)
        if ax or ay:
            submit(InputEvent("mouse", "x", ax * self.mouse_speed * dt, now))
            submit(InputEvent("mouse", "y", ay * self.mouse_speed * dt, now))
        wy = self._axis(axes, 3)
        if wy:
            submit(InputEvent("wheel", "z", wy * self.wheel_speed * dt, now))
        want = {self.buttons[b] for b in buttons if b in self.buttons}
        want |= {self.dpad[d] for d in dpad if d in self.dpad}
        for code in self._pressed - want:      # 抬起
            submit(InputEvent("key", code, 0, now))
        for code in want - self._pressed:      # 按下
            submit(InputEvent("key", code, 1, now))
        self._pressed = want


# ---------------------------------------------------------------- 真机捕获（可选依赖）
try:                                              # 键鼠：pynput（LGPL）
    from pynput import keyboard as _pk, mouse as _pm
    PYNPUT_OK = True
except Exception:
    PYNPUT_OK = False

try:                                              # 手柄：pygame（LGPL，走 SDL）
    import pygame as _pg
    PYGAME_OK = True
except Exception:
    PYGAME_OK = False


def _pynput_key_name(key):
    try:
        if key.char:
            return key.char.upper()
    except AttributeError:
        pass
    name = getattr(key, "name", "")
    return {"shift": "SHIFT", "shift_l": "SHIFT", "shift_r": "SHIFT",
            "ctrl": "CTRL", "ctrl_l": "CTRL", "ctrl_r": "CTRL"}.get(name, "")


class PynputSource:
    """全局键鼠捕获 → InputHub。需 pip install pynput 且系统授予辅助功能权限。"""

    def __init__(self):
        if not PYNPUT_OK:
            raise RuntimeError("pynput 未安装")
        self._kb = _pk.Listener(on_press=self._down, on_release=self._up)
        self._ms = _pm.Listener(on_move=self._move, on_click=self._click,
                                on_scroll=self._scroll)
        self._submit = None

    def _down(self, key):
        if self._submit and (n := _pynput_key_name(key)):
            self._submit(InputEvent("key", n, 1))

    def _up(self, key):
        if self._submit and (n := _pynput_key_name(key)):
            self._submit(InputEvent("key", n, 0))

    def _move(self, x, y):
        if self._submit and isinstance(self._last, tuple):
            self._submit(InputEvent("mouse", "x", x - self._last[0]))
            self._submit(InputEvent("mouse", "y", y - self._last[1]))
        self._last = (x, y)

    def _click(self, x, y, button, pressed):
        code = {"Button.left": "L", "Button.right": "R", "Button.middle": "M"}.get(str(button))
        if self._submit and code:
            self._submit(InputEvent("button", code, 1 if pressed else 0))

    def _scroll(self, x, y, dx, dy):
        if self._submit and dy:
            self._submit(InputEvent("wheel", "z", dy))

    def poll(self, submit):
        if self._submit is None:
            self._last = None
            self._kb.start()
            self._ms.start()
        self._submit = submit

    def close(self):
        self._kb.stop()
        self._ms.stop()


class GamepadSource:
    """pygame 手柄 → GamepadMapper → InputHub。需 pip install pygame。"""

    def __init__(self, mapper=None, index=0):
        if not PYGAME_OK:
            raise RuntimeError("pygame 未安装")
        _pg.init()
        _pg.joystick.init()
        self.joy = _pg.joystick.Joystick(index) if _pg.joystick.get_count() else None
        self.mapper = mapper or GamepadMapper()
        self._last = None

    def poll(self, submit):
        if self.joy is None:
            return
        now = time.monotonic()
        dt = 0.0 if self._last is None else min(0.05, now - self._last)
        self._last = now
        axes = {i: self.joy.get_axis(i) for i in range(self.joy.get_numaxes())}
        buttons = {b for b in range(self.joy.get_numbuttons()) if self.joy.get_button(b)}
        dpad = set()
        if self.joy.get_numhats():
            hx, hy = self.joy.get_hat(0)
            if hy > 0:
                dpad.add("up")
            if hy < 0:
                dpad.add("down")
            if hx < 0:
                dpad.add("left")
            if hx > 0:
                dpad.add("right")
        self.mapper.poll(axes, buttons, dpad, dt, submit)


# ---------------------------------------------------------------- 判据脚本
def bench(n=1000, hz=120, capture_hz=1000.0):
    """判据：n 次事件零丢失、端到端 P99 < 20 ms。捕获 1 kHz、泵 hz。"""
    hub = InputHub(hz=hz)
    script = []
    interval = 1.0 / capture_hz
    for i in range(n):
        # 交替按下/抬起 W、抖动鼠标，覆盖三种事件
        if i % 4 == 0:
            script.append((i * interval, "key", "W", 1))
        elif i % 4 == 1:
            script.append((i * interval, "mouse", "x", 1.5))
        elif i % 4 == 2:
            script.append((i * interval, "button", "L", 1))
        else:
            script.append((i * interval, "key", "W", 0))
    hub.add_source(MockSource(script))
    hub.start()
    deadline = time.monotonic() + 10.0
    while hub.received < n and time.monotonic() < deadline:
        time.sleep(0.01)
    time.sleep(0.15)          # 等最后一 tick 把尾部事件消费掉
    hub.stop()
    st = hub.stats()
    st["ok"] = (st["received"] == n and st["dropped"] == 0 and st["p99_ms"] < 20.0)
    return st


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    n = 1000
    if "--bench" in argv:
        i = argv.index("--bench")
        if i + 1 < len(argv) and argv[i + 1].isdigit():
            n = int(argv[i + 1])
    st = bench(n)
    print(json.dumps(st, ensure_ascii=False))
    print("PASS" if st["ok"] else "FAIL", file=sys.stderr)
    return 0 if st["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
