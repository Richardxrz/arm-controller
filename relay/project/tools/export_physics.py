"""Export the drive reference URDF and a spreadsheet from the offline viewer.
From the project root use python tools/export_physics.py DESTINATION.
Node dependencies in app/ are required. No network or external Python packages.
"""
from pathlib import Path
import argparse, csv, hashlib, json, math, shutil, subprocess
import xml.etree.ElementTree as XML

BASE=Path(__file__).resolve().parents[1]
PREVIEW=BASE/'assets'/'preview'

def xyz(values):
    return ' '.join(format(x,'.13g') if abs(x)>1e-14 else '0' for x in values)

def visual(body,name,filename,rgba,translation):
    v=XML.SubElement(body,'visual',name=name)
    XML.SubElement(v,'origin',xyz=xyz(translation),rpy='0 0 0')
    geo=XML.SubElement(v,'geometry')
    XML.SubElement(geo,'mesh',filename=filename)
    mat=XML.SubElement(v,'material',name=name+'-finish')
    XML.SubElement(mat,'color',rgba=rgba)

def assemble(output,params,include_shoulder):
    # Original link frames, meshes, continuous axes and motion limits are untouched.
    robot=XML.parse(PREVIEW/'model.urdf').getroot()
    robot.set('name','relay-preview-with-motors')
    robot.insert(0,XML.Comment(' Offline preview only. Approximate motor masses. Missing link inertias. No collision geometry. '))
    links={el.get('name'):el for el in robot.findall('link')}
    for m in params['mounts']:
        id=m['id']
        if id=='J1' and not include_shoulder:
            continue
        joint=robot.find("joint[@name='joint"+id[1:]+"']")
        axis=list(map(float,joint.find('axis').get('xyz').split()))
        expected=[float(x==m['axis']) for x in 'XYZ']
        remote=m['remote']
        if remote and (id!='J5' or m['statorParent']!='J3' or m['flangeParent']!='DM_4340_J5'):raise ValueError('unexpected remote drive')
        if not remote and (axis!=expected or joint.find('parent').get('link')!=m['statorParent'] or joint.find('child').get('link')!=id):
            raise ValueError(id+' preview joint or axis mismatch')
        origin=list(map(float,joint.find('origin').get('xyz').split()))
        center=m['bodyCenterInParent_m']
        if not remote and max(abs(c-v-x) for c,v,x in zip(center,origin,m['flangeCenterInChild_m']))>1e-10:
            raise ValueError(id+' invalid placement')
        name='DM_'+m['sku']+'_'+id
        body=XML.SubElement(robot,'link',name=name)
        inertial=XML.SubElement(body,'inertial')
        XML.SubElement(inertial,'origin',xyz='0 0 0',rpy='0 0 0')
        XML.SubElement(inertial,'mass',value=format(m['mass_kg'],'.9g'))
        ixx,iyy,izz=(format(x,'.13g') for x in m['inertiaAtCenter_kg_m2'])
        XML.SubElement(inertial,'inertia',ixx=ixx,iyy=iyy,izz=izz,ixy='0',ixz=format(m['inertiaXZ_kg_m2'],'.13g'),iyz='0')
        visual(body,name+'-case',m['bodyMesh'],'0.22 0.25 0.29 1',[0,0,0])
        visual(body if remote else links[id],name+'-flange',m['flangeMesh'],'0.59 0.65 0.72 1',m['flangeCenterInChild_m'])
        attach=XML.SubElement(robot,'joint',name=name+'_fixed',type='fixed')
        XML.SubElement(attach,'parent',link=m['statorParent'])
        XML.SubElement(attach,'child',link=name)
        XML.SubElement(attach,'origin',xyz=xyz(center),rpy='0 0 0')
    XML.indent(robot,space='  ')
    XML.ElementTree(robot).write(output,encoding='utf-8',xml_declaration=True)

def generate(dest):
    dest=Path(dest).resolve()
    if dest==PREVIEW or dest.is_relative_to(PREVIEW):
        raise ValueError('请选独立的导出目录，保留原始模型。')
    dest.mkdir(parents=True,exist_ok=True)
    subprocess.run(['node',str(BASE/'tools/export-drives.mjs'),str(dest)],check=True,cwd=BASE)
    obj=json.loads((dest/'drives.json').read_text(encoding='utf8'))
    for mesh in (PREVIEW/'meshes').glob('*.stl'):
        shutil.copyfile(mesh,dest/'meshes'/mesh.name)
    assemble(dest/'Relay-Arm.urdf',obj,True)
    assemble(dest/'Relay-Arm-four.urdf',obj,False)
    with (dest/'drives.csv').open('w',encoding='utf-8-sig',newline='') as fp:
        rows=csv.writer(fp)
        rows.writerow(['关节','型号参考','电压版本 V','外径 mm','总长 mm','质量约 g','减速比','额定转矩 N·m','峰值转矩 N·m','额定转速 rpm','空载转速 rpm','轴向质心惯量估计 kg·m²','横向质心惯量估计 kg·m²','电机轴向','轴向位置 mm（J5 从 J3 量起）','建模说明','手册页','规格来源'])
        for m in obj['mounts']:
            s=obj['catalogue'][m['sku']]
            rows.writerow([m['id'],s['model'],obj['volts'],s['mm'],s['depth'],s['g'],str(s['ratio'])+'∶1',s['rated'],s['peak'],s['rpm'],s['free'],
                format(m['axial_kg_m2'],'.12g'),format(m['transverse_kg_m2'],'.12g'),m['axis'],m['longitudinalOffset_mm'],m['placement']+' 仅作预览，型号后缀待核。','V1.0 第 8 页',s['manual']])
    print('导出完成，原始模型保留。')
    return dest

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('destination',type=Path)
    generate(p.parse_args().destination)
