"""保持原几何与材质不变，只重分腕部刚体和坐标。输入为 0.17.0 project 目录。"""
import numpy as np,struct,hashlib,sys
from pathlib import Path
from xml.etree import ElementTree as ET
root=Path(__file__).resolve().parents[1]
src=Path(sys.argv[1]).resolve()
assert root.resolve()!=src
dt=np.dtype([('n','<f4',3),('v','<f4',(3,3)),('s','<u2')])
u=np.array([133.9,0,-66.]);u/=np.linalg.norm(u)
b4=u*79.65+[0,5,0]
b5=np.array([133.9,5,-66.])
def distal(coords,faces):
    vs,back=np.unique(np.rint(coords*100).astype(np.int32),return_inverse=True,axis=0)
    t=back.reshape(-1)[faces]
    parent=list(range(len(vs)))
    def rootid(x):
        while parent[x]!=x:
            parent[x]=parent[parent[x]];x=parent[x]
        return x
    for i,j,k in t.tolist():
        a,b,c=map(rootid,[i,j,k]);parent[b]=parent[c]=a
    cls=np.array([rootid(k) for k in range(len(vs))])
    # Separate whole connected components, never cut triangles at a plane.
    selected=[i for i in np.unique(cls) if (vs[cls==i]@u).min()>=10600]
    result=np.isin(cls[t[:,0]],selected)
    assert len(selected)==5 and result.sum()==3194,(len(selected),result.sum())
    return result
def preview():
    old=src/'assets/preview'
    new=root/'assets/preview'
    def read(i):return np.fromfile(old/'meshes'/('J%d.stl'%i),dtype=dt,offset=84)
    f3,f4,f5=map(read,(3,4,5))
    mask=distal(f3['v'].reshape(-1,3)*1000,np.arange(3*len(f3)).reshape(-1,3))
    def shift(f,delta):
        r=f.copy();r['v']+=np.array(delta)/1000;return r
    def write(i,f):
        p=new/'meshes'/('J%d.stl'%i)
        p.write_bytes(b'Relay joint %d | m | original surfaces'%i+b'\0'*(80-len(b'Relay joint %d | m | original surfaces'%i))+struct.pack('<I',len(f))+f.tobytes())
    write(3,f3[~mask])
    write(4,shift(f3[mask],-b4))
    write(5,np.concatenate([shift(f4,[0,2.5,0]),shift(f5,[0,2.5,-56.5])]))
    xml=ET.parse(old/'model.urdf')
    for i,offset,axis in [(4,b4,u),(5,b5-b4,[0,1,0])]:
        j=xml.find("joint[@name='joint%d']"%i)
        j.find('origin').set('xyz',' '.join(format(v*.001,'.14g') for v in offset))
        j.find('axis').set('xyz',' '.join(format(v,'.14g') for v in axis))
    xml.write(new/'model.urdf',encoding='utf-8',xml_declaration=True)
def pack():
    buf=(src/'app/src/robot.bin').read_bytes()
    off=4
    def read():
        nonlocal off
        n,*counts=struct.unpack_from('<5I',buf,off);off+=20
        p=np.frombuffer(buf,'<i2',3*n,off).reshape(-1,3)*.01;off+=6*n
        info=np.frombuffer(buf,'<u4',n,off);off+=4*n
        tris=np.frombuffer(buf,'<u2' if n<65536 else '<u4',sum(counts),off).reshape(-1,3)
        off+=tris.nbytes
        mats=np.repeat(np.arange(4),np.array(counts)//3)
        return p,info,tris,mats
    for _ in range(4):read()
    data=bytearray(buf[:off])
    j3,j4,j5=read(),read(),read()
    assert off==len(buf)
    mask=distal(j3[0],j3[2])
    def write(pieces):
        ps=[];info=[];polys=[];mats=[];base=0
        for (p,meta,t,m),delta,choice in pieces:
            ids,inv=np.unique(t[choice],return_inverse=True)
            ps.append(p[ids]+delta);info.append(meta[ids]);mats.append(m[choice])
            polys.append(inv.reshape(-1,3)+base);base+=len(ids)
        pts=np.rint(np.vstack(ps)*100)
        assert np.max(np.abs(pts))<32768 and len(pts)<65536
        ids=np.concatenate(mats)
        data.extend(struct.pack('<5I',len(pts),*(3*np.bincount(ids,minlength=4))))
        data.extend(pts.astype('<i2').tobytes());data.extend(np.concatenate(info).tobytes())
        data.extend(np.vstack(polys)[np.argsort(ids,kind='stable')].astype('<u2').tobytes())
    write([(j3,0,~mask)])
    write([(j3,-b4,mask)])
    write([(j4,[0,2.5,0],slice(None)),(j5,[0,2.5,-56.5],slice(None))])
    (root/'app/src/robot.bin').write_bytes(data)
    print('J4',b4,'axis',u,'J5',b5-b4,'triangles',int(mask.sum()),'of',len(mask))
preview();pack()
