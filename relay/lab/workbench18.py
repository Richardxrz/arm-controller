from playwright.sync_api import sync_playwright,expect
from pathlib import Path
import sys,json,os
root=Path(sys.argv[3] if len(sys.argv)>3 else 'project/app/dist/index.html').resolve()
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
 click=lambda x:btn(x).click()
 el=page.locator
 def num(key,x):
  field=page.get_by_label(key,exact=True)
  field.fill(str(x));field.press('Tab')
 def download(label):
  with page.expect_download() as d:click(label)
  f=d.value
  return f.path().read_text(encoding='utf-8-sig')
 def test_dialog():
  assert page.evaluate('''()=>{
   for(const k of ['.load-inside','.load-views','.load-content','.load-inside footer']){
     const a=document.querySelector(k);if(!a||a.scrollWidth>a.clientWidth+2)return false
   }
   const r=document.querySelector('.load-dialog').getBoundingClientRect();
   return r.width<=innerWidth&&r.bottom<=innerHeight+1
  }''')
 try:
  page.wait_for_selector('.viewport canvas');page.evaluate('document.fonts.ready')
  page.wait_for_timeout(900)
  data=el('.viewport')
  assert data.get_attribute('data-payload')=='step'
  assert abs(float(data.get_attribute('data-grams'))-1230.91012)<.00002
  print(view,data.get_attribute('data-mode'),el('.version').inner_text(),flush=True)
  shot('start')
  click('末端装配与质量')
  expect(el('.mount-visual')).to_be_visible()
  test_dialog();shot('mount')
  click('对照照片');shot('face')
  click('侧向 -90°');expect(el('.mount-visual canvas')).to_have_attribute('data-yaw','-90')
  click('俯视');shot('turn')
  click('后侧 150°');click('前侧 30°');click('轴侧')
  click('分组与材质');shot('parts')
  el('.tool-list button').filter(has_text='顶部对接锁紧母').click()
  assert page.get_by_label('组材质').input_value()=='print'
  before=float(el('[data-tool-grams]').get_attribute('data-tool-grams'))
  page.get_by_label('组材质').select_option('al')
  assert float(el('[data-tool-grams]').get_attribute('data-tool-grams'))>before+100
  click('恢复此组')
  assert abs(float(el('[data-tool-grams]').get_attribute('data-tool-grams'))-before)<1e-6
  click('惯量张量');shot('tensor')
  assert '2.05020' in el('.tool-sheet').inner_text()
  click('称重与位置')
  num('实测总重',1500)
  num('平移 X',12.5)
  num('自填持续额定扭矩',9.9)
  page.get_by_label('等效惯量来源').select_option('reflected')
  assert abs(float(el('[data-tool-grams]').get_attribute('data-tool-grams'))-1500)<1e-6
  settings=download('导出参数');profile=json.loads(settings)
  assert profile['model']=='relay-arm2-load-v2' and profile['settings']['tool']['weighed']==1500 and profile['settings']['imMode']=='reflected'
  click('扭矩分解')
  assert '自填' in el('button[data-axis="2"]').inner_text()
  click('应用参数')
  expect(el('.load-foot')).to_contain_text('1500 g')
  click('设置末端载荷');click('清空外载');click('应用参数')
  expect(data).to_have_attribute('data-payload','manual')
  expect(data).to_have_attribute('data-grams','0')
  click('设置末端载荷');click('试算 250 g 偏心件');click('应用参数')
  expect(data).to_have_attribute('data-grams','250')
  click('设置末端载荷')
  el('.profile-actions input').set_input_files({'name':'test.json','mimeType':'application/json','buffer':settings.encode('utf8')})
  expect(el('.profile-actions')).to_contain_text('已读入参数')
  click('重置参数');click('确认重置全部参数');click('应用参数')
  expect(data).to_have_attribute('data-payload','step')
  page.wait_for_timeout(470)
  click('分析 J2 电机负载');shot('detail')
  assert '待标定' in el('button[data-axis="2"]').inner_text()
  click('计算公式');test_dialog();shot('formula')
  click('展开末端 18 组');click('显示全部 18 组')
  expect(el('.proof-rows tbody tr')).to_have_count(18)
  assert '顶部对接锁紧母' in el('.proof-rows').inner_text()
  click('收起');click('全臂随动分组')
  resid=[]
  for i in range(6):
   el('.proof .mass-links button').nth(i).click()
   resid.append(float(el('.term-grid').get_attribute('data-residual')))
  print('residual',max(resid),flush=True)
  assert max(resid)<1e-8
  el('.equation-card summary').click()
  assert '等效力臂' in el('.equation-card').inner_text()
  if view=='edge':
   for w,h in [(1024,646),(770,728),(412,820)]:
    page.set_viewport_size(dict(width=w,height=h));page.wait_for_timeout(240);test_dialog()
    click('末端载荷');test_dialog()
    click('计算公式')
   page.set_viewport_size(dict(width=1440,height=900))
  click('完成')
  for i in range(6):
   click('精确输入 J%d 角度'%i)
   el('.degree-input').fill(str([0,0,0,0,0,0][i]));el('.degree-input').press('Enter')
  page.wait_for_timeout(750)
  shot('load')
  values=[float(el('.load-value').nth(i).get_attribute('data-nm')) for i in range(6)]
  print('zero',values,flush=True)
  assert abs(values[0])<1e-6
  for i in (4,5):
   el('.joint-name').nth(i).click();shot('j'+str(i))
   assert 'J'+str(i) in el('.scene .target').inner_text()
  click('电机模型');el('.drive-list button').nth(2).click()
  el('.im-extra summary').click();shot('im')
  assert '0.025392063' in el('dialog.drives').inner_text()
  assert '0.000024796937' in el('dialog.drives').inner_text()
  click('关闭')
  click('负载分析')
  import csv,io
  table=list(csv.DictReader(io.StringIO(download('导出负载 CSV'))))
  assert len(table)>1 and len(table[0])==59
  assert all(r['J2_rated_pct']=='' and abs(float(r['payload_g'])-1230.91012)<1e-5 for r in table)
  assert all(abs(float(r[f'J{i}_output_Nm'])-float(r[f'J{i}_gravity_Nm'])-float(r[f'J{i}_motion_Nm'] or 0))<1.6e-6 for i in range(6) for r in table)
  print('csv rows',len(table),'errors',errors[:4],flush=True)
  assert not errors
  Path('results',name+'-ui.json').write_text(json.dumps(dict(platform=view,renderer=data.get_attribute('data-mode'),version=el('.version').inner_text(),
     steps=22,rows=len(table),columns=len(table[0]),formulaResiduals=resid,zeroNm=values,grams=before,errors=errors),indent=2))
 except Exception as e:
  print(errors[:5],str(e)[:340])
  page.screenshot(path=shots/(name+'-fail.jpg'))
  raise
 finally:ctx.close();browser.close()