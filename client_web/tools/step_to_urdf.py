#!/usr/bin/env python3
"""STEP 装配体 → 命名的分零件 STL + URDF（不依赖 XCAF，全靠文件顺序 + 内建名称）。

原理：
  1. STEP 文本里每个 `MANIFOLD_SOLID_BREP ( '名字', #ref )` 自带零件名（中文常以 \\X2\\...\\X0\\ 编码）
  2. STEPControl_Reader 读几何，实体枚举顺序与文件顺序一致 → 按下标配对名字
  3. 按"沿高度分段"把零件分组为 base + J0..J5（先给一版能动的 URDF，轴/位置后续可按实物改）

用法：
    python3 tools/step_to_urdf.py --step "/Users/.../机械臂装配体.STEP" --out ui/models/arm2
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


def TopoDS_Shape_TopLoc(shape, trsf):
    return shape.Moved(TopLoc_Location(trsf), False)
from OCP.gp import gp_Trsf, gp_Vec, gp_Ax1, gp_Pnt, gp_Dir
from OCP.TopLoc import TopLoc_Location

SOLID_RE = re.compile(r"MANIFOLD_SOLID_BREP\s*\(\s*'((?:[^'\\]|\\.)*)'", re.S)
X2_RE = re.compile(r"\\X2\\([0-9A-Fa-f]+)\\X0\\")


def decode_step_name(raw: str) -> str:
    """把 STEP 的 \\X2\\xxxx\\X0\\ 十六进制解成 Unicode。"""
    def rep(m):
        h = m.group(1)
        try:
            return bytes.fromhex(h).decode("utf-16-be", "ignore")
        except Exception:  # noqa: BLE001
            return ""
    s = X2_RE.sub(rep, raw)
    return s.replace("\\X\\", "").strip()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--step", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--links", type=int, default=6)
    args = ap.parse_args()

    step_path = Path(args.step)
    text = step_path.read_text(encoding="utf-8", errors="replace")
    names = [decode_step_name(m) for m in SOLID_RE.findall(text)]
    print(f"STEP 文本里实体数：{len(names)}")

    reader = STEPControl_Reader()
    if reader.ReadFile(str(step_path)) != IFSelect_ReturnStatus.IFSelect_RetDone:
        raise SystemExit("STEP 读取失败")
    reader.TransferRoots()
    shape = reader.OneShape()

    out = Path(args.out)
    (out / "meshes").mkdir(parents=True, exist_ok=True)

    solids = []
    ex = TopExp_Explorer(shape, TopAbs_SOLID)
    while ex.More():
        solids.append(ex.Current())
        ex.Next()
    print(f"OCP 枚举实体数：{len(solids)}")

    # ---- 朝向自适应：底座通常是"体积大、投影宽"的那一头 ----
    # STEP 里 Z 轴方向不一定朝上（这个装配体整臂在 -Z），先量两头体积再决定是否翻转
    def _zc(sh):
        b = Bnd_Box()
        BRepBndLib.Add_s(sh, b)
        mn, mx = b.CornerMin(), b.CornerMax()
        pr = GProp_GProps()
        BRepGProp.VolumeProperties_s(sh, pr)
        return (mn.Z() + mx.Z()) / 2, abs(pr.Mass())

    zc = [_zc(sh) for sh in solids]
    zs_all = [c[0] for c in zc]
    zlo, zhi = min(zs_all), max(zs_all)
    band = max(1.0, (zhi - zlo) * 0.2)
    vol_lo = sum(v for z, v in zc if z <= zlo + band)
    vol_hi = sum(v for z, v in zc if z >= zhi - band)
    flip = vol_hi > vol_lo          # 底座在 +Z 那一头 → 需要翻过来
    print(f"底座判定：-Z 侧体积 {vol_lo:.0f} / +Z 侧体积 {vol_hi:.0f} → "
          f"{'翻转 180°' if flip else '保持原朝向'}")
    if flip:
        rot = gp_Trsf()
        rot.SetRotation(gp_Ax1(gp_Pnt(0, 0, 0), gp_Dir(1, 0, 0)), 3.141592653589793)
        solids = [sh.Moved(TopLoc_Location(rot), False) for sh in solids]

    parts = []
    for i, solid in enumerate(solids):
        box = Bnd_Box()
        BRepBndLib.Add_s(solid, box)
        if box.IsVoid():
            continue
        mn, mx = box.CornerMin(), box.CornerMax()
        props = GProp_GProps()
        BRepGProp.VolumeProperties_s(solid, props)
        c = props.CentreOfMass()
        name = names[i] if (len(names) == len(solids) and i < len(names)) else f"solid_{i:03d}"
        parts.append({
            "i": i,
            "name": name,
            "bbox": {"min": [round(mn.X(), 1), round(mn.Y(), 1), round(mn.Z(), 1)],
                     "max": [round(mx.X(), 1), round(mx.Y(), 1), round(mx.Z(), 1)]},
            "centroid": [round(c.X(), 1), round(c.Y(), 1), round(c.Z(), 1)],
            "volume": round(abs(props.Mass()), 0),
        })

    # ---- 按"接触关系"分组成连杆（比按 Z 切更符合实际装配）----
    def overlap(a, b, tol=1.5):
        return (a["bbox"]["min"][0] - tol <= b["bbox"]["max"][0] and
                b["bbox"]["min"][0] - tol <= a["bbox"]["max"][0] and
                a["bbox"]["min"][1] - tol <= b["bbox"]["max"][1] and
                b["bbox"]["min"][1] - tol <= a["bbox"]["max"][1] and
                a["bbox"]["min"][2] - tol <= b["bbox"]["max"][2] and
                b["bbox"]["min"][2] - tol <= a["bbox"]["max"][2])

    n_p = len(parts)
    parent = list(range(n_p))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for i in range(n_p):
        for j in range(i + 1, n_p):
            if overlap(parts[i], parts[j]):
                ri, rj = find(i), find(j)
                if ri != rj:
                    parent[ri] = rj

    comps: dict[int, list[int]] = {}
    for i in range(n_p):
        comps.setdefault(find(i), []).append(i)
    comp_list = sorted(comps.values(), key=lambda c: -sum(parts[i]["volume"] for i in c))
    print(f"接触聚类：{len(comp_list)} 个刚体簇（零件 {n_p}）")

    def comp_box(c):
        b = Bnd_Box()
        for i in c:
            BRepBndLib.Add_s(solids[parts[i]["i"]], b)
        return b

    # 底座 = 体积最大的簇里、Z 最低的那个（翻转后底座在底部）
    boxes = {k: comp_box(c) for k, c in enumerate(comp_list)}
    def box_vol(k):
        mn, mx = boxes[k].CornerMin(), boxes[k].CornerMax()
        return (mx.X() - mn.X()) * (mx.Y() - mn.Y()) * (mx.Z() - mn.Z())
    base_k = max(range(len(comp_list)),
                 key=lambda k: (box_vol(k) if boxes[k].CornerMin().Z() < 0.3 else 0))

    # 链式排序：从底座出发，每次选离当前最近的簇
    remaining = set(range(len(comp_list))) - {base_k}
    order_k = [base_k]
    cur = base_k
    while remaining:
        cc = boxes[cur].Get() if hasattr(boxes[cur], "Get") else None
        mn0, mx0 = boxes[cur].CornerMin(), boxes[cur].CornerMax()
        c0 = ((mn0.X() + mx0.X()) / 2, (mn0.Y() + mx0.Y()) / 2, (mn0.Z() + mx0.Z()) / 2)
        def dist(k):
            mn, mx = boxes[k].CornerMin(), boxes[k].CornerMax()
            c = ((mn.X() + mx.X()) / 2, (mn.Y() + mx.Y()) / 2, (mn.Z() + mx.Z()) / 2)
            return (c[0] - c0[0]) ** 2 + (c[1] - c0[1]) ** 2 + (c[2] - c0[2]) ** 2
        nxt = min(remaining, key=dist)
        order_k.append(nxt); remaining.discard(nxt); cur = nxt

    if len(comp_list) < 3:
        # AABB 接触聚类在密集装配上会连成一坨 → 回退到"沿 Z 分段"
        print("聚类不可用，回退 Z 分段")
        zs = [p["centroid"][2] for p in parts]
        z0, z1 = min(zs), max(zs)
        span = max(1.0, z1 - z0)
        group_of = {}
        for p in parts:
            t = (p["centroid"][2] - z0) / span
            group_of[p["i"]] = ("base" if t < 0.15
                                else f"J{min(args.links - 1, int((t - 0.15) / 0.85 * args.links))}")
        groups = {}
        for p in parts:
            groups.setdefault(group_of[p["i"]], []).append(p["i"])
        comp_list = None

    # 簇 → 7 组（base + 6 关节）：簇多于 7 时把尾部合并
    n_groups = args.links + 1
    if comp_list is None:
        pass
    elif len(order_k) <= n_groups:
        chunks = [[k] for k in order_k] + [[] for _ in range(n_groups - len(order_k))]
    else:
        # 前 6 个簇各成一组，其余全并入最后一组
        chunks = [[k] for k in order_k[:n_groups - 1]]
        chunks.append(order_k[n_groups - 1:])

    names_order = ["base"] + [f"J{k}" for k in range(args.links)]
    if comp_list is None:
        chunks = []
    groups = groups if comp_list is None else {}
    for gname, chunk in zip(names_order, chunks):
        ids: list[int] = []
        for k in chunk:
            ids.extend(parts[i]["i"] for i in comp_list[k])
        groups[gname] = ids
    group_of = {i: g for g, ids in groups.items() for i in ids}
    print("分组：", {g: len(v) for g, v in groups.items()})

    # ---- 关节原点估计：沿 Z 每段的顶部作为转轴位置 ----
    def box_of(ids):
        b = Bnd_Box()
        for i in ids:
            BRepBndLib.Add_s(solids[i], b)
        return b

    order = ["base"] + [f"J{k}" for k in range(args.links)]
    order = [g for g in order if g in groups]
    origins = {"base": (0.0, 0.0, 0.0)}
    for k in range(args.links):
        g = f"J{k}"
        if g not in groups:
            continue
        parent = "base" if k == 0 else f"J{k-1}"
        bp, bc = box_of(groups[parent]), box_of(groups[g])
        pmin, pmax = bp.CornerMin(), bp.CornerMax()
        cmin, cmax = bc.CornerMin(), bc.CornerMax()
        ox = ((pmax.X() + pmin.X()) / 2 + (cmax.X() + cmin.X()) / 2) / 2
        oy = ((pmax.Y() + pmin.Y()) / 2 + (cmax.Y() + cmin.Y()) / 2) / 2
        oz = pmax.Z()
        origins[g] = (ox, oy, oz)

    def place(shape, origin):
        """把世界坐标的几何搬到 origin 为原点的局部坐标，并 mm→m。"""
        t1 = gp_Trsf()
        v = gp_Vec(-origin[0], -origin[1], -origin[2])
        t1.SetTranslation(v)
        s1 = shape.Moved(TopLoc_Location(t1), False)
        t2 = gp_Trsf()
        t2.SetScaleFactor(0.001)
        return s1.Moved(TopLoc_Location(t2), False)

    for g in order:
        comp = TopoDS_Compound()
        b = BRep_Builder()
        b.MakeCompound(comp)
        for i in groups[g]:
            b.Add(comp, place(solids[i], origins[g]))
        BRepMesh_IncrementalMesh(comp, 0.0004, False, 0.5, True).Perform()
        w = StlAPI_Writer()
        w.ASCIIMode = False
        w.Write(comp, str(out / "meshes" / f"{g}.stl"))

    # ---- URDF ----
    lines = ['<?xml version="1.0"?>', f'<robot name="{step_path.stem}">']
    for g in order:
        lines.append(f'  <link name="{g}">')
        lines.append(f'    <visual><geometry><mesh filename="meshes/{g}.stl"/></geometry></visual>')
        lines.append('  </link>')
    for k in range(args.links):
        g = f"J{k}"
        if g not in groups:
            continue
        parent = "base" if k == 0 else f"J{k-1}"
        if parent not in origins:
            parent = "base"
        o, op = origins[g], origins[parent]
        xyz = [round((o[0] - op[0]) * 0.001, 4),
               round((o[1] - op[1]) * 0.001, 4),
               round((o[2] - op[2]) * 0.001, 4)]
        axis = "0 0 1" if k == 0 else "0 1 0"
        lines.append(f'  <joint name="joint{k}" type="revolute">')
        lines.append(f'    <parent link="{parent}"/><child link="{g}"/>')
        lines.append(f'    <origin xyz="{xyz[0]} {xyz[1]} {xyz[2]}"/>')
        lines.append(f'    <axis xyz="{axis}"/>')
        lines.append('    <limit lower="-3.05" upper="3.05" effort="10" velocity="3"/>')
        lines.append('  </joint>')

    lines.append("</robot>")
    (out / "model.urdf").write_text("\n".join(lines), encoding="utf-8")
    (out / "parts.json").write_text(
        json.dumps({"source": str(step_path), "parts": parts, "groups": group_of,
                    "origins": {k: list(v) for k, v in origins.items()}},
                   ensure_ascii=False, indent=1), encoding="utf-8")

    print(f"写出：{out}/model.urdf、meshes/（{len(groups)} 个）")
    print("分组：", {g: len(v) for g, v in sorted(groups.items())})
    for p in parts[:8]:
        print(f"  #{p['i']} {p['name'][:28]!r} z={p['centroid'][2]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
