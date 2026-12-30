"""仅用交付的六段刚体表和示例复核负载。调用 python verify_load_trace.py <负载示例> <新目录> [RelayLoad 路径]。
不读取设备，不需要网络，不向工作台目录写回参数。
"""
import csv,hashlib,io,json,math,subprocess,sys
from pathlib import Path
import numpy as np

if not 3<=len(sys.argv)<=4:raise SystemExit('python verify_load_trace.py <负载示例> <输出目录> [RelayLoad 路径]')
root=Path(sys.argv[1]).resolve()
out=Path(sys.argv[2]).resolve()
exe=Path(sys.argv[3]).resolve() if len(sys.argv)>3 else None
if out==root:raise SystemExit('请使用单独的输出目录')
out.mkdir(exist_ok=True,parents=True)
def read(name):return (root/name).read_bytes()
def fetch(name):return json.loads(read(name).decode('utf-8-sig'))
def as_array(raw):return np.genfromtxt(io.StringIO(raw.decode('utf-8-sig')),delimiter=',',skip_header=1)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def batch(A,x):return np.einsum('nij,nj->ni',A,x)
def dot(x,y):return np.einsum('ni,ni->n',x,y)
def vector(S):return .5*np.stack([S[:,2,1]-S[:,1,2],S[:,0,2]-S[:,2,0],S[:,1,0]-S[:,0,1]],axis=1)
def magnitude(y):return float(np.max(np.abs(y)))
def fixed(x):return 0. if abs(float(x))<1.e-13 else float(f'{float(x):.10g}')
def summarize(a):
    return dict(max=fixed(magnitude(a)),p95=fixed(np.quantile(np.abs(a),.95)),rms=fixed(np.sqrt(np.mean(a*a))))
model=fetch('06-模型与校核点.json')
links=model['defaultLinks']
config=fetch('02-偏心载荷250g.json')['settings']
assert config['ratio']==1 and config['payload']==250 and config['centre']==[40,0,-80] and config['radius']==25
parts=list(csv.reader(io.StringIO(read('05-默认质量清单.csv').decode('utf-8-sig'))))[1:]
assert len(parts)==43 and len(links)==6
axes=np.eye(3)[[2,1,1,1,1,2]]
def path_values(t):
    # Quintic interpolation with exact first and second derivatives.
    a,b,c,d=np.array([[-30,-18,22,-22,9,0],[-30,60,-20,-50,-42,0],[20,60,-20,-50,-42,0],[20,60,-20,-50,-42,80]],float)
    knots=np.array([0,1.4,4,5.5,8.5,9.5,12.5,13.5,15,16,18,19.5,22.5,23.5])
    q=np.array([a,a,b,b,c,c,b,b,c,c,d,d,a,a])
    j=np.clip(knots.searchsorted(t,side='right')-1,0,len(knots)-2)
    dt=(knots[j+1]-knots[j])[:,None]
    u=(t-knots[j])[:,None]/dt
    step=q[j+1]-q[j]
    position=q[j]+(10*u**3-15*u**4+6*u**5)*step
    velocity=30*u**2*(1-u)**2/dt*step
    acceleration=60*u*(1-u)*(1-2*u)/dt**2*step
    return [np.deg2rad(z) for z in (position,velocity,acceleration)]
def coordinates(q,w,acc):
    # Derivatives of absolute rotation matrices and origin positions via product rule.
    n=len(q)
    R=np.tile(np.eye(3),(n,1,1))
    U=np.zeros_like(R);V=U.copy()
    p=np.zeros((n,3));dd=p.copy()
    poses=[]
    for j,s in enumerate(axes):
        dr=np.asarray(links[j]['offset'])
        p=p+R@dr
        dd=dd+V@dr
        direction=R@s
        x,y,z=s
        K=np.array([[0,-z,y],[z,0,-x],[-y,x,0]])
        a=q[:,j,None,None];u=w[:,j,None,None];v=acc[:,j,None,None]
        B=np.eye(3)+np.sin(a)*K+(1.-np.cos(a))*(K@K)
        B1=K@B*u
        B2=K@B*v+K@B1*u
        R,U,V=R@B,U@B+R@B1,V@B+2*U@B1+R@B2
        poses.append((p,direction,R,U,V,dd))
    return poses
def unpack(I):
    a,b,c,d,e,f=I
    return np.array([[a,b,c],[b,d,e],[c,e,f]])
def torque(poses):
    # Each rigid body contributes independently to every upstream axis.
    g=np.zeros((len(poses[0][0]),6));move=np.zeros_like(g)
    bodies=[(k,b['kg'],np.array(b['com']),unpack(b['I'])) for k,b in enumerate(links)]
    bodies.append((5,.25,np.array([.04,0,-.08]),np.eye(3)*(.4*.25*.025**2)))
    for k,m,c,I in bodies:
        p,_,R,U,V,dd=poses[k]
        centre=p+R@c
        gravity=np.array([0.,0.,9.80665*m])
        force=m*(dd+V@c)
        Rt=np.swapaxes(R,-2,-1)
        omega=vector(U@Rt)
        alpha=vector(V@Rt)
        Ig=R@I@Rt
        spin=batch(Ig,alpha)+np.cross(omega,batch(Ig,omega))
        for i in range(k+1):
            origin,s=poses[i][:2]
            delta=centre-origin
            g[:,i]+=dot(s,np.cross(delta,gravity))
            move[:,i]+=dot(s,spin+np.cross(delta,force))
    return g,move
def added_weight(poses,k,c):
    # Static torque increment when an extra 10 g is concentrated at this group's COM.
    result=np.zeros((len(poses[0][0]),6))
    if k<0:return result
    centre=poses[k][0]+poses[k][2]@c
    for i in range(k+1):
        origin,s=poses[i][:2]
        result[:,i]=dot(s,np.cross(centre-origin,[0.,0.,.0980665]))
    return result
