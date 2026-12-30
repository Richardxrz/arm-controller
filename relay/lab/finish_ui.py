"""Check the display-only coating switch while all six angles remain fixed."""
import hashlib,json,sys,os,re
from pathlib import Path
from playwright.sync_api import sync_playwright

html=Path(sys.argv[1]).resolve()
dest=Path(sys.argv[2]).resolve()
engine=sys.argv[3]
prev=Path(sys.argv[4]).resolve() if len(sys.argv)>4 else None
folder=dest/('surface-'+engine)
folder.mkdir(parents=True,exist_ok=True)
report={'engine':engine,'ok':False,'page':hashlib.sha256(html.read_bytes()).hexdigest(),'external':[],'errors':[],'variants':{}}
styles=['粉晶','烟晶','冰晶','钛银','岩黑','琥珀','原色']
pose=[-12,22,14,-24,-10,15]
with sync_playwright() as app:
    if engine=='webkit':browser=app.webkit.launch(headless=True)
    else:
        opts=['--no-first-run','--disable-sync','--disable-extensions','--disable-background-networking']
        opts+=['--disable-webgl','--disable-gpu'] if engine=='cpu' else ['--use-angle=swiftshader','--enable-unsafe-swiftshader']
        browser=app.chromium.launch(executable_path=os.environ.get('EDGE_PATH','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'),headless=True,args=opts)
    ctx=browser.new_context(viewport={'width':1440,'height':900},locale='zh-CN')
    ctx.set_offline(True)
    page=ctx.new_page()
    page.set_default_timeout(14000)
    page.on('pageerror',lambda e:report['errors'].append(str(e)[:176]))
    page.on('request',lambda request:report['external'].append(request.url[:140]) if re.match('^(https?|wss?)://',request.url) else None)
    el=page.locator
    wait=page.wait_for_timeout
    def button(name):return page.get_by_role('button',name=name,exact=True)
    def setup(file):
        page.goto(file.as_uri())
        page.wait_for_function('!document.querySelector(".top-actions .primary").disabled')
        wait(720)
        for k,v in enumerate(pose):
            button('精确输入 J%d 角度'%k).click()
            editor=el('.degree-input')
            editor.fill(str(v));editor.press('Enter');wait(85)
        page.mouse.move(7,5);wait(450)
        assert el('.manual').count()==6
        assert [float(s.replace('°','')) for s in el('.joint output').all_inner_texts()]==pose
    def check():
        return [el('.scene .coords').inner_text(),el('.joint output').all_inner_texts(),el('.scene .measure').inner_text()]
    def capture(k):
        page.mouse.move(7,5);wait(425)
        rect=el('.viewport').bounding_box()
        image=page.screenshot(clip=rect,path=folder/(k+'.png'),timeout=13000)
        return hashlib.sha256(image).hexdigest()
    try:
        setup(html)
        switch=el('select[aria-label=表面材质]')
        assert switch.input_value()=='粉晶'
        report['pose']=pose
        initial=check()
        button('展开状态岛').click();wait(545)
        assert el('.island.expanded .island-cells').is_visible()
        page.screenshot(path=folder/'island.png')
        page.keyboard.press('Escape');wait(400)
        assert not el('.island.expanded').count()
        button('暂停波形').click();wait(270)
        assert el('.island').get_attribute('data-state')=='paused'
        button('继续波形').click()
        button('开始录制').click();wait(840)
        assert el('.island').get_attribute('data-state')=='record'
        assert el('.island-time').is_visible()
        button('停止录制').click();wait(2950)
        assert el('.island').get_attribute('data-state')=='active'
        report['island']=True
        for k,name in enumerate(styles):
            switch.select_option(name);wait(320)
            assert switch.input_value()==name
            frame=capture('material-'+str(k))
            assert initial==check(),(initial,check())
            report['variants'][name]=frame
            assert (el('.application').get_attribute('data-glass')=='true')==(k<3)
            print('OK',name,frame[:10],flush=True)
        assert len(set(report['variants'].values()))==7
        switch.select_option('粉晶');wait(450)
        assert initial==check()
        button('皮肤库').click();wait(320)
        assert el('.finish-grid button').count()==8
        page.screenshot(path=folder/'library.png')
        button('应用樱铠').click();wait(770)
        assert switch.input_value()=='樱铠'
        assert check()[:2]==initial[:2]
        capture('costume')
        button('电机模型').click();wait(510)
        assert switch.input_value()=='粉晶'
        page.keyboard.press('Escape');wait(550)
        report['costume']=True
        button('工作台设置').click();wait(320)
        page.get_by_role('switch',name='樱花渐变').click()
        assert not el('.spring-sky').count()
        page.get_by_role('switch',name='樱花渐变').click()
        assert el('.spring-sky').count()
        page.keyboard.press('Escape');wait(390)
        report['sky']=True
        button('放大视图').click();wait(520)
        el('.scene.full select[aria-label=表面材质]').select_option('冰晶')
        wait(320);capture('fullscreen')
        page.keyboard.press('Escape');wait(370)
        assert not el('.scene.full').count()
        assert switch.input_value()=='冰晶'
        button('数据回放').click();wait(580)
        assert el('.replay select[aria-label=表面材质]').input_value()=='冰晶'
        el('.replay select[aria-label=表面材质]').select_option('粉晶')
        button('工作台').click();wait(590);assert switch.input_value()=='粉晶'
        assert check()==initial
        button('切换主题').click();wait(500);capture('dark')
        assert el('.application').get_attribute('data-theme')=='dark'
        button('切换主题').click();wait(580)
        if prev:
            setup(prev);capture('before')
            report['before']=hashlib.sha256(prev.read_bytes()).hexdigest()
        report['sameReadouts']=True
        report['position']=initial[0]
        assert not report['external'] and not report['errors']
        report['ok']=True
    except Exception as e:
        report['failure']=str(e)[:465]
        try:page.screenshot(path=folder/'failure.png',timeout=5000)
        except Exception:pass
        raise
    finally:
        (folder/'finish.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
        ctx.close();browser.close()
