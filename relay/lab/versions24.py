"""版本检查 UI 的离线复测。在浏览器中拦截全部网络，仅从给定站点目录读取本地文件。"""
import json
import mimetypes
from argparse import ArgumentParser
from pathlib import Path
from urllib.parse import unquote,urlsplit

from playwright.sync_api import sync_playwright,expect
from webperf22 import PROBE,browser_for

APP=Path(__file__).resolve().parents[1]/'project/app'
OFFICIAL='https://richardxrz.github.io/arm-controller/'
VERSION=json.loads((APP/'package.json').read_text(encoding='utf8'))['version']
FILE=(APP/'relay-versions.json').read_bytes()
RECORD=json.loads(FILE)
def payload(**kwargs):
    return json.dumps({**RECORD,**kwargs},separators=(',',':')).encode()+b'\n'

def scenario(browser,engine,site,output):
    requests,unexpected,errors=[],[],[]
    state={'reply':FILE}
    def serve(route):
        req=route.request
        url=req.url
        if url=='https://richardxrz.github.io/favicon.ico':
            route.fulfill(status=204)
            return
        if not url.startswith(OFFICIAL):
            unexpected.append(urlsplit(url).scheme)
            route.abort()
            return
        name=unquote(urlsplit(url).path.removeprefix('/arm-controller/'))
        if name=='relay-versions.json':
            headers=req.all_headers()
            requests.append({'method':req.method,'exact':url==OFFICIAL+name,'sensitive':any(k in headers for k in ['authorization','referer','cookie']),'body':bool(req.post_data)})
            route.fulfill(content_type='application/json',body=state['reply'])
            return
        path=(site/name).resolve()
        if path.is_dir():path=path/'index.html'
        if not path.is_relative_to(site/'relay') or not path.is_file():
            unexpected.append(name)
            return route.abort()
        mime={'.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.bin':'application/octet-stream'}
        route.fulfill(body=path.read_bytes(),content_type=mime.get(path.suffix) or mimetypes.guess_type(path.name)[0] or 'application/octet-stream')
    ctx=browser.new_context(viewport={'width':1440,'height':900},locale='zh-CN',accept_downloads=True,service_workers='block')
    ctx.route('**/*',serve)
    ctx.add_init_script(script=PROBE)
    ctx.add_init_script(script="""Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async t=>{window.__copied=t}}})""")
    ctx.add_cookies([{'name':'simulation','value':'never-send','url':OFFICIAL}])
    p=ctx.new_page()
    p.set_default_timeout(10000)
    p.on('pageerror',lambda e:errors.append(str(e)[:170]))
    panel=p.locator('dialog[data-panel="versions"]')
    cmd=lambda name:p.locator('[data-cmd="'+name+'"]')
    status=p.locator('[data-check-state]')
    def render(name,full=False):
        p.wait_for_timeout(520)
        (p if full else panel).screenshot(path=output/(name+'.png'),animations='disabled')
    def fresh():
        expect(panel).to_be_visible()
        expect(panel.locator('[data-current-version]')).to_have_text(VERSION)
        expect(panel.locator('[data-channel="web"] b')).to_have_text(RECORD['web'])
        expect(panel.locator('[data-channel="stable"] b')).to_have_text(RECORD['stable'])
    def inspect(raw):
        panel.locator('input[type=file]').set_input_files({'name':'versions.json','mimeType':'application/json','buffer':raw})
    def measure():
        return panel.evaluate("""el=>Array.from(el.querySelectorAll('div,span,h2,h3,button,p,strong,b,section,footer')).filter(x=>x.clientWidth>0 && x.scrollWidth-x.clientWidth>2).map(x=>[x.className,x.scrollWidth-x.clientWidth])""")
    p.goto(OFFICIAL+'relay/#versions',wait_until='domcontentloaded')
    fresh()
    expect(status).to_have_attribute('data-check-state','idle')
    assert not requests
    render('versions')
    panel.screenshot(path=output/'version-panel.jpg',quality=93,animations='disabled')
    render('desktop',True)
    assert not measure(),measure()
    cmd('check-versions').click()
    expect(status).to_have_attribute('data-check-state','ok')
    assert len(requests)==1
    cmd('copy-versions').click()
    p.wait_for_function('!!window.__copied')
    summary=p.evaluate('window.__copied')
    assert VERSION in summary and 'https://github.com/Richardxrz/arm-controller/releases/latest' in summary and OFFICIAL+'relay/' in summary
    assert 'file:' not in summary and 'simulation' not in summary
    render('checked')
    state['reply']=payload(web='3.10.1',stable='2.4.5')
    cmd('check-versions').click()
    expect(panel.locator('[data-channel="web"] b')).to_have_text('3.10.1')
    expect(cmd('versions')).to_have_attribute('data-new','true')
    assert panel.locator('a').evaluate_all('aa=>aa.map(a=>a.href)')==[OFFICIAL+'relay/','https://github.com/Richardxrz/arm-controller/releases/latest']
    with p.expect_download() as dl:cmd('save-versions').click()
    data=dl.value
    assert data.suggested_filename=='relay-versions.json'
    data.save_as(output/'relay-versions.json')
    assert (output/'relay-versions.json').read_bytes()==FILE
    inspect(FILE)
    expect(panel.locator('[data-peer]')).to_contain_text('版本相同')
    inspect(payload(web='0.1.0'))
    expect(panel.locator('[data-peer]')).to_contain_text('版本较早')
    render('compare')
    inspect(payload(web='9.9.0',url='https://example.invalid/test'))
    expect(panel.get_by_role('alert')).to_be_visible()
    expect(panel.locator('[data-peer]')).to_have_count(0)
    expect(panel.locator('[data-channel="web"] b')).to_have_text('3.10.1')
    inspect(b'x'*1025)
    expect(panel.get_by_role('alert')).to_contain_text('1 KiB')
    inspect(payload(web='9.9.0'))
    expect(panel.locator('[data-peer]')).to_contain_text('版本较新')
    panel.get_by_role('button',name='清除文件比对').click()
    assert len(requests)==2
    state['reply']=payload(schema=2)
    cmd('check-versions').click()
    expect(status).to_have_attribute('data-check-state','error')
    expect(panel.locator('[data-channel="web"] b')).to_have_text('3.10.1')
    expect(panel.get_by_role('checkbox')).not_to_be_checked()
    panel.get_by_role('checkbox').check()
    state['reply']=FILE
    p.reload(wait_until='domcontentloaded')
    fresh()
    expect(panel.get_by_role('checkbox')).to_be_checked()
    expect(status).to_have_attribute('data-check-state','ok')
    assert len(requests)==4
    panel.get_by_role('checkbox').uncheck()
    p.reload(wait_until='domcontentloaded')
    fresh()
    expect(status).to_have_attribute('data-check-state','idle')
    expect(panel.get_by_role('checkbox')).not_to_be_checked()
    assert len(requests)==4
    p.keyboard.press('Escape')
    expect(panel).to_have_count(0)
    p.wait_for_timeout(650)
    p.screenshot(path=output/'workbench.jpg',quality=91,animations='disabled')
    cmd('versions').click()
    fresh()
    cmd('close-versions').click()
    expect(cmd('versions')).to_be_focused()
    p.keyboard.press('Control+k')
    box=p.locator('.spotlight input')
    box.fill('版本清单')
    box.press('Enter')
    fresh()
    cmd('close-versions').click()
    p.locator('.top-actions .tool-prefs').click()
    cmd('settings-versions').click()
    fresh()
    sizes={}
    for w,h in [(1024,600),(740,800),(390,844),(320,568),(640,360)]:
        p.set_viewport_size({'width':w,'height':h})
        p.wait_for_timeout(160)
        sizes[f'{w}x{h}']=measure()
        if w==390:render('mobile',True)
        if w==320:render('narrow',True)
    assert not any(sizes.values()),sizes
    assert not errors and not unexpected,(errors,unexpected)
    assert len(requests)==4 and all(m=={'method':'GET','exact':True,'sensitive':False,'body':False} for m in requests),requests
    ctx.close()
    return {'engine':engine,'desktop':True,'sizes':sizes,'requests':requests,'exportMatches':True,'unexpected':unexpected,'errors':errors}

if __name__=='__main__':
    ap=ArgumentParser(description=__doc__)
    ap.add_argument('site',type=Path)
    ap.add_argument('output',type=Path)
    ap.add_argument('--engine',choices=['edge','webkit','cpu'],default='edge')
    args=ap.parse_args()
    args.output.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        browser=browser_for(pw,args.engine)
        try:
            summary=scenario(browser,args.engine,args.site.resolve(),args.output)
            (args.output/'report.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf8')
            print(args.engine,'ok',len(summary['sizes']),'viewports',len(summary['requests']),'intercepted checks')
        finally:browser.close()
