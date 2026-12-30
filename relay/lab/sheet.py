"""M06. 只在隔离离线浏览器中使用自带 CSV 检查装配检视页面。"""
from pathlib import Path
import sys,hashlib,json,os,re,csv,math
from playwright.sync_api import sync_playwright
doc=Path(sys.argv[1]).resolve();result_dir=Path(sys.argv[2]).resolve()
engine=sys.argv[3]
folder=result_dir/('review-'+engine);folder.mkdir(parents=True,exist_ok=True)
sample=Path(__file__).resolve().parent.parent/'project/Relay-demo.csv'
r={'html':hashlib.sha256(doc.read_bytes()).hexdigest(),'engine':engine,'errors':[],'external':[],'ok':False,'layouts':[],'actions':[]}
def save():(folder/'sheet.json').write_text(json.dumps(r,indent=2,ensure_ascii=False),encoding='utf8')
with sync_playwright() as p:
    if engine=='webkit':b=p.webkit.launch(headless=True)
    else:
        args=['--disable-background-networking','--no-first-run','--disable-sync','--disable-extensions']
        args+=['--disable-webgl','--disable-gpu'] if engine=='cpu' else ['--use-angle=swiftshader','--enable-unsafe-swiftshader']
        b=p.chromium.launch(headless=True,executable_path=os.environ.get('EDGE_PATH','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'),args=args)
    ctx=b.new_context(viewport={'width':1440,'height':900},accept_downloads=True,locale='zh-CN')
    ctx.set_offline(True);page=ctx.new_page()
    page.on('pageerror',lambda e:r['errors'].append(str(e)[:200]))
    page.on('request',lambda request:r['external'].append(request.url[:128]) if re.match('^(https?|wss?)://',request.url) else None)
    page.set_default_timeout(11000)
    el=page.locator
    wait=page.wait_for_timeout
    def click(s):page.get_by_role('button',name=s,exact=True).click()
    def shot(k):
        page.mouse.move(1,1);wait(180);page.screenshot(path=folder/(k+'.png'))
    def action(label):
        r['actions'].append(label)
        print(label,flush=True)
    try:
        page.goto(doc.as_uri());el('.mount-point canvas').wait_for();wait(600)
        assert not el('.no-model').count()
        r['renderer']=el('.mount-point').get_attribute('data-mode')
        assert r['renderer'] in ('cpu','webgl')
        assert el('.mass-block b').inner_text()=='2.878 kg'
        action('自包含页面已载入，五台组合质量正确')
        for w,h in [(1440,900),(1280,720),(960,610),(800,600),(390,844),(360,680)]:
            page.set_viewport_size({'width':w,'height':h});wait(370)
            d=page.evaluate("""()=>{const get=s=>document.querySelector(s),a=get('.review'),u=get('.parts-side')
            const invalid=[...document.querySelectorAll('button,select')].filter(b=>!b.textContent.trim()&&!b.getAttribute('aria-label')&&!b.title).length
            return {width:innerWidth,height:innerHeight,scroll:a.scrollWidth-a.clientWidth,side:u.scrollWidth-u.clientWidth,
              vertical:u.scrollHeight-u.clientHeight,invalid,buttons:document.querySelectorAll('button').length,
              view:get('.mount-point').clientWidth,canvas:get('.mount-point canvas').width}}""")
            d['overlap']=page.evaluate("""()=>{const [a,b]=['.part-target span','.mass-target span'].map(s=>document.querySelector(s).getBoundingClientRect())
            return Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))*Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top))}""")
            assert d['overlap']==0,d
            r['layouts'].append(d)
            assert d['scroll']<=1 and d['side']<=1 and not d['invalid'] and d['canvas']>0,d
            if w in [1440,800,390]:shot(str(w))
        page.set_viewport_size({'width':1440,'height':900});wait(460)
        click('四台');wait(300)
        assert el('.mass-block b').inner_text()=='1.982 kg'
        assert '—' in el('button.part-row').nth(1).inner_text()
        click('五台含 J1');wait(260)
        for k in [0,1,2,3,4,5]:
            el('button.part-row').nth(k).click()
            assert ('J%d'%k) in el('.part-spec h3').inner_text()
        action('两份清单和六个关节可切换')
        el('button.part-row').nth(3).click()
        prior=el('.center-values').inner_text()
        click('分解');wait(780)
        assert prior==el('.center-values').inner_text()
        assert el('.dash-lines line').evaluate_all("a=>a.filter(x=>getComputedStyle(x).visibility==='visible').length")==4
        shot('separate');click('查看局部');wait(490);shot('detail')
        click('合拢');wait(540);click('重置视角');wait(410)
        click('质心');el('.mass-target span').wait_for(state='hidden')
        click('质心');el('.mass-target span').wait_for(state='visible')
        el('select[aria-label=观察方向]').select_option('2');wait(350)
        click('重置视角');click('网格');click('网格')
        action('分解只影响可视位置，质心数值未变，可恢复装配')
        click('播放');wait(1080);click('暂停')
        assert float(el('input[type=range]').input_value())>0
        click('估算说明')
        assert el('dialog').is_visible() and el('dialog a').count()==2
        page.keyboard.press('Escape');wait(130)
        el('input[type=file]').set_input_files(str(sample))
        wait(650)
        print('Import',el('.timeline-head strong').inner_text(),el('.review-toast').all_text_contents(),r['errors'],flush=True)
        el('.timeline-head strong').get_attribute('title')
        page.wait_for_function("document.querySelector('.timeline-head strong')?.textContent==='Relay-demo.csv'")
        assert el('.timeline-head strong').inner_text()==sample.name
        with page.expect_download(timeout=13000) as export:
            el('.export-btn').click()
        download=export.value
        download.save_as(folder/'com.csv')
        lines=list(csv.reader((folder/'com.csv').read_text(encoding='utf8').splitlines()))
        assert len(lines)==len(sample.read_text(encoding='utf-8-sig').splitlines())
        assert all(len(row)==11 and all(math.isfinite(float(x)) for x in row) and float(row[1])==2.878 for row in lines[1:])
        r['records']=len(lines)-1
        el('input[type=file]').set_input_files(str(folder/'com.csv'));wait(290)
        assert '请选择由 Relay' in el('.review-toast').inner_text()
        assert el('.timeline-head strong').inner_text()==sample.name
        click('恢复演示');wait(340)
        assert el('.timeline-head strong').inner_text()=='六轴联动演示'
        assert el('.mass-block b').inner_text()=='2.878 kg'
        action('导入原轨迹、导出质量表、拒绝错误表头和恢复演示均通过')
        assert not r['errors'] and not r['external'],r
        r['ok']=True
    except Exception as exc:
        r['error']=str(exc)[:520]
        try:shot('failure')
        except Exception:pass
        raise
    finally:
        save();ctx.close();b.close()
