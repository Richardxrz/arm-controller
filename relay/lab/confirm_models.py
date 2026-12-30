from playwright.sync_api import sync_playwright,expect
from pathlib import Path
import sys,json,os
root=Path(sys.argv[3] if len(sys.argv)>3 else 'Relay.html').resolve()
Path('shots').mkdir(exist_ok=True)
Path('results').mkdir(exist_ok=True)
shots=Path('shots')
view=sys.argv[1] if len(sys.argv)>1 else 'edge'
name=sys.argv[2] if len(sys.argv)>2 else 'first'
errors=[]
with sync_playwright() as pw:
 browser=pw.webkit.launch() if view=='webkit' else pw.chromium.launch(channel='msedge',args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-first-run'])
 ctx=browser.new_context(viewport={'width':1440,'height':900},offline=True,locale='zh-CN',device_scale_factor=1)
 page=ctx.new_page()
 page.set_default_timeout(17000)
 page.on('pageerror',lambda e:errors.append(str(e)[:230]))
 page.on('request',lambda r:errors.append(r.url[:100]) if r.url.startswith(('http://','https://','ws:','wss:')) else None)
 page.on('console',lambda t:print('error',t.text[:169],flush=True) if t.type=='error' else None)
 page.goto(root.as_uri())
 def btn(s):return page.get_by_role('button',name=s,exact=True)
 def shot(s,wait=800):
  page.mouse.move(0,0);page.wait_for_timeout(wait)
  page.screenshot(path=shots/(name+'-'+s+'.jpg'),quality=92,type='jpeg',animations='disabled')
 import csv,io
 def move(selector,x):
  page.locator(selector).evaluate("""(node,x)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(node,String(x));node.dispatchEvent(new Event('input',{bubbles:true}));node.dispatchEvent(new Event('change',{bubbles:true}))}""",x)
 base=root.parent
 el=page.locator
 try:
  page.get_by_role('button',name='模型库',exact=True).click()
  expect(el('.lib-name')).to_have_text('Relay · 六轴机械臂')
  expect(el('.lib-joints input')).to_have_count(6)
  el('[data-id="payload"]').click()
  expect(el('.lib-parts')).to_have_text('35')
  expect(el('.lib-name')).to_contain_text('顶部打印接口')
  expect(el('.lib-facts')).to_contain_text('1230.91')
  el('.lib-toolbox button').nth(3).click();shot('standalone',1150)
  el('[data-id="assembly"]').click()
  expect(el('.lib-name')).to_contain_text('已挂载')
  expect(el('.lib-joints input')).to_have_count(6)
  for i in (4,5):
   sel='.lib-joints label:nth-of-type(%d) input'%(i+1)
   move(sel,30)
   assert '30' in el('.lib-joints output').nth(i).inner_text()
  shot('library')
  folder=base/'模型示例'/'已挂载-5.0'
  files=[p for p in folder.iterdir() if p.suffix.lower() in ('.urdf','.stl')]
  el('.lib-list input[type=file]').set_input_files(files)
  expect(el('.lib-name')).to_have_text('Relay-arm2-locked-5',timeout=20000)
  expect(el('.lib-joints input')).to_have_count(6)
  assert not el('.lib-warnings').count(),el('.lib-warnings').inner_text()
  shot('urdf')
  print('URDF',len(files),'files',el('.lib-size').inner_text(),el('.lib-triangles').inner_text(),flush=True)
  raw={}
  if len(sys.argv)>4:
   import time
   arm=Path(sys.argv[4]).resolve()
   started=time.perf_counter()
   el('.lib-list input[type=file]').set_input_files(arm)
   expect(el('.lib-name')).to_have_text(arm.name,timeout=55000)
   raw={'seconds':time.perf_counter()-started,'triangles':el('.lib-triangles').inner_text(),'parts':el('.lib-parts').inner_text(),'size':el('.lib-size').inner_text()}
   print('本地原 STEP',raw,flush=True)
   shot('original')
  page.goto((base/'负载示例'/'六轴负载对照.html').as_uri())
  expect(el('#desc1')).to_contain_text('1230.91 g');expect(el('#desc0')).to_contain_text('0.00 g')
  shot('compare')
  def table():
   with page.expect_download() as d:el('#export').click()
   return list(csv.DictReader(io.StringIO(d.value.path().read_text('utf-8-sig'))))
  actual=table()
  reference=list(csv.DictReader(io.StringIO((base/'负载示例'/'08-已挂载六轴负载.csv').read_text('utf-8-sig'))))
  assert len(actual)==len(reference)==2351
  diff=max(abs(float(a['J%d_B_Nm'%i])-float(b['J%d_output_Nm'%i])) for a,b in zip(actual,reference) for i in range(6))
  assert diff<1e-6
  move('#mass',0)
  expect(el('#massOut')).to_have_text('0 g')
  empty=table()
  assert all(float(x['J%d_B_minus_A_Nm'%i])==0 for x in empty for i in range(6))
  move('#mass',1300)
  expect(el('#massOut')).to_have_text('1300 g')
  el('#stat').click();el('#dyn').click()
  el('#reset').click()
  with page.expect_file_chooser() as fc:el('#read1').click()
  fc.value.set_files(base/'负载示例'/'预览-侧向.json')
  expect(el('#name1')).to_contain_text('侧向')
  el('#differences summary').click()
  expect(el('#diff')).to_contain_text('顶部打印接口 -90°')
  assert not errors,errors
  print('compare',len(actual),'max',diff,'errors',errors,flush=True)
  Path('results',name+'-models.json').write_text(json.dumps(dict(renderer=view,raw=raw,urdfFiles=len(files),poses=len(actual),delta=diff,zeroMatches=True,errors=errors),indent=2))
 except Exception as e:
  print(errors[:5],str(e)[:340])
  page.screenshot(path=shots/(name+'-fail.jpg'))
  raise
 finally:ctx.close();browser.close()