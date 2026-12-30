"""独立复算。由实体与预览 URDF 建立雅可比和动能矩阵，以复步长求拉格朗日方程。
无需设备或联网。参数参见复测.md。"""
import sys,subprocess,math,json,io,time,hashlib,csv
from pathlib import Path
import numpy as np
import xml.etree.ElementTree as ET
root=Path(__file__).resolve().parents[1]
src=root/'project'
out=Path(sys.argv[1])
out.mkdir(exist_ok=True,parents=True)
exe=Path(sys.argv[2]).resolve() if len(sys.argv)>2 else None
data=json.loads((src/'assets/mass-groups.json').read_text(encoding='utf8'))
robot=ET.parse(src/'assets/preview/model.urdf').getroot()
vector=lambda el:np.fromstring(el.attrib['xyz'],sep=' ')
offset=np.array([vector(j.find('origin')) for j in robot.findall('joint')])
axis=np.array([vector(j.find('axis')) for j in robot.findall('joint')])
motor_type=['8009','8009','IM6014','4340','4340','4340']
def decode(matrix):
    a,b,c,d,e,f=matrix
    return np.array([[a,b,c],[b,d,e],[c,e,f]])
def sample_tool(yaw=30,weighed=0,shift=(0,0,0)):
    return dict(enabled=True,shift=list(shift),yaw=yaw,mass={},stock={},weighed=weighed,rotorFraction=35)
tools=json.loads((src/'assets/tool-audit.json').read_text('utf8'))
assert tools['interface']==35 and tools['datum']==[0,-89,3.5]
assert len(tools['occurrences'])==36
def bodies(s):
    mass_per_mm3={'plate':s.get('glass',1.85),'al':s.get('aluminium',2.70),'print':s.get('polymer',1.24)*s.get('fill',50)*.01,
      'bearing':5.5,'steel':7.85,'belt':1.2}
    for i,g in enumerate(data['groups']):
        if g['link']<0:continue
        k=s.get('kind',{}).get(str(i),g['kind'])
        if k in ('im','m2006'):
            m=0.535 if k=='im' else 0.090
        else:
            m=g['volume']*mass_per_mm3[k]*1e-6
            if k=='plate' and g['thickness']:m*=s.get('plate',4)/g['thickness']
        if str(i) in s.get('grams',{}):m=s['grams'][str(i)]/1e3
        yield g['link'],m,np.array(g['com'])*.001,decode(g['unitI'])*m*1e-6
    for j in [1,3,4,5]:
        m,d,h=(.896,.098,.0617) if j==1 else (.362,.057,.0533)
        direction=axis[j]
        centre=offset[j]+direction*{1:-.0045,3:.0112,4:0,5:0}[j]
        axial=m*d*d/8
        side=m*(3*d*d/4+h*h)/12
        yield j-1,m,centre,side*np.eye(3)+(axial-side)*np.outer(direction,direction)
    if s.get('tool',{}).get('enabled'):
        # 按原装配实例逐件积分。独立使用登记中心、STEP 轴向及各实例的原质心张量。
        tool=s['tool']
        theta=np.deg2rad(tool['yaw'])
        co,si=np.cos(theta),np.sin(theta)
        R=np.array([[si,0,co],[-co,0,si],[0,-1,0]])
        assert np.allclose(np.linalg.det(R),1)
        active=[p for p in tools['occurrences'] if p['included']]
        assert len(active)==35 and all(p['instance']!=34 for p in active)
        def grams(p):
            if p['group'] in ['plates','escPlates','support','posts','adapters','socket','corners','cap','spacers','cone','shell','nut']:
                density=1.85 if p['group'] in ['plates','escPlates'] else .62 if p['group'] in ['spacers','cone','shell','nut'] else 2.70
                return p['raw_mm3']*p['adjustment']*density/1000
            if p['group']=='sensor':return 383.
            if p['group']=='esc':return 35.
            return p['grams']
        scale=(tool['weighed']/sum(map(grams,active))) if tool['weighed'] else 1.
        for p in active:
            m=grams(p)*scale*1e-3
            c=(R@(np.array(p['step_com_mm'])-[0,-89,3.5])+[0,2.5,-60.96]+tool['shift'])*.001
            local=decode(p['unit_I_mm2'])*m*1e-6
            yield 5,m,c,R@local@R.T
        return
    m=s.get('payload',0)/1e3
    yield 5,m,np.asarray(s.get('centre',[0,0,0]))/1000,np.eye(3)*.4*m*(s.get('radius',0)/1000)**2

