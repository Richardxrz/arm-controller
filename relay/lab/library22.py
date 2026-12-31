"""模型库浏览器回归。仅在本地空白配置中加载内置 bracket.step 和合成依赖。"""
import argparse
import json
import struct
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from webperf22 import PROBE, browser_for, server

SAMPLE = Path(__file__).resolve().parents[1] / 'project/examples/bracket.step'
URDF = b"""<robot name="test-model"><link name="base">
<visual><geometry><mesh filename="package://kit/local.stl"/></geometry></visual>
<visual><geometry><mesh filename="missing.stl"/></geometry></visual>
<visual><geometry><mesh filename="file:///blocked.stl"/></geometry></visual>
<visual><geometry><mesh filename="unsupported.obj"/></geometry></visual>
</link></robot>"""
# One triangle. No input path is provided to the application.
TRIANGLE = bytes(80) + struct.pack('<I12fH', 1, 0, 0, 1, 0, 0, 0, .01, 0, 0, 0, .01, 0, 0)

# Count only calls to the CAD worker. For the cancellation test leave one
# request waiting at the postMessage boundary. All other parses run normally.
WATCH = r"""
;(() => {
  const state = window.__libraryTest = {started:0, stopped:0, held:0, hold:false}
  const post = Worker.prototype.postMessage, end = Worker.prototype.terminate
  const jobs = new WeakSet()
  Worker.prototype.postMessage = function(data, ...args) {
    if (ArrayBuffer.isView(data?.file) && ArrayBuffer.isView(data?.binary)) {
      jobs.add(this)
      state.started++
      if (state.hold) { state.held++; return }
    }
    return post.call(this, data, ...args)
  }
  Worker.prototype.terminate = function() {
    if (jobs.delete(this)) state.stopped++
    return end.call(this)
  }
})()
"""

# The database belongs to a disposable Playwright context on a random
# loopback port. Only counts leave the page. Touch the derived mesh alone
# when simulating cache damage, never its source File or another record.
RECORDS = r"""
damage => new Promise((resolve, reject) => {
  const conn = indexedDB.open('relay-models', 1)
  conn.onerror = () => reject(new Error('open'))
  conn.onsuccess = () => {
    const db = conn.result
    const tx = db.transaction('assets', damage ? 'readwrite' : 'readonly')
    db.close()
    const store = tx.objectStore('assets')
    const rows = store.getAll()
    let summary
    rows.onsuccess = () => {
      const all = rows.result
      const cached = all.filter(r => {
        const body = r.preview?.body
        return (body instanceof Blob && body.size > 0) ||
               (body instanceof ArrayBuffer && body.byteLength > 0)
      })
      summary = [all.length, cached.length]
      if (damage) {
        if (all.length !== 1 || cached.length !== 1 ||
            cached[0].format !== 'STEP' || cached[0].name !== 'bracket.step') {
          tx.abort()
          return
        }
        const short = new Uint8Array(1)
        cached[0].preview.body = cached[0].preview.body instanceof Blob ? new Blob([short]) : short.buffer
        store.put(cached[0])
      }
    }
    tx.onabort = () => reject(new Error('transaction'))
    tx.oncomplete = () => resolve(summary)
  }
})
"""


def payload(name, data):
    return {'name': name, 'mimeType': 'application/octet-stream', 'buffer': data}


def verify(test):
    if not test:
        raise AssertionError('离线模型库断言失败')


