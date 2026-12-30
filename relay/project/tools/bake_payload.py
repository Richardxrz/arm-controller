"""对已提供的 STEP 做离线刚体计量。相同产品的每次装配都保留。"""
from pathlib import Path
import numpy as np, hashlib, sys, struct, json,zlib
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.BRep import BRep_Tool
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
from inspect_step import openstep,mc,exactbbox,TopExp_Explorer,TopLoc_Location,TopoDS,TopAbs_SOLID
here=Path(__file__).resolve().parents[1]
step=Path(sys.argv[1])
signature=hashlib.sha256(step.read_bytes()).hexdigest()
if signature!='d5fa7feefc7a54e820d2827ce4d75686bb32ad497b25df2cd8c4311390f60430':
    raise ValueError('零件分组与本次 STEP 不匹配，需先核对装配实例')
def children(o,what):
    it=TopExp_Explorer(o,what)
    while it.More():
        yield it.Current();it.Next()
def mesh(shape):
    tess=BRepMesh_IncrementalMesh(shape,0.24,False,.47,False)
    assert tess.IsDone()
    vs=[];idx=[];missing=0
    for face in children(shape,TopAbs_FACE):
        loc=TopLoc_Location()
        tri=BRep_Tool.Triangulation_s(TopoDS.Face(face),loc)
        if tri is None:missing+=1;continue
        first=len(vs)
        tr=loc.Transformation()
        for k in range(1,tri.NbNodes()+1):
            q=tri.Node(k).Transformed(tr)
            vs.append((q.X(),q.Y(),q.Z()))
        rev=face.Orientation()==TopAbs_REVERSED
        for k in range(1,tri.NbTriangles()+1):
            a,b,c=tri.Triangle(k).Get()
            idx.append((first+a-1,first+(c if rev else b)-1,first+(b if rev else c)-1))
    assert not missing,missing
    vertices=np.rint(np.array(vs)*100)
    assert np.max(np.abs(vertices))<32767
    return vertices.astype('<i2'),np.array(idx,dtype='<u4')
# (id, name, instances, nominal model, density or reference weight per occurrence, evidence)
labels=[
 ('sensor','SM11 模块',[0],'reference',383,'SM11 2020 标称整机质量。外壳含开放面，形心与惯量用整体包络估计。'),
 ('support','电机支承板',[1],'al',2.70,'CAD 标注 CNC，使用开槽后的实体净体积。'),
 ('motors','M3508 裸电机',[2,4],'bare',4.20,'拆减速箱版，按金属与绕组的混合等效密度估计。请用单台去箱称重修正。'),
 ('rollers','轮组',[3,5],'mixed',0,'三实体分别按铝芯、薄片和弹性体估计。仅作锁止刚体。'),
 ('plates','平板与固定板',[6,23],'glass',1.85,'CAD 厚 3 mm，按实物 4 mm 玻纤板修正。'),
 ('esc','C620 模块',[7,9],'reference',35,'参考 C620 整机质量。线束长度与实物待核。'),
 ('posts','铝柱',[8,12,13,14],'al',2.70,'按名称与实体净体积计入。'),
 ('escPlates','电调安装板',[10,11],'glass',1.85,'名称标注 3 mm，保留单独的 CAD 厚度。'),
 ('bearings','包胶轴承',[15,21,22],'bearing',4.70,'金属及包胶的混合等效密度。'),
 ('adapters','连接块',[16,17,18,20],'al',2.70,'金属连接件暂按铝合金。'),
 ('socket','尾部对接板',[19],'al',2.70,'沉台按铝合金估计。此板只计随动质量，腕部接口为实例 35。'),
 ('spacers','垫片',[24,25],'print',.62,'暂按 PLA 与 50% 等效实心率。'),
 ('connector','电气接口',[26],'mixedElectronic',2.0,'金属与塑料的等效密度。'),
 ('corners','CNC 拼接块',[27,29,30,31],'al',2.70,'CAD 标注 CNC。'),
 ('cap','CNC 多功能板',[28],'al',2.70,'保留 CAD 中的凹槽、开孔与台阶。'),
 ('cone','打印连接件',[32],'print',.62,'名称标注打印，暂按 PLA 与 50% 等效实心率。'),
 ('shell','导向件',[33],'print',.62,'按打印件估计，实物工艺待核。'),
 ('nut','顶部对接锁紧母',[35],'print',.62,'已按实物照片识别为黑色打印件，使用零件质量页的线材密度和实心率。腕部以此件为基准。')]
def colors(g):
    return {'al':0,'glass':1,'print':2,'bare':3,'reference':4,'mixed':5,'bearing':6,'mixedElectronic':6}[g]
groups=[dict(id=id,name=title,indices=indices,kind=kind,param=param,note=note) for id,title,indices,kind,param,note in labels]
cover={i:g for g in groups for i in g['indices']}
assert len(cover)==35 and sorted(cover)==[i for i in range(36) if i!=34]
def combine(components):
    m=sum(v for v,*_ in components)
    c=sum(v*r for v,r,I in components)/m
    tensor=sum(I+v*(np.eye(3)*np.sum((r-c)**2)-np.outer(r-c,r-c)) for v,r,I in components)
    return m,c,tensor/m
