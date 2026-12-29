"""T2 映射层：键鼠/手柄 → 关节速度意图（不管协议，不管串口）。

分层位置：
    client_web.inputs  (T1)  InputEvent → 「键鼠语义」帧 {keyboard_value, mouse_x/y/z, …}
        ↓  MappingLayer.step(frame, dt)
    本模块 (T2)         → ArmIntent {vel[6], gripper, mouse, actions, speed_scale}
        ↓  T3 负责编码成实验室命令（串口/F103）或比赛 CustomControl（0x0311 / MQTT）

约定：
  * vel[i] ∈ [-1, 1]，是该关节最大速度的比例，方向已按 profile.invert 修正；
  * gripper ∈ [-1, 1]（-1 全开 / +1 全合；0 = 保持，交给 T3 决定「保持」怎么做）；
  * actions 是从按键上升沿提取的一次性动作名（如 "gripper_toggle"）；
  * 鼠标增量原样透传（留给 T3 决定要不要接末端微调）。
"""

import json
import sys

from client_web.inputs import KEY_INDEX

JOINTS = ("J0", "J1", "J2", "J3", "J4", "J5")
JOINT_COUNT = len(JOINTS)
AXIS_NAMES = tuple(j.lower() for j in JOINTS) + ("gripper",)   # profile 里用 j0..j5 小写
PROFILE_VERSION = 1


def default_arm_profile():
    """默认键位：A/D=J0，Q/E=J1，W/S=J2，R/F=J3，Z/X=J4，C/V=J5，G=夹爪合。

    常速档 0.6、SHIFT=全速 1.0、CTRL=精调 0.2，B=夹爪开合切换（上升沿触发一次）。
    """
    return {
        "version": PROFILE_VERSION,
        "name": "arm-default",
        "axes": {
            "j0": {"neg": "A", "pos": "D"},
            "j1": {"neg": "Q", "pos": "E"},
            "j2": {"neg": "W", "pos": "S"},
            "j3": {"neg": "R", "pos": "F"},
            "j4": {"neg": "Z", "pos": "X"},
            "j5": {"neg": "C", "pos": "V"},
            "gripper": {"neg": None, "pos": "G"},
        },
        "discrete": {"B": "gripper_toggle"},
        "modifiers": {"fast": "SHIFT", "slow": "CTRL"},
        "base_scale": 0.6,
        "fast_scale": 1.0,
        "slow_scale": 0.2,
        "curve": {"deadzone": 0.10, "exp": 1.6},
        "invert": [False, False, False, False, False, False],
        "max_rate_deg_s": [90.0, 90.0, 110.0, 120.0, 90.0, 60.0],
    }


class ProfileError(ValueError):
    pass


def _check_key_name(name, where):
    if name is None:
        return
    if name not in KEY_INDEX:
        raise ProfileError(f"{where} 里的键名 {name!r} 不在官方 16 键位里（{sorted(KEY_INDEX)}）")


def validate(profile):
    """返回问题列表（空 = 合法）。"""
    bad = []
    if profile.get("version") != PROFILE_VERSION:
        bad.append(f"version 必须是 {PROFILE_VERSION}")
    axes = profile.get("axes") or {}
    for joint in AXIS_NAMES:
        spec = axes.get(joint)
        if not isinstance(spec, dict):
            bad.append(f"axes.{joint} 缺省")
            continue
        for side in ("neg", "pos"):
            try:
                _check_key_name(spec.get(side), f"axes.{joint}.{side}")
            except ProfileError as exc:
                bad.append(str(exc))
    for key, action in (profile.get("discrete") or {}).items():
        try:
            _check_key_name(key, f"discrete.{key}")
        except ProfileError as exc:
            bad.append(str(exc))
        if not isinstance(action, str) or not action:
            bad.append(f"discrete.{key} 的动作名必须是非空字符串")
    inv = profile.get("invert")
    if not isinstance(inv, list) or len(inv) != JOINT_COUNT:
        bad.append(f"invert 必须是 {JOINT_COUNT} 个 bool")
    return bad


