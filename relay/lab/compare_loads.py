"""验收离线对照页，使用实发样例和合成输入，不读取浏览器用户资料。"""
import csv,io,json,sys,hashlib,time
from pathlib import Path
import numpy as np
from playwright.sync_api import sync_playwright,expect
folder=Path(sys.argv[1]).resolve()
target=Path(sys.argv[2]).resolve()
engine=sys.argv[3] if len(sys.argv)>3 else 'webkit'
source=folder/'六轴负载对照.html'
out=target/('compare-'+engine)
out.mkdir(exist_ok=True,parents=True)
def sha(x):return hashlib.sha256(x.read_bytes()).hexdigest()
status=dict(engine=engine,ok=False,sha256=sha(source),errors=[],external=[],checks=[])
def case(v):status['checks'].append(v);print(v,flush=True)
def read(b):return np.genfromtxt(io.StringIO(b.decode('utf-8-sig')),skip_header=1,delimiter=',')
def file(name,b):return dict(name=name,mimeType='text/csv' if name.endswith('csv') else 'application/json',buffer=b)
with sync_playwright() as pw:
    browser=pw.webkit.launch() if engine=='webkit' else pw.chromium.launch(channel='msedge',args=['--no-first-run','--disable-background-networking'])
    ctx=browser.new_context(viewport={'width':1376,'height':910},locale='zh-CN',accept_downloads=True)
    ctx.set_offline(True)
    page=ctx.new_page()
    page.set_default_timeout(12000)
    page.on('pageerror',lambda e:status['errors'].append(str(e)))
    page.on('request',lambda r:status['external'].append(r.url[:160]) if r.url.startswith(('http:','https:','ws:','wss:')) else None)
    el=page.locator
    def hit(key):el('#'+key).click()
    def setval(key,value):
        el('#'+key).evaluate("(q,v)=>{q.value=v;q.dispatchEvent(new Event('input',{bubbles:true}))}",value)
    def load(key,value):
        with page.expect_file_chooser() as choose:hit(key)
        choose.value.set_files(value)
        page.wait_for_timeout(140)
    def number(key):return float(el('#'+key).inner_text().replace('−','-').strip())
    def match(a,b,eps=.00051):
        assert abs(a-b)<eps,(a,b)
    def output():
        with page.expect_download(timeout=18000) as d:hit('export')
        raw=d.value.path().read_bytes()
        assert raw.splitlines()[0].startswith(b'time_s,mode,A_payload_g,B_payload_g,')
        return read(raw)
    def frame(i):return el('#matrix button').nth(i)
    def stage(i):el('#waypoints button').nth(i).click()
    try:
        page.goto(source.as_uri())
        expect(el('#vb')).to_have_text('−10.648')
        page.wait_for_timeout(250)
        match(number('delta'),-1.6406743)
        page.screenshot(path=out/'compare.png',full_page=True)
        y=output()
        x=read((folder/'04-负载参考结果.csv').read_bytes())
        assert y.shape==(2351,30) and x.shape==(2351,59)
        assert np.array_equal(x[:,:2],y[:,:2])
        maximum=float(np.max(np.abs(x[:,10::9]-y[:,8::4])))
        assert maximum<1.0001e-6
        assert np.max(np.abs(y[:,8::4]-y[:,7::4]-y[:,9::4]))<1.001e-6
        status.update(rows=len(y),max_delta=maximum)
        case('2,351 帧 · 6 轴输出和差值对齐参考 CSV')
        for j in range(6):
            frame(j).click()
            assert el('#title').inner_text().startswith('J'+str(j))
            hit('peak')
            match(abs(number('vb')),np.max(np.abs(x[:,10+j*9])))
        for j,b in enumerate([.606846,-10.647572,.292820,1.200527,-.076102]):
            stage(j);match(number('vb'),b)
        stage(3);hit('stat');match(number('vb'),0)
        hit('dyn');match(number('vb'),1.200527)
        el('#time').press('ArrowLeft')
        assert el('#time').input_value()=='13810'
        hit('play');page.wait_for_timeout(360);hit('play')
        assert int(el('#time').input_value())>13810
        stage(1);setval('mass',0);match(number('delta'),0)
        setval('mass',500);match(number('delta'),-3.28135)
        el('summary').click()
        expect(el('#diff')).to_contain_text('500 g')
        case('关键姿态、静态、峰值定位、方向键、播放、外载试调')
        cfg=json.loads((folder/'02-偏心载荷250g.json').read_bytes())
        cfg['settings']['grams']={'0':130.1}
        cfg['settings']['dynamic']=False
        load('read0',file('自定义 A.json',json.dumps(cfg).encode()))
        expect(el('#name0')).to_contain_text('自定义 A.json')
        expect(el('#diff')).to_contain_text('130.10 g')
        expect(el('#feedback')).to_contain_text('共用')
        load('read1',file('B 重复.json',json.dumps(cfg).encode()))
        match(number('delta'),0)
        load('read1',file('不完整.json',b'{"settings":false}'))
        expect(el('#feedback')).to_contain_text('未载入')
        expect(el('#name1')).to_contain_text('B 重复.json')
        load('open',str(folder/'04-负载参考结果.csv'))
        expect(el('#feedback')).to_contain_text('未载入')
        match(number('delta'),0)
        head='time_s,J0_deg,J1_deg,J2_deg,J3_deg,J4_deg,J5_deg\n'
        load('open',file('时间不均匀.csv',(head+'0,0,0,0,0,0,0\n0.01,0,0,0,0,0,0\n1.007,0,0,0,0,0,0').encode()))
        expect(el('#source')).to_contain_text('时间不均匀.csv')
        el('#time').press('ArrowRight')
        assert el('#time').input_value()=='10'
        setval('time',900)
        assert el('#time').input_value()=='1007'
        expect(el('#status')).to_contain_text('仅重力')
        case('A 与 B 参数、任意间隔动作、无效文件隔离')
        hit('reset')
        long=head+''.join(f'{i/100:.3f},0,20,0,5,0,10\n' for i in range(12001))
        load('open',file('长片段.csv',long.encode()))
        expect(el('#source')).to_contain_text('长片段.csv')
        assert el('#time').get_attribute('max')=='120000'
        setval('mass',125);hit('peak')
        assert output().shape==(12001,30)
        hit('reset')
        match(number('vb'),-10.647572)
        case('12,001 帧上限、重算与全表导出、恢复示例')
        for w,h in [(320,640),(390,844),(800,600),(935,740),(1280,720),(1440,900)]:
            page.set_viewport_size(dict(width=w,height=h))
            page.emulate_media(color_scheme='dark' if w in (320,800,1440) else 'light')
            page.wait_for_timeout(140)
            stat=page.evaluate("()=>[document.body.scrollWidth,document.querySelector('canvas').width,Array.from(document.querySelectorAll('#matrix button,.readout')).every(el=>el.scrollWidth<=el.clientWidth+1)]")
            assert stat[0]<=w and stat[1]>150 and stat[2],(w,stat)
            if w in (390,1440):page.screenshot(path=out/f'w{w}.png',full_page=True)
        assert not status['errors'] and not status['external']
        case('明暗主题与六档窗口，零页面异常和外部请求')
        status['ok']=True
    finally:
        (out/'comparison.json').write_text(json.dumps(status,ensure_ascii=False,indent=2),encoding='utf8')
        ctx.close();browser.close()
