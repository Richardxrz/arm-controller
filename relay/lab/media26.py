"""本地实页视频回归。只录制页面生成的测试图，不授予设备权限。
python -B -X utf8 relay/lab/media26.py docs 新结果目录 --engine edge webkit
也可把 docs 换为离线 .html 入口。
"""
import argparse
from contextlib import nullcontext, suppress
from hashlib import sha256
import json
from pathlib import Path
import re
import traceback
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from media_probe26 import INIT, assert_clean, browser_temp, snapshot
from webperf22 import browser_for, server


def session(browser, url, offline, faults):
    """允许本页静态资源和内存对象。离线入口最多再转到工程内的预构建页。"""
    ctx = browser.new_context(viewport=dict(width=1366, height=820), locale='zh-CN',
                              permissions=[], offline=offline, service_workers='block', accept_downloads=True)
    origin = urlsplit(url)
    allowed = {origin.path}
    if offline and origin.path.endswith('/Relay.html'):
        allowed.add(origin.path[:-len('Relay.html')]+'project/app/dist/index.html')

    def guard(route):
        u = urlsplit(route.request.url)
        asset = u.path in allowed if offline else u.path.startswith(origin.path) or u.path == '/favicon.ico'
        if u.scheme in ('blob', 'data') or (route.request.method == 'GET' and asset and
                                            u.scheme == origin.scheme and u.netloc == origin.netloc):
            return route.continue_()
        faults.append('拦截了非本页请求')
        return route.abort()

    ctx.route('**/*', guard)
    ctx.add_init_script(script=INIT)
    return ctx


def drained(page):
    page.wait_for_function("""() => {
      const s=__mediaProbe.snapshot()
      return !s.pending.length&&!s.activeTracks&&!s.activeTimers&&!s.activeRecorders&&!s.liveUrls
    }""", timeout=12000)
    result = snapshot(page)
    assert_clean(result)
    return result


def pattern(canvas):
    expect(canvas).to_be_visible()
    # 只在浏览器中比较低分辨率像素，减少动态效果时也允许时钟每秒更新一次。
    return canvas.evaluate("""async c=>{
      const copy=document.createElement('canvas')
      copy.width=160;copy.height=90
      const ctx=copy.getContext('2d',{willReadFrequently:true})
      function pixels(){
        ctx.drawImage(c,0,0,copy.width,copy.height)
        return new Uint32Array(ctx.getImageData(0,0,copy.width,copy.height).data.buffer)
      }
      const first=pixels(), start=performance.now()
      if(new Set(first).size<5)throw Error('合成预览缺少图像内容')
      while(performance.now()-start<4000){
        await new Promise(resolve=>setTimeout(resolve,100))
        if(pixels().some((v,i)=>v!==first[i]))return [c.width,c.height]
      }
      throw Error('合成预览未更新')
    }""")


def played(page):
    # 录制容器的 duration 可以是 Infinity，检查实际解码尺寸与已播放时间。
    handle = page.wait_for_function("""()=>{
      for(const v of document.querySelectorAll('dialog[data-panel="video"] video')){
        if(v.srcObject||v.error||!v.ended||!v.muted||!v.videoWidth||!v.videoHeight||!v.played.length)continue
        const elapsed=v.played.end(0)-v.played.start(0)
        if(elapsed>0.05)return {size:[v.videoWidth,v.videoHeight],playedMs:Math.round(elapsed*1000),
          ended:v.ended,frames:v.getVideoPlaybackQuality?.().totalVideoFrames??null}
      }
      return false
    }""")
    try:
        return handle.json_value()
    finally:
        handle.dispose()


def export_clip(page, button, out, expected_size):
    with page.expect_download(timeout=15000) as download:
        button.click()
    item = download.value
    ext = Path(item.suggested_filename).suffix.lower()
    assert ext in ('.mp4', '.webm'), ext
    target = out/('synthetic'+ext)
    item.save_as(str(target))
    assert 0 < target.stat().st_size == expected_size <= 32*1024*1024
    data = target.read_bytes()
    if ext == '.webm':
        assert data.startswith(b'\x1a\x45\xdf\xa3')
    else:
        assert data[4:8] == b'ftyp'
    return target, dict(extension=ext, bytes=len(data), sha256=sha256(data).hexdigest())


