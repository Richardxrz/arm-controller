"""用内置合成示例检查本机网页的工程和完整片段导入。
python -B relay/lab/projectguard25.py qa/web-d qa/projectguard-d --engine edge webkit
"""
import argparse
from copy import deepcopy
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from webperf22 import browser_for, server


INIT = r"""
(() => {
  Object.defineProperty(navigator,'getGamepads',{value:()=>[]})
  for(const name of ['serial','usb','hid','bluetooth','mediaDevices','geolocation'])
    Object.defineProperty(navigator,name,{value:undefined})
  for(const name of ['WebSocket','EventSource','RTCPeerConnection'])
    Object.defineProperty(window,name,{value:undefined})
})()
"""


def encoded(data):
    return json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf8')


def change(content, old, new):
    assert old in content, old
    return content.replace(old, new, 1)


def payload(filename, content):
    return dict(name=filename, mimeType='application/json', buffer=content)


def broken(data):
    """以有效样本为基础，每次只注入一种错误。交错错误信息以防读到上一条提示。"""
    raw = encoded(data)
    project = data['format'] == 'relay-project'
    if project:
        yield 'overwrite-clips', raw[:-1]+b',"clips":[]}', '重复字段'
    else:
        yield 'overwrite-clip', raw[:-1]+b',"clip":{}}', '重复字段'
    yield 'bad-utf8', change(raw, b'ProofABC', b'Proof\xffBC'), 'UTF-8'
    yield 'overlap-grade', change(raw, b'"grade":"document"',
                                  b'"grade":"estimate","gr\\u0061de":"document"'), '重复字段'
    yield 'invisible-note', change(raw, b'ProofABC', b'\\u200b\\u2060'), '需要注明依据'
    version = b'"version":'+str(data['version']).encode()
    yield 'rounded-version', change(raw, version, version+b'.0000000000000001'), '整数'
    yield 'invisible-name', change(raw, b'GuardSample', b'\\u200b'), '无效的名称'