def energies(q,rig):
    # All component masses and inertias are integrated separately, before aggregation.
    # q has shape (frames,6). Build world COM Jacobians in SI units.
    n=len(q)
    dtype=q.dtype
    R=np.broadcast_to(np.eye(3,dtype=dtype),(n,3,3))
    pos=np.zeros((n,3),dtype=dtype)
    rot=[];origins=[];directions=[]
    for i,(dr,a) in enumerate(zip(offset,axis)):
        pos=pos+R@dr
        origins.append(pos);directions.append(R@a)
        x,y,z=a
        K=np.array([[0,-z,y],[z,0,-x],[-y,x,0]])
        ang=q[:,i,None,None]
        R=R@(np.eye(3)+K*np.sin(ang)+(K@K)*(1-np.cos(ang)))
        rot.append(R)
    origins=np.stack(origins,axis=1)
    directions=np.stack(directions,axis=1)
    M=np.zeros((n,6,6),dtype=dtype)
    P=np.zeros(n,dtype=dtype)
    for j,m,c,I in rig:
        R=rot[j]
        p=origins[:,j]+R@c
        # Jw and Jv stored transposed.
        Jw=directions[:,:j+1]
        Jv=np.cross(Jw,p[:,None,:]-origins[:,:j+1])
        A=Jw@R
        M[:,:j+1,:j+1]+=m*Jv@Jv.swapaxes(-2,-1)+A@I@A.swapaxes(-2,-1)
        P+=m*9.80665*p[:,2]
    return M,P
def reference(q,w,acc,s):
    rig=list(bodies(s))
    M,_=energies(q,rig)
    G=np.zeros_like(q)
    D=(M@acc[...,None])[...,0]
    h=1e-22
    for i in range(6):
        x=q.astype(complex)
        x[:,i]+=1j*h
        m,p=energies(x,rig)
        G[:,i]=p.imag/h
        dp=(m.imag/h@w[...,None])[...,0]
        D+=w[:,i:i+1]*dp
        D[:,i]-=.5*(w*dp).sum(axis=1)
    eq={'table':.025392063,'reflected':.000024796937*(38/3)**2,'off':0}
    D[:,2]+=acc[:,2]*eq[s.get('imMode','table')]
    G[:,5]/=s.get('ratio',1)
    D[:,5]/=s.get('ratio',1)
    return G,D,float(np.min(np.linalg.eigvalsh(M)))
def run(jobs):
    return json.loads(subprocess.run(['node','--experimental-strip-types',str(root/'lab/load_probe.mjs')],input=json.dumps(jobs).encode('utf8'),stdout=subprocess.PIPE,check=True).stdout)
cfg=[{},dict(payload=250,centre=[40,0,-80],radius=25),
    dict(payload=730,centre=[-79.53,15.4,58.2],radius=50,ratio=3.75,plate=3.92,aluminium=2.68,polymer=1.32,fill=75,glass=1.77),
    dict(payload=1170,centre=[0,77,108.5],radius=30,ratio=.5,kind={'3':'al','7':'print','8':'al'},grams={'19':48.123,'30':92})]
cfg+=[dict(tool=sample_tool()),dict(tool=sample_tool(-90),imMode='reflected',ratio=2.5),
      dict(tool=sample_tool(150),imMode='off'),dict(tool=sample_tool(-11,1472,(-8.5,4,3)),imMode='table',ratio=.4)]
