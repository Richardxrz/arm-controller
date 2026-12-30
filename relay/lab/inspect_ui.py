"""Offline layout, contrast and motion probes. Only the launched application is inspected."""
from pathlib import Path
import argparse,time,hashlib,sys,json
from playwright.sync_api import sync_playwright
PAINT="""() => {
 const q=s=>[...document.querySelectorAll(s)]
 const view=document.querySelector('.tab'),frame=document.querySelector('.workspace,.mapping,.replay,.device-page')
 const visible=node=>node.getClientRects().length>0 && getComputedStyle(node).visibility!=='hidden'
 const tag=n=>n.className?.baseVal||n.className||n.tagName
 const bad=[],horizontal=[],labels=[]
 const small=innerWidth<1200
 const candidates=['.topbar','.application','.tab','.workspace','.device-list','.event-list','.panel-head','.map-panel','.replay','.joint-label','.transport','.device-detail','.meter-group','.map-row','.status','.legend','.actions','.dev-label strong','.dev-label small','.event span','.clip strong','.summary h1','.topbar nav']
 const u=k=>Math.round(k*100)/100
 for(const s of candidates)for(const x of q(s)){
   if(!visible(x)||x.clientWidth===0)continue
   if(x.scrollWidth>x.clientWidth+2)bad.push([s,'width',x.scrollWidth-x.clientWidth])
   if(!small&&x.scrollHeight>x.clientHeight+2)bad.push([s,'height',x.scrollHeight-x.clientHeight])
 }
 for(const x of [document.body,document.documentElement,view,frame,...q('.topbar,.status')]){
   if(x&&x.scrollWidth>x.clientWidth+2)horizontal.push(tag(x))
 }
 for(const x of q('button,select,input:not([type=hidden]),[role=switch]')){
   if(!visible(x)||x.closest('[hidden]'))continue
   const box=x.getBoundingClientRect()
   const id=x.getAttribute('aria-label')||x.innerText?.trim()||x.closest('label')?.innerText?.trim()||x.getAttribute('aria-labelledby')||x.getAttribute('title')
   if(!id)labels.push([tag(x),x.outerHTML.slice(0,120)])
   const parent=x.closest('.panel,.topbar,.modal')
   if(box.left < -4 || box.right > innerWidth+4)horizontal.push(id||tag(x))
   if(!small && (box.top < -4 || box.bottom>innerHeight+4))bad.push([id||tag(x),'screen',u(box.bottom)])
   if(parent&&!small){
     const p=parent.getBoundingClientRect()
     if(box.left<p.left-5||box.right>p.right+5||box.bottom>p.bottom+5||box.top<p.top-5)bad.push([id||tag(x),'panel',tag(parent)])
   }
 }
 for(const c of q('.viewport canvas,.plot canvas'))if(c.clientWidth<=1||c.clientHeight<=1||!c.width||!c.height)bad.push(['zero canvas',c.width,c.height])
 const solid=['.topbar nav button span','.brand-caption','.dev-label strong','.dev-label small','.device-section h3','.joint-name span','.joint output','.event time','.event span','.monitor-note','.panel-head h2','.status span','.status b','.tag-live','.text-btn','.primary','.secondary','.summary p','.subnote','.link-line span','.notice-line','.map-cols span','.map-row output','.clip small','.clip strong','.clip-note','.setting-row p','.setting-row strong','.modal h2','.environment','.transport span','.legend button']
 const colors=[]
 const rgba=c=>{const cvs=document.createElement('canvas');cvs.width=cvs.height=1;const ct=cvs.getContext('2d');ct.fillStyle=c;ct.fillRect(0,0,1,1);return Array.from(ct.getImageData(0,0,1,1).data)}
 const blend=(fg,bg)=>fg.slice(0,3).map((v,i)=>bg[i]+(v-bg[i])*fg[3]/255)
 const lum=rgb=>rgb.slice(0,3).map(v=>v/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0)
 const seen=new Set()
 for(const s of solid)for(const x of q(s)){
   if(!visible(x)||!x.innerText?.trim()||x.disabled)continue
   let bg=[255,255,255],n=x,stack=[]
   while(n){
     const cs=getComputedStyle(n)
     stack.unshift(cs.backgroundColor)
     if(!cs.backgroundColor.endsWith(', 0)')&&cs.backgroundColor.startsWith('rgb('))break
     n=n.parentElement
   }
   const col=getComputedStyle(x).color,key=s+col+stack.join(',')
   if(seen.has(key))continue
   seen.add(key)
   for(const c of stack)bg=blend(rgba(c),bg)
   const fg=blend(rgba(col),bg)
   const a=lum(bg),b=lum(fg)
   colors.push([s,Math.round((Math.max(a,b)+.05)/(Math.min(a,b)+.05)*1000)/1000,fg.map(Math.round),bg.map(Math.round)])
 }
 return {w:innerWidth,h:innerHeight,dpr:devicePixelRatio,theme:document.querySelector('.application')?.dataset?.theme||'original',horizontal,bad,colors,labels,root:tag(frame||document.body),buttons:q('button').filter(visible).length}
}"""
MOTION="""async () => {
    const system=document.querySelector('.application')
    const open=document.querySelector('button[aria-label="工作台设置"]')
    const relax=()=>new Promise(r=>setTimeout(r,320))
    if(!system.classList.contains('reduce')){
      open.click();await relax()
      const s=document.querySelector('[role=switch][aria-label="减少动效"]')
      if(!s)throw Error('reduce switch missing')
      if(s.getAttribute('aria-checked')!=='true')s.click()
      await relax();document.querySelector('dialog [aria-label="关闭"]').click();await relax()
    }
    const issues=[]
    const inspect=async(which)=>{
        const box={};const frames=[]
        const start=performance.now()
        while(performance.now()-start<310){
          await new Promise(r=>requestAnimationFrame(r))
          const target=which==='nav'?document.querySelector('.tab'):document.querySelector('dialog')
          if(target)frames.push(getComputedStyle(target).transform)
          for(const a of document.getAnimations()){
            const e=a.effect
            if(!e?.target||a.playState!=='running')continue
            const t=e.getComputedTiming()
            if(t.duration>65&&e.getKeyframes().some(k=>k.transform||k.translate||k.scale)){
              const k=e.target.className||e.target.tagName;box[k]=Math.round(t.duration)
            }
          }
        }
        if(Object.keys(box).length)issues.push([which,box])
        const distinct=new Set(frames.filter(v=>v!=='none'))
        if(distinct.size>1)issues.push([which,'transforms',[...distinct].slice(0,3)])
    }
    open.click();await inspect('dialog')
    document.querySelector('dialog [aria-label="关闭"]').click();await relax()
    document.querySelectorAll('.topbar nav button')[1].click()
    await inspect('nav')
    if(!system.classList.contains('reduce'))issues.push(['mode missing'])
    return issues
}"""
def main():
    a=argparse.ArgumentParser();a.add_argument('html',type=Path);a.add_argument('path',type=Path)
    a.add_argument('--engine',default='webkit');a.add_argument('--view',action='store_true')
    a.add_argument('--dpr',type=float,default=1);a.add_argument('--sizes',default='1280x720,1366x768,1440x900,1920x1080,1024x640,800x600,390x844')
    a.add_argument('--theme',default='both');a.add_argument('--snap',default='1440x900')
    args=a.parse_args();target=args.path;target.mkdir(exist_ok=True,parents=True)
    result={'engine':args.engine,'page':hashlib.sha256(args.html.read_bytes()).hexdigest(),'items':[],'errors':[],'motion':[]}
    def store(): (target/('layout-'+args.engine+'.json')).write_text(json.dumps(result,ensure_ascii=False,indent=1),encoding='utf8')
    with sync_playwright() as p:
        if args.engine=='webkit':browser=p.webkit.launch(headless=True)
        else:
            extra=['--use-angle=swiftshader','--enable-unsafe-swiftshader'] if args.engine!='cpu' else ['--disable-webgl','--disable-gpu']
            browser=p.chromium.launch(headless=True,executable_path='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args=['--disable-background-networking','--no-first-run','--disable-sync',*extra])
        ctx=browser.new_context(viewport={'width':1440,'height':900},locale='zh-CN',device_scale_factor=args.dpr)
        ctx.set_offline(True);page=ctx.new_page()
        page.set_default_timeout(12000)
        page.on('pageerror',lambda e:result['errors'].append(str(e)[:140]))
        page.goto(args.html.resolve().as_uri())
        page.wait_for_selector('.viewport canvas')
        page.evaluate('document.fonts.ready')
        page.wait_for_timeout(1400)
        toggle=page.locator('button[aria-label="切换主题"]')
        variants=([0,1] if toggle.count() and args.theme=='both' else [0])
        if args.theme not in ['both','default'] and toggle.count() and page.locator('.application').get_attribute('data-theme')!=args.theme:
            toggle.click();page.wait_for_timeout(450)
        seq=['.workspace','.device-page','.mapping','.replay']
        for k in variants:
            if k:
                toggle.click()
                page.wait_for_timeout(500)
            for i,selector in enumerate(seq):
                page.locator('.topbar nav button').nth(i).click()
                page.wait_for_selector(selector)
                page.wait_for_timeout(550)
                page.mouse.move(2,2)
                for size in args.sizes.split(','):
                    w,h=map(int,size.split('x'))
                    page.set_viewport_size(dict(width=w,height=h))
                    page.wait_for_timeout(280)
                    page.evaluate('document.fonts.ready')
                    item=page.evaluate(PAINT);result['items'].append(item)
                    if size in args.snap.split(','):
                        out=target/(args.engine+'-'+item['theme']+'-'+str(i)+'-'+size+'.png')
                        page.screenshot(path=out)
                    if (item['bad'] and w>=1200) or item['horizontal'] or item['labels']: print(size,i,item['bad'][:2],item['horizontal'][:2],item['labels'][:1],flush=True)
                page.set_viewport_size(dict(width=1440,height=900))
                page.wait_for_timeout(200);store()
            page.locator('.topbar nav button').first.click()
            page.wait_for_selector('.workspace');page.wait_for_timeout(450)
            page.get_by_role('button',name='工作台设置',exact=True).click()
            page.wait_for_timeout(420)
            result['items'].append(page.evaluate(PAINT))
            page.keyboard.press('Escape');page.wait_for_timeout(420)
        if not args.view:result['motion']=page.evaluate(MOTION)
        result['values']={'F01':sum(len(x['bad'])+len(x['horizontal']) for x in result['items'] if x['w']>=1200),
                           'F02':sum(len(x['horizontal']) for x in result['items'] if x['w']<1200),
                           'F03':min(row[1] for x in result['items'] for row in x['colors']),
                           'F04':len(result['motion']) if not args.view else None,
                           'F06':sum(len(x['labels']) for x in result['items'])}
        print(result['values'],result['errors'],result['motion'][:1],flush=True)
        store()
        browser.close()
if __name__=='__main__':main()
