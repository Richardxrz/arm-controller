
"""Pack the team's existing preview meshes into a small, indexed offline asset."""
from pathlib import Path
import numpy as np
import struct, sys
src = Path(sys.argv[1] if len(sys.argv)>1 else 'assets/preview/meshes')
out = Path(sys.argv[2] if len(sys.argv)>2 else 'model-intermediate.bin')
out.parent.mkdir(exist_ok=True, parents=True)
def components(t):
    groups={}
    p=list(range(int(t.max())+1))
    def root(a):
        while p[a]!=a:
            p[a]=p[p[a]]
            a=p[a]
        return a
    for i,j,k in t.tolist():
        a,b,c=root(i),root(j),root(k)
        p[b]=p[c]=a
    for i,(a,b,c) in enumerate(t.tolist()):
        groups.setdefault(root(a),[]).append(i)
    return sorted(groups.values(),key=len,reverse=True)
def pick(n,i):
    # Milled aluminium, graphite, slate-blue and stainless steel.
    palette = {
        'base':[1],
        'J0':[1,0,3,1,2,3,0,1],
        'J1':[1,0,2,3,2,2,3,1,1,1,1],
        'J2':[0],
        'J3':[0,1,3,1,2,2,0,1,2,1,3],
        'J4':[1,0,1,2,3,2,3,0,3,2,0,1,1],
        'J5':[2,3,1,1,3,1]
    }[n]
    return palette[i] if i<len(palette) else 3
with out.open('wb') as packed:
    for name in ['base']+['J%d'%i for i in range(6)]:
        raw=(src/(name+'.stl')).read_bytes()
        dt=[('n','<f4',3),('v','<f4',(3,3)),('s','<u2')]
        vs=np.frombuffer(raw,dtype=dt,offset=84)['v'].reshape(-1,3)
        q=np.round(vs*100000)
        assert np.max(np.abs(q))<32768
        points,index=np.unique(q.astype('<i2'),return_inverse=True,axis=0)
        assert len(points)<65536
        t=index.reshape(-1,3).astype('<u2')
        parts=components(t)
        print(name,len(points),len(parts))
        materials=np.zeros(len(t),dtype=np.int32)
        for i,part in enumerate(parts):
            pos=points[t[part].ravel()]/100
            if i<20 and len(part)>45:
                print('  %2d: %5d'%(i,len(part)), np.round(pos.min(0)).astype(int),np.round(pos.max(0)).astype(int))
            materials[part]=pick(name,i)
        counts=np.bincount(materials,minlength=4)
        assert len(counts)==4
        packed.write(struct.pack('<5I',len(points),*(counts*3)))
        packed.write(points.tobytes())
        packed.write(t[np.argsort(materials,kind='stable')].tobytes())
print(out.stat().st_size)
