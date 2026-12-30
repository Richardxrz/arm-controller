"""Verify the load examples with no external services."""
from pathlib import Path
import sys,csv,io,json,subprocess,hashlib
import numpy as np
from playwright.sync_api import sync_playwright,expect
source=Path(sys.argv[1]).resolve()
out=Path(sys.argv[2]).resolve()
out.mkdir(exist_ok=True,parents=True)
dest=source/'负载示例'
read=lambda path:(dest/path).read_bytes()
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def parse(text):return np.genfromtxt(io.StringIO(text.decode('utf8')),delimiter=',',skip_header=1)
def delta(a,b):
    assert a.shape==b.shape==(2351,59)
    assert np.array_equal(np.isnan(a),np.isnan(b))
    err=float(np.nanmax(abs(a-b)))
    assert err<1.1e-6,err
    return err
report=dict(ok=False,sha256=sha(source/'Relay.html'),errors=[],network=[])
cfg=json.loads(read('02-偏心载荷250g.json'))['settings']
assert cfg['payload']==250 and cfg['centre']==[40,0,-80]
full=json.loads(read('06-模型与校核点.json'))
mass=list(csv.reader(io.StringIO(read('05-默认质量清单.csv').decode('utf-8-sig'))))[1:]
assert len(mass)==43 and abs(sum(float(x[7]) for x in mass)*.001-full['summary']['total'])<1e-6
report['rows']=len(mass)
raw=read('01-姿态与转速.csv')
expected=read('04-负载参考结果.csv')
ref=parse(expected)
assert int(np.sum(ref[:,1]==1))==2345
if len(sys.argv)>3:
    exe=Path(sys.argv[3]).resolve()
    p=subprocess.run([str(exe),'--payload','250','40','0','-80','25'],input=raw,capture_output=True,check=True)
    report['nativeDelta']=delta(parse(p.stdout),ref)
with sync_playwright() as pw:
    browser=pw.webkit.launch()
    page=browser.new_page(accept_downloads=True,locale='zh-CN',viewport={'width':1440,'height':900})
    page.context.set_offline(True)
    page.on('pageerror',lambda e:report['errors'].append(str(e)[:110]))
    page.on('request',lambda r: report['network'].append(r.url[:120]) if r.url.startswith(('https:','http:','ws:','wss:')) else None)
    page.set_default_timeout(18000)
    el=page.locator
    def click(n):page.get_by_role('button',name=n,exact=True).click()
    try:
        page.goto((dest/'零件质量图册.html').as_uri())
        expect(el('article:visible')).to_have_count(38)
        assert '1950.6' in el('output').inner_text()
        el('#kind').select_option('plate')
        expect(el('article:visible')).to_have_count(7)
        assert '275.4 g' in el('output').inner_text()
        el('#link').select_option('3')
        expect(el('article:visible')).to_have_count(2)
        page.screenshot(path=out/'sample-materials.png')
        page.goto((source/'Relay.html').as_uri())
        page.wait_for_selector('.joint output')
        click('数据回放')
        el('.tab .library input[type=file]').set_input_files(dest/'01-姿态与转速.csv')
        expect(el('.tab .clip.chosen')).to_contain_text('01-姿态与转速')
        click('电机负载')
        click('设置末端载荷')
        el('.profile-actions input[type=file]').set_input_files(dest/'02-偏心载荷250g.json')
        expect(el('.profile-actions [role=status]')).to_contain_text('已读入')
        click('应用参数')
        expect(el('.tab .payload-mark')).to_be_visible()
        click('负载分析')
        click('动作峰值')
        with page.expect_download(timeout=20000) as save:
            click('导出负载 CSV')
        actual=Path(save.value.path()).read_bytes()
        report['webkitDelta']=delta(parse(actual),ref)
        click('完成')
        for t,tag,expectedNm in [(1,'folded',.60684612658),(5,'extended',-10.6475715857),(19,'rolled',-10.6475715857)]:
            el('.tab .transport input').evaluate("""(el,t)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,t);el.dispatchEvent(new Event('input',{bubbles:true}))}""",t)
            page.wait_for_timeout(470)
            n=1 if t!=19 else 5
            val=float(el('.tab .load-value').nth(n).get_attribute('data-nm'))
            assert abs(val-(expectedNm if t!=19 else -.07610225168))<1.e-5
            report[tag]=val
            page.screenshot(path=out/('sample-'+tag+'.png'))
        assert not report['network'] and not report['errors']
        report['ok']=True
    finally:
        if not report['ok']:page.screenshot(path=out/'sample-error.png')
        (out/'sample-check.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
        print(report,flush=True)
        browser.close()
