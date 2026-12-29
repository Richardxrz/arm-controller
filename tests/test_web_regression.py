"""Web 客户端回归。只用内存串口、临时文件和 127.0.0.1。"""
import http.client
import json
import math
from pathlib import Path
import struct
import sys
import tempfile
import threading
import time
import types
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
from client_web import host
from serial_fixture import MemorySerial


def frame(seq=1, values=(.2, -.35, .3, .4, -.5, .6), *, inner=None):
    data = bytearray(60)
    struct.pack_into("<6f", data, 0, *values)
    data[24] = 0xa5
    data[25] = 1
    data[59] = seq if inner is None else inner
    return host.encode_frame(0x0311, data, seq)


def other_frame(cmd, seq=1, bad=False):
    size, end = (30, 28) if cmd == 0x0302 else (300, 66)
    data = bytearray(size)
    if cmd == 0x0302:
        struct.pack_into("<6H", data, 2, *([1500] * 6))
    else:
        struct.pack_into("<6i", data, 2, *([500000] * 6))
    struct.pack_into("<H", data, end, host.crc16(data[:end]) ^ int(bad))
    return host.encode_frame(cmd, data, seq)


def wait_for(fn):
    end = time.monotonic() + 2
    while time.monotonic() < end:
        if fn():
            return True
        time.sleep(.005)
    return fn()


