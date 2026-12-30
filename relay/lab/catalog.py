"""离线回归模型库的本地文件导入，所有无效文件仅在内存中构造。

示例接口
python lab/catalog.py variants/v16/Relay.html results/v16 webkit publish/v16/电机模型
将 webkit 换为 edge 可验证另一条渲染路径。
"""
import hashlib
import json
import os
from pathlib import Path
import re
import sys
from xml.etree import ElementTree

from playwright.sync_api import expect, sync_playwright


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    if len(sys.argv) != 5 or sys.argv[3] not in ('webkit', 'edge'):
        raise SystemExit('请指定工作台 HTML、结果目录、引擎 webkit 或 edge、含 URDF 和 meshes 的模型目录。')
    doc = Path(sys.argv[1]).resolve()
    engine = sys.argv[3]
    folder = Path(sys.argv[2]).resolve() / ('catalog-' + engine)
    folder.mkdir(parents=True, exist_ok=True)
    models = Path(sys.argv[4]).resolve()
    step = Path(__file__).resolve().parents[1] / 'project' / 'examples' / 'bracket.step'
    robot = models / 'Relay-Arm.urdf'
    report = dict(engine=engine, ok=False, actions=[], errors=[], external=[], screenshots={})

    def record(label):
        report['actions'].append(label)
        print(label, flush=True)

    def save():
        (folder / 'catalog.json').write_text(
            json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + '\n', encoding='utf8')

    def track(url):
        if re.match(r'^(?:https?|wss?)://', url, re.I):
            report['external'].append(url.split('?', 1)[0][:160])

    def fixture(name, raw):
        return {'name': name, 'mimeType': 'application/octet-stream', 'buffer': raw}

    with sync_playwright() as pw:
        browser = context = page = None
        try:
            report['html'] = sha(doc.read_bytes())
            cad = doc.with_name('Relay-CAD.js')
            report['cad'] = sha(cad.read_bytes()) if cad.exists() else None
            report['step'] = sha(step.read_bytes())
            report['urdf'] = sha(robot.read_bytes())
            xml = ElementTree.parse(robot)
            stl = sorted({models / node.attrib['filename'] for node in xml.iter('mesh')})
            assert len(stl) == 17 and all(f.is_file() for f in stl), '五电机 URDF 需要 17 份 STL'
            assert len({f.name.casefold() for f in stl}) == len(stl), '样件网格名不能重复'
            if engine == 'webkit':
                browser = pw.webkit.launch(headless=True)
            else:
                path = os.environ.get('EDGE_PATH', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe')
                browser = pw.chromium.launch(headless=True, executable_path=path, args=[
                    '--disable-background-networking', '--no-first-run', '--disable-sync',
                    '--disable-extensions', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
            context = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
            context.set_offline(True)
            context.on('request', lambda request: track(request.url))
            page = context.new_page()
            page.set_default_timeout(20000)
            page.on('pageerror', lambda exc: report['errors'].append(str(exc)[:300]))
            page.on('websocket', lambda socket: track(socket.url))
            page.on('crash', lambda _: report['errors'].append('页面进程退出'))
            el = page.locator
            rows = el('.lib-row')
            sliders = el('.lib-joints input[type=range]')
            canvas = el('.lib-canvas canvas')
            picker = el('input[type=file][multiple]')

            def button(label):
                return page.get_by_role('button', name=label, exact=True)

            def capture(label):
                page.mouse.move(1, 1)
                page.wait_for_timeout(380)
                image = page.screenshot(path=folder / (label + '.png'), timeout=14000)
                report['screenshots'][label] = sha(image)

            def check_canvas():
                canvas.wait_for(state='visible')
                assert canvas.evaluate('c=>c.width>1 && c.height>1 && c.clientWidth>1 && c.clientHeight>1')

            def wait_rows(n):
                expect(rows).to_have_count(n, timeout=56000)

            def load(files, *, chooser=False):
                trigger = button('导入模型')
                expect(trigger).to_be_enabled(timeout=56000)
                expect(picker).to_have_count(1)
                if chooser:
                    with page.expect_file_chooser() as opened:
                        trigger.click()
                    selector = opened.value
                    assert selector.is_multiple()
                    selector.set_files(files)
                else:
                    picker.set_input_files(files)

            title = el('.lib-name')
            sizes = el('.lib-size')
            parts = el('.lib-parts')
            triangles = el('.lib-triangles')
            warnings = el('.lib-warnings')
            errors = el('.lib-alert[role=alert]')
            chosen = el('.lib-row[aria-pressed="true"]')

            def count(locator):
                return int(''.join(re.findall(r'\d+', locator.inner_text())))

            def check_model(name, n, pieces, joints):
                wait_rows(n)
                expect(chosen).to_have_count(1)
                expect(chosen.locator('strong')).to_have_text(name, timeout=56000)
                expect(title).to_have_text(re.compile(r'\S'))
                expect(sliders).to_have_count(joints)
                check_canvas()
                assert count(parts) == pieces, parts.inner_text()
                return dict(name=title.inner_text().strip(), parts=pieces,
                            size=sizes.inner_text(), triangles=count(triangles), joints=joints)

            def toggle(label, initial):
                control = button(label)
                expect(control).to_have_attribute('aria-pressed', initial)
                control.click()
                expect(control).to_have_attribute('aria-pressed', 'true' if initial == 'false' else 'false')
                page.wait_for_timeout(260)
                if label == '线框':
                    capture('02-wire')
                control.click()
                expect(control).to_have_attribute('aria-pressed', initial)

            def move_joint():
                slider = sliders.nth(2)
                old = float(slider.input_value())
                slider.press('ArrowRight')
                expect(slider).not_to_have_value(str(int(old)))
                assert float(slider.input_value()) != old
                button('恢复姿态').click()
                expect(slider).to_have_value(re.compile(r'^0(?:\.0+)?$'))
                assert all(float(s.input_value()) == 0 for s in sliders.all())

            def reject(filename, data, screenshot):
                before = rows.count(), title.inner_text(), parts.inner_text(), triangles.inner_text()
                if errors.count():
                    report.setdefault('storageNotes', []).append(errors.first.inner_text()[:250])
                    button('关闭提示').click()
                expect(errors).to_have_count(0)
                load([fixture(filename, data)])
                expect(errors.first).to_be_visible(timeout=52000)
                message = errors.first.inner_text().strip()
                assert message and '本地存储' not in message, filename
                expect(button('导入模型')).to_be_enabled(timeout=10000)
                assert before == (rows.count(), title.inner_text(), parts.inner_text(), triangles.inner_text())
                check_canvas()
                report.setdefault('rejected', {})[filename] = message[:240]
                capture(screenshot)
                record(filename + ' 已拒绝，原选择及统计不变')

            def remove(name):
                n = rows.count()
                button('移除 ' + name).click()
                confirm = button('确认移除')
                expect(confirm).to_be_visible()
                assert rows.count() == n
                confirm.click()
                wait_rows(n - 1)
                expect(button('移除 ' + name)).to_have_count(0)
                check_canvas()

            page.goto(doc.as_uri(), wait_until='load')
            page.wait_for_function("!document.querySelector('.top-actions .primary')?.disabled && !!document.querySelector('.viewport canvas')")
            page.evaluate('document.fonts.ready')
            expect(el('.topbar nav button').nth(4)).to_have_text('模型库')
            button('模型库').click()
            builtin = el('.lib-row[data-id="builtin"]')
            expect(builtin).to_have_attribute('aria-pressed', 'true')
            expect(rows).to_have_count(1)
            initial = rows.count()
            check_canvas()
            expect(sliders).to_have_count(6)
            assert not el('button[aria-label^="移除 "]').count()
            report['builtin'] = dict(name=title.inner_text(), parts=count(parts), triangles=count(triangles))
            assert report['builtin']['parts'] == 17 and report['builtin']['triangles'] > 0
            move_joint()
            capture('00-builtin')
            record('内置六轴模型可预览、调节、复位且无移除按钮')

            load([str(step)], chooser=True)
            report['stepModel'] = check_model(step.name, initial + 1, 1, 0)
            dims = [float(x) for x in re.findall(r'\d+(?:\.\d+)?', sizes.inner_text())]
            assert dims == [80.0, 45.0, 12.0] and count(triangles) == 264, report['stepModel']
            button('适配视图').click()
            page.wait_for_timeout(700)
            capture('01-step')
            toggle('线框', 'false')
            toggle('网格', 'true')
            record('STEP 实际载入，单件 80 × 45 × 12 mm，264 个三角面，适配、线框与网格可切换')
            reject('broken.step', b'ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1=', '03-bad-step')

            load([str(robot)] + [str(f) for f in stl])
            report['urdfModel'] = check_model(robot.name, initial + 2, 17, 6)
            assert report['urdfModel']['triangles'] > 0
            assert not any('.stl' in text.casefold() and '缺少' in text for text in warnings.all_inner_texts())
            move_joint()
            capture('04-urdf')
            record('URDF 连同所引用的 17 个 STL 一次导入，六个活动关节可调节并复位')
            button('工作台').click()
            el('.workspace .viewport canvas').wait_for()
            expect(el('.joint output')).to_have_count(6)
            button('模型库').click()
            assert check_model(robot.name, initial + 2, 17, 6) == report['urdfModel']
            record('切页后保留导入列表和当前装配')

            omitted = 'J5-4340-case.stl'
            partial = 'partial.urdf'
            available = [f for f in stl if f.name != omitted]
            assert len(available) == 16
            load([fixture(partial, robot.read_bytes())] +
                 [fixture(f.name, f.read_bytes()) for f in available])
            report['partialModel'] = check_model(partial, initial + 3, 16, 6)
            expect(warnings).to_contain_text(omitted)
            assert '缺少' in warnings.inner_text()
            assert 0 < report['partialModel']['triangles'] < report['urdfModel']['triangles']
            capture('05-partial')
            record('缺件 URDF 明确列出遗漏的 J5 电机壳体，其余 16 个 STL 和活动关节仍可用')
            reject('broken.urdf', b'<robot name="broken"><link name="base"></robot>', '06-bad-urdf')
            remove(partial)
            load([fixture('skeleton.urdf', robot.read_bytes())])
            report['skeleton'] = check_model('skeleton.urdf', initial + 3, 0, 6)
            assert report['skeleton']['triangles'] == 0 and '骨架' in warnings.inner_text()
            move_joint()
            capture('07-skeleton')
            record('URDF 无任何配套 STL 时，仅保留可调的关节骨架并提示缺件')
            remove('skeleton.urdf')
            rows.filter(has_text=step.name).click()
            assert check_model(step.name, initial + 2, 1, 0) == report['stepModel']
            remove(robot.name)
            remove(step.name)
            expect(builtin).to_have_attribute('aria-pressed', 'true')
            expect(sliders).to_have_count(6)
            capture('08-restored')
            record('有效模型可重新选择，二次确认移除后回到内置六轴模型')
            mini=step.with_name('旋转与直线关节.urdf')
            load([str(mini)])
            expect(sliders).to_have_count(2)
            bounds=sliders.evaluate_all('els=>els.map(e=>[Number(e.min),Number(e.max)])')
            assert sorted(bounds)==[[-95,95],[-90,90]],bounds
            assert count(triangles)>0
            for i,n in enumerate(['95 mm','90°']):
                sliders.nth(i).focus()
                page.keyboard.press('End')
                expect(sliders.nth(i)).to_have_attribute('aria-valuetext',n)
            report['limits']=bounds
            capture('09-rail')
            record('无外部网格 URDF 的两个关节单位和行程正确')
            remove(mini.name)
            standalone=stl[0]
            load([str(standalone)])
            expect(rows).to_have_count(initial+1)
            expect(sliders).to_have_count(0)
            assert count(triangles)>0
            remove(standalone.name)
            record('独立 STL 可打开并移除')
            assert not report['errors'] and not report['external'], (report['errors'], report['external'])
            report['ok'] = True
        except Exception as exc:
            report['error'] = f'{type(exc).__name__} at line {exc.__traceback__.tb_lineno}: {exc}'[:600]
            if page is not None and not page.is_closed():
                try:
                    report['visibleAlerts'] = page.locator('[role=alert]').all_inner_texts()
                    page.screenshot(path=folder / 'failure.png', timeout=4500)
                except Exception:
                    pass
            raise
        finally:
            save()
            if context:
                context.close()
            if browser:
                browser.close()


if __name__ == '__main__':
    main()
