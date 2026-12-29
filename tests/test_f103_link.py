"""F103 直通链路：0x0311 解析、NaN 轴、命令前缀与下发字节。

跑法：python3 -m unittest tests.test_f103_link -v
"""
import io
import math
import os
import struct
import sys
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import client_web.host as host  # noqa: E402


def make_backend(via_bridge=True, bridge_prefix=False):
    """不碰真串口地造一个 RealBackend（跳过 __init__ 的 open/线程）。"""
    b = host.RealBackend.__new__(host.RealBackend)
    host.MockBackend.__init__(b)
    b.logs.clear()
    b.mode = "real"
    b.port = "/dev/fake"
    b.connected = True
    b.ser = io.BytesIO()
    b._stop = None
    b._rx_end = 0.0
    b._frame_ts = []
    b._motor = [None] * 6
    b._rx_0302_ts = 0.0
    b._rx_0311_ts = 0.0
    b._rx_0310_ts = 0.0
    b.link_mode = ""
    b.nan_axes = [False] * 6
    b._bridge_peer = None
    b._text_tail = b""
    b.via_bridge = via_bridge
    b.bridge_prefix = bridge_prefix
    b._fw_writes = 0
    b._mode_logged = ""
    b.temp = [0.0] * 6
    b._buf = bytearray()
    b.links = {k: False for k in b.links}
    b.enabled = True
    # 这里验证已经明确解锁后的原始下行字节，默认只读另有独立回归。
    b.writable = True
    b.estop = False
    return b


def payload0311(angles):
    d = bytearray(60)
    for i, a in enumerate(angles):
        struct.pack_into("<f", d, i * 4, a)
    d[24] = 0
    d[25] = 0
    d[59] = 7
    return bytes(d)


class Test0311(unittest.TestCase):
    def test_mode_and_angles(self):
        b = make_backend()
        b._on_0311(payload0311([0.1, -0.2, 0.3, -0.4, 0.5, -0.6]))
        self.assertEqual(b.link_mode, "f103")
        st = b.state()
        self.assertEqual(st["link_mode"], "f103")
        self.assertEqual(st["cal_source"], "f103")
        for i, want in enumerate([0.1, -0.2, 0.3, -0.4, 0.5, -0.6]):
            j = st["joints"][i]
            self.assertAlmostEqual(j["servo"], want, places=4)
            self.assertAlmostEqual(j["target"], want, places=4)
            self.assertIsNone(j["pwm"])          # 直通帧没有 PWM
            self.assertIsNone(j["pos"])          # 没收到 0x0310
        # 直通模式只点亮可观测的链路，下游未知 → None（UI 显示灰）
        self.assertTrue(st["links"]["s3"])
        for k in ("radio", "c3", "can1", "can2", "uart1"):
            self.assertIsNone(st["links"][k])

    def test_nan_axis_keeps_last_value_and_flags(self):
        b = make_backend()
        b._on_0311(payload0311([0.1] * 6))
        b._on_0311(payload0311([float("nan"), 0.2, 0.3, 0.4, 0.5, 0.6]))
        st = b.state()
        self.assertEqual(st["nan_axes"], [True, False, False, False, False, False])
        self.assertIsNone(st["joints"][0]["servo"])      # UI 显示 --
        self.assertAlmostEqual(st["joints"][1]["servo"], 0.2, places=4)
        self.assertIn("不可信", b.err)

    def test_motor_frame_makes_err(self):
        b = make_backend()
        b._on_0311(payload0311([0.5] * 6))
        # 0x0310：6 路 int32 微弧度（偏移 2）
        d = bytearray(62)
        for i in range(6):
            struct.pack_into("<i", d, 2 + 4 * i, int(0.4 * 1e6))
        d[50:56] = b"\x00" * 6
        b._on_0310(bytes(d))
        st = b.state()
        self.assertAlmostEqual(st["joints"][0]["pos"], 0.4, places=3)
        self.assertAlmostEqual(st["joints"][0]["err"], 0.1, places=3)

    def test_no_seconds_calibration(self):
        """F103 帧里的角度已含零点，客户端再乘标定就会错——这里锁死这个行为。"""
        b = make_backend()
        b.zero = [1000] * 6
        b.gain = [2.0] * 6
        b.dir = [-1] * 6
        b._on_0311(payload0311([0.25] * 6))
        self.assertAlmostEqual(b.state()["joints"][0]["servo"], 0.25, places=4)