def upper(a):return a[np.triu_indices(3)].round(7).tolist()
def row(a):return np.array(a).round(6).tolist()
batch=[];metadata=[];bom=[]
for i,(path,obj,loc,local) in enumerate(openstep(step)):
    v,c,I=mc(obj)
    bbox=exactbbox(obj)
    if i==34:
        assert '50mm' in path[-1] and np.allclose(np.ptp(bbox,axis=0),[50,50,50],atol=.01)
        bom.append(dict(instance=i,part=path[-1],included=False,reason='50 mm 空间检查球体，不计质量'))
        continue
    if i in (2,4):assert 'M3508' in path[-1] and '拆减速箱' in path[-1]
    if i==0:assert 'SM11' in path[-1]
    if i==19:assert '端对接' in path[-1]
    if i==23:assert '对接母头固定板' in path[-1]
    if i==35:
        assert '对接锁紧母' in path[-1] and abs(bbox[0,1]+89)<1e-5
        # 照片中三辐开口周围的多个同心柱面定义上部接口。用几何验证登记基准。
        from OCP.BRepAdaptor import BRepAdaptor_Surface
        from OCP.GeomAbs import GeomAbs_Cylinder
        radii=set()
        for face in children(obj,TopAbs_FACE):
            surf=BRepAdaptor_Surface(TopoDS.Face(face))
            if surf.GetType()!=GeomAbs_Cylinder:continue
            cyl=surf.Cylinder();axis=cyl.Axis()
            if (abs(axis.Direction().Y())>.99999 and abs(axis.Location().X())<1e-5 and
                abs(axis.Location().Z()-3.5)<1e-5):radii.add(round(cyl.Radius(),3))
        assert {25.,27.,32.5}.issubset(radii)
    if i in (7,9):assert 'C620' in path[-1]
    g=cover[i]
    kind=g['kind'];vol=v*.001
    assert vol>0
    unit=I/v
    factor=4/3 if g['id']=='plates' else 1
    if i==0:
        c=bbox.mean(axis=0)
        l=bbox[1]-bbox[0]
        unit=np.diag(((l*l).sum()-l*l)/12)
        vol=0
    if g['id']=='plates':
        d=bbox[1]-bbox[0];ax=int(d.argmin())
        assert abs(d[ax]-3)<1e-3
        corr=(4**2-3**2)/12
        unit+=np.diag([0 if a==ax else corr for a in range(3)])
    mass=g['param'] if kind=='reference' else g['param']*vol*factor
    if kind=='mixed':
        components=[]
        for solid in children(obj,TopAbs_SOLID):
            w,r,J=mc(solid)
            rho=1.15 if np.max(np.ptp(exactbbox(solid),axis=0))>50 else 2.7
            components.append((w*rho*.001,r,J*rho*.001))
        mass,c,unit=combine(components)
        assert len(components)==3
    assert np.linalg.eigvalsh(unit)[0]>0 and np.linalg.eigvalsh(unit)[-1]<=np.trace(unit)*.5+1e-4
    vs,tri=mesh(obj)
    assert len(vs)>0 and len(tri)>0
    batch.append(struct.pack('<4I',i,colors(kind),len(vs),len(tri))+vs.tobytes()+tri.tobytes())
    metadata.append(dict(id=i,group=g['id'],g=round(mass,6),cc=round(vol*factor,7),c=row(c),I=upper(unit)))
    bom.append(dict(instance=i,part=path[-1],included=True,group=g['id'],grams=round(mass,6),raw_mm3=None if not vol else round(v,4),
          adjustment=factor,step_com_mm=row(c),unit_I_mm2=upper(unit),bbox_mm=row(bbox),triangles=len(tri)))
    print(i,g['id'],round(mass,2),len(vs),len(tri),flush=True)
assert len(metadata)==35 and len(bom)==36
total=sum(r['g'] for r in metadata)
print('grams',total,'triangles',sum(r.get('triangles',0) for r in bom))
tensor=dict(schema=2,sha256=signature,interface=35,datum=[0,-89,3.5],groups=groups,parts=metadata)
target=here/'app/src'
(target/'toolParts.ts').write_text('// 由 tools/bake_payload.py 从 STEP 装配树生成。保留实例和完整惯量。\nexport const toolData='+json.dumps(tensor,ensure_ascii=False,separators=(',',':')).replace('},{','},\n{')+' as const\n',encoding='utf8',newline='\n')
packed=struct.pack('<2I',0x38594c52,len(batch))+b''.join(batch)
(target/'tool.bin').write_bytes(zlib.compress(packed,9))
(here/'assets/tool-audit.json').write_text(json.dumps(dict(sha256=signature,interface=35,datum=tensor["datum"],occurrences=bom),ensure_ascii=False,indent=2)+'\n',encoding='utf8',newline='\n')