def exercise(page, url, report):
    step = payload('bracket.step', SAMPLE.read_bytes())
    library = page.locator('.lib-layout')
    picker = library.locator('input[type="file"]')
    custom = library.locator('.ql-custom')
    rows = library.locator('.lib-row')
    star = custom.locator('.lib-star')
    search = library.get_by_label('搜索模型', exact=True)
    button = lambda text: library.get_by_role('button', name=text, exact=True)
    counters = lambda: page.evaluate('window.__libraryTest')
    records = lambda: page.evaluate(RECORDS, False)
    cache = library.locator('.lib-cache')

    def inspect_model(status):
        expect(cache).to_have_attribute('data-result', status, timeout=60000)
        expect(cache).to_contain_text('本机缓存')
        expect(library.locator('.lib-size')).to_contain_text('80 × 45 × 12')
        values = [library.locator('.lib-' + tag).inner_text() for tag in ('parts', 'triangles')]
        counts = [int(''.join(c for c in value if c.isdigit())) for value in values]
        verify(min(counts) > 0)
        return counts

    report['stage'] = '打开空模型库'
    page.goto(url, wait_until='domcontentloaded')
    expect(library).to_be_visible(timeout=30000)
    expect(custom).to_have_count(0)
    builtins = rows.count()
    verify(builtins > 0)

    report['stage'] = '取消正在解析的导入'
    page.evaluate('window.__libraryTest.hold = true')
    picker.set_input_files(step)
    page.wait_for_function('window.__libraryTest.held === 1', timeout=30000)
    expect(library.locator('.lib-progress progress')).to_have_attribute('max', '5')
    button('取消解析').click()
    expect(library.locator('.lib-busy')).to_have_count(0)
    expect(custom).to_have_count(0)
    verify(counters()['stopped'] == 1 and records() == [0, 0])
    report['cancelled'] = True
    page.evaluate('window.__libraryTest.hold = false')

    report['stage'] = '实际解析内置 STEP'
    picker.set_input_files(step)
    counts = inspect_model('created')
    expect(custom).to_have_count(1)
    verify(counters()['started'] == counters()['stopped'] == 2)
    verify(records() == [1, 1])
    report['parts'], report['triangles'] = counts

    report['stage'] = '按名称与类型检索并收藏'
    star.click()
    expect(star).to_have_attribute('aria-pressed', 'true')
    search.fill('BRACKET   ｓｔｅｐ')
    expect(rows).to_have_count(1)
    expect(custom).to_have_count(1)
    search.fill('no-such-model')
    expect(rows).to_have_count(0)
    button('显示全部').click()
    expect(rows).to_have_count(builtins + 1)
    report['search'] = True

    report['stage'] = '刷新后从收藏快速查看'
    page.reload(wait_until='domcontentloaded')
    expect(star).to_have_attribute('aria-pressed', 'true', timeout=30000)
    button('只看收藏').click()
    expect(rows).to_have_count(1)
    custom.locator('.ql-eye').click()
    expect(page.locator('.ql-window .ql-facts')).to_contain_text('80 × 45 × 12', timeout=30000)
    page.get_by_role('button', name='关闭快速查看', exact=True).click()
    expect(page.locator('.ql-window')).to_have_count(0)
    report['favorites'] = True

    report['stage'] = '刷新后无需再启动解析器'
    custom.locator('.lib-row').click()
    verify(inspect_model('reused') == counts)
    verify(counters()['started'] == 0)
    report['warmWorkers'] = counters()['started']

    report['stage'] = '损坏网格自动回退原解析流程'
    verify(page.evaluate(RECORDS, True) == [1, 1])
    page.reload(wait_until='domcontentloaded')
    custom.locator('.lib-row').click(timeout=30000)
    verify(inspect_model('created') == counts)
    verify(counters()['started'] == counters()['stopped'] == 1)
    verify(records() == [1, 1])
    report['cacheRecovery'] = True

    report['stage'] = '失败时保留上一个正常模型'
    picker.set_input_files(payload('bracket.step', step['buffer'][:5]))
    expect(library.locator('.lib-alert')).to_contain_text('无效的 STEP 文件')
    expect(custom.locator('.lib-row')).to_have_attribute('aria-pressed', 'true')
    verify(inspect_model('created') == counts)
    verify(counters()['started'] == 1 and records() == [1, 1])
    button('关闭提示').click()
    report['failedImportPreservedModel'] = True

    report['stage'] = '核对 URDF 本地依赖与配套文件检索'
    picker.set_input_files([payload('test.urdf', URDF), payload('local.stl', TRIANGLE),
                            payload('extra.stl', TRIANGLE)])
    expect(custom).to_have_count(2)
    deps = library.locator('.lib-dependencies')
    expect(deps.locator('summary')).to_contain_text('匹配 1 / 4')
    statuses = ['ready', 'missing', 'blocked', 'unsupported', 'unused']
    for status in statuses:
        expect(deps.locator('[data-status="' + status + '"]')).to_have_count(1)
    expect(library.locator('.lib-parts')).to_have_text('1')
    search.fill('local.stl')
    expect(rows).to_have_count(1)
    expect(rows).to_contain_text('test.urdf')
    search.fill('')
    verify(records() == [2, 1])
    report['dependencyChecks'] = statuses

    report['stage'] = '移除模型时一并清理收藏与网格'
    button('移除 bracket.step').click()
    button('确认移除').click()
    expect(custom).to_have_count(1)
    verify(records() == [1, 0])
    button('只看收藏').click()
    expect(rows).to_have_count(0)
    report['removedWithCache'] = True


def run(browser, base, report):
    ctx = browser.new_context(viewport={'width': 1360, 'height': 840}, locale='zh-CN',
                              permissions=[], service_workers='block')
    try:
        ctx.add_init_script(script=PROBE + '\n' + WATCH)
        host = urlsplit(base).netloc

        def restrict(route):
            req = route.request
            path = urlsplit(req.url)
            if path.scheme in ('blob', 'data', 'about') or (
                    path.scheme == 'http' and path.netloc == host and req.method in ('GET', 'HEAD')):
                route.continue_()
            else:
                report['blockedRequests'] += 1
                route.abort()

        ctx.route('**/*', restrict)
        page = ctx.new_page()
        page.set_default_timeout(15000)

        def page_error(_error):
            report['pageErrors'] += 1

        page.on('pageerror', page_error)
        exercise(page, base + 'relay/#library', report)
        report['stage'] = '核对页面错误和外部请求'
        verify(report['pageErrors'] == report['blockedRequests'] == 0)
    finally:
        ctx.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('docs', type=Path)
    parser.add_argument('out', type=Path)
    parser.add_argument('--engine', choices=['edge', 'webkit', 'cpu'], default='edge')
    args = parser.parse_args()
    target = args.out
    if target.suffix.lower() != '.json':
        target = target / ('library22-' + args.engine + '.json')
    target.parent.mkdir(parents=True, exist_ok=True)
    report = {'engine': args.engine, 'ok': False, 'stage': '初始化',
              'pageErrors': 0, 'blockedRequests': 0}
    try:
        with server(args.docs) as base, sync_playwright() as pw:
            browser = browser_for(pw, args.engine)
            try:
                run(browser, base, report)
            finally:
                browser.close()
        report.update(ok=True, stage='完成')
    except Exception as exc:
        # No file paths, console dumps, CAD, URLs or storage contents in reports.
        report['failureType'] = type(exc).__name__
    target.write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n', encoding='utf8')
    print(args.engine, report['stage'], report.get('failureType', '通过'), flush=True)
    if not report['ok']:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
