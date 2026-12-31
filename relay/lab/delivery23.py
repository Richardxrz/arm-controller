"""在已核对的本机交付件里分别打开离线页，复测采集、工程交接和安全降级。
从仓库根目录运行 python relay/lab/delivery23.py 成品目录 新建的测试目录
"""
import argparse
import json
from pathlib import Path
from zipfile import ZipFile
from playwright.sync_api import expect,sync_playwright
from diagnostics23 import INIT, check, button
from verify_release import verify, WEB, MAC, WIN
from webperf22 import browser_for

BASE=Path(__file__).resolve().parents[1]

def unpack_page(folder:Path, out:Path, name:str, version:str):
    root=('Relay-Mac-' if name==MAC else 'Relay-Windows-')+version
    target=out/root
    target.mkdir()
    with ZipFile(folder/name) as z:
        for entry in ('Relay.html','Relay-CAD.js','先读我.html','使用说明.html','输入示例/环境监测.relayio'):
            src=z.read(root+'/'+entry)
            dest=target/entry
            dest.parent.mkdir(exist_ok=True)
            dest.write_bytes(src)
        if name==MAC:
            build=z.getinfo(root+'/project/tools/build-macos.sh')
            assert build.external_attr>>16 & 0o100
            for f in ('exchange.hpp','source_file.hpp','stream.h','port_observer.h','receive_stats.hpp','main.cpp'):
                rel='project/native/'+f
                assert z.read(root+'/'+rel)==(BASE/rel).read_bytes(),rel
            assert z.read(root+'/project/app/dist/index.html')==(target/'Relay.html').read_bytes()
        assert (target/'输入示例/环境监测.relayio').read_bytes()==(BASE/'输入示例/环境监测.relayio').read_bytes()
    return target/'Relay.html'

def handoff(browser,path:Path):
    ctx=browser.new_context(viewport={'width':1280,'height':800},locale='zh-CN',offline=True)
    ctx.add_init_script(script=INIT)
    ctx.route('**/*',lambda r:r.abort() if r.request.url.startswith(('https:','http:')) else r.continue_())
    p=ctx.new_page()
    errors=[]
    p.on('pageerror',lambda e:errors.append(str(e)[:250]))
    p.set_default_timeout(9500)
    try:
        # 使用新页面检查带片段标识的入口。同一文档仅改变 hash 不会重新执行启动逻辑。
        for anchor,selector in (("extensions",'[data-extension-view="view"] [data-ex-value="0"]'),
                                ("share",'[data-share-review][data-origin="sample"]')):
            other=ctx.new_page()
            other.on('pageerror',lambda _:errors.append('离线入口异常'))
            try:
                other.goto(path.as_uri()+'#'+anchor,wait_until='domcontentloaded')
                expect(other.locator(selector)).to_be_visible(timeout=24000)
                if anchor=="share":expect(other.locator('[data-cmd="share-export"]')).to_be_enabled()
                else:expect(other.locator(selector)).to_have_text('24.75')
                assert other.evaluate('window.__readTest.requests')==0 and not errors,errors
            finally:other.close()
        p.goto(path.as_uri()+'#handoff',wait_until='domcontentloaded')
        expect(p.locator('.project-sheet')).to_contain_text('第 61 帧',timeout=24000)
        p.get_by_text('确认切换',exact=True).click()
        p.locator('.trace-launch').click()
        expect(p.locator('.trace-list')).to_contain_text('第 61 帧')
        p.keyboard.press('Escape')
        p.locator('nav[aria-label="主导航"] button').nth(2).click()
        p.get_by_text('节点编辑',exact=True).first.click()
        expect(p.locator('.route-studio')).to_be_visible()
        expect(p.locator('.patch-tools [data-route-layout]')).to_have_attribute('data-route-layout','draft')
        status=p.locator('.patch-tools [role="status"]:not([data-route-layout])')
        p.get_by_label('从 J0 输入连线',exact=True).click()
        p.get_by_label('连接到 J1',exact=True).click()
        expect(status).to_contain_text('已将 J0')
        p.get_by_label('撤销上一步',exact=True).click()
        expect(p.get_by_label('重做上一步',exact=True)).to_be_enabled()
        assert '已将' not in status.inner_text()
        p.keyboard.press('Escape')
        p.keyboard.press('Control+k')
        search=p.locator('dialog.spotlight input')
        search.fill('relayio')
        p.keyboard.press('Enter')
        panel=p.locator('.io-diagnostics')
        expect(panel.locator('.dg-stats dd').first).to_have_text('195')
        button(panel,'关闭采集诊断').click()
        stats=p.evaluate('window.__readTest')
        assert stats['requests']==0 and not errors,errors
        return {'clipBreak':61,'undo':True,'search':True,'extensions':True,'share':True}
    finally:ctx.close()

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('folder',type=Path)
    ap.add_argument('out',type=Path)
    ap.add_argument('--engine',choices=['edge','cpu','webkit'],nargs='+',default=['edge','webkit'])
    args=ap.parse_args()
    folder=args.folder.resolve()
    out=args.out.resolve()
    out.mkdir(parents=True,exist_ok=False)
    inventory=verify(folder)
    pages={'mac':unpack_page(folder,out,MAC,inventory['version']),'standalone':folder/WEB,'source':BASE/'Relay.html'}
    if WIN in inventory['artifacts']:pages['win']=unpack_page(folder,out,WIN,inventory['version'])
    report={'inventory':inventory,'passed':False,'test':{}}
    def save():
        (out/'results.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n',encoding='utf8')
    save()
    example=pages['mac'].parent/'输入示例/环境监测.relayio'
    with sync_playwright() as pw:
        for engine in args.engine:
            browser=browser_for(pw,engine)
            try:
                for key,path in pages.items():
                    if key=='win' and engine=='webkit' or key=='mac' and engine!='webkit' and 'webkit' in args.engine:continue
                    name=engine+'-'+key
                    dest=out/name
                    dest.mkdir()
                    diag=check(browser,path.as_uri(),dest,None,example)
                    record=handoff(browser,path)
                    report['test'][name]={'diagnostics':diag,'handoff':record,'version':browser.version}
                    save()
                    print(name,'passed',flush=True)
            finally:browser.close()
    report['passed']=True
    save()

if __name__=='__main__':main()