class TestCommands(unittest.TestCase):
    def test_bridge_prefix(self):
        b = make_backend(via_bridge=True, bridge_prefix=True)
        b._on_0311(payload0311([0.0] * 6))
        r = b.cmd("set_zero", {"i": 2, "v": 1500})
        self.assertTrue(r["ok"])
        self.assertEqual(b.ser.getvalue(), b">zeroset 2 1500\r\n")

    def test_direct_no_prefix(self):
        b = make_backend(via_bridge=False)
        b._on_0311(payload0311([0.0] * 6))
        b.cmd("set_dir", {"i": 0, "v": -1})
        self.assertEqual(b.ser.getvalue(), b"dir 0 -1\r\n")

    def test_resync_sends_six_zero_lines(self):
        b = make_backend()
        b._on_0311(payload0311([0.0] * 6))
        b.cmd("resync", {})
        lines = b.ser.getvalue().decode().split("\r\n")[:-1]
        self.assertEqual(lines, [f"zero {i}" for i in range(6)])

    def test_gain_format(self):
        b = make_backend()
        b._on_0311(payload0311([0.0] * 6))
        b.cmd("set_gain", {"i": 5, "v": 1.25})
        self.assertEqual(b.ser.getvalue(), b"gain 5 1.250\r\n")

    def test_console_passthrough(self):
        b = make_backend()
        b._on_0311(payload0311([0.0] * 6))
        b.cmd("console", {"line": "stats"})
        self.assertEqual(b.ser.getvalue(), b"stats\r\n")

    def test_bridgeprefix_toggle_is_local(self):
        """!bridgeprefix 1 只改本地开关，不把这一行发给 F103。"""
        b = make_backend(via_bridge=True)
        b._on_0311(payload0311([0.0] * 6))
        r = b.cmd("console", {"line": "!bridgeprefix 1"})
        self.assertTrue(r["ok"])
        self.assertTrue(b.bridge_prefix)
        self.assertEqual(b.ser.getvalue(), b"")
        b.cmd("set_dir", {"i": 1, "v": -1})
        self.assertEqual(b.ser.getvalue(), b">dir 1 -1\r\n")

    def test_release_refused(self):
        b = make_backend()
        b._on_0311(payload0311([0.0] * 6))
        r = b.cmd("release", {})
        self.assertFalse(r["ok"])
        self.assertEqual(b.ser.getvalue(), b"")

    def test_estop_local_only(self):
        b = make_backend()
        b._on_0311(payload0311([0.0] * 6))
        r = b.cmd("estop", {})
        self.assertTrue(r["ok"])
        self.assertTrue(b.estop)
        self.assertEqual(b.ser.getvalue(), b"")   # 绝不偷偷发 release

    def test_range_checks(self):
        b = make_backend()
        b._on_0311(payload0311([0.0] * 6))
        self.assertFalse(b.cmd("set_zero", {"i": 0, "v": 100})["ok"])
        self.assertFalse(b.cmd("set_dir", {"i": 0, "v": 0})["ok"])
        self.assertFalse(b.cmd("set_gain", {"i": 0, "v": 0})["ok"])
        self.assertFalse(b.cmd("nope", {})["ok"])
        self.assertEqual(b.ser.getvalue(), b"")


class TestBridgeAir(unittest.TestCase):
    """桥 v2 的空口副路：从字节流捞 peer=linked 后，ESP-NOW/C3 两格要亮。"""

    def test_peer_linked_lights_pills(self):
        b = make_backend()
        b._sniff_bridge(b"[bridge] up=1 down=0 air=385 fail=0 peer=linked\n")
        self.assertIs(b._bridge_peer, True)
        b._on_0311(payload0311([0.1] * 6))
        self.assertIs(b.links["radio"], True)
        self.assertIs(b.links["c3"], True)
        self.assertIs(b.links["can1"], None)   # 下游仍不可观测

    def test_peer_none_greys_pills(self):
        b = make_backend()
        b._sniff_bridge(b"peer=linked")        # 先亮
        b._sniff_bridge(b"[bridge] air=0 peer=none\n")
        self.assertIs(b._bridge_peer, False)
        b._on_0311(payload0311([0.0] * 6))
        self.assertIs(b.links["radio"], False)

    def test_no_bridge_text_keeps_unknown(self):
        b = make_backend()
        b._on_0311(payload0311([0.0] * 6))
        self.assertIsNone(b.links["radio"])
        self.assertIsNone(b._bridge_peer)


if __name__ == "__main__":
    unittest.main()
