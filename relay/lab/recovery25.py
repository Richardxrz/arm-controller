"""在临时浏览器上下文中，使用本地构建和合成记录验证 IndexedDB。
python -B arm-controller/relay/lab/recovery25.py qa/web-f qa/recovery-e/browser-f --engine edge webkit
"""
import argparse
import os
import traceback
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright
from webperf22 import browser_for


BASE = 'https://relay.invalid/relay/'
INIT = r"""
(() => {
  Object.defineProperty(navigator,'getGamepads',{value:()=>[]})
  for(const name of ['serial','usb','hid','bluetooth','mediaDevices','geolocation'])
    Object.defineProperty(navigator,name,{value:undefined})
  for(const name of ['WebSocket','EventSource','RTCPeerConnection'])
    Object.defineProperty(window,name,{value:undefined})
  if(location.origin==='https://relay.invalid')localStorage.setItem('relay.projects.auto.v1','off')
})()
"""

# 只操作应用已在新上下文里建好的三个仓。测试夹具不删除数据库，不清空对象仓。
DB = r"""
async ({name,action,rows,values})=>{
  if(location.origin!=='https://relay.invalid'||!['workspace','keep','recovery'].includes(name))
    throw Error('测试来源或仓名不匹配')
  const table=name==='recovery'?'clips':'bodies'
  const db=await new Promise((ok,fail)=>{
    const q=indexedDB.open('relay.'+name+'.v1',1)
    q.onupgradeneeded=()=>q.transaction.abort()
    q.onsuccess=()=>ok(q.result)
    q.onerror=()=>fail(Error('应用尚未创建 '+name))
  })
  return new Promise((ok,fail)=>{
    const tx=db.transaction(['catalog',table],action==='read'?'readonly':'readwrite')
    const catalog=tx.objectStore('catalog'),bodies=tx.objectStore(table)
    let result
    tx.onabort=()=>{db.close();fail(Error('测试事务回滚 '+name))}
    tx.oncomplete=()=>{db.close();ok(result)}
    if(action==='read'){
      const r=catalog.getAll(),k=bodies.getAllKeys(),v=bodies.getAll()
      v.onsuccess=()=>{result={rows:r.result,values:k.result.map((id,i)=>[id,v.result[i]])}}
    }else if(action==='hold'){
      // 两个窗口都已经提交请求后才允许事务执行，避免依赖点击时序。
      const until=performance.now()+12000
      let waiting=true
      window.releaseHold=()=>{waiting=false}
      const poll=()=>{if(waiting&&performance.now()<until)catalog.count().onsuccess=poll}
      poll()
      ok(true)
    }else if(action==='add'||action==='put'){
      for(const row of rows)catalog[action](row)
      for(const [id,text] of values)bodies[action](text,id)
    }else tx.abort()
  })
}
"""