class MockTests(unittest.TestCase):
    def test_simulator_freeze_resume_and_calibration(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(host, "CAL_FILE", Path(directory) / "cal.json"):
            original = '{"zero":[1000,1000,1000,1000,1000,1000]}'
            host.CAL_FILE.write_text(original, encoding="utf-8")
            b = host.MockBackend()
            self.assertEqual(b.zero, [1500] * 6)
            b.cmd("disable", {})
            snap = b.state()
            self.assertTrue(all(x is None for x in snap["links"].values()))
            self.assertEqual(snap["joints"], b.state()["joints"])
            b.cmd("set_zero", {"i": 2, "v": 1210})
            b.cmd("set_gain", {"i": 2, "v": 2})
            b.cmd("set_dir", {"i": 2, "v": -1})
            b.cmd("enable", {})
            j = b.state()["joints"][2]
            self.assertAlmostEqual(j["servo"], (j["pwm"] - 1210) * host.RAD_PER_PWM * -2, places=4)
            b.cmd("estop", {})
            before = b.state()
            self.assertEqual(before["joints"], b.state()["joints"])
            b.cmd("clear_fault", {})
            self.assertFalse(b.state()["enabled"])
            self.assertEqual(host.CAL_FILE.read_text(encoding="utf-8"), original)

    def test_bad_settings_never_poison_json(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(host, "CAL_FILE", Path(directory) / "c.json"):
            for obj in [None, [], 3, {"zero": [0] * 6}, {"dir": [1] * 5}, {"gain": [float("nan")] * 6},
                        {"dir": [True] * 6}, {"zero": ["1500"] * 6}, {"gain": [10**400] * 6}]:
                host.CAL_FILE.write_text(json.dumps(obj), encoding="utf-8")
                self.assertEqual(host.load_cal(), {})
                json.dumps(host.MockBackend(use_calibration=True).state(), allow_nan=False)
            host.CAL_FILE.write_text(json.dumps({"dir": [-1] * 6}), encoding="utf-8-sig")
            self.assertEqual(host.load_cal()["dir"], [-1] * 6)


class WireTests(unittest.TestCase):
    def setUp(self):
        self.serial = MemorySerial()
        self.factory = unittest.mock.Mock(return_value=self.serial)
        for p in (patch.dict(sys.modules, {"serial": types.SimpleNamespace(Serial=self.factory)}),
                  patch.object(host.RealBackend, "_is_bridge_port", return_value=True),
                  patch.object(host, "load_cal", return_value={})):
            p.start()
            self.addCleanup(p.stop)
        self.b = host.RealBackend("MEM")
        self.addCleanup(self.b.close)
        self.factory.assert_called_once_with("MEM", 921600, timeout=.02, write_timeout=.25)

    def test_fragmentation_and_resync(self):
        b = self.b
        f = frame(255)
        self.assertEqual(len(f), 69)
        broken = bytearray(f)
        broken[20] ^= 1
        b.receive(b"\xa5\x2c\x01\x01\x00xxx" + broken + f[:6])
        self.assertEqual(b.state()["rx"], 0)
        b.receive(f[6:] + frame(0) + frame(3) + frame(4, inner=5))
        s = b.state()
        self.assertEqual((s["rx"], s["missing"], s["invalid_frames"]), (3, 2, 1))
        self.assertAlmostEqual(s["joints"][1]["target"], -.35)
        self.assertIsNone(s["joints"][0]["pos"])
        self.assertIsNone(s["links"]["can1"])

    def test_report_buttons_and_flags_only_for_fresh_f103(self):
        b = self.b
        b.receive(frame(233))
        s = b.state()
        self.assertEqual((s["seq"], s["buttons"], s["flags"]), (233, 0xa5, 1))
        b.receive(other_frame(0x0302, 0))
        s = b.state()
        self.assertEqual((s["seq"], s["buttons"], s["flags"]), (0, None, None))
        b.receive(frame(9))
        b._rx_end -= 1
        s = b.state()
        self.assertEqual((s["seq"], s["buttons"], s["flags"]), (None, None, None))

    def test_memory_serial_disconnect(self):
        self.serial.inject(frame())
        self.assertTrue(wait_for(lambda: self.b.rx_count == 1))
        self.serial.close()
        self.assertTrue(wait_for(lambda: not self.b.connected))
        self.assertFalse(self.b.state()["fresh"])
        self.assertTrue(self.b.err)
        self.assertFalse(self.b.writable)

    def test_13ms_frames_timeout_and_reconnect(self):
        b = self.b
        with patch.object(host, "time", wraps=time) as clock:
            for seq in range(100):
                clock.monotonic.return_value = 100 + .013 * seq
                b.receive(frame(seq))
            self.assertEqual(b.state()["hz"], 76.9)
            self.assertTrue(b.cmd("unlock", {"port": "MEM"})["ok"])
            clock.monotonic.return_value += .501
            s = b.state()
            self.assertFalse(s["fresh"] or s["writable"])
            self.assertEqual(s["hz"], 0)
            self.assertTrue(all(j["target"] is None for j in s["joints"]))
            b.receive(frame(210))
            self.assertEqual(b.state()["missing"], 0)
            self.assertFalse(b.cmd("save", {})["ok"])
            self.assertEqual(self.serial.tx, b"")

    def test_distinct_motor_and_target_freshness(self):
        b = self.b
        b.receive(other_frame(0x0310, bad=True) + other_frame(0x0302, bad=True))
        self.assertFalse(b.state()["motor_fresh"] or b.state()["fresh"])
        b.receive(other_frame(0x0310) + frame())
        j = b.state()["joints"][0]
        self.assertEqual(j["pos"], .5)
        self.assertEqual(j["err"], -.3)
        b._rx_0310_ts -= 1
        self.assertIsNone(b.state()["joints"][0]["pos"])
        self.assertTrue(b.state()["fresh"])
        b.receive(other_frame(0x0302))
        self.assertEqual(b.state()["link_mode"], "s3")
        self.assertEqual(b.state()["joints"][0]["pwm"], 1500)
        self.assertFalse(b.writable)

    def test_default_readonly_bad_inputs_and_no_ack(self):
        b = self.b
        self.assertFalse(b.cmd("unlock", {"port": "MEM"})["ok"])
        b.receive(frame())
        self.assertFalse(b.cmd("save", {})["ok"])
        self.assertFalse(b.cmd("unlock", {"port": "wrong"})["ok"])
        self.assertTrue(b.cmd("unlock", {"port": "MEM"})["ok"])
        for line in ["release", "save\r\ndir 0 1", "dir 0 1.1", "dir 1.2 -1", "gain 0 NaN",
                     "zeroset 2 1999.5", "up 1", "reboot", "help " * 20, "!bridgeprefix 7"]:
            self.assertFalse(b.cmd("console", {"line": line})["ok"], line)
        for i, v in [(-1, 1), (6, 1), (False, 1), (1, True), (0, math.inf), (0, "1"), (0, None)]:
            self.assertFalse(b.cmd("set_dir", {"i": i, "v": v})["ok"])
        self.assertEqual(self.serial.tx, b"")
        result = b.cmd("console", {"line": "dir 0 -1"})
        self.assertTrue(result["sent"])
        self.assertFalse(result["confirmed"])
        self.assertEqual(self.serial.tx, b"dir 0 -1\r\n")
        b.cmd("lock", {})
        self.assertFalse(b.cmd("save", {})["ok"])

    def test_bad_axis_and_partial_write(self):
        b = self.b
        b.receive(frame(1, [math.nan, math.inf, 0, 0, 0, 0]))
        b.cmd("unlock", {"port": "MEM"})
        self.assertFalse(b.cmd("resync", {})["ok"])
        self.assertFalse(b.cmd("console", {"line": "zero 0"})["ok"])
        self.assertIsNone(b.state()["joints"][1]["servo"])
        json.dumps(b.state(), allow_nan=False)
        b.receive(frame(2))
        self.serial.write = lambda data: len(data) - 1
        self.assertFalse(b.cmd("save", {})["ok"])
        self.assertFalse(b.writable)
        self.assertEqual(b.state()["fw_writes"], 0)

    def test_peer_only_from_complete_bridge_status(self):
        b = self.b
        b.receive(b"peer=linked\n" + frame())
        self.assertIsNone(b.state()["air_peer"])
        b.receive(b"[bridge] air=4 pe")
        b.receive(b"er=linked\n" + frame(2))
        self.assertTrue(b.state()["air_peer"])
        b._peer_ts -= 12
        b.receive(frame(3))
        self.assertIsNone(b.state()["air_peer"])

    def test_switch_modes_closes_only_previous_port(self):
        previous = host.BACKEND
        self.addCleanup(setattr, host, "BACKEND", previous)
        host.BACKEND = self.b
        with patch.object(host, "find_ports", return_value=[{"device": "OTHER", "rank": 2}]):
            self.assertFalse(host.connect({"mode": "real", "port": "UNKNOWN"})["ok"])
            self.factory.side_effect = OSError("busy")
            self.assertFalse(host.connect({"mode": "real", "port": "OTHER"})["ok"])
        self.assertFalse(self.serial.closed)
        self.assertIs(host.BACKEND, self.b)
        result = host.connect({"mode": "mock"})
        self.assertTrue(result["ok"] and self.serial.closed)
        self.assertFalse(self.b._thread.is_alive())

    def test_stale_tab_cannot_write_new_connection(self):
        self.b.receive(frame())
        with patch.object(host, "BACKEND", self.b), service() as server:
            command = {"cmd": "unlock", "port": "MEM"}
            self.assertFalse(server.post("/api/cmd", command)[1]["ok"])
            command["session"] = self.b.session_id
            self.assertTrue(server.post("/api/cmd", command)[1]["ok"])
            self.assertFalse(server.post("/api/cmd", {"cmd": "save", "session": "old"})[1]["ok"])
            self.assertFalse(self.serial.tx)


class service:
    def __enter__(self):
        self.server = host.LocalService((host.HOST, 0), host.Handler)
        self.t = threading.Thread(target=self.server.serve_forever, args=(.02,), daemon=True)
        self.t.start()
        return self

    def __exit__(self, *args):
        self.server.shutdown()
        self.server.server_close()
        self.t.join(1)

    def post(self, path, obj, **headers):
        c = http.client.HTTPConnection(host.HOST, self.server.server_port, timeout=3)
        try:
            c.request("POST", path, json.dumps(obj), {"Content-Type": "application/json", **headers})
            r = c.getresponse()
            return r.status, json.loads(r.read())
        finally:
            c.close()


class MacPortTests(unittest.TestCase):
    @staticmethod
    def environment():
        def port(device, vid=None, pid=None):
            return types.SimpleNamespace(device=device, vid=vid, pid=pid, description="USB")
        values = [
            port("/dev/cu.Bluetooth-Incoming-Port"), port("/dev/cu.debug-console"),
            port("/dev/cu.usbmodem202", 0x0483, 0x5740),
            port("/dev/cu.usbmodem101", 0x303a, 0x1001),
            port("COM7", 0x0483, 0x5740),
        ]
        listing = types.SimpleNamespace(comports=lambda: values)
        tools = types.SimpleNamespace(list_ports=listing)
        serial = types.SimpleNamespace(Serial=unittest.mock.Mock(return_value=MemorySerial()), tools=tools)
        return {"serial": serial, "serial.tools": tools, "serial.tools.list_ports": listing}

    def test_macos_ports_only_enumerate(self):
        env = self.environment()
        with patch.dict(sys.modules, env):
            ports = host.find_ports()
            self.assertEqual(ports[0]["device"], "/dev/cu.usbmodem101")
            self.assertEqual(ports[0]["kind"], "bridge")
            self.assertEqual(sum(x["kind"] == "f103" for x in ports), 2)
            self.assertEqual(sum(x["rank"] == 99 for x in ports), 2)
            for blocked in ("/dev/cu.debug-console", "/dev/cu.Bluetooth-Incoming-Port", "/dev/tty.unknown"):
                self.assertFalse(host.connect({"mode": "real", "port": blocked})["ok"])
            env["serial"].Serial.assert_not_called()

    def test_macos_explicit_connection_stays_readonly(self):
        env = self.environment()
        port = "/dev/cu.usbmodem101"
        with patch.dict(sys.modules, env), patch.object(host, "BACKEND", host.MockBackend()):
            try:
                self.assertTrue(host.connect({"mode": "real", "port": port})["ok"])
                env["serial"].Serial.assert_called_once_with(port, 921600, timeout=0.02, write_timeout=0.25)
                self.assertTrue(host.BACKEND.via_bridge)
                self.assertFalse(host.BACKEND.bridge_prefix)
                self.assertFalse(host.BACKEND.cmd("save", {})["ok"])
                self.assertEqual(bytes(env["serial"].Serial.return_value.tx), b"")
            finally:
                host.connect({"mode": "mock"})
            self.assertTrue(env["serial"].Serial.return_value.closed)


class ServiceTests(unittest.TestCase):
    def test_loopback_origin_and_shutdown(self):
        with service() as s:
            self.assertEqual(s.post("/api/cmd", {}, Host="other.invalid")[0], 403)
            self.assertEqual(s.post("/api/cmd", {}, Origin="https://other.invalid")[0], 403)
            self.assertEqual(s.post("/api/cmd", [], **{"Content-Type": "text/plain"})[0], 400)
            self.assertEqual(s.post("/api/cmd", {"text": "x" * 5000})[0], 400)
            self.assertEqual(s.post("/api/cmd", [1, 2])[0], 400)
            self.assertEqual(s.post("/api/shutdown", {})[0], 404)
            self.assertEqual(s.post("/api/connect", {"mode": "wrong"})[1]["ok"], False)

    def test_static_paths(self):
        self.assertTrue(host.static_file(host.UI_DIR, "index.html").is_file())
        for rel in ("../host.py", "..\\host.py", "../calibration.json", "index.html:secret", "bad\0"):
            self.assertIsNone(host.static_file(host.UI_DIR, rel))


if __name__ == "__main__":
    unittest.main(verbosity=2)
