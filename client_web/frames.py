"""T3 编码层（第一半）：ArmIntent → 关节角 → 0x0311 帧字节。

分层位置：
    mapping.ArmIntent  ──JogIntegrator.step(dt)──►  6 轴目标角(rad)
                                             ──encode_arm6──►  0x0311 帧（69 B）

帧布局照抄固件 `f103_ctrl/Src/uplink.c`（已核）：
    载 荷 60 B = [0..23] 6×float32 rad | [24] buttons | [25] flags | [59] seq
    整 帧 69 B = A5 | len(2,LE)=60 | seq | crc8 | cmd_id(2,LE)=0x0311 | 载荷 | crc16

注意：这里是**下行命令**的编码（比赛 CustomControl / 或接受该格式的固件）。
实验室里 F103 目前只读不写（`BusServoGroup` 只有 Sweep/Read，没有写位置），
所以 SerialSink 写进去的效果要等固件侧加上「接收 0x0311 命令」才能验证 ——
这一条写在交付说明里，不当成已通。

帧的往返一致性用 host.decode_stream 验证（同一套 CRC/帧头实现）。
"""

import math
import struct
import sys

from client_web.host import SOF, crc8, crc16, decode_stream, encode_frame

CMD_ARM6 = 0x0311
PAYLOAD_LEN = 60
FRAME_LEN = PAYLOAD_LEN + 9          # 9 = A5 + len2 + seq + crc8 + cmd2 + crc16
JOINT_COUNT = 6

# 关节软限位（deg）：默认 ±170°，J5 末端常用 ±120°；改这里或传参覆盖
DEFAULT_LIMITS_DEG = ((-170.0, 170.0),) * 5 + ((-120.0, 120.0),)


def pack_arm6(angles_rad, buttons=0, flags=0, seq=0):
    """6 轴角 → 60 B 载荷（与 uplink.c Uplink_Build 同布局）。NaN 原样保留。"""
    if len(angles_rad) != JOINT_COUNT:
        raise ValueError(f"需要 {JOINT_COUNT} 个角度，收到 {len(angles_rad)}")
    payload = bytearray(PAYLOAD_LEN)
    for i, rad in enumerate(angles_rad):
        struct.pack_into("<f", payload, i * 4, float(rad))
    payload[24] = int(buttons) & 0xFF
    payload[25] = int(flags) & 0xFF
    payload[59] = int(seq) & 0xFF
    return bytes(payload)


def unpack_arm6(payload):
    """60 B 载荷 → (angles, buttons, flags, seq)；NaN 保持 float('nan')。"""
    if len(payload) != PAYLOAD_LEN:
        raise ValueError(f"载荷必须是 {PAYLOAD_LEN} B，收到 {len(payload)}")
    angles = [struct.unpack_from("<f", payload, i * 4)[0] for i in range(JOINT_COUNT)]
    return angles, payload[24], payload[25], payload[59]


def encode_arm6(angles_rad, seq=0, buttons=0, flags=0):
    """6 轴角 → 整帧 69 B（0x0311）。"""
    return encode_frame(CMD_ARM6, pack_arm6(angles_rad, buttons, flags, seq), seq)


def decode_arm6(frame):
    """整帧 → (angles, buttons, flags, seq)；帧头/CRC 不对抛 ValueError。"""
    buf = bytearray(frame)
    frames = decode_stream(buf)
    if len(frames) != 1:
        raise ValueError(f"解出 {len(frames)} 帧（应为 1）")
    cmd, seq, payload = frames[0]
    if cmd != CMD_ARM6:
        raise ValueError(f"命令字 0x{cmd:04X} 不是 0x0311")
    angles, buttons, flags, pseq = unpack_arm6(payload)
    return angles, buttons, flags, pseq


class JogIntegrator:
    """把「速度比例」积成绝对角：angle += vel × max_rate × dt，再夹软限位。

    单位：内部全用 deg，出口转 rad（协议要 rad）。
    """

    def __init__(self, angles_deg=None, limits_deg=None, max_rate_deg_s=None):
        self.angle = [0.0] * JOINT_COUNT if angles_deg is None else [float(a) for a in angles_deg]
        self.limits = DEFAULT_LIMITS_DEG if limits_deg is None else tuple(limits_deg)
        self.max_rate = ([90.0] * JOINT_COUNT if max_rate_deg_s is None
                         else [float(r) for r in max_rate_deg_s])
        self.clamped = [False] * JOINT_COUNT

    def step(self, intent, dt):
        """intent.vel[i] ∈ [-1,1]（已是速度比例，含档位）；dt 秒。返回 rad 列表。"""
        for i in range(JOINT_COUNT):
            step = float(intent.vel[i]) * self.max_rate[i] * float(dt)
            target = self.angle[i] + step
            lo, hi = self.limits[i]
            self.clamped[i] = not (lo <= target <= hi)
            self.angle[i] = max(lo, min(hi, target))
        return self.angles_rad()

    def angles_rad(self):
        return [math.radians(a) for a in self.angle]

    def angles_deg(self):
        return list(self.angle)


class NullSink:
    """不发送，只记最后帧（测试/演练用）。"""

    def __init__(self):
        self.sent = 0
        self.last = b""

    def send(self, angles_rad, seq=0, buttons=0, flags=0):
        self.last = encode_arm6(angles_rad, seq, buttons, flags)
        self.sent += 1
        self.seq = seq
        return True

    def close(self):
        pass


class SerialSink:
    """把 0x0311 帧写进已打开的串口（pyserial 对象）。

    实验室注意：F103 固件当前没有「接收 0x0311 并驱动舵机」的实现，
    写进去只会被控制台的 RX 排泄掉 —— 等固件补上再验证行为。
    """

    def __init__(self, ser):
        self.ser = ser
        self.sent = 0

    def send(self, angles_rad, seq=0, buttons=0, flags=0):
        frame = encode_arm6(angles_rad, seq, buttons, flags)
        self.ser.write(frame)
        self.sent += 1
        return True

    def close(self):
        pass


def demo():
    """判据脚本：满速 2 s 积分 + 限位截断 + 帧往返。"""
    from client_web.mapping import ArmIntent

    lines = []
    itg = JogIntegrator()
    dt = 1.0 / 120.0
    hi = ArmIntent([+1.0, 0.0, 0.0, 0.0, 0.0, 0.0], 0.0, {}, (), 1.0)
    for k in range(240):                       # 2 s 满速
        itg.step(hi, dt)
    lines.append(f"J0 满速 2 s（90°/s）→ {itg.angle[0]:.2f}°  clamped={itg.clamped[0]}")
    for k in range(480):                       # 再 4 s，应撞 170° 限位
        itg.step(hi, dt)
    lines.append(f"再 4 s → {itg.angle[0]:.2f}°  clamped={itg.clamped[0]}")
    frame = encode_arm6(itg.angles_rad(), seq=7, buttons=0b101, flags=0x2)
    lines.append(f"帧长 {len(frame)} B（应为 {FRAME_LEN}） cmd=0x{int.from_bytes(frame[5:7], 'little'):04X}")
    angles, buttons, flags, seq = decode_arm6(frame)
    back = [math.degrees(a) for a in angles]
    lines.append(f"往返：J0 {back[0]:.2f}° buttons=0b{buttons:03b} flags={flags} seq={seq}")
    return lines


def main(argv=None):
    print("\n".join(demo()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
