"""Extra regression suite for the integrated desktop layout and its new controls."""
import hashlib,json,sys,os,re,time
from pathlib import Path
from playwright.sync_api import sync_playwright

html=Path(sys.argv[1]).resolve()
folder=Path(sys.argv[2]).resolve()
engine=sys.argv[3] if len(sys.argv)>3 else 'webkit'
dest=folder/('extra-'+engine)
dest.mkdir(parents=True,exist_ok=True)
result=dict(input=hashlib.sha256(html.read_bytes()).hexdigest(),engine=engine,steps=[],errors=[],requests=[],ok=False)
def log(label):
    result['steps'].append(label)
    print(label,flush=True)
def store():
    (dest/'extra.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8')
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
        if el('.application').get_attribute('data-theme')=='dark':click('切换主题');wait(360)
        assert el('.application').get_attribute('data-theme')=='light'
        click('采样诊断');wait(300)
        assert el('dialog .health').is_visible()
        val=lambda:int(re.sub('[^0-9]','',el('.health dd').nth(0).inner_text()))
        n=val()
        wait(1180)
        assert val()>n>0
        assert len(el('.gap-trend polyline').get_attribute('points').split())>15
        shot('health')
        click('关闭')
        wait(325)
        log('01. diagnostic stream advances and interval samples exist')
        setangle(2,'-32.7')
        click('精确输入 J2 角度')
        editor=el('.degree-input');editor.fill('90.1');editor.press('Enter');wait(160)
        assert editor.get_attribute('aria-invalid')=='true'
        editor.press('Escape');wait(210)
        assert sig(2)==-32.7
        setangle(2,'90.0')
        setangle(2,'-90')
        setangle(2,'27.5')
        assert el('.manual').count()==1
        log('02. numeric override, both limits, invalid and Escape')
        click('切换主题');wait(350)
        assert el('.application').get_attribute('data-theme')=='dark' and sig(2)==27.5
        click('暂停波形');page.mouse.move(4,4);wait(370)
        wave=trace('wave')
        tab('输入映射')
        el('select[aria-label="J3 输入设备"]').select_option('stm')
        el('select[aria-label="J3 输入通道"]').select_option('1')
        tab('设备中心');tab('输入映射')
        assert el('select[aria-label="J3 输入设备"]').input_value()=='stm'
        assert el('select[aria-label="J3 输入通道"]').input_value()=='1'
        tab('工作台');page.mouse.move(4,4);wait(400)
        assert sig(2)==27.5 and b('继续波形').is_visible()
        assert trace('wave')==wave
        click('继续波形')
        click('恢复 J2 跟随');wait(330)
        assert abs(sig(2)-27.5)>.1
        log('03. theme, manual angle, draft mapping and frozen samples survive navigation')
        # Only simulated local input. The page is offline for the entire run.
        page.mouse.move(6,6)
        page.keyboard.down('w');wait(160)
        assert el('.key-W').evaluate('n=>n.classList.contains("held")')
        page.evaluate("dispatchEvent(new Event('blur'))");wait(120)
        assert not el('.key-W').evaluate('n=>n.classList.contains("held")')
        page.keyboard.up('w')
        click('切换主题')
        log('04. release of input on loss of focus')
        # Keep all other angles still to isolate view movement.
        for i,value in enumerate([-14,25,14,-23,-9,7]):setangle(i,value)
        page.mouse.move(4,4);wait(420)
        def interp(label):
            return page.evaluate("""async label=>{
                const button=document.querySelector('button[aria-label="'+label+'"]')
                const gauge=document.querySelector('.measure')
                const seq=()=>[gauge.innerText,gauge.style.width].join('/')
                const before=seq(),v=[]
                const start=performance.now()
                button.click()
                do{await new Promise(r=>requestAnimationFrame(r));v.push(seq())}while(performance.now()-start<490)
                return {start:before,end:v[v.length-1],distinct:new Set(v).size,ordered:v}
            }""",label)
        regular=interp('放大')
        assert regular['distinct']>=2 and regular['start']!=regular['end'],regular
        click('工作台设置');wait(420)
        page.get_by_role('switch',name='减少动效').click();click('关闭');wait(360)
        reduced=interp('缩小')
        assert reduced['distinct']<=1 and reduced['start']!=reduced['end'],reduced
        result['cam']={'regular':regular,'reduced':reduced}
        page.locator('.viewport canvas').hover();wait(200)
        scale=el('.measure').evaluate('n=>n.style.width')
        page.mouse.wheel(0,105)
        wait(500)
        assert el('.measure').evaluate('n=>n.style.width')!=scale
        click('重置视角')
        log('05. camera transition, reduced motion and dynamic scale on wheel zoom')
        click('恢复跟随')
        tab('数据回放')
        progress=el('.transport input')
        progress.fill('4.25')
        wait(350)
        assert abs(float(progress.input_value())-4.25)<.011
        click('播放片段');wait(370)
        tab('设备中心');tab('数据回放')
        assert b('播放片段').is_visible() and float(progress.input_value())>4.25
        here=float(progress.input_value())
        wait(300);assert float(progress.input_value())==here
        log('06. paused replay retains its position after switching workspaces')
        tab('工作台')
        page.wait_for_selector('.plot canvas')
        assert el('.viewport canvas').count()==1 and el('.plot canvas').count()==1
        click('添加虚拟设备');wait(250)
        el('dialog input').fill('桌面测试节点')
        click('添加设备');wait(430)
        assert el('.summary h1').inner_text()=='桌面测试节点'
        tab('输入映射')
        source=el('select[aria-label="J0 输入设备"]')
        source.select_option(label='桌面测试节点')
        tab('设备中心');click('移除节点');click('确认移除并重置关联映射')
        tab('输入映射')
        assert source.input_value()=='pad'
        log('07. removing a virtual device repairs a retained draft reference')
        tab('工作台')
        page.reload()
        page.wait_for_selector('.viewport canvas')
        assert el('.application').evaluate('n=>n.classList.contains("reduce")')
        assert el('.device-row').count()==5
        assert not result['errors'] and not result['requests'],result
        log('08. local setting persistence, no outside requests or page errors')
        result['ok']=True
    except BaseException:
        try:shot('failed')
        except Exception:pass
        raise
    finally:
        store()
        browser.close()
