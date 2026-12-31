"""在本机网页检查联合回放的来源选择器。只合成环境快照，不读取个人文件。
python -B relay/lab/picker25.py docs 新结果目录 --engine edge webkit
"""
import argparse
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from webperf22 import browser_for, server


# 拒绝真实设备接口。只延迟一份指定大小的页面读取，用来稳定复现取消和迟到的结果。
INIT = r"""
(()=>{
  const t=window.__pickTest={devices:0,hold:0,waiting:false,done:false,live:0,peak:0,workers:0,bytes:0}
  const deny=()=>{t.devices++;return []}
  Object.defineProperty(navigator,'getGamepads',{value:deny})
  Object.defineProperty(navigator,'serial',{value:{getPorts:async()=>deny(),
    requestPort:async()=>{deny();throw Error('unexpected request')}}})
  for(const key of ['usb','hid','bluetooth','mediaDevices'])
    Object.defineProperty(navigator,key,{value:undefined})
  const read=Blob.prototype.arrayBuffer
  Blob.prototype.arrayBuffer=async function(){
    const bytes=await read.call(this)
    if(t.hold&&this.size===t.hold){
      t.hold=0
      t.waiting=true
      await new Promise(resolve=>{t.release=resolve})
      t.done=true
    }
    return bytes
  }
  if(window.Worker)window.Worker=new Proxy(window.Worker,{construct(cls,args){
    const worker=new cls(...args)
    if(args[1]?.name==='relayio'){
      t.workers++
      t.peak=Math.max(t.peak,++t.live)
      const send=worker.postMessage.bind(worker),stop=worker.terminate.bind(worker)
      worker.postMessage=(message,...rest)=>{
        if(message.kind==='import'&&message.bytes instanceof ArrayBuffer)t.bytes++
        return send(message,...rest)
      }
      worker.terminate=()=>{t.live--;stop()}
    }
    return worker
  }})
})()
"""


def fixture(name, unit, count, line, *, version=1):
    rows = [[100*i, 20+i/10, line+i] for i in range(count)]
    rows[-1].append(1)
    source = dict(format='relayio', version=version, kind='text', origin='snapshot',
                  channels=[dict(unit=unit, points=rows)])
    return dict(name=name+'.relayio', mimeType='application/json',
                buffer=json.dumps(source, ensure_ascii=False, separators=(',', ':')).encode())


def geometry(page, sheet, dest, width, height):
    page.set_viewport_size(dict(width=width, height=height))
    page.wait_for_timeout(150)
    overflow = sheet.evaluate("""el=>[el,...el.querySelectorAll(
      '.sheet-head,.sheet-scroll,.cp-title,.cp-add,.cp-row,.cp-fields,.cp-info,.cp-gap,.sheet-tools'
    )].filter(n=>n.clientWidth>0&&n.scrollWidth>n.clientWidth+2)
      .map(n=>[n.className,n.scrollWidth,n.clientWidth])""")
    assert not overflow, (width, overflow)
    box = sheet.locator('[data-cmd="coop-create"]').bounding_box()
    assert box and min(box['x'], box['y']) >= 0
    assert box['x'] + box['width'] <= width + 1 and box['y'] + box['height'] <= height + 1
    assert sheet.locator('.cp-gap > span').evaluate_all(
        "nodes=>nodes.length>0&&nodes.every(n=>n.offsetHeight<=24)")
    page.screenshot(path=dest/f'picker-{width}.png', animations='disabled')


