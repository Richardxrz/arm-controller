"""隔离的本机环境快照回归。只生成独立合成样本，不读取外部样例。
python -B -X utf8 relay/lab/extension_readings.py docs 新结果目录 --engine edge webkit
依赖同版 media26 与已安装的 Playwright。
默认顺序运行两个浏览器，输出 JSON。--only worker 仅查临时脚本释放，--only timing 仅跑读数回归。
"""
from math import cos, sin, tau
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import statistics
import sys
import traceback

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
TOKEN = 'SYNTHETIC_LOCAL_ONLY'
BUDGET = 12 * 1024 * 1024
PANEL = 'dialog[data-panel="extensions"]'
CARD_STATS = ['last','mean','min','max','last','mean']
TEMP = ['25','23.5','18','30','25','23.5']


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf8')


def channel(unit, n, wave, interrupt=False):
    rows = []
    for i in range(n):
        ms = i * 10 + (1000 if interrupt and i >= 70_000 else 0)
        cut = ',1' if interrupt and i == 50_000 else ''
        rows.append(f'[{ms},{wave[i % len(wave)]},{i + 1}{cut}]')
    return b'{"unit":' + encode(unit) + b',"points":[' + ','.join(rows).encode('ascii') + b']}'


def snapshot(*channels):
    return (b'{"format":"relayio","version":1,"kind":"log","origin":"demo","channels":['
            + b','.join(channels) + b']}')


def fixtures():
    yield 'one', snapshot(channel('°C', 300_000, [18,30,21,25]))
    yield 'mixed', snapshot(channel('C', 100_000, [20,24,22,23], True),
                            channel('%', 100_000, [40,55,60,59], True),
                            channel('lx', 100_000, [100,200,300,455], True))
    yield 'multiple', snapshot(channel('%', 6, [53,56]), channel('°C', 6, [13,16]),
                               channel('lx', 6, [201,240]), channel('°C', 6, [27,28]))
    yield 'humidity', snapshot(channel('%', 20, [38,49]))
    yield 'late', snapshot(channel('°C', 18, [20,37]))
    invalid = snapshot(channel('°C', 3, [15,12]))
    yield 'truncated', invalid[:-3]
    yield 'duplicate-key', invalid.replace(b'"version":1', b'"version":1,"version":1')
    yield 'bad-utf8', invalid.replace(b'\xc2\xb0', b'\xff')
    yield 'six', encode(dict(format='relay-extension', schema=1, name='六卡温度核对', cards=[
        dict(title=f'温度记录 {i+1}', quantity='temperature', display='line', stat=stat, tint='teal')
        for i, stat in enumerate(CARD_STATS)]))
    yield 'wave', wave()


def wave():
    def series(formula):
        return [round(formula(tau*i/99_999), 2) for i in range(100_000)]
    return snapshot(
        channel('°C',100_000,series(lambda x:22.5 + 2.5*sin(2*x) + .75*sin(6*x)),True),
        channel('%',100_000,series(lambda x:50 + 5*cos(3*x)),True),
        channel('lx',100_000,series(lambda x:400 + 150*sin(x)),True))


def prepare(directory):
    directory.mkdir()
    paths, facts = {}, {}
    for key, body in fixtures():
        suffix = '.relayext' if key == 'six' else '.relayio'
        target = directory / (TOKEN + '-' + key + suffix)
        assert 0 < len(body) <= (16 * 1024 if suffix == '.relayext' else BUDGET)
        # 仅用脚本自己的数字与固定标签。一并排除路径、网址和脚本标记。
        assert not re.search(rb'[<>/\\]|(?:javascript|https?|blob|file|data):|\b(?:eval|function)\s*\(', body, re.I)
        with target.open('xb') as f:
            f.write(body)
        paths[key] = str(target)
        facts[key] = dict(bytes=len(body), sha256=sha256(body).hexdigest())
    return paths, facts


