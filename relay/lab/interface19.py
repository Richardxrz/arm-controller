"""验证最终离线包中的外观、工作台快捷操作和项目文件。使用独立浏览器上下文。"""
import argparse
import hashlib
import json
import os
from pathlib import Path

from playwright.sync_api import sync_playwright, expect

expect.set_options(timeout=23000)

def launch(driver,engine):
 if engine=='webkit':return driver.webkit.launch()
 args=['--no-first-run','--use-angle=swiftshader','--enable-unsafe-swiftshader']
 return driver.chromium.launch(channel='msedge' if engine=='edge' else None,args=args)

def check_shell(engine,url):
 with sync_playwright() as pw:
  browser=launch(pw,engine)
  ctx=browser.new_context(offline=True,viewport={'width':1440,'height':900},color_scheme='light',reduced_motion='reduce',locale='zh-CN')
  p=ctx.new_page()
  p.set_default_timeout(23000)
  done=[];errors=[];issues=[]
  p.on('pageerror',lambda e:errors.append(str(e)[:120]))
  p.on('request',lambda r:errors.append(r.url[:110]) if r.url.startswith(('http:','https:','ws:','wss:')) else None)
  def ok(k):print(engine,k,flush=True);done.append(k)
  def btn(title):return p.get_by_role('button',name=title,exact=True)
  def click(title):btn(title).click()
  def go(q):
   p.keyboard.press('Control+k')
   field=p.get_by_role('combobox',name='搜索命令');expect(field).to_be_visible()
   field.fill(q);p.keyboard.press('Enter')
  def attr(name,value):expect(p.locator('html')).to_have_attribute('data-'+name,value)
  def mode(choice):
   p.locator('.look-panel').get_by_role('button',name=choice,exact=True).click()
  def geom():
   return p.evaluate("""()=>{
    let q=s=>document.querySelector(s), b=n=>n.getBoundingClientRect()
    const header=b(q('.topbar')),island=b(q('.island')),nav=b(q('.topbar nav')),actions=b(q('.top-actions')),logo=b(q('.topbar .identity'))
    function intersect(a,b){return Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))*Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top))}
    const parts={logo,nav,island,actions}
    const bugs=[]
    for(let [k,m] of Object.entries(parts)){
      if(m.left<-.5||m.top<-.5||m.right>innerWidth+.5||m.bottom>header.bottom+1)bugs.push([k,'outside',m.left,m.right,m.bottom,header.bottom])
      for(let [n,o] of Object.entries(parts))if(k<n&&intersect(m,o)>2)bugs.push([k,n,Math.round(intersect(m,o))])
    }
    for (const el of document.querySelectorAll('dialog[open],dialog[open] .sheet-scroll,.topbar nav:not([hidden]),.island.expanded .island-details')){
      if(el.scrollWidth>el.clientWidth+2)bugs.push([el.className,'scrolls',el.clientWidth,el.scrollWidth])
    }
    return bugs
   }""")
  try:
   p.goto(url,timeout=60000)
   expect(p.locator('.version')).to_have_text('v0.20.0')
   attr('scenery','sakura')
   click('主题库');mode('极光夜');attr('theme','dark');attr('scenery','aurora')
   assert not p.evaluate("localStorage.getItem('relay.appearance.v1')")
   compare=btn('按住对比');compare.focus();p.keyboard.down('Space');attr('scenery','sakura');p.keyboard.up('Space');attr('scenery','aurora')
   p.keyboard.press('Escape');attr('theme','light');attr('scenery','sakura')
   assert not p.evaluate("localStorage.getItem('relay.appearance.v1')")
   ok('主题预览与对比，取消不写入')
   click('主题库')
   for name,key in zip(['樱花粉','冰川蓝','松林雾','极光夜','杏橙落日','石墨灰'],['sakura','glacier','cedar','aurora','dusk','graphite']):
    mode(name);attr('scenery',key)
   mode('冰川蓝');mode('材质 钛银')
   p.get_by_text('换主题时保留材质',exact=True).click()
   mode('松林雾')
   expect(btn('材质 钛银')).to_have_attribute('aria-pressed','true')
   mode('强调色 #8064de');mode('系统');p.emulate_media(color_scheme='dark',reduced_motion='reduce')
   attr('theme','dark')
   mode('存为新主题');p.get_by_label('主题名称',exact=True).fill('试用主题')
   mode('保存');mode('应用主题')
   p.reload(timeout=50000);attr('theme','dark');attr('scenery','cedar')
   cur=p.evaluate("JSON.parse(localStorage.getItem('relay.appearance.v1'))")
   assert cur['finish']=='钛银' and cur['accent']=='#8064de' and cur['scheme']=='auto',cur
   p.emulate_media(color_scheme='light',reduced_motion='reduce');attr('theme','light')
   ok('六套主题、自定义颜色、保留材质、系统外观与持久化')
   go('主题库');mode('恢复原版');mode('试用主题');attr('scenery','cedar')
   mode('删除 试用主题');mode('删除');mode('恢复原版');mode('应用主题')
   attr('scenery','sakura')
   click('展开状态岛')
   expect(p.locator('.island.expanded')).to_be_visible()
   click('控制中心 · 网格');assert not p.evaluate("JSON.parse(localStorage.getItem('relay.v1.preferences')).grid")
   click('控制中心 · 网格')
   p.keyboard.press('Escape')
   expect(p.locator('.island.expanded')).to_have_count(0)
   ok('控制中心开关、我的主题存删、恢复原版')
   go('输入映射');expect(p.locator('.mapping')).to_be_visible()
   go('J4');expect(p.locator('.joint-inspector[data-joint="4"]')).to_be_visible()
   go('侧视');expect(p.get_by_label('观察视角',exact=True)).to_have_value('侧视')
   go('采样诊断');expect(p.get_by_role('dialog',name='采样诊断')).to_be_visible();p.keyboard.press('Escape')
   go('夜间');attr('theme','dark');go('切换至浅色');attr('theme','light')
   go('极光夜');attr('scenery','aurora');p.keyboard.press('Escape');attr('scenery','sakura')
   p.keyboard.press('Control+k');query=p.get_by_role('combobox',name='搜索命令')
   query.fill('abc________xyz');expect(p.locator('.spot-empty')).to_be_visible();p.keyboard.press('Escape')
   ok('搜索跨页、关节、视角、诊断、主题及空结果')
   go('自定义工具栏')
   click('上移主题库');click('固定采样诊断');click('完成')
   expect(p.locator('.pinned').first).to_have_attribute('aria-label','主题库')
   p.reload(timeout=50000)
   expect(p.locator('.pinned').first).to_have_attribute('aria-label','主题库')
   ok('自定义工具栏，五项重排与持久化')
   for w,h in [(1920,1080),(1440,900),(1350,850),(1220,700),(1201,750),(1110,700),(1024,768),(970,700),(966,600),(924,720),(814,640),(768,595),(741,640),(740,550),(670,460),(620,620),(550,610),(480,690),(461,810),(430,760),(390,844),(375,667),(360,670),(320,640)]:
    p.set_viewport_size({'width':w,'height':h});p.wait_for_timeout(100)
    problems=geom()
    if problems:issues.append((w,h,problems))
    if w in [320,390,740,768,814,1024,1440]:
     click('展开状态岛')
     panel=p.locator('.island.expanded')
     p.wait_for_timeout(170)
     bb=panel.bounding_box()
     if bb['x']<-1 or bb['x']+bb['width']>w+1 or bb['y']+bb['height']>h+1:issues.append([w,h,'center',bb])
     p.keyboard.press('Escape')
     click('主题库')
     if (problems:=geom()):issues.append([w,h,'theme',problems])
     p.keyboard.press('Escape')
   print('layouts',issues,flush=True)
   assert not issues
   ok('24 种尺寸，无工具栏重叠，抽检抽屉与控制中心')
   assert not errors,errors
  except Exception as e:
   print(engine,'failure',str(e)[:650],flush=True)
   try:p.screenshot(path='shell/'+engine+'-failed.jpg',timeout=30000)
   except:pass
   raise
  finally:
   Path('shell/'+engine+'-ui.json').write_text(json.dumps(dict(done=done,errors=errors,issues=issues),ensure_ascii=False,indent=2),encoding='utf8')
   browser.close()

