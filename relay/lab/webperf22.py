"""网页冷启动、复访和交互对照。只用本地站点、空手柄与合成数据。"""
import argparse
import functools
import gzip
import json
import mimetypes
import threading
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import sync_playwright

PREFIX='/arm-controller/'
PROBE=Path(__file__).with_name('webprobe22.js').read_text(encoding='utf8')

@contextmanager
def server(docs):
    docs=Path(docs).resolve()
    assert (docs/'relay/index.html').is_file()
    @functools.lru_cache(128)
    def payload(path):
        mime={'.js':'text/javascript','.css':'text/css','.bin':'application/octet-stream',
              '.woff2':'font/woff2'}.get(path.suffix) or mimetypes.guess_type(path.name)[0] or 'application/octet-stream'
        data=path.read_bytes()
        zipped=path.suffix in {'.html','.css','.js','.svg','.json'}
        return (mime, gzip.compress(data,compresslevel=6,mtime=0) if zipped else data,zipped)
    for path in (docs/'relay').rglob('*'):
        if path.is_file():payload(path)
    class Handler(BaseHTTPRequestHandler):
        protocol_version='HTTP/1.1'
        def log_message(self,*a):pass
        def handle(self):
            try:super().handle()
            except (ConnectionResetError,ConnectionAbortedError,BrokenPipeError):pass
        def do_GET(self):
            name=unquote(urlsplit(self.path).path)
            if name=='/favicon.ico':
                self.send_response(204)
                self.end_headers()
                return
            if not name.startswith(PREFIX):return self.send_error(404)
            path=(docs/name[len(PREFIX):]).resolve()
            if path.is_dir():path=path/'index.html'
            if not path.is_relative_to(docs) or not path.is_file():return self.send_error(404)
            mime,data,zipped=payload(path)
            self.send_response(200)
            self.send_header('Content-Type',mime)
            self.send_header('Cache-Control','public,max-age=600')
            if zipped:self.send_header('Content-Encoding','gzip')
            self.send_header('Content-Length',str(len(data)))
            self.end_headers()
            try:self.wfile.write(data)
            except OSError:pass
    srv=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    thread=threading.Thread(target=srv.serve_forever,daemon=True)
    thread.start()
    try:yield 'http://127.0.0.1:'+str(srv.server_port)+PREFIX
    finally:srv.shutdown();srv.server_close();thread.join()

def browser_for(pw,engine):
    if engine=='webkit':return pw.webkit.launch()
    args=['--no-first-run','--disable-background-networking']
    if engine=='cpu':args+=['--disable-webgl']
    return pw.chromium.launch(channel='msedge',args=args)

def run(browser,url,opt,shot=False):
    ctx=browser.new_context(viewport={'width':1440,'height':900},device_scale_factor=opt.dpr,locale='zh-CN')
    ctx.add_init_script(script=PROBE)
    page=ctx.new_page()
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)[:250]))
    page.on('response',lambda res: errors.append(f'{res.status} '+res.url.split('/')[-1]) if res.status>=400 else None)
    if opt.slow:
        ctx.new_cdp_session(page).send('Emulation.setCPUThrottlingRate',{'rate':opt.slow})
    if opt.network:
        session=ctx.new_cdp_session(page)
        session.send('Network.enable')
        session.send('Network.emulateNetworkConditions',{'offline':False,'latency':40,'downloadThroughput':2500000,'uploadThroughput':1250000})
    def open_home():
        page.goto(url,wait_until='domcontentloaded')
        page.wait_for_function('window.__webProbe?.first > 0',timeout=25000)
        page.wait_for_timeout(900)
        return page.evaluate('__webProbe.initial()')
    def start():page.evaluate('__webProbe.start()')
    def end():return page.evaluate('__webProbe.summary()')
    res={'cold':open_home()}
    page.goto('about:blank')
    res['warm']=open_home()
    if not opt.load_only:
        if shot:page.screenshot(path=str(opt.report.with_suffix('.jpg')),quality=83)
        page.wait_for_timeout(350)
        start()
        page.wait_for_timeout(opt.duration)
        res['idle']=end()
        box=page.locator('.viewport canvas').first.bounding_box()
        x,y=box['x']+box['width']*.48,box['y']+box['height']*.52
        dx=min(145,box['width']*.25)
        page.mouse.move(x,y)
        page.mouse.down()
        start()
        for factor in [1,-1,1,-1,0]:
            page.mouse.move(x+dx*factor,y+40*factor,steps=opt.steps)
        page.mouse.up()
        res['drag']=end()
        page.locator('nav[aria-label="主导航"] button').nth(1).click()
        page.wait_for_timeout(580)
        start()
        page.wait_for_timeout(650)
        res['away']=end()
        page.locator('nav[aria-label="主导航"] button').nth(0).click()
        page.wait_for_timeout(430)
        start()
        page.wait_for_timeout(780)
        res['back']=end()
    res['errors']=errors
    ctx.close()
    return res

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('docs',type=Path)
    parser.add_argument('report',type=Path)
    parser.add_argument('--rounds',type=int,default=3)
    parser.add_argument('--engine',choices=['edge','webkit','cpu'],default='edge')
    parser.add_argument('--dpr',type=float,default=1.5)
    parser.add_argument('--steps',type=int,default=24)
    parser.add_argument('--duration',type=int,default=3000)
    parser.add_argument('--fresh',action='store_true',help='每轮启动独立的浏览器进程')
    parser.add_argument('--network',action='store_true')
    parser.add_argument('--slow',type=float,default=0)
    parser.add_argument('--load-only',action='store_true')
    parser.add_argument('--hash',default='')
    opt=parser.parse_args()
    with server(opt.docs) as base, sync_playwright() as pw:
        browser=browser_for(pw,opt.engine)
        results=[]
        for index in range(opt.rounds):
            if index and opt.fresh:
                browser.close()
                browser=browser_for(pw,opt.engine)
            rep=run(browser,base+'relay/'+opt.hash,opt,index==0)
            results.append(rep)
            print(index+1,rep['cold']['version'],rep['cold']['gpu'],rep['cold']['first'],rep['warm']['first'],
                  rep.get('idle',{}).get('model'),rep.get('drag',{}).get('model'),rep['errors'],flush=True)
            data={'engine':opt.engine,'browser':browser.version,'dpr':opt.dpr,'network':opt.network,'slow':opt.slow,'fresh':opt.fresh,'runs':results}
            opt.report.write_text(json.dumps(data,indent=2,ensure_ascii=False),encoding='utf8')
        browser.close()

if __name__=='__main__':main()