rng=np.random.default_rng(43406014)
# Random cubic trajectories, ending at a random configuration with known velocities.
poses=384
stats=[]
for config in cfg:
    t=np.linspace(-.16,0,17)[None,:,None]+np.zeros((poses,1,1))
    t[:,1:-1,0]+=rng.uniform(-.002,.002,(poses,15))
    a=rng.uniform(-82,82,(poses,6))
    b=rng.uniform(-30,30,(poses,6))
    c=rng.uniform(-80,80,(poses,6))
    d=rng.uniform(-100,100,(poses,6))
    angles=a[:,None]+b[:,None]*t+.5*c[:,None]*t*t+d[:,None]*t**3/6
    assert abs(angles).max()<=90
    job=dict(settings=config,series=[[{'t':float(t[j,k,0]+.16),'v':list(row)} for k,row in enumerate(u)] for j,u in enumerate(angles)])
    result=run([job])[0]
    samples=result['samples']
    assert all(r['mode']==1 for r in samples)
    G,D,eigen=reference(*map(np.deg2rad,[a,b,c]),config)
    B,C=np.deg2rad(b),np.deg2rad(c)
    B[:,5]*=config.get('ratio',1);C[:,5]*=config.get('ratio',1)
    diffs={k:float(np.max(np.abs(target-np.array([r[k] for r in samples])))) for k,target in [('hold',G),('extra',D),('v',D+G),('speed',B),('acc',C)]}
    assert max(diffs.values())<1.e-7 and eigen>0,(diffs,eigen)
    stats.append(dict(config=config,poses=poses,min_inertia_eigenvalue=eigen,max_absolute_error=diffs))
    print('复算',len(stats),poses,'姿态 最大差',diffs['v'],flush=True)
csv_text=(src/'Relay-demo.csv').read_text(encoding='utf-8-sig')
drivers=[(cfg[0],[]),(cfg[1],['--payload','250','40','0','-80','25']),({'dynamic':False},['--static']),
  ({**cfg[1],'ratio':2.5},['--payload','250','40','0','-80','25','--j5-ratio','2.5']),
  (cfg[4],['--step']),({**cfg[4],'dynamic':False},['--step','--static']),
  ({**cfg[4],'imMode':'off','imRated':9.9},['--step','--im-inertia','off','--im-rated','9.9']),
  ({**cfg[4],'imMode':'reflected','ratio':1.7},['--step','--j5-ratio','1.7','--im-inertia','reflected'])]
jobs=[{'settings':c,'csv':csv_text} for c,args in drivers]
res=run([*jobs,dict(settings={},demo=True),dict(settings=cfg[1],demo=True)])
native=[]
if exe:
    for j,(_,extra) in enumerate(drivers):
        got=subprocess.run([str(exe),*extra],input=csv_text.encode(),stdout=subprocess.PIPE,check=True).stdout.decode()
        assert got.splitlines()[0]==res[j].splitlines()[0]
        def parse(text):
            return np.genfromtxt(io.StringIO(text),delimiter=',',skip_header=1)
        x,y=parse(got),parse(res[j])
        assert x.shape==y.shape and x.shape[1]==59 and np.array_equal(np.isnan(x),np.isnan(y))
        err=float(np.nanmax(abs(x-y)))
        assert err<=1.00001e-6,err
        native.append(dict(args=extra,shape=x.shape,max_delta=err))
    for malformed in [b'',b'foo',csv_text.replace('0.000,','0.112,',1).encode(), (csv_text+'9.000,0,0,0,0,0,0\n').encode(),csv_text.replace('0.000,','1e0,',1).encode()]:
        p=subprocess.run([str(exe)],input=malformed,capture_output=True)
        assert p.returncode!=0 and not p.stdout
    for bad in [['--j5-ratio','0'],['--im-rated','inf'],['--im-inertia','add'],['--step','--payload','5','1','2','3','4']]:
        p=subprocess.run([str(exe),*bad],input=csv_text.encode(),capture_output=True)
        assert p.returncode!=0 and not p.stdout
for key,r in zip(['demo','offset'],res[-2:]):
    (out/(key+'-load.csv')).write_bytes(r.pop('csv').encode('utf8'))
print('原生一致性',native)
sha=lambda file:hashlib.sha256(file.read_bytes()).hexdigest()
evidence=dict(ok=True,poses=poses*len(stats),integrator='independent Lagrange, per-body Jacobians, complex step',cases=stats,native=native,demos=res[-2:],
              sha256={str(p.relative_to(src)):sha(p) for p in [src/'app/src/loadModule.ts',src/'app/src/loadRig.ts',src/'native/loads.hpp',src/'assets/mass-groups.json',src/'app/src/tool.ts',src/'assets/tool-audit.json',src/'app/src/geometry.ts']})
(out/'reference.json').write_text(json.dumps(evidence,indent=2,ensure_ascii=False),encoding='utf8')
