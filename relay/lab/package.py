"""Make distribution archives from the local release. No captured browser state."""
import json,os,stat,sys,zipfile,hashlib,shutil
from pathlib import Path
root=Path(__file__).resolve().parents[1]
dest=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else root.parents[1]/'outputs'/'Relay-Engineering'
which=sys.argv[2:] or ['windows','mac','models','source']
project=root/'project'
def tree(p,prefix):
    a={}
    for base,sub,files in os.walk(p):
        sub[:]=[s for s in sub if not (s.startswith('.') or s in ['node_modules','__pycache__','tmp','build-core','build-windows','build-macos','motor-export'])]
        for name in files:
            f=Path(base)/name
            if name.startswith('.') and name!='.gitignore' or f.suffix in ['.pyc','.pdb','.log','.user','.obj','.ilk']:continue
            a[(Path(prefix)/f.relative_to(p)).as_posix()]=f
    return a
def make(name,paths,top=''):
    target=dest/(name+'.zip')
    with zipfile.ZipFile(target,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
        for n,p in sorted(paths.items()):
            if not p.is_file():raise FileNotFoundError(p)
            key=top+n
            assert not key.startswith('/') and '..' not in Path(key).parts
            if n.endswith('.sh'):
                info=zipfile.ZipInfo(key)
                info.create_system=3
                info.external_attr=(stat.S_IFREG|0o755)<<16
                z.writestr(info,p.read_bytes().replace(b'\r\n',b'\n'),compress_type=zipfile.ZIP_DEFLATED)
            else:z.write(p,key)
    with zipfile.ZipFile(target) as z:
        assert z.testzip() is None and len(z.namelist())==len(paths)
        if name=='Relay-Windows-x64':
            folder=root/'scratch'/'check17 中文'
            folder.mkdir(parents=True,exist_ok=True)
            z.extractall(folder)
            for key,p in paths.items():
                assert (folder/top/key).read_bytes()==p.read_bytes(),key
    print(name,len(paths),target.stat().st_size,flush=True)
shared={'使用说明.md':dest/'使用说明.md','电机模型/装配检视.html':dest/'电机模型/装配检视.html','电机模型/安装说明.md':dest/'电机模型/安装说明.md'}
audit_files={'评估/'+k:dest/'评估'/k for k in ('负载估算复核.md','称重影响.csv','采样与质量.json')}
shared.update(audit_files)
shared.update(tree(dest/'模型示例','模型示例'))
shared.update(tree(dest/'负载示例','负载示例'))
shared['电机负载说明.md']=dest/'电机负载说明.md'
shared['键鼠与模型库.md']=dest/'键鼠与模型库.md'
if 'windows' in which:
    make('Relay-Windows-x64',tree(dest/'Windows','Windows')|shared)
if 'mac' in which:
    files=tree(project/'native','native')|tree(project/'notices','notices')|shared
    files.update({k:dest/k for k in ['Relay.html','Relay-CAD.js','Relay-demo.csv','Mac 构建.md']})
    files.update({k:project/k for k in ['tools/build-macos.sh','CMakeLists.txt','app/dist/index.html','app/dist/Relay-CAD.js','examples/bracket.step']})
    assert files['Relay.html'].read_bytes()==files['app/dist/index.html'].read_bytes()
    assert files['Relay-CAD.js'].read_bytes()==files['app/dist/Relay-CAD.js'].read_bytes()
    make('Relay-Mac',files,'Relay-Mac/')
if 'models' in which:
    make('Relay-电机模型',audit_files|tree(dest/'电机模型','电机模型')|tree(dest/'负载示例','负载示例')|{'电机负载说明.md':dest/'电机负载说明.md'}|tree(project/'notices/frontend','notices/frontend')|{'Relay-demo.csv':dest/'Relay-demo.csv'})
if 'source' in which:
    files=tree(project,'project')|tree(root/'lab','lab')
    assert not any('node_modules' in f for f in files)
    files.update({k:dest/k for k in ['使用说明.md','键鼠与模型库.md','电机模型/安装说明.md','Mac 构建.md']})
    files.update(tree(dest/'负载示例','负载示例'))
    files.update(audit_files)
    files['电机模型/装配检视.html']=dest/'电机模型/装配检视.html'
    files['电机负载说明.md']=dest/'电机负载说明.md'
    files['README.md']=project/'README.md'
    make('Relay-源码与测试',files,'Relay-Source/')
