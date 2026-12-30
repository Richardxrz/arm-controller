"""Motor layer tests. Browser backend CLI matches workflows.py."""
import hashlib,json,sys,os,re,time
from pathlib import Path
from playwright.sync_api import sync_playwright

html=Path(sys.argv[1]).resolve()
folder=Path(sys.argv[2]).resolve()
engine=sys.argv[3] if len(sys.argv)>3 else 'webkit'
dest=folder/('motor-'+engine)
dest.mkdir(parents=True,exist_ok=True)
result=dict(input=hashlib.sha256(html.read_bytes()).hexdigest(),engine=engine,steps=[],errors=[],requests=[],ok=False)
def log(label):
    result['steps'].append(label)
    print(label,flush=True)
def store():
    (dest/'motor.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8')
with sync_playwright() as p:
    if engine=='webkit':browser=p.webkit.launch(headless=True)
    else:
        options=['--disable-background-networking','--no-first-run','--disable-sync','--disable-extensions']
        options+=['--disable-webgl','--disable-gpu'] if engine=='cpu' else ['--use-angle=swiftshader','--enable-unsafe-swiftshader']
        browser=p.chromium.launch(executable_path=os.environ.get('EDGE_PATH','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'),headless=True,args=options)
    ctx=browser.new_context(viewport={'width':1366,'height':768},locale='zh-CN',accept_downloads=True)
    ctx.set_offline(True)
    page=ctx.new_page()
    page.set_default_timeout(8500)
    page.on('pageerror',lambda e:result['errors'].append(str(e)[:240]))
    page.on('request',lambda r:result['requests'].append(r.url[:140]) if re.match(r'^(https?|wss?)://',r.url) else None)
    page.on('websocket',lambda ws:result['requests'].append(ws.url[:140]))
    el=page.locator
    wait=page.wait_for_timeout
    def b(label):return page.get_by_role('button',name=label,exact=True)
    def click(label):b(label).click()
    def tab(label):
        click(label);wait(300)
        assert el('.tab').count()==1
    def sig(i):return float(el('.joint output').nth(i).inner_text().replace('°',''))
    def shot(tag):
        page.screenshot(path=dest/(tag+'.png'),timeout=6000)
    def trace(tag):
        return el('.plot canvas').evaluate('c=>c.toDataURL()')
    def setangle(i,value):
        click('精确输入 J%d 角度'%i)
        editor=el('.degree-input')
        editor.fill(str(value));editor.press('Enter')
        wait(65)
        assert sig(i)==float(value),(i,value,sig(i))
    try:
        page.goto(html.as_uri());page.wait_for_selector('.joint output')
        page.evaluate('document.fonts.ready')
        page.wait_for_function('!document.querySelector(".top-actions .primary").disabled')
        wait(950)
        if el('.application').get_attribute('data-theme')=='dark':click('切换主题');page.wait_for_timeout(360)
        assert el('.application').get_attribute('data-theme')=='light'
        click('电机模型')
        wait(300)
        modal=el('dialog.drives')
        assert modal.is_visible()
        assert el('.drive-overview strong').inner_text()=='DM-J8009-2EC'
        shot('motor-0')
        labels=el('.drive-list button')
        assert labels.count()==6
        def toggle():
            return page.get_by_role('switch',name='显示包络')
        for i in range(6):
            labels.nth(i).click()
            assert 'J%d'%i in el('.drive-name').inner_text()
            if i==2:
                assert 'IM6014' in modal.inner_text() and not toggle().count()
                continue
            model='DM-J8009-2EC' if i<2 else 'DM-J4340-2EC'
            assert model in el('.drive-overview strong').inner_text()
            assert ('896' if i<2 else '362') in el('.drive-data').inner_text()
            assert ('20 / 40' if i<2 else '9 / 27') in el('.drive-data').inner_text()
            assert toggle().get_attribute('aria-checked')=='true'
            toggle().click()
            assert toggle().get_attribute('aria-checked')=='false'
        log('六轴资料、质量和转矩，五个包络分别隐藏')
        click('显示全部电机')
        assert toggle().get_attribute('aria-checked')=='true'
        click('标记 J5')
        wait(250)
        assert not modal.count()
        assert 'J5' in el('.target').inner_text()
        click('电机模型')
        if 'J5' not in el('.drive-name').inner_text():labels.nth(5).click()
        shot('motor-5')
        click('仅看原模型');click('关闭')
        wait(200)
        shot('source')
        tab('数据回放')
        click('电机模型')
        assert b('显示全部电机').is_visible()
        click('显示全部电机')
        page.keyboard.press('Escape')
        wait(180)
        assert not modal.count()
        log('工作台与回放共用图层，原件可逆，定位 J5')
        tab('工作台')
        click('放大视图')
        click('电机模型');page.keyboard.press('Escape')
        wait(200)
        assert el('.scene.full').count()==1 and not modal.count()
        page.keyboard.press('Escape')
        wait(250)
        assert el('.scene.full').count()==0
        log('Esc 优先退出电机资料，随后退出大图')
        result['layouts']=[]
        for theme in ['light','dark']:
            if theme=='dark':click('切换主题')
            click('电机模型')
            labels.nth(3).click()
            for w,h in [(1440,900),(1280,720),(940,640),(800,600),(740,520),(390,844),(320,690)]:
                page.set_viewport_size(dict(width=w,height=h));wait(175)
                issue=page.evaluate("""() => {
                  const bad=[]
                  for(const s of ['.drives','.drive-data','.drive-overview','.drive-list','.drive-data dd','.drive-actions','.scene-head','.scene-head .tools']){
                    for(const e of document.querySelectorAll(s)){
                      if(e.scrollWidth>e.clientWidth+2) bad.push([s,e.clientWidth,e.scrollWidth])
                    }
                  }
                  return bad
                }""")
                result['layouts'].append([w,h,theme,issue])
                if w in [390,1440]:shot(theme+str(w))
                assert not issue,issue
            click('关闭')
            page.set_viewport_size(dict(width=1366,height=768));wait(200)
        log('明暗双主题，七种视口，电机面板无水平溢出')
        assert not result['errors'] and not result['requests']
        result['ok']=True
    finally:
        store()
        browser.close()
