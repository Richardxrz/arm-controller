"""离线来源库容量检查。只导入本程序在内存中生成的双通道环境示例。
python -B -X utf8 relay/lab/capacity29.py docs ../capacity-report --engine edge webkit
也可把 docs 换成离线的 Relay.html 或 Relay-Offline.html。报告目录必须不存在。
"""
import argparse
from contextlib import nullcontext
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from media26 import browser_for, browser_temp, drained, server, session

SLOTS = 8
POINTS = 300_000
CAPACITY = '[data-source-capacity]'


def sample(total, marker):
    """第一通道固定两个点，第二通道占余量。边界文件也只需数 MiB。"""
    assert 4 <= total <= POINTS and 0 < marker < 100
    header = dict(format='relayio', version=1, kind='log', origin='demo')
    first = dict(unit='°C', points=[[0, marker, 1], [1, marker, 2]])
    data = bytearray(json.dumps(header).encode()[:-1])
    data.extend(b',"channels":[' + json.dumps(first, ensure_ascii=False).encode())
    data.extend(b',{"unit":"%","points":[[0,50,1]')
    for i in range(1, total - 2):
        data.extend(f',[{i},50,{i+1}]'.encode())
    data.extend(b']}]}')
    assert len(data) < 12*1024*1024
    return dict(name='environment.relayio', mimeType='application/json', buffer=bytes(data))


def button(scope, name):
    return scope.get_by_role('button', name=name, exact=True)


def cmd(scope, name):
    return scope.locator(f'[data-cmd="{name}"]')


def check_capacity(scope, stock, need=0):
    box = scope.locator(CAPACITY)
    free, points = SLOTS-len(stock), POINTS-sum(stock.values())
    assert min(free, points) >= 0
    slots = int(need > 0)
    extra_s, extra_p = max(0, slots-free), max(0, need-points)
    can = free > 0 and points >= max(need, 1)
    wanted = dict(remainingSources=free, remainingPoints=points, requiredSources=slots,
                  requiredPoints=need, overSources=extra_s, overPoints=extra_p)
    expect(box).to_have_attribute('data-remaining-sources', str(free))
    expect(box).to_have_attribute('data-required-points', str(need))
    attrs = box.evaluate('el=>({...el.dataset})')
    assert {key: int(attrs[key]) for key in wanted} == wanted, (attrs, wanted)
    assert attrs['available'] == str(can).lower()
    text = ''.join(box.locator('[role="status"]').text_content().split())
    assert f'本页剩余{free}份·{points:,}点' in text
    if need:
        assert f'本次需要1份·{need:,}点' in text
    else:
        assert f'已存{len(stock)}份·{sum(stock.values()):,}点' in text
    if extra_s or extra_p:
        amounts = ([f'{extra_s}份'] if extra_s else []) + ([f'{extra_p:,}点'] if extra_p else [])
        assert '超出'+'、'.join(amounts)+'。' in text
    else:
        assert '超出' not in text
    return can


def geometry(page, scope, controls, width, height):
    page.set_viewport_size(dict(width=width, height=height))
    page.evaluate('()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))')
    boxes = scope.evaluate("""root=>[root,...root.querySelectorAll(
        '.sheet-scroll,[data-source-capacity],.io-capacity-list,[data-snapshot-id],.sheet-tools'
    )].filter(el=>el.clientWidth).map(el=>[el.clientWidth,el.scrollWidth])""")
    assert boxes and all(scroll <= client+1 for client, scroll in boxes), (width, boxes)
    for control in controls:
        control.scroll_into_view_if_needed()
        visible = control.evaluate("""el=>{
          const b=el.getBoundingClientRect()
          const x=b.x+b.width/2,y=b.y+b.height/2
          return b.x>=-1&&b.right<=innerWidth+1&&b.y>=-1&&b.bottom<=innerHeight+1&&
            b.height>=23&&el.scrollWidth<=el.clientWidth+1&&
            (el.disabled||el.contains(document.elementFromPoint(x,y)))
        }""")
        assert visible, (width, height, control.inner_text())
    return dict(width=width, height=height, reachable=len(controls), overflow=False)


