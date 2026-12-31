"""Relay 采集诊断实页回归。临时浏览器、合成传感器、仅本机页面，可传入另一环境导出的示例作交叉验证。"""
import argparse
from contextlib import nullcontext
from hashlib import sha256
import json
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from webperf22 import browser_for, server

VERSION=json.loads((Path(__file__).resolve().parents[1]/'project/app/package.json').read_text(encoding='utf8'))['version']
INIT=r"""
(()=>{
  const r=window.__readTest={pad:0,requests:0,opened:0,closed:0,cancelled:0,worker:0,replies:[],terminated:0,blocked:false}
  Object.defineProperty(navigator,'getGamepads',{value:()=>{r.pad++;return []}})
  Object.defineProperty(navigator,'serial',{value:{
    requestPort:async()=>{
      r.requests++
      return {
        async open(opts){
          r.opened++
          r.opts=opts
          this.readable=new ReadableStream({
            start(c){
              const enc=new TextEncoder()
              for(const s of ['time_ms,seq,labOfficeT[C],secretH[%]\r','\n390000,17,21.2,45\r\n390020,18,21.5',
              ',45.2\r\n390040,19,21.6,45.3\r\n','390060,22,21.7,45.6\r\n'])c.enqueue(enc.encode(s))
            },cancel(){r.cancelled++}
          })
        },async close(){r.closed++}
      }
    }
  }})
  Object.defineProperty(navigator,'mediaDevices',{value:undefined})
  const Local=window.Worker
  if(Local)window.Worker=new Proxy(Local,{construct(cls,args){
    if(r.blocked)throw Error('Worker disabled for test')
    const result=new cls(...args)
    r.worker++
    result.addEventListener('message',e=>r.replies.push(e.data.kind))
    const end=result.terminate.bind(result)
    result.terminate=()=>{r.terminated++;end()}
    return result
  }})
})()
"""
def button(scope,name):
    return scope.get_by_role('button',name=name,exact=True)

def attach(dlg,data,name='采集.relayio'):
    dlg.locator('input[type=file]').set_input_files(dict(name=name,mimeType='application/json',buffer=data))

def export_snapshot(page,dlg,path):
    button(dlg,'导出快照').click()
    expect(dlg.locator('.dg-preview')).to_be_visible()
    with page.expect_download(timeout=12000) as item:
        button(dlg,'确认导出').click()
    assert item.value.suggested_filename.endswith('.relayio')
    item.value.save_as(str(path))
    content=path.read_bytes()
    assert json.loads(content)['format']=='relayio'
    return content

def geometry(p,dlg,width,height):
    p.set_viewport_size({'width':width,'height':height})
    p.wait_for_timeout(120)
    boxes=dlg.evaluate("""el=>[el,...el.querySelectorAll('.sheet-scroll,.dg-work,.dg-curve,.dg-select,.sheet-head,.dg-history')]
        .filter(node=>node.clientWidth>0).map(node=>[node.className,node.scrollWidth,node.clientWidth])""")
    assert all(scroll<=client+1 for _,scroll,client in boxes),boxes
    return boxes

