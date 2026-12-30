import time,sys,os,csv,io,traceback,json,hashlib
from pathlib import Path
from playwright.sync_api import sync_playwright
engine=sys.argv[1]
out=Path(sys.argv[3])/('check-'+engine)
out.mkdir(exist_ok=True,parents=True)
html=Path(sys.argv[2]).resolve()
proof={"engine":engine,"ok":False,"page":hashlib.sha256(html.read_bytes()).hexdigest(),"states":{}}
errors=[];external=[];notes=[]
def ok(msg):
    notes.append(msg)
    print(msg,flush=True)
def test(p):
    if engine=='webkit':
        b=p.webkit.launch(headless=True)
    else:
        flags=['--disable-background-networking','--no-first-run','--disable-sync','--disable-extensions','--disable-webgl','--disable-gpu'] if engine=='cpu' else ['--disable-background-networking','--no-first-run','--disable-sync','--disable-extensions','--use-angle=swiftshader','--enable-unsafe-swiftshader']
        b=p.chromium.launch(executable_path='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless=True,args=flags)
    ctx=b.new_context(locale='zh-CN',accept_downloads=True,viewport={"width":1366,"height":768})
    ctx.set_offline(True)
    page=ctx.new_page()
    page.set_default_timeout(14000)
    page.on("websocket",lambda w:external.append(w.url[:100]))
    if engine=='cpu':
        page.set_viewport_size(dict(width=1280,height=720))
        page.add_init_script("""(() => {
          window.__draws=[];
          // Transparent modes composite two layers per rendered frame. Count each
          // animation callback once, regardless of the number of canvas layers.
          let currentFrame=-1
          // Register the clock before the application so every callback in
          // a given rendering opportunity sees one shared timestamp.
          const stamp=time=>{currentFrame=time;requestAnimationFrame(stamp)}
          requestAnimationFrame(stamp)
          const old=CanvasRenderingContext2D.prototype.drawImage
          CanvasRenderingContext2D.prototype.drawImage=function(...a){
            if(this.canvas.closest('.viewport') && window.__draws.at(-1)!==currentFrame)
              window.__draws.push(currentFrame)
            return old.apply(this,a)
          }
        })()""")
    page.on("pageerror",lambda e:errors.append(str(e)[:280]))
    page.on("request",lambda r: external.append(r.url[:100]) if r.url.startswith(('http:','https:','ws:','wss:')) else None)
    page.on("console",lambda m: errors.append(m.text[:150]) if m.type=='error' else None)
    el=lambda s:page.locator(s)
    wait=page.wait_for_timeout
    def button(name):return page.get_by_role('button',name=name,exact=True)
    def click(name):
        button(name).click()
    def visible(css):
        el(css).first.wait_for(state='visible')
    def pageOf(name,selector):
        click(name)
        visible(selector)
        wait(250)
    def signal(n):
        return float(el('.joint output').nth(n).inner_text().replace('°',''))
    def shot(name):
        page.mouse.move(2,2)
        wait(220)
        page.screenshot(path=out/(name+'.png'))
    try:
        page.goto(html.as_uri())
        visible('.viewport canvas')
        page.wait_for_function('!document.querySelector(".top-actions .primary").disabled')
        assert el('.device-row').count()==5 and el('.joint output').count()==6
        assert el('.viewport').get_attribute('data-mode')==('cpu' if engine=='cpu' else 'webgl')
        proof['states']['simulation']=page.locator('.environment').is_visible() and '模拟' in page.locator('.environment').inner_text()
        if engine=='cpu':
            wait(1100)
            page.evaluate("window.__draws.length=0")
            wait(8500)
            ts=page.evaluate("window.__draws.slice()")
            assert len(ts)>2 and ts[-1]-ts[0]>8000
            proof['fallbackHz']=(len(ts)-1)*1000/(ts[-1]-ts[0])
            proof['fallbackFrames']=len(ts)
            proof['drawClock']='shared timestamp per animation frame'
        val=signal(3)
        wait(480)
        assert signal(3)!=val
        assert el('.coords b').nth(2).inner_text()!='—'
        ok('01. loaded offline, 5 inputs, live data, position and '+engine)
        page.keyboard.down('w')
        visible('.key-W.held')
        page.keyboard.up('w')
        el('.key-W.held').wait_for(state='detached')
        page.mouse.move(2,4)
        page.mouse.down()
        visible('.mouse-icon .held')
        page.mouse.up()
        ok('02. local keyboard and pointer')
        row=el('.joint').nth(2)
        row.hover()
        visible('.target b')
        assert 'J2' in el('.target b').inner_text()
        bar=row.locator('input')
        bar.click(position={'x':int(bar.bounding_box()['width']*.73),'y':6})
        visible('.return-one')
        proof['states']['manual']='手动' in el('.return-one').first.inner_text()
        held=signal(2)
        wait(290)
        assert signal(2)==held and held>30
        click('恢复跟随');wait(280)
        assert signal(2)!=held
        ok('03. model marker, one-axis override and resume')
        click('暂停波形')
        visible('.options-end .ib.on')
        proof['states']['pause']=button('继续波形').is_visible()
        wait(400)
        a=el('.plot canvas').evaluate('(c)=>c.toDataURL()')
        wait(140)
        assert a==el('.plot canvas').evaluate('(c)=>c.toDataURL()')
        click('显示 J3'); assert button('显示 J3').get_attribute('aria-pressed')=='false'
        click('显示 J3');click('继续波形')
        page.get_by_label('波形时间范围').select_option('5')
        el('.scene select[aria-label="观察视角"]').select_option('俯视')
        wait(230)
        click('重置视角');click('放大视图');visible('.scene.full')
        page.keyboard.press('Escape');el('.scene.full').wait_for(state='detached')
        click('放大');click('缩小')
        click('隐藏网格');click('显示网格')
        ok('04. scope pause/resume, legend, view modes, zoom, grid and escape')
        click('工作台设置');visible('dialog')
        page.get_by_role('switch',name='末端坐标').click()
        assert not el('.coords').is_visible()
        page.get_by_role('switch',name='末端坐标').click()
        click('关闭');el('dialog').wait_for(state='detached')
        click('模拟环境');visible('dialog')
        page.keyboard.press('Escape');el('dialog').wait_for(state='detached')
        click('添加虚拟设备');visible('dialog')
        el('dialog input').fill('测试节点')
        click('添加设备')
        visible('.summary h1')
        assert el('.summary h1').inner_text()=='测试节点'
        assert el('.meter-row').count()==2
        page.get_by_role('switch',name='启用 测试节点').click()
        wait(270)
        assert '—' in el('.meter-row output').first.inner_text()
        page.get_by_role('switch',name='启用 测试节点').click()
        click('移除节点');click('确认移除并重置关联映射')
        assert el('.device-row').count()==5
        click('查看 STM32F103')
        assert el('.summary h1').inner_text()=='STM32F103'
        ok('05. dialogs, virtual add, disable, enable, remove and device details')
        pageOf('编辑输入映射','.map-panel')
        page.get_by_label('J2 输入设备',exact=True).select_option('keys')
        page.get_by_label('J2 输入通道',exact=True).select_option('1')
        page.get_by_label('J2 增益',exact=True).select_option('1.5')
        page.get_by_role('switch',name='J2 反向').click()
        pageOf('应用映射','.workspace')
        page.keyboard.down('w')
        wait(320)
        assert signal(2)==-48,signal(2)
        page.evaluate("window.dispatchEvent(new Event('blur'))")
        wait(260)
        assert signal(2)==0
        proof['blur']=True
        page.keyboard.up('w')
        wait(280)
        assert signal(2)==0
        pageOf('输入映射','.map-panel')
        click('恢复默认')
        pageOf('应用映射','.workspace')
        ok('06. mapped W input, gain, inversion and factory routing')
        click('开始录制')
        visible('.recording')
        wait(1130)
        click('停止录制')
        visible('.status')
        pageOf('数据回放','.library')
        proof['states']['replay']=button('播放片段').is_visible() and '回放' in el('.joints').inner_text()
        assert el('.clip').count()==2
        assert '工作台录制' in el('.clip.chosen').inner_text()
        assert float(el('.transport input').get_attribute('max'))>=1
        click('播放片段')
        wait(270)
        assert float(el('.transport input').input_value())>0
        if button('暂停回放').is_visible():click('暂停回放')
        page.get_by_label('回放速度').select_option('0.5')
        el('.transport input').focus()
        page.keyboard.press('Home')
        wait(120)
        assert float(el('.transport input').input_value())==0
        ok('07. capture, select, play, change speed, seek')
        with page.expect_download() as info:click('导出 CSV')
        download=info.value
        file=out/'record.csv';download.save_as(file)
        table=list(csv.reader(file.read_text(encoding='utf8').splitlines()))
        assert all(len(row)==7 for row in table)
        assert len(table)>90 and table[0][0]=='time_s'
        assert abs(float(table[1][3])-signal(2))<.06
        el('input[type=file]').set_input_files(file)
        visible('.clip:nth-child(3)')
        visible('.clip.chosen:first-child')
        assert 'record' in el('.clip.chosen').inner_text()
        el('input[type=file]').set_input_files(dict(name='bad.csv',mimeType='text/csv',buffer=b'bad,csv\n1,+0\n'))
        wait(330)
        assert el('.clip').count()==3
        assert '请选择' in el('.toast').last.inner_text()
        click('删除片段');click('确认删除此片段')
        assert el('.clip').count()==2
        ok('08. '+str(len(table)-1)+' samples exported, reimported, malformed CSV refused')
        pageOf('工作台','.workspace')
        click('清空事件')
        el('.event').first.wait_for(state='detached')
        assert el('.event').count()==0
        assert len(errors)==0,errors
        assert not external,external
        ok('09. clear events, no external requests or page errors')
        proof['ok']=True
    except Exception as e:
        print('ERRORS',errors,external,flush=True)
        try:page.screenshot(path=out/'failed.png',timeout=3000)
        except Exception:pass
        raise
    finally:
        proof.update(errors=errors,external=external,steps=notes)
        (out/'flow.json').write_text(json.dumps(proof,ensure_ascii=False,indent=2),encoding='utf8')
        (out/'results.txt').write_text('\n'.join(notes),encoding='utf8')
        b.close()
with sync_playwright() as p:test(p)
