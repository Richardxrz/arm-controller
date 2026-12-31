"""用临时浏览器配置，交替打开仓库内置的小型 STEP 和一个合成 URDF 共 500 次。

从仓库根目录运行 python relay/lab/cycle22.py docs ../qa-cycle --engine edge
默认要求实际的 WebGL 绘制。测试不访问其他站点、真实外设或已有浏览器配置。
"""

import argparse
import json
import math
import time
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from library22 import RECORDS, SAMPLE, WATCH, payload
from webperf22 import PROBE, browser_for, server

VERSION=json.loads((Path(__file__).resolve().parents[1]/'project/app/package.json').read_text(encoding='utf8'))['version']

BLOCK = b"""<robot name="block"><link name="body"><visual><geometry>
<box size="0.04 0.05 0.06"/></geometry></visual></link></robot>"""
BATCH = 50
COUNT = 500
WARMUP = 20

# 限定到模型库中的画布，区分仅切换标签、更新参数和实际提交绘制。
OBSERVE = r"""
;(() => {
  const state = window.__cycles = {draws: 0, lost: 0, contexts: 0}
  const canvases = new WeakSet()
  document.addEventListener('webglcontextlost', event => {
    if (canvases.has(event.target)) state.lost++
  }, true)
  if (typeof WebGL2RenderingContext === 'undefined') return
  const proto = WebGL2RenderingContext.prototype
  for (const key of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
    const original = proto[key]
    if (!original) continue
    proto[key] = function(...args) {
      const result = original.apply(this, args)
      const canvas = this.canvas
      if (canvas?.parentElement?.classList.contains('lib-canvas')) {
        if (!canvases.has(canvas)) {
          canvases.add(canvas)
          state.contexts++
        }
        state.draws++
      }
      return result
    }
  }
})()
"""

# 逐个操作用户能看到的列表按钮。每批结束时回到长方体，下一批仍从 STEP 开始。
CYCLE = r"""
async count => {
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
  const find = selector => document.querySelector('.lib-layout ' + selector)
  const samples = []
  for (let i = 0; i < count; i++) {
    const step = i % 2 === 0
    const name = step ? 'bracket.step' : 'block.urdf'
    const row = find('.ql-custom button.lib-row[title="' + name + '"]')
    const selected = () => row.getAttribute('aria-pressed') === 'true'
    if (!row || row.disabled || selected()) throw Error('unexpected starting selection')
    const start = performance.now()
    const draws = __cycles.draws
    row.click()
    do {
      await frame()
      if (performance.now() - start > 8000) throw Error('model timeout')
      if (find('.lib-alert')) throw Error('model alert')
    } while (!selected() || find('.lib-busy'))
    await frame()
    if (__cycles.draws <= draws) await frame()
    const canvas = find('.lib-canvas canvas')
    if (!canvas || __cycles.draws <= draws) throw Error('no WebGL draw call')
    if (canvas.getContext('webgl2').isContextLost()) throw Error('context lost')
    const extent = step ? '80 × 45 × 12' : '40 × 50 × 60'
    if (!find('.lib-size').textContent.includes(extent)) throw Error('wrong extent')
    if (find('.lib-parts').textContent !== '1') throw Error('wrong part count')
    if (find('.lib-triangles').textContent !== (step ? '264' : '12')) throw Error('wrong triangles')
    if (step && find('.lib-cache')?.dataset.result !== 'reused') throw Error('cache miss')
    if (__libraryTest.started !== 0) throw Error('unexpected parser')
    samples.push({step, ms: Math.round((performance.now() - start) * 10) / 10})
  }
  return samples
}
"""


def verify(test, message):
    if not test:
        raise AssertionError(message)


def distribution(samples):
    ordered = sorted(samples)
    return {
        'switchWaitP50ms': ordered[math.ceil(len(ordered) * .50) - 1],
        'switchWaitP95ms': ordered[math.ceil(len(ordered) * .95) - 1],
        'maxMs': ordered[-1],
    }


