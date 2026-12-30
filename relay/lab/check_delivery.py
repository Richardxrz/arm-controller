"""Check the shipped Mac preview & included sample files without external requests."""
from pathlib import Path
import zipfile,sys,hashlib,json,posixpath,re
from urllib.parse import unquote
from playwright.sync_api import sync_playwright,expect
root=Path(sys.argv[1]).resolve()
out=Path(sys.argv[2]).resolve()
temp=Path(sys.argv[3]).resolve()
out.mkdir(exist_ok=True,parents=True)
temp.mkdir(exist_ok=False,parents=True)
status={'ok':False,'errors':[],'requests':[],'platform':'Windows / Playwright WebKit'}
sha=lambda f: hashlib.sha256(f.read_bytes()).hexdigest()
status['page']=sha(root/'Relay.html')
status['mac']=sha(root/'Relay-Mac.zip')
status['cad']=sha(root/'Relay-CAD.js')
for name in ['Relay-Windows-x64','Relay-源码与测试','Relay-Mac','Relay-电机模型']:
    with zipfile.ZipFile(root/(name+'.zip')) as z:
        assert z.testzip() is None
        names=set(z.namelist())
        count=0
        for doc in sorted(names):
            if not doc.endswith('.md'):continue
            for href in re.findall(r'\]\(([^)]+)\)',z.read(doc).decode('utf-8-sig')):
                if '://' in href or href.startswith('#'):continue
                dst=posixpath.normpath(posixpath.join(posixpath.dirname(doc),unquote(href.split('#')[0])))
                assert dst in names,(name,doc,href)
                count+=1
        status.setdefault('localLinks',{})[name]=count
        status.setdefault('sha256',{})[name]=sha(root/(name+'.zip'))
        assert len(set(k.casefold() for k in z.namelist()))==len(z.namelist())
        prefix={'Relay-源码与测试':'Relay-Source/','Relay-Mac':'Relay-Mac/'}.get(name,'')
        for f in ('负载估算复核.md','采样与质量.json','称重影响.csv'):
            assert z.read(prefix+'评估/'+f)==(root/'评估'/f).read_bytes()
        for file in (root/'负载示例').glob('*'):
            assert z.read(prefix+'负载示例/'+file.name)==file.read_bytes()
        assert z.read(prefix+'电机负载说明.md')==(root/'电机负载说明.md').read_bytes()
        assert z.read(prefix+'电机模型/安装说明.md')==(root/'电机模型/安装说明.md').read_bytes()
        if name in ['Relay-Mac','Relay-源码与测试']:
            base_dir='Relay-Mac/' if name=='Relay-Mac' else 'Relay-Source/project/'
            for key in ['native/rig.hpp','native/load_cli.cpp','native/loads.hpp','native/trace_csv.hpp','native/load_test.cpp','native/main.cpp','native/stream.h','native/relay.icns','tools/build-macos.sh','CMakeLists.txt']:
                assert z.getinfo(base_dir+key).file_size>0
        for key in z.namelist():
            assert not key.startswith(('/', chr(92))) and '..' not in Path(key).parts and not ':' in key
            assert not set(Path(key).parts)&{'RelayData','node_modules','.git','profile','winstate','__pycache__'}
        if name=='Relay-Mac':
            z.extractall(temp)
            assert z.getinfo('Relay-Mac/tools/build-macos.sh').external_attr>>16&0o111
            assert b'\r' not in z.read('Relay-Mac/tools/build-macos.sh')
            assert z.read('Relay-Mac/Relay.html')==z.read('Relay-Mac/app/dist/index.html')==(root/'Relay.html').read_bytes()
            assert z.read('Relay-Mac/Relay-CAD.js')==z.read('Relay-Mac/app/dist/Relay-CAD.js')==(root/'Relay-CAD.js').read_bytes()
            assert z.read('Relay-Mac/examples/bracket.step')==(root/'模型示例/bracket.step').read_bytes()
        if name=='Relay-源码与测试':
            assert z.getinfo('Relay-Source/lab/verify_load_trace.py').file_size>0
            assert z.read('Relay-Source/电机模型/装配检视.html')==(root/'电机模型/装配检视.html').read_bytes()
            for key in ['assets/mass-groups.json','tools/负载构建.md','tools/render_parts.py','tools/compare_loads.mjs','tools/compare/index.html','tools/compare/app.js','app/src/loadModule.ts','app/src/partData.ts','app/src/plates.webp','app/src/loadRig.ts']:
                assert z.getinfo('Relay-Source/project/'+key).file_size>0
            assert z.read('Relay-Source/project/app/dist/Relay-CAD.js')==(root/'Relay-CAD.js').read_bytes()
            assert z.read('Relay-Source/project/app/dist/index.html')==(root/'Relay.html').read_bytes()
        if name=='Relay-Windows-x64':
            assert z.read('Windows/RelayLoad.exe')==(root/'Windows/RelayLoad.exe').read_bytes()
            assert z.read('Windows/RelayMass.exe')==(root/'Windows/RelayMass.exe').read_bytes()
            assert z.read('Windows/Relay.exe')==(root/'Windows/Relay.exe').read_bytes()
            assert z.read('键鼠与模型库.md')==(root/'键鼠与模型库.md').read_bytes()
        status[name]=len(z.namelist())
