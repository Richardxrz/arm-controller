from pathlib import Path
from playwright.sync_api import sync_playwright
import json
import hashlib,sys
pagefile=Path(sys.argv[1]).resolve()
out=Path(sys.argv[2])
out.mkdir(exist_ok=True,parents=True)
records=[]
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless=True,args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-background-networking'])
    c=b.new_context(viewport={'width':1366,'height':768},locale='zh-CN')
    c.set_offline(True)
    page=c.new_page()
    page.goto(pagefile.as_uri());page.locator('.viewport canvas').wait_for()
    wait=page.wait_for_timeout
    def click(n):page.get_by_role('button',name=n,exact=True).click()
    page.evaluate("""()=>{
      const state=()=>[!!document.querySelector('.scene.full'),!!document.querySelector('dialog[open]')]
      window.state=state;window.log=[]
      for(const event of ['pointerdown','click','keydown','cancel'])
        document.addEventListener(event,e=>{log.push([Math.round(performance.now()),event,e.target.closest('button')?.getAttribute('aria-label')??e.target.nodeName,...state()])},true)
    }""")
    wait(800)
    for i in range(6):
        page.evaluate("window.log=[]")
        click('放大视图');click('电机模型');page.keyboard.press('Escape')
        wait(200)
        v=page.evaluate('state()')
        wait(550)
        actual=page.evaluate('state()')
        print(i,v,actual,page.evaluate('log'),flush=True)
        records.append(dict(after200=v,after750=actual,events=page.evaluate('log')))
        for j in range(3):
            if not any(page.evaluate('state()')):break
            page.keyboard.press('Escape');wait(800)
        wait(250)
    b.close()

ok=all(x['after200']==[True,False] and x['after750']==[True,False] and any(e[1]=='cancel' for e in x['events']) for x in records)
(out/'escape.json').write_text(json.dumps(dict(page=hashlib.sha256(pagefile.read_bytes()).hexdigest(),runs=records,ok=ok),ensure_ascii=False,indent=2),encoding='utf8')
assert ok