def glass(engine,url,full=True):
 with sync_playwright() as pw:
  b=launch(pw,engine)
  p=b.new_page(offline=True,viewport={'width':1440,'height':900},color_scheme='light',locale='zh-CN')
  p.set_default_timeout(27000)
  errors=[]; tests=[]; path=Path('glass');path.mkdir(exist_ok=True)
  p.on('pageerror',lambda e:errors.append(str(e)[:120]))
  p.on('request',lambda r:errors.append(str(r.url[:200])) if r.url.startswith(('http:','https:','ws:','wss:')) else None)
  def btn(n):return p.get_by_role('button',name=n,exact=True)
  def shot(n,wait=500):
   p.wait_for_timeout(wait)
   p.screenshot(path=str(path/(engine+'-'+n+'.jpg')),quality=95,type='jpeg')
   print(engine,n,flush=True)
  def theme(n):
   btn('主题库').click()
   p.locator('.look-panel').get_by_role('button',name=n,exact=True).click()
   btn('应用主题').click()
   p.mouse.move(0,0)
   p.wait_for_function("!document.querySelector('.toast')")
  def shine():
   return p.evaluate("""()=>{
    const el=document.querySelector('[data-shine]'); if(!el)return null;
    return [el.getAttribute('aria-label'),el.style.getPropertyValue('--lx'),el.style.getPropertyValue('--ly'),getComputedStyle(el,'::before').backgroundImage,getComputedStyle(el,'::after').maskComposite,getComputedStyle(el).scale]
   }""")
  try:
   p.goto(url,timeout=60000)
   expect(p.locator('html')).to_have_attribute('data-lens','live')
   expect(btn('主题库')).to_be_visible()
   p.wait_for_timeout(1350)
   shot('start')
   loc=btn('主题库')
   loc.hover(position={'x':9,'y':13});p.wait_for_timeout(210)
   v=shine();assert v and v[0]=='主题库' and 'radial-gradient' in v[3],v
   loc.hover(position={'x':43,'y':15});p.wait_for_timeout(250)
   w=shine();assert w and v[1]!=w[1],(v,w)
   p.mouse.down();p.wait_for_function("()=>{const el=document.querySelector('[data-shine]');return el&&parseFloat(getComputedStyle(el).scale)<0.99}",timeout=6500)
   pressed=shine()
   assert pressed and pressed[-1] not in ('none','1'),pressed
   p.mouse.up();expect(btn('应用主题')).to_be_visible()
   tests.append('悬停高光跟踪、按压')
   shot('themes')
   p.get_by_role('switch',name='交互高光').click()
   expect(p.locator('html')).to_have_attribute('data-lens','still')
   btn('应用主题').click()
   loc.hover();p.wait_for_timeout(140);assert not shine()
   p.reload(timeout=60000);expect(p.locator('html')).to_have_attribute('data-lens','still')
   btn('主题库').click()
   p.get_by_role('switch',name='交互高光').click()
   btn('柔雾玻璃').click()
   assert not p.locator('html').get_attribute('data-lens')
   btn('实色面板').click()
   assert not p.locator('html').get_attribute('data-lens')
   btn('液态玻璃').click()
   btn('素灰').click()
   plain=p.evaluate("getComputedStyle(document.querySelector('.application')).backgroundImage")
   btn('柔光').click()
   slider=p.get_by_role('slider',name='底色浓度')
   slider.focus();p.keyboard.press('Home');expect(slider).to_have_value('0')
   assert plain==p.evaluate("getComputedStyle(document.querySelector('.application')).backgroundImage")
   p.keyboard.press('End');expect(slider).to_have_value('100')
   assert plain!=p.evaluate("getComputedStyle(document.querySelector('.application')).backgroundImage")
   btn('樱花粉').click();btn('应用主题').click()
   expect(p.locator('html')).to_have_attribute('data-lens','live')
   p.emulate_media(reduced_motion='reduce')
   loc.hover();p.wait_for_timeout(130);assert not shine()
   tests.append('交互高光关闭、记忆、系统减弱动态、三种面板与底色深浅')
   p.emulate_media(reduced_motion='no-preference')

   if full:
    p.wait_for_timeout(1100)
    btn('暂停波形').click()
    for i,value in enumerate([-20,36,-21,-35,-9,9]):
     btn('精确输入 J'+str(i)+' 角度').click()
     field=p.get_by_label('J'+str(i)+' 目标角度',exact=True)
     field.fill(str(value));field.press('Enter')
    p.mouse.move(0,0);shot('sakura',1100)
    for key,label in [('glacier','冰川蓝'),('cedar','松林雾'),('dusk','杏橙落日'),('aurora','极光夜'),('graphite','石墨灰')]:
     theme(label);shot(key,320)
    theme('樱花粉')
    btn('展开状态岛').click()
    shot('center',900)
    p.keyboard.press('Escape')
    p.keyboard.press('Control+k')
    shot('spot')
    p.keyboard.press('Escape')
    p.set_viewport_size({'width':320,'height':640})
    btn('主题库').click()
    shot('mobile')
    btn('收起面板预览全图').click()
    shot('preview',420)
    btn('取消').click()
    tests.append('六套外观同姿态与 320px 收起')
   assert not errors,errors
  except Exception as e:
   print(str(e)[:370],errors);shot('error');raise
  finally:
   (path/(engine+'-check.json')).write_text(json.dumps(dict(tests=tests,errors=errors),ensure_ascii=False),encoding='utf8')
   b.close()

