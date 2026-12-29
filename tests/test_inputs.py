"""T1 输入事件层：键位/鼠标/手柄映射与端到端判据（零丢失、P99 < 20 ms）。

跑法：python3 -m unittest tests.test_inputs -v
"""

import os
import sys
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import client_web.inputs as inp  # noqa: E402


def pump(events, hz=200):
    """不起线程，手动 drain：验证聚合语义用。"""
    hub = inp.InputHub(hz=hz)
    for ev in events:
        hub.submit(ev)
    return hub, hub.drain()


class TestProtocolBits(unittest.TestCase):
    def test_bit_order_matches_protocol(self):
        # 通信协议 V1.0.0 §2.2.1：bit0..15 = W S A D Shift Ctrl Q E R F G Z X C V B
        self.assertEqual(inp.KEY_BITS, ("W", "S", "A", "D", "SHIFT", "CTRL", "Q", "E",
                                        "R", "F", "G", "Z", "X", "C", "V", "B"))
        self.assertEqual(inp.KEY_INDEX["B"], 15)
        self.assertEqual(inp.KEY_INDEX["SHIFT"], 4)


class TestAggregate(unittest.TestCase):
    def test_key_down_up_mask(self):
        hub, frame = pump([inp.InputEvent("key", "W", 1), inp.InputEvent("key", "D", 1)])
        self.assertEqual(frame["keyboard_value"], 0b1001)
        hub.submit(inp.InputEvent("key", "W", 0))
        self.assertEqual(hub.drain()["keyboard_value"], 0b1000)

    def test_key_repeat_does_not_double(self):
        events = [inp.InputEvent("key", "SHIFT", 1)] * 3
        _, frame = pump(events)
        self.assertEqual(frame["keyboard_value"], 1 << 4)

    def test_unknown_key_ignored(self):
        _, frame = pump([inp.InputEvent("key", "F13", 1)])
        self.assertEqual(frame["keyboard_value"], 0)

    def test_mouse_delta_accumulates_and_resets(self):
        hub, frame = pump([inp.InputEvent("mouse", "x", 3.4),
                           inp.InputEvent("mouse", "x", 2.2),
                           inp.InputEvent("mouse", "y", -1.4),
                           inp.InputEvent("wheel", "z", 2)])
        self.assertEqual((frame["mouse_x"], frame["mouse_y"], frame["mouse_z"]), (6, -1, 2))
        self.assertEqual(hub.drain(), {"mouse_x": 0, "mouse_y": 0, "mouse_z": 0,
                                       "left_button_down": False, "right_button_down": False,
                                       "mid_button_down": False, "keyboard_value": 0})

    def test_buttons(self):
        hub, frame = pump([inp.InputEvent("button", "L", 1), inp.InputEvent("button", "M", 1)])
        self.assertTrue(frame["left_button_down"])
        self.assertTrue(frame["mid_button_down"])
        self.assertFalse(frame["right_button_down"])
        hub.submit(inp.InputEvent("button", "L", 0))
        self.assertFalse(hub.drain()["left_button_down"])


class TestOverflow(unittest.TestCase):
    def test_queue_full_counts_dropped(self):
        hub = inp.InputHub(hz=200, capacity=4)
        for i in range(6):
            hub.submit(inp.InputEvent("mouse", "x", 1))
        self.assertEqual(hub.dropped, 2)
        self.assertEqual(hub.received, 4)


class TestGamepad(unittest.TestCase):
    def test_stick_maps_to_mouse_delta(self):
        m = inp.GamepadMapper()
        got = []
        m.poll({0: 1.0, 1: 0.0}, set(), set(), dt=0.1, submit=got.append)
        self.assertTrue(got)
        self.assertEqual(got[0].kind, "mouse")
        self.assertGreater(got[0].value, 0)

    def test_deadzone_suppresses_jitter(self):
        m = inp.GamepadMapper(deadzone=0.2)
        got = []
        m.poll({0: 0.1, 1: -0.1}, set(), set(), dt=0.1, submit=got.append)
        self.assertEqual(got, [])

    def test_button_and_dpad_to_keys(self):
        m = inp.GamepadMapper()
        got = []
        m.poll({}, {0}, set(), dt=0.1, submit=got.append)     # 0 → SHIFT
        m.poll({}, set(), {"up"}, dt=0.1, submit=got.append)  # up → W
        names = [(e.kind, e.code, e.value) for e in got]
        self.assertIn(("key", "SHIFT", 1), names)   # 第一次按下
        self.assertIn(("key", "SHIFT", 0), names)   # 第二次已松开
        self.assertIn(("key", "W", 1), names)       # dpad 上 → W
        got.clear()
        m.poll({}, set(), set(), dt=0.1, submit=got.append)   # 松开 dpad → W 抬起
        self.assertEqual({(e.code, e.value) for e in got}, {("W", 0)})


class TestBench(unittest.TestCase):
    def test_1000_events_zero_loss_p99_under_20ms(self):
        st = inp.bench(n=1000, hz=120, capture_hz=1000.0)
        self.assertEqual(st["received"], 1000)
        self.assertEqual(st["dropped"], 0)
        self.assertLess(st["p99_ms"], 20.0, st)
        self.assertTrue(st["ok"], st)


if __name__ == "__main__":
    unittest.main()
