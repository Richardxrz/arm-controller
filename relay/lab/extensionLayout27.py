"""本地扩展中心的视觉和交互布局测试。无设备权限。"""
from pathlib import Path
import sys, json

if not __debug__:raise SystemExit("请开启 Python 断言。")
from playwright.sync_api import sync_playwright,expect
from media26 import browser_temp,browser_for,server,session,drained

out=Path(sys.argv[2]).resolve()
out.mkdir(exist_ok=False)
sizes=[(1440,900),(1190,720),(900,630),(831,520),(780,440),(640,320),(480,680),(390,844),(320,568)]
engine=sys.argv[3] if len(sys.argv)>3 else 'edge'
with browser_temp(out),server(sys.argv[1]) as base,sync_playwright() as pw:
 b=browser_for(pw,engine)
 errors=[]
 c=session(b,base+'relay/#extensions',False,errors)
 page=c.new_page()
 page.set_default_timeout(11000)
 page.on('pageerror',lambda e:errors.append('页面异常'))
 page.goto(base+'relay/#extensions',wait_until='domcontentloaded')
 dialog=page.locator('dialog[data-panel=extensions]')
 cmd=lambda key:dialog.locator('[data-cmd="extension-'+key+'"]')
 expect(dialog).to_be_visible(timeout=23000)
 records=[]
 def measure(name,wide=True):
  for w,h in sizes if wide else (sizes[0],sizes[-1]):
   page.set_viewport_size(dict(width=w,height=h))
   page.evaluate('document.fonts.ready')
   page.wait_for_timeout(105)
   data=dialog.evaluate("""d=>{
      const bad=[], scroll=d.querySelector('.ex-scroll')
      for(const e of [d,...d.querySelectorAll('*')]){
        if(!(e instanceof HTMLElement)||e.hidden||!e.clientWidth)continue
        if(e.scrollWidth>e.clientWidth+2&&!e.matches('input,select'))bad.push([e.tagName,e.className,'x',e.scrollWidth-e.clientWidth])
        if(e.scrollHeight>e.clientHeight+2&&e.matches('button,.sheet-head,.sheet-tools'))bad.push([e.className,'y',e.scrollHeight-e.clientHeight])
      }
      const box=d.getBoundingClientRect()
      if(box.left<0||box.top<0||box.bottom>innerHeight||box.right>innerWidth||scroll.clientHeight<65)bad.push(['dialog',Math.round(box.bottom),innerHeight,scroll.clientHeight])
      return {bad,scrollTop:scroll.scrollTop,height:scroll.clientHeight,w:box.width,theme:document.querySelector('.application')?.dataset.theme}
    }""")
   records.append([name,w,h,data])
   if data['bad']:print(name,w,h,data['bad'][:4],flush=True)
   if w in (320,1440) or data['bad']:
    page.screenshot(path=out/(name+'-'+str(w)+'.jpg'),quality=92,animations='disabled')
  page.set_viewport_size(dict(width=1440,height=900))
 try:
  expect(dialog.locator('[data-ex-value]')).to_have_count(3)
  measure('start')
  dialog.locator('[data-ex-preset="1"]').click()
  measure('second',False)
  cmd('edit').click()
  cmd('name').fill('温湿度与光照的卡片模板大尺寸中文名称换行测量面板'[:30])
  cmd('title').fill('温度监控长标题用于检测换行和卡片宽度'[:24])
  for i in range(3):cmd('add-card').click()
  measure('edit')
  cmd('preview').click()
  expect(cmd('apply')).to_be_visible()
  measure('preview')
  cmd('apply').click()
  measure('installed')
  cmd('toggle').click()
  measure('disabled',False)
  cmd('remove').click()
  measure('remove',False)
  cmd('stay').click()
  cmd('close').click()
  expect(dialog).to_have_count(0)
  page.locator('[title="切换至深色"]').first.click()
  page.keyboard.press('Control+k')
  page.locator('.spot-entry input').fill('扩展中心')
  page.keyboard.press('Enter')
  expect(dialog).to_be_visible()
  measure('dark',True)
  cmd('close').click()
  final=drained(page)
  assert final['calls']==0 and not errors
  assert all(not r[-1]['bad'] for r in records),'面板布局异常'
  print(engine,'checked',len(records),'issues',sum(bool(row[-1]['bad']) for row in records),'errors',errors)
 except Exception:
  page.screenshot(path=out/'failed.jpg',quality=90)
  print('errors',errors)
  raise
 finally:
  (out/'summary.json').write_text(json.dumps(dict(checks=records,errors=errors),ensure_ascii=False,indent=2),encoding='utf8')
  c.close()
  b.close()