def project_files(engine,url):
 with sync_playwright() as pw:
  browser=launch(pw,engine)
  ctx=browser.new_context(offline=True,viewport={'width':1440,'height':900},accept_downloads=True,color_scheme='light',reduced_motion='reduce',locale='zh-CN')
  p=ctx.new_page()
  p.set_default_timeout(24000)
  done=[];errors=[];dest=Path('projects');dest.mkdir(exist_ok=True)
  def manage(page):
   page.on('pageerror',lambda e:errors.append(str(e)[:180]))
   page.on('request',lambda r:errors.append(r.url[:110]) if r.url.startswith(('http:','https:','ws:','wss:')) else None)
   page.on('dialog',lambda d:d.accept())
  manage(p)
  def shot(name):
   p.wait_for_timeout(280)
   p.mouse.move(2,2)
   p.screenshot(path=str(dest/(engine+'-'+name+'.jpg')),type='jpeg',quality=94)
  def ok(k):print(engine,k,flush=True);done.append(k)
  def btn(t):return p.get_by_role('button',name=t,exact=True)
  def press(t):btn(t).click()
  def input(v,name):
   p.get_by_label('选择项目文件',exact=True).set_input_files({'name':name+'.relay','mimeType':'application/json','buffer':json.dumps(v,ensure_ascii=False).encode('utf8')})
  def export(k):
   with p.expect_download(timeout=26000) as info:press('导出项目文件')
   d=info.value;assert d.suggested_filename.endswith('.relay')
   path=dest/(engine+'-'+k+'.relay');d.save_as(path)
   return json.loads(path.read_text(encoding='utf-8-sig'))
  sheet=p.locator('.project-sheet[open]')
  def shortcut():
   p.keyboard.press('Control+Shift+s')
   expect(sheet).to_be_visible()
  def exit():
   p.keyboard.press('Escape');expect(sheet).to_have_count(0)
  try:
   p.goto(url,timeout=60000)
   expect(btn('开始录制')).to_be_enabled()
   press('开始录制')
   p.wait_for_timeout(400)
   shortcut()
   expect(btn('导出项目文件')).to_be_disabled()
   exit()
   press('精确输入 J2 角度')
   field=p.get_by_label('J2 目标角度',exact=True)
   field.fill('12.3');field.press('Enter')
   p.wait_for_timeout(180)
   press('停止录制')
   shortcut()
   expect(p.locator('.project-row')).to_have_count(1)
   got=export('demo')
   assert len(got['clips'])==1 and len(got['clips'][0]['frames'])>2
   assert sum(f[7] for f in got['clips'][0]['frames'])>=1
   assert set(got.keys())==set('format version created look profile devices routes clips'.split(' '))
   assert not ('rawKeys' in json.dumps(got) or ':\\\\' in json.dumps(got))
   shot('panel')
   ok('录制中保护、真实下载、保留切换标记与自动存档')
   input({'foo':'bad'},'错误项目')
   expect(sheet.locator('[role=alert]')).to_contain_text('兼容')
   pretend=json.loads(json.dumps(got))
   pretend['clips'][0]['frames'][1][0]=-1
   input(pretend,'错误时间')
   expect(sheet.locator('[role=alert]')).to_contain_text('时间')
   check=export('unchanged')
   assert check['clips']==got['clips']
   ok('拒绝损坏项目且原录制未变')
   v=json.loads(json.dumps(got))
   v['look'].update(wall='glacier',scheme='light',finish='钛银',wash=38)
   v['clips'][0]['name']='离线复核 1'
   v['devices'].append({'id':'node58','name':'演示节点','active':True})
   v['routes'][2].update(source='node58.0',flip=True,gain=1.25)
   v['profile']['settings']['plate']=3.9
   input(v,'项目 B');expect(btn('确认切换')).to_be_visible()
   shot('before');p.keyboard.press('Escape')
   expect(btn('导出项目文件')).to_be_enabled()
   expect(p.locator('html')).to_have_attribute('data-scenery','sakura')
   input(v,'项目 B');press('确认切换')
   expect(sheet).to_have_count(0)
   expect(p.locator('html')).to_have_attribute('data-scenery','glacier')
   expect(p.locator('.replay .clip.chosen')).to_contain_text('离线复核 1')
   shortcut()
   current=export('again')
   for k in ['clips','profile','devices','routes','look']:assert current[k]==v[k],k
   press('撤回上次项目切换');press('确认切换')
   expect(p.locator('html')).to_have_attribute('data-scenery','sakura')
   p.keyboard.press('Control+s')
   expect(sheet).to_be_visible()
   undo=export('undo')
   for k in ['clips','profile','devices','routes','look']:assert undo[k]==got[k],k
   ok('预览取消、切换项目、来源与映射重建、参数与录制往返、撤回')
   for i in range(3):
    press('立即存档')
    expect(sheet.locator('.project-status')).to_contain_text('已在本机存档')
   expect(p.locator('.project-row')).to_have_count(3)
   p.get_by_role('switch',name='本机自动存档').click()
   p.reload(timeout=60000);expect(btn('开始录制')).to_be_enabled();shortcut()
   expect(p.get_by_role('switch',name='本机自动存档')).to_have_attribute('aria-checked','false')
   expect(p.locator('.project-row')).to_have_count(3)
   expect(sheet.locator('.project-intro')).to_contain_text('0 个片段')
   p.locator('.project-load').first.click();press('确认切换')
   expect(p.locator('.replay .clips .clip')).to_have_count(2)
   shortcut();p.locator('.project-row .ib').last.click();press('确认删除')
   expect(p.locator('.project-row')).to_have_count(2)
   ok('最近三份轮换、重启按需恢复、独立开关、确认删除单份')
   for w,h in [(1280,720),(768,530),(390,844),(320,568)]:
    p.set_viewport_size({'width':w,'height':h});p.wait_for_timeout(140)
    assert not p.evaluate("""[...document.querySelectorAll('.project-sheet,.project-content,.project-row,.project-actions')].some(el=>el.scrollWidth>el.clientWidth+2)"""),w
    if w==320:shot('mobile')
   exit()
   press('展开状态岛')
   press('控制中心 · 项目与存档')
   expect(sheet).to_be_visible()
   ok('窄屏、控制中心与快捷键')
   assert not errors,errors
  except Exception as e:
   print(engine,str(e)[:380],errors,flush=True)
   try:print('panel',sheet.inner_text(timeout=950)[:330] if sheet.count() else 'closed');shot('fail')
   except:pass
   raise
  finally:
   (dest/(engine+'-results.json')).write_text(json.dumps(dict(done=done,errors=errors),ensure_ascii=False,indent=2),encoding='utf8')
   browser.close()

