"""T2 映射层：profile 合法/存读、曲线、档位、反转、边沿动作。

跑法：python3 -m unittest tests.test_mapping -v
"""

import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import client_web.inputs as inp  # noqa: E402
import client_web.mapping as mp  # noqa: E402


def frame(*keys, **mouse):
    mask = 0
    for name in keys:
        mask |= 1 << inp.KEY_INDEX[name]
    return {"keyboard_value": mask, "mouse_x": mouse.get("x", 0),
            "mouse_y": mouse.get("y", 0), "mouse_z": mouse.get("z", 0)}


class TestProfile(unittest.TestCase):
    def test_default_is_valid(self):
        self.assertEqual(mp.validate(mp.default_arm_profile()), [])

    def test_bad_key_rejected(self):
        p = mp.default_arm_profile()
        p["axes"]["j0"]["pos"] = "F13"
        self.assertTrue(any("F13" in e for e in mp.validate(p)))

    def test_json_roundtrip(self):
        p = mp.default_arm_profile()
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "arm.json")
            mp.save(p, path)
            back = mp.load(path)
            self.assertEqual(back, p)
            with open(path, encoding="utf-8") as fh:
                self.assertEqual(json.load(fh)["version"], mp.PROFILE_VERSION)

    def test_bad_version_rejected(self):
        p = mp.default_arm_profile()
        p["version"] = 9
        self.assertTrue(mp.validate(p))


class TestCurve(unittest.TestCase):
    def test_deadzone_zero(self):
        self.assertEqual(mp.curve(0.05, deadzone=0.10, exp=1.0), 0.0)

    def test_monotonic_and_signed(self):
        vals = [mp.curve(x, 0.10, 1.0) for x in (0.2, 0.5, 0.9)]
        self.assertLess(vals[0], vals[1])
        self.assertLess(vals[1], vals[2])
        self.assertAlmostEqual(mp.curve(-0.9, 0.10, 1.0), -vals[2])

    def test_exponent_bends_low_end(self):
        lin = mp.curve(0.5, deadzone=0.0, exp=1.0)
        bent = mp.curve(0.5, deadzone=0.0, exp=2.0)
        self.assertAlmostEqual(lin, 0.5)
        self.assertAlmostEqual(bent, 0.25)


class TestAxes(unittest.TestCase):
    def setUp(self):
        self.m = mp.MappingLayer()

    def test_drives_j0_positive(self):
        self.assertGreater(self.m.step(frame("D")).vel[0], 0.5)

    def test_a_drives_negative(self):
        self.assertLess(self.m.step(frame("A")).vel[0], -0.5)
        self.assertGreater(self.m.step(frame("D")).vel[0], 0.5)

    def test_both_keys_cancel(self):
        self.assertEqual(self.m.step(frame("A", "D")).vel[0], 0.0)

    def test_shift_fast_clamped(self):
        normal = self.m.step(frame("D")).vel[0]
        intent = self.m.step(frame("D", "SHIFT"))
        self.assertEqual(intent.speed_scale, 1.0)
        self.assertLessEqual(abs(intent.vel[0]), 1.0)
        self.assertGreater(abs(intent.vel[0]), abs(normal))

    def test_ctrl_slow(self):
        intent = self.m.step(frame("D", "CTRL"))
        self.assertEqual(intent.speed_scale, 0.2)
        self.assertLess(intent.vel[0], self.m.step(frame("D")).vel[0])

    def test_invert_flips_sign(self):
        p = mp.default_arm_profile()
        p["invert"][0] = True
        m = mp.MappingLayer(p)
        self.assertLess(m.step(frame("D")).vel[0], 0.0)

    def test_idle_all_zero(self):
        intent = self.m.step(frame())
        self.assertEqual(intent.vel, (0.0,) * 6)
        self.assertEqual(intent.gripper, 0.0)
        self.assertEqual(intent.mouse, {"x": 0, "y": 0, "z": 0})

    def test_gripper_and_mouse_passthrough(self):
        intent = self.m.step(frame("G", x=7, y=-3, z=2))
        self.assertGreater(intent.gripper, 0.5)
        self.assertEqual(intent.mouse, {"x": 7, "y": -3, "z": 2})


class TestDiscrete(unittest.TestCase):
    def test_edge_fires_once(self):
        m = mp.MappingLayer()
        self.assertEqual(m.step(frame("B")).actions, ("gripper_toggle",))
        self.assertEqual(m.step(frame("B")).actions, ())       # 按住不重复
        self.assertEqual(m.step(frame()).actions, ())
        self.assertEqual(m.step(frame("B")).actions, ("gripper_toggle",))

    def test_unknown_key_no_crash(self):
        m = mp.MappingLayer()
        intent = m.step({"keyboard_value": 1 << 15})   # 只按住 B，动的是动作不是轴
        self.assertEqual(intent.vel, (0.0,) * 6)
        self.assertEqual(intent.actions, ("gripper_toggle",))


class TestDemo(unittest.TestCase):
    def test_demo_runs(self):
        lines = mp.demo()
        self.assertTrue(lines)
        self.assertTrue(any("J0=+" in ln for ln in lines))
        # 松开后应回零
        self.assertTrue(any("J0=+0.00" in ln for ln in lines))


if __name__ == "__main__":
    unittest.main()