def check(browser, base, dest):
    ctx = browser.new_context(viewport=dict(width=1366, height=820), locale='zh-CN',
                              service_workers='block', accept_downloads=False)
    errors = []
    origin = urlsplit(base)

    def route(request):
        url = urlsplit(request.request.url)
        if url.scheme in ('data', 'blob'):
            return request.continue_()
        if (url.scheme == origin.scheme and url.netloc == origin.netloc and
                (url.path.startswith(origin.path+'relay/') or url.path == '/favicon.ico') and
                request.request.method == 'GET'):
            return request.continue_()
        errors.append('unexpected request')
        return request.abort()

    ctx.add_init_script(script=INIT)
    ctx.route('**/*', route)
    page = ctx.new_page()
    page.set_default_timeout(10000)
    page.on('pageerror', lambda e: errors.append(str(e)[:120]))
    page.on('response', lambda res: errors.append('HTTP '+str(res.status)) if res.status >= 400 else None)
    sheet = page.locator('.coop-sheet')
    viewer = sheet.locator('[data-coop-viewer]')
    picker = sheet.locator('.coop-picker')
    rows = picker.locator('[data-coop-slot]')

    def slot(key):
        return picker.locator(f'[data-coop-slot="{key}"]')

    def cmd(key, row=None):
        return (sheet if row is None else slot(row)).locator(f'[data-cmd="coop-{key}"]')

    def enter(key, row=None):
        button = cmd(key, row)
        button.focus()
        expect(button).to_be_focused()
        page.keyboard.press('Enter')

    def view():
        expect(sheet).to_be_visible(timeout=25000)
        if not cmd('seek').is_visible() and cmd('playback').is_visible():
            cmd('playback').click()
        expect(viewer).to_be_visible()
        expect(cmd('seek')).to_be_visible()
        return dict(count=int(viewer.get_attribute('data-count')), marks=int(viewer.get_attribute('data-marks')),
                    line=int(viewer.get_attribute('data-line')), index=int(cmd('seek').input_value()))

    def draft():
        return rows.evaluate_all("""nodes=>nodes.map(n=>[n.dataset.coopSlot,n.querySelector('strong').textContent,
          ...Array.from(n.querySelectorAll('select,input'),i=>i.value)])""")

    def rejected(files, reason):
        before = draft()
        cmd('file-input').set_input_files(files)
        expect(picker.locator('[role=alert]').filter(has_text=reason)).to_be_visible()
        assert draft() == before, reason

    try:
        page.goto(base+'relay/#sync', wait_until='domcontentloaded')
        assert view()['count'] == 12
        cmd('seek').press('Home')
        cmd('seek').press('ArrowRight')
        expect(cmd('seek')).to_have_value('1')
        initial = view()
        assert initial['marks'] > 0

        # 本页快照及键盘操作，明确量纲，换参考及撤销均在草案内。
        enter('new')
        expect(picker).to_be_visible()
        expect(cmd('files')).to_be_focused()
        expect(rows).to_have_count(0)
        expect(cmd('create')).to_be_disabled()
        for key in 'AB':
            enter('add')
            expect(slot(key)).to_be_visible()
            expect(cmd('channel', key)).to_have_value('1')
            expect(cmd('quantity', key)).to_have_value('')
            expect(cmd('quantity', key).locator('option[value="humidity"]')).to_be_disabled()
            expect(cmd('create')).to_be_disabled()
            cmd('quantity', key).select_option('temperature')
        expect(cmd('create')).to_be_enabled()
        expect(cmd('existing').locator('option[value="0"]')).to_be_disabled()
        cmd('channel', 'B').select_option('0')
        expect(cmd('quantity', 'B')).to_have_value('')
        expect(cmd('quantity', 'B').locator('option[value="temperature"]')).to_be_disabled()
        cmd('quantity', 'B').select_option('illuminance')
        expect(picker).to_contain_text('不换算单位')
        cmd('channel', 'A').select_option('0')
        cmd('quantity', 'A').select_option('illuminance')
        expect(picker.locator('[data-coop-duplicate]')).to_contain_text('重复')
        expect(cmd('create')).to_be_disabled()
        cmd('channel', 'A').select_option('1')
        cmd('quantity', 'A').select_option('temperature')
        expect(picker.locator('[data-coop-duplicate]')).to_have_count(0)
        for text in ('-1', '0', ''):
            cmd('gap', 'A').fill(text)
            expect(cmd('create')).to_be_disabled()
        cmd('gap', 'A').fill('1500')
        before = draft()
        enter('reference', 'B')
        expect(cmd('quantity', 'A')).to_have_value('illuminance')
        enter('undo')
        assert draft() == before
        enter('remove', 'B')
        expect(rows).to_have_count(1)
        enter('undo')
        assert draft() == before
        sizes = [(1366, 820), (390, 790), (320, 620)]
        for width, height in sizes:
            geometry(page, sheet, dest, width, height)
        enter('cancel')
        expect(picker).to_be_hidden()
        page.set_viewport_size(dict(width=1366, height=820))
        assert view() == initial, '取消后原对照、标记或游标有变化'
        expect(cmd('new')).to_be_focused()

        # 缓慢的页面读取取消后不能把迟到结果放回。多文件中的一份失败也不得部分提交。
        enter('new')
        expect(rows).to_have_count(0)
        a = fixture('温度', '°C', 6, 11)
        b = fixture('湿度', '%', 7, 21)
        c = fixture('照度', 'lx', 8, 31)
        d = fixture('温度二', '°F', 9, 41)
        page.evaluate('size=>window.__pickTest.hold=size', len(a['buffer']))
        cmd('file-input').set_input_files([a, b])
        page.wait_for_function('window.__pickTest.waiting')
        expect(cmd('add')).to_be_disabled()
        enter('stop')
        page.evaluate('window.__pickTest.release()')
        page.wait_for_function('window.__pickTest.done')
        expect(rows).to_have_count(0)
        rejected([a, fixture('旧版', '%', 4, 1, version=2)], '第 2 份')
        rejected([a, dict(a, name='副本.relayio')], '来源 A')
        rejected([fixture('其他量纲', 'V', 4, 1)], '环境通道')
        rejected([dict(a, name='其他格式.csv')], '.relayio')
        rejected([a, b, c, d, a], '最多')
        cmd('file-input').set_input_files([a, b])
        expect(rows).to_have_count(2)
        expect(slot('B')).to_contain_text('21–27')
        expect(slot('B')).to_contain_text('原始切点')
        rejected([dict(a, name='另存副本.relayio')], '来源 A')
        cmd('file-input').set_input_files([c, d])
        expect(rows).to_have_count(4)
        expect(cmd('files')).to_be_disabled()
        for key, quantity in zip('ABCD', ['temperature', 'humidity', 'illuminance', 'temperature']):
            cmd('quantity', key).select_option(quantity)
        expect(cmd('create')).to_be_enabled()
        with page.expect_file_chooser() as chooser:
            cmd('replace', 'D').click()
        chooser.value.set_files(fixture('替换', 'K', 10, 51))
        expect(slot('D')).to_contain_text('51–60')
        expect(cmd('quantity', 'D')).to_have_value('')
        cmd('quantity', 'D').select_option('temperature')
        enter('reference', 'B')
        expect(slot('A')).to_contain_text('21–27')
        enter('create')
        expect(picker).to_be_hidden()
        expect(viewer).to_have_attribute('data-count', '7')
        created = view()
        assert created == dict(count=7, marks=0, line=21, index=0), created
        expect(cmd('undo-edit')).to_be_disabled()
        expect(cmd('redo-edit')).to_be_disabled()
        expect(sheet.locator('.co-lane[data-source="A"]')).to_have_attribute('data-row', '21')
        for key in 'BCD':
            lane = sheet.locator(f'.co-lane[data-source="{key}"]')
            expect(lane).to_have_attribute('data-row', '')
            assert lane.get_attribute('data-gap'), '未标注的来源不能自动配对'
        cmd('seek').press('ArrowRight')
        expect(viewer).to_have_attribute('data-line', '22')
        active = view()
        enter('new')
        expect(picker).to_be_visible()
        expect(rows).to_have_count(0)
        page.keyboard.press('Escape')
        expect(picker).to_be_hidden()
        assert view() == active
        expect(cmd('new')).to_be_focused()
        state = page.evaluate("""()=>{const {devices,peak,live,workers,bytes}=window.__pickTest
          return {devices,peak,live,workers,bytes}}""")
        assert state['devices'] == 0 and state['peak'] <= 1 and state['live'] == 0, state
        assert state['workers'] == state['bytes'], state
        assert not errors, errors
        return dict(passed=True, browser=browser.version, original=initial, created=created, retained=active,
                    rejections=7, cancelledRead=True, keyboard=True, windows=sizes, runtime=state)
    except Exception:
        if not page.is_closed():
            page.screenshot(path=dest/'failure.png', animations='disabled', timeout=5000)
        raise
    finally:
        ctx.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('docs', type=Path, help='包含 relay/index.html 的本机网页根目录')
    parser.add_argument('output', type=Path, help='新建的检查结果目录')
    parser.add_argument('--engine', choices=['edge', 'webkit'], nargs='+', default=['edge', 'webkit'])
    args = parser.parse_args()
    if not (args.docs/'relay/index.html').is_file():
        parser.error('找不到 relay/index.html')
    out = args.output.resolve()
    if out.is_relative_to(args.docs.resolve()):
        parser.error('结果目录应位于网页根目录之外。')
    out.mkdir(parents=True, exist_ok=False)
    result = dict(passed=False, tests={})

    def save():
        (out/'results.json').write_text(json.dumps(result, ensure_ascii=False, indent=2)+'\n', encoding='utf8')

    save()
    with server(args.docs) as base, sync_playwright() as pw:
        for engine in dict.fromkeys(args.engine):
            dest = out/engine
            dest.mkdir()
            result['tests'][engine] = dict(passed=False)
            save()
            browser = browser_for(pw, engine)
            try:
                result['tests'][engine] = check(browser, base, dest)
                save()
                print(engine, '来源选择器回归通过', flush=True)
            finally:
                browser.close()
    result['passed'] = True
    save()


if __name__ == '__main__':
    main()
