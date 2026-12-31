"""Offline, real keyboard and pointer interactions in an isolated browser."""
from pathlib import Path
import sys,hashlib,json,os
from playwright.sync_api import sync_playwright,expect
html=Path(sys.argv[1]).resolve()
engine=sys.argv[3]
out=Path(sys.argv[2])/('controls-'+engine)
out.mkdir(parents=True,exist_ok=True)
r=dict(engine=engine,ok=False,page=hashlib.sha256(html.read_bytes()).hexdigest(),actions=[],errors=[])
with sync_playwright() as p:
    b=p.webkit.launch(headless=True) if engine=='webkit' else p.chromium.launch(headless=True,executable_path=os.environ.get('EDGE_PATH','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'),args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-background-networking'])
    ctx=b.new_context(viewport={'width':1280,'height':720},locale='zh-CN')
    ctx.set_offline(True)
    page=ctx.new_page()
    page.set_default_timeout(17000)
    page.on('pageerror',lambda e:r['errors'].append(str(e)))
    btn=lambda s:page.get_by_role('button',name=s,exact=True)
    el=page.locator
    wait=page.wait_for_timeout
    def click(s):btn(s).click()
    def capture(n):page.screenshot(path=out/(n+'.png'))
    def log(s):
        print(s,flush=True);r['actions'].append(s)
    def angle(n):
        return float(el('.joint output').nth(n).inner_text().replace('°',''))
    def until(n,test):
        page.wait_for_function("""([n,t])=>{const angle=parseFloat(document.querySelectorAll('.joint output')[n].innerText);return angle===t}""",arg=[n,test],timeout=4500)
    def apply():
        click('应用映射');el('.workspace').wait_for();wait(500)
    try:
        page.goto(html.as_uri());el('.viewport canvas').wait_for();wait(600)
        click('输入映射');click('六轴键盘');wait(480)
        capture('map')
        click('配置 J2 键鼠')
        click('录入负向键');page.keyboard.press('z')
        click('录入正向键');page.keyboard.press('x')
        page.get_by_role('button',name='直接映射').click()
        capture('keys')
        click('确定')
        click('保存方案')
        page.get_by_label('方案名称',exact=True).fill('按键测试')
        click('保存')
        click('恢复默认');click('载入方案')
        click('预览方案 按键测试')
        expect(page.get_by_label('J2 输入通道',exact=True)).to_have_value('4')
        apply()
        page.keyboard.down('x');until(2,32)
        page.keyboard.down('z');until(2,0)
        page.keyboard.up('x');until(2,-32)
        page.keyboard.up('z');until(2,0)
        log('录入 Z / X，保存和重新载入，自定义正负键同时按住抵消')
        start=angle(0)
        page.keyboard.down('d');wait(410)
        page.keyboard.up('d');wait(360)
        hold=angle(0);wait(430)
        assert hold>start+3 and angle(0)==hold,(start,hold,angle(0))
        r['hold']=[start,hold,angle(0)]
        page.keyboard.down('a');wait(300)
        page.evaluate("window.dispatchEvent(new Event('blur'))");wait(360)
        post=angle(0);wait(390)
        assert post<hold-1 and angle(0)==post
        page.keyboard.up('a')
        log('按住连续转动，松开保留角度，失焦后不继续移动')
        page.keyboard.down('i');wait(245);capture('work');page.keyboard.up('i')
        click('精确输入 J0 角度');page.keyboard.down('z');wait(250);assert angle(1)==0
        page.keyboard.up('z');page.keyboard.press('Escape')
        log('焦点处于数值编辑框时，映射不接管键盘')
        click('输入映射');click('键鼠联控')
        page.get_by_label('J4 输入通道',exact=True).select_option('6')
        apply()
        page.mouse.move(129,79)
        page.mouse.down();until(4,-32)
        page.mouse.down(button='right');until(4,0)
        page.mouse.up();until(4,32)
        page.mouse.up(button='right');until(4,0)
        log('鼠标左右键组合和交替释放，四个阶段信号均正确')
        page.mouse.move(455,245);wait(310)
        before=angle(5)
        scale=el('.measure').evaluate('n=>n.style.width')
        page.mouse.wheel(0,-100);wait(760)
        assert angle(5)>before+1,(before,angle(5))
        assert el('.measure').evaluate('n=>n.style.width')==scale
        r['wheel']=[before,angle(5)]
        log('滚轮驱动 J5，未同步改变摄像机倍率')
        click('输入映射');click('恢复默认');apply()
        assert el('.joint .source-badge').count()==0
        click('模型库')
        sample=Path(__file__).resolve().parent.parent/'project/examples/bracket.step'
        el('.lib-row').first.wait_for()
        before_import=el('.lib-row').count()
        el('.lib-layout input[type=file]').set_input_files(sample)
        expect(el('.lib-row')).to_have_count(before_import+1,timeout=25000)
        page.reload()
        click('模型库')
        expect(el('.lib-row')).to_have_count(before_import+1)
        el('.lib-row').last.click()
        expect(el('.lib-size')).to_contain_text('80 × 45 × 12',timeout=25000)
        log('本地模型副本可在刷新后重新打开')
        assert not r['errors']
        r['ok']=True
    except Exception:
        capture('failure')
        raise
    finally:
        (out/'controls.json').write_text(json.dumps(r,ensure_ascii=False,indent=2),encoding='utf8')
        ctx.close();b.close()