def check(browser, url, offline, folder):
    faults = []
    ctx = session(browser, url, offline, faults)
    page = ctx.new_page()
    page.set_default_timeout(15000)
    page.on('pageerror', lambda _: faults.append('页面错误'))
    page.on('response', lambda r: faults.append('资源错误') if r.status >= 400 else None)
    center = page.locator('.io-center')
    dlg = page.locator('.io-diagnostics[open]')
    preview = dlg.locator('.dg-preview')
    pin = page.locator('.input-lab .io-pin')
    stock = {}
    report = dict(browser=browser.version, offline=offline, widths=[], added=0, removed=0)
    selector = dlg.get_by_label('采集诊断来源', exact=True)
    confirm = button(dlg, '确认加入')

    def stage(need, marker):
        dlg.locator('input[type=file]').set_input_files(sample(need, marker))
        expect(preview).to_be_visible(timeout=45000)
        expect(preview).to_contain_text(f'{need:,} 个样本')
        expect(preview.locator('li').first).to_contain_text(f'首个读数 {marker}')
        before = preview.element_handle()
        rows = preview.locator('li').all_text_contents()

        def retained():
            expect(preview).to_be_visible()
            assert preview.evaluate('(el,original)=>el===original', before)
            assert preview.locator('li').all_text_contents() == rows
            can = check_capacity(preview, stock, need)
            check_capacity(center, stock)
            if can:
                expect(confirm).to_be_enabled()
            else:
                expect(confirm).to_be_disabled()
        retained()
        return retained

    def accept(need, marker):
        confirm.click()
        key = report['added']+1
        expect(selector).to_have_value(f'saved-{key}', timeout=30000)
        expect(dlg.locator('.dg-stats dd').first).to_have_text('2')
        expect(dlg.locator('.dg-read dd').last).to_contain_text(f'{marker} ~ {marker}')
        stock[key] = need
        report['added'] = key
        check_capacity(center, stock)
        saved = selector.locator('option[value^="saved-"]')
        assert saved.evaluate_all('els=>els.map(e=>e.value)') == [f'saved-{i}' for i in reversed(stock)]

    def manage(scope):
        cmd(scope, 'manage-snapshots').click()
        expect(scope.locator('[data-snapshot-id]')).to_have_count(len(stock))
        for key, amount in stock.items():
            expect(row(scope, key)).to_contain_text(f'{amount:,} 点')

    def row(scope, key):
        return scope.locator(f'[data-snapshot-id="{key}"]')

    def remove(scope, key):
        target = row(scope, key)
        cmd(target, 'remove-snapshot').click()
        cmd(target, 'confirm-remove-snapshot').click()
        stock.pop(key)
        report['removed'] += 1
        expect(target).to_have_count(0)
        check_capacity(center, stock)

    def escape(scope, managing):
        page.keyboard.press('Escape')
        expect(scope.locator(CAPACITY)).to_have_attribute('data-managing', str(managing).lower())

    def theme(name):
        app = page.locator('.application')
        if app.get_attribute('data-theme') != name:
            page.locator('.top-actions .tool-dark').click()
        expect(app).to_have_attribute('data-theme', name)

    def capture(name):
        dlg.locator('.sheet-scroll').evaluate('el=>{el.scrollTop=0}')
        expect(preview.locator(CAPACITY+' [role=status]')).to_be_in_viewport(ratio=0.99)
        page.screenshot(path=folder/name, animations='disabled')

    try:
        page.goto(url, wait_until='domcontentloaded', timeout=45000)
        expect(center).to_be_visible(timeout=30000)
        theme('light')
        assert check_capacity(center, stock)
        expect(cmd(center, 'manage-snapshots')).to_have_count(0)
        button(center, '采集诊断').click()
        expect(dlg).to_be_visible()
        for length in range(5, 13):
            stage(length, length+10)
            accept(length, length+10)
        assert len(stock) == 8 and sum(stock.values()) == 68
        print('8 份小型快照已加入', flush=True)

        retained = stage(13, 31)
        manage(preview)
        target = row(preview, 8)
        cmd(target, 'remove-snapshot').click()
        cmd(target, 'cancel-remove-snapshot').click()
        retained()
        expect(cmd(target, 'remove-snapshot')).to_be_visible()
        cmd(target, 'remove-snapshot').click()
        escape(preview, True)
        expect(cmd(target, 'confirm-remove-snapshot')).to_have_count(0)
        retained()
        escape(preview, False)
        retained()
        report.update(cancelRemove=True, escapeSteps=True)
        manage(preview)
        remove(preview, 8)
        retained()
        accept(13, 31)
        report['slotRetry'] = True

        # 满额时恰好超 1 份和 13 点。移除上一份后，两个维度同时达到上限。
        big = POINTS-sum(stock.values())+13
        retained = stage(big, 32)
        manage(preview)
        remove(preview, 9)
        retained()
        accept(big, 32)
        assert len(stock) == SLOTS and sum(stock.values()) == POINTS
        report.update(fullSources=len(stock), fullPoints=sum(stock.values()))
        print('份数与点数均已用满', flush=True)

        # 首次移除释放 5 点，因此仍差 1 点。预览不能重新选择或被覆盖。
        retained = stage(6, 33)
        manage(preview)
        for width, height in [(1366, 820), (390, 844), (568, 320), (320, 568)]:
            controls = [cmd(preview, 'manage-snapshots'), cmd(row(preview, 1), 'remove-snapshot'),
                        cmd(row(preview, 10), 'remove-snapshot'), button(dlg, '取消'), confirm]
            report['widths'].append(geometry(page, dlg, controls, width, height))
        capture('full-320.png')
        remove(preview, 1)
        retained()
        expect(preview.locator('.io-capacity-hint')).to_have_text('快照空间不足，超出 1 点。')
        remove(preview, 2)
        retained()
        accept(6, 33)
        stage(5, 34)
        accept(5, 34)
        assert len(stock) == SLOTS and sum(stock.values()) == POINTS
        report.update(singlePoint=True, retained=True)
        button(dlg, '关闭采集诊断').click()
        page.set_viewport_size(dict(width=1366, height=820))
        check_capacity(center, stock)

        # 使用应用内配色切换。取消整个导入预览后，应回到导入按钮且没有写入副本。
        theme('dark')
        button(center, '采集诊断').click()
        stage(4, 41)
        report['darkSmall'] = geometry(page, dlg, [cmd(preview, 'manage-snapshots'),
                                                   button(dlg, '取消'), confirm], 320, 568)
        capture('full-dark-320.png')
        page.keyboard.press('Escape')
        expect(preview).to_have_count(0)
        expect(button(dlg, '导入快照')).to_be_focused()
        button(dlg, '关闭采集诊断').click()
        page.set_viewport_size(dict(width=1366, height=820))
        check_capacity(center, stock)
        report.update(themes=['light', 'dark'], focusRestored=True)

        # 在另一个入口释放空间，环境日志的 40 个样本应立即可以加入。
        button(center, '输入观察').click()
        lab = page.locator('dialog.input-lab[open]')
        lab.locator('[data-page="logs"]').click()
        lab.get_by_label('日志来源', exact=True).select_option('1')
        expect(lab.locator('.log-domain')).to_contain_text('环境记录仪')
        assert not check_capacity(pin, stock, 40)
        add = button(pin, '加入设备中心')
        expect(add).to_be_disabled()
        manage(pin)
        report['pinSmall'] = geometry(page, lab, [cmd(pin, 'manage-snapshots'),
                                                cmd(row(pin, 10), 'remove-snapshot'), add], 320, 568)
        remove(pin, 10)
        assert check_capacity(pin, stock, 40)
        expect(add).to_be_enabled()
        add.click()
        stock[13] = 40
        report['added'] = 13
        check_capacity(center, stock)
        check_capacity(pin, stock)
        button(pin, '采集诊断').click()
        expect(selector).to_have_value('saved-13')
        expect(dlg.locator('.dg-stats dd').first).to_have_text('40')
        print('小屏日志入口释放空间并重新加入成功', flush=True)

        # 从刚加入的入口启动诊断。移除该入口的副本也不能使整个诊断窗口卸载。
        retained = stage(8, 35)
        manage(preview)
        remove(preview, 13)
        retained()
        assert check_capacity(pin, stock, 40)
        accept(8, 35)
        button(dlg, '关闭采集诊断').click()
        assert not check_capacity(pin, stock, 40)
        expect(add).to_be_disabled()
        expect(button(pin, '采集诊断')).to_have_count(0)
        button(lab, '关闭输入观察').click()
        page.set_viewport_size(dict(width=1366, height=820))
        check_capacity(center, stock)
        report['nestedPreview'] = True
        button(center, f'清空快照 ({len(stock)})').click()
        button(center, '确认清空').click()
        stock.clear()
        assert check_capacity(center, stock)
        report['cleared'] = True

        state = drained(page)
        assert not faults and not state['calls'] and not state['otherDevices']
        report.update(passed=True, blockedRequests=len(faults), devices=state['calls']+state['otherDevices'],
                      remainingUrls=state['liveUrls'])
        return report
    finally:
        ctx.close()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('source', type=Path)
    p.add_argument('out', type=Path)
    p.add_argument('--engine', nargs='+', choices=('edge', 'webkit'), default=['edge', 'webkit'])
    args = p.parse_args()
    if not __debug__:
        p.error('请开启 Python 断言。')
    source = args.source.resolve()
    offline = source.is_file()
    if offline and source.suffix.lower() != '.html':
        p.error('请提供离线 HTML 入口。')
    if not offline and not (source/'relay/index.html').is_file():
        p.error('请提供含 relay/index.html 的本地构建目录。')
    out = args.out.resolve()
    if out.is_relative_to(source):
        p.error('请在构建目录外指定新的报告目录。')
    out.mkdir(parents=True, exist_ok=False)
    report = dict(passed=False, engines={})
    with browser_temp(out), (nullcontext(source.as_uri()) if offline else server(source)) as base, sync_playwright() as pw:
        url = base + ('#devices' if offline else 'relay/#devices')
        for engine in dict.fromkeys(args.engine):
            folder = out/engine
            folder.mkdir()
            browser = browser_for(pw, engine)
            try:
                report['engines'][engine] = check(browser, url, offline, folder)
                print(engine, '容量检查通过', flush=True)
            finally:
                browser.close()
    report['passed'] = True
    (out/'results.json').write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n', encoding='utf8')


if __name__ == '__main__':
    main()
