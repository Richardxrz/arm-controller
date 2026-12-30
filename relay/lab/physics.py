"""独立地根据原 URDF、附加 URDF、STL 和规格表，校验质量属性与两种客户端。"""
import sys, math, csv, io, struct, json, hashlib, subprocess
from pathlib import Path
import xml.etree.ElementTree as ET
import numpy as np

BASE=Path(__file__).resolve().parent.parent
src=BASE/'project'
data=Path(sys.argv[1]).resolve()
cmd=Path(sys.argv[2]).resolve()
out=Path(sys.argv[3])
doc=json.loads((data/'drives.json').read_text(encoding='utf8'))
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
si_specs={'8009':(.049,.0617,.896),'4340':(.0285,.0533,.362)}
ids={0:('8009',2,-.03485),1:('8009',1,-.0045),3:('4340',1,.0112),4:('4340',1,-.0025),5:('4340',3,.07965)}
source=ET.parse(src/'assets/preview/model.urdf').getroot()
report={'ok':False,'model':doc['version'],'binary':sha(cmd),'physical':{},'mass':{},'preserved':{}}
assert doc['application']==sha(src/'app/dist/index.html')
for p in (src/'assets/preview/meshes').glob('*.stl'):
    assert (data/'meshes'/p.name).read_bytes()==p.read_bytes()
    report['preserved'][p.name]=sha(p)
assert len(report['preserved'])==7
rows=list(csv.reader((data/'drives.csv').read_text(encoding='utf-8-sig').splitlines()))
assert len(rows)==6
for r,s in zip(rows[1:],ids):
    code,d,q=ids[s];rad,h,kg=si_specs[code]
    assert r[0]=='J'+str(s) and r[1]=='DM-J'+code+'-2EC' and r[2]=='24'
    assert np.allclose([float(n) for n in r[3:6]],[rad*2000,h*1000,kg*1000],rtol=0,atol=1e-9)
    assert r[13]==('梁向' if d==3 else 'XYZ'[d]) and abs(float(r[14])*.001-q)<1e-12
assert sum(1 for _ in (data/'meshes').glob('*.stl'))==17
def stl(name):
    p=data/name
    assert p.resolve().parent==(data/'meshes').resolve()
    b=p.read_bytes()
    count=struct.unpack_from('<I',b,80)[0]
    assert count and len(b)==84+count*50
    tri=np.frombuffer(b,dtype=[('n','<f4',(3,)),('abc','<f4',(3,3)),('flag','<u2')],offset=84)
    v=tri['abc'].astype('f8').reshape((-1,3))
    assert np.isfinite(v).all() and np.max(abs(v))<1.5
    return v
def xyz(item,tag='origin'):
    n=item.find(tag)
    if n is None:return np.zeros(3)
    if tag=='origin':assert not np.any(np.fromstring(n.get('rpy','0 0 0'),sep=' '))
    a=np.fromstring(n.get('xyz'),sep=' ')
    assert a.shape==(3,) and np.isfinite(a).all()
    return a
def rz(axis,theta):
    x,y,z=axis
    k=np.array([[0.,-z,y],[z,0.,-x],[-y,x,0.]])
    t=math.radians(theta)
    return np.eye(3)+math.sin(t)*k+(1-math.cos(t))*k@k
