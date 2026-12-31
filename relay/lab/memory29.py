"""前台采集诊断的 JS 堆对照。每次启动一个临时 Edge，输出一个新 JSON 文件。
python -B -X utf8 relay/lab/memory29.py docs A.json --group A --seconds 7200
同版本依次换组和输出文件。各组先执行相同的预热步骤，再按实时时钟采样。
"""
import argparse
from hashlib import sha256
from importlib.metadata import version
import json
import math
from pathlib import Path
import re
import signal
from statistics import median
import sys
import time
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from media_probe26 import browser_temp
from uptime23 import now, report
from webperf22 import browser_for, server


GROUPS = {
    'A': '只采样，每次 GC',
    'B': '预注入函数操作，每次 GC',
    'C': '原 Playwright 操作，每次 GC',
    'D': '只采样，仅首尾 GC',
}
STATS = ['195', '6', '100 ms', '102 ms', '1 ms']

# 相同的页面初始化。只保留计数器，不挂载持续收集帧和事件的性能探针。
INIT = r"""(()=>{
  'use strict'
  let devices=0
  const deny=()=>{devices++;throw new DOMException('禁止访问外设','NotAllowedError')}
  const mask=(k,v)=>{
    Object.defineProperty(navigator,k,{value:v})
    const proto=Object.getPrototypeOf(navigator)
    if(Object.getOwnPropertyDescriptor(proto,k)?.configurable)Object.defineProperty(proto,k,{value:v})
  }
  for(const k of ['mediaDevices','getUserMedia','webkitGetUserMedia','mozGetUserMedia','msGetUserMedia',
                  'webkitGetGamepads','xr','presentation','wakeLock'])mask(k,undefined)
  mask('getGamepads',()=>{devices++;return []})
  mask('serial',{getPorts:deny,requestPort:deny})
  for(const k of ['usb','hid','bluetooth'])mask(k,{getDevices:deny,requestDevice:deny})
  mask('permissions',{query:deny})
  mask('requestMIDIAccess',deny)
  mask('geolocation',{getCurrentPosition:deny,watchPosition:deny})
  for(const k of ['WebSocket','WebTransport','EventSource','RTCPeerConnection','webkitRTCPeerConnection',
                  'AbsoluteOrientationSensor','RelativeOrientationSensor','Accelerometer','Gyroscope','Magnetometer'])
    Object.defineProperty(window,k,{value:undefined})
  window.testOpenedAt=performance.timeOrigin
  const dg=()=>document.querySelector('.io-diagnostics')
  const row=()=>dg()?.querySelector('.dg-selection b')?.textContent
  const count=()=>dg()?.querySelectorAll('.dg-history button').length
  const stats=()=>Array.from(dg()?.querySelectorAll('.dg-stats dd')||[],el=>el.textContent).join('|')
  window.__read29=()=>({
    origin:performance.timeOrigin,devices,visible:document.visibilityState,
    dialogs:document.querySelectorAll('dialog[open]').length,history:count(),row:row(),stats:stats(),
    samples:Number(document.querySelectorAll('.telemetry-session dd')[1]?.textContent.replace(/\D/g,'')),
    storageBytes:new TextEncoder().encode(JSON.stringify(localStorage)).length
  })
  const wait=async check=>{
    const start=performance.now()
    while(!check()){
      if(performance.now()-start>5000)throw Error('等待诊断状态超时')
      await new Promise(resolve=>setTimeout(resolve,16))
    }
  }
  // 只往驱动端返回已走完的通道数。保留原始状态转移，使用合成 DOM 事件。
  window.__exercise29=async()=>{
    if(count()!==5)throw Error('异常列表长度不符')
    let checked=0
    for(const col of ['2','1','0']){
      const select=Array.from(dg().querySelectorAll('select')).at(-1)
      select.value=col
      select.dispatchEvent(new Event('input',{bubbles:true}))
      select.dispatchEvent(new Event('change',{bubbles:true}))
      await wait(()=>select.value===col&&row()==='行号 45')
      dg().querySelector('[aria-label="下一处异常"]').click()
      await wait(()=>row()==='行号 80')
      checked++
    }
    dg().querySelector('[aria-label="关闭采集诊断"]').click()
    await wait(()=>!dg())
    document.querySelector('.telemetry-session .diagnose-launch').click()
    await wait(()=>stats()==='195|6|100 ms|102 ms|1 ms'&&row()==='行号 45'&&count()===5)
    return checked
  }
})()"""


