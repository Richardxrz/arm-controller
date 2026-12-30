"""生成用于离线导入回归的原创 AP214 安装板样件，仅需要 Python 标准库。

运行 python tools/make_step_example.py 可在工程的 examples 下重建 bracket.step。
几何为 80 × 45 × 12 mm 的单实体，底面位于 Z=0。外角倒角为 5 mm，
中槽外廓为 30 × 12 mm，倒角为 3 mm。左右通孔是直径 10 mm 圆的
内接正 24 边形，中心距 56 mm。面均为平面，样件仅用于软件测试。
"""
from collections import Counter
from math import cos, sin, tau, hypot
from pathlib import Path


def rectangle(w, h, c):
    """逆时针方向的倒角矩形轮廓。"""
    x, y = w / 2, h / 2
    return [(-x + c, -y), (x - c, -y), (x, -y + c), (x, y - c),
            (x - c, y), (-x + c, y), (-x, y - c), (-x, -y + c)]


def bore(cx):
    """朝向材料的内孔，俯视时顺时针。"""
    return [(round(cx + 5 * cos(tau * i / 24), 9),
             round(-5 * sin(tau * i / 24), 9)) for i in range(24)]


def pairs(loop):
    return zip(loop, loop[1:] + loop[:1])


def real(x):
    return f'{x:.14f}'.rstrip('0') if x else '0.'


def numbers(vector):
    return '(' + ','.join(real(v) for v in vector) + ')'


def make_step():
    height = 12
    profiles = [rectangle(80, 45, 5), bore(-28), bore(28),
                list(reversed(rectangle(30, 12, 3)))]
    area = sum(a[0] * b[1] - b[0] * a[1]
               for loop in profiles for a, b in pairs(loop)) / 2
    assert 3052 < area < 3054
    entities = []

    def emit(data):
        ref = '#' + str(len(entities) + 1)
        entities.append(ref + '=' + data + ';')
        return ref

    def point(p):
        return emit(f"CARTESIAN_POINT('',{numbers(p)})")

    def direction(d):
        return emit(f"DIRECTION('',{numbers(d)})")

    def axis(p, normal, ref):
        n, u = direction(normal), direction(ref)
        return emit(f"AXIS2_PLACEMENT_3D('',{p},{n},{u})")

    app = emit("APPLICATION_CONTEXT('core data for automotive mechanical design processes')")
    emit(f"APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,{app})")
    ctx = emit(f"PRODUCT_CONTEXT('',{app},'mechanical')")
    part = emit(f"PRODUCT('RELAY-PLATE-01','Relay Bracket','Offline STEP sample',({ctx}))")
    emit(f"PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,({part}))")
    formation = emit(f"PRODUCT_DEFINITION_FORMATION('1','',{part})")
    design = emit(f"PRODUCT_DEFINITION_CONTEXT('part definition',{app},'design')")
    definition = emit(f"PRODUCT_DEFINITION('design','',{formation},{design})")
    shape = emit(f"PRODUCT_DEFINITION_SHAPE('','',{definition})")
    mm = emit("(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))")
    rad = emit("(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))")
    sr = emit("(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())")
    eps = emit(f"UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-7),{mm},'distance_accuracy_value','')")
    space = emit(f"(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT(({eps})) "
                 f"GLOBAL_UNIT_ASSIGNED_CONTEXT(({mm},{rad},{sr})) REPRESENTATION_CONTEXT('','3D'))")
    world = axis(point((0, 0, 0)), (0, 0, 1), (1, 0, 0))

    points, vertices, edges = {}, {}, {}
    uses = Counter()
    faces = []
    lower, upper = [], []
    for loop in profiles:
        lower.append([(x, y, 0) for x, y in loop])
        upper.append([(x, y, height) for x, y in loop])
    for loop in lower + upper:
        for p in loop:
            points[p] = point(p)
            vertices[p] = emit(f"VERTEX_POINT('',{points[p]})")

    def oriented_edge(a, b):
        # 相邻面共用同一个 EDGE_CURVE，遍历方向恰好相反。
        uses[a, b] += 1
        if (b, a) in edges:
            curve, sense = edges[b, a], '.F.'
        else:
            dx = [v - u for u, v in zip(a, b)]
            length = hypot(*dx)
            unit = direction([d / length for d in dx])
            vec = emit(f"VECTOR('',{unit},1.)")
            line = emit(f"LINE('',{points[a]},{vec})")
            curve = emit(f"EDGE_CURVE('',{vertices[a]},{vertices[b]},{line},.T.)")
            edges[a, b] = curve
            sense = '.T.'
        return emit(f"ORIENTED_EDGE('',*,*,{curve},{sense})")

    def face(loops, normal, ref):
        bounds = []
        for index, ring in enumerate(loops):
            edge_list = ','.join(oriented_edge(a, b) for a, b in pairs(ring))
            loop = emit(f"EDGE_LOOP('',({edge_list}))")
            kind = 'FACE_BOUND' if index else 'FACE_OUTER_BOUND'
            bounds.append(emit(f"{kind}('',{loop},.T.)"))
        placement = axis(points[loops[0][0]], normal, ref)
        surface = emit(f"PLANE('',{placement})")
        faces.append(emit(f"ADVANCED_FACE('',({','.join(bounds)}),{surface},.T.)"))

    face(upper, (0, 0, 1), (1, 0, 0))
    face([list(reversed(loop)) for loop in lower], (0, 0, -1), (1, 0, 0))
    for bottom, top in zip(lower, upper):
        for (a, b), (c, d) in zip(pairs(bottom), pairs(top)):
            dx, dy = b[0] - a[0], b[1] - a[1]
            length = hypot(dx, dy)
            u, v = dx / length, dy / length
            face([[a, b, d, c]], (v, -u, 0), (u, v, 0))

    assert (len(vertices), len(edges), len(faces)) == (128, 192, 66)
    assert all(uses[a, b] == uses[b, a] == 1 for a, b in edges)
    shell = emit(f"CLOSED_SHELL('',({','.join(faces)}))")
    solid = emit(f"MANIFOLD_SOLID_BREP('Relay Bracket',{shell})")
    rep = emit(f"ADVANCED_BREP_SHAPE_REPRESENTATION('',({world},{solid}),{space})")
    emit(f"SHAPE_DEFINITION_REPRESENTATION({shape},{rep})")
    header = [
        'ISO-10303-21;', 'HEADER;',
        "FILE_DESCRIPTION(('Relay mounting plate for offline import tests'),'2;1');",
        "FILE_NAME('bracket.step','2026-12-29T00:00:00',('Relay'),('Relay'),"
        "'make_step_example.py','Relay','');",
        "FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));", 'ENDSEC;', 'DATA;',
    ]
    data = '\n'.join(header + entities + ['ENDSEC;', 'END-ISO-10303-21;', ''])
    return data.encode('ascii'), area * height


if __name__ == '__main__':
    data, volume = make_step()
    destination = Path(__file__).resolve().parents[1] / 'examples' / 'bracket.step'
    destination.parent.mkdir(exist_ok=True)
    destination.write_bytes(data)
    print(f'{destination.name} | 80 x 45 x 12 mm | {volume:.6f} mm^3 | {len(data)} bytes')
