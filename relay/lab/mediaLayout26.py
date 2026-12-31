"""检查视频面板的按钮和文字边界，仅在隔离环境绘制合成画面。
python -B -X utf8 relay/lab/mediaLayout26.py docs 新结果目录 edge
把 edge 换成 webkit 可检查不需要视频编码的分支。
"""
from pathlib import Path
import sys,json

if not __debug__:raise SystemExit("请勿使用 -O 禁用校验")
from playwright.sync_api import sync_playwright,expect
from media26 import browser_temp,browser_for,server,session,drained
from media_probe26 import snapshot

out=Path(sys.argv[2]).resolve()
out.mkdir(exist_ok=False)
sizes=[(1440,900),(900,630),(820,520),(390,844),(320,568),(640,320)]
with browser_temp(out),server(sys.argv[1]) as base,sync_playwright() as pw:
 engine=sys.argv[3] if len(sys.argv)>3 else 'edge'
 browser=browser_for(pw,engine)
 errors=[]
 ctx=session(browser,base+'relay/#video',False,errors)
 page=ctx.new_page()
 page.set_default_timeout(9500)
 page.on('pageerror',lambda e:errors.append("页面异常"))
 page.goto(base+'relay/#video',wait_until='domcontentloaded')
 panel=page.locator('dialog[data-panel=video]')
 cmd=lambda key:panel.locator('[data-cmd="video-'+key+'"]')
 state=lambda value:expect(panel.locator('[data-video-state]')).to_have_attribute('data-video-state',value,timeout=17000)
 records=[]
 def measure(name,full=True):
  test=sizes if full else [sizes[0],sizes[-2]]
  for w,h in test:
   page.set_viewport_size(dict(width=w,height=h))
   page.evaluate('document.fonts.ready')
   page.wait_for_timeout(145)
   data=panel.evaluate("""d=>{
     let b=d.querySelector('.vd-body'),s=d.querySelector('.vd-stage:not([hidden])'),bounds=b.getBoundingClientRect()
     let bad=[]
     for(const e of [d,...d.querySelectorAll('*')]){
       if(!(e instanceof HTMLElement)||!e.clientWidth||e.hidden)continue
       if(e.scrollWidth>e.clientWidth+2&&!e.matches('canvas,video,input'))
          bad.push([e.className,'x',e.scrollWidth-e.clientWidth])
       if(e.scrollHeight>e.clientHeight+2&&e.matches('.vd-overlay,.vd-intro,.vd-actions,button'))
          bad.push([e.className,'y',e.scrollHeight-e.clientHeight])
       if(e.matches('button[data-cmd="video-stop"],button[data-cmd="video-record"],button[data-cmd="video-discard-confirm"],button[data-cmd="video-cancel"]')){
         let r=e.getBoundingClientRect()
         if(r.bottom>bounds.bottom+1||r.top<bounds.top-1)bad.push([e.dataset.cmd,'hidden',r.bottom-bounds.bottom])
       }
     }
     return {bad,width:Math.round(s.getBoundingClientRect().width),height:Math.round(s.getBoundingClientRect().height),
       scroll:b.scrollHeight-b.clientHeight,focus:document.activeElement.dataset.cmd}
    }""")
   records.append([name,w,h,data])
   if data['bad']:print(name,w,h,data['bad'][:3])
   if w in (1440,320) or data['bad']:page.screenshot(path=out/(name+'-'+str(w)+'.jpg'),quality=92,animations='disabled')
  page.set_viewport_size(dict(width=1440,height=900))
 try:
  state('idle')
  measure('idle')
  cmd('pattern').click()
  state('preview')
  measure('preview')
  if engine=='edge':
   cmd('record').click()
   state('recording')
   measure('recording')
   cmd('stop').click()
   state('review')
   measure('clip')
   cmd('play').click()
   page.wait_for_function("document.querySelector('.vd-local video').currentTime>.15")
   page.keyboard.press('Escape')
   expect(cmd('keep')).to_be_visible()
   measure('confirm')
   cmd('keep').click()
   expect(cmd('download')).to_be_visible()
   cmd('discard').click()
   cmd('discard-confirm').click()
   state('idle')
  else:cmd('cancel').click()
  cmd('close').click()
  drained(page)
  page.locator('[title="切换至深色"]').first.click()
  page.keyboard.press('Control+k')
  page.locator('.spot-entry input').fill('视频观察')
  page.keyboard.press('Enter')
  state('idle')
  measure('dark',False)
  cmd('pattern').click()
  state('preview')
  measure('dark-preview',False)
  cmd('close').click()
  data=drained(page)
  assert data['calls']==0 and not errors
  assert all(not item[-1]["bad"] for item in records), "存在面板溢出或操作不可见"
  print(engine,'checked',len(records),'issues',sum(bool(r[-1]['bad']) for r in records),'faults',errors)
 except Exception:
  page.screenshot(path=out/'failed.jpg',quality=90)
  raise
 finally:
  (out/'summary.json').write_text(json.dumps(dict(checks=records,errors=errors,media=snapshot(page)),ensure_ascii=False,indent=2),encoding='utf8')
  ctx.close();browser.close()
