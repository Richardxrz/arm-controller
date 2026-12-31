"""本机合成项目的分享检查布局回归。只使用临时浏览器上下文，不导入或导出项目。
python -B -X utf8 relay/lab/shareLayout28.py docs 新结果目录 edge
python -B -X utf8 relay/lab/shareLayout28.py docs 另一个新结果目录 webkit
若脚本放在其他目录，可将同版 relay/lab 加入 PYTHONPATH。需已安装相应 Playwright 浏览器。
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import sys
import traceback

sys.dont_write_bytecode = True
SIZES = [(320,568),(390,844),(568,320),(844,390),(400,712),(401,712),(1366,768),(1440,900)]
NOTE = '交接示例，采用内置估算值'
ORIGINALS = [NOTE,'交接示例 · 第 61 帧中断','合成数据',NOTE]
SHOTS = {
    ('light',320): {'entry','originals','preview','history'},
    ('dark',390): {'entry','originals','current-note','history','project'},
    ('light',568): {'entry','history'},
    ('dark',844): {'preview'},
    ('dark',1366): {'entry','originals'},
    ('light',1440): {'entry','current-note','history','project'}
}

PROTECT = r"""(()=>{
  const p=window.__layoutAudit={calls:0}
  const block=()=>{p.calls++;throw Error('禁止访问外设和音视频')}
  for(const key of ['Audio','AudioContext','webkitAudioContext','OfflineAudioContext','webkitOfflineAudioContext']){
    if(Object.getOwnPropertyDescriptor(window,key)?.configurable!==false)
      Object.defineProperty(window,key,{value:undefined})
  }
  HTMLMediaElement.prototype.play=block
  HTMLCanvasElement.prototype.captureStream=block
})()"""

# 先检查当前焦点能否直接看见，再单独滚动每个控件。仅允许正文在纵向滚动。
GEOMETRY = r"""(sheet,expected)=>{
  const head=sheet.querySelector('.sheet-head'), foot=sheet.querySelector('.sheet-tools')
  const body=sheet.querySelector('.sheet-scroll'), pane=sheet.querySelector(':scope > section')
  const active=document.activeElement, problems=[]
  const rect=n=>n.getBoundingClientRect()
  const visible=n=>{
    if(!n?.getClientRects().length||getComputedStyle(n).visibility==='hidden')return false
    // Chromium 可为已折叠 details 里的子控件保留几何信息，此时只有直属 summary 可操作。
    for(let p=n.parentElement;p&&p!==sheet;p=p.parentElement){
      if(p.localName==='details'&&!p.open&&!p.querySelector(':scope > summary')?.contains(n))return false
    }
    return true
  }
  const box=n=>{
    const {x,y,width,height}=rect(n)
    return [x,y,width,height].map(v=>Math.round(v*10)/10)
  }
  const tag=n=>n?.dataset?.cmd||n?.getAttribute('aria-label')||n?.className||n?.localName||'none'
  const clip=r=>r.left< -1||r.top< -1||r.right>innerWidth+1||r.bottom>innerHeight+1
  const outside=(r,parent)=>r.left<parent.left-1||r.right>parent.right+1||
      r.top<parent.top-1||r.bottom>parent.bottom+1
  const inside=n=>{
    const r=rect(n), within=body.contains(n)?body:sheet
    if(clip(r)||outside(r,rect(within)))return false
    const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
    return hit===n||n.contains(hit)
  }
  const flag=(kind,el)=>problems.push({kind,element:tag(el),box:box(el)})
  const focus={target:tag(active),contained:sheet.contains(active),
    visible:sheet.contains(active)&&visible(active)&&inside(active)}
  if(expected&&expected!=='dialog'&&active.dataset.cmd!==expected)flag('wrong-focus',active)
  if(expected&&!focus.contained)flag('focus-outside-dialog',active)
  else if(expected&&!focus.visible)flag('focus-not-visible',active)
  for(const n of [sheet,pane,body,head,foot]){
    if(!visible(n)||clip(rect(n))||outside(rect(n),rect(sheet)))flag('panel-bounds',n)
  }
  if(rect(head).bottom>rect(body).top+1||rect(body).bottom>rect(foot).top+1||body.clientHeight<40)
    flag('scroll-region',body)
  const content=[sheet,pane,head,body,foot,...body.querySelectorAll(
    '.share-review,.share-summary,.share-fields,.share-fields>div,.share-keep,.share-originals,'+
    '.share-originals li,.open-confirm,.share-diff,.share-diff-items li,details,.project-actions,.project-files')]
  for(const n of content){
    if(visible(n)&&n.clientWidth&&n.scrollWidth-n.clientWidth>2)flag('horizontal-scroll',n)
  }
  const controls=[...sheet.querySelectorAll('button,summary')].filter(visible)
  for(let i=0;i<controls.length;i++){
    const n=controls[i], r=rect(n)
    if(r.width<1||r.height<1||r.left<rect(sheet).left-1||r.right>rect(sheet).right+1)flag('control-bounds',n)
    if(n.clientWidth&&n.scrollWidth>n.clientWidth+2)flag('control-width',n)
    if(n.clientHeight&&n.scrollHeight>n.clientHeight+2)flag('control-height',n)
    if(body.contains(n))continue
    for(const m of controls.slice(i+1)){
      if(body.contains(m))continue
      const q=rect(m)
      if(Math.min(r.bottom,q.bottom)-Math.max(r.top,q.top)>1&&Math.min(r.right,q.right)-Math.max(r.left,q.left)>1)
        flag('overlap',n)
    }
  }
  const top=body.scrollTop, left=body.scrollLeft
  for(const n of controls){
    if(body.contains(n)){
      const r=rect(n),p=rect(body)
      body.scrollTop+=(r.top+r.bottom-p.top-p.bottom)/2
    }
    if(!inside(n))flag('unreachable',n)
  }
  body.scrollTop=top;body.scrollLeft=left
  const color=n=>n&&getComputedStyle(n).color
  const primary=foot.querySelector('.mac-primary')
  const panel=getComputedStyle(sheet).backgroundColor
  const amount=panel.match(/(?:\/\s*|^rgba\([^()]+,\s*)([\d.]+)(%)?\s*\)$/i)
  const alpha=amount?Number(amount[1])/(amount[2]?100:1):1
  if(alpha<1)flag('translucent-panel',sheet)
  const style={panel,alpha,heading:color(head.querySelector('h2')),
    secondary:color(head.querySelector('small')),primary:primary?getComputedStyle(primary).backgroundColor:null,
    primaryText:color(primary),font:getComputedStyle(sheet).fontSize}
  return {viewport:[innerWidth,innerHeight],theme:document.documentElement.dataset.theme,focus,
    dialog:box(sheet),body:box(body),footer:box(foot),controls:controls.length,scroll:body.scrollHeight>body.clientHeight,
    overflow:body.scrollWidth-body.clientWidth,style,problems}
}"""


class OpeningMismatch(AssertionError):
    pass


def local(value):
    s = value.replace('\\','/')
    if s.startswith('//') or (not re.match(r'^[A-Za-z]:/',s) and re.match(r'^[A-Za-z][A-Za-z0-9+.-]*:',s)):
        raise argparse.ArgumentTypeError('只接受本机目录')
    path = Path(value).resolve()
    if str(path).replace('\\','/').startswith('//'):
        raise argparse.ArgumentTypeError('只接受本机目录')
    return path


def settled(page):
    page.evaluate('()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))')


def opening(sheet):
    data = sheet.evaluate("""d=>{
      const review=d.querySelector('[data-share-review]')
      const text=q=>d.querySelector(q)?.textContent.trim()??''
      return {title:text('h2'),origin:review?.dataset.origin,summary:text('.share-summary strong'),
        size:text('.share-summary p'),peek:text('.share-peek summary'),fields:[...d.querySelectorAll('.share-fields dd')]
          .map(n=>n.textContent.trim()),originals:!!d.querySelector('.share-originals')}
    }""")
    expected = dict(title='分享前检查',origin='sample',summary='交接示例 · 合成记录',
                    size='1 个片段 · 121 帧 · 2 版配置历史',peek='在本机查看原文 · 4 处',
                    fields=['当前 0 处 · 历史 0 处','1 个名称 · 1 个日期','当前 1 处 · 历史 1 处'],originals=False)
    if data != expected:
        print('合成分享示例开屏不符', data, flush=True)
        raise OpeningMismatch()
    return data


def setup(page, lab, url, theme):
    page.set_viewport_size(dict(width=1440,height=900))
    page.emulate_media(color_scheme=theme, reduced_motion='reduce')
    page.goto(url,wait_until='domcontentloaded',timeout=45000)
    sheet = page.locator('dialog.project-sheet[open]')
    lab.expect(sheet).to_be_visible(timeout=22000)
    opening(sheet)
    if page.evaluate('document.documentElement.dataset.theme') != theme:
        # 只使用当前空白临时上下文中的页面按钮，不挂载任何用户配置。
        sheet.locator('.sheet-head button').click()
        page.locator('.tool-dark').click()
        lab.expect(page.locator('html')).to_have_attribute('data-theme',theme)
    return sheet


def devices(page,lab):
    s = lab.snapshot(page)
    fields = ('calls','permissions','enumerations','otherDevices','badAudio','tracks','streams',
              'recorders','activeTracks','activeRecorders','activeTimers','pending','liveUrls')
    counts = {key:s[key] for key in fields}
    counts['media'] = page.evaluate('window.__layoutAudit.calls')
    assert not any(counts.values()), counts
    return counts


def scenario(lab, page, sheet, out, theme, width, height):
    size = f'{width}x{height}'
    row = dict(viewport=[width,height],theme=theme,passed=False,checks={},issues=[],screenshots=[])
    stage = 'entry'
    expect = lab.expect
    share = sheet.locator('[data-share-review]')
    share_button = sheet.locator('[data-cmd=share-check]')
    back = sheet.locator('[data-cmd=share-cancel]')
    preview = sheet.locator('.open-confirm')
    original = sheet.locator('.share-peek > summary')
    raw = sheet.locator('.share-originals')
    current = sheet.locator('[data-evidence-current]')
    history = sheet.locator('.share-histories')

    def screenshot(name):
        file = f'{theme}-{size}-{name}.png'
        page.screenshot(path=out/file, animations='disabled')
        row['screenshots'].append(file)

    def checkpoint(name, focus=''):
        nonlocal stage
        stage = name
        settled(page)
        info = sheet.evaluate(GEOMETRY, focus)
        assert info['theme'] == theme and info['viewport'] == [width,height]
        row['checks'][name] = info
        if info['problems']:
            row['issues'].append(dict(stage=name, problems=info['problems']))
        if name in SHOTS.get((theme,width),set()):
            screenshot(name)

    try:
        page.set_viewport_size(dict(width=width,height=height))
        page.reload(wait_until='domcontentloaded', timeout=45000)
        expect(sheet).to_be_visible(timeout=22000)
        page.evaluate('document.fonts.ready')
        page.evaluate("__mediaProbe.mode('off')")
        opening(sheet)
        expect(sheet.locator('[data-cmd=share-export]')).to_be_enabled()
        assert NOTE not in share.text_content()
        checkpoint('entry','share-cancel')
        # 不触发导出。只验证键盘焦点在两枚按钮之间移动。
        page.keyboard.press('Tab')
        row['tab'] = page.evaluate("document.activeElement.dataset.cmd??document.activeElement.localName")
        page.keyboard.press('Shift+Tab')
        row['shiftTab'] = page.evaluate("document.activeElement.dataset.cmd??document.activeElement.localName")
        if row['tab'] != 'share-export' or row['shiftTab'] != 'share-cancel':
            row['issues'].append(dict(stage='keyboard',tab=row['tab'],back=row['shiftTab']))

        stage = 'originals'
        original.click()
        expect(raw.locator('bdi')).to_have_count(4)
        assert raw.locator('bdi').all_text_contents() == ORIGINALS
        expect(raw.locator('li').last.locator('small')).to_contain_text('第 61 帧')
        if height > 520:
            raw.evaluate('e=>e.scrollIntoView({block:"center",behavior:"instant"})')
        checkpoint('originals')
        original.click()
        expect(raw).to_have_count(0)
        assert NOTE not in share.text_content()
        original.focus()
        page.keyboard.press('Enter')
        expect(raw.locator('bdi')).to_have_count(4)
        stage = 'escape'
        page.keyboard.press('Escape')
        expect(preview).to_be_visible()
        expect(share).to_have_count(0)
        expect(current).to_be_visible()
        expect(current.locator('bdi')).to_have_count(0)
        expect(current.locator('[data-evidence-group="body"]')).to_contain_text('新增说明')
        expect(current.locator('[data-evidence-group="body"]')).to_contain_text('估算（默认） → 估算')
        checkpoint('preview','share-check')

        stage = 'current-note'
        note = current.locator('details > summary')
        note.click()
        expect(current.locator('bdi')).to_have_text(NOTE)
        checkpoint('current-note')
        note.click()
        expect(current.locator('bdi')).to_have_count(0)

        stage = 'history'
        history.locator(':scope > summary').click()
        entry = history.locator('[data-history-reason=unmatched]')
        expect(entry).to_be_visible()
        expect(entry.locator('[data-revision]')).to_have_count(0)
        entry.locator(':scope > summary').click()
        expect(entry.locator('[data-revision]')).to_have_count(2)
        assert entry.locator('[data-revision]').evaluate_all('els=>els.map(e=>e.dataset.revision)') == ['0','60']
        for frame in [0,60]:
            expect(entry.locator(f'[data-revision="{frame}"] [data-evidence-group]')).to_have_count(4)
        expect(entry.locator('bdi')).to_have_count(0)
        last = entry.locator('[data-revision="60"]')
        expect(last.locator('h5')).to_contain_text('第 61 帧')
        last.locator('[data-evidence-group=body] summary').click()
        expect(last.locator('bdi')).to_have_text(NOTE)
        last.evaluate('e=>e.scrollIntoView({block:"center",behavior:"instant"})')
        checkpoint('history')
        entry.locator(':scope > summary').click()
        expect(entry.locator('[data-revision]')).to_have_count(0)
        expect(history.locator('bdi')).to_have_count(0)

        stage = 'recheck'
        share_button.click()
        expect(share).to_have_attribute('data-origin','sample')
        opening(sheet)
        checkpoint('recheck','share-cancel')
        back.click()
        expect(preview).to_be_visible()
        expect(sheet.locator('.share-diff bdi')).to_have_count(0)
        checkpoint('return-preview','share-check')

        stage = 'project'
        sheet.locator('footer .mac-plain').click()
        expect(preview).to_have_count(0)
        expect(sheet.locator('.project-actions')).to_be_visible()
        checkpoint('project','project-sample')
        share_button.click()
        expect(share).to_have_attribute('data-origin','current')
        expect(raw).to_have_count(0)
        assert NOTE not in share.text_content()
        checkpoint('current','share-cancel')
        page.keyboard.press('Escape')
        expect(sheet.locator('.project-actions')).to_be_visible()
        checkpoint('return-project','share-check')
        stage = 'sample-again'
        sheet.locator('[data-cmd=project-sample]').click()
        expect(preview).to_be_visible()
        checkpoint('sample-preview','dialog')
        if not sheet.locator('footer .mac-plain').evaluate('e=>document.activeElement===e'):
            row['issues'].append(dict(stage='sample-preview',focus='footer-back'))
        stage = 'sample-escape'
        page.keyboard.press('Escape')
        expect(sheet.locator('.project-actions')).to_be_visible()
        checkpoint('sample-escape','project-sample')
        sheet.locator('[data-cmd=project-sample]').click()
        expect(preview).to_be_visible()
        share_button.click()
        expect(share).to_have_attribute('data-origin','sample')
        opening(sheet)
        checkpoint('sample-again','share-cancel')

        # 连续三次取消应逐级返回，避免原生 dialog 在多次取消时越过预览或列表。
        stage = 'escape-to-preview'
        page.keyboard.press('Escape')
        expect(preview).to_be_visible(timeout=2000)
        checkpoint('escape-preview','share-check')
        stage = 'escape-to-list'
        page.keyboard.press('Escape')
        expect(sheet.locator('.project-actions')).to_be_visible(timeout=2000)
        checkpoint('escape-list','project-sample')
        stage = 'escape-close'
        page.keyboard.press('Escape')
        expect(sheet).to_be_hidden(timeout=2000)
        row['dismissed'] = True
        row['devices'] = devices(page,lab)
        row['passed'] = not row['issues']
    except Exception as e:
        row['failure'] = dict(stage=stage,kind=type(e).__name__,
          lines=[s.lineno for s in traceback.extract_tb(e.__traceback__) if Path(s.filename).name==Path(__file__).name])
        if not page.is_closed():
            screenshot('failure')
    return row


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('docs',type=local,help='含 relay/index.html 的本机静态网页目录')
    p.add_argument('output',type=local,help='网页目录以外新建的独立结果目录')
    p.add_argument('engine',choices=('edge','webkit'))
    args = p.parse_args()
    out,docs = args.output,args.docs
    entry = docs/'relay/index.html'
    if not __debug__ or not entry.is_file() or out.exists() or docs in out.parents:
        p.error('需启用断言，指定有效的本机网页与尚未创建的新结果目录')
    import media26 as lab
    out.mkdir(parents=True)
    result = dict(passed=False,engine=args.engine,platform=sys.platform,headless=True,
        entrySha256=sha256(entry.read_bytes()).hexdigest(),cases=[],faults=[],notes=[
            '每种主题用独立临时上下文，先核对合成示例。仅通过页面按钮切换主题，各尺寸重新从 #share 载入。',
            '正文允许纵向滚动。先检查返回焦点是否在可见区域，再逐一滚动复核控件边界和中心点命中。检查面板实色底与预览展开原文。',
            '无头桌面内核按 CSS 视口测量，不代表真机触控、系统字体放大或特定显示器的对比度。'])

    def save():
        (out/'results.json').write_text(json.dumps(result,ensure_ascii=False,indent=2,allow_nan=False)+'\n',encoding='utf8')

    with lab.browser_temp(out), lab.server(docs) as base, lab.sync_playwright() as pw:
        browser = lab.browser_for(pw,args.engine)
        result['version'] = browser.version
        url = base+'relay/#share'
        try:
            for theme in ['light','dark']:
                faults = result['faults']
                ctx = lab.session(browser,url,False,faults)
                ctx.add_init_script(script=PROTECT)
                try:
                    page = ctx.new_page()
                    page.set_default_timeout(8000)
                    page.on('pageerror',lambda e:faults.append('页面异常'))
                    page.on('download',lambda d:faults.append('意外下载'))
                    page.on('response',lambda r:faults.append('HTTP '+str(r.status)) if r.status>=400 else None)
                    page.on('console',lambda m:faults.append('控制台错误') if m.type=='error' else None)
                    sheet = setup(page,lab,url,theme)
                    for w,h in SIZES:
                        row = scenario(lab,page,sheet,out,theme,w,h)
                        result['cases'].append(row)
                        print(args.engine,theme,w,h,'通过' if row['passed'] else '需复核',
                              row.get('failure',row['issues'][:1]),flush=True)
                        save()
                        if row.get('failure',{}).get('kind')=='OpeningMismatch':
                            raise OpeningMismatch()
                except Exception as e:
                    result['failure'] = dict(theme=theme,kind=type(e).__name__,
                      lines=[s.lineno for s in traceback.extract_tb(e.__traceback__) if Path(s.filename).name==Path(__file__).name])
                    save()
                    break
                finally:
                    ctx.close()
        finally:
            browser.close()
    result['passed'] = not result['faults'] and not result.get('failure') and (
        len(result['cases'])==len(SIZES)*2 and all(row['passed'] for row in result['cases']))
    save()
    if not result['passed']:
        raise SystemExit(1)


if __name__=='__main__':
    main()