# 播放、音频和画布捕获在本测试中没有用途。模拟入口及本机路由由 media26.session 提供。
ISOLATE = r"""(()=>{
  const audit=window.__readsAudit={media:0}
  for(const k of ['Audio','AudioContext','webkitAudioContext','OfflineAudioContext','webkitOfflineAudioContext']){
    if(Object.getOwnPropertyDescriptor(window,k)?.configurable!==false)
      Object.defineProperty(window,k,{value:undefined})
  }
  const blocked=()=>{ audit.media++;throw new Error('禁止访问音视频') }
  HTMLMediaElement.prototype.play=blocked
  HTMLCanvasElement.prototype.captureStream=blocked
})()"""

# 原生 change 捕获阶段为起点。MutationObserver 等待新结果，随后排队两帧，时间取页面时钟。
# 不把 Playwright 传参或轮询开销计入页面耗时。路径尺寸和实际长度在第二帧复核。
WATCH = r"""token=>{
  __mediaProbe.mode('off')
  const dialog=document.querySelector('dialog[data-panel=extensions]')
  const board=()=>dialog.querySelector('[data-ex-source]')
  const cards=()=>board()?.querySelector('.ex-cards')
  const p=window.__reads={
    plan:null, result:null, waiting:false, held:false, released:0, exposed:false, bad:false,
    workers:0, stopped:0, workerReplies:0, job:null
  }
  const post=Worker.prototype.postMessage, terminate=Worker.prototype.terminate
  const running=new WeakSet()
  Worker.prototype.postMessage=function(message,...args){
    if(message && Object.values(message).some(v=>v instanceof ArrayBuffer)){
      running.add(this);p.workers++
      this.addEventListener('message',()=>{p.workerReplies++},{once:true})
    }
    return post.call(this,message,...args)
  }
  Worker.prototype.terminate=function(){
    if(running.delete(this))p.stopped++
    return terminate.call(this)
  }
  const read=Blob.prototype.arrayBuffer
  Blob.prototype.arrayBuffer=async function(){
    const job=p.job
    if(!job||this.size!==job.bytes)return read.call(this)
    p.job=null
    p.held=true
    try{
      await new Promise(done=>{p.release=done})
      if(job.error)throw new DOMException(token,'NotReadableError')
      return await read.call(this)
    }finally{p.held=false;p.released++}
  }
  const visible=n=>{
    if(!n||!n.isConnected)return false
    const r=n.getBoundingClientRect()
    return r.width>0&&r.height>0&&getComputedStyle(n).visibility!=='hidden'
  }
  const completed=plan=>{
    if(board()?.dataset.exSource!=='file'||!cards()||cards()===plan.old)return false
    if(dialog.querySelector('[data-cmd=extension-data-cancel]'))return false
    const list=cards().querySelectorAll('[data-ex-card]')
    if(list.length!==plan.expected.length)return false
    for(let i=0;i<list.length;i++){
      const card=list[i], want=plan.expected[i], value=card.querySelector('[data-ex-value]')
      if(want===null){
        if(value||!card.querySelector('[role=status]')?.textContent.trim())return false
      }else{
        if(value?.textContent!==want.value||value?.nextElementSibling?.textContent!==want.unit)return false
        const foot=card.querySelector('.ex-foot')?.textContent.replace(/[,\s]/g,'')??''
        if(String(foot.match(/\d+/g))!==String([want.channel,want.count,want.segments]))return false
        if(!card.querySelector('.ex-spark path[fill=none]'))return false
      }
    }
    return true
  }
  const check=()=>{
    const plan=p.plan
    if(!plan||plan.start===undefined||p.waiting||!completed(plan))return
    p.waiting=true
    const ready=performance.now()
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      const drawn=performance.now()
      const values=[...cards().querySelectorAll('[data-ex-value]')]
      const paths=[...cards().querySelectorAll('.ex-spark path[fill=none]')]
      const valid=completed(plan)&&values.length===paths.length&&values.every(visible)&&paths.every(path=>{
        const d=path.getAttribute('d')||'',box=path.getBBox()
        return visible(path.ownerSVGElement)&&path.getTotalLength()>0&&d.length>0&&d.length<=10340&&
          /^[ML0-9. ]+$/.test(d)&&box.x>=1.99&&box.y>=1.99&&box.x+box.width<=238.01&&box.y+box.height<=62.01
      })
      const round=n=>Math.round(n*100)/100
      p.result={valid,ms:round(drawn-plan.start),readyMs:round(ready-plan.start),
        framesMs:round(drawn-ready),values:values.map(v=>v.textContent),
        paths:paths.map(v=>v.getAttribute('d').length),
        distinctPaths:new Set(paths.map(v=>v.getAttribute('d'))).size,
        workers:p.workers-plan.before,stopped:p.stopped-plan.terminated,replies:p.workerReplies-plan.replies}
      p.plan=null;p.waiting=false
    }))
  }
  p.arm=expected=>{
    p.result=null
    p.plan={expected,old:cards(),before:p.workers,terminated:p.stopped,replies:p.workerReplies}
  }
  document.addEventListener('change',e=>{
    if(e.target.matches('[data-cmd=extension-data-file]')&&p.plan)p.plan.start=performance.now()
  },true)
  const privacy=s=>{if(String(s??'').toLowerCase().includes(token.toLowerCase()))p.exposed=true}
  new MutationObserver(records=>{
    for(const record of records){
      privacy(record.oldValue)
      if(record.type==='attributes')privacy(record.target.getAttribute(record.attributeName))
      if(record.type==='characterData')privacy(record.target.data)
      for(const n of record.addedNodes)privacy(n.textContent)
    }
    if(/NaN|Infinity|undefined/.test(dialog.textContent))p.bad=true
    check()
  }).observe(dialog,{subtree:true,childList:true,attributes:true,attributeOldValue:true,
                    characterData:true,characterDataOldValue:true})
  p.snapshot=()=>({source:board()?.dataset.exSource,values:[...cards().querySelectorAll('[data-ex-card]')].map(c=>({
    value:c.querySelector('[data-ex-value]')?.textContent??null,
    channel:c.querySelector('[data-ex-channel]')?.value??null,
    path:c.querySelector('.ex-spark path[fill=none]')?.getAttribute('d')??null,
    foot:c.querySelector('.ex-foot')?.textContent??null
  }))})
  p.summary=()=>({workers:p.workers,stopped:p.stopped,replies:p.workerReplies,exposed:p.exposed,
    bad:p.bad,held:p.held,released:p.released,media:__readsAudit.media})
  // 另外单独运行一次，计数对特定输入生成的只读汇总对象，不影响计时轮次。
  p.measureReuse=()=>{
    const original=Object.freeze
    let summaries=0
    Object.freeze=function(v){
      if(v?.count===300000&&v?.unit==='°C'&&typeof v.path==='string'&&v.segments===1)summaries++
      return original(v)
    }
    p.finishReuse=()=>{Object.freeze=original;return summaries}
  }
}"""


