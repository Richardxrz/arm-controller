"""独立校验工作台、简化 URDF 和质量报告之间的静态显示一致性。
只检测模型网格的严格穿插，跳过共面与边界，不检验物理装配。"""
from pathlib import Path
from xml.etree import ElementTree as ET
import numpy as np
import struct,zlib,json
root=Path(__file__).resolve().parents[1]
data=json.loads((root/'动力学校核/装配与动力学.json').read_text(encoding='utf8'))
audit=json.loads((root/'project/assets/tool-audit.json').read_text(encoding='utf8'))
assert audit['interface']==data['interface']==35 and data['sha256']==audit['sha256']
assert '对接锁紧母' in audit['occurrences'][35]['part'] and '固定板' in audit['occurrences'][23]['part']
included=[x for x in audit['occurrences'] if x['included']]
assert len(included)==35 and len(audit['occurrences'])==36
datum=np.array(audit['datum'])
assert list(datum)==data['datum_mm']
dt=np.dtype([('n','<f4',3),('v','<f4',(3,3)),('s','<u2')])
def read_stl(file):
 with file.open('rb') as fp:
  fp.seek(80)
  n=struct.unpack('<I',fp.read(4))[0]
  raw=np.fromfile(fp,dtype=dt)
  assert len(raw)==n
 return raw['v'].astype(float)*1000.
folder=root/'模型示例/已挂载-5.0'
xml=ET.parse(folder/'Relay-Arm-Loaded.urdf')
body=xml.find("joint[@name='locked_payload']")
assert body.get('type')=='fixed' and body.find('parent').get('link')=='J5'
assert not np.any(np.fromstring(body.find('origin').get('xyz'),sep=' '))
arm=read_stl(root/'project/assets/preview/meshes/J5.stl')
assert np.array_equal(arm,read_stl(folder/'J5.stl'))
def unpack(lite=False):
 buf=zlib.decompress((root/'project/app/src'/('tool-lite.bin' if lite else 'tool.bin')).read_bytes())
 pos=0 if lite else 8
 parts=[];labels=[];ids=[]
 if not lite:assert struct.unpack_from('<2I',buf,0)==(0x38594c52,len(included))
 while pos<len(buf):
  k,tone,n,m=struct.unpack_from('<4I',buf,pos);pos+=16
  v=np.frombuffer(buf,'<i2',n*3,pos).reshape(-1,3).astype(float)*.01;pos+=n*6
  if lite:
   f=np.frombuffer(buf,'<u2',m,pos).reshape(-1,3);pos+=m*2
  else:
   f=np.frombuffer(buf,'<u4',m*3,pos).reshape(-1,3);pos+=m*12
  ids.append(k);parts.append(v[f]);labels.append(np.full(len(f),k))
 assert len(buf)==pos and sorted(ids)==sorted(x['instance'] for x in included)
 return np.concatenate(parts),np.concatenate(labels)
def crossed(a,b):
 # 三角形的三个开边与另一组三角形的内部相交。排除仅接触与共面。
 v=np.roll(a,-1,axis=1)-a
 e1=b[:,1:2]-b[:,0:1]
 e2=b[:,2:3]-b[:,0:1]
 h=np.cross(v,e2)
 dot=lambda a,b:np.sum(a*b,axis=-1)
 det=dot(e1,h)
 keep=np.abs(det)>1e-9
 divisor=np.where(keep,det,1.)
 s=a-b[:,0:1];u=dot(s,h)/divisor
 q=np.cross(s,e1)
 w=dot(v,q)/divisor
 t=dot(e2,q)/divisor
 eps=1e-7
 ok=keep&(u>eps)&(w>eps)&(w+u<1-eps)&(t>eps)&(t<1-eps)
 return ok.any(axis=1)
def check(tool,arm,labels):
 def reduceset(a,b):return (a.min(1)<b.max((0,1))+1e-6).all(1)&(a.max(1)>b.min((0,1))-1e-6).all(1)
 if not len(tool) or not len(arm):return {},0
 k=reduceset(tool,arm);tool=tool[k];labels=labels[k]
 if not len(tool):return {},0
 arm=arm[reduceset(arm,tool)]
 if not len(arm):return {},0
 lo=arm.min(1);hi=arm.max(1)
 rows=[];cols=[]
 for i,(u,v) in enumerate(zip(tool.min(1),tool.max(1))):
  js=np.where((lo[:,0]<v[0])&(hi[:,0]>u[0])&(lo[:,1]<v[1])&(hi[:,1]>u[1])&(lo[:,2]<v[2])&(hi[:,2]>u[2]))[0]
  if len(js)>0:
   rows.extend([i]*len(js));cols.extend(js)
 if not len(rows):return {},0
 a=tool[rows];b=arm[cols]
 hit=crossed(a,b)|crossed(b,a)
 ids=labels[np.array(rows)[hit]]
 return {int(k):int((ids==k).sum()) for k in np.unique(ids)},len(rows)

def main():
 raw,labels=unpack()
 light,_=unpack(True)
 ref=read_stl(folder/'Payload-preview.stl')
 output=[]
 trans=np.array(data['translation_mm'])
 v0=np.array([x['step_com_mm'] for x in included])
 mass=np.array([x['grams'] for x in included])
 assert abs(mass.sum()/1000-data['payload']['kg'])<1.e-7
 assert len(data['variations'])==3
 for k,item in enumerate(data['variations']):
  q=np.deg2rad(item['yaw']);c=np.cos(q);s=np.sin(q)
  r=np.array([[s,0,c],[-c,0,s],[0,-1,0]])
  assert abs(np.linalg.det(r)-1)<1.e-12
  transform=lambda x:(x-datum)@r.T+trans
  if not k:
   assert np.max(np.abs(r-data['rotation']))<1.e-12
   t=transform(light)
   t=t[np.linalg.norm(np.cross(t[:,1]-t[:,0],t[:,2]-t[:,0]),axis=1)>1.e-8]
   deviation=float(np.max(np.abs(t-ref)))
   assert deviation<1.e-4
  com=np.average(transform(v0),axis=0,weights=mass)
  err=float(np.max(np.abs(com-item['centre'])))
  assert err<1.e-4,err
  tri=transform(raw)
  hit,n=check(tri,arm,labels)
  assert not hit,hit
  output.append(dict(preview=item['name'],tested_pairs=n,proper_intersections=sum(hit.values()),com_max_delta_mm=err))
 result=dict(ok=True,scope='Static viewer meshes only. Excludes coplanar and boundary contact, tolerances and motion.',
             interface=data['interface'],instances=len(included),faces=len(raw),urdf_faces=len(ref),
             mesh_max_delta_mm=deviation,presets=output)
 d=root/'results'
 d.mkdir(exist_ok=True)
 (d/'geometry18.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8')
 print(result)
if __name__=='__main__':
 main()
