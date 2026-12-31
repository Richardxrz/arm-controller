"""检查本机方案的节点位置。仅使用临时浏览器与合成方案，不应用映射，不连接外设。
python -B -X utf8 relay/lab/positions29.py docs 新结果目录 --engine edge webkit
也可将 docs 换成本地 Relay.html 或独立的 Relay-Offline.html。
"""
import argparse
from contextlib import nullcontext
import json
from pathlib import Path
import re
import traceback

from playwright.sync_api import expect, sync_playwright
from media26 import browser_for, browser_temp, drained, server, session


POSITIONS = 'relay.route-positions.1'
LIBRARY = 'relay.keymaps.2'
FIRST, SECOND, THIRD = 'QA 甲', 'QA 乙', 'QA 改名'
RESET = '[data-cmd=route-layout-reset]'
HINT = '[data-route-layout]'
NODE = '.patch-node[data-kind=math][data-axis="0"]'


def button(page, name):
    return page.get_by_role('button', name=name, exact=True)


def state(page, value):
    expect(page.locator(HINT)).to_have_attribute('data-route-layout', value)
    expect(page.locator('.profile-state')).to_have_attribute('data-dirty', 'false')


def x(page):
    return page.locator(NODE).evaluate('el => parseInt(el.style.left,10)')


def nudge(page, left=False):
    before = x(page)
    page.locator(NODE+' .patch-card').press('ArrowLeft' if left else 'ArrowRight')
    after = before + (-8 if left else 8)
    expect(page.locator(NODE)).to_have_css('left', f'{after}px')
    return after


def drag(page):
    card = page.locator(NODE+' .patch-card')
    card.scroll_into_view_if_needed()
    box = card.bounding_box()
    cx, cy = box['x']+box['width']/2, box['y']+box['height']/2
    before = x(page)
    page.mouse.move(cx, cy)
    page.mouse.down()
    page.mouse.move(cx+32, cy, steps=6)
    page.mouse.up()
    page.wait_for_function('([selector,x])=>parseInt(document.querySelector(selector).style.left,10)>x',
                           arg=[NODE, before])
    return x(page)


def save(page, name):
    button(page, '保存方案').click()
    page.locator('#save-profile input').fill(name)
    page.locator('button[form=save-profile]').click()
    expect(page.locator('#save-profile')).to_have_count(0)
    expect(page.locator('.profile-state strong')).to_have_text(name)


def pick(page, name):
    button(page, '载入方案').click()
    button(page, '预览方案 '+name).click()
    expect(page.locator('.profile-list')).to_have_count(0)
    expect(page.locator('.profile-state strong')).to_have_text(name)


def stored(page, key=POSITIONS):
    return page.evaluate('key=>localStorage.getItem(key)', key)


def positions(page, count):
    raw = stored(page)
    assert len(raw.encode()) <= 16384
    entries = json.loads(raw)
    assert len(entries) == count and len({e['key'] for e in entries}) == count
    for entry in entries:
        assert set(entry) == {'key', 'shape', 'points'}
        assert re.fullmatch(r'[a-f0-9]{64}', entry['key'])
        assert len(entry['shape']) == 10 and 26 <= len(entry['points']) <= 36
        assert all(type(v) is int for v in entry['shape']+entry['points'])
    return entries


def audit(page):
    state = drained(page)
    assert not any(state[k] for k in ('calls', 'otherDevices', 'permissions', 'enumerations'))


def open_page(ctx, url, errors, width=1366):
    page = ctx.new_page()
    page.on('pageerror', lambda _: errors.append('页面错误'))
    page.set_default_timeout(12000)
    page.set_viewport_size(dict(width=width, height=820))
    page.goto(url)
    expect(page.locator(NODE)).to_be_visible(timeout=12000)
    state(page, 'draft')
    expect(page.locator('.profile-state strong')).to_have_count(0)
    return page