def expected(mode):
    def card(value, unit='°C', channel=1, count=300000, segments=1):
        return dict(value=value, unit=unit, channel=channel, count=count, segments=segments)
    if mode == 'one':
        return [card('25'), None, None]
    if mode == 'mixed':
        return [card(v, u, i+1, 100000, 3)
                for i, (v, u) in enumerate([('23','C'), ('59','%'), ('455','lx')])]
    return [card(v) for v in TEMP]


def check(lab, browser, base, paths, facts, engine, out, save):
    faults = []
    url = base + 'relay/#extensions'
    ctx = lab.session(browser, url, False, faults)
    ctx.add_init_script(script=ISOLATE)
    page = ctx.new_page()
    page.set_default_timeout(15000)
    page.on('pageerror', lambda err: faults.append('页面运行异常'))
    page.on('download', lambda d: faults.append('意外下载'))
    page.on('response', lambda r: faults.append('HTTP '+str(r.status)) if r.status >= 400 else None)
    page.on('console', lambda m: faults.append('控制台异常或泄露标记')
            if m.type == 'error' or TOKEN in m.text else None)
    report = dict(version=browser.version, passed=False, timing={}, cases={}, faults=faults)
    sheet = page.locator(PANEL)
    board = sheet.locator('[data-ex-source]')
    file = board.locator('input[data-cmd=extension-data-file]')
    alert = board.locator('[role=alert]')
    expect = lab.expect
    stage = 'start'

    def cmd(name):
        return sheet.locator('[data-cmd="extension-'+name+'"]')

    def two_frames():
        page.evaluate('()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))')

    def upload(key):
        file.set_input_files(paths[key])
        assert file.evaluate('el=>!el.value&&!el.files.length')

    def state():
        return page.evaluate('__reads.snapshot()')

    def clear():
        cmd('clear-data').click()
        expect(board).to_have_attribute('data-ex-source', 'demo')
        two_frames()

    def audit():
        data = page.evaluate('__reads.summary()')
        assert not faults and not any(data[k] for k in ['bad','exposed','media','held']), data
        assert data['workers'] == data['stopped'], data
        probe = lab.snapshot(page)
        keys = ['calls','enumerations','otherDevices','permissions','badAudio','tracks','streams',
                'activeTracks','activeRecorders','activeTimers','recorders','pending']
        assert not any(probe[k] for k in keys) and probe['liveUrls'] == 0
        report['probe'] = {k:probe[k] for k in keys+['liveUrls','urlsCreated','urlsRevoked']}
        report['audit'] = data

    def timed(mode):
        page.evaluate('expected=>__reads.arm(expected)', expected(mode))
        upload(mode if mode != 'six' else 'one')
        page.wait_for_function('__reads.result!==null', timeout=45000)
        row = page.evaluate('__reads.result')
        assert row['valid'] and row['ms'] > 0 and row['framesMs'] > 0, row
        assert row['workers'] == row['stopped']
        if mode == 'six':
            assert row['values'] == TEMP and row['distinctPaths'] == 1 and len(row['paths']) == 6
        audit()
        return row

    def measure(mode):
        nonlocal stage
        rows = report['timing'][mode] = dict(first=None, five=[])
        for index in range(6):
            stage = mode + '-' + str(index)
            row = timed(mode)
            if index:
                rows['five'].append(row)
            else:
                rows['first'] = row
            if index == 0 and out:
                page.screenshot(path=out/(engine+'-'+mode+'.png'), animations='disabled')
            clear()
        rows['medianMs'] = statistics.median(row['ms'] for row in rows['five'])
        rows['rangeMs'] = [min(row['ms'] for row in rows['five']), max(row['ms'] for row in rows['five'])]
        print(engine, mode, '首轮', rows['first']['ms'], '复测', [r['ms'] for r in rows['five']], flush=True)
        save(report)

    try:
        page.goto(url, wait_until='domcontentloaded', timeout=45000)
        expect(sheet).to_be_visible(timeout=25000)
        expect(sheet.locator('[data-ex-preset="0"]')).to_have_attribute('aria-pressed','true')
        expect(board).to_have_attribute('data-ex-source','demo')
        page.evaluate('document.fonts.ready')
        page.evaluate(WATCH, TOKEN)
        report['page'] = page.evaluate("""()=>({
          width:innerWidth,height:innerHeight,dpr:devicePixelRatio,
          version:document.querySelector('meta[name="relay-version"]')?.content
        })""")
        two_frames()
        measure('one')
        measure('mixed')

        stage = 'manual'
        picker = board.locator('[data-ex-channel="0"]')
        first = board.locator('[data-ex-value="0"]')
        for i in range(2):
            upload('multiple')
            expect(board).to_have_attribute('data-ex-source','file')
            expect(picker).to_have_value('-1')
            assert picker.locator('option').evaluate_all('options=>options.map(o=>o.value)') == ['-1','1','3']
            expect(first).to_have_count(0)
            expect(board.locator('[data-ex-card="0"] [role=status]')).to_be_visible()
            assert [v['value'] for v in state()['values']] == [None,'56','240']
            if i == 0 and out:
                page.screenshot(path=out/(engine+'-manual.png'), animations='disabled')
            for option, result in [('3','28'),('1','16')]:
                picker.select_option(option)
                expect(first).to_have_text(result)
                assert [v['value'] for v in state()['values']] == [result,'56','240']
        report['cases']['manual'] = dict(options=[1,3], before=None, chosen=[28,16], reset=True)
        audit()

        stage = 'install-six'
        cmd('file').set_input_files(paths['six'])
        preview = sheet.locator('[data-extension-view=preview]')
        expect(preview).to_be_visible()
        expect(preview.locator('[data-ex-card]')).to_have_count(6)
        assert preview.locator('[data-ex-source=file]').count() == 0
        cmd('apply').click()
        expect(board).to_have_attribute('data-ex-source','demo')
        expect(board.locator('[data-ex-card]')).to_have_count(6)
        two_frames()
        measure('six')

        stage = 'reuse'
        page.evaluate('__reads.measureReuse()')
        timed('six')
        count = page.evaluate('__reads.finishReuse()')
        assert count == 1, count
        report['cases']['reuse'] = dict(cards=6, summaries=count)
        previous = state()
        notices = {}
        for invalid in ('humidity','truncated','bad-utf8','duplicate-key'):
            stage = invalid
            upload(invalid)
            expect(alert).to_be_visible()
            notices[invalid] = alert.inner_text().strip()
            assert notices[invalid] and TOKEN not in notices[invalid]
            expect(cmd('data-cancel')).to_have_count(0)
            two_frames()
            assert state() == previous
            report['cases'][invalid] = dict(preserved=True, alert=True)
        assert all(notices[k] != notices['humidity'] for k in notices if k != 'humidity')
        audit()

        for fault in (False,True):
            stage = 'late-error' if fault else 'late-success'
            before = page.evaluate('__reads.workers')
            page.evaluate('job=>__reads.job=job', dict(bytes=facts['late']['bytes'],error=fault))
            upload('late')
            page.wait_for_function('__reads.held')
            expect(cmd('data-cancel')).to_be_visible()
            assert state() == previous
            cmd('data-cancel').click()
            expect(cmd('data-cancel')).to_have_count(0)
            assert state() == previous
            page.evaluate('__reads.release()')
            page.wait_for_function('!__reads.held')
            two_frames()
            assert state() == previous and page.evaluate('__reads.workers') == before
            expect(alert).to_have_count(0)
            report['cases'][stage] = dict(preserved=True, workersAfterCancellation=0)
        audit()
        stage = 'recovery'
        upload('late')
        expect(first).to_have_text('37')
        assert [v['value'] for v in state()['values']] == ['37','28.5','20','37','37','28.5']
        sheet.locator('[data-ex-preset="0"]').click()
        expect(board).to_have_attribute('data-ex-source', 'demo')
        expect(cmd('clear-data')).to_have_count(0)
        report['cases']['recovery'] = True
        cmd('close').click()
        expect(sheet).to_be_hidden()
        audit()
        assert report['audit']['released'] == 2
        report['passed'] = True
    except Exception as exc:
        failure = report['failure'] = dict(stage=stage, kind=type(exc).__name__,
            lines=[f.lineno for f in traceback.extract_tb(exc.__traceback__) if Path(f.filename).name==Path(__file__).name])
        if not page.is_closed() and out:
            failure['details'] = page.evaluate("""()=>({
              audit:window.__reads?.summary(),result:window.__reads?.result,
              source:document.querySelector('[data-ex-source]')?.dataset.exSource,
              texts:[...document.querySelectorAll('[data-ex-value],.ex-foot,.ex-none,.ex-alert')]
                .map(e=>e.textContent).filter(s=>!s.includes('SYNTHETIC_LOCAL_ONLY')).slice(0,16)
            })""")
            page.screenshot(path=out/(engine+'-failed.png'), animations='disabled')
        print(engine, failure, flush=True)
    finally:
        ctx.close()
    return report

