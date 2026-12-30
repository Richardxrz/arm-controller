"""从质量审计表导出挂载态 URDF，仅作离线预览。连杆、驱动和锁止载荷各计一次。"""
from pathlib import Path
from xml.etree import ElementTree as ET
import argparse, copy, json, shutil, struct, zlib
import numpy as np
src=Path(__file__).resolve().parents[1]
def vec(v):return ' '.join(format(x,'.14g') for x in v)
def inertial(link,body):
    assert link.find('inertial') is None
    n=ET.SubElement(link,'inertial')
    ET.SubElement(n,'origin',xyz=vec(body['com']),rpy='0 0 0')
    ET.SubElement(n,'mass',value=format(body['kg'],'.14g'))
    ET.SubElement(n,'inertia',**{key:format(v,'.14g') for key,v in zip(('ixx','ixy','ixz','iyy','iyz','izz'),body['I'])})
def write_mesh(path,model):
    # 使用工作台的软件渲染版简化外壳。保留独立计算的质量，不以显示三角网反推体积。
    data=zlib.decompress((src/'app/src/tool-lite.bin').read_bytes())
    pos=0;polys=[];ids=[]
    while pos<len(data):
        no,tone,nv,ni=struct.unpack_from('<4I',data,pos);pos+=16
        v=np.frombuffer(data,dtype='<i2',count=nv*3,offset=pos).reshape(-1,3)*.01;pos+=nv*6
        f=np.frombuffer(data,dtype='<u2',count=ni,offset=pos).reshape(-1,3);pos+=ni*2
        p=(v-model['datum_mm'])@np.array(model['rotation']).T+model['translation_mm']
        ids.append(no);polys.append(p[f]*.001)
    assert sorted(ids)==[i for i in range(36) if i!=34]
    t=np.concatenate(polys)
    normal=np.cross(t[:,1]-t[:,0],t[:,2]-t[:,0])
    length=np.linalg.norm(normal,axis=1);keep=length>1e-14
    tri=np.zeros(keep.sum(),dtype=[('n','<f4',3),('v','<f4',(3,3)),('s','<u2')])
    tri['n']=normal[keep]/length[keep,None];tri['v']=t[keep]
    path.write_bytes(b'Relay | locked payload | m | display only'.ljust(80,b' ')+struct.pack('<I',len(tri))+tri.tobytes())
def write_urdf(xml,path):
    ET.indent(xml,space='  ')
    ET.ElementTree(xml).write(path,encoding='utf-8',xml_declaration=True)
def verify(robot,audit):
    by_name={link.get('name'):link for link in robot.findall('link')}
    parents={joint.find('child').get('link'):joint for joint in robot.findall('joint')}
    assert len(by_name)==13 and len(parents)==12
    values={}
    for name,link in by_name.items():
        inertia=link.find('inertial')
        m=float(inertia.find('mass').get('value'))
        c=np.fromstring(inertia.find('origin').get('xyz'),sep=' ')
        I=np.array([[float(inertia.find('inertia').get('i'+''.join(sorted(a+b)))) for b in 'xyz'] for a in 'xyz'])
        assert m>0 and np.linalg.eigvalsh(I).min()>0
        if name in parents and parents[name].get('type')=='fixed':
            joint=parents[name]
            c+=np.fromstring(joint.find('origin').get('xyz'),sep=' ')
            key=joint.find('parent').get('link')
        else:key=name
        values.setdefault(key,[]).append((m,c,I))
    total=sum(m for k in values for m,c,I in values[k])
    assert abs(total-audit['loaded_kg'])<1e-10
    largest=0
    for k,target in enumerate(audit['links']):
        v=values['J%d'%k]
        m=sum(a for a,b,c in v);com=sum(a*b for a,b,c in v)/m
        I=sum(c+a*(np.eye(3)*np.dot(b-com,b-com)-np.outer(b-com,b-com)) for a,b,c in v)
        largest=max(largest,abs(m-target['kg']),np.max(abs(com-target['com'])),np.max(abs(I[np.triu_indices(3)]-target['I'])))
    assert largest<1.e-11
    print('URDF 独立回读',len(by_name),'个刚体',round(total,9),'kg，最大参数差',largest)
def main(root):
    data=json.loads((root/'动力学校核/装配与动力学.json').read_text('utf8'))
    base=root/'电机模型'
    bare=root/'模型示例/六轴机械臂'
    dst=root/'模型示例/已挂载-5.0'
    for folder in [bare,dst]:
        folder.mkdir(exist_ok=True,parents=True)
    robot=ET.parse(base/'Relay-Arm.urdf').getroot()
    for m in robot.iter('mesh'):
        file=base/m.get('filename')
        for folder in [bare,dst]:shutil.copyfile(file,folder/file.name)
        m.set('filename',file.name)
    for body in data['armOriginalLinks']:
        inertial(robot.find("link[@name='%s']"%body['name']),body)
    robot.set('name','Relay-arm2-empty')
    robot.insert(0,ET.Comment(' Estimated rigid body parameters. Visuals only. No controller, contacts or actuator model. '))
    write_urdf(copy.deepcopy(robot),bare/'Relay-Arm.urdf')
    robot.set('name','Relay-arm2-locked-5')
    load=ET.SubElement(robot,'link',name='payload_5')
    inertial(load,data['payload'])
    visual=ET.SubElement(load,'visual',name='payload-visual')
    ET.SubElement(visual,'origin',xyz='0 0 0',rpy='0 0 0')
    ET.SubElement(ET.SubElement(visual,'geometry'),'mesh',filename='Payload-preview.stl')
    ET.SubElement(ET.SubElement(visual,'material',name='graphite'),'color',rgba='0.24 0.19 0.23 1')
    write_mesh(dst/'Payload-preview.stl',data)
    joint=ET.SubElement(robot,'joint',name='locked_payload',type='fixed')
    ET.SubElement(joint,'parent',link='J5')
    ET.SubElement(joint,'child',link='payload_5')
    ET.SubElement(joint,'origin',xyz='0 0 0',rpy='0 0 0')
    file=dst/'Relay-Arm-Loaded.urdf'
    write_urdf(robot,file)
    verify(ET.parse(file).getroot(),data)
if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('root',type=Path,nargs='?',default=src.parent)
    main(ap.parse_args().root)