def encoded(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def db(page, name, action='read', rows=(), values=()):
    result = page.evaluate(DB, dict(name=name, action=action, rows=rows, values=values))
    if action == 'read':
        return ({r['id']: r for r in result['rows']}, dict(result['values']))


def button(scope, name):
    return scope.get_by_role('button', name=name, exact=True)


def seed(page, base):
    for name in ('workspace', 'keep', 'recovery'):
        assert db(page, name) == ({}, {}), '仅允许空白测试上下文'
    created = '2026-01-01T00:00:00.000Z'
    clip = dict(name='临时合成副本', date='示例', frames=[[0]*8, [.01]+[0]*7])
    sample = dict(base, created=created, clips=[clip])
    raw = encoded(sample)
    large_clip = dict(clip, frames=[[i/100]+[0]*7 for i in range(6001)])
    large = encoded(dict(sample, clips=[large_clip]))
    assert len(large) > 128*1024
    meta = dict(created=created, clips=1, samples=2, devices=len(sample['devices']), wall=sample['look']['wall'])
    recent = [dict(meta, id=i) for i in range(1, 6)]
    recent[2]['samples'] = None
    recent[3]['samples'] = 6001
    db(page, 'workspace', 'add', recent,
       [(1, encoded(dict(sample, clips=[]))), (3, raw), (4, large), (5, raw), (6, raw), (7, '孤立正文')])
    db(page, 'keep', 'add', [dict(meta, id=1, name='损坏点'), dict(meta, id=2, name='基线')],
       [(1, '{'), (2, raw), (3, '孤立保存点')])
    draft = dict(id='one', updated=created, count=2, seconds=.01)
    record = encoded(dict(format='relay-recording', version=1, clip=clip))
    db(page, 'recovery', 'add',
       [draft, dict(draft, id='invalid', count=0), dict(draft, id='missing'), dict(draft, id='bad'),
        dict(draft, id='frames', count=3), dict(draft, id='time', seconds=.02)],
       [('one', record), ('invalid', record), ('bad', '{'), ('frames', record), ('time', record), ('orphan', record)])
    return sample, meta, large, draft, record


def check(browser, docs, dest, report):
    context = browser.new_context(offline=True, service_workers='block', accept_downloads=True,
                                  viewport=dict(width=1440, height=900), locale='zh-CN')
    site = (docs/'relay').resolve(strict=True)
    errors = report['errors']
    passed = report['passed']

    def serve(route):
        request = route.request
        url = urlsplit(request.url)
        if url.scheme in ('blob', 'data'):
            return route.continue_()
        if request.method == 'GET' and url.scheme == 'https' and url.netloc == 'relay.invalid':
            if url.path == '/favicon.ico':
                return route.fulfill(status=204)
            if url.path.startswith('/relay/'):
                relative = unquote(url.path[len('/relay/'):]) or 'index.html'
                if relative.startswith('/') or '\\' in relative or ':' in relative or '..' in relative.split('/'):
                    errors.append('已拦截非法资源路径')
                    return route.abort()
                file = (site/relative).resolve()
                if file.is_relative_to(site) and file.is_file():
                    mime = {'.js':'text/javascript', '.css':'text/css', '.html':'text/html',
                            '.bin':'application/octet-stream'}.get(file.suffix)
                    return route.fulfill(path=file, content_type=mime)
        errors.append('已拦截未授权请求')
        route.abort()

    context.route('**/*', serve)
    context.add_init_script(script=INIT)

    def open_tab():
        tab = context.new_page()
        tab.set_default_timeout(12_000)
        tab.on('pageerror', lambda error: errors.append(str(error)[:240]))
        tab.goto(BASE+'#project', wait_until='domcontentloaded')
        panel = tab.locator('.project-sheet[open]')
        panel.locator('.project-intro').wait_for(timeout=30_000)
        expect(button(panel, '新建保存点')).to_be_visible()
        return tab, panel

    def reopen():
        button(sheet, '完成').click()
        expect(sheet).to_be_hidden()
        page.keyboard.press('Control+s')
        expect(sheet).to_be_visible()

    def download(label):
        with page.expect_download(timeout=20_000) as event:
            button(sheet, label).click()
        item = event.value
        assert not item.failure()
        return json.loads(item.path().read_text(encoding='utf-8-sig'))

    try:
        page, sheet = open_tab()
        recent = sheet.locator('.project-row[data-kept="false"]')
        kept = sheet.locator('.project-row[data-kept="true"]')
        drafts = sheet.locator('.recovery-item')
        notice = sheet.locator('.mac-error[role=status]')
        alert = sheet.locator('[role=alert]')
        base = download('导出项目文件')
        assert base['format'] == 'relay-project' and base['version'] == 2 and not base['clips']
        sample, meta, large, draft, record = seed(page, base)
        reopen()
        expect(recent).to_have_count(2)
        expect(kept).to_have_count(1)
        expect(drafts).to_have_count(1)
        expect(sheet.locator('.recovery-list .project-head')).to_contain_text('1 / 6')
        expect(notice).to_contain_text('临时录制')
        report['initialNotice'] = notice.inner_text()
        assert download('导出副本') == json.loads(record)
        passed.append('损坏项过滤，正常临时录制可完整导出')

        # 同一编号被另一笔事务换成有效工程，旧列表不得误开或误删。
        changed = '2026-02-02T00:00:00.000Z'
        db(page, 'workspace', 'put', [dict(meta, id=5, created=changed)],
           [(4, large[:-1]+'!'), (5, encoded(dict(sample, created=changed)))])
        button(sheet, '预览存档 5').click()
        expect(alert).to_contain_text('已更新')
        expect(sheet.locator('.open-confirm')).to_have_count(0)
        button(sheet, '删除存档 4').click()
        button(sheet, '确认删除').click()
        expect(alert).to_contain_text('未删除')
        reopen()
        expect(recent).to_have_count(1)
        expect(button(sheet, '预览存档 5')).to_be_visible()
        assert db(page, 'workspace')[1][4] == large[:-1]+'!'
        passed.append('同号目录替换与缓存末字节损坏均被拦截')

        original = {name:db(page, name) for name in ('workspace', 'keep', 'recovery')}
        # 第一笔手动存档必须跳过连续两个只有正文的编号。
        button(sheet, '立即存档').click()
        sheet.locator('.project-status, [role=alert]').filter(has_text='存档').first.wait_for()
        report['firstSave'] = sheet.locator('.project-status, [role=alert]').first.inner_text()
        report['firstCatalog'] = sorted(db(page, 'workspace')[0])
        assert 8 in report['firstCatalog'], report['firstSave']
        assert '5 份最近存档、2 个保存点、6 份临时录制' in report['initialNotice']
        expect(notice).to_contain_text('6 份最近存档、2 个保存点、6 份临时录制')
        passed.append('连续孤立编号跳过，三类损坏数量与名额核对')

        peer, second = open_tab()
        expect(button(second, '预览存档 8')).to_be_visible()
        db(page, 'workspace', 'hold')
        try:
            for panel in (sheet, second):
                button(panel, '立即存档').click()
                expect(button(panel, '保存中…')).to_be_disabled()
        finally:
            page.evaluate('window.releaseHold()')
        for panel in (sheet, second):
            expect(panel.locator('.project-status')).to_contain_text('已在本机存档')
        # 重开目录后再核对，兼容后台页暂停接收通知。
        reopen()
        expect(recent).to_have_count(3)
        for i in (8, 9, 10):
            expect(button(sheet, '预览存档 '+str(i))).to_be_visible()
        rows, texts = db(page, 'workspace')
        assert sorted(rows) == [1, 2, 3, 4, 8, 9, 10]
        assert sorted(texts) == [1, 3, 4, 6, 7, 8, 9, 10]
        for i in (8, 9, 10):
            assert json.loads(texts[i]) == dict(base, created=rows[i]['created'])
        passed.append('两窗口排队存档获得不同编号，最近仅轮换可读工程')

        def prepare(panel, label):
            button(panel, '新建保存点').click()
            panel.locator('#savepoint-name').fill(label)

        for i in range(3):
            prepare(sheet, '合成 '+str(i))
            button(sheet, '保存副本').click()
            expect(kept).to_have_count(i+2)
        # 两个窗口同时争夺第五个名额，一份提交成功，另一份回到命名页。
        for panel in (sheet, second):
            prepare(panel, '并发副本')
        db(page, 'keep', 'hold')
        try:
            for panel in (sheet, second):
                button(panel, '保存副本').click()
                expect(button(panel, '保存副本')).to_be_disabled()
        finally:
            page.evaluate('window.releaseHold()')
        for panel in (sheet, second):
            panel.locator('.project-status, [role=alert]').filter(has_text='保存点').first.wait_for()
        results = [panel.locator('.project-status, [role=alert]').first.inner_text() for panel in (sheet, second)]
        assert sum('已创建保存点' in result for result in results) == 1, results
        assert sum('保存点已满' in result for result in results) == 1, results
        peer.close()
        if sheet.locator('#savepoint-name').count():
            button(sheet, '取消').click()
        reopen()
        expect(kept).to_have_count(5)
        expect(button(sheet, '新建保存点')).to_be_disabled()
        rows, texts = db(page, 'keep')
        assert sorted(rows) == [1, 2, 4, 5, 6, 7]
        assert sorted(texts) == [1, 2, 3, 4, 5, 6, 7]
        assert sum(row['name']=='并发副本' for row in rows.values()) == 1
        passed.append('并发争夺最后一个保存点只提交一次，孤立正文保留')

        button(sheet, '预览保存点 基线').click()
        expect(sheet.locator('.open-confirm')).to_be_visible()
        button(sheet, '确认切换').click()
        expect(sheet).to_be_hidden()
        page.keyboard.press('Control+s')
        expect(sheet).to_be_visible()
        assert download('导出项目文件')['clips'] == sample['clips']
        assert db(page, 'recovery') == original['recovery']
        passed.append('切换工程后合成片段一致，临时录制原文与目录保持不变')

        button(drafts, '丢弃').click()
        expect(button(drafts, '确认丢弃')).to_be_visible()
        db(page, 'recovery', 'put', values=[('one', '{')])
        button(drafts, '确认丢弃').click()
        expect(alert).to_contain_text('已保留原始记录')
        expect(drafts).to_have_count(0)
        expect(notice).to_contain_text('7 份临时录制')
        broken = db(page, 'recovery')
        assert broken[0] == original['recovery'][0]
        assert broken[1] == dict(original['recovery'][1], one='{')
        ids = ['new-'+str(i) for i in range(6)]
        db(page, 'recovery', 'add', [dict(draft, id=i) for i in ids], [(i, record) for i in ids])
        button(sheet, '刷新临时录制').click()
        expect(drafts).to_have_count(6)
        expect(sheet.locator('.recovery-list .project-head')).to_contain_text('6 / 6')
        expect(notice).to_contain_text('7 份临时录制')
        passed.append('确认丢弃期间正文损坏时拒绝删除，六份有效临时录制仍可见')

        # 先固化切换后的工程，再打开自动保存。此后唯一修改是恢复一条合成录制。
        before_restore = db(page, 'recovery')
        button(sheet, '立即存档').click()
        expect(button(sheet, '预览存档 11')).to_be_visible()
        auto = sheet.get_by_role('switch', name='本机自动存档')
        expect(auto).to_have_attribute('aria-checked', 'false')
        auto.click()
        expect(auto).to_have_attribute('aria-checked', 'true')
        button(drafts.first, '恢复到回放').click()
        expect(sheet).to_be_hidden()
        page.keyboard.press('Control+s')
        expect(button(sheet, '预览存档 12')).to_be_visible(timeout=12_000)
        expect(drafts).to_have_count(6)
        rows, texts = db(page, 'workspace')
        assert sorted(rows) == [1, 2, 3, 4, 10, 11, 12]
        assert rows[12]['clips'] == 2 and rows[12]['samples'] == 4
        assert json.loads(texts[12])['clips'] == sample['clips']*2
        assert db(page, 'recovery') == before_restore
        passed.append('恢复后自动存档完整，六份有效临时副本和损坏原文均未改变')

        # 将剩余三条合成工程注入截断故障。即使目录中已无可用行，也要如实提示。
        db(page, 'workspace', 'put', values=[(i, texts[i][:-1]) for i in (10, 11, 12)])
        unreadable = db(page, 'workspace')
        reopen()
        expect(notice).to_contain_text('9 份最近存档')
        expect(recent).to_have_count(0)
        expect(sheet.locator('.project-empty')).to_have_count(0)
        button(sheet, '立即存档').click()
        expect(button(sheet, '预览存档 13')).to_be_visible()
        expect(recent).to_have_count(1)
        for old, current in zip(unreadable, db(page, 'workspace')):
            assert all(current[k] == v for k, v in old.items())
        passed.append('最近存档全部损坏时无空白误报，仍可新增且旧内容逐项保留')

        # 对比原始正文字符串和目录的所有字段，既不自动修复，也不静默覆盖。
        for name, excluded in (('workspace', {5}), ('keep', set()), ('recovery', set())):
            before = broken if name == 'recovery' else original[name]
            after = db(page, name)
            for old, current in zip(before, after):
                assert all(current[k] == v for k, v in old.items() if k not in excluded), name
            report['totals'][name] = dict(catalog=len(after[0]), bodies=len(after[1]),
                                          bodyBytes=sum(len(s.encode('utf8')) for s in after[1].values()))
        assert not errors, errors
        passed.append('损坏目录和孤立正文逐项保真，无外部请求或页面异常')
    finally:
        if 'page' in locals() and not page.is_closed():
            page.screenshot(path=dest/'recovery.png')
        context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('docs', type=Path)
    parser.add_argument('out', type=Path)
    parser.add_argument('--engine', choices=['edge','webkit'], nargs='+', default=['edge','webkit'])
    args = parser.parse_args()
    docs = args.docs.resolve(strict=True)
    dest = args.out.resolve()
    assert (docs/'relay'/'index.html').is_file()
    dest.mkdir(exist_ok=False, parents=True)
    failed = []
    with TemporaryDirectory(dir=dest) as temp:
        for name in ('TEMP','TMP','TMPDIR'):
            os.environ[name] = temp
        with sync_playwright() as pw:
            for engine in args.engine:
                out = dest/engine
                out.mkdir()
                report = dict(engine=engine, offline=True, passed=[], errors=[], totals={})
                browser = None
                try:
                    browser = browser_for(pw,engine)
                    check(browser, docs, out, report)
                    report['ok'] = True
                except Exception as exc:
                    report['ok'] = False
                    report['failure'] = str(exc)[:1600]
                    failed.append(engine)
                    traceback.print_exc()
                finally:
                    if browser:
                        browser.close()
                    (out/'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf8')
                    print(engine, report['ok'], len(report['passed']), flush=True)
    if failed:
        raise SystemExit('Failed: '+', '.join(failed))


if __name__ == '__main__':
    main()
