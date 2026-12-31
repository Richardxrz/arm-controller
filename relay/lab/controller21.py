"""Relay 0.21.0 控制器观察页。使用内存字节流，不枚举或打开真实串口。"""
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import sys,argparse,json,csv,hashlib
mock=r"""
(()=>{
 const fake=window.privatePort={choices:0,opens:0,closes:0,cancels:0,denied:false,closed:false,stream:null,last:null,slow:false};
 const port={
  get writable(){throw Error('不应尝试写入端口')},
  async open(config){
    fake.opens++;fake.last=config;
    if(fake.slow)await new Promise(done=>{fake.continueOpening=done});
    fake.closed=false;
    this.readable=new ReadableStream({
      start(s){fake.stream=s},cancel(){fake.cancels++;fake.stream=null}
    });
  },
  async close(){
    if(this.readable.locked)throw Error('读取锁未释放')
    fake.closed=true;fake.closes++;fake.stream=null
  }
 };
 fake.send=text=>fake.stream.enqueue(new TextEncoder().encode(text))
 const provider={async requestPort(){fake.choices++;if(fake.denied)throw new DOMException('no','NotFoundError');return port}};
 Object.defineProperty(navigator,'serial',{configurable:true,value:provider})
 Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>{throw Error('此测试不需要手柄')}})
})();
"""
def run(engine,source,out):
    checks=[];errors=[];layouts=[]
    def ok(name):
        checks.append(name)
        print(engine,name,flush=True)
    with sync_playwright() as pw:
        browser=pw.webkit.launch() if engine=='webkit' else pw.chromium.launch(channel='msedge')
        ctx=browser.new_context(offline=True,locale='zh-CN',color_scheme='light',reduced_motion='reduce',accept_downloads=True,viewport={'width':1440,'height':900})
        ctx.add_init_script(mock)
        p=ctx.new_page()
        p.set_default_timeout(16000)
        p.on('pageerror',lambda e:errors.append(str(e)[:200]))
        p.on('request',lambda r:errors.append('network') if r.url.startswith(('http:','https:','ws:','wss:')) else None)
        lab=p.locator('.input-lab[open]')
        panel=p.locator('.wire-panel')
        def btn(text,root=None):return (root or p).get_by_role('button',name=text,exact=True)
        def click(text,root=None):btn(text,root).click()
        def menu(text):click(text,lab)
        def hit(text):click(text,panel)
        def capture(key):
            p.wait_for_timeout(240)
            p.screenshot(path=out/(engine+'-'+key+'.jpg'),quality=94)
        def size(w,h):
            p.set_viewport_size({'width':w,'height':h})
            p.wait_for_timeout(170)
            issue=p.evaluate("""()=>{
              const elements=document.querySelectorAll('.input-lab,.input-switch,.lab-scroll:not([hidden]),.wire-panel,.wire-head,.wire-buttons,.wire-form,.wire-port,.wire-cursor,.wire-graph,.wire-graph-head,.wire-metrics,.wire-start,.wire-events')
              return [...elements].filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+2).map(e=>[e.className,e.scrollWidth-e.clientWidth])
            }""")
            assert not issue,(w,h,issue)
            layouts.append([w,h])
        def go():
            p.keyboard.press('Control+k')
            search=p.get_by_role('combobox',name='搜索命令')
            search.fill('自定义控制器');p.keyboard.press('Enter')
            expect(panel).to_be_visible()
        def opens():
            return p.evaluate('[privatePort.choices,privatePort.opens,privatePort.closes]')
        def pick():
            hit('串口接收')
            hit('选择串口')
            expect(panel).to_contain_text('已授权选择')
            if panel.get_by_role('checkbox').count():expect(btn('开始接收',panel)).to_be_disabled()
            else:expect(btn('开始接收',panel)).to_be_enabled()
        def send(value):p.evaluate('s=>privatePort.send(s)',value)
        def until(js):p.wait_for_function(js,timeout=9500)
        try:
            p.goto(source.as_uri())
            expect(p.locator('.version')).to_have_text('v0.21.0')
            assert p.evaluate("!!window.privatePort&&!!navigator.serial")
            click('设备中心');click('输入观察')
            menu('自定义控制器')
            expect(panel).to_be_visible()
            capture('welcome')
            size(320,640);size(768,800);size(1440,900)
            assert opens()==[0,0,0]
            hit('查看示例')
            expect(panel.locator('.wire-metrics dd').first).to_have_text('120')
            expect(panel).to_contain_text('未连接设备')
            capture('sample')
            panel.locator('.wire-disclose').click()
            expect(panel.locator('.wire-event-body')).to_contain_text('长间隔')
            panel.get_by_role('button',name='定位第 59 行',exact=True).click()
            expect(panel.locator('.wire-cue')).to_contain_text('长间隔')
            capture('event')
            hit('上一条读数')
            panel.get_by_label('观察通道').select_option('1')
            expect(panel.locator('.wire-reading')).to_contain_text('%')
            for w,h in [(320,700),(390,790),(560,700),(740,520),(1024,680),(1366,768),(1440,900)]:
                size(w,h)
                if w==390:capture('narrow')
            assert opens()==[0,0,0]
            ok('演示、异常定位、逐行、切换通道和多种尺寸，未调用串口')
            with p.expect_download(timeout=20000) as info:hit('导出控制器 CSV')
            demo=out/(engine+'-demo.csv')
            info.value.save_as(demo)
            with demo.open(encoding='utf8') as f:rows=list(csv.reader(f))
            assert len(rows)==481 and all(row[1]=='controller-demo' for row in rows[1:])
            hit('在日志中查看')
            expect(lab.locator('.log-domain')).to_contain_text('controller-demo')
            menu('自定义控制器')
            expect(panel.locator('.wire-metrics dd').first).to_have_text('120')
            hit('粘贴数据')
            area=panel.get_by_label('控制器原始文本')
            area.fill('time_us,temperature[C],humidity[%]\n1700000000123456,22.0210,46\n1700000000123470,24.11,46.3\n1700000000123480,25,46.2')
            capture('paste');size(320,640);size(1440,900)
            hit('检查数据')
            expect(panel.locator('.wire-metrics dd').first).to_have_text('3')
            hit('粘贴数据')
            area.fill('1,20,30')
            expect(btn('检查数据',panel)).to_be_disabled()
            panel.get_by_role('checkbox').check()
            hit('检查数据')
            expect(panel.get_by_role('alert')).to_be_visible()
            hit('返回')
            expect(panel.locator('.wire-metrics dd').first).to_have_text('3')
            hit('在日志中查看')
            expect(lab.locator('.log-domain')).to_contain_text('controller-text')
            menu('自定义控制器')
            hit('清空记录');hit('确认清空')
            assert opens()==[0,0,0]
            ok('示例 CSV 校验、微秒值、覆盖确认、失败保留、转到日志和返回')
            hit('串口接收');capture('setup')
            for w,h in [(320,680),(390,750),(768,560),(1440,900)]:size(w,h)
            assert opens()==[0,0,0]
            p.evaluate('privatePort.denied=true')
            hit('选择串口')
            expect(panel.get_by_role('alert')).to_contain_text('未选择')
            assert opens()==[1,0,0]
            p.evaluate('privatePort.denied=false')
            hit('选择串口')
            expect(btn('开始接收',panel)).to_be_enabled()
            assert opens()==[2,0,0]
            panel.get_by_label('波特率').select_option('57600')
            hit('开始接收')
            until('privatePort.stream!==null')
            assert opens()==[2,1,0]
            assert p.evaluate('privatePort.last')==dict(baudRate=57600,dataBits=8,stopBits=1,parity='none',flowControl='none',bufferSize=65536)
            send('time_ms,seq,temp[C],hum[%]\r')
            send('\n0,0,21.3,55\n20,1,21.')
            send('5,56\n40,3,21.6,60\n60,4,=2,70\n80,5,23.5,73\n90,6,24')
            expect(panel.locator('.wire-metrics dd').first).to_have_text('4')
            capture('live')
            p.evaluate('window.dispatchEvent(new Event("blur"))')
            until('privatePort.closes===1&&privatePort.cancels===1')
            expect(panel).to_contain_text('不在前台')
            expect(panel.locator('.wire-metrics dd').nth(2)).to_have_text('2')
            with p.expect_download(timeout=20000) as info:hit('导出控制器 CSV')
            stream=out/(engine+'-stream.csv')
            info.value.save_as(stream)
            with stream.open(encoding='utf8') as f:rows=list(csv.reader(f))
            assert len(rows)==13 and rows[5]==['20.000','controller-port','temp','21.5','C'] and rows[-1]==['80.000','controller-port','hum','73','%'],rows
            ok('选定前不打开、拒绝访问、半行、坏行、失焦释放与逐条导出')
            pick()
            panel.get_by_role('checkbox').check()
            hit('开始接收')
            until('privatePort.opens===2&&privatePort.stream!==null')
            send('time_ms,t\n0,5\n1,8\n')
            expect(panel.locator('.wire-metrics dd').first).to_have_text('2')
            menu('数据日志')
            until('privatePort.closes===2')
            menu('自定义控制器')
            expect(panel.locator('.wire-metrics dd').first).to_have_text('2')
            p.keyboard.press('Escape')
            expect(lab).to_have_count(0)
            go()
            expect(panel.locator('.wire-metrics')).to_have_count(0)
            pick()
            p.evaluate('privatePort.slow=true')
            hit('开始接收')
            until('!!privatePort.continueOpening')
            p.keyboard.press('Escape')
            expect(lab).to_have_count(0)
            p.evaluate('privatePort.continueOpening()')
            until('privatePort.closes===3')
            p.evaluate('privatePort.slow=false')
            go()
            pick()
            panel.get_by_label('手动指定控制器表头').fill('time_s,humidity[%]')
            hit('开始接收')
            until('privatePort.opens===4&&privatePort.stream!==null')
            send('1,44\n2,46\n3,45\n')
            expect(panel.locator('.wire-metrics dd').first).to_have_text('3')
            p.evaluate('privatePort.stream.error(new DOMException("stop","NetworkError"))')
            until('privatePort.closes===4')
            expect(panel.get_by_role('alert')).to_be_visible()
            expect(panel.locator('.wire-metrics dd').first).to_have_text('3')
            ok('切换页签停止、关闭整个面板清空、迟到授权结果、手动列和断开停止')
            p.keyboard.press('Escape')
            expect(lab).to_have_count(0)
            p.evaluate("Object.defineProperty(navigator,'serial',{value:undefined,configurable:true})")
            go()
            hit('串口接收')
            expect(btn('选择串口',panel)).to_be_disabled()
            expect(panel).to_contain_text('当前环境无法选择串口')
            hit('返回')
            hit('查看示例')
            p.evaluate("document.documentElement.dataset.theme='dark'; document.querySelector('.application').dataset.theme='dark'")
            size(600,740);capture('small')
            assert p.evaluate('privatePort.closes===4&&privatePort.opens===4')
            assert not errors,errors
            ok('无串口接口时保留演示和粘贴入口，无外部请求')
            report={'pageSha256':hashlib.sha256(source.read_bytes()).hexdigest(),'checks':checks,'layout':layouts,'opens':opens(),'errors':errors}
            (out/(engine+'-controller.json')).write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
        except:
            capture('error')
            print('state',p.locator('.wire-panel').count(),p.locator('.wire-panel').inner_text()[:250] if p.locator('.wire-panel').count() else '',flush=True)
            raise
        finally:browser.close()
if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--engine',choices=['edge','webkit'],default='edge')
    parser.add_argument('--page',type=Path,required=True)
    parser.add_argument('--out',type=Path,required=True)
    args=parser.parse_args()
    args.out.mkdir(parents=True,exist_ok=True)
    run(args.engine,args.page.resolve(),args.out.resolve())