def local(value):
    path = value.replace('\\', '/')
    if path.startswith('//') or (not re.match(r'^[a-zA-Z]:/', path)
                                 and re.match(r'^[A-Za-z][A-Za-z0-9+.-]*:', path)):
        raise argparse.ArgumentTypeError('只接受本机目录')
    result = Path(value).resolve()
    if str(result).replace('\\','/').startswith('//'):
        raise argparse.ArgumentTypeError('只接受本机目录')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('docs', type=local, help='本机网页目录，应包含 relay/index.html')
    parser.add_argument('output', type=local, help='网页目录之外的新结果目录')
    parser.add_argument('--engine', choices=('edge','webkit'), nargs='+', default=['edge','webkit'])
    parser.add_argument('--only', choices=('all','timing','worker'), default='all')
    parser.add_argument('--screenshots', action='store_true', help='将合成截图保存到结果目录')
    parser.add_argument('--keep-samples', action='store_true', help='在结果目录保留这次生成的独立样本')
    args = parser.parse_args()
    entry = args.docs / 'relay/index.html'
    out = args.output
    if not __debug__:
        parser.error('请关闭 Python 的 -O 模式以启用测试断言')
    if not entry.is_file() or not (HERE/'media26.py').is_file():
        parser.error('请检查网页目录与 lab 辅助模块')
    if out.exists() or out == args.docs or args.docs in out.parents:
        parser.error('请指定网页目录之外尚未建立的新结果目录')
    import extension_worker
    import media26 as lab
    out.mkdir(parents=True)
    screenshots = out if args.screenshots else None
    results = dict(passed=False, environment=dict(platform=sys.platform, python=sys.version.split()[0],
        headless=True, entrySha256=sha256(entry.read_bytes()).hexdigest()), engines={}, method=[
            '页面捕获文件 change 至正确数值、单位、条数、段数和路径出现后再等两帧。第二帧核对 SVG 几何，时间取 performance.now。',
            '每组首轮另记，后五轮取中位数。含本地读文件、解码、统计与绘图，不含页面启动、样本生成、模板安装和自动化文件传递。',
            '每轮从示例进入文件，各组复用同一个临时页面。首轮不等于冷机磁盘读取，无头浏览器两帧不代表显示器实际扫描时间。',
            '合成温度单通道 30 万条，多通道各 10 万条，六卡共用单通道。复用计数额外测一次，不计入耗时。',
            'Worker 检查在独立上下文内执行。终止调用及取消点击事件内即时发起内存读请求，并核对是否已经撤销。',
            '仅检查由当前测试页面创建的内存 Blob，先验明有效和已撤销两种对照。若仍能读，记录后由测试脚本释放。'])

    def save():
        text = json.dumps(results,ensure_ascii=False,indent=2,allow_nan=False)
        (out/'results.json').write_text(text+'\n',encoding='utf8')

    with lab.browser_temp(out) as temp:
        paths, results['inputs'] = prepare((out if args.keep_samples else temp)/'samples')
        with lab.server(args.docs) as base, lab.sync_playwright() as pw:
            for engine in dict.fromkeys(args.engine):
                browser = lab.browser_for(pw,engine)
                reports = results['engines'][engine] = {}
                def keep(timing):
                    reports['timing'] = timing
                    save()
                try:
                    if args.only != 'worker':
                        keep(check(lab,browser,base,paths,results['inputs'],engine,screenshots,keep))
                    if args.only != 'timing':
                        reports['worker'] = extension_worker.check(
                            lab,browser,engine,base,screenshots,paths,ISOLATE,WATCH,TOKEN,PANEL)
                    for section, row in reports.items():
                        print(engine,section,'通过' if row['passed'] else '未通过',row.get('failure',''),flush=True)
                    save()
                finally:
                    browser.close()
    results['passed'] = all(row['passed'] for engine in results['engines'].values() for row in engine.values())
    save()
    if not results['passed']:
        raise SystemExit(1)


if __name__=='__main__':
    main()
