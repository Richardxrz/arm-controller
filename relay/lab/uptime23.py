"""真实计时的网页稳定性试验，仅用临时浏览器与离线示例。
例：python relay/lab/uptime23.py docs output.json --seconds 7200
运行时会占用一个独立的 Edge 实例。输出路径需为新文件，前台进程退出时关闭浏览器。
"""
from pathlib import Path
from hashlib import sha256
import argparse
import datetime as dt
import json
import math
import statistics
import sys
import time
from playwright.sync_api import sync_playwright, expect
from webperf22 import server, browser_for

def now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds')

def median_tail(data,key,n,first=False):
    return int(statistics.median([r[key] for r in (data[:n] if first else data[-n:])]))

def stats(data):
    window=max(1,min(5,len(data)//2))
    growth={}
    for key in ['heapUsed','nodes','listeners','storageBytes']:
        a,b=median_tail(data,key,window,True),median_tail(data,key,window)
        growth[key]={'first':a,'last':b,'change':b-a,'percent':round(100*(b-a)/a,3) if a else None}
    return dict(growth=growth,window=window)

def report(path,obj):
    obj['updatedAt']=now()
    tmp=path.with_name(path.name+'.writing')
    tmp.write_text(json.dumps(obj,ensure_ascii=False,indent=2),encoding='utf8')
    tmp.replace(path)

def run(args,r):
    docs=args.docs.resolve()
    index=docs/'relay/index.html'
    r['entrySHA256']=sha256(index.read_bytes()).hexdigest()
    with server(docs) as base, sync_playwright() as pw:
        browser=browser_for(pw,'cpu')
        try:
            r.update(browserVersion=browser.version)
            ctx=browser.new_context(locale='zh-CN',viewport={'width':1080,'height':720})
            ctx.add_init_script("""(()=>{
              for(const k of ['serial','mediaDevices','hid','usb','bluetooth'])Object.defineProperty(navigator,k,{value:undefined})
              Object.defineProperty(navigator,'getGamepads',{value:()=>[]})
              window.testOpenedAt=performance.timeOrigin
            })()""")
            def restrict(route):
                url=route.request.url
                if not url.startswith(('http:','https:')) or url.startswith(base):return route.continue_()
                if not url.endswith('favicon.ico'):r['unexpectedNetwork']+=1
                route.abort()
            ctx.route('**/*',restrict)
            p=ctx.new_page()
            def record(msg):
                r['errors']+=1
                if len(r['firstErrors'])<5:r['firstErrors'].append(msg[:240])
            p.on('pageerror',lambda e:record(str(e)))
            p.on('crash',lambda _:record('page crashed'))
            p.set_default_timeout(12000)
            client=ctx.new_cdp_session(p)
            client.send('Performance.enable')
            p.goto(base+'relay/#diagnostics',wait_until='domcontentloaded')
            dg=p.locator('.io-diagnostics')
            expect(dg.locator('.dg-stats dd').first).to_have_text('195',timeout=30000)
            r['version']=p.locator('.status .version').inner_text()
            started=p.evaluate('window.testOpenedAt')
            def exercise():
                expect(dg.locator('.dg-history button')).to_have_count(5)
                for col in ['2','1','0']:
                    dg.locator('select').last.select_option(col)
                    expect(dg.locator('.dg-selection b')).to_have_text('行号 45')
                    dg.locator('[aria-label="下一处异常"]').click()
                    expect(dg.locator('.dg-selection b')).to_have_text('行号 80')
                dg.locator('[aria-label="关闭采集诊断"]').click()
                expect(dg).to_have_count(0)
                p.locator('.telemetry-session .diagnose-launch').click()
                expect(dg.locator('.dg-stats dd')).to_have_text(['195','6','100 ms','102 ms','1 ms'])
                if p.evaluate('window.testOpenedAt')!=started:raise RuntimeError('页面重载')
            for _ in range(3):exercise()
            p.wait_for_timeout(args.warmup*1000)
            t0=time.monotonic()
            r.update(phase='sampling',samplingAt=now())
            last=0
            while True:
                elapsed=time.monotonic()-t0
                if r['samples']:
                    target=min(args.seconds,last+args.interval)
                    if elapsed<target:
                        p.wait_for_timeout(int((target-elapsed)*1000)+1)
                    elapsed=time.monotonic()-t0
                    if elapsed<target:continue
                last=elapsed
                exercise()
                p.wait_for_timeout(300)
                state=p.evaluate("""()=>({
                  storageBytes: new TextEncoder().encode(JSON.stringify(localStorage)).length,
                  samples:document.querySelectorAll('.telemetry-session dd')[1].textContent.replace(/\\D/g,''),
                  dialogs:document.querySelectorAll('dialog[open]').length,
                  visible:document.visibilityState
                })""")
                if state['dialogs']!=1 or state['visible']!='visible':raise RuntimeError('诊断页不在前台或弹窗残留')
                if not state['samples'] or int(state['samples'])==0:raise RuntimeError('模拟数据缺失')
                if r['samples'] and int(state['samples'])<=int(r['samples'][-1]['samples']):
                    raise RuntimeError('模拟数据计数没有递增')
                client.send('HeapProfiler.collectGarbage')
                values={entry['name']:entry['value'] for entry in client.send('Performance.getMetrics')['metrics']}
                dom=client.send('Memory.getDOMCounters')
                used=client.send('Runtime.getHeapUsage')
                row=dict(elapsedSeconds=round(time.monotonic()-t0,3),at=now(),
                         nodes=dom['nodes'],listeners=dom['jsEventListeners'],documents=dom['documents'],
                         heapUsed=used['usedSize'],heapTotal=used['totalSize'],taskSeconds=round(values['TaskDuration'],3),
                         **state)
                r['samples'].append(row)
                r.update(**stats(r['samples']))
                r['elapsedSeconds']=row['elapsedSeconds']
                report(args.output,r)
                if r['errors'] or r['unexpectedNetwork']:raise RuntimeError('页面回归失败')
                if elapsed>=args.seconds:break
            if not math.isfinite(r['growth']['heapUsed']['percent']):raise RuntimeError('堆增长未测得')
            r['heapWithinTarget']=r['growth']['heapUsed']['percent']<=5
            r['duration24h']=r['elapsedSeconds']>=86400
            ctx.close()
        finally:browser.close()

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('docs',type=Path)
    ap.add_argument('output',type=Path)
    ap.add_argument('--seconds',type=int,required=True)
    ap.add_argument('--interval',type=int,default=300)
    ap.add_argument('--warmup',type=int,default=180)
    args=ap.parse_args()
    if args.seconds<1 or args.interval<1 or args.warmup<0 or args.seconds/args.interval>3600:
        ap.error('时长或样本数无效')
    if args.output.exists() or args.output.is_symlink() or args.output.with_name(args.output.name+'.writing').exists():
        ap.error('请使用新的输出文件')
    args.output.parent.mkdir(parents=True,exist_ok=True)
    r=dict(format='relay-uptime-23',startedAt=now(),targetSeconds=args.seconds,warmupSeconds=args.warmup,intervalSeconds=args.interval,
           scope='独立 Edge 关闭 WebGL，采集诊断内置示例。仅测同一页面、模拟输入、显式 GC 后 JS 堆及 DOM，不含真实设备、GPU 显存或进程总内存。',
           phase='warmup',complete=False,errors=0,unexpectedNetwork=0,firstErrors=[],samples=[])
    report(args.output,r)
    try:
        run(args,r)
        r.update(phase='finished',complete=True)
    except BaseException as e:
        r.update(phase='interrupted' if isinstance(e,KeyboardInterrupt) else 'failed',failure=type(e).__name__)
        raise
    finally:
        report(args.output,r)
        print(r['phase'],len(r['samples']),r.get('elapsedSeconds'),r.get('growth'),file=sys.stderr)
if __name__=='__main__':main()