def check(browser, url, offline, out, engine):
    out.mkdir()
    faults = []
    ctx = session(browser, url, offline, faults)
    page = ctx.new_page()
    page.set_default_timeout(12000)
    page.on('pageerror', lambda err: faults.append(str(err)[:120]))
    page.on('response', lambda res: faults.append('HTTP '+str(res.status)) if res.status >= 400 else None)
    sheet = page.locator('dialog[data-panel=video]')
    view = page.locator('dialog[data-panel=video][data-video-state], dialog[data-panel=video] [data-video-state]')

    def cmd(name):
        return sheet.locator('[data-cmd="video-'+name+'"]')

    def state(name):
        expect(view).to_have_attribute('data-video-state', name, timeout=12000)

    def camera(mode):
        before = snapshot(page)['calls']
        page.evaluate('value=>__mediaProbe.mode(value)', mode)
        cmd('camera').click()
        page.wait_for_function('n=>__mediaProbe.snapshot().calls>n', arg=before)
        current = snapshot(page)
        assert current['calls'] == before+1
        latest = current['requests'][-1]
        assert latest['mode'] == mode and latest['video'] and latest['audioFalse'], latest
        return latest['id']

    def preview_camera():
        request = camera('ok')
        state('preview')
        page.wait_for_function("""()=>[...document.querySelectorAll('dialog[data-panel=video] video')].some(
          v=>v.srcObject?.active && v.videoWidth===640 && v.videoHeight===360 && v.currentTime>0 &&
             !v.srcObject.getAudioTracks().length)""")
        assert snapshot(page)['activeRequests'] == [request]
        return request

    def preview_pattern():
        cmd('pattern').click()
        state('preview')
        size = pattern(sheet.locator('canvas[data-video-pattern]'))
        assert size == [960, 540], size
        return size

    def playback(size):
        state('review')
        cmd('play').click()
        result = played(page)
        expect(sheet.locator('[data-playback]')).to_have_attribute('data-playback', 'ended')
        assert result['size'] == size
        return result

    def missing_stop():
        before = drained(page)
        page.evaluate('__mediaProbe.dropStop(true)')
        try:
            preview_pattern()
            cmd('record').click()
            state('recording')
            page.wait_for_function('__mediaProbe.snapshot().activeRecorders === 1')
            cmd('stop').click()
            state('finishing')
            expect(sheet.get_by_role('alert')).to_contain_text('短片收尾超时', timeout=7000)
            state('idle')
            expect(cmd('download')).to_have_count(0)
            after = drained(page)
            assert after['droppedStops'] == before['droppedStops']+1
            assert after['urlsCreated'] == before['urlsCreated']
            return dict(notified=False, discarded=True, released=True)
        finally:
            page.evaluate('__mediaProbe.dropStop(false)')

    try:
        page.goto(url, wait_until='domcontentloaded', timeout=45000)
        expect(sheet).to_be_visible(timeout=25000)
        state('idle')
        page.evaluate('document.fonts.ready')
        start = drained(page)
        assert not start['calls'] and not start['tracks'] and not start['recorders'], start
        info = dict(version=page.locator('meta[name=relay-version]').get_attribute('content'),
                    browser=browser.version, initialRequests=start['calls'])
        size = info['pattern'] = preview_pattern()
        if start['canvas'] and start['recorder']:
            before = snapshot(page)
            assert before['activeTracks'] == 1
            cmd('record').click()
            state('recording')
            # 一些编码器直到 stop 才给出第一个数据块，保留足够时间形成可播放的短片。
            page.wait_for_timeout(1500)
            cmd('stop').click()
            state('review')
            captured = snapshot(page)
            assert captured['recorderStops'] == before['recorderStops']+1
            info['played'] = playback(size)
            clip, info['clip'] = export_clip(page, cmd('download'), out, captured['bytes']-before['bytes'])
            cmd('discard').click()
            expect(cmd('discard-confirm')).to_be_visible()
            cmd('discard-confirm').click()
            state('idle')
            drained(page)
            cmd('file').set_input_files(str(clip))
            info['reopened'] = playback(size)
            cmd('discard').click()
            state('idle')
            assert sha256(clip.read_bytes()).hexdigest() == info['clip']['sha256']
            info['recording'] = 'recorded'
            info['missingStop'] = missing_stop()
        else:
            assert engine != 'edge', 'Edge 未提供预期的画布或录像能力'
            if cmd('record').count():
                expect(cmd('record')).to_be_disabled()
            expect(sheet).to_contain_text(re.compile('不支持|不可用|无法录制|仅.*预览|只能预览'))
            assert not snapshot(page)['recorders']
            cmd('cancel').click()
            state('idle')
            info['recording'] = 'unavailable'
        # 合成预览、录像、回放和读取下载文件均不应请求摄像头。
        assert not drained(page)['calls']
        for mode, message in [('denied', '未获得摄像头权限'), ('missing', '未找到可用的摄像头'),
                              ('busy', '摄像头可能被占用')]:
            camera(mode)
            expect(sheet).to_contain_text(message)
            state('idle')
            assert not drained(page)['streams']
        if start['canvas']:
            request = camera('late')
            state('requesting')
            waiting = snapshot(page)
            assert waiting['pending'] == [request]
            cmd('cancel').click()
            state('idle')
            assert page.evaluate('id=>__mediaProbe.release(id)', request) == 1
            late = drained(page)
            assert late['lateStreams'] == 1 and late['stopCalls'] > waiting['stopCalls']
            assert late['endedTracks'] == waiting['endedTracks']+1
            state('idle')
            request = preview_camera()
            assert page.evaluate('id=>__mediaProbe.disconnect(id)', request) == 1
            expect(sheet).to_contain_text('断开')
            state('idle')
            assert drained(page)['disconnected'] == 1
            preview_camera()
        else:
            preview_pattern()
        cmd('close').click()
        expect(sheet).to_be_hidden()
        end = drained(page)
        assert end['calls'] == (6 if start['canvas'] else 3)
        assert end['streams'] == (3 if start['canvas'] else 0)
        assert not faults, faults
        return dict(info, passed=True, released=end, pageErrors=len(faults))
    except Exception as exc:
        failure = dict(error=type(exc).__name__, message=str(exc)[:1600], faults=faults[:5])
        failure['steps'] = [dict(line=f.lineno, test=f.line) for f in traceback.extract_tb(exc.__traceback__)
                            if Path(f.filename).name == 'media26.py']
        if not page.is_closed():
            with suppress(Exception):
                failure['probe'] = snapshot(page)
                failure['state'] = view.get_attribute('data-video-state') if view.count() else '未打开'
                failure['messages'] = sheet.locator('[role=alert], [role=status]').all_inner_texts()
            with suppress(Exception):
                page.screenshot(path=out/'failed.jpg', quality=90, timeout=5000)
        print(engine, '失败阶段', failure.get('state'), faults[:3], flush=True)
        (out/'failed.json').write_text(json.dumps(failure, ensure_ascii=False, indent=2)+'\n', encoding='utf8')
        raise
    finally:
        ctx.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='含 relay/index.html 的 docs 目录，或本机 .html 入口')
    parser.add_argument('output', type=Path, help='新建结果目录')
    parser.add_argument('--engine', nargs='+', choices=['edge', 'webkit'], default=['edge', 'webkit'])
    args = parser.parse_args()
    source, out = args.source.resolve(), args.output.resolve()
    offline = source.is_file()
    if offline and source.suffix.lower() != '.html':
        parser.error('离线入口须为 .html')
    if not offline and not (source/'relay/index.html').is_file():
        parser.error('找不到 relay/index.html')
    if not offline and out.is_relative_to(source):
        parser.error('请选择网页目录以外的结果目录')
    out.mkdir(parents=True, exist_ok=False)
    entry = source if offline else source/'relay/index.html'
    report = dict(passed=False, offline=offline, entrySha256=sha256(entry.read_bytes()).hexdigest(), engines={})

    def save():
        (out/'results.json').write_text(json.dumps(report, indent=2, ensure_ascii=False)+'\n', encoding='utf8')

    save()
    with browser_temp(out), (nullcontext(source.as_uri()) if offline else server(source)) as base, \
            sync_playwright() as pw:
        url = base+('#video' if offline else 'relay/#video')
        for engine in dict.fromkeys(args.engine):
            report['engines'][engine] = dict(passed=False)
            save()
            browser = browser_for(pw, engine)
            try:
                result = check(browser, url, offline, out/engine, engine)
                report['engines'][engine] = result
                save()
                print(engine, result['version'], result['recording'], '资源释放通过', flush=True)
            finally:
                browser.close()
    report['passed'] = True
    save()


if __name__ == '__main__':
    main()
