#!/usr/bin/env python3
"""STEP → 分实体 STL + 标注表（机械臂 3D 仿真的第 1 步）。

产物：
    ui/models/arm/part_00.stl …     每个实体一个 STL（毫米 → 米，Z 朝上，与 URDF 一致）
    ui/models/arm/parts.json        每个实体的包围盒 / 体积 / 质心（单位 mm）
    ui/models/arm/arm_model.json    自动猜的"实体 → 关节"映射（**猜的，要在标注页里改**）

用法：
    python3 tools/step_split.py --step ~/Documents/robomaster/27重装/自定义控制器/机械臂.STEP
    python3 tools/step_split.py --step ... --no-export   # 只出 json，不写 STL

依赖：cadquery-ocp（pip install cadquery-ocp）
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

from OCP.Bnd import Bnd_Box
from OCP.BRep import BRep_Builder
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepBuilderAPI import BRepBuilderAPI_Transform
from OCP.BRepGProp import BRepGProp
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.gp import gp_Trsf, gp_Vec
from OCP.GProp import GProp_GProps
from OCP.IFSelect import IFSelect_ReturnStatus
from OCP.STEPControl import STEPControl_Reader
from OCP.StlAPI import StlAPI_Writer
from OCP.TopAbs import TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
from OCP.TopoDS import TopoDS_Compound

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "ui" / "models" / "arm"


def read_solids(step: Path):
    reader = STEPControl_Reader()
    if reader.ReadFile(str(step)) != IFSelect_ReturnStatus.IFSelect_RetDone:
        raise SystemExit(f"读不了 STEP：{step}")
    reader.TransferRoots()
    shape = reader.OneShape()
    out = []
    ex = TopExp_Explorer(shape, TopAbs_SOLID)
    while ex.More():
        out.append(ex.Current())
        ex.Next()
    return out


def measure(solid):
    box = Bnd_Box()
    BRepBndLib.Add_s(solid, box)
    mn, mx = box.CornerMin(), box.CornerMax()
    props = GProp_GProps()
    BRepGProp.VolumeProperties_s(solid, props)
    c = props.CentreOfMass()
    return {
        "bbox": {
            "min": [round(mn.X(), 1), round(mn.Y(), 1), round(mn.Z(), 1)],
            "max": [round(mx.X(), 1), round(mx.Y(), 1), round(mx.Z(), 1)],
        },
        "size": [round(mx.X() - mn.X(), 1), round(mx.Y() - mn.Y(), 1), round(mx.Z() - mn.Z(), 1)],
        "volume": round(abs(props.Mass()), 0),
        "centroid": [round(c.X(), 1), round(c.Y(), 1), round(c.Z(), 1)],
    }


def export_stl(solid, path: Path) -> None:
    """导出单个实体。先平移到原点附近，再缩放到米，Z 朝上（three.js 可直接用）。"""
    trsf = gp_Trsf()
    trsf.SetScaleFactor(0.001)          # mm → m（先变换再三角化，否则 STL 是空的）
    moved = BRepBuilderAPI_Transform(solid, trsf, True).Shape()
    mesh = BRepMesh_IncrementalMesh(moved, 0.0004, False, 0.5, True)  # 0.4mm 偏转
    mesh.Perform()
    comp = TopoDS_Compound()
    builder = BRep_Builder()
    builder.MakeCompound(comp)
    builder.Add(comp, moved)
    writer = StlAPI_Writer()
    writer.ASCIIMode = False
    writer.Write(comp, str(path))


def guess_groups(parts: list[dict]) -> dict:
    """按"沿主轴从下到上"的启发式先猜一版（可被标注页覆盖）。

    假定 Z 是高度轴（STEP 通常如此）：
      最低的 20% → 固定底座；其余按高度分 6 段 → J0..J5。
    这只是起点，务必在标注页里改。
    """
    if not parts:
        return {"joints": [], "parts": {}}
    zs = [p["centroid"][2] for p in parts]
    z0, z1 = min(zs), max(zs)
    span = max(1.0, z1 - z0)
    assign = {}
    for p in parts:
        t = (p["centroid"][2] - z0) / span
        if t < 0.18:
            assign[p["id"]] = "base"
        else:
            j = min(5, int((t - 0.18) / 0.82 * 6))
            assign[p["id"]] = f"J{j}"
    return assign


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--step", required=True)
    ap.add_argument("--out", default=str(OUT))
    ap.add_argument("--no-export", action="store_true", help="只生成 json")
    args = ap.parse_args()

    step = Path(args.step).expanduser()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    solids = read_solids(step)
    print(f"实体数：{len(solids)}")

    parts = []
    for i, solid in enumerate(solids):
        m = measure(solid)
        pid = f"part_{i:02d}"
        m["id"] = pid
        if not args.no_export:
            export_stl(solid, out / f"{pid}.stl")
        parts.append(m)
        print(f"  {pid}: size={m['size']} vol={m['volume']:.0f}")

    (out / "parts.json").write_text(
        json.dumps({"source": str(step), "unit": "mm", "parts": parts},
                   ensure_ascii=False, indent=1))

    guess = guess_groups(parts)
    model = {
        "note": "自动猜测：按 Z 高度分段。请在标注页里改正后覆盖本文件。",
        "source": str(step),
        "unit": "mm→m",
        "joints": [{"name": f"J{i}", "part_of": [k for k, v in guess.items() if v == f"J{i}"]}
                   for i in range(6)],
        "base": [k for k, v in guess.items() if v == "base"],
        "parts": guess,
    }
    (out / "arm_model.json").write_text(json.dumps(model, ensure_ascii=False, indent=1))
    print(f"\n写出：{out}/parts.json、arm_model.json"
          + ("" if args.no_export else f"、{len(parts)} 个 STL"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
