#!/usr/bin/env python3
"""把 STEP 装配体拆成"可标注的零件"：每个实体一个 STL + parts.json。

标注流程配套：
  1. 本脚本跑出 ui/models/arm2parts/{part_000.stl …, parts.json}
  2. 打开 http://127.0.0.1:8765/label3d.html 逐零件点选归属（底座/J0..J5/电机）
  3. 导出 labels.json
  4. tools/urdf_from_labels.py --labels labels.json 生成正确关节树的 URDF

用法：
    python3 tools/export_parts.py --step "/Users/a1234/Documents/重装/机械臂装配体.STEP" \
        --out ui/models/arm2parts
"""
from __future__ import annotations

import argparse
import json
import re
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
from OCP.gp import gp_Ax1, gp_Dir, gp_Pnt, gp_Trsf

X2_RE = re.compile(r"\\X2\\([0-9A-Fa-f]+)\\X0\\")
SOLID_RE = re.compile(r"MANIFOLD_SOLID_BREP\s*\(\s*'((?:[^'\\]|\\.)*)'", re.S)


def decode_name(raw: str) -> str:
    s = X2_RE.sub(lambda m: bytes.fromhex(m.group(1)).decode("utf-16-be", "ignore"), raw)
    return s.strip()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--step", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    step_path = Path(args.step)
    text = step_path.read_text(encoding="utf-8", errors="replace")
    names = [decode_name(x) for x in SOLID_RE.findall(text)]

    reader = STEPControl_Reader()
    if reader.ReadFile(str(step_path)) != IFSelect_ReturnStatus.IFSelect_RetDone:
        raise SystemExit("STEP 读取失败")
    reader.TransferRoots()
    shape = reader.OneShape()

    solids = []
    ex = TopExp_Explorer(shape, TopAbs_SOLID)
    while ex.More():
        solids.append(ex.Current())
        ex.Next()
    print(f"实体数：{len(solids)}")

    # 朝向：底座在 +Z 那头 → 整体翻 180°（与 step_to_urdf 同一判据）
    zs = []
    for sh in solids:
        b = Bnd_Box()
        BRepBndLib.Add_s(sh, b)
        zs.append(((b.CornerMin().Z() + b.CornerMax().Z()) / 2, b))
    z0 = min(z for z, _ in zs)
    z1 = max(z for z, _ in zs)
    band = max(1.0, (z1 - z0) * 0.2)

    def vol_of(sh):
        pr = GProp_GProps()
        BRepGProp.VolumeProperties_s(sh, pr)
        return abs(pr.Mass())

    vlo = sum(vol_of(sh) for sh, (z, _) in zip(solids, zs) if z <= z0 + band)
    vhi = sum(vol_of(sh) for sh, (z, _) in zip(solids, zs) if z >= z1 - band)
    flip = vhi > vlo
    print(f"底朝判定：{'翻转' if flip else '保持'}")
    if flip:
        rot = gp_Trsf()
        rot.SetRotation(gp_Ax1(gp_Pnt(0, 0, 0), gp_Dir(1, 0, 0)), 3.141592653589793)
        solids = [s.Moved(TopLoc_Location(rot), False) for s in solids]

    out = Path(args.out)
    mesh_dir = out / "meshes"
    mesh_dir.mkdir(parents=True, exist_ok=True)

    parts = []
    for i, sh in enumerate(solids):
        b = Bnd_Box()
        BRepBndLib.Add_s(sh, b)
        if b.IsVoid():
            continue
        mn, mx = b.CornerMin(), b.CornerMax()
        pr = GProp_GProps()
        BRepGProp.VolumeProperties_s(sh, pr)
        c = pr.CentreOfMass()
        pid = f"part_{i:03d}"
        # 导出：mm→m
        trsf = gp_Trsf()
        trsf.SetScaleFactor(0.001)
        m = sh.Moved(TopLoc_Location(trsf), False)
        try:
            BRepMesh_IncrementalMesh(m, 0.0015, False, 0.6, True).Perform()
            comp = TopoDS_Compound()
            bb = BRep_Builder()
            bb.MakeCompound(comp)
            bb.Add(comp, m)
            w = StlAPI_Writer()
            w.ASCIIMode = False
            w.Write(comp, str(mesh_dir / f"{pid}.stl"))
        except Exception as exc:  # noqa: BLE001
            print(f"  STL 失败 {pid}: {exc}")

        parts.append({
            "id": pid,
            "name": names[i] if i < len(names) else "",
            "bbox": {"min": [round(mn.X(), 1), round(mn.Y(), 1), round(mn.Z(), 1)],
                     "max": [round(mx.X(), 1), round(mx.Y(), 1), round(mx.Z(), 1)]},
            "size": [round(mx.X() - mn.X(), 1), round(mx.Y() - mn.Y(), 1), round(mx.Z() - mn.Z(), 1)],
            "volume": round(abs(pr.Mass()), 0),
            "centroid": [round(c.X(), 1), round(c.Y(), 1), round(c.Z(), 1)],
        })

    (out / "parts.json").write_text(
        json.dumps({"source": str(step_path), "flip": flip, "unit": "mm", "parts": parts},
                   ensure_ascii=False, indent=1), encoding="utf-8")
    total = sum(f.stat().st_size for f in mesh_dir.glob("*.stl"))
    print(f"写出 {len(parts)} 个零件，STL 共 {total/1e6:.1f} MB → {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
