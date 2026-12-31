"""测量合成手柄读取间隔与页面绘制间隔。使用本地临时上下文。"""
from playwright.sync_api import sync_playwright,expect
import sys,json,hashlib,math,statistics
if len(sys.argv)<3:raise SystemExit('python pad_speed.py 页面路径 验证目录 normal sweep')
from pathlib import Path
def values(times):
    dt=[b-a for a,b in zip(times,times[1:])]
    return {'n':len(times),'elapsedMs':round(times[-1]-times[0],1),'medianMs':round(statistics.median(dt),2),
        'p95Ms':round(sorted(dt)[math.ceil(len(dt)*.95)-1],2),'maxMs':round(max(dt),2),
        'perSec':round(1000/statistics.mean(dt),2)}
src=Path(sys.argv[1]).resolve()
target=Path(sys.argv[2])
target.mkdir(exist_ok=True,parents=True)
with sync_playwright() as pw:
 for engine in ('edge','webkit'):
    b=pw.webkit.launch() if engine=='webkit' else pw.chromium.launch(channel='msedge',args=['--no-first-run','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    c=b.new_context(offline=True,locale='zh-CN',viewport={'width':1440,'height':900},reduced_motion='reduce')
    c.add_init_script("""(()=>{
     const t=window.measured={calls:[],frames:[],timer:[]}
     Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>{
        t.calls.push(performance.now())
        return [{index:0,connected:true,timestamp:performance.now(),axes:[.1,.22,-.76,.9],
          buttons:Array.from({length:17},(_,j)=>({value:j%2,pressed:!!(j%2)})),mapping:'standard'}]
     }})
     const step=()=>{t.frames.push(performance.now());requestAnimationFrame(step)};requestAnimationFrame(step)
     setInterval(()=>t.timer.push(performance.now()),33)
    })()""")
    p=c.new_page()
    p.set_default_timeout(24000)
    p.goto(src.as_uri());p.get_by_role('button',name='设备中心',exact=True).click()
    p.get_by_role('button',name='输入观察',exact=True).click()
    p.get_by_role('button',name='开始观察',exact=True).click()
    expect(p.locator('.input-lab .pad-keys')).to_be_visible(timeout=12000)
    p.wait_for_timeout(1000)
    results={'browser':engine,'sha256':hashlib.sha256(src.read_bytes()).hexdigest(),'modes':{}}
    for mode in sys.argv[3:] or ['normal']:
        if mode=='simple':
            p.add_style_tag(content='.input-lab,.input-lab::backdrop{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}')
            p.wait_for_timeout(600)
        if mode=='bare':
            p.add_style_tag(content='.application> *:not(dialog){visibility:hidden!important}.input-lab{background:white!important}')
            p.wait_for_timeout(600)
        if mode=='sweep':
            p.evaluate("""window.sweep=setInterval(()=>{let k=window.measured.calls.length;Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>{let now=performance.now();window.measured.calls.push(now);return [{index:0,connected:true,timestamp:now,axes:[Math.sin(k/5),-0.48,Math.cos(k/6),.42],buttons:Array.from({length:17},(_,i)=>({value:(i+k)%3===0?1:0,pressed:(i+k)%3===0})),mapping:'standard'}]}})},35)""")
        obs=p.evaluate("""async()=>{
           Object.values(window.measured).forEach(a=>a.length=0)
           await new Promise(r=>setTimeout(r,5000))
           return JSON.parse(JSON.stringify(window.measured))
        }""")
        r={k:values(v) if len(v)>1 else {'n':len(v)} for k,v in obs.items()}
        print(engine,mode, r,flush=True)
        results['modes'][mode]=r
    (target/(engine+'.json')).write_text(json.dumps(results,indent=2),encoding='utf8')
    b.close()
