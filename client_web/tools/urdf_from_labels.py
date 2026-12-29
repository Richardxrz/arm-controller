#!/usr/bin/env python3
"""labels.json + STEP → 关节树正确的 URDF。

输入：
  --step   原始 STEP（与 export_parts.py 同一份）
  --parts  export_parts.py 产出的 parts.json（保证实体顺序一致）
  --labels label3d.html 导出的 labels.json  {"labels": {"part_000": "base", ...}}
  --out    输出目录（model.urdf + meshes/）

规则：
  - base 段固定；J0..J5 依次为父子链
  - 每个关节的转轴位置 = 它和父段包围盒的重叠区中心（拿不到重叠就用父段顶面）
  - 轴方向：J0 绕 Z，其余绕 Y（可用 --axes 覆盖，如 "z,y,y,z,y,z"）
  - 标成 motor 的零件：并入离它最近的关节段一起导出（保证电机出现在模型里）
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from OCP.Bnd import Bnd_Box
from OCP.BRep import BRep_Builder
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepGProp import BRepGProp
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.GProp import GProp_GProps
from OCP.IFSelect import IFSelect_ReturnStatus
from OCP.STEPControl import STEPControl_Reader
from OCP.StlAPI import StlAPI_Writer
from OCP.TopAbs import TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
from OCP.TopoDS import TopoDS_Compound
from OCP.TopLoc import TopLoc_Location
from OCP.gp import gp_Ax1, gp_Dir, gp_Pnt, gp_Trsf, gp_Vec

JOINTS = ["base", "J0", "J1", "J2", "J3", "J4", "J5"]


def read_solids(step: Path, flip: bool):
    reader = STEPControl_Reader()
    if reader.ReadFile(str(step)) != IFSelect_ReturnStatus.IFSelect_RetDone:
        raise SystemExit("STEP 读取失败")
    reader.TransferRoots()
    shape = reader.OneShape()
    solids = []
    ex = TopExp_Explorer(shape, TopAbs_SOLID)
    while ex.More():
        solids.append(ex.Current())
        ex.Next()
    if flip:
        rot = gp_Trsf()
        rot.SetRotation(gp_Ax1(gp_Pnt(0, 0, 0), gp_Dir(1, 0, 0)), 3.141592653589793)
        solids = [s.Moved(TopLoc_Location(rot), False) for s in solids]
    return solids


def bbox(sh):
    b = Bnd_Box()
    BRepBndLib.Add_s(sh, b)
    return b


def center(b):
    mn, mx = b.CornerMin(), b.CornerMax()
    return ((mn.X() + mx.X()) / 2, (mn.Y() + mx.Y()) / 2, (mn.Z() + mx.Z()) / 2)


def dist(a, b):
    return sum((x - y) ** 2 for x, y in zip(a, b)) ** 0.5


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--step", required=True)
    ap.add_argument("--parts", required=True)
    ap.add_argument("--labels", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--axes", default="z,y,y,z,y,z")
    args = ap.parse_args()

    parts_meta = json.loads(Path(args.parts).read_text())
    labels = json.loads(Path(args.labels).read_text())["labels"]
    flip = bool(parts_meta.get("flip"))
    solids = read_solids(Path(args.step), flip)
    if len(solids) != len(parts_meta["parts"]):
        raise SystemExit(f"实体数不一致：STEP {len(solids)} vs parts.json {len(parts_meta['parts'])}")

    def _union(bs):
        u = Bnd_Box()
        for b in bs:
            u.Add(b)
        return u

    idx_of = {p["id"]: k for k, p in enumerate(parts_meta["parts"])}
    boxes = {p["id"]: bbox(solids[idx_of[p["id"]]]) for p in parts_meta["parts"]}

    groups: dict[str, list[str]] = {g: [] for g in JOINTS}
    motors: list[str] = []
    for pid, lab in labels.items():
        if pid not in idx_of:
            continue
        if lab == "motor":
            motors.append(pid)
        elif lab in groups:
            groups[lab].append(pid)
    # 电机并入最近的关节段
    for pid in motors:
        c = center(boxes[pid])
        best, bestd = None, 1e18
        for g in JOINTS:
            if not groups[g]:
                continue
            gc = center(_union([boxes[x] for x in groups[g]]))
            d = dist(c, gc)
            if d < bestd:
                best, bestd = g, d
        if best:
            groups[best].append(pid)
    print("分组：", {g: len(v) for g, v in groups.items() if v})

    chain = [g for g in JOINTS if groups[g]]
    if not chain or chain[0] != "base":
        chain = ["base"] + [g for g in chain if g != "base"]
    if "base" not in groups:
        raise SystemExit("没有 base 分组")

    origins = {"base": (0.0, 0.0, 0.0)}
    for i, g in enumerate(chain[1:], start=1):
        parent = chain[i - 1]
        pb, cb = _union([boxes[x] for x in groups[parent]]), _union([boxes[x] for x in groups[g]])
        pmin, pmax = pb.CornerMin(), pb.CornerMax()
        cmin, cmax = cb.CornerMin(), cb.CornerMax()
        ox = (max(pmin.X(), cmin.X()) + min(pmax.X(), cmax.X())) / 2
        oy = (max(pmin.Y(), cmin.Y()) + min(pmax.Y(), cmax.Y())) / 2
        oz = (pmax.Z() + cmin.Z()) / 2
        origins[g] = (ox, oy, oz)

    def place(sh, o):
        t1 = gp_Trsf()
        t1.SetTranslation(gp_Vec(-o[0], -o[1], -o[2]))
        s1 = sh.Moved(TopLoc_Location(t1), False)
        t2 = gp_Trsf()
        t2.SetScaleFactor(0.001)
        return s1.Moved(TopLoc_Location(t2), False)

    out = Path(args.out)
    (out / "meshes").mkdir(parents=True, exist_ok=True)
    for g in chain:
        comp = TopoDS_Compound()
        b = BRep_Builder()
        b.MakeCompound(comp)
        for pid in groups[g]:
            b.Add(comp, place(solids[idx_of[pid]], origins[g]))
        BRepMesh_IncrementalMesh(comp, 0.0005, False, 0.5, True).Perform()
        w = StlAPI_Writer()
        w.ASCIIMode = False
        w.Write(comp, str(out / "meshes" / f"{g.lower()}.stl"))

    axes = [a.strip().lower() for a in args.axes.split(",")]
    axis_vec = {"x": "1 0 0", "y": "0 1 0", "z": "0 0 1"}
    lines = ['<?xml version="1.0"?>', '<robot name="arm">']
    for g in chain:
        lines += [f'  <link name="{g}">',
                  f'    <visual><geometry><mesh filename="meshes/{g.lower()}.stl"/></geometry></visual>',
                  '  </link>']
    for i, g in enumerate(chain[1:], start=1):
        parent = chain[i - 1]
        o, op = origins[g], origins[parent]
        xyz = [(o[0] - op[0]) * 0.001, (o[1] - op[1]) * 0.001, (o[2] - op[2]) * 0.001]
        ax = axis_vec[axes[i - 1] if i - 1 < len(axes) else "y"]
        lines += [f'  <joint name="joint_{g}" type="revolute">',
                  f'    <parent link="{parent}"/><child link="{g}"/>',
                  f'    <origin xyz="{xyz[0]:.4f} {xyz[1]:.4f} {xyz[2]:.4f}"/>',
                  f'    <axis xyz="{ax}"/>',
                  '    <limit lower="-3.05" upper="3.05" effort="10" velocity="4"/>',
                  '  </joint>']
    lines.append("</robot>")
    (out / "model.urdf").write_text("\n".join(lines), encoding="utf-8")
    print(f"URDF 写出：{out}/model.urdf（{len(chain)} 段，{sum(len(v) for v in groups.values())} 个零件）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
