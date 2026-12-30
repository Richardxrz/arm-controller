"""从原装配信息和原版 7 个 STL 派生质量组。用法见 tools/负载构建.md。"""
import numpy as np, json, hashlib, sys
from pathlib import Path
root=Path(sys.argv[1])
p=json.loads((root/'parts.json').read_text(encoding='utf8'))
lay=json.loads((root/'view-layout.json').read_text(encoding='utf8'))
parts=p['parts']
def stl(link):
    dtype=[('n','<f4',3),('v','<f4',(3,3)),('s','<u2')]
    file=root/'meshes'/(link+'.stl')
    if hashlib.sha256(file.read_bytes()).hexdigest()!=lay['sha256'][link]:
        raise ValueError('原装配的三角片次序已变，请重做分组 '+link)
    a=np.fromfile(file,dtype=dtype,offset=84)['v']
    return a.astype(float)*1000+np.array(p['origins'][link])
def bbox(v):
    a=v.reshape(-1,3)
    return np.array([a.min(axis=0),a.max(axis=0)])
def tri_vol(a,c=(0,0,0)):
    b=a-c
    return np.einsum('ij,ij->i',b[:,0],np.cross(b[:,1],b[:,2]))/6
def ids_for(link):
    return [s['i'] for s in parts if p['groups'][str(s['i'])]==link]
ends={
 'base':[26440,67048,159314,208497,238001,261685,298789,313789,359933],
 'J0':[37796,75480,92432,109384],
 'J1':[103684],
 'J2':[46538,76298,85626,92926],
 'J3':[36388,668997,714857,720625,726393,732161,737929,743697,749465,778969,815709,853229,916321,1012929,1020229,1027529,1034829,1042129,1049429,1056729,1064029],
 'J4':[119066,133906,140290,153134,165978,178822,182532,186242,189952,192448,194944,197440,203624,209808,215992,218488,220984,223480,252670,270322,292646,322022,337486,339982,342478,344974,351362,357750,364138,376918,400690,412362,427366,431248,444576,448460,542354,555682,590684,603888,619980,634828,638712,653556,657440,688656,708624,722592,737776,758896,770292,776794,783296,788562,793828,799094,819990,841046,855370,858958,862306],
 'J5':[7300,14600,21900,29200,36500,43800,60192,66740,154831,181983,220603,243503,251843,293667,313987,352619,372587]
}
def each():
    for j,lasts in ends.items():
        a=stl(j)
        ids=ids_for(j)
        assert len(lasts)==len(ids) and len(a)==lasts[-1]
        begin=0
        for i,end in zip(ids,lasts):
            targets=[x for x in lay['links'] for old,lo,hi in x['slices'] if old==j and begin>=lo and end<=hi]
            assert len(targets)==1
            yield i,a[begin:end],targets[0]['name'],np.array(targets[0]['center'])
            begin=end
