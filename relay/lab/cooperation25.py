"""Edge / WebKit 联合回放实页验证。只用 scale25.mjs 生成的合成环境数据。
在 relay 目录先运行 node --experimental-strip-types lab/scale25.mjs --out <空样例目录>。
python lab/cooperation25.py ../docs <样例目录> <新结果目录> --engine edge webkit
"""
from __future__ import annotations

import argparse
from contextlib import nullcontext
from hashlib import sha256
import json
from pathlib import Path
import time
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from picker25 import INIT
from webperf22 import browser_for, server

def check(browser, url, src, out, incoming=None, offline=False):
    out.mkdir()
    expected=(src/'environment.relaycoop').read_bytes()
    assert expected.startswith(b'RELAYCOOP1 ') and expected[11:75].decode()==sha256(expected[76:]).hexdigest()
    ctx=browser.new_context(viewport={'width':1440,'height':900},locale='zh-CN',
                            accept_downloads=True,service_workers='block')
    origin=urlsplit(url)
    faults=[]
    # 源码中的 Relay.html 仅把已知入口转给同目录内的构建文件。发行版直接打开单文件。
    allowed={origin.path}
    if offline and origin.path.endswith('/Relay.html'):
        allowed.add(origin.path[:-len('Relay.html')]+'project/app/dist/index.html')
    def route(r):
        u=urlsplit(r.request.url)
        if u.scheme in ('blob','data') or (r.request.method=='GET' and u.scheme==origin.scheme and
          u.netloc==origin.netloc and (u.path in allowed if offline else u.path.startswith(origin.path) or u.path=='/favicon.ico')):
            return r.continue_()
        faults.append('非本页请求')
        return r.abort()
    ctx.route('**/*',route)
    ctx.add_init_script(script=INIT)
    if offline:
        ctx.set_offline(True)
    page=ctx.new_page()
    page.set_default_timeout(12000)
    page.on('pageerror',lambda e:faults.append(str(e)[:180]))
    sheet=page.locator('.coop-sheet')
    viewer=sheet.locator('[data-coop-viewer]')
    cmd=lambda k:sheet.locator('[data-cmd="coop-'+k+'"]')
    button=lambda scope,name:scope.get_by_role('button',name=name,exact=True)
    lane=lambda k:sheet.locator('.co-lane[data-source="'+k+'"]')
    def state(count,line,marks):
        for k,v in [('count',count),('line',line),('marks',marks)]:
            expect(viewer).to_have_attribute('data-'+k,str(v),timeout=30000)
    def load(file,confirm=True):
        cmd('import-file').set_input_files(file)
        expect(cmd('confirm')).to_be_enabled(timeout=30000)
        cmd('confirm' if confirm else 'dismiss').click()
    def save(name,verify=False):
        cmd('export').click()
        expect(cmd('confirm')).to_be_visible(timeout=25000)
        if verify:
            expect(sheet.locator('code')).to_have_text(expected[11:75].decode())
        with page.expect_download(timeout=20000) as event:
            cmd('confirm').click()
        file=out/(name+'.relaycoop')
        event.value.save_as(file)
        if verify:assert file.read_bytes()==expected
        return file
    def fail(payload,name='invalid.relaycoop'):
        file={'name':name,'mimeType':'application/octet-stream','buffer':payload}
        before=viewer.get_attribute('data-line'),viewer.get_attribute('data-marks')
        cmd('import-file').set_input_files(file)
        expect(sheet.locator('.co-alert')).to_be_visible()
        assert (viewer.get_attribute('data-line'),viewer.get_attribute('data-marks'))==before
    def goto(line):
        sheet.get_by_label('跳转到 A 原始行').fill(str(line))
        cmd('go').click()
    def marker(k,a,b,role='anchors'):
        cmd('event-A').fill(str(a))
        cmd('event-'+k).fill(str(b))
        cmd('role').select_option(role)
        cmd('uncertainty').fill('0.1')
        cmd('add-event').click()
    def screen(label,width=1440,height=900):
        page.set_viewport_size({'width':width,'height':height})
        page.wait_for_timeout(140)
        sizes=sheet.evaluate("""el=>[el,...el.querySelectorAll('*')].filter(n=>n instanceof HTMLElement
          &&n.clientWidth>1&&!['INPUT','SELECT','CODE'].includes(n.tagName)&&
            (n.classList.contains('co-plot')?Array.from(n.querySelectorAll('b')).some(dot=>{
              const marker=dot.getBoundingClientRect(),lane=n.closest('.co-lane').getBoundingClientRect()
              return marker.left<lane.left||marker.right>lane.right||marker.top<lane.top||marker.bottom>lane.bottom
            }):n.scrollWidth>n.clientWidth+2))
          .map(n=>[n.tagName,n.className,n.scrollWidth,n.clientWidth])""")
        assert not sizes,(label,width,sizes[:10])
        page.screenshot(path=out/(label+'.jpg'),quality=90,animations='disabled')
        page.set_viewport_size({'width':1440,'height':900})
    try:
        page.goto(url,wait_until='domcontentloaded',timeout=45000)
        state(12,8,25)
        page.evaluate("document.fonts.ready")
        expect(viewer.locator('[data-budget=ok]')).to_be_visible()
        expect(lane('B')).to_contain_text('0.25 °C')
        expect(lane('C')).to_contain_text('不同物理量')
        assert [int(lane(s).get_attribute('data-row')) for s in 'ABCD']==[8,18,28,38]
        assert [int(lane(s).locator('[data-runs]').get_attribute('data-runs')) for s in 'ABCD']==[1,1,2,2]
        screen('review')
        screen('narrow',320,640)
        cmd('player').focus()
        page.keyboard.press('ArrowRight')
        state(12,9,25)
        page.keyboard.press('End')
        state(12,15,25)
        page.keyboard.press('Home')
        state(12,4,25)
        goto(100)
        expect(sheet.locator('.co-player [role=status]')).to_contain_text('找不到')
        goto(8)
        state(12,8,25)
        shared=save('shared',True)
        cmd('next').click()
        state(12,9,25)
        load(shared,False)
        state(12,9,25)
        load(incoming or shared)
        state(12,8,25)
        save('round-trip',True)
        for raw in [expected[:-1],expected[:11]+b'f'*64+expected[75:],b'',b'\xef\xbb\xbf'+expected]:
            fail(raw)
        fail(expected,'wrong.relayio')
        asset=expected[76:].replace(b'"cursorLine":8',b'"cursorLine":1',1)
        fail(b'RELAYCOOP1 '+sha256(asset).hexdigest().encode('ascii')+b'\n'+asset)
        # 已验证结构但仍不能越权读取、自动合并或静默换掉活动文件。
        load(shared)
        cmd('events').click()
        expect(sheet.locator('[data-check=checked]')).to_be_visible()
        screen('editor')
        screen('editor-narrow',390,844)
        for n in [2,1]:button(sheet,'删除复核 '+str(n)).click()
        state(12,8,23)
        expect(sheet.locator('[data-check=unchecked]')).to_be_visible()
        cmd('playback').click()
        expect(lane('B')).to_have_attribute('data-gap','unchecked')
        expect(lane('B').locator('[data-runs]')).to_have_attribute('data-runs','0')
        cmd('undo-edit').click()
        expect(lane('B')).to_have_attribute('data-row','18')
        cmd('redo-edit').click()
        expect(lane('B')).to_have_attribute('data-row','')
        cmd('undo-edit').click()
        cmd('undo-edit').click()
        state(12,8,25)
        cmd('limits').click()
        screen('settings')
        sheet.locator('input[name=maxSeparationMs]').fill('0.28')
        cmd('apply-policy').click()
        cmd('playback').click()
        expect(viewer.locator('[data-budget=over]')).to_be_visible()
        assert all(lane(k).get_attribute('data-row') for k in 'ABCD')
        cmd('undo-edit').click()
        expect(viewer.locator('[data-budget=ok]')).to_be_visible()
        cmd('events').click()
        sheet.get_by_label('本组时差预算').fill('0.1')
        button(sheet,'应用').click()
        expect(sheet.locator('[data-check=rejected]')).to_be_visible()
        expect(cmd('issues')).to_contain_text('独立事件超出容差或预算')
        cmd('undo-edit').click()
        cmd('playback').click()
        save('restored',True)
        cmd('new').click()
        # 从四份同事独立导出的合成环境快照新建。任何自动猜测的配对都应被发现。
        cmd('file-input').set_input_files([src/('environment'+key+'.relayio') for key in 'ABCD'])
        for key,quantity in zip('ABCD',('temperature','temperature','humidity','illuminance')):
            row=sheet.locator('[data-coop-slot="'+key+'"]')
            expect(row.locator('[data-cmd=coop-channel]')).to_have_value('1')
            row.locator('[data-cmd=coop-quantity]').select_option(quantity)
        cmd('create').click()
        state(12,4,0)
        assert all(lane(k).get_attribute('data-row')=='' for k in 'BCD')
        cmd('events').click()
        marker('B',4,14)
        expect(sheet.locator('[data-check=insufficient]')).to_be_visible()
        marker('B',15,25)
        expect(sheet.locator('[data-check=unchecked]')).to_be_visible()
        marker('B',4,14,'checks')
        expect(sheet.locator('.co-alert')).to_be_visible()
        state(12,4,2)
        marker('B',9,19)
        marker('B',5,15,'checks')
        marker('B',13,23,'checks')
        expect(sheet.locator('[data-check=checked]')).to_be_visible()
        for key,shift in [('C',20),('D',30)]:
            sheet.locator('.co-selection button[data-source='+key+']').click()
            marker(key,4,4+shift)
            marker(key,11,11+shift)
            expect(sheet.locator('.co-alert')).to_contain_text('不能跨越')
            for n in (6,9):marker(key,n,n+shift)
            for n in (5,8):marker(key,n,n+shift,'checks')
            cmd('new-group').click()
            for n in (10,12,15):marker(key,n,n+shift)
            for n in (11,14):marker(key,n,n+shift,'checks')
            expect(sheet.locator('[data-check=checked]')).to_be_visible()
        cmd('playback').click()
        goto(8)
        state(12,8,25)
        save('reconstructed',True)
        print('四机标记、独立复核、预算与逐字节交接通过')
        # C 作为参考来源，真实时间在原第 30 行前断开。
        cmd('new').click()
        cmd('file-input').set_input_files([src/'environmentC.relayio',src/'environmentA.relayio'])
        for key,quantity in zip('AB',('humidity','temperature')):
            sheet.locator(f'[data-coop-slot="{key}"] [data-cmd=coop-quantity]').select_option(quantity)
        cmd('create').click()
        state(12,24,0)
        goto(28)
        sheet.get_by_label('联合回放倍速').select_option('4')
        cmd('play').click()
        expect(sheet.locator('.co-player [role=status]')).to_contain_text('断开')
        state(12,29,0)
        cmd('next').click()
        state(12,30,0)
        cmd('clear').click();cmd('dismiss').click()
        state(12,30,0)
        cmd('reset').click();cmd('confirm').click()
        state(12,8,25)
        cmd('clear').click();cmd('confirm').click()
        expect(viewer).to_have_count(0)
        cmd('sample').click()
        state(12,8,25)
        # 容量边界，保留交接内容。末行定位没有容差，保存后再打开只允许游标改变。
        big=src/'capacity.relaycoop'
        assert big.stat().st_size==12*1024*1024
        start=time.perf_counter()
        load(big)
        state(75000,1000000,9)
        elapsed=round((time.perf_counter()-start)*1000,1)
        goto(1074999)
        state(75000,1074999,9)
        screen('capacity',1230,820)
        cmd('events').click()
        sheet.get_by_label('本组时差预算').fill('40')
        button(sheet,'应用').click()
        expect(sheet.locator('.co-alert')).to_contain_text('12 MiB')
        state(75000,1074999,9)
        cmd('playback').click()
        goto(1000000)
        full=save('capacity')
        assert sha256(full.read_bytes()).digest()==sha256(big.read_bytes()).digest()
        load(shared)
        cmd('events').click()
        button(sheet,'删除复核 1').click()
        state(12,8,24)
        cmd('close').click()
        expect(sheet).to_have_count(0)
        assert page.evaluate('document.documentElement.dataset.hasTemporaryData')=='yes'
        # 工程切换前保留访问入口。取消预览不会丢失标记，确认后撤回也不恢复临时身份。
        page.locator('.status-right .project-access').click()
        project=page.locator('.project-sheet')
        button(project,'预览交接示例').click()
        notice=project.locator('.project-session-note')
        expect(notice).to_contain_text('4 路联合回放')
        button(notice,'联合回放').click()
        state(12,8,24)
        cmd('close').click()
        button(project,'返回').click()
        button(project,'完成').click()
        page.locator('.replay [data-cmd=sync]').click()
        state(12,8,24)
        cmd('close').click()
        page.locator('.status-right .project-access').click()
        button(project,'预览交接示例').click()
        button(project,'确认切换').click()
        expect(project).to_have_count(0)
        assert page.evaluate('document.documentElement.dataset.hasTemporaryData')=='no'
        page.locator('.status-right .project-access').click()
        button(project,'撤回上次项目切换').click()
        expect(notice).to_have_count(0)
        button(project,'确认切换').click()
        expect(project).to_have_count(0)
        button(page.locator('nav'),'数据回放').click()
        page.locator('.replay [data-cmd=sync]').click()
        state(12,8,25)
        assert not faults,faults
        calls=page.evaluate('window.__pickTest.devices')
        assert not calls,calls
        print('容量边界、断段播放、工程临时数据清理通过')
        return dict(ok=True,bytes=len(expected),sha256=sha256(expected).hexdigest(),sources=4,marks=25,
                    rebuilt=True,heldOut=True,groupBudget=True,undo=True,clockCut=True,projectSwitch=True,
                    rejected=6,capacityBytes=big.stat().st_size,capacityReadMs=elapsed,capacityPoints=300000,
                    capacityReturned=True,devices=calls,pageErrors=len(faults))
    except Exception:
        if not page.is_closed():
            page.screenshot(path=out/'failed.jpg')
            if sheet.count():print('现场',sheet.inner_text()[:680])
        raise
    finally:
        ctx.close()

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for arg in ('docs','samples','output'):parser.add_argument(arg,type=Path)
    parser.add_argument('--engine',nargs='+',choices=['edge','webkit'],default=['edge','webkit'])
    args=parser.parse_args()
    out=args.output.resolve()
    out.mkdir(exist_ok=False)
    results={}
    offline=args.docs.is_file()
    assert not offline or args.docs.suffix.lower()=='.html'
    with (nullcontext(args.docs.resolve().as_uri()) if offline else server(args.docs)) as base,sync_playwright() as pw:
        url=base+('#sync' if offline else 'relay/#sync')
        incoming=None
        for engine in args.engine:
            browser=browser_for(pw,engine)
            try:
                item=check(browser,url,args.samples.resolve(),out/engine,incoming,offline)
                results[engine]=dict(item,browser=browser.version)
                print(engine,'通过',item['capacityReadMs'],'ms')
                incoming=out/engine/'shared.relaycoop'
            finally:
                browser.close()
    (out/'results.json').write_text(json.dumps(dict(offline=offline,results=results),indent=2,ensure_ascii=False),encoding='utf8')

if __name__=='__main__':main()