def site_info(docs):
    root = docs/'relay'
    entry = (root/'index.html').read_bytes()
    tags = re.findall(r'<meta\s+name=["\']relay-version["\']\s+content=["\']([^"\']+)["\']',
                      entry.decode('utf8'), re.I)
    if len(tags) != 1:
        raise ValueError('网页版本标记缺失或重复')
    files = []
    for path in sorted(root.rglob('*'), key=lambda f: f.relative_to(root).as_posix()):
        if not path.resolve().is_relative_to(root.resolve()):
            raise ValueError('站点包含目录外链接')
        if path.is_file():
            raw = path.read_bytes()
            files.append((path.relative_to(root).as_posix(), len(raw), sha256(raw).hexdigest()))
    digest = sha256(json.dumps(files, separators=(',', ':')).encode()).hexdigest()
    return dict(entryVersion=tags[0], entrySHA256=sha256(entry).hexdigest(), assetsSHA256=digest,
                assetCount=len(files), assetBytes=sum(row[1] for row in files))


def summarize(rows):
    # 短试验减少窗口，首尾不重叠。D 组中间没有 GC 后读数，保留缺测。
    growth = {}
    for key in ['heapNatural', 'heapUsed', 'nodes', 'listeners', 'documents', 'storageBytes']:
        points = [row for row in rows if row[key] is not None]
        if len(points) < 2:
            continue
        n = min(5, len(points)//2)
        first, last = points[:n], points[-n:]

        def ends(field):
            return median(row[field] for row in first), median(row[field] for row in last)

        a, b = ends(key)
        start, stop = ends('elapsedSeconds')
        i, j = ends('slot')
        growth[key] = dict(window=n, measured=len(points), first=a, last=b, change=b-a,
                           percent=round(100*(b-a)/a, 4) if a else None,
                           perHour=round((b-a)*3600/(stop-start), 3) if stop>start else None,
                           per100Rounds=round((b-a)*100/(j-i), 3))
    return growth


def query(client, expression):
    reply = client.send('Runtime.evaluate', dict(expression=expression, awaitPromise=True, returnByValue=True))
    if 'exceptionDetails' in reply:
        detail = reply['exceptionDetails'].get('exception', {}).get('description', '')
        raise RuntimeError('页面探针失败 '+detail.split('\n')[0][:100])
    return reply['result'].get('value')


def exercise(page, started):
    # 保留 uptime23 的定位、断言、切换和关闭重开步骤，用作 C 组。
    dg = page.locator('.io-diagnostics')
    expect(dg.locator('.dg-history button')).to_have_count(5)
    for col in ['2','1','0']:
        dg.locator('select').last.select_option(col)
        expect(dg.locator('.dg-selection b')).to_have_text('行号 45')
        dg.locator('[aria-label="下一处异常"]').click()
        expect(dg.locator('.dg-selection b')).to_have_text('行号 80')
    dg.locator('[aria-label="关闭采集诊断"]').click()
    expect(dg).to_have_count(0)
    page.locator('.telemetry-session .diagnose-launch').click()
    expect(dg.locator('.dg-stats dd')).to_have_text(STATS)
    if page.evaluate('window.testOpenedAt') != started:
        raise RuntimeError('页面重载')


def measure(client, collect):
    # GC 返回后下一条指令立即读堆。DOM、监听器及任务时间查询放到后面。
    natural = client.send('Runtime.getHeapUsage')
    after = None
    if collect:
        client.send('HeapProfiler.collectGarbage')
        after = client.send('Runtime.getHeapUsage')
    dom = client.send('Memory.getDOMCounters')
    values = {v['name']: v['value'] for v in client.send('Performance.getMetrics')['metrics']}
    return dict(gc=collect, heapNatural=natural['usedSize'], heapNaturalTotal=natural['totalSize'],
                heapUsed=after['usedSize'] if after else None, heapTotal=after['totalSize'] if after else None,
                nodes=dom['nodes'], listeners=dom['jsEventListeners'], documents=dom['documents'],
                taskSeconds=round(values['TaskDuration'], 6))


def run(args, r, base, browser):
    origin = urlsplit(base+'relay/')
    ctx = browser.new_context(locale='zh-CN', viewport=r['viewport'], device_scale_factor=1,
                              permissions=[], service_workers='block', accept_downloads=False)
    ctx.add_init_script(script=INIT)

    def restrict(route):
        u = urlsplit(route.request.url)
        asset = u.path.startswith(origin.path) or u.path == '/favicon.ico'
        if u.scheme in ('data','blob') or (u.scheme==origin.scheme and u.netloc==origin.netloc
                                            and route.request.method=='GET' and asset):
            return route.continue_()
        r['unexpectedNetwork'] += 1
        route.abort()

    def error(message):
        r['errors'] += 1
        if len(r['firstErrors']) < 5:
            r['firstErrors'].append(message.split('\n')[0][:160])

    ctx.route('**/*', restrict)
    page = ctx.new_page()
    page.set_default_timeout(12000)
    page.on('pageerror', lambda exc: error(str(exc)))
    page.on('crash', lambda _: error('页面崩溃'))
    client = ctx.new_cdp_session(page)
    client.send('Performance.enable')
    page.goto(base+'relay/#diagnostics', wait_until='domcontentloaded')
    expect(page.locator('.io-diagnostics .dg-stats dd').first).to_have_text('195', timeout=30000)
    r.update(browserVersion=browser.version, version=page.locator('.status .version').inner_text().strip(),
             pageVersion=page.locator('meta[name=relay-version]').get_attribute('content'),
             webgl=page.evaluate("""()=>['webgl','webgl2'].some(k=>!!document.createElement('canvas').getContext(k))"""))
    if r['version'].removeprefix('v') != r['entryVersion'] or r['pageVersion'] != r['entryVersion'] or r['webgl']:
        raise RuntimeError('页面版本与入口不一致，或 WebGL 仍然可用')
    started = page.evaluate('window.testOpenedAt')
    r.update(phase='warmup', warmupAt=now())
    report(args.output, r)
    for _ in range(3):
        exercise(page, started)
    if query(client, 'window.__exercise29()') != 3:
        raise RuntimeError('预热未核对三个通道')
    page.wait_for_timeout(args.warmup*1000)
    r.update(phase='sampling', samplingAt=now())
    t0 = time.monotonic()
    for slot in range(r['targetSamples']):
        target = min(args.seconds, slot*args.interval)
        while (remaining := target-(time.monotonic()-t0)) > 0:
            page.wait_for_timeout(math.ceil(min(remaining, 300)*1000))
        begin = time.monotonic()
        if begin-t0-target >= args.interval:
            raise RuntimeError('错过整个采样间隔，停止追赶')
        if args.group == 'B':
            if query(client, 'window.__exercise29()') != 3:
                raise RuntimeError('注入操作未核对三个通道')
        elif args.group == 'C':
            exercise(page, started)
        exercised = time.monotonic()
        page.wait_for_timeout(300)
        state = query(client, 'window.__read29()')
        if state.pop('origin') != started:
            raise RuntimeError('采样期间发生页面重载')
        sample = measure(client, args.group != 'D' or slot in (0, r['targetSamples']-1))
        row = dict(slot=slot, targetSeconds=target, startLagMs=round((begin-t0-target)*1000, 3),
                   exerciseMs=round((exercised-begin)*1000, 3), elapsedSeconds=round(time.monotonic()-t0, 4),
                   at=now(), **state, **sample)
        r['samples'].append(row)
        r.update(elapsedSeconds=row['elapsedSeconds'], growth=summarize(r['samples']),
                 sampleCount=slot+1, exerciseRounds=slot+1 if args.group in ('B','C') else 0)
        report(args.output, r)
        if r['unexpectedNetwork'] or r['errors'] or row['devices']:
            raise RuntimeError('发生外部请求、外设调用或页面错误')
        if (row.get('history')!=5 or row.get('row')!='行号 45' or row['stats']!='|'.join(STATS)
                or row['visible']!='visible' or row['dialogs']!=1):
            raise RuntimeError('诊断示例或前台状态不符合预期')
        if not row['samples'] or (slot and row['samples']<=r['samples'][-2]['samples']):
            raise RuntimeError('模拟数据计数未递增')
    ctx.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('docs', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--group', choices=GROUPS, required=True)
    parser.add_argument('--seconds', type=int, required=True)
    parser.add_argument('--interval', type=int, default=300)
    parser.add_argument('--warmup', type=int, default=180)
    parser.add_argument('--expect-version')
    args = parser.parse_args()
    if args.seconds<1 or args.interval<1 or args.warmup<0 or args.seconds>3600*args.interval:
        parser.error('时长或间隔无效，最多允许 3601 个采样点。')
    docs = args.docs.resolve()
    if not (docs/'relay/index.html').is_file():
        parser.error('请提供包含 relay/index.html 的本地构建目录。')
    if args.output.resolve().is_relative_to(docs):
        parser.error('请把报告放在构建目录外。')
    for path in (args.output, args.output.with_name(args.output.name+'.writing')):
        if path.exists() or path.is_symlink():
            parser.error('请使用新的输出文件。')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    r = dict(format='relay-memory-29', group=args.group, mode=GROUPS[args.group], phase='starting', complete=False,
             startedAt=now(), targetSeconds=args.seconds, warmupSeconds=args.warmup, intervalSeconds=args.interval,
             settleMs=300, warmupRounds={'playwright':3,'injected':1}, viewport=dict(width=1080,height=720),
             playwrightVersion=version('playwright'), scriptSHA256=sha256(Path(__file__).read_bytes()).hexdigest(),
             targetSamples=1+math.ceil(args.seconds/args.interval), sampleCount=0, exerciseRounds=0,
             samples=[], errors=0, unexpectedNetwork=0, firstErrors=[],
             scope='临时 Edge 关闭 WebGL，内置诊断示例。自然堆指本轮显式 GC 之前的读数。'
                   'B 使用合成 DOM 事件，C 使用 Playwright，派发与等待方式有差异。'
                   '每百轮按采样轮次计算。仅含当前页面的 JS 堆及 DOM，不包含进程总内存。')

    def stop(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    if hasattr(signal,'SIGBREAK'):
        signal.signal(signal.SIGBREAK, stop)
    args.output.touch(exist_ok=False)
    report(args.output, r)
    try:
        site = site_info(docs)
        r.update(**site)
        if args.expect_version and r['entryVersion'] != args.expect_version:
            raise RuntimeError('构建入口未匹配指定版本')
        with browser_temp(args.output.parent), server(docs) as base, sync_playwright() as pw:
            browser = browser_for(pw,'cpu')
            try:
                run(args,r,base,browser)
            finally:
                browser.close()
        if site_info(docs)!=site:
            raise RuntimeError('采样期间站点文件已变动')
        if r['errors'] or r['unexpectedNetwork'] or r['sampleCount']!=r['targetSamples']:
            raise RuntimeError('页面错误、外部请求或采样不完整')
        r.update(phase='finished', complete=True)
    except BaseException as exc:
        r.update(phase='interrupted' if isinstance(exc,KeyboardInterrupt) else 'failed', failure=type(exc).__name__,
                 reason=str(exc).split('\n')[0][:180])
        raise
    finally:
        report(args.output, r)
        print(r['group'], r['phase'], r['sampleCount'], r.get('elapsedSeconds'), file=sys.stderr)


if __name__ == '__main__':
    main()
