"""在隔离浏览器中验证成品的数据回放与区间复核。"""
import argparse,os
from pathlib import Path
import json,hashlib
from playwright.sync_api import sync_playwright,expect

import traceback,csv,math
def start(browser):
    c=browser.new_context(offline=True,viewport={'width':1440,'height':900},locale='zh-CN')
    page=c.new_page()
    page.set_default_timeout(20000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)[:200]))
    page.on('request',lambda req:errors.append('unexpected network') if req.url.startswith(('http://','https://','ws:','wss:')) else None)
    page.goto(html.as_uri())
    expect(page.locator('.viewport canvas').first).to_be_visible()
    page.wait_for_timeout(850)
    return page,errors
def shot(p,name):
    p.wait_for_timeout(310)
    p.screenshot(path=base/(name+'.jpg'),quality=90,animations='disabled')
def browser_for(pw,name):
    return pw.webkit.launch() if name=='webkit' else pw.chromium.launch(channel='msedge',args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-first-run'])
def button(p,text):
    return p.get_by_role('button',name=text,exact=True)
def verify(engine):
 with sync_playwright() as pw:
    browser=browser_for(pw,engine)
    p,errors=start(browser)
    p.emulate_media(reduced_motion='reduce')
    d=p.locator('.rp-review')
    tr=p.locator('.replay .transport')
    out={'sha256':hashlib.sha256(html.read_bytes()).hexdigest()}
    def checked(name,data=True):
        print(engine,name,data,flush=True)
        out[name]=data
    def click(label,scope=None):button(scope or p,label).click()
    def project_download(name):
        with p.expect_download(timeout=14000) as got:click('导出项目文件')
        file=base/(engine+'-'+name+'.relay')
        got.value.save_as(file)
        return json.loads(file.read_text('utf-8-sig'))
    def switch(obj):
        p.get_by_label('选择项目文件',exact=True).set_input_files({'name':'离线复核.relay','mimeType':'application/json','buffer':json.dumps(obj,ensure_ascii=False).encode()})
        click('确认切换')
        expect(p.locator('dialog.project-sheet')).to_have_count(0)
    def assert_index(i):
        expect(d.locator('.rp-scrub')).to_have_attribute('aria-valuenow',str(i))
    def slider(t):
        tr.locator('input').evaluate("""(input,t)=>{
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,String(t))
            input.dispatchEvent(new Event('input',{bubbles:true}))
        }""",t)
    def key(text):
        p.keyboard.press(text)
        p.wait_for_timeout(60)
    def grab(name):
        shot(p,engine+'-'+name)
    def seek_value(expected):
        p.wait_for_function("t=>Math.abs(Number(document.querySelector('.transport input').value)-t)<1e-6",arg=expected,timeout=5500)
    def width(w,h):
        p.set_viewport_size({'width':w,'height':h})
        p.wait_for_timeout(235)
        p.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
        bad=p.evaluate("""()=>Array.from(document.querySelectorAll('.rp-transport,.rp-review,.rp-review .sheet-scroll,.rp-review .sheet-tools,.rp-range,.rp-pin,.rp-control,.rp-stats,.rp-stats th,.rp-stats td,.rp-graph-top,.rp-small-stats')).map(el=>[el.className,el.scrollWidth-el.clientWidth]).filter(([c,v])=>v>2)""")
        assert not bad,(w,bad)
        if d.count():
            rect=d.bounding_box()
            assert min(rect['x'],rect['y'])>=-1 and rect['x']+rect['width']<=w+1 and rect['y']+rect['height']<=h+1
    try:
        click('数据回放')
        expect(tr).to_be_visible()
        assert p.locator('.replay .clip[data-clip="0"]').count()==1
        slider(1.5);seek_value(1.5)
        expect(p.locator('.replay .joint output')).to_have_count(6)
        click('下一帧',tr);seek_value(1.51)
        click('上一帧',tr);seek_value(1.5)
        tr.locator('input').press('ArrowRight');seek_value(1.51)
        checked('原选择器、时间滑块、逐帧按钮及键盘')
        p.locator('.clip.chosen').focus();key('Space')
        expect(p.locator('dialog.ql-window')).to_be_visible()
        key('Escape')
        expect(p.locator('dialog.ql-window')).to_have_count(0)
        click('区间复核',tr)
        expect(d).to_be_visible()
        assert_index(152)
        track=d.locator('.rp-track').bounding_box()
        for name,ratio in [('a',.2),('b',.7)]:
            b=d.locator('.rp-'+name+' button').bounding_box()
            p.mouse.move(b['x']+b['width']/2,b['y']+b['height']/2)
            p.mouse.down()
            p.mouse.move(track['x']+track['width']*ratio,b['y']+b['height']/2,steps=6)
            p.mouse.up()
            p.wait_for_timeout(230)
            p.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))")
            v=int(d.locator('.rp-'+name+' button').get_attribute('aria-valuenow'))
            assert abs(v-(1200*ratio+1))<4,(name,v)
        a=d.locator('.rp-a button')
        before=int(a.get_attribute('aria-valuenow'))
        a.press('ArrowRight')
        expect(a).to_have_attribute('aria-valuenow',str(before+1))
        click('查看 J2 曲线',d)
        width(1280,720)
        grab('selected')
        checked('Quick Look 与 A/B 拖动、标记键盘微调')
        click('恢复整段',d)
        key('Escape')
        expect(d).to_have_count(0)
        click('项目与存档')
        project=project_download('base')
        example=[[0,89.9994,-1.7,0,-2,70,-4,0],[.006,-89.9999,-2,2,3,5,6,0],
                 [.009,-89.9999,1,3,6,0,8,1],[.018,27.12346,1,2,3,4,5,0],
                 [.120,89.9999,0,1,2,3,4,0],[.13,19,4,6,8,2,6,0],[.139,0,0,0,0,0,0,0],[.149,3,6,9,12,15,18,0]]
        dense=[[0,0,1,2,3,4,5,0],[.00015,0,2,3,4,5,6,1],[.01,0,3,4,5,6,7,0]]
        project['look'].update(scheme='dark',wall='aurora',accent='#8064de')
        project['clips']=[{'name':'离线复核 · 不等间隔记录','date':'测试副本','frames':example},{'name':'毫秒边界','date':'测试副本','frames':dense}]
        switch(project)
        expect(p.locator('.replay .clip.chosen')).to_contain_text('离线复核')
        expect(p.locator('.replay .clip')).to_have_count(3)
        click('区间复核',tr)
        assert_index(1)
        expect(button(d,'上一帧')).to_be_disabled()
        expect(d.locator('.rp-note')).to_contain_text('1 处分段')
        expect(d.locator('.rp-note')).to_contain_text('1 处长间隔')
        expect(d.locator('.rp-line')).to_have_count(1)
        assert d.locator('.rp-line').get_attribute('d').count('M')==3
        click('下一处',d);assert_index(3)
        click('下一处',d);assert_index(5)
        s=d.locator('.rp-scrub')
        s.focus();key('Home');assert_index(1)
        key('ArrowRight');assert_index(2)
        key('i')
        for _ in range(3):key('ArrowRight')
        key('o');assert_index(5)
        expect(d.locator('.rp-duration')).to_contain_text('0.114 s')
        expect(d.locator('.rp-duration')).to_contain_text('4 帧')
        expect(d.locator('tbody tr').first.locator('td').nth(2)).to_have_text('+180.00°')
        expect(d.locator('tbody tr')).to_have_count(6)
        click('跳至 J0 最小值',d);assert_index(2)
        click('跳至 J0 最大值',d);assert_index(5)
        click('放大选段',d)
        expect(s).to_have_attribute('aria-valuemin','2')
        expect(s).to_have_attribute('aria-valuemax','5')
        assert_index(2)
        s.focus();key('End');assert_index(5)
        key('ArrowRight');assert_index(5)
        key('Home');assert_index(2)
        key('ArrowLeft');assert_index(2)
        click('查看整段',d)
        checked('实际 .relay 导入、分段与相对长间隔独立提示、曲线断开、端点差值和极值定位')
        for w,h in [(1440,900),(1280,720),(1024,720),(855,640),(768,530),(640,760),(570,710),(511,768),(390,844),(320,568)]:
            width(w,h)
            if w in (1440,390,320):grab('dark-'+str(w))
        checked('深色玻璃面板与 320 至 1440 宽窗口')
        width(1280,800)
        with p.expect_download(timeout=15000) as message: click('导出选段 CSV',d)
        segment=base/(engine+'-section.csv')
        message.value.save_as(segment)
        with segment.open('r',encoding='utf-8-sig',newline='') as f:rows=list(csv.reader(f))
        assert rows[0]==['time_s']+['J'+str(i)+'_deg' for i in range(6)]
        assert len(rows)==5 and all(len(row)==7 for row in rows)
        assert [float(row[0]) for row in rows[1:]]==[0,.003,.012,.114]
        assert rows[3][1]=='27.123'
        checked('选段 CSV 实际下载与七列内容校验')
        click('循环回放',d)
        click('三维回放',d)
        expect(d).to_have_count(0)
        p.wait_for_timeout(495)
        expect(button(tr,'暂停回放')).to_be_visible()
        assert .006<=float(tr.locator('input').input_value())<=.12
        click('循环回放',tr)
        expect(button(tr,'播放选段')).to_be_visible()
        seek_value(.12)
        checked('三维选段回放、循环开关及 B 点停止')
        click('项目与存档')
        after=project_download('after')
        assert after['clips']==project['clips']
        key('Escape')
        with p.expect_download() as message:click('导出 CSV')
        original=base/(engine+'-original.csv')
        message.value.save_as(original)
        assert len(original.read_text('utf-8-sig').splitlines())==9
        checked('原始 .relay 字段与精度完整，整段 CSV 仍导出全部样本')
        p.locator('.replay .clip').filter(has_text='毫秒边界').click()
        click('区间复核',tr);assert_index(1)
        expect(button(d,'导出选段 CSV')).to_be_disabled()
        expect(d.locator('[role=alert]')).to_contain_text('重合')
        click('下一帧',d);assert_index(2)
        click('设为起点 A',d)
        expect(button(d,'导出选段 CSV')).to_be_enabled()
        key('Escape')
        checked('毫秒碰撞阻止无效选段导出')
        p.get_by_label('选择录制文件',exact=True).set_input_files(segment)
        expect(p.locator('.replay .clip.chosen')).to_contain_text(engine+'-section')
        click('区间复核',tr);assert_index(1)
        expect(button(d,'恢复整段')).to_be_disabled()
        expect(button(d,'循环回放')).to_have_attribute('aria-pressed','false')
        expect(d.locator('.rp-duration')).to_contain_text('4 帧')
        expect(d.locator('.rp-duration')).to_contain_text('0.114 s')
        s.focus();key('End');assert_index(4)
        expect(button(d,'下一帧')).to_be_disabled()
        key('Escape')
        checked('选段重导入、切片复位、首尾边界')
        assert not errors,errors
        checked('errors',errors)
    except Exception:
        grab('fail')
        print('dialog',d.inner_text(timeout=500)[:620] if d.count() else 'none',flush=True)
        traceback.print_exc()
        raise
    finally:
        (base/(engine+'-verify.json')).write_text(json.dumps(out,indent=2,ensure_ascii=False),encoding='utf8')
        browser.close()
if __name__=='__main__':
 parser=argparse.ArgumentParser(description=__doc__)
 parser.add_argument('--engine',choices=['webkit','edge'],required=True)
 parser.add_argument('--page',type=Path,required=True)
 parser.add_argument('--out',type=Path,required=True)
 args=parser.parse_args()
 html=args.page.resolve()
 args.out.mkdir(parents=True,exist_ok=True)
 base=args.out.resolve()
 verify(args.engine)