def prepare(page, base):
    page.goto(base + 'relay/#library', wait_until='domcontentloaded')
    expect(page.locator('.status .version')).to_have_text('v'+VERSION)
    files = page.locator('.lib-layout input[type=file]')
    files.set_input_files(payload('bracket.step', SAMPLE.read_bytes()))
    expect(page.locator('.lib-cache')).to_have_attribute('data-result', 'created', timeout=45000)
    files.set_input_files(payload('block.urdf', BLOCK))
    expect(page.locator('.lib-size')).to_contain_text('40 × 50 × 60')
    verify(page.evaluate(RECORDS, False) == [2, 1], '导入后本机模型与缓存数量不符')
    page.reload(wait_until='domcontentloaded')
    page.locator('.ql-custom button[title="block.urdf"]').click()
    expect(page.locator('.lib-size')).to_contain_text('40 × 50 × 60')
    expect(page.locator('.lib-canvas canvas')).to_be_visible()


def exercise(page, report, save):
    report['warmup'] = len(page.evaluate(CYCLE, WARMUP))
    verify(report['warmup'] == WARMUP, '预热次数不符')
    report['rendered'] = True
    start = time.perf_counter()
    total = []
    for _ in range(COUNT // BATCH):
        batch = page.evaluate(CYCLE, BATCH)
        verify(len(batch) == BATCH, '未完成本批切换')
        total.extend(batch)
        state = page.evaluate('window.__cycles')
        verify(not state['lost'] and not report['errors'], '绘制或页面错误')
        verify(page.evaluate(RECORDS, False) == [2, 1], '模型或缓存数量改变')
        report['switched'] = len(total)
        report['stages'].append({
            'count': len(total), 'contexts': state['contexts'],
            'contextLoss': state['lost'], 'drawCalls': state['draws'],
        })
        save()
        print(report['engine'], len(total), state, flush=True)
    report['elapsedSeconds'] = round(time.perf_counter() - start, 2)
    report['jobsAfterReload'] = page.evaluate('window.__libraryTest.started')
    report['stepCacheHits'] = sum(row['step'] for row in total)
    report['urdfLoads'] = len(total) - report['stepCacheHits']
    verify(not report['jobsAfterReload'] and len(total) == COUNT, '复用或次数不符')
    verify(report['stepCacheHits'] == report['urdfLoads'], '两种模型的切换次数不相同')
    for key in ('step', 'urdf'):
        report[key] = distribution(row['ms'] for row in total if row['step'] == (key == 'step'))


def run(browser, base, report, save):
    host = urlsplit(base).netloc

    def local_only(route):
        url = urlsplit(route.request.url)
        if url.scheme in ('blob', 'data', 'about') or (
                url.scheme == 'http' and url.netloc == host and route.request.method in ('GET', 'HEAD')):
            route.continue_()
        else:
            report['errors'].append('external-request')
            route.abort()

    context = browser.new_context(viewport={'width': 1360, 'height': 840}, locale='zh-CN',
                                  permissions=[], service_workers='block')
    try:
        context.add_init_script(script=PROBE + '\n' + WATCH + '\n' + OBSERVE)
        context.route('**/*', local_only)
        page = context.new_page()
        page.set_default_timeout(25000)
        page.on('pageerror', lambda _: report['errors'].append('pageerror'))
        page.on('crash', lambda _: report['errors'].append('crash'))
        report.update(browser=browser.version, viewport=[1360, 840])
        prepare(page, base)
        exercise(page, report, save)
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('docs', type=Path)
    parser.add_argument('out', type=Path)
    parser.add_argument('--engine', choices=['edge', 'webkit'], required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    target = args.out / ('cycle22-' + args.engine + '.json')
    report = {
        'version': VERSION, 'engine': args.engine, 'models': ['bracket.step', 'block.urdf'],
        'method': '预热 20 次后用模型库按钮连续切换。逐次核对尺寸、网格、缓存及绘制。等待计时包含动画帧。',
        'switched': 0, 'passed': False, 'errors': [], 'stages': [],
    }

    def save():
        target.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf8')

    try:
        with server(args.docs) as base, sync_playwright() as pw:
            browser = browser_for(pw, args.engine)
            try:
                run(browser, base, report, save)
            finally:
                browser.close()
        verify(not report['errors'], '浏览器错误')
        report['passed'] = True
    except Exception as exc:
        report['failureType'] = type(exc).__name__
        raise
    finally:
        save()


if __name__ == '__main__':
    main()