def check_size(page, width, folder):
    page.set_viewport_size(dict(width=width, height=820))
    page.locator(RESET).scroll_into_view_if_needed()
    expect(page.locator(RESET)).to_be_visible()
    expect(page.locator(HINT)).to_be_visible()
    bounds = page.locator('.patch-tools').evaluate("""header=>{
      const b=header.getBoundingClientRect()
      const clipped=[header.querySelector('[data-route-layout]'),header.querySelector('.patch-arrange')]
        .some(el=>{
          const r=el.getBoundingClientRect()
          return el.scrollWidth>el.clientWidth+1||r.left<b.left-1||r.right>b.right+1||
                 r.top<b.top-1||r.bottom>b.bottom+1||r.left< -1||r.right>innerWidth+1
        })
      return {clipped,headerWidth:Math.round(b.width),overflow:document.documentElement.scrollWidth-innerWidth}
    }""")
    page.screenshot(path=str(folder/f'positions-{width}.jpg'), quality=82)
    assert not bounds['clipped'] and bounds['overflow'] <= 1, bounds
    return bounds


def check(browser, url, offline, folder, result):
    errors = []
    ctx = session(browser, url, offline, errors)
    try:
        result['step'] = '草稿与另存'
        page = open_page(ctx, url, errors)
        auto = x(page)
        assert stored(page) is None
        first = drag(page)
        state(page, 'draft')
        assert stored(page) is None
        save(page, FIRST)
        state(page, 'saved')
        positions(page, 1)
        save(page, SECOND)
        original = stored(page, LIBRARY)
        rows = json.loads(original)
        assert len(rows) == 2 and rows[0]['rows'] == rows[1]['rows']
        second = nudge(page)
        positions(page, 2)
        pick(page, FIRST)
        state(page, 'restored')
        assert x(page) == first
        pick(page, SECOND)
        assert x(page) == second
        assert stored(page, LIBRARY) == original
        result['initialX'] = [auto, first, second]
        result['widths'] = {1366: check_size(page, 1366, folder)}
        audit(page)
        page.close()

        result['step'] = '重新打开与撤销重做'
        page = open_page(ctx, url, errors)
        assert x(page) == auto
        pick(page, FIRST)
        assert x(page) == first
        page.locator(RESET).click()
        state(page, 'reset')
        assert x(page) == auto
        positions(page, 1)
        button(page, '撤销上一步').click()
        assert x(page) == first
        positions(page, 2)
        button(page, '重做上一步').click()
        assert x(page) == auto
        positions(page, 1)
        pick(page, SECOND)
        assert x(page) == second
        assert stored(page, LIBRARY) == original
        result['undoRedo'] = True

        result['step'] = '别页增删无关方案不影响当前位置'
        other = open_page(ctx, url, errors)
        pick(other, SECOND)
        assert x(other) == second
        save(other, THIRD)
        expect(page.locator('.profile-tools small')).to_have_text('3')
        state(page, 'restored')
        button(other, '载入方案').click()
        button(other, '删除方案 '+THIRD).click()
        button(other, '确认删除').click()
        button(other, '完成').click()
        expect(page.locator('.profile-tools small')).to_have_text('2')
        state(page, 'restored')
        assert x(page) == second and stored(page, LIBRARY) == original
        result['unrelatedChanges'] = True

        result['step'] = '跨页旧布局不得覆盖另一页的更新'
        pick(other, SECOND)
        latest = nudge(other)
        state(other, 'saved')
        changed = stored(other)
        page.bring_to_front()
        state(page, 'conflict')
        nudge(page, left=True)
        state(page, 'conflict')
        page.locator(RESET).click()
        state(page, 'conflict-reset')
        assert stored(page) == changed and x(page) == auto
        pick(page, SECOND)
        state(page, 'restored')
        assert x(page) == latest and stored(page, LIBRARY) == original
        audit(other)
        other.close()
        result['conflictX'] = latest

        result['step'] = '改名与删除'
        button(page, '载入方案').click()
        button(page, '重命名方案 '+SECOND).click()
        page.locator('#save-profile input').fill(THIRD)
        page.locator('button[form=save-profile]').click()
        button(page, '预览方案 '+THIRD).click()
        state(page, 'restored')
        assert x(page) == latest
        positions(page, 1)
        button(page, '载入方案').click()
        button(page, '删除方案 '+THIRD).click()
        button(page, '确认删除').click()
        button(page, '完成').click()
        state(page, 'deleted')
        assert x(page) == latest
        positions(page, 0)
        result['renameDelete'] = True

        result['step'] = '损坏位置和窄屏恢复'
        pick(page, FIRST)
        state(page, 'linked')
        assert x(page) == auto
        nudge(page)
        bad = positions(page, 1)
        bad[0]['points'][2] = 99999
        page.evaluate('([key,rows])=>localStorage.setItem(key,JSON.stringify(rows))', [POSITIONS, bad])
        pick(page, FIRST)
        state(page, 'invalid')
        assert x(page) == auto
        result['widths'][320] = check_size(page, 320, folder)
        page.locator(RESET).click()
        state(page, 'reset')
        positions(page, 0)
        moved = nudge(page)
        state(page, 'saved')
        pick(page, FIRST)
        assert x(page) == moved
        result['smallScreen'] = True
        audit(page)
    finally:
        ctx.close()

    result['step'] = '存储拒绝时只在本页保留位置'
    ctx = session(browser, url, offline, errors)
    ctx.add_init_script(script="""Object.defineProperty(window,'localStorage',{get(){
      throw new DOMException('合成拒读','SecurityError')
    }})""")
    try:
        page = open_page(ctx, url, errors)
        save(page, FIRST)
        state(page, 'temporary')
        local = nudge(page)
        save(page, SECOND)
        nudge(page)
        pick(page, FIRST)
        assert x(page) == local
        state(page, 'temporary')
        page.locator(RESET).click()
        state(page, 'temporary-reset')
        assert x(page) == auto
        audit(page)
        result['temporary'] = True
    finally:
        ctx.close()
    assert not errors, errors
    result.update(step='完成', passed=True, devices=0, blockedRequests=0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('out', type=Path)
    parser.add_argument('--engine', nargs='+', choices=('edge','webkit'), default=['edge','webkit'])
    args = parser.parse_args()
    if not __debug__:
        parser.error('请开启 Python 断言。')
    source, out = args.source.resolve(), args.out.resolve()
    offline = source.is_file()
    if offline and source.suffix.lower() != '.html':
        parser.error('请提供本地网页入口。')
    if not offline and not (source/'relay/index.html').is_file():
        parser.error('请提供包含 relay/index.html 的构建目录。')
    if out.is_relative_to(source):
        parser.error('请把报告放在本机构建目录外。')
    out.mkdir(parents=True, exist_ok=False)
    report = {'offline': offline, 'engines': {}, 'passed': False}

    def save_report():
        (out/'results.json').write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n', encoding='utf8')

    save_report()
    with browser_temp(out), (nullcontext(source.as_uri()) if offline else server(source)) as base, sync_playwright() as pw:
        url = base+('#mapping' if offline else 'relay/#mapping')
        for engine in dict.fromkeys(args.engine):
            folder = out/engine
            folder.mkdir()
            result = report['engines'][engine] = {'passed': False, 'step': '启动浏览器'}
            try:
                browser = browser_for(pw, engine)
                try:
                    result['browser'] = browser.version
                    check(browser, url, offline, folder, result)
                finally:
                    browser.close()
            except Exception as exc:
                result.update(passed=False, error=type(exc).__name__)
                traceback.print_exc()
            finally:
                print(engine, result['step'], '通过' if result['passed'] else '失败', flush=True)
                save_report()
    report['passed'] = all(e['passed'] for e in report['engines'].values())
    save_report()
    if not report['passed']:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