def load(path):
    with open(path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    errors = validate(data)
    if errors:
        raise ProfileError("; ".join(errors))
    return data


def save(profile, path):
    errors = validate(profile)
    if errors:
        raise ProfileError("; ".join(errors))
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(profile, fh, ensure_ascii=False, indent=2)
    return path


def curve(x, deadzone=0.10, exp=1.6):
    """死区 + 归一化 + 幂曲线；输入 -1..1，输出 -1..1。"""
    v = max(-1.0, min(1.0, float(x)))
    a = abs(v)
    if a <= deadzone:
        return 0.0
    norm = (a - deadzone) / max(1e-9, 1.0 - deadzone)
    return (1.0 if v > 0 else -1.0) * (norm ** exp)


class ArmIntent:
    """一个控制周期要交给下层的意图（不可变快照）。"""

    __slots__ = ("vel", "gripper", "mouse", "actions", "speed_scale")

    def __init__(self, vel, gripper, mouse, actions, speed_scale):
        self.vel = tuple(vel)          # 6 个 -1..1
        self.gripper = float(gripper)  # -1..1
        self.mouse = dict(mouse)       # {"x","y","z"} 原始增量
        self.actions = tuple(actions)
        self.speed_scale = float(speed_scale)

    def __repr__(self):
        vel = " ".join(f"{v:+.2f}" for v in self.vel)
        return (f"ArmIntent(vel=[{vel}] grip={self.gripper:+.2f} "
                f"scale={self.speed_scale:g} actions={list(self.actions)} mouse={self.mouse})")


class MappingLayer:
    """有状态：跨 tick 记住上一帧键位（用于找上升沿）。"""

    def __init__(self, profile=None):
        self.profile = dict(profile or default_arm_profile())
        errors = validate(self.profile)
        if errors:
            raise ProfileError("; ".join(errors))
        self._prev_keys = 0
        self.axes = self.profile["axes"]
        self.discrete = self.profile.get("discrete") or {}
        mods = self.profile.get("modifiers") or {}
        self._fast_key = KEY_INDEX.get(mods.get("fast"))
        self._slow_key = KEY_INDEX.get(mods.get("slow"))
        self._curve = self.profile["curve"]

    # ------------------------------------------------------------ 内部
    def _held(self, keys, key_name):
        bit = KEY_INDEX.get(key_name) if key_name else None
        return bit is not None and bool(keys & (1 << bit))

    def _axis_value(self, keys, spec, invert):
        pos = 1.0 if self._held(keys, spec.get("pos")) else 0.0
        neg = 1.0 if self._held(keys, spec.get("neg")) else 0.0
        v = pos - neg
        if v and invert:
            v = -v
        return v

    def _speed_scale(self, keys):
        p = self.profile
        if self._fast_key is not None and keys & (1 << self._fast_key):
            return float(p.get("fast_scale", 2.0))
        if self._slow_key is not None and keys & (1 << self._slow_key):
            return float(p.get("slow_scale", 0.2))
        return float(p.get("base_scale", 0.6))

    # ------------------------------------------------------------ 主入口
    def step(self, frame, dt=0.0):
        """frame = T1 的键鼠语义帧；dt 目前只透传给下游（速度是比例，不是位移）。"""
        keys = int(frame.get("keyboard_value", 0))
        scale = self._speed_scale(keys)
        dz, exp = self._curve.get("deadzone", 0.10), self._curve.get("exp", 1.6)
        invert = self.profile["invert"]
        vel = []
        for i, joint in enumerate(AXIS_NAMES[:-1]):
            raw = self._axis_value(keys, self.axes[joint], invert[i])
            raw = curve(raw, dz, exp) if raw else 0.0
            vel.append(max(-1.0, min(1.0, raw * scale)))
        grip_spec = self.axes.get("gripper") or {}
        grip = self._axis_value(keys, grip_spec, False)
        grip = curve(grip, dz, exp) if grip else 0.0

        risen = keys & ~self._prev_keys
        actions = [self.discrete[KEY_INDEX_INV[bit]] for bit in range(16)
                   if (risen >> bit) & 1 and KEY_INDEX_INV[bit] in self.discrete]
        self._prev_keys = keys

        mouse = {"x": int(frame.get("mouse_x", 0)), "y": int(frame.get("mouse_y", 0)),
                 "z": int(frame.get("mouse_z", 0))}
        return ArmIntent(vel, grip, mouse, actions, scale)


KEY_INDEX_INV = {bit: name for name, bit in KEY_INDEX.items()}


def demo():
    """判据脚本：模拟 120 Hz 下按 D（0.4 s）→ SHIFT+D（0.2 s）→ 松开 → B 点按。"""
    layer = MappingLayer()
    hz, dt = 120, 1.0 / 120
    lines = []
    total = 0
    for pattern, dur in ((("D",), 0.4), (("D", "SHIFT"), 0.2), ((), 0.2), (("B",), 0.02)):
        mask = 0
        for name in pattern:
            mask |= 1 << KEY_INDEX[name]
        for k in range(int(round(dur * hz))):
            total += 1
            intent = layer.step({"keyboard_value": mask}, dt)
            if k < 2 or (total % 24 == 1):
                lines.append(f"t={total * dt:5.2f}s keys={pattern} J0={intent.vel[0]:+.2f} "
                             f"scale={intent.speed_scale:g} actions={list(intent.actions)}")
    return lines


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if "--save" in argv:                       # --save 路径：导出默认 profile
        idx = argv.index("--save")
        path = argv[idx + 1] if idx + 1 < len(argv) else "arm_default.json"
        save(default_arm_profile(), path)
        print(f"saved {path}")
        return 0
    print("\n".join(demo()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
