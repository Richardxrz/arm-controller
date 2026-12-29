"""T3 编码层：0x0311 帧布局/往返、积分器步进与软限位、sink 写入。

跑法：python3 -m unittest tests.test_frames -v
"""

import math
import os
import struct
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import client_web.frames as fr  # noqa: E402
import client_web.host as host  # noqa: E402
import client_web.inputs as inp  # noqa: E402
import client_web.mapping as mp  # noqa: E402


def intent(vel, grip=0.0):
    return mp.ArmIntent(vel, grip, {}, (), 1.0)


class TestPayload(unittest.TestCase):
    def test_len_and_fields(self):
        p = fr.pack_arm6([0.0] * 6, buttons=0b101, flags=0x2, seq=7)
        self.assertEqual(len(p), 60)
        self.assertEqual(p[24], 0b101)
        self.assertEqual(p[25], 0x2)
        self.assertEqual(p[59], 7)

    def test_wrong_axis_count(self):
        with self.assertRaises(ValueError):
            fr.pack_arm6([0.0] * 5)

    def test_float_roundtrip(self):
        angles = [0.1, -1.234, 3.14159, -0.0, 12.5, -45.0]
        p = fr.pack_arm6(angles)
        back, _, _, _ = fr.unpack_arm6(p)
        for a, b in zip(angles, back):
            self.assertAlmostEqual(a, b, places=5)

    def test_nan_preserved(self):
        angles = [float("nan")] + [0.0] * 5
        back, _, _, _ = fr.unpack_arm6(fr.pack_arm6(angles))
        self.assertTrue(math.isnan(back[0]))

    def test_little_endian_float(self):
        p = fr.pack_arm6([1.0, 0, 0, 0, 0, 0])
        self.assertEqual(p[0:4], struct.pack("<f", 1.0))


class TestFrame(unittest.TestCase):
    def test_frame_shape(self):
        f = fr.encode_arm6([0.0] * 6, seq=3)
        self.assertEqual(len(f), 69)
        self.assertEqual(f[0], host.SOF)
        self.assertEqual(f[1] | (f[2] << 8), 60)
        self.assertEqual(f[3], 3)
        self.assertEqual(f[5] | (f[6] << 8), 0x0311)

    def test_crc_passes_host_decoder(self):
        angles = [0.5, -0.5, 1.0, -1.0, 0.25, -0.25]
        f = fr.encode_arm6(angles, seq=9, buttons=3, flags=1)
        frames = host.decode_stream(bytearray(f))
        self.assertEqual(len(frames), 1)
        cmd, seq, payload = frames[0]
        self.assertEqual((cmd, seq), (0x0311, 9))
        self.assertEqual(payload, fr.pack_arm6(angles, 3, 1, 9))

    def test_corrupt_frame_rejected(self):
        f = bytearray(fr.encode_arm6([0.0] * 6))
        f[10] ^= 0xFF
        with self.assertRaises(ValueError):
            fr.decode_arm6(bytes(f))


class TestIntegrator(unittest.TestCase):
    def test_step_rate(self):
        itg = fr.JogIntegrator()
        itg.max_rate[0] = 90.0
        itg.step(intent([1.0, 0, 0, 0, 0, 0]), 1.0 / 120)
        self.assertAlmostEqual(itg.angle[0], 0.75, places=6)
        self.assertFalse(itg.clamped[0])

    def test_negative_and_zero(self):
        itg = fr.JogIntegrator()
        itg.step(intent([-1.0, 0, 0, 0, 0, 0]), 0.5)
        self.assertAlmostEqual(itg.angle[0], -45.0, places=6)
        before = itg.angle[0]
        itg.step(intent([0.0] * 6), 0.5)
        self.assertAlmostEqual(itg.angle[0], before)

    def test_soft_limit_clamps(self):
        itg = fr.JogIntegrator(limits_deg=[(-10, 10)] + [(0, 0)] * 5, max_rate_deg_s=[100] + [0] * 5)
        itg.step(intent([1.0, 0, 0, 0, 0, 0]), 1.0)
        self.assertEqual(itg.angle[0], 10.0)
        self.assertTrue(itg.clamped[0])
        itg.step(intent([-1.0, 0, 0, 0, 0, 0]), 1.0)
        self.assertEqual(itg.angle[0], -10.0)

    def test_rad_conversion(self):
        itg = fr.JogIntegrator(angles_deg=[45, -45, 0, 0, 0, 0])
        rad = itg.angles_rad()
        self.assertAlmostEqual(rad[0], math.pi / 4, places=6)
        self.assertAlmostEqual(rad[1], -math.pi / 4, places=6)


class TestChain(unittest.TestCase):
    def test_mapping_to_frame(self):
        """T1→T2→T3 串起来：按 D 走 0.5 s，J0 角应按 0.6×90°/s 增加。"""
        m = mp.MappingLayer()
        itg = fr.JogIntegrator(max_rate_deg_s=[90.0] * 6)
        key_d = 1 << inp.KEY_INDEX["D"]
        dt = 1.0 / 120
        for _ in range(60):
            itg.step(m.step({"keyboard_value": key_d}), dt)
        self.assertAlmostEqual(itg.angle[0], 0.6 * 90.0 * 0.5, delta=0.05)
        frame = fr.encode_arm6(itg.angles_rad(), seq=1)
        angles, _, _, _ = fr.decode_arm6(frame)
        self.assertAlmostEqual(math.degrees(angles[0]), itg.angle[0], places=3)


class TestSinks(unittest.TestCase):
    def test_null_sink(self):
        sink = fr.NullSink()
        self.assertTrue(sink.send([0.0] * 6, seq=1))
        self.assertEqual(sink.sent, 1)
        self.assertEqual(len(sink.last), 69)

    def test_serial_sink_writes_frame(self):
        class FakeSer:
            def __init__(self):
                self.written = b""

            def write(self, b):
                self.written += b

        ser = FakeSer()
        sink = fr.SerialSink(ser)
        sink.send([0.0] * 6, seq=2)
        self.assertEqual(len(ser.written), 69)
        self.assertEqual(ser.written[3], 2)


if __name__ == "__main__":
    unittest.main()