def check(browser, base, dest):
    context = browser.new_context(locale='zh-CN', viewport=dict(width=1440, height=900),
                                  service_workers='block', accept_downloads=True)
    origin = urlsplit(base)
    errors = []

    def restrict(route):
        request = route.request
        url = urlsplit(request.url)
        if url.scheme in ('blob', 'data'):
            return route.continue_()
        if (request.method == 'GET' and url.scheme == origin.scheme and url.netloc == origin.netloc
                and (url.path.startswith(origin.path+'relay/') or url.path == '/favicon.ico')):
            return route.continue_()
        errors.append('页面尝试访问测试站点以外的资源')
        return route.abort()

    context.route('**/*', restrict)
    context.add_init_script(script=INIT)
    page = context.new_page()
    page.set_default_timeout(9_000)
    page.on('pageerror', lambda e: errors.append(str(e)[:240]))
    page.on('response', lambda r: errors.append('本机资源错误 '+str(r.status)) if r.status >= 400 else None)
    sheet = page.locator('.project-sheet[open]')
    evidence = page.locator('.evidence-sheet[open]')
    current = sheet.locator('.project-intro')
    project_input = sheet.get_by_label('选择项目文件', exact=True)
    clip_input = page.get_by_label('选择录制文件', exact=True)
    clips = page.locator('.replay .clips .clip')
    cases = []

    def button(label, scope=sheet):
        return scope.get_by_role('button', name=label, exact=True)

    def download(label='导出项目文件'):
        with page.expect_download(timeout=20_000) as event:
            button(label).click()
        download = event.value
        assert download.suggested_filename.endswith('.relay')
        assert not download.failure()
        return json.loads(download.path().read_text(encoding='utf-8-sig'))

    def open_sheet():
        page.keyboard.press('Control+s')
        expect(sheet).to_be_visible()
        expect(current).to_contain_text('当前项目')

    def close_sheet():
        button('完成').click()
        expect(sheet).to_be_hidden()

    def unchanged(baseline, cause):
        # 导出时间由每次下载生成，其余字段全部比对，包括依据、工作区和录制上下文。
        after = download()
        assert set(after) == set(baseline), cause
        changes = [key for key in after if key != 'created' and after[key] != baseline[key]]
        assert not changes, (cause, changes)
        cases.append(cause)

    try:
        page.goto(base+'relay/#handoff', wait_until='domcontentloaded')
        sheet.locator('.sample-note').wait_for(timeout=30_000)
        source = download('导出预览副本')
        assert source['version'] == 2 and len(source['clips']) == 1
        clip = source['clips'][0]
        assert len(clip['frames']) == 121 and clip['frames'][60][7] == 1
        proof = dict(body=dict(grade='document', note='ProofABC'))
        source['workspace']['evidence'] = proof
        clip['name'] = 'GuardSample'
        clip['trace']['revisions'][0]['evidence'] = proof
        button('返回').click()
        expect(current).to_contain_text('当前项目')
        project_input.set_input_files(payload('valid.relay', b'\xef\xbb\xbf'+encoded(source)))
        expect(current).to_contain_text('valid.relay')
        button('确认切换').click()
        expect(sheet).to_be_hidden()
        page.locator('nav[aria-label="主导航"] button').nth(3).click()
        expect(clips).to_have_count(2)
        open_sheet()
        baseline = download()
        assert baseline['clips'] == [clip] and baseline['workspace']['evidence'] == proof
        for key, content, message in broken(source):
            project_input.set_input_files(payload(key+'.relay', content))
            expect(sheet.locator('.sheet-tools [role="alert"]')).to_contain_text(message)
            expect(sheet.locator('.open-confirm')).to_have_count(0)
            expect(current).to_contain_text('当前项目')
            if key == 'bad-utf8':
                page.screenshot(path=dest/'utf8.png', animations='disabled')
            unchanged(baseline, 'project-'+key)

        sheet.locator('.project-evidence').click()
        field = evidence.get_by_label('材料与零件质量依据', exact=True)
        expect(field).to_have_value('ProofABC')
        for grade in ('document', 'measured'):
            evidence.get_by_label('材料与零件质量来源', exact=True).select_option(grade)
            field.fill('\u200b\u2060')
            expect(button('保存标注', evidence)).to_be_disabled()
            field.fill('测量 e\u0301')
            expect(button('保存标注', evidence)).to_be_enabled()
        button('取消', evidence).click()
        unchanged(baseline, 'invisible-evidence')
        button('新建保存点').click()
        field = sheet.get_by_label('保存点名称', exact=True)
        field.fill('\u200b\u2060')
        expect(button('保存副本')).to_be_disabled()
        field.press('Enter')
        expect(field).to_be_visible()
        field.fill('合成 e\u0301')
        expect(button('保存副本')).to_be_enabled()
        button('取消').click()
        expect(sheet.locator('.project-row[data-kept="true"]')).to_have_count(0)
        unchanged(baseline, 'invisible-savepoint')
        close_sheet()

        recording = dict(format='relay-recording', version=1, clip=deepcopy(clip))
        recording['clip']['date'] = '02/01'
        clip_input.set_input_files(payload('valid.relayclip', encoded(recording)))
        expect(clips).to_have_count(3)
        open_sheet()
        with_clip = download()
        assert with_clip['clips'] == [recording['clip'], clip]
        assert with_clip['workspace']['evidence'] == proof
        close_sheet()
        for key, content, message in broken(recording):
            clip_input.set_input_files(payload(key+'.relayclip', content))
            expect(page.locator('.toast.problem')).to_contain_text(message)
            expect(clips).to_have_count(3)
            if key == 'overlap-grade':
                page.screenshot(path=dest/'duplicate.png', animations='disabled')
            open_sheet()
            unchanged(with_clip, 'recording-'+key)
            close_sheet()
        assert not errors, errors
        return dict(passed=True, browser=browser.version, valid=['.relay', '.relayclip'],
                    frames=len(clip['frames']), unchanged=cases, errors=errors)
    except Exception:
        if not page.is_closed():
            page.screenshot(path=dest/'failure.png', animations='disabled', timeout=5_000)
        raise
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('docs', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--engine', choices=['edge', 'webkit'], nargs='+', default=['edge', 'webkit'])
    args = parser.parse_args()
    docs, out = args.docs.resolve(), args.output.resolve()
    if not (docs/'relay/index.html').is_file() or out.is_relative_to(docs):
        parser.error('请选择含 relay/index.html 的本机网页目录及独立的输出目录。')
    out.mkdir(parents=True, exist_ok=True)
    report = out/'results.json'
    result = dict(format='relay-projectguard-25', passed=False, tests={})
    if any(out.iterdir()) and (not report.is_file() or
            json.loads(report.read_text(encoding='utf8')).get('format') != result['format']):
        parser.error('输出目录已有其他内容。请选择空目录或本检查自己的结果目录。')

    def save():
        report.write_text(json.dumps(result, ensure_ascii=False, indent=2)+'\n', encoding='utf8')

    save()
    with server(docs) as base, sync_playwright() as pw:
        for engine in dict.fromkeys(args.engine):
            dest = out/engine
            dest.mkdir(exist_ok=True)
            browser = browser_for(pw, engine)
            try:
                result['tests'][engine] = check(browser, base, dest)
                print(engine, '通过', len(result['tests'][engine]['unchanged']), '项内容保留检查', flush=True)
            except Exception as exc:
                result['tests'][engine] = dict(passed=False, error=str(exc)[:800])
                raise
            finally:
                save()
                browser.close()
    result['passed'] = True
    save()


if __name__ == '__main__':
    main()
