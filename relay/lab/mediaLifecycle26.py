"""仅用合成画面验证 Edge 的默认录像时限和模拟页面隐藏。
python -B mediaLifecycle26.py 网页构建目录 新结果目录 [--quick]
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import sys
from urllib.parse import unquote, urlsplit

# 导入相邻辅助模块时也不写入仓库缓存。
sys.dont_write_bytecode = True
BASE = 'https://relay.invalid/relay/#video'
PANEL = 'dialog[data-panel=video]'


class CheckError(Exception):
    """只传入固定的本地诊断文案。"""


def check(ok, message):
    if not ok:
        raise CheckError(message)


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('docs', type=Path, help='含 relay/index.html 的本地构建目录')
    parser.add_argument('out', type=Path, help='必须是新目录，且位于网页构建和辅助模块目录之外')
    parser.add_argument('--quick', action='store_true', help='仅执行模拟页面隐藏测试')
    args = parser.parse_args()
    if not __debug__:
        parser.error('请勿使用 -O 禁用辅助模块的断言')
    for path in (args.docs, args.out, Path(__file__).parent):
        if path.as_posix().startswith('//'):
            parser.error('仅接受本地路径')
    docs, out, lab = (p.resolve() for p in (args.docs, args.out, Path(__file__).parent))
    site = (docs/'relay').resolve()
    if not site.is_relative_to(docs) or not (site/'index.html').is_file():
        parser.error('本地构建目录须包含 relay/index.html')
    for name in ('media26.py', 'media_probe26.py', 'webperf22.py', 'webprobe22.js'):
        if not (lab/name).is_file():
            parser.error('辅助模块目录缺少 '+name)
    if out.is_relative_to(docs) or out.is_relative_to(lab):
        parser.error('结果目录不能位于网页或辅助模块目录内')
    if out.exists() or args.out.is_symlink():
        parser.error('结果路径已存在，拒绝覆盖')
    return site, out, args.quick


def serve(site, route):
    """只从已指定的本地构建中返回静态资源，不开 HTTP 服务。"""
    request = route.request
    url = urlsplit(request.url)
    if request.method == 'GET' and url.scheme == 'https' and url.netloc == 'relay.invalid':
        if url.path == '/favicon.ico':
            return route.fulfill(status=204)
        if url.path.startswith('/relay/'):
            tail = unquote(url.path[len('/relay/'):]) or 'index.html'
            if not tail.startswith('/') and '\\' not in tail and ':' not in tail and '..' not in tail.split('/'):
                target = (site/tail).resolve()
                if target.is_relative_to(site) and target.is_file():
                    mime = {'.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
                            '.bin': 'application/octet-stream'}.get(target.suffix)
                    return route.fulfill(path=target, content_type=mime)
    return route.fallback()  # 原有 session 的拦截器负责拒绝其他请求。


# 记录实际编码器调用、呈现帧、合成画布停止绘制及轨道释放。内部时间均来自同页单调时钟。
OBSERVE = r"""
() => {
  const life = window.__videoLife = {starts:[], stops:[], trackEnds:[], visibility:[], frames:0}
  const recorder = MediaRecorder.prototype, start = recorder.start, stop = recorder.stop
  recorder.start = function(...args) {
    life.starts.push(performance.now())
    return start.call(this, ...args)
  }
  recorder.stop = function(...args) {
    life.stops.push(performance.now())
    return stop.call(this, ...args)
  }
  const tracks = MediaStreamTrack.prototype, end = tracks.stop
  tracks.stop = function(...args) {
    const value = end.call(this, ...args)
    life.trackEnds.push({hidden:document.hidden, state:this.readyState, t:performance.now()})
    return value
  }
  const canvas = CanvasRenderingContext2D.prototype, print = canvas.fillText
  canvas.fillText = function(text, ...args) {
    if(this.canvas.hasAttribute('data-video-pattern') && /^\d+:\d\d$/.test(text)) life.frames++
    return print.call(this, text, ...args)
  }
  document.addEventListener('visibilitychange', e => {
    life.visibility.push({hidden:document.hidden, trusted:e.isTrusted, t:performance.now()})
  }, true)
}
"""

# 只模拟应用能看到的属性和事件，不代表操作系统实际调度过后台页面。
VISIBILITY = r"""
hidden => {
  if(hidden) {
    if(document.hidden || Object.hasOwn(document,'hidden') || Object.hasOwn(document,'visibilityState'))
      throw Error('页面初始可见性异常')
    Object.defineProperty(document,'hidden',{configurable:true,value:true})
    Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'})
  } else {
    delete document.hidden
    delete document.visibilityState
  }
  document.dispatchEvent(new Event('visibilitychange'))
}
"""


class Video:
    def __init__(self, page, media, probe, expect):
        self.page, self.media, self.probe, self.expect = page, media, probe, expect
        self.sheet = page.locator(PANEL)
        self.view = self.sheet.locator('[data-video-state]')
        self.player = self.sheet.locator('[data-playback] video')

    def cmd(self, name):
        return self.sheet.locator('[data-cmd="video-'+name+'"]')

    def state(self, phase, timeout=12000):
        self.expect(self.view).to_have_attribute('data-video-state', phase, timeout=timeout)

    def snapshot(self):
        return self.probe.snapshot(self.page)

    def counters(self):
        return self.page.evaluate('window.__videoLife')

    def discard(self, confirm):
        self.cmd('discard').click()
        if confirm:
            self.cmd('discard-confirm').click()
        self.state('idle')
        return self.media.drained(self.page)

    def playback(self, size):
        self.state('review')
        self.cmd('play').click()
        decoded = self.media.played(self.page)
        self.expect(self.sheet.locator('[data-playback]')).to_have_attribute('data-playback', 'ended')
        check(decoded['ended'] and decoded['size'] == size, '解码结尾或视频尺寸不符')
        return decoded

    def long_recording(self, out, result):
        page = self.page
        self.cmd('pattern').click()
        self.state('preview')
        size = self.media.pattern(self.sheet.locator('canvas[data-video-pattern]'))
        check(size == [960, 540], '合成画布尺寸不符')
        before = self.snapshot()
        check(not before['calls'] and before['activeTracks'] == 1, '合成来源检查失败')
        self.cmd('record').click()
        self.state('recording')
        page.wait_for_function('__mediaProbe.snapshot().activeRecorders===1')
        print('合成录制已启动，等待默认时限自动停止。', flush=True)
        self.state('review', timeout=80000)
        captured, trace = self.snapshot(), self.counters()
        check(len(trace['starts']) == len(trace['stops']) == captured['recorderStops'] == 1,
              '编码器启停次数异常')
        check(not captured['calls'] and not captured['activeTracks'] and not captured['activeRecorders'],
              '自动收尾后仍有活动来源或设备调用')
        result['encoderMs'] = round(trace['stops'][0]-trace['starts'][0], 1)
        result['chunks'] = captured['chunks']
        result['canvasFrames'] = trace['frames']
        clip, result['export'] = self.media.export_clip(page, self.cmd('download'), out,
                                                       captured['bytes']-before['bytes'])
        self.discard(True)
        self.cmd('file').set_input_files(str(clip))
        self.state('review')
        self.player.evaluate("""v=>{
          const seen = v.__presented = {count:0, last:null}
          function frame(now, meta) {
            seen.count++
            seen.last = meta.mediaTime
            if(v.isConnected && !v.ended) v.requestVideoFrameCallback(frame)
          }
          if(v.requestVideoFrameCallback) v.requestVideoFrameCallback(frame)
        }""")
        print('已从下载文件重新打开，等待 1× 自然播放至结尾。', flush=True)
        page.set_default_timeout(85000)
        try:
            result['decoded'] = self.playback(size)
        finally:
            page.set_default_timeout(12000)
        result['last'] = last = self.player.evaluate("""v=>{
          const q = v.getVideoPlaybackQuality()
          return {dropped:q.droppedVideoFrames, total:q.totalVideoFrames, corrupted:q.corruptedVideoFrames,
            current:v.currentTime, rate:v.playbackRate, ended:v.ended, muted:v.muted, error:v.error?.code??null,
            intervals:Array.from({length:v.played.length},(_,i)=>[v.played.start(i),v.played.end(i)]),
            presented:v.__presented}
        }""")
        self.sheet.screenshot(path=out/'ended.png')
        released = self.discard(False)
        check(not released['calls'], '合成录制或本地回看发生了媒体请求')
        check(sha256(clip.read_bytes()).hexdigest() == result['export']['sha256'], '重开后原文件发生变化')
        check(self.counters()['frames'] == trace['frames'] > 0, '来源关闭后画布仍在更新')
        check(59000 <= result['encoderMs'] <= 63500, '自动收尾时间超出试验范围')
        check(58000 <= result['decoded']['playedMs'] <= 62000, '实际播放时长偏离一分钟')
        check(last['ended'] and not last['error'] and last['rate'] == 1 and last['muted'] and last['total'] > 0,
              '未能按正常速度静音播放至结尾')
        check(last['presented']['last'] is not None and last['presented']['last'] >= 58,
              '未收到接近一分钟的最后视频帧')

    def background(self, result):
        page = self.page
        result['method'] = 'simulated visibilitychange'
        result['cases'] = []
        for case in ('preview', 'recording', 'late'):
            item = dict(case=case)
            result['cases'].append(item)
            self.state('idle')
            before, trace = self.media.drained(page), self.counters()
            mode = 'late' if case == 'late' else 'ok'
            page.evaluate('value=>__mediaProbe.mode(value)', mode)
            self.cmd('camera').click()
            page.wait_for_function('n=>__mediaProbe.snapshot().calls===n+1', arg=before['calls'])
            request = self.snapshot()['requests'][-1]
            check(request['audioFalse'] and request['video'] and request['mode'] == mode,
                  '模拟来源请求参数异常')
            if case == 'late':
                self.state('requesting')
                check(self.snapshot()['pending'] == [request['id']], '未形成待决请求')
            else:
                self.state('preview')
                page.wait_for_function("""()=>[...document.querySelectorAll('dialog[data-panel=video] video')].some(
                  v=>v.srcObject?.active&&v.videoWidth===640&&v.videoHeight===360&&
                  v.currentTime>0&&!v.srcObject.getAudioTracks().length)""")
                if case == 'recording':
                    self.cmd('record').click()
                    self.state('recording')
                    page.wait_for_function('__mediaProbe.snapshot().activeRecorders===1')
                    page.wait_for_timeout(1750)
            check(self.snapshot()['activeTracks'] == int(case != 'late'), '切换前活动轨道数异常')
            expected = 'review' if case == 'recording' else 'idle'
            page.evaluate(VISIBILITY, True)
            try:
                self.state(expected)
                if case == 'late':
                    check(page.evaluate('id=>__mediaProbe.release(id)', request['id']) == 1,
                          '未能放行指定的模拟请求')
                page.wait_for_function("""()=>{
                    const s=__mediaProbe.snapshot()
                    return !s.pending.length&&!s.activeTracks&&!s.activeTimers&&!s.activeRecorders
                }""")
                page.wait_for_timeout(700)
            finally:
                page.evaluate(VISIBILITY, False)
            page.wait_for_timeout(2000)
            self.state(expected)
            after, counters = self.snapshot(), self.counters()
            item['events'] = events = counters['visibility'][len(trace['visibility']):]
            item['stops'] = stops = counters['trackEnds'][len(trace['trackEnds']):]
            check([(e['hidden'], e['trusted']) for e in events] == [(True, False), (False, False)],
                  '模拟页面事件未按顺序发生')
            check(stops and all(s['hidden'] and s['state'] == 'ended' for s in stops),
                  '视频轨道未在模拟隐藏期间停止')
            check(after['calls'] == before['calls']+1 and after['endedTracks'] == before['endedTracks']+1,
                  '返回前台后来源发生额外调用或未完全释放')
            if case == 'late':
                check(after['lateStreams'] == before['lateStreams']+1, '迟到模拟流未到达')
            if case == 'recording':
                check(after['recorderStops'] == before['recorderStops']+1 and after['bytes'] > before['bytes'],
                      '隐藏时未能完成录制收尾')
                item['playback'] = self.playback([640, 360])
                self.discard(True)
            item['calls'] = self.media.drained(page)['calls']
            check(item['calls'] == before['calls']+1, '返回前台后意外重启来源')
            item['passed'] = True
            print('模拟页面隐藏通过', case, flush=True)

def run(browser, site, out, name, result, media, probe, expect):
    faults = []
    context = media.session(browser, BASE, True, faults)
    context.route('https://relay.invalid/**', lambda route: serve(site, route))
    page = context.new_page()
    page.set_default_timeout(12000)
    page.on('pageerror', lambda _: faults.append('页面异常'))
    page.on('response', lambda response: faults.append('静态资源错误') if response.status >= 400 else None)
    app = Video(page, media, probe, expect)
    try:
        page.goto(BASE, wait_until='domcontentloaded', timeout=45000)
        expect(app.sheet).to_be_visible(timeout=30000)
        app.state('idle')
        check(page.evaluate('!!window.__mediaProbe && Object.isFrozen(window.__mediaProbe)'), '媒体替身未生效')
        initial = media.drained(page)
        check(not initial['calls'] and not initial['tracks'] and initial['canvas'] and initial['recorder'],
              '需要支持画布捕获和本机录像的 Edge，且不得有初始媒体请求')
        version = page.locator('meta[name=relay-version]').get_attribute('content') or ''
        result['version'] = version if re.fullmatch(r'\d+\.\d+\.\d+', version) else None
        page.evaluate(OBSERVE)
        if name == 'long':
            app.long_recording(out, result)
        else:
            app.background(result)
        result['final'] = final = media.drained(page)
        probe.assert_clean(final)
        check(final['calls'] == (0 if name == 'long' else 3), '媒体替身请求次数不符')
        check(not faults, '页面出现错误或请求了不允许的资源')
        result['passed'] = True
    finally:
        result['pageFaults'] = len(faults)
        context.close()


def main():
    site, out, quick = arguments()
    try:
        import media26 as media
        import media_probe26 as probe
        from playwright.sync_api import expect, sync_playwright
    except Exception:
        raise SystemExit('无法导入测试辅助模块或 Playwright，请核对本地环境。') from None
    try:
        out.mkdir(parents=True, exist_ok=False)
    except OSError:
        raise SystemExit('无法新建结果目录，已有内容不会被覆盖。') from None
    report = dict(passed=False, quick=quick, offline=True, indexSha256=sha256((site/'index.html').read_bytes()).hexdigest(),
                  long={'skipped': quick}, background={'skipped': False})
    try:
        with probe.browser_temp(out), sync_playwright() as pw:
            for name in (('background',) if quick else ('long', 'background')):
                result = report[name]
                result['passed'] = False
                browser = pw.chromium.launch(channel='msedge', args=[
                    '--no-first-run', '--disable-background-networking', '--disable-sync',
                    '--use-fake-device-for-media-stream'])
                try:
                    report['edge'] = browser.version
                    run(browser, site, out, name, result, media, probe, expect)
                finally:
                    browser.close()
        report['passed'] = True
    except Exception as error:
        # 不将系统路径、原始异常或浏览器日志写入共享结果。
        report['failure'] = str(error) if isinstance(error, CheckError) else type(error).__name__
    with (out/'results.json').open('x', encoding='utf8') as handle:
        json.dump(report, handle, indent=2, ensure_ascii=False)
        handle.write('\n')
    if not report['passed']:
        raise SystemExit('回归未通过，请核对 results.json。'+report['failure'])
    print('已完成，结果保存在新目录的 results.json。')


if __name__ == '__main__':
    try:
        main()
    except OSError:
        raise SystemExit('本地目录或文件无法访问，请核对读写权限。') from None
