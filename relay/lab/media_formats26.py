"""本机网页的静音录像回看回归。只可传入已知无音轨的合成短片，建议 1～3 秒。

python -B -X utf8 relay/lab/media_formats26.py docs 新结果目录 --webm a.webm b.webm --mp4 c.mp4 --engine edge webkit

依赖仓库的 media26.py 和相应 Playwright 浏览器。脚本与辅助模块应在同一目录。
每个浏览器先用独立的原生 video 检验样例。能播放时要求页面播到结束，否则复核提示、
重试与即时释放。报告只记容器、序号和摘要，默认不截屏，不复制媒体。请使用每段不超过
32 MiB、60 秒的样例。测试仅访问本机临时页面，不读取真实设备。请勿使用 Python 的 -O 模式。
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import sys
import traceback

sys.dont_write_bytecode = True
LIMIT = 32 * 1024 * 1024

TOKEN = 'QA26_HIDDEN_LABEL'
# 记录的是网页是否曾回显合成标记，绝不收集任意界面文本或原始文件名。
WATCH = r"""token=>{
  const p=window.__fileGuard={bytes:[],exposed:false,badClock:false,unmuted:0,
    audio:0,wait:false,released:0,mode:'',pending:0,expected:0,failOnce:false,injected:0,atFailure:[]}
  const seen=new Set()
  const nativeLoad=HTMLMediaElement.prototype.load
  HTMLMediaElement.prototype.load=function(...args){
    if(p.failOnce&&this.matches('dialog[data-panel="video"] .vd-local video')&&
        this.hasAttribute('src')&&this.src.startsWith('blob:')){
      p.failOnce=false
      p.injected++
      this.dispatchEvent(new Event('error'))
      return
    }
    return nativeLoad.apply(this,args)
  }
  const panel='dialog[data-panel="video"]'
  const check=x=>{if(String(x??'').toLowerCase().includes(token.toLowerCase()))p.exposed=true}
  const observe=v=>{
    if(!v.matches(panel+' .vd-local video'))return
    seen.add(v)
    if(v.hasAttribute('src')&&!v.muted)p.unmuted++
    if(v.audioTracks?.length||v.webkitAudioDecodedByteCount>0)p.audio++
  }
  for(const event of ['loadedmetadata','play','playing','timeupdate','ended','volumechange','error'])
    document.addEventListener(event,e=>{if(e.target instanceof HTMLVideoElement)observe(e.target)},true)
  new MutationObserver(entries=>{
    for(const e of entries){
      check(e.oldValue)
      if(e.type==='attributes')check(e.target.getAttribute(e.attributeName))
      if(e.type==='characterData')check(e.target.data)
      for(const nodes of [e.addedNodes,e.removedNodes])
        for(const node of nodes)check(node.outerHTML??node.textContent)
    }
    for(const v of document.querySelectorAll(panel+' .vd-local video'))observe(v)
    const sheet=document.querySelector(panel)
    if(sheet&&/Infinity|NaN|undefined/.test(sheet.textContent))p.badClock=true
    // 首次看到失败提示的同一个微任务就核对。此时不等待关闭、重试或清理计时器。
    const v=sheet?.querySelector('[data-playback="unsupported"] video')
    if(v){
      const now=__mediaProbe.snapshot()
      if(p.atFailure.at(-1)?.attempt!==now.urlsCreated)
        p.atFailure.push({attempt:now.urlsCreated,liveUrls:now.liveUrls,src:v.hasAttribute('src'),
          paused:v.paused,hasStream:!!v.srcObject})
    }
  }).observe(document.body,{childList:true,subtree:true,attributes:true,
    attributeOldValue:true,characterData:true,characterDataOldValue:true})
  p.summary=()=>{
    let attached=0
    for(const v of seen){
      if(v.hasAttribute('src')||v.srcObject||!v.paused)attached++
    }
    return {exposed:p.exposed,badClock:p.badClock,unmuted:p.unmuted,audio:p.audio,
      watched:seen.size,attached,pending:p.pending,released:p.released,headerReads:p.bytes.slice(),
      injected:p.injected,atFailure:p.atFailure.slice()}
  }
  const original=Blob.prototype.arrayBuffer
  Blob.prototype.arrayBuffer=async function(){
    if(this.size>4096)return original.call(this)
    p.bytes.push(this.size)
    const mode=p.mode
    if(!mode||this.size!==p.expected)return original.call(this)
    p.mode=''
    if(mode==='fail-now')throw new DOMException(token,'NotReadableError')
    p.pending++
    try{
      await new Promise(done=>{p.release=done;p.wait=true})
      if(mode==='reject')throw new DOMException(token,'NotReadableError')
      return await original.call(this)
    }finally{
      p.wait=false;p.pending--;p.released++
    }
  }
  p.injectRead=(mode,n)=>{p.mode=mode;p.expected=Math.min(4096,n)}
}"""


def local(value):
    """必须传入本地文件系统路径，拒绝 URL、网络共享和命名管道。"""
    normalized = value.replace('\\', '/')
    drive = re.match(r'^[A-Za-z]:/', normalized)
    if normalized.startswith('//') or (not drive and re.match(r'^[A-Za-z][A-Za-z0-9+.-]+:', normalized)):
        raise argparse.ArgumentTypeError('只接受本地路径')
    path = Path(value).resolve()
    if str(path).startswith(('//', '\\\\')):
        raise argparse.ArgumentTypeError('只接受本地路径')
    return path


def samples(args):
    data, facts = {}, {}
    for ext in ('webm', 'mp4'):
        for index, file in enumerate(getattr(args, ext), 1):
            key = f'{ext}-{index}'
            if file.suffix.lower() != '.' + ext or not file.is_file():
                raise ValueError(f'{key} 的扩展名错误或文件不存在')
            if not 0 < file.stat().st_size <= LIMIT:
                raise ValueError(f'{key} 需要非空且不超过 32 MiB')
            with file.open('rb') as stream:
                body = stream.read(LIMIT + 1)
            matches = body.startswith(b'\x1a\x45\xdf\xa3') if ext == 'webm' else body[4:8] == b'ftyp'
            if not matches or len(body) > LIMIT:
                raise ValueError(f'{key} 体积或容器不符')
            # 辅助排除常见音轨。合成来源及无音轨仍由样例提供方确认。
            if re.search(rb'A_(?:OPUS|VORBIS)|hdlr.{8}soun', body, re.S):
                raise ValueError(f'{key} 疑似包含音轨')
            data[key] = body
            facts[key] = dict(ext=ext, bytes=len(body), sha256=sha256(body).hexdigest())
    return data, facts


# 不按浏览器名称推断解码能力。即便页面把所有文件都判成不支持，原生可播放的样例仍会报错。
def probe(page, content, ext):
    page.evaluate("""()=>{
      const input=document.createElement('input')
      input.type='file';input.hidden=true;input.id='native-file-probe'
      document.body.append(input)
    }""")
    element = page.locator('#native-file-probe')
    element.set_input_files(dict(name='synthetic.'+ext, mimeType='video/'+ext, buffer=content))
    result = element.evaluate("""async input=>{
      const v=document.createElement('video'), file=input.files[0]
      v.muted=true;v.playsInline=true
      const url=URL.createObjectURL(file.slice(0,file.size,file.type))
      let timer
      try{
        const status=await new Promise(resolve=>{
          timer=setTimeout(()=>resolve('timeout'),75000)
          v.onended=()=>resolve('ended')
          v.onerror=()=>resolve('unsupported')
          v.src=url
          v.play().catch(e=>resolve(e.name==='NotSupportedError'?'unsupported':'blocked'))
        })
        return {status,size:[v.videoWidth,v.videoHeight],audio:!!(v.audioTracks?.length||
          v.webkitAudioDecodedByteCount>0),errorCode:v.error?.code??null}
      }finally{
        clearTimeout(timer)
        v.onended=v.onerror=null
        v.pause();v.removeAttribute('src');v.load()
        URL.revokeObjectURL(url);input.remove()
      }
    }""")
    assert not result['audio'] and result['status'] in ('ended', 'unsupported'), result
    return result


def check(lab, browser, engine, base, data, facts, screenshots):
    expect, snapshot = lab.expect, lab.snapshot
    errors, diagnostics = [], []
    url = base+'relay/#video'
    context = lab.session(browser, url, False, errors)
    page = context.new_page()
    page.set_default_timeout(13500)
    page.on('pageerror', lambda e: errors.append('页面运行异常'))
    page.on('download', lambda d: errors.append('发生意外下载'))
    page.on('response', lambda res: errors.append('HTTP '+str(res.status)) if res.status >= 400 else None)

    def console(msg):
        if TOKEN.lower() in msg.text.lower():
            errors.append('控制台回显了标记')
        if msg.type == 'error':
            diagnostics.append('媒体资源' if 'blob:' in msg.text else '其他控制台错误')

    page.on('console', console)
    sheet = page.locator('dialog[data-panel=video]')
    view = sheet.locator('[data-video-state]')
    playback = sheet.locator('[data-playback]')
    report = dict(browser=browser.version, passed=False, native={}, opened={}, rejected={}, errors=errors,
                  consoleErrors=diagnostics)
    stage = '启动'

    def shot(label):
        if screenshots:
            page.screenshot(path=screenshots / f'{engine}-{label}.png', animations='disabled')

    def cmd(label):
        return sheet.locator('[data-cmd="video-'+label+'"]')

    def state(label):
        expect(view).to_have_attribute('data-video-state', label, timeout=12000)

    def watch(closed=False):
        f = page.evaluate('__fileGuard.summary()')
        assert not any(f[k] for k in ('exposed', 'badClock', 'unmuted', 'audio')), f
        if closed:
            assert not f['attached'], f
        assert not errors, errors
        return f

    def clean():
        s = lab.drained(page)
        assert not any(s[k] for k in ['calls','tracks','streams','recorders','permissions','enumerations',
                                      'otherDevices','badAudio','recorderAudio','activeTracks','liveUrls']), s
        watch(True)
        return s

    def upload(ext, content, label, mime=None):
        nonlocal stage
        stage = label
        state('idle')
        cmd('file').set_input_files(dict(name=TOKEN+'-'+label+'.'+ext,
                                         mimeType=mime or 'video/'+ext, buffer=content))
        assert cmd('file').evaluate("input=>!input.value&&!input.files.length")
        watch()

    def discard():
        cmd('discard').click()
        state('idle')
        expect(playback).to_have_count(0)
        return clean()

    def issue():
        expect(playback).to_have_attribute('data-playback','unsupported',timeout=11500)
        alert = playback.get_by_role('alert')
        expect(alert).to_contain_text(re.compile('不能解码|没有可显示|未能及时读取|无法打开|没有开始播放'))
        expect(cmd('retry')).to_be_visible()
        expect(cmd('play')).to_have_count(0)
        expect(cmd('download')).to_have_count(0)
        guard = watch(True)
        now = snapshot(page)
        immediate = guard['atFailure'][-1]
        assert immediate['attempt']==now['urlsCreated'] and immediate['liveUrls']==0, immediate
        assert immediate['paused'] and not immediate['src'] and not immediate['hasStream'], immediate
        assert now['liveUrls']==0 and now['urlsCreated']==now['urlsRevoked']
        assert playback.locator('video').evaluate('v=>v.paused&&!v.srcObject&&!v.hasAttribute("src")')
        message = alert.locator('strong').inner_text()
        assert TOKEN not in message
        return dict(status='unsupported', message=message, retainedInReview=now['liveUrls'],
                    releasedAtAlert=True)

    def compact():
        page.set_viewport_size(dict(width=390,height=844))
        page.wait_for_timeout(240)
        cmd('discard').scroll_into_view_if_needed()
        info = sheet.evaluate("""root=>{
          const nodes=[root,...root.querySelectorAll('.vd-body,.vd-local,.vd-meta,.vd-actions,.vd-timeline,.vd-tip')]
          const overflow=nodes.filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+2).map(n=>n.className)
          const outside=[...root.querySelectorAll('button:not([disabled])')].filter(b=>{
            if(!b.getClientRects().length)return false
            const rect=b.getBoundingClientRect()
            return rect.left< -1||rect.right>innerWidth+1||rect.top< -1||rect.bottom>innerHeight+1
          }).map(b=>b.dataset.cmd)
          return {width:innerWidth,height:innerHeight,overflow,outside}
        }""")
        shot('compact')
        page.set_viewport_size(dict(width=1366,height=820))
        page.wait_for_timeout(150)
        return info

    def evaluate_player(reference=None, *, damaged=False):
        state('review')
        expect(cmd('download')).to_have_count(0)
        expect(sheet.locator('.vd-meta')).to_contain_text('本地文件')
        expect(sheet.locator('.vd-tip')).to_contain_text('静音')
        expect(playback).to_have_attribute('data-playback', re.compile('^(ready|unsupported)$'), timeout=11500)
        if playback.get_attribute('data-playback')=='ready':
            video = playback.locator('video')
            assert video.evaluate("v=>v.muted&&!v.srcObject&&v.src.startsWith('blob:')")
            initial = sheet.evaluate("""sheet=>{
              const v=sheet.querySelector('.vd-local video')
              return {durationMs:Number.isFinite(v.duration)?Math.round(v.duration*1000):null,
                seekDisabled:sheet.querySelector('.vd-timeline input').disabled,
                clock:[...sheet.querySelectorAll('.vd-timeline output')].map(e=>e.textContent)}
            }""")
            if initial['durationMs'] is None:
                assert initial['seekDisabled'] and initial['clock'][-1]=='—', initial
            cmd('play').click()
            expect(playback).to_have_attribute('data-playback',re.compile('^(ended|unsupported)$'),timeout=75000)
        if playback.get_attribute('data-playback')=='unsupported':
            result = issue()
            assert damaged or reference['status'] == 'unsupported', result
            return result
        assert not damaged, '不应成功播放破损或注入失败的样例'
        result = lab.played(page)
        assert result['ended'] and result['playedMs'] > 50 and min(result['size']) > 0, result
        if reference['status'] == 'ended':
            assert result['size'] == reference['size'], result
        result['status'] = 'ended'
        result['initial'] = initial
        result['clock'] = sheet.locator('.vd-timeline output').all_inner_texts()
        assert all(re.fullmatch(r'(?:\d+:)?\d{2}:\d{2}|—',v) for v in result['clock'])
        watch()
        return result

    def retry(reference=None, *, damaged=False):
        before = snapshot(page)
        cmd('retry').click()
        page.wait_for_function('n=>__mediaProbe.snapshot().urlsCreated>n',arg=before['urlsCreated'])
        result = evaluate_player(reference, damaged=damaged)
        after = snapshot(page)
        assert before['liveUrls']==0
        assert after['urlsCreated']==before['urlsCreated']+1
        if result['status']=='unsupported':
            assert after['urlsRevoked']==before['urlsRevoked']+1 and after['liveUrls']==0
        else:
            assert after['liveUrls']==1
        return result

    def reject(label, ext, content, expected):
        before = clean()
        upload(ext, content, label)
        expect(sheet.get_by_role('alert')).to_contain_text(expected)
        state('idle')
        assert clean()['urlsCreated'] == before['urlsCreated']
        report['rejected'][label] = True

    try:
        page.goto(url, wait_until='domcontentloaded', timeout=45000)
        expect(sheet).to_be_visible(timeout=25000)
        state('idle')
        page.evaluate('document.fonts.ready')
        report['version'] = page.evaluate("document.querySelector('meta[name=relay-version]')?.content")
        for key, payload in data.items():
            stage = 'native-' + key
            report['native'][key] = probe(page, payload, facts[key]['ext'])
            lab.drained(page)
        page.evaluate(WATCH, TOKEN)
        clean()
        for key, payload in data.items():
            upload(facts[key]['ext'], payload, key, mime='application/octet-stream')
            result = evaluate_player(report['native'][key])
            report['opened'][key] = result
            if key == 'webm-1':
                shot('first')
                report['compact'] = compact()
                if result['status']=='unsupported':
                    report['retryValid'] = retry(result)
            discard()
            print(engine,key,result['status'],flush=True)

        opened = report['opened']
        played = [k for k, row in opened.items() if row['status'] == 'ended']
        report['coverage'] = dict(played=len(played), unsupported=len(opened) - len(played))
        # 优先选本机能播放的最短合成短片验证同文件重试。若全部不支持，仍需再次明确提示。
        chosen = min(played, key=lambda k: opened[k]['playedMs'], default='mp4-1')
        report['retryInput'] = chosen
        ext, payload, reference = facts[chosen]['ext'], data[chosen], opened[chosen]
        other = 'webm-1' if ext == 'mp4' else 'mp4-1'

        # 头部阶段拒绝的输入不应创建任何可播放对象。
        reject('playlist','mp4',b'#EXTM3U\n#EXT-X-STREAM-INF\nlocal','头部')
        reject('bad-extension','m3u8',data['webm-1'],'仅支持')
        reject('wrong-container','webm',data['mp4-1'],'头部')
        reject('short-mp4','mp4',data['mp4-1'][:12],'头部')
        reject('short-webm','webm',data['webm-1'][:8],'头部')
        reject('bad-ebml','webm',b'\x1a\x45\xdf\xa3\x84webm\x00\x00','头部')
        reject('empty','webm',b'','非空')
        stage = 'oversize'
        before = clean()
        previous = watch()['headerReads']
        cmd('file').evaluate("""(el,token)=>{
          const unit=new Blob([new Uint8Array(1024*1024)])
          const f=new File([...Array(32).fill(unit),'!'],token+'.mp4',{type:'video/mp4'})
          const dt=new DataTransfer()
          dt.items.add(f);el.files=dt.files;el.dispatchEvent(new Event('change',{bubbles:true}))
          if(f.size!==33554433||el.value)throw Error('容量样例无效')
        }""",TOKEN)
        expect(sheet.get_by_role('alert')).to_contain_text('32 MiB')
        state('idle')
        assert clean()['urlsCreated']==before['urlsCreated']
        assert watch()['headerReads']==previous
        report['rejected']['over-limit']=True
        page.evaluate("n=>__fileGuard.injectRead('fail-now',n)", len(data['mp4-1']))
        reject('read-failed', 'mp4', data['mp4-1'], '读取短片头部失败')
        page.evaluate("n=>__fileGuard.injectRead('fail-now',n)", 12)
        reject('read-failed-small', 'mp4', data['mp4-1'][:12], '读取短片头部失败')

        # 容器头部合法，但只有媒体数据块且没有视频描述，交由浏览器解码失败。
        damaged = b'\x00\x00\x00\x14ftypisom\x00\x00\x02\x00mp42'+b'\x00\x00\x00\x10mdat'+b'\x00'*8
        upload('mp4',damaged,'malformed-media')
        report['decoderError'] = evaluate_player(damaged=True)
        stage = 'retry-damaged'
        report['retryDamaged'] = retry(damaged=True)
        shot('retry')
        discard()
        upload(ext, payload, 'good-after-retry')
        report['afterRetry'] = evaluate_player(reference)
        discard()

        # 只注入一次媒体 error。重试沿用同一份原始 Blob 和原生解码器，不再注入错误。
        page.evaluate('__fileGuard.failOnce=true')
        upload(ext, payload, 'transient-error')
        report['transient'] = evaluate_player(damaged=True)
        assert watch()['injected']==1
        stage = 'retry-same-file'
        report['sameFileRetry'] = retry(reference)
        discard()

        report['cancelled'] = {}
        for late in ['resolve','reject']:
            page.evaluate('([mode,n])=>__fileGuard.injectRead(mode,n)', [late, len(data[other])])
            before = clean()
            upload(facts[other]['ext'], data[other], 'late-'+late)
            page.wait_for_function('__fileGuard.wait')
            state('reading')
            cmd('cancel').click()
            state('idle')
            expect(sheet).to_contain_text('已取消打开文件')
            assert clean()['urlsCreated']==before['urlsCreated']
            upload(ext, payload, 'new-'+late)
            state('review')
            expect(sheet.locator('.vd-meta')).to_contain_text(ext.upper())
            staged = snapshot(page)
            page.evaluate('__fileGuard.release()')
            page.wait_for_function('!__fileGuard.wait&&!__fileGuard.pending')
            # 等待读取真正完成后再跨过页面渲染，避免依据固定延时判定。
            page.evaluate('()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))')
            state('review')
            expect(sheet.locator('.vd-meta')).to_contain_text(ext.upper())
            assert staged['urlsCreated']==snapshot(page)['urlsCreated']
            report['cancelled'][late] = evaluate_player(reference)
            discard()

        upload(ext, payload, 'close-review')
        state('review')
        expect(playback).to_be_visible()
        cmd('close').click()
        expect(sheet).to_be_hidden()
        end = clean()
        report['cleanup'] = {k:end[k] for k in ['calls','permissions','enumerations','otherDevices',
          'badAudio','recorderAudio','tracks','activeTracks','activeTimers','activeRecorders','recorders',
          'urlsCreated','urlsRevoked','liveUrls','pending']}
        stage = '资源与界面核对'
        report['guard'] = watch(True)
        assert report['guard']['released']==2 and not report['guard']['pending']
        assert all(row['paused'] and not row['src'] and not row['hasStream'] and not row['liveUrls']
                   for row in report['guard']['atFailure'])
        assert not diagnostics and not report['compact']['overflow'] and not report['compact']['outside']
        report['passed'] = True
    except Exception as exc:
        report['failure'] = dict(stage=stage,kind=type(exc).__name__,
          lines=[f.lineno for f in traceback.extract_tb(exc.__traceback__) if Path(f.filename).name==Path(__file__).name])
        if not page.is_closed():
            report['failure']['state'] = view.get_attribute('data-video-state') if view.count() else 'closed'
            report['failure']['guard'] = page.evaluate('window.__fileGuard?.summary()')
        print(engine, report['failure'],flush=True)
    finally:
        context.close()
    return report


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('docs', type=local, help='包含 relay/index.html 的网页根目录')
    p.add_argument('output', type=local, help='新建或空的测试输出目录')
    p.add_argument('--webm', type=local, required=True, nargs='+', help='无音轨合成 WebM 样例')
    p.add_argument('--mp4', type=local, required=True, nargs='+', help='无音轨合成 MP4 样例')
    p.add_argument('--engine', choices=('edge', 'webkit', 'chromium'), nargs='+', default=['edge', 'webkit'])
    p.add_argument('--screenshots', action='store_true', help='保存合成短片界面的宽屏、窄屏与重试截图')
    args = p.parse_args()
    if not __debug__:
        p.error('请关闭 Python 的 -O 模式以启用测试断言')
    entry = args.docs / 'relay/index.html'
    out = args.output
    if not entry.is_file() or not (Path(__file__).resolve().parent/'media26.py').is_file():
        p.error('请检查 docs 目录与本地 lab 目录')
    if out == args.docs or args.docs in out.parents or (
            out.exists() and (not out.is_dir() or any(out.iterdir()))):
        p.error('输出目录须位于网页目录之外，且为空或尚未建立')
    try:
        data, facts = samples(args)
    except ValueError as exc:
        p.error(str(exc))
    except OSError:
        p.error('合成样例不可读')
    import media26 as lab
    out.mkdir(parents=True, exist_ok=True)
    result = dict(passed=False, inputs=facts, entrySha256=sha256(entry.read_bytes()).hexdigest(), engines={})

    def save():
        text = json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False)
        (out/'results.json').write_text(text+'\n', encoding='utf8')

    with lab.browser_temp(out), lab.server(args.docs) as base, lab.sync_playwright() as pw:
        for engine in dict.fromkeys(args.engine):
            if engine == 'chromium':
                browser = pw.chromium.launch(args=['--no-first-run', '--disable-background-networking'])
            else:
                browser = lab.browser_for(pw, engine)
            try:
                report = check(lab, browser, engine, base, data, facts, out if args.screenshots else None)
                result['engines'][engine] = report
                save()
                print(engine, '通过' if report['passed'] else '未通过', report.get('coverage', {}), flush=True)
            finally:
                browser.close()
    result['passed'] = all(r['passed'] for r in result['engines'].values())
    save()
    if not result['passed']:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
