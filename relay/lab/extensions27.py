"""扩展中心的实际文件、预览、取消和历史回归。仅访问本机合成数据。
python -B -X utf8 relay/lab/extensions27.py docs 新结果目录 --engine edge webkit
把 docs 换为本地 Relay.html 或 Relay-Offline.html 可在离线环境复验。
"""
from contextlib import nullcontext
from hashlib import sha256
from pathlib import Path
import argparse
import json

from playwright.sync_api import expect,sync_playwright
from media26 import browser_temp,browser_for,drained,server,session


def raw(name='实验室',quantity='temperature',stat='mean'):
    return dict(format='relay-extension',schema=1,name=name,
                cards=[dict(title='室内温度',quantity=quantity,display='range',stat=stat,tint='teal')])


def encoded(spec):
    return (json.dumps(spec,ensure_ascii=False,indent=2)+'\n').encode()


def check(browser,url,offline,folder):
    errors=[]
    ctx=session(browser,url,offline,errors)
    page=ctx.new_page()
    page.set_default_timeout(12500)
    page.on('pageerror',lambda _:errors.append('页面异常'))
    panel=page.locator('dialog[data-panel=extensions]')
    body=panel.locator('[data-extension-view]')
    cmd=lambda name:panel.locator('[data-cmd="extension-'+name+'"]')
    mode=lambda v:expect(body).to_have_attribute('data-extension-view',v)
    count=lambda n:expect(body).to_have_attribute('data-extension-count',str(n))
    value=lambda n:panel.locator('[data-ex-value="'+str(n)+'"]')
    result={'browser':browser.version,'offline':offline}

    def choose(data,ext='.relayext'):
        cmd('file').set_input_files(dict(name='QA_PRIVATE_TEMPLATE'+ext,mimeType='application/json',buffer=data))

    def exported(label):
        with page.expect_download(timeout=13000) as download:
            cmd('export').click()
        item=download.value
        assert item.suggested_filename.startswith('Relay-Cards-') and item.suggested_filename.endswith('.relayext')
        output=folder/(label+'.relayext')
        item.save_as(str(output))
        data=output.read_bytes()
        obj=json.loads(data)
        assert encoded(obj)==data
        assert list(obj)==['format','schema','name','cards'] and obj['schema']==1
        assert all(list(card)==['title','quantity','display','stat','tint'] for card in obj['cards'])
        assert b'QA_PRIVATE' not in data and b'24.75' not in data
        return obj,data

    def install(data):
        choose(data)
        mode('preview')
        cmd('apply').click()
        mode('view')

    try:
        page.goto(url,wait_until='domcontentloaded',timeout=35000)
        expect(panel).to_be_visible(timeout=30000)
        mode('view');count(0)
        expect(cmd('undo')).to_be_disabled()
        expect(cmd('redo')).to_be_disabled()
        for i,label in enumerate(('24.75','58.8','400')):
            expect(value(i)).to_have_text(label)
        assert drained(page)['calls']==0
        env,blob=exported('environment')
        assert len(env['cards'])==3
        result['sampleHash']=sha256(blob).hexdigest()
        result['firstReadings']=[value(i).inner_text() for i in range(3)]
        cmd('edit').click()
        mode('editor')
        cmd('name').fill('教室快照')
        cmd('stat').select_option('max')
        cmd('display').select_option('range')
        panel.locator('[data-ex-color="rose"]').click()
        cmd('down').click()
        cmd('add-card').click()
        cmd('title').fill('温度')
        cmd('preview').click()
        expect(panel.locator('[role=alert]')).to_contain_text('重复')
        mode('editor')
        cmd('title').fill('气温复核')
        cmd('preview').click()
        mode('preview');count(0)
        expect(value(1)).to_have_text('25.44')
        cmd('apply').click()
        mode('view');count(1)
        first=panel.locator('[data-ex-active]').get_attribute('data-ex-active')
        obj,saved=exported('custom')
        assert obj['name']=='教室快照' and len(obj['cards'])==4
        assert obj['cards'][1]==dict(title='温度',quantity='temperature',display='range',stat='max',tint='rose')
        result['customHash']=sha256(saved).hexdigest()
        result['editAndOrder']=True
        cmd('toggle').click()
        expect(panel.locator('[data-ex-value]')).to_have_count(0)
        cmd('undo').click()
        expect(value(1)).to_have_text('25.44')
        cmd('redo').click()
        expect(panel.locator('[data-ex-value]')).to_have_count(0)
        cmd('toggle').click()
        cmd('remove').click()
        cmd('stay').click();count(1)
        cmd('remove').click()
        cmd('confirm').click();count(0)
        cmd('undo').click();count(1)
        assert panel.locator('[data-ex-active]').get_attribute('data-ex-active')==first
        assert exported('restored')[1]==saved
        result['history']=True
        cmd('edit').click()
        cmd('name').fill('未提交的修改')
        page.keyboard.press('Escape')
        expect(cmd('stay')).to_be_focused()
        cmd('stay').click()
        expect(cmd('name')).to_have_value('未提交的修改')
        cmd('cancel').click()
        cmd('confirm').click()
        mode('view');count(1)
        assert exported('unchanged')[1]==saved
        result['discardDraft']=True
        other=encoded(raw('教室快照'))
        choose(other);mode('preview');count(1)
        expect(cmd('apply')).to_contain_text('替换')
        cmd('cancel').click()
        assert exported('cancelled')[1]==saved
        install(other);count(1)
        assert exported('replaced')[1]==other
        cmd('undo').click()
        assert exported('before-replace')[1]==saved
        result['replace']=True
        # 损坏或不可接受的外部文件不能替换当前模板，也不能作为界面文本显示。
        wrong=[(b'', '.relayext'),(b'\xff\xfe','.relayext'),(other,'.txt'),
               (b'{'+b' '*16384,'.relayext'),(other.replace(b'"schema"',b'"schema":1,"schema"'),'.relayext'),
               (encoded(raw('QA_PRIVATE_MARKER <b>')),'.relayext'),(encoded(dict(raw(),extra='QA_PRIVATE_MARKER')),'.relayext'),
               (encoded(dict(raw(),schema=2)),'.relayext')]
        for data,ext in wrong:
            choose(data,ext)
            expect(panel.locator('[role=alert]')).to_be_visible()
            mode('view');count(1)
            assert 'QA_PRIVATE' not in panel.inner_text()
            expect(value(1)).to_have_text('25.44')
            panel.locator('[data-ex-installed="'+first+'"]').click()
            expect(panel.locator('[role=alert]')).to_have_count(0)
        result['rejected']=len(wrong)
        # 文件读取在取消以后才完成，新结果和旧错误都不得覆盖当前显示。
        page.evaluate("""()=>{
            const base=Blob.prototype.arrayBuffer
            window.__pendingExt=[]
            Blob.prototype.arrayBuffer=function(){
              if(this.size<16000 && window.__delayExt){
                window.__delayExt=false
                return new Promise((ok,no)=>__pendingExt.push(err=>{
                  if(err)no(new Error('QA_PRIVATE_LATE'))
                  else ok(base.call(this))
                }))
              }
              return base.call(this)
            }
        }""")
        for fail in (False,True):
            page.evaluate('window.__delayExt=true')
            choose(other);mode('loading')
            cmd('cancel-read').click()
            mode('view')
            choose(blob);mode('preview')
            expect(panel.locator('.ex-review h3')).to_have_text(env['name'])
            page.evaluate('err=>window.__pendingExt.shift()(err)',fail)
            page.wait_for_timeout(180)
            expect(panel.locator('.ex-review h3')).to_have_text(env['name'])
            expect(panel.locator('[role=alert]')).to_have_count(0)
            cmd('cancel').click()
            mode('view');count(1)
        result['cancelledLate']=2
        for i in range(2,9):
            install(encoded(raw('合成模板 '+str(i))));count(i)
        expect(cmd('new')).to_be_disabled()
        choose(encoded(raw('第九个模板')));mode('preview')
        expect(cmd('apply')).to_be_disabled()
        cmd('cancel').click();count(8)
        install(encoded(raw('合成模板 2',stat='min')));count(8)
        assert exported('at-limit')[0]['cards'][0]['stat']=='min'
        result['limitAndReplace']=True
        cmd('close').click()
        expect(panel).to_have_count(0)
        page.locator('.telemetry-session [data-cmd="extensions"]').click()
        mode('view');count(8)
        cmd('close').click()
        expect(page.locator('.telemetry-session [data-cmd="extensions"]')).to_be_focused()
        # 新页既不读取前页内存，也不会自动安装新的模板。
        page2=ctx.new_page()
        page2.goto(url,wait_until='domcontentloaded',timeout=35000)
        expect(page2.locator('[data-extension-count="0"]')).to_be_attached(timeout=25000)
        assert drained(page2)['calls']==0
        page2.close()
        result['pageIsolation']=True
        result['noLocalTemplate']=page.evaluate("""()=>{
          for(const s of [localStorage,sessionStorage])for(const k of Object.keys(s)){
            const v=s.getItem(k)
            if(v?.includes('relay-extension')||v?.includes('教室快照')||v?.includes('QA_PRIVATE'))return false
          }
          return true
        }""")
        assert result['noLocalTemplate']
        cleanup=drained(page)
        assert not errors and not cleanup['calls'] and not cleanup['otherDevices']
        result.update(passed=True,devices=cleanup['calls'],remainingUrls=cleanup['liveUrls'])
        return result
    finally:
        ctx.close()


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('source',type=Path)
    p.add_argument('out',type=Path)
    p.add_argument('--engine',nargs='+',choices=('edge','webkit'),default=['edge','webkit'])
    args=p.parse_args()
    if not __debug__:p.error('请开启 Python 断言。')
    source=args.source.resolve()
    offline=source.is_file()
    if offline and source.suffix.lower()!='.html':p.error('请提供本地网页入口。')
    if not offline and not (source/'relay/index.html').is_file():p.error('请提供包含 relay/index.html 的构建目录。')
    out=args.out.resolve()
    if out.is_relative_to(source):p.error('请把报告放在构建目录外。')
    out.mkdir(parents=True,exist_ok=False)
    report={'engines':{},'passed':False}
    with browser_temp(out), (nullcontext(source.as_uri()) if offline else server(source)) as base, sync_playwright() as pw:
        url=base+('#extensions' if offline else 'relay/#extensions')
        for engine in dict.fromkeys(args.engine):
            folder=out/engine
            folder.mkdir()
            browser=browser_for(pw,engine)
            try:
                report['engines'][engine]=check(browser,url,offline,folder)
                print(engine,'扩展模板操作与交接通过',flush=True)
            finally:browser.close()
    assert len({e['sampleHash'] for e in report['engines'].values()})==1
    assert len({e['customHash'] for e in report['engines'].values()})==1
    report['passed']=True
    (out/'results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf8')


if __name__=='__main__':
    main()