def read(four):
    tree=ET.parse(data/('Relay-Arm-four.urdf' if four else 'Relay-Arm.urdf')).getroot()
    links={it.get('name'):it for it in tree.findall('link')}
    n=4 if four else 5
    assert len(links)==len(tree.findall('link'))==7+n
    meshes={}
    for key,link in links.items():
        for vis in link.findall('visual'):
            filename=vis.find('geometry/mesh').get('filename')
            assert filename not in meshes
            meshes[filename]=stl(filename)
    assert len(meshes)==7+2*n
    children={k:[] for k in links}
    assert len(tree.findall('joint'))==6+n
    for j in tree.findall('joint'):
        kind=j.get('type');p=j.find('parent').get('link');child=j.find('child').get('link')
        if kind=='continuous':
            k=int(j.get('name')[-1])
            ref=source.find('joint[@name="joint%d"]'%k)
            assert child=='J%d'%k and p==ref.find('parent').get('link')
            assert np.array_equal(xyz(ref),xyz(j)) and np.array_equal(xyz(j,'axis'),xyz(ref,'axis'))
            assert np.linalg.norm(xyz(j,'axis'))==1
        else:
            assert kind=='fixed' and child.startswith('DM_')
            k=None
        children[p].append((child,xyz(j),xyz(j,'axis'),k))
    seen=set()
    def visit(p):
        assert p not in seen
        seen.add(p)
        for q,*_ in children[p]:visit(q)
    visit('base');assert seen==set(links)
    weights={}
    error=0.
    for k,(code,d,offset) in ids.items():
        if k==1 and four:continue
        node='DM_%s_J%d'%(code,k)
        body=links[node]
        inertial=body.find('inertial')
        assert np.array_equal(xyz(inertial),np.zeros(3))
        r,h,m=si_specs[code]
        assert float(inertial.find('mass').get('value'))==m
        i=inertial.find('inertia')
        tensor=np.array([[float(i.get('i'+''.join(sorted([a,b])))) for b in 'xyz'] for a in 'xyz'])
        formula=np.eye(3)*m*(3*r*r+h*h)/12
        axis=np.array([.1339,0.,-.066]) if k==5 else np.eye(3)[d]
        axis/=np.linalg.norm(axis)
        formula+=(m*r*r/2-formula[0,0])*np.outer(axis,axis)
        assert np.linalg.eigvalsh(tensor)[0]>0 and np.max(abs(formula-tensor))<1e-12
        weights[node]=(m,tensor)
        parent='J3' if k==5 else ('J%d'%(k-1) if k else 'base')
        mount=next(x[1] for x in children[parent] if x[0]==node)
        if k==5:
            assert len(body.findall('visual'))==2
            assert np.max(abs(mount-axis*offset-[0.,.005,0.]))<1e-11
            assert np.array_equal(xyz(body.findall('visual')[1]),np.zeros(3))
        else:
            base=next(x[1] for x in children[parent] if x[0]=='J%d'%k)
            shaft=links['J%d'%k].find('visual[@name="%s-flange"]'%node)
            assert np.max(abs(mount-base-xyz(shaft)))<1e-11
            assert np.max(abs(xyz(shaft)-np.eye(3)[d]*offset))<1e-11
        arrays=[meshes['meshes/J%d-%s-%s.stl'%(k,code,part)] for part in ('case','flange')]
        vertices=np.vstack(arrays)
        depths=vertices@axis
        radii=np.linalg.norm(vertices-depths[:,None]*axis,axis=1)
        radial=radii.max()
        if k==5:
            # Plane depths are measured independently on the existing J3 STL.
            pts=meshes['meshes/J3.stl']
            station=pts@axis
            rear=pts[abs(station-.053)<.00006]
            front=pts[abs(station-.10525)<.00006]
            assert len(rear)>40 and len(front)>40
            s=depths+np.dot(mount,axis)
            assert abs(s.min()-.053)<1e-7 and abs(s.max()-.1063)<1e-7
            assert s[radii>.0215].max()<.1053
            tipRadius=max(radii[s>.1053])
            assert tipRadius<.0215
            report['bracket']={'parent':'J3','nearPlane_mm':53,'farPlane_mm':105.25,'rearVertices':len(rear),'frontVertices':len(front),'axis':list(axis),'center_mm':list(mount*1000),'tipRadius_mm':float(tipRadius*1000),'plateFaceSamplesOnly':True}
        error=max(error,abs(radial-r),abs(depths.min()+h/2),abs(depths.max()-h/2))
        assert error<1e-6,(k,error)
    report['physical'][str(n)]={'stls':len(meshes),'links':len(seen),'positiveInertias':len(weights),'maxEnvelopeError_mm':error*1000}
    def pose(a):
        parts=[]
        def walk(p,origin,basis):
            if p in weights:
                kg,I=weights[p];parts.append((kg,origin,basis@I@basis.T))
            for link,offset,axis,k in children[p]:
                walk(link,origin+basis@offset,basis if k is None else basis@rz(axis,a[k]))
        walk('base',np.zeros(3),np.eye(3))
        total=sum(v[0] for v in parts)
        com=sum(m*r for m,r,I in parts)/total
        tensor=np.zeros((3,3))
        for m,r,I in parts:
            delta=r-com
            tensor+=I+m*(np.eye(3)*np.dot(delta,delta)-np.outer(delta,delta))
        return [total,*com,*np.diag(tensor),tensor[0,1],tensor[0,2],tensor[1,2]]
    return pose
raw=(src/'Relay-demo.csv').read_text(encoding='utf-8-sig').strip()
angles=np.loadtxt(io.StringIO(raw),delimiter=',',skiprows=1)
assert len(angles)>=500
# The same public CSV plus many distinct legal corner configurations.
rng=np.random.default_rng(612290)
extra=np.vstack([np.zeros(6),np.full(6,90.),np.full(6,-90.),rng.uniform(-90,90,(512,6))])
raw+='\n'+'\n'.join(','.join(format(x,'.3f') for x in [angles[-1,0]+.01*(k+1),*a]) for k,a in enumerate(extra))
angles=np.loadtxt(io.StringIO(raw),delimiter=',',skiprows=1)
payload=(raw+'\n').replace('\n','\r\n').encode()
def invoke(args):
    cp=subprocess.run(args,input=payload,capture_output=True,check=True,timeout=30,cwd=src/'app')
    a=np.loadtxt(io.BytesIO(cp.stdout),delimiter=',',skiprows=1)
    assert a.shape==(len(angles),11) and np.max(abs(a[:,0]-angles[:,0]))<1e-9
    return a[:,1:]
for four in [True,False]:
    fn=read(four)
    oracle=np.array([fn(x) for x in angles[:,1:]])
    assert abs(oracle[0,0]-(1.982 if four else 2.878))<1e-8
    code="""import {readFileSync} from 'node:fs'
    import {exportMass,standard,withShoulder} from './assembly/physical.ts'
    const rows=readFileSync(0,'utf8').trim().split('\\n').slice(1).map(line=>line.split(',').map(Number))
    const frames=rows.map(([t,...v])=>({t,v}))
    process.stdout.write(exportMass(frames,MASK,ORIGINS))""".replace('MASK','standard' if four else 'withShoulder').replace('ORIGINS',json.dumps(doc['origin_mm']))
    native=invoke([str(cmd)]+(['--four'] if four else []))
    web=invoke(['node','--experimental-strip-types','--input-type=module','--eval',code])
    samples={}
    for who,a in [('C++',native),('TypeScript',web)]:
        diff=abs(a-oracle)
        err=[np.max(diff[:,0]),np.max(abs(diff[:,1:4]))*1000,np.max(abs(diff[:,4:]))]
        assert err[0]<1e-10 and err[1]<=.001 and err[2]<=1e-8
        samples[who]=dict(mass_kg=float(oracle[0,0]),maxComError_mm=float(err[1]),maxTensorError_kg_m2=float(err[2]))
    report['mass'][str(4 if four else 5)]={'count':len(angles),'methods':samples}
report['ok']=True
out.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
print(report['physical'],report['mass'])
