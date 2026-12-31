"""日志转入保真回归。使用同一份合成缓存比较直接加入和经日志加入的快照。
python -B relay/lab/logtransfer25.py docs 新结果目录 --engine edge webkit
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from webperf22 import browser_for, server


# 页面脚本开始前屏蔽真实设备。仅在相应样例显式启动后才返回内存数据。
INIT = r"""
(() => {
  const s=window.__transfer={mode:'',polls:0,requests:0,opened:0,closed:0,cancelled:0}
  const hide=(target,name,value)=>Object.defineProperty(target,name,{value})
  for(const key of ['usb','hid','bluetooth','mediaDevices','requestMIDIAccess','geolocation'])
    hide(navigator,key,undefined)
  for(const key of ['WebSocket','WebTransport','RTCPeerConnection','webkitRTCPeerConnection'])
    hide(window,key,undefined)
  hide(navigator,'getGamepads',()=>{
    const i=s.polls++
    if(s.mode!=='pad'||i>=2)return []
    return [{index:0,connected:true,mapping:'standard',timestamp:50+5*i,
      id:'PRIVATE_DEVICE',axes:[i ? -.495874932 : .0623456789],
      buttons:[{value:i ? .23456789 : .12345678,pressed:false}]}]
  })
  hide(navigator,'serial',{getPorts:async()=>[],requestPort:async()=>{
    s.requests++
    if(s.mode!=='serial')throw Error('接收样例未开启')
    return {
      async open(){
        s.opened++
        this.readable=new ReadableStream({
          start(c){
            const push=t=>c.enqueue(new TextEncoder().encode(t))
            push('time_ms,seq,privateTemp[C]\n390000,4294967295,20.123456789\n390005,0,22.5\n')
            s.more=()=>push('390010,1,x\n390020,2,24.75\n')
          },
          cancel(){s.cancelled++}
        })
      },
      async close(){s.closed++}
    }
  }})
})()
"""

BROKEN = 'time_ms,seq,temp[C]\n0,1,20\n10,2,x\n20,3,22'
# 来源类别、日志名、设备中心状态、通道单位、有效样本数。
CASES = {
    'text': ('text', 'controller-text', '静态记录', ['C'], 2),
    'demo': ('serial', 'controller-demo', '静态记录', ['C', '%', 'lx'], 120),
    'pad': ('pad', 'gamepad-1', '手柄断开', ['ratio', 'ratio'], 2),
    'serial': ('serial', 'controller-port', '接收已停止', ['C'], 3),
}


def button(scope, name):
    return scope.get_by_role('button', name=name, exact=True)


def prepare(page, lab, case):
    if case == 'pad':
        lab.locator('[data-page=pad]').click()
        page.evaluate("window.__transfer.mode='pad'")
        button(lab, '开始观察').click()
        expect(lab.locator('.pad-head')).to_contain_text('选中的手柄已断开')
        expect(lab.locator('.pad-stats dd').first).to_have_text('2')
        return lab.locator('.lab-scroll')
    wire = lab.locator('.wire-panel')
    expect(wire.locator('.wire-metrics dd').first).to_have_text('120')
    if case == 'text':
        button(wire, '粘贴数据').click()
        wire.get_by_label('控制器原始文本').fill(BROKEN)
        button(wire, '检查数据').click()
    if case == 'serial':
        page.evaluate("window.__transfer.mode='serial'")
        button(wire, '串口接收').click()
        button(wire, '选择串口').click()
        button(wire, '开始接收').click()
        expect(wire.locator('.wire-metrics dd').first).to_have_text('2')
        page.evaluate('window.__transfer.more()')
        expect(wire.locator('.wire-metrics dd').first).to_have_text('3')
        button(wire, '停止接收').click()
        page.wait_for_function('window.__transfer.closed===1')
    expect(wire.locator('.wire-metrics dd').first).to_have_text(str(CASES[case][-1]))
    return wire


def check_log(page, log, case, dest):
    _, name, status, units, _ = CASES[case]
    expect(log.locator('.log-domain')).to_contain_text(name)
    expect(log.locator('.log-domain')).to_contain_text(status)
    expect(log.locator('.log-toolbar')).to_contain_text('内置示例' if case == 'demo' else '输入观察')
    channel = log.get_by_label('日志通道', exact=True)
    expect(channel.locator('option')).to_have_count(len(units) + int(case != 'pad'))
    if case == 'pad':
        for i, value in enumerate(['0.0623456789', '0.12345678']):
            channel.select_option(str(i))
            expect(log.locator('.log-trace strong')).to_contain_text(value)
            expect(log.locator('.log-trace figcaption')).to_contain_text('来源第 1 行')
        return
    expect(channel.locator('option').first).to_contain_text('seq')
    if case != 'text':
        return
    expect(channel.locator('option').last).to_contain_text('temp')
    # 序号曲线和温度曲线均不可越过坏行连线。
    for i, values in enumerate([('1 count', '3 count'), ('20 C', '22 C')]):
        channel.select_option(str(i))
        caption = log.locator('.log-trace figcaption')
        expect(caption).to_contain_text('来源第 2 行')
        expect(caption.locator('strong')).to_have_text(values[0])
        assert log.locator('.log-plot path').get_attribute('d').count('M') == 2
        expect(log.locator('.log-quality dd').first).to_have_text('—')
        button(log, '定位异常').click()
        expect(caption).to_contain_text('来源第 4 行')
        expect(caption.locator('strong')).to_have_text(values[1])
        expect(log.locator('.log-caption .log-warning')).to_have_text('来源切点')
    page.screenshot(path=dest/'text-log.png', animations='disabled')


def pin_export(page, scope, case, slot, path):
    pin = scope.locator('.io-pin')
    button(pin, '加入设备中心').click()
    button(pin, '采集诊断').click()
    dlg = page.locator('.io-diagnostics')
    expect(dlg.get_by_label('采集诊断来源', exact=True)).to_have_value('saved-'+str(slot))
    expect(dlg.locator('.dg-stats dd').first).to_have_text(str(CASES[case][-1]))
    if case == 'text':
        expect(dlg.locator('.dg-stats dd').nth(1)).to_have_text('2')
        expect(dlg.locator('.dg-history [data-line="4"]')).to_contain_text('序号')
        dlg.locator('.dg-more summary').click()
        expect(dlg.locator('.dg-more dl div').filter(has_text='跳号次数').locator('dd')).to_have_text('1 / 1')
    button(dlg, '导出快照').click()
    expect(dlg.locator('.dg-preview')).to_be_visible()
    with page.expect_download(timeout=15000) as item:
        button(dlg, '确认导出').click()
    assert item.value.suggested_filename.endswith('.relayio')
    item.value.save_as(str(path))
    button(dlg, '关闭采集诊断').click()
    expect(dlg).to_be_hidden()
    return path.read_bytes()


def validate(case, data):
    kind, _, _, units, count = CASES[case]
    snapshot = json.loads(data)
    channels = snapshot.pop('channels')
    assert snapshot == dict(format='relayio', version=1, kind=kind,
                            origin='demo' if case == 'demo' else 'snapshot'), snapshot
    assert [c['unit'] for c in channels] == units
    assert all(set(c) == {'unit', 'points'} and len(c['points']) == count for c in channels)
    rows = channels[0]['points']
    if case == 'text':
        assert rows == [[0, 20, 2, 0, 1], [20, 22, 4, 1, 3]], rows
    elif case == 'demo':
        expected = []
        for i in range(121):
            if i == 36:
                continue
            seq = i if i < 57 else i+5
            expected.append([(seq-int(i == 95))*100, i+2, int(i in (37, 57, 95)), seq])
        for ch in channels:
            assert [[r[0], *r[2:]] for r in ch['points']] == expected
    elif case == 'pad':
        delta = rows[1][0]
        assert 0 < delta <= 30000
        assert rows == [[0, .0623456789, 1], [delta, -.495874932, 2]], rows
        assert channels[1]['points'] == [[0, .12345678, 1], [delta, .23456789, 2]]
    elif case == 'serial':
        assert rows[:2] == [[0, 20.123456789, 2, 0, 4294967295, 0], [5, 22.5, 3, 0, 0, 0]]
        assert rows[2][:5] == [20, 24.75, 5, 1, 2] and len(rows[2]) == 6 and rows[2][5] > 0
    return dict(**snapshot, units=units, samples=count, sha256=sha256(data).hexdigest(),
                cuts=[r[2] for r in rows if len(r) >= 4 and r[3]],
                rows=rows if case != 'demo' else [rows[0], rows[-1]])


def source_history(page, case, dest):
    # 停止原因和原始异常只留在应用内。核对两个保存槽，不把这些信息写入分享格式。
    page.locator('.source-launch').click()
    panel = page.locator('.io-center')
    sources = panel.get_by_label('诊断来源', exact=True)
    expect(sources.locator('option[value^=saved-]')).to_have_count(2)
    snapshots = []
    for slot in ('saved-1', 'saved-2'):
        sources.select_option(slot)
        expect(sources).to_have_value(slot)
        name = panel.locator('.io-description')
        expect(name.locator('b')).to_have_text(CASES[case][2])
        expect(name).to_contain_text('合成示例' if case == 'demo' else '独立快照')
        events = panel.locator('.io-events li[data-alert=true]')
        if case == 'pad':
            expect(events.locator('strong')).to_have_text('手柄断开')
        if case == 'text':
            expect(events.locator('span')).to_have_text(['行 4', '行 3'])
            expect(events.locator('strong').first).to_contain_text('序号跳过 1 个')
            expect(panel.locator('.io-stats dd').last).to_contain_text('1 个')
        snapshots.append(dict(identity=name.inner_text(), clock=panel.locator('.io-clock').inner_text(),
                              events=panel.locator('.io-events li').all_inner_texts()))
    assert snapshots[0] == snapshots[1], snapshots
    if case == 'pad':
        page.screenshot(path=dest/'pad-history.png', animations='disabled')
    return snapshots[0]


def check(browser, base, case, dest):
    ctx = browser.new_context(viewport=dict(width=1366, height=860), locale='zh-CN',
                              service_workers='block', accept_downloads=True)
    origin = urlsplit(base)
    errors = []

    def route(r):
        url = urlsplit(r.request.url)
        if url.scheme in ('data', 'blob'):
            return r.continue_()
        if (url.scheme == origin.scheme and url.netloc == origin.netloc and
                (url.path.startswith(origin.path+'relay/') or url.path == '/favicon.ico') and
                r.request.method == 'GET'):
            return r.continue_()
        errors.append('已拦截非本机页面请求')
        return r.abort()

    ctx.add_init_script(script=INIT)
    ctx.route('**/*', route)
    page = ctx.new_page()
    page.set_default_timeout(10000)
    page.on('pageerror', lambda err: errors.append(str(err)[:120]))
    page.on('response', lambda res: errors.append('HTTP '+str(res.status)) if res.status >= 400 else None)
    try:
        page.goto(base+'relay/#controller-demo', wait_until='domcontentloaded')
        lab = page.locator('.input-lab[open]')
        expect(lab).to_be_visible(timeout=25000)
        version = page.locator('meta[name=relay-version]').get_attribute('content')
        expect(page.locator('.status .version')).to_have_text('v'+version)
        source = prepare(page, lab, case)
        direct = pin_export(page, source, case, 1, dest/(case+'-direct.relayio'))
        button(source, '在日志中查看').click()
        log = lab.locator('.log-review')
        check_log(page, log, case, dest)
        via = pin_export(page, log, case, 2, dest/(case+'-log.relayio'))
        assert direct == via, case+' 的两条路径导出字节不同'
        result = validate(case, via)
        button(lab, '关闭输入观察').click()
        result['history'] = source_history(page, case, dest)
        state = page.evaluate('JSON.parse(JSON.stringify(window.__transfer))')
        assert state['polls'] == (3 if case == 'pad' else 0), state
        for key in ['requests', 'opened', 'closed', 'cancelled']:
            assert state[key] == int(case == 'serial'), state
        assert not errors, errors
        return dict(result, passed=True, appVersion=version, byteEqual=True, synthetic=state)
    except Exception:
        print(case, '未通过', errors[:3], flush=True)
        if not page.is_closed():
            page.screenshot(path=dest/(case+'-failed.png'), animations='disabled', timeout=5000)
        raise
    finally:
        ctx.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('docs', type=Path, help='包含 relay/index.html 的本机网页根目录')
    parser.add_argument('output', type=Path, help='新建的结果目录')
    parser.add_argument('--engine', choices=['edge', 'webkit'], nargs='+', default=['edge', 'webkit'])
    args = parser.parse_args()
    if not (args.docs/'relay/index.html').is_file():
        parser.error('找不到 relay/index.html')
    out = args.output.resolve()
    if out.is_relative_to(args.docs.resolve()):
        parser.error('结果目录应位于网页根目录之外。')
    out.mkdir(parents=True, exist_ok=True)
    if any((out/name).exists() for name in ['results.json', *args.engine]):
        parser.error('结果目录已有同名文件或子目录，请指定新目录。')
    report = dict(passed=False, indexSha256=sha256((args.docs/'relay/index.html').read_bytes()).hexdigest(),
                  engines={})

    def save():
        (out/'results.json').write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n', encoding='utf8')

    save()
    with server(args.docs) as base, sync_playwright() as pw:
        for engine in dict.fromkeys(args.engine):
            dest = out/engine
            dest.mkdir()
            browser = browser_for(pw, engine)
            record = report['engines'][engine] = dict(browser=browser.version, cases={})
            try:
                for case in CASES:
                    record['cases'][case] = dict(passed=False)
                    save()
                    record['cases'][case] = check(browser, base, case, dest)
                    save()
                    print(engine, case, '两条路径一致', flush=True)
            finally:
                browser.close()
    report['passed'] = True
    save()


if __name__ == '__main__':
    main()