def check(browser,url,dest,origin=None,incoming=None,serial=True):
    errors=[]
    ctx=browser.new_context(viewport={'width':1366,'height':768},locale='zh-CN',accept_downloads=True)
    ctx.add_init_script(script=INIT)
    def route(r):
        name=r.request.url
        if name.startswith(('https:','http:')) and not (origin and name.startswith(origin)):
            if not name.endswith('/favicon.ico'):errors.append('unexpected network')
            return r.abort()
        r.continue_()
    ctx.route('**/*',route)
    if not origin:ctx.set_offline(True)
    p=ctx.new_page()
    p.set_default_timeout(8500)
    p.on('pageerror',lambda e:errors.append(str(e)[:200]))
    p.on('response',lambda r:errors.append(str(r.status)+' '+urlsplit(r.url).path[-42:]) if r.status>=400 else None)
    p.goto(url+'#diagnostics',wait_until='domcontentloaded')
    dlg=p.locator('.io-diagnostics')
    try:
        expect(p.locator('.status .version')).to_have_text('v'+VERSION,timeout=25000)
        expect(dlg.locator('.dg-history button')).to_have_count(5)
        expect(dlg.locator('.dg-stats dd')).to_have_text(['195','6','100 ms','102 ms','1 ms'])
        info={'version':VERSION,'file':not bool(origin),'sample':[195,6,100,102,1],'windows':[]}
        for w,h in [(1366,768),(900,630),(390,810),(320,600)]:
            geometry(p,dlg,w,h)
            info['windows'].append([w,h])
            if w in (1366,390):p.screenshot(path=str(dest/f'panel-{w}.jpg'),quality=92)
        geometry(p,dlg,1280,800)
        expect(dlg.locator('.dg-selection b')).to_have_text('行号 45')
        button(dlg,'下一处异常').click()
        expect(dlg.locator('.dg-selection b')).to_have_text('行号 80')
        button(dlg,'上一处异常').click()
        button(dlg,'上一处异常').click()
        expect(dlg.locator('.dg-selection b')).to_have_text('行号 173')
        dlg.locator('[data-line="148"]').click()
        expect(dlg.locator('.dg-read dd').first).to_have_text('-35 ms')
        dlg.locator('.dg-curve input').press('ArrowRight')
        expect(dlg.locator('.dg-selection b')).to_have_text('行号 149')
        dlg.locator('.dg-curve input').press('Home')
        expect(dlg.locator('.dg-selection b')).to_have_text('行号 2')
        dlg.locator('.dg-track').click(position={'x':20,'y':28})
        expect(dlg.locator('.dg-selection b')).not_to_have_text('行号 2')
        dlg.get_by_label('采集诊断通道').select_option('1')
        expect(dlg.locator('.dg-curve header>div').first).to_contain_text('%')
        dlg.locator('.dg-more summary').click()
        expect(dlg.locator('.dg-more')).to_contain_text('无法得出单向延迟')
        expect(dlg.locator('.dg-more dl')).to_contain_text('11 / 0')
        dlg.locator('[data-line="114"]').click()
        payload=export_snapshot(p,dlg,dest/'example.relayio')
        expect(dlg.locator('.dg-selection b')).to_have_text('行号 114')
        assert '温度'.encode() not in payload and b'"name"' not in payload
        assert len(json.loads(payload)['channels'])==3
        info.update(exampleBytes=len(payload),sha256=sha256(payload).hexdigest())
        compare=incoming.read_bytes() if incoming else payload
        assert payload==compare
        attach(dlg,compare)
        expect(dlg.locator('.dg-preview')).to_contain_text('585 个样本')
        p.keyboard.press('Escape')
        expect(dlg.locator('.dg-selection b')).to_have_text('行号 114')
        source=dlg.get_by_label('采集诊断来源')
        expect(source.locator('option[value^=saved-]')).to_have_count(0)
        attach(dlg,compare)
        button(dlg,'确认加入').click()
        expect(source).to_have_value('saved-1')
        expect(dlg.locator('.dg-history button')).to_have_count(5)
        assert export_snapshot(p,dlg,dest/'again.relayio')==compare
        for invalid in [b'{}',b'\xff\xfe',b'{"format":"relayio","format":"relayio"}',payload[:-1],payload.replace(b'"version":1',b'"path":"private","version":1')]:
            attach(dlg,invalid)
            expect(dlg.locator('[role=alert]')).to_be_visible()
            expect(source).to_have_value('saved-1')
        attach(dlg,payload,'wrong.csv')
        expect(dlg.locator('[role=alert]')).to_contain_text('.relayio')
        info['rejected']=6
        p.evaluate('window.__readTest.blocked=true')
        attach(dlg,payload)
        button(dlg,'取消').click()
        expect(source.locator('option[value^=saved-]')).to_have_count(1)
        p.evaluate('window.__readTest.blocked=false')
        # 同一份磁盘文件重复打开与取消，不能让 WebKit 关闭整个原生 dialog。
        for _ in range(4):
            dlg.locator('input[type=file]').set_input_files(str((dest/'example.relayio').resolve()))
            expect(dlg.locator('.dg-preview')).to_be_visible()
            p.keyboard.press('Escape')
            expect(dlg).to_be_visible()
            expect(button(dlg,'导入快照')).to_be_focused()
        expect(source.locator('option[value^=saved-]')).to_have_count(1)
        info['repeatCancel']=4
        button(dlg,'关闭采集诊断').click()
        expect(dlg).to_have_count(0)
        p.locator('.source-launch').click()
        expect(p.get_by_label('诊断来源',exact=True)).to_have_value('saved-1')
        p.locator('.io-center .diagnose-launch').click()
        expect(source).to_have_value('saved-1')
        p.keyboard.press('Escape')
        expect(dlg).to_have_count(0)
        state=p.evaluate('window.__readTest')
        assert state['requests']==0 and state['opened']==0 and state['pad']==0,state
        assert state['terminated']==state['worker'],state
        info['ioBeforeAction']=state
        if serial:
            # 源码入口先跳转到预构建页面。只在最终页面改哈希并刷新，避免在重定向中途重载。
            p.evaluate("history.replaceState(null,'','#controller-demo')")
            p.reload(wait_until='domcontentloaded',timeout=30000)
            wire=p.locator('.wire-panel')
            button(wire,'串口接收').click()
            button(wire,'选择串口').click()
            prompt=wire.locator('.wire-check input')
            if prompt.count():prompt.check()
            button(wire,'开始接收').click()
            expect(wire.locator('.wire-metrics dd').first).to_have_text('4')
            receive=wire.locator('.receive')
            expect(receive).to_have_attribute('data-clock','browser')
            expect(receive).to_have_attribute('data-blocks','4')
            receive.locator('summary').click()
            expect(receive).to_contain_text('浏览器计时')
            p.evaluate("window.dispatchEvent(new Event('blur'))")
            p.wait_for_function('window.__readTest.closed===1')
            state=p.evaluate('window.__readTest')
            assert [state[k] for k in ['requests','opened','closed','cancelled']]==[1,1,1,1],state
            info['mockSerial']=state
            button(wire,'加入设备中心').click()
            wire.locator('.diagnose-launch').click()
            expect(dlg.locator('.dg-stats dd').first).to_have_text('4')
            expect(dlg.locator('.dg-history button')).to_have_count(1)
            raw=export_snapshot(p,dlg,dest/'serial.relayio')
            assert all(s not in raw for s in [b'secretH',b'labOfficeT',b'390000'])
            q=json.loads(raw)
            assert q['channels'][0]['points'][0]==[0,21.2,2,0,17,0]
            assert q['channels'][0]['points'][3][0:5]==[60,21.7,5,1,22]
            button(dlg,'关闭采集诊断').click()
            expect(p.locator('.input-lab')).to_be_visible()
            expect(wire.locator('.diagnose-launch')).to_be_focused()
        assert not errors,errors
        return info
    except Exception:
        try:
            p.screenshot(path=str(dest/'failed.jpg'),quality=90,timeout=4000)
            print('errors',errors[:4],p.locator('.io-diagnostics .dg-error').all_inner_texts())
        except Exception:
            print('errors',errors[:4])
        raise
    finally:
        ctx.close()

def run():
    ap=argparse.ArgumentParser()
    ap.add_argument('page',type=Path,help='含 relay/ 的站点目录或离线 HTML 文件')
    ap.add_argument('dest',type=Path)
    ap.add_argument('--engine',choices=('edge','cpu','webkit'),default='edge')
    ap.add_argument('--example',type=Path,help='上一环境导出的内置 example.relayio')
    ap.add_argument('--skip-port',action='store_true')
    args=ap.parse_args()
    args.dest.mkdir(parents=True,exist_ok=False)
    base=server(args.page) if args.page.is_dir() else nullcontext(None)
    with base as origin, sync_playwright() as pw:
        url=origin+'relay/' if origin else args.page.resolve().as_uri()
        web=browser_for(pw,args.engine)
        try:
            result=check(web,url,args.dest,origin,args.example,not args.skip_port)
            result.update(engine=args.engine,browser=web.version)
            (args.dest/'results.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
            print(args.engine,result['sha256'],result['ioBeforeAction']['replies'],result['windows'])
        finally:web.close()

if __name__=='__main__':run()