def modes(y):return {str(int(k)):int(n) for k,n in zip(*np.unique(y[:,1],return_counts=True))}
def native(text):
    return as_array(subprocess.run([str(exe),'--payload','250','40','0','-80','25'],input=text,stdout=subprocess.PIPE,check=True).stdout)

action=read('01-姿态与转速.csv')
reference=read('04-负载参考结果.csv')
f=as_array(action)
v=as_array(reference)
assert f.shape==(2351,7) and v.shape==(2351,59) and np.array_equal(f[:,0],v[:,0])
t=f[:,0]
q,w,acc=path_values(t)
curve_error=magnitude(np.rad2deg(q)-f[:,1:])
assert curve_error<=.000500001
G,D=torque(coordinates(q,w,acc))
plate=coordinates(np.deg2rad(f[:,1:]),np.zeros_like(w),np.zeros_like(w))
static,_=torque(plate)
check=magnitude(static-v[:,8::9])
assert check<.0000011 and magnitude(G[:,0])<1e-10
records=[]
additions=[]
for part in parts:
    plate_id,title,ids,mat=part[:4]
    kg=float(part[7])*.001
    c=np.array(part[8:11],float)*.001
    k=-1 if plate_id=='固定座' else int(plate_id[1])
    delta=added_weight(plate,k,c)
    additions.append(delta*(kg/.010))
    high=np.max(np.abs(delta),axis=0)
    i=int(np.argmax(np.abs(delta[:,1])>=high[1]-1e-12))
    records.append(dict(group=title,link=plate_id,material=mat,grams=fixed(kg*1000),source=ids,
                        signed_at_1s=fixed(delta[100,1]),signed_at_5s=fixed(delta[500,1]),
                        max_by_axis=[fixed(x) for x in high],t=round(t[i],3) if high[1]>1e-10 else None))
sum_g=np.sum(additions,axis=0)
assert abs(sum(float(row[7]) for row in parts)*.001-model['summary']['total'])<1.e-6
extra=added_weight(plate,5,np.array([.04,0,-.08]))*25
group_delta=magnitude(sum_g+extra-static)
assert group_delta<1e-5
print_contrib=sum(x for x,r in zip(additions,records) if r['material']=='打印件')
est_print=[dict(fill=p,grams=fixed(model['summary']['grams']['print']*p/50),j1_at_5s=fixed(static[500,1]+(p/50-1)*print_contrib[500,1])) for p in [25,50,75]]
records.sort(key=lambda r:-r['max_by_axis'][1])
with (out/'称重影响.csv').open('w',encoding='utf-8-sig',newline='') as stream:
    dest=csv.writer(stream)
    dest.writerow(['零件组','随动部位','暂定材料','当前估计 g','实体号','J1 收臂增量 N·m','J1 伸臂增量 N·m','J1 最大绝对增量时刻 s']+
                  ['J%d 最大重力矩变化 N·m / 额外10g'%j for j in range(6)])
    for r in records:
        dest.writerow([r['group'],r['link'],r['material'],r['grams'],r['source'],f"{r['signed_at_1s']:.7f}",f"{r['signed_at_5s']:.7f}",r['t']]+[f'{x:.7f}' for x in r['max_by_axis']])
rates={}
lines=action.splitlines()
for hz,stride in [(100,1),(50,2),(25,4),(20,5)]:
    if not exe and hz!=100:continue
    text=b'\n'.join([lines[0],*lines[1::stride]])+b'\n'
    y=native(text) if exe else v
    assert np.array_equal(y[:,0],t[::stride])
    if hz==100:
        assert np.array_equal(np.isnan(y),np.isnan(v))
        assert magnitude(np.nan_to_num(y-v))<1.0001e-6
    ok=y[:,1]==1
    T=G[::stride]+D[::stride]
    errors=y[ok,10::9]-T[ok]
    all_errors=y[:,10::9]-T
    rates[str(hz)]=dict(count=len(y),dynamic=int(ok.sum()),modes=modes(y),
                    max_error_times=[fixed(float(y[np.argmax(np.abs(x)),0])) for x in all_errors.T],
                    peak_by_axis=[fixed(x) for x in np.max(np.abs(y[:,10::9]),axis=0)],
                    missed_motion_at_fallback=fixed(magnitude(D[::stride][~ok])) if (~ok).any() else 0,
                    dynamic_error=[summarize(a) for a in errors.T] if ok.any() else None,
                    all_frame_error=[summarize(a) for a in all_errors.T])
    if hz==20:assert not ok.any()
    if hz==100:assert ok.sum()==2345
checks=dict(ok=True,frames=len(f),motion_curve_deg=curve_error,static_vs_csv_Nm=check,group_vs_aggregate_Nm=group_delta,
            sample=sha(action),reference=sha(reference),native=sha(exe.read_bytes()) if exe else None,script=sha(Path(__file__).read_bytes()),
            exact_peak_by_axis=[fixed(z) for z in np.max(abs(G+D),axis=0)],rates=rates,print_fill=est_print,groups=records)
(out/'采样与质量.json').write_text(json.dumps(checks,ensure_ascii=False,indent=2,allow_nan=False)+'\n',encoding='utf8')
print('核对静态、分组',check,group_delta)
for hz,r in rates.items():print(hz, r['dynamic'],r['count'],'J0 / J1 峰值',r['peak_by_axis'][:2], 'J1 最大差',r['all_frame_error'][1]['max'])
print('随动组',[(r['group'],r['signed_at_5s']) for r in records[:8]])
print('打印件',est_print)