# Nominal plate thickness in the source CAD. Correction to the field thickness
# is made in the app, not in these meshes. Grouping is by the preview joint.
groups=[
('固定座','al',[24],24,'8 mm 底座带侧孔，位于固定侧。'),
('底座侧板','plate',[13,15],15,'两片等厚侧板，保留大开孔与弧槽。',4),
('肩轴支座','al',[19],19,'C 形座有两层深腔，最大厚度 19.2 mm。'),
('盖板与内衬','print',[16,17],16,'薄壳与局部凸台，暂按打印件，内部电子件未知。'),
('肩轴轴承','bearing',[18],18,'环形轴承包络，留出滚道空隙。'),
('肩轴法兰','al',[20,21],20,'轴端连接盘，按铝件估算。'),
('大臂侧板','plate',[14,22],14,'对称的镂空三角连接板。',4),
('大臂空心梁','al',[0],0,'薄壁箱形梁，约 1.5 mm 壁厚。按空心铝型材估算，材质待核。'),
('肩部隔块','print',[23,45],45,'相同轮廓，厚度分别为 10、25 mm。暂按打印隔块。'),
('肘部沉台板','al',[3],3,'多层台阶与斜撑减重槽，最厚约 8.5 mm。'),
('肘部平板','plate',[11],11,'大环与连接耳在同一板面。',4),
('肘部隔块','print',[12],12,'厚 6 mm 的夹层垫块，与肩部隔块同类，待核。'),
('肘部环座','al',[4,26,27,28,29],28,'环形沉台、法兰和轴端压圈。'),
('肘部轴承','bearing',[25],25,'滚道与轴承包络。'),
('肘部隔柱','al',list(range(5,11)),4,'六根 40 mm 连接柱，图示为相邻环座。'),
('肘部紧固件','steel',list(range(31,39)),4,'八颗连接螺钉，图示为对应环座。'),
('肘部电机','im',[1,2],2,'原装配已有 IM6014。整机只计一次，壳体随 J1。'),
('小臂镂空梁','al',[30],30,'厚 10 mm，除贯穿镂空外还有深约 4 mm 的沉台。'),
('前臂侧板','plate',[46],46,'J3 侧固定板，按实物厚度修正。',3),
('前臂斜置板','plate',[50,51],51,'沿梁向测厚约 4.02 mm，两片为 J4 定子支板。',4),
('前臂连接梁','al',[48],48,'8 mm 梁，带减重槽、局部台阶和沉孔。'),
('前臂垫柱','print',[47],47,'圆角长支柱带四个贯穿孔，暂按打印件。'),
('前臂法兰','al',[49],49,'J3 侧的带孔法兰。'),
('前臂轴承','bearing',[116],116,'薄壁轴承包络。'),
('前臂紧固件','steel',list(range(39,45)),46,'六颗连接螺钉，图示为相邻板。'),
('腕部底板','plate',[100],100,'带镂空和安装孔的水平平板。',4),
('腕部侧板','plate',[86,105],86,'两片竖向平板，按实物厚度修正。',3),
('腕部法兰','al',[85,102,103,104],104,'轴端圆环、压圈与连接法兰。'),
('腕部轴承','bearing',[101],101,'轴承包络。'),
('腕部连接件','steel',list(range(106,111)),100,'立柱及连接螺钉，图示为相邻底板。'),
('M2006','m2006',list(range(87,100)),91,'仅作为随腕部运动的 90 g 质量，实物若不同可改重。'),
('同步轮组件','al',[111,112,113,114],111,'同步轮、轮毂及连接件，按铝件估算。'),
('传动带','belt',[115],115,'软带近似，不建模其弹性或驱动耦合。'),
('末端支爪','print',[56],56,'三叉形支架，暂按打印件。'),
('末端嵌件','steel',[57,58,59],57,'三个含交叉孔的方形嵌件，材质待核。'),
('末端紧固件','steel',list(range(60,72))+list(range(77,83)),75,'连接螺钉和垫圈，图示为对应环座。'),
('末端环座','al',[72,74,75,76,83,84],75,'阶梯环座、端盖和压环，薄垫片并入估算。'),
('末端轴承','bearing',[73],73,'滚道与轴承包络。'),
('腕座侧板','plate',[54,55],46,'双板后的两片侧板随 J4 转动，缩略图借用同类支板。',3),
('腕座连接板','plate',[53],51,'沿梁轴连接至 J4 输出盘，缩略图为同类板。',4),
('腕座输出盘','al',[52],49,'厚 8 mm 的 J4 轴端输出盘，图示为同类法兰。')
]

