"""Render a silent walkthrough of real offline controls. Takes local paths only."""
from pathlib import Path
from datetime import datetime,timezone,timedelta
from playwright.sync_api import sync_playwright
import time,os,sys,subprocess,math,shutil
doc=Path(sys.argv[1]).resolve()
out=Path(sys.argv[2]).resolve();out.mkdir(exist_ok=True,parents=True)
video=out/'walk.mp4'
ff=sys.argv[3] if len(sys.argv)>3 else 'ffmpeg'
name='record'
fps=25
width,height=1440,900
with sync_playwright() as p:
    browser=p.webkit.launch(headless=True)
    ctx=browser.new_context(locale='zh-CN',viewport={'width':width,'height':height})
    ctx.set_offline(True)
    page=ctx.new_page()
    page.set_default_timeout(8500)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)[:160]))
    epoch=datetime.now(timezone.utc).replace(microsecond=0)
    page.clock.install(time=epoch)
    page.clock.pause_at(epoch+timedelta(seconds=1))
    page.goto(doc.as_uri(),wait_until='load')
    page.clock.run_for(1400)
    page.evaluate('document.fonts.ready')
    page.evaluate("""()=>{
      const wrapper=document.createElement('div')
      wrapper.id='demo-pointer'
      wrapper.style='position:fixed;top:0;left:0;z-index:10000;pointer-events:none;display:none;will-change:transform'
      wrapper.innerHTML='<svg width="44" height="44" viewBox="-20 -20 44 44"><circle class="cursor-ring" opacity="0" r="16" fill="#e0799863" stroke="#cb628e" stroke-width="1.2"/><path d="M0 0 2 18l4.3-4.6 3.65 7.2 3.2-1.6-3.55-7.2 6.4-.55Z" fill="#fff" stroke="#10131b" stroke-width="1.5" stroke-linejoin="round"/></svg>'
      document.body.appendChild(wrapper)
      new MutationObserver(()=>{
        const root=document.querySelector('dialog[open]')||document.body
        if(wrapper.parentNode!==root)root.appendChild(wrapper)
      }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open']})
      document.addEventListener('pointermove',e=>{wrapper.style.display='block';wrapper.style.transform='translate('+(e.clientX-20)+'px,'+(e.clientY-20)+'px)'},true)
      document.addEventListener('pointerdown',()=>wrapper.firstChild.firstChild.setAttribute('opacity',1),true)
      document.addEventListener('pointerup',()=>wrapper.firstChild.firstChild.setAttribute('opacity',0),true)
    }""")
    page.clock.run_for(200)
    started=time.perf_counter()
    count=0;last=(850,590)
    proc=subprocess.Popen([str(ff),'-nostdin','-v','error','-y','-f','image2pipe','-framerate',str(fps),'-vcodec','png','-i','-','-vcodec','libx264','-threads','4','-crf','16','-pix_fmt','yuv420p','-preset','fast','-movflags','+faststart','-an',str(video)],stdin=subprocess.PIPE,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    def frame():
        global count
        page.clock.run_for(40)
        png=page.screenshot(type='png',timeout=12000)
        proc.stdin.write(png)
        if count%50==0:
            (out/(name+'-'+str(count)+'.png')).write_bytes(png)
            print(count,round(time.perf_counter()-started,1),flush=True)
        count+=1
    def hold(frames):
        for _ in range(frames):frame()
    def pos(selector,x=.5,y=.5):
        rect=page.locator(selector).first.bounding_box()
        return rect['x']+rect['width']*x,rect['y']+rect['height']*y
    def move(target,frames=13):
        global last
        a,b=last
        if isinstance(target,str):target=pos(target)
        for i in range(1,frames+1):
            t=(1-math.cos(i*math.pi/frames))/2
            page.mouse.move(a*(1-t)+target[0]*t,b*(1-t)+target[1]*t)
            frame()
        last=target
    def hit(target,frames=14,settle=5):
        move(target,frames)
        page.mouse.down();hold(3);page.mouse.up();hold(settle)

    def snap(filename):
        page.screenshot(path=out/(filename+'.png'))
    def turn(view,frames=26):
        page.evaluate("""v=>{
          const item=document.querySelector('.viewport+*')&&document.querySelector('select[aria-label="观察视角"]')
          item.value=v
          item.dispatchEvent(new Event('change',{bubbles:true}))
        }""",view)
        hold(frames)
    try:
        hold(22)
        hit('.joint-tabs button:last-child',13,30)
        assert page.locator('.load-value').count()==6
        snap('load-view')
        hit('.load-open',12,20)
        hit('.load-table button[data-axis="2"]',12,30)
        snap('load-breakdown')
        hit('.load-views button:nth-child(5)',12,30)
        snap('load-materials')
        hit('.load-views button:nth-child(4)',13,12)
        hit('.load-layout .load-chips button:nth-child(2)',13,20)
        hit('.load-dialog footer .primary',14,18)
        move((691,485),12)
        hold(25)
        assert page.locator('.payload-mark').is_visible()
        snap('load-offset')
        hit('.topbar nav button:nth-child(4)',14,15)
        hit('.joint-tabs button:last-child',13,10)
        hit('.load-open',12,13)
        hit('.load-views button:nth-child(3)',12,22)
        snap('load-peak')
        hit('.peak-table button:nth-child(3)',11,21)
        assert float(page.locator('.transport input').input_value())>0
        hit('.play',14,32)
        hit('.topbar nav button:nth-child(1)',12,15)
        hit('.load-foot button:last-child',14,12)
        hit('.load-reset',12,5)
        hit('.load-reset',5,10)
        hit('.load-dialog footer .primary',12,9)
        hit('.joint-tabs button:first-child',13,15)
        hit('[aria-label=展开状态岛]',12,19)
        page.keyboard.press('Escape')
        move('select[aria-label=观察视角]',16)
        turn('侧视')
        turn('俯视')
        turn('正视')
        turn('斜视',24)
        hit('button[aria-label=皮肤库]',13,18)
        snap('library')
        hit('button[aria-label=应用樱铠]',14,18)
        move((865,400),11)
        hold(15)
        snap('costume')
        page.mouse.down()
        move((680,328),24)
        page.mouse.up()
        hold(20)
        hit('[aria-label=重置视角]',12,20)
        hit('[aria-label=电机模型]',12,15)
        page.evaluate("Array.from(document.querySelectorAll('dialog button')).find(x=>x.textContent.startsWith('J5')).click()")
        hold(27)
        snap('drive')
        page.keyboard.press('Escape')
        hold(16)
        hit('.topbar nav button:nth-child(2)',14,15)
        hit('.topbar nav button:nth-child(3)',12,18)
        hit('.profiles button:nth-child(1)',13,13)
        hit('.mapping .page-title .primary',13,19)
        move((603,388),10)
        page.keyboard.down('d');hold(24);page.keyboard.up('d');hold(7)
        page.keyboard.down('w');hold(20);page.keyboard.up('w');hold(7)
        page.keyboard.down('e');hold(26);page.keyboard.up('e');hold(14)
        hit('.topbar nav button:nth-child(5)',15,25)
        hit('.lib-tools button:nth-child(2)',12,22) if page.locator('.lib-tools button:nth-child(2)').count() else hold(15)
        move('.lib-add',11)
        sample=Path(__file__).resolve().parents[1]/'project/examples/bracket.step'
        page.locator('.lib-layout input[type=file]').set_input_files(sample)
        for _ in range(14):
            if '80 × 45 × 12' in page.locator('.lib-size').inner_text():break
            hold(3)
        assert '80 × 45 × 12' in page.locator('.lib-size').inner_text()
        hold(30);snap('step')
        hit('.topbar nav button:nth-child(4)',12,21)
        hit('.topbar nav button:nth-child(1)',12,15)
        hit('[aria-label=切换主题]',18,23)
        move((808,501),13)
        hold(12)
        snap('night')
        assert not errors,errors
    finally:
        proc.stdin.close()
        code=proc.wait(timeout=40)
        ctx.close();browser.close()
    assert code==0
    print('Done',count,count/fps,round(time.perf_counter()-started,2))