def main():
 ap=argparse.ArgumentParser(description=__doc__)
 ap.add_argument('--page',type=Path,default=Path(__file__).resolve().parents[1]/'project/app/dist/index.html')
 ap.add_argument('--out',type=Path,required=True)
 ap.add_argument('--engine',choices=['edge','webkit','chromium'],default='edge')
 ap.add_argument('--check',choices=['shell','glass','projects','all'],default='all')
 ap.add_argument('--gallery',action='store_true',help='额外保留六种配色的同姿态截图')
 args=ap.parse_args()
 path=args.page.resolve(strict=True)
 url=path.as_uri()
 digest=hashlib.sha256(path.read_bytes()).hexdigest()
 print(args.engine,path.name,digest,flush=True)
 args.out.mkdir(exist_ok=True,parents=True)
 os.chdir(args.out)
 Path('shell').mkdir(exist_ok=True)
 if args.check in ('all','shell'):check_shell(args.engine,url)
 if args.check in ('all','glass'):glass(args.engine,url,args.gallery)
 if args.check in ('all','projects'):project_files(args.engine,url)
 Path(args.engine+'-'+args.check+'-ok.json').write_text(json.dumps({
  'engine':args.engine,'file':path.name,'sha256':digest,'checked':args.check,'ok':True
 },ensure_ascii=False,indent=2)+'\n',encoding='utf8')

if __name__=='__main__':main()