def central(a,com,v):
    # Signed integration of second moments about the CAD centre of mass in mm.
    y=a-com
    s=y.sum(axis=1)
    w=tri_vol(y)
    vol=w.sum()
    dr=np.linalg.norm(w@s/4/max(1,vol))
    cov=(np.einsum('i,ijk,ijl->kl',w,y,y)+np.einsum('i,ij,ik->jk',w,s,s))/20/max(1,vol)
    if abs(vol/v-1)<.025 and dr<.5 and np.linalg.eigvalsh(cov)[0]>0:
        return cov,'integral'
    # Non-closed meshes retain the CAD volume & centroid. Use a principal-axis
    # proxy for second moments only. Never replace volume by the bounding box.
    n=np.linalg.norm(np.cross(y[:,1]-y[:,0],y[:,2]-y[:,0]),axis=1)
    axes=np.linalg.eigh(np.einsum('i,ijk,ijl->kl',n,y,y))[1]
    d=np.ptp(y.reshape(-1,3)@axes,axis=0)
    return axes@np.diag(d*d/12)@axes.T,'box'

def main():
    assert sorted(i for g in groups for i in g[2])==list(range(len(parts)))==list(range(117))
    one={}
    for i,a,target,centre in each():
        rec=parts[i]
        com=np.array(rec['centroid'])
        vol=rec['volume']
        cov,method=central(a,com,vol)
        if i==0:
            # 60 x 40 mm slotted hollow box section. Infer the longitudinal
            # direction from its main wall planes. Holes already affect CAD mass.
            d=np.array([-.30113137,0,.95358266])
            t=np.array([d[2],0,-d[0]])
            axes=np.stack([t,[0,1,0],d],axis=1)
            dims=np.ptp(a.reshape(-1,3)@axes,axis=0)
            w,h,l=dims
            wi,hi=w-3,h-3
            area=w*h-wi*hi
            cov=axes@np.diag([(w**3*h-wi**3*hi)/area,(w*h**3-wi*hi**3)/area,l*l])@axes.T/12
            method='tube'
        link=int(target[-1]) if target!='base' else -1
        rel=com-centre
        if link==3 and i in (52,53,54,55):
            u=np.array([133.9,0.,-66.])
            rel-=u/np.linalg.norm(u)*79.65+[0,5,0]
            link=4
        elif link in (4,5):
            rel+=np.array([0,2.5,-56.5 if link==5 else 0.])
            link=5
        one[i]=(link,vol,rel,cov,method)
    out=[]
    for title,kind,ids,picture,note,*thick in groups:
        link,=set(one[i][0] for i in ids)
        vol=sum(one[i][1] for i in ids)
        c=sum(one[i][1]*one[i][2] for i in ids)/vol
        cov=sum(one[i][1]*(one[i][3]+np.outer(one[i][2]-c,one[i][2]-c)) for i in ids)/vol
        if kind=='im':
            c=one[2][2]
            cov=np.diag([65**2/16,60**2/12,65**2/16])
        if kind=='m2006':
            cov=np.diag([24.4**2/16,64.8**2/12,24.4**2/16])
        I=np.eye(3)*np.trace(cov)-cov
        assert np.linalg.eigvalsh(cov)[0]>0
        record=dict(link=link,name=title,kind=kind,ids=ids,thumb=picture,note=note,volume=vol,com=c.round(4).tolist(),
                    unitI=I[np.triu_indices(3)].round(5).tolist(),thickness=thick[0] if thick else 0)
        out.append(record)
    meta=dict(groups=out,parts=[dict(id=i,link=one[i][0],mm3=int(one[i][1]),com=one[i][2].round(4).tolist(),
           method=one[i][4] if i not in (1,2) and not 87<=i<=99 else 'motor') for i in sorted(one)])
    dest=Path(__file__).resolve().parents[1]
    (dest/'app/src/partData.ts').write_text('// 由 tools/cad_mass.py 生成。坐标单位为 mm，单位质量惯量为 mm²。\nexport const partData='+json.dumps(out,separators=(',',':'),ensure_ascii=False).replace('},{','},\n{')+' as const\n',encoding='utf8')
    (dest/'assets/mass-groups.json').write_text(json.dumps(meta,indent=2,ensure_ascii=False)+'\n',encoding='utf8')
    print('实体',len(parts),'分组',len(out),'近似二阶矩', [x['id'] for x in meta['parts'] if x['method']=='box'])
if __name__=='__main__':
    main()