base=temp/'Relay-Mac'
samples=base/'模型示例'
with sync_playwright() as p:
    browser=p.webkit.launch(headless=True)
    ctx=browser.new_context(viewport={'width':1366,'height':850},locale='zh-CN')
    ctx.set_offline(True)
    page=ctx.new_page()
    page.on('pageerror',lambda e:status['errors'].append(str(e)))
    page.on('request',lambda q:status['requests'].append(q.url[:70]) if q.url.startswith(('http:','https:','ws:','wss:')) else None)
    page.set_default_timeout(30000)
    b=lambda s:page.get_by_role('button',name=s,exact=True)
    el=page.locator
    try:
        page.goto((base/'Relay.html').as_uri())
        expect(el('.version')).to_have_text('v0.17.0')
        b('输入映射').click();b('六轴键盘').click();b('应用映射').click()
        expect(el('.joint .source-badge')).to_have_count(6)
        def pos():return float(el('.joint output').first.inner_text().replace('°',''))
        page.wait_for_timeout(650)
        start=pos()
        page.keyboard.down('d')
        page.wait_for_timeout(480)
        page.keyboard.up('d')
        page.wait_for_timeout(430)
        end=pos()
        assert end>start+2,(start,end)
        status['keyboard']=[start,end]
        b('模型库').click()
        picker=el('.lib-layout input[type=file]')
        def load(files,n):
            expect(b('导入模型')).to_be_enabled()
            picker.set_input_files([str(f) for f in files])
            expect(el('.lib-row')).to_have_count(n,timeout=50000)
        load([samples/'bracket.step'],2)
        expect(el('.lib-size')).to_have_text('80 × 45 × 12 mm')
        load([samples/'旋转与直线关节.urdf'],3)
        expect(el('.lib-joints input')).to_have_count(2)
        expect(el('.lib-parts')).to_have_text('8')
        status['rail']=el('.lib-size').inner_text()
        load(sorted((samples/'六轴机械臂').glob('*')),4)
        expect(el('.lib-parts')).to_have_text('17')
        expect(el('.lib-joints input')).to_have_count(6)
        expect(el('.lib-warnings')).to_have_count(0)
        status['arm']=el('.lib-size').inner_text()
        page.wait_for_timeout(1100)
        page.screenshot(path=out/'mac-preview.png')
        assert not status['errors'] and not status['requests']
        status['ok']=True
    finally:
        print(status,flush=True)
        (out/'delivery.json').write_text(json.dumps(status,ensure_ascii=False,indent=2),encoding='utf8')
        ctx.close();browser.close()
