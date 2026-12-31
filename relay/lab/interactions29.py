"""在回环静态站点上核对合成交互，只用全新临时浏览器上下文。
python -B -X utf8 relay/lab/interactions29.py docs 新结果目录 --version 0.29.0 --engine edge webkit cpu --rounds 1 --samples 5

每轮每种动效先单列首次操作，随后重复指定次数。只检查浏览器界面，禁止设备和外部请求。
"""
import argparse
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import sys
import traceback

sys.dont_write_bytecode = True

LIMIT = 8000
# 事件必须由 Playwright 在实际浏览器窗口派发。每项只允许一个在途请求。
PROBE = r"""(()=>{
  'use strict'
  const q=(s,p=document)=>p?.querySelector(s)
  const visible=n=>{
    if(!n?.isConnected)return false
    const r=n.getBoundingClientRect(), css=getComputedStyle(n)
    return r.width>0&&r.height>0&&r.right>0&&r.bottom>0&&r.left<innerWidth&&r.top<innerHeight
      &&css.visibility==='visible'&&Number(css.opacity)>0
  }
  const now=()=>performance.now()
  const round=n=>Number.isFinite(n)?Math.round(n*100)/100:null
  const tab=()=>q('.tab-host:not([hidden]) > .tab')
  const dialog=()=>q('dialog[open]')
  const search=()=>q('dialog.spotlight[open] [role=combobox]')
  const selected=()=>search()?.getAttribute('aria-activedescendant')
  const preset=()=>q('.workspace select[aria-label="观察视角"]')?.value
  const axes=()=>{
    const glyph=q('.workspace .axes')
    if(!visible(glyph))return null
    const points=Array.from(glyph.querySelectorAll('line'),
      n=>[parseFloat(n.getAttribute('x2')),parseFloat(n.getAttribute('y2'))]).flat()
    return points.length===6&&points.every(Number.isFinite)?points:null
  }
  // 只核对界面方向图标，忽略小于 0.01 个 SVG 单位的浮点波动。
  const changed=(a,b)=>a&&b&&a.some((v,i)=>Math.abs(v-b[i])>=.01)
  const atPreset=(points,target)=>{
    const [x,z,y]=[0,2,4].map(i=>Math.hypot(points[i],points[i+1]))
    return target==='侧视'?x<.2*Math.min(z,y):target==='正视'&&z<.2*Math.min(x,y)
  }
  const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches
  const animations=typeof Element.prototype.getAnimations==='function'
  const fields={home:'.workspace', devices:'.device-page .telemetry-session',
    mapping:'.mapping', playback:'.replay .trace-launch', library:'.lib-layout .lib-parts'}

  // 只保留目标画布最近一次提交的序号。复用画布时必须看到本次操作之后的新调用。
  let sequence=0
  const canvases=new WeakMap(), get=HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext=function(kind,...args){
    const ctx=get.call(this,kind,...args)
    if(!ctx||canvases.has(this)||!['2d','webgl2'].includes(kind))return ctx
    const seen={kind,last:0}
    canvases.set(this,seen)
    const keys=kind==='2d'?['drawImage','putImageData']:
      ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced']
    for(const key of keys){
      const draw=ctx[key]
      if(draw)ctx[key]=function(...p){
        const result=draw.apply(this,p)
        seen.last=++sequence
        return result
      }
    }
    return ctx
  }
  const canvas=(scope,library=false)=>{
    const el=q(library?'.lib-canvas canvas':'.viewport canvas',scope)
    if(!visible(el)||!el.width||!el.height||el.closest('[data-preparing]'))return null
    return canvases.get(el)
  }
  function initial(){
    const root=tab(), c=canvas(root)
    if(!c?.last||!visible(q('.tool-spot'))||!visible(q('.workspace',root))||dialog())return false
    const mode=q('.viewport',root).dataset.mode
    return {mode,context:c.kind,reduced:reduced(),animations,version:q('.status .version')?.textContent,
      meta:q('meta[name=relay-version]')?.content,dpr:devicePixelRatio,viewport:[innerWidth,innerHeight],
      visible:document.visibilityState==='visible',focused:document.hasFocus()}
  }

  const api={initial,result:null,arm}
  window.__interactionProbe=api
  let active=null
  function arm(plan){
    if(active)throw Error('前次操作尚未结束')
    api.result=null
    const before={selected:selected(),preset:preset(),axes:plan.kind==='view'?axes():null,
      theme:document.documentElement.dataset.theme}
    const action={plan,before,moved:0,animated:0,lastAxes:before.axes}
    active=action
    action.timer=setTimeout(()=>finish(action,'no-input'),plan.limit)
  }
  function finish(a,failure){
    if(a!==active)return
    clearTimeout(a.timer)
    cancelAnimationFrame(a.frame)
    active=null
    const elapsed=t=>Number.isFinite(t)?round(t-a.start):null
    api.result={ok:!failure,failure:failure||null,trusted:a.trusted??null,
      dispatchMs:round(a.dispatch),readyMs:elapsed(a.ready),feedbackMs:elapsed(a.feedback),
      eventFeedbackMs:round(a.dispatch+a.feedback-a.start),
      canvasMs:elapsed(a.draw),endMs:elapsed(a.end),settledMs:elapsed(a.settled),
      renderer:a.renderer||null,animated:animations?a.animated>0:null,axesSteps:a.moved||null}
  }
  function capture(e){
    const a=active
    if(!a||a.start!==undefined)return
    const received=now(), p=a.plan
    if(p.selector){
      if(e.type!=='click'||!e.target?.closest?.(p.selector))return
    }else if(e.type!=='keydown'||e.code!==p.code||e.repeat||
      (p.code==='KeyK'&&!e.ctrlKey&&!e.metaKey))return
    a.start=received
    a.trusted=e.isTrusted
    if(!a.trusted)return finish(a,'untrusted')
    const delay=a.start-e.timeStamp
    if(e.timeStamp>0&&delay>=0&&delay<p.limit)a.dispatch=delay
    a.baseline=sequence
    clearTimeout(a.timer)
    a.timer=setTimeout(()=>finish(a,'timeout'),p.limit)
    a.frame=requestAnimationFrame(()=>tick(a))
  }
  window.addEventListener('click',capture,true)
  window.addEventListener('keydown',capture,true)

  function observedDraw(a,root,t){
    const library=a.plan.target==='library'
    if(library&&visible(q('.lib-fallback',root))){
      a.renderer='parameters-only'
      return true
    }
    const c=canvas(root,library)
    if(!c||c.last<=a.baseline)return false
    a.renderer=c.kind
    a.draw??=t
    return true
  }
  // 每帧只读当前步骤需要的状态，绝不把任意背景重绘当作操作兑现。
  function status(a,t){
    const p=a.plan, modal=dialog(), bar=search(), root=tab()
    switch(p.kind){
      case 'search':
        a.motion=modal
        return visible(modal)&&visible(bar)&&document.activeElement===bar&&!!selected()
      case 'option':
        return !!a.before.selected&&selected()!==a.before.selected&&document.activeElement===bar&&
          visible(q('.spot-result [aria-selected=true]'))&&q('.spot-result [aria-selected=true]').id===selected()
      case 'dismiss': return !modal&&!bar&&visible(q('.tool-spot'))
      case 'theme':
        return a.before.theme!==p.target&&document.documentElement.dataset.theme===p.target&&
          q('.application')?.dataset.theme===p.target
      case 'gesture':
        a.motion=modal
        return visible(modal)&&visible(q('.gesture-views button',modal))
      case 'diagnostics':
        a.motion=modal
        return visible(modal)&&visible(q('.io-diagnostics .dg-stats dd'))&&
          q('.io-diagnostics .dg-stats dd').textContent.trim()==='195'&&
          modal.querySelectorAll('.dg-history button').length===5
      case 'close-diagnostics': return !modal&&visible(q('.telemetry-session .diagnose-launch'))
      case 'page':
        a.motion=root
        if(modal||!q(p.selector)?.hasAttribute('aria-current')||!visible(q(fields[p.target],root)))return false
        if(p.target==='library'&&q('.lib-busy,.lib-alert',root))return false
        return !['home','playback','library'].includes(p.target)||observedDraw(a,root,t)
      case 'view': {
        if(modal||a.before.preset===p.target||preset()!==p.target||!observedDraw(a,root,t))return false
        const current=axes()
        if(!changed(current,a.before.axes))return false
        if(changed(current,a.lastAxes)){
          a.lastAxes=current
          a.moved++
          a.end=t
          a.settled=undefined
          a.unchanged=0
        }else{
          a.settled??=t
          a.unchanged++
        }
        return true
      }
      default:throw Error('未知步骤')
    }
  }
  function tick(a){
    if(active!==a)return
    try{
      const t=now(),p=a.plan
      if(t-a.start>p.limit)return finish(a,'timeout')
      if(document.visibilityState!=='visible'||!document.hasFocus())return finish(a,'inactive')
      const ready=status(a,t)
      const running=animations&&a.motion?.getAnimations().some(anim=>
        (anim.pending||anim.playState==='running')&&anim.effect?.getComputedTiming().endTime>0)
      if(running)a.animated++
      if(ready){
        a.ready??=t
        if(a.ready!==t)a.feedback??=t
        if(p.kind==='view'){
          // 回看最后一次方向指示变化后的第一个回调。额外观察期不计入耗时。
          if(a.unchanged>=3&&t-a.end>=90&&atPreset(a.lastAxes,p.target))return finish(a)
        }else if(a.motion&&!animations){
          if(a.feedback!==undefined)return finish(a)
        }else if(!running&&(!a.motion||Number(getComputedStyle(a.motion).opacity)>=.999)){
          if(a.end===undefined)a.end=t
          else{
            a.settled=t
            return finish(a)
          }
        }else a.end=undefined
      }else if(a.ready!==undefined)return finish(a,'state-lost')
      a.frame=requestAnimationFrame(()=>tick(a))
    }catch{return finish(a,'probe-error')}
  }
})()"""


def actions():
    def button(name, kind, selector, target=None):
        return dict(name=name, kind=kind, selector=selector, target=target)
    def key(name, kind, code):
        return dict(name=name, kind=kind, code=code)
    def nav(i, target):
        return button('page.'+target, 'page', f'.topbar nav button:nth-child({i})', target)

    yield key('keyboard.search', 'search', 'KeyK')
    yield key('keyboard.next', 'option', 'ArrowDown')
    yield key('keyboard.escape', 'dismiss', 'Escape')
    yield button('click.search', 'search', '.tool-spot')
    yield button('click.dismiss', 'dismiss', '.spot-esc')
    for theme in ['dark','light']:
        yield button('click.'+theme, 'theme', '.tool-dark', theme)
    yield nav(2, 'devices')
    yield button('panel.diagnostics', 'diagnostics', '.telemetry-session .diagnose-launch')
    yield button('panel.return', 'close-diagnostics', '.io-diagnostics button[aria-label="关闭采集诊断"]')
    yield nav(3, 'mapping')
    yield nav(4, 'playback')
    yield nav(5, 'library')
    yield nav(1, 'home')
    for name, target in [('side','侧视'),('front','正视')]:
        yield button('panel.view.'+name, 'gesture', '.workspace button[aria-label="手势设置"]')
        yield button('view.'+name, 'view', f'.gesture-views button[title="切换到{target}"]', target)


def distribution(data):
    values = sorted(v for v in data if v is not None and math.isfinite(v))
    n = len(values)
    def rank(p):
        return values[math.ceil(n*p)-1] if n else None
    return dict(n=n,p50=rank(.5),p95=rank(.95),max=rank(1))


def summarize(rows):
    result = {}
    for name in dict.fromkeys(x['name'] for x in rows):
        selected = [x for x in rows if x['name']==name]
        valid = [x for x in selected if x['ok']]
        samples = {}
        for metric in ['dispatchMs','readyMs','feedbackMs','eventFeedbackMs','canvasMs','endMs','settledMs']:
            samples[metric] = distribution(x.get(metric) for x in valid)
        result[name] = dict(attempts=len(selected),failed=len(selected)-len(valid),
            observedMotion=sum(bool(x.get('animated') or (x.get('axesSteps') or 0)>1) for x in valid),
            renderers=sorted(set(x['renderer'] for x in valid if x.get('renderer'))), **samples)
    return result


def measure(page, step):
    page.evaluate('p=>__interactionProbe.arm(p)', dict(step,limit=LIMIT))
    if 'selector' in step:
        page.locator(step['selector']).click(timeout=LIMIT)
    else:
        page.keyboard.press('Control+k' if step['code']=='KeyK' else step['code'])
    result = page.wait_for_function('()=>__interactionProbe.result', timeout=LIMIT+1500, polling=40)
    try:
        return result.json_value()
    finally:
        result.dispose()


class SetupError(ValueError):
    pass


def check(lab, browser, url, engine, motion, opt, row):
    faults = row['faults']
    ctx = lab.session(browser,url,False,faults)
    ctx.add_init_script(script=PROBE)
    try:
        page = ctx.new_page()
        page.set_viewport_size(dict(width=1440,height=900))
        page.emulate_media(reduced_motion=motion,color_scheme='light')
        page.set_default_timeout(LIMIT)
        page.on('pageerror', lambda _: faults.append('页面异常'))
        page.on('crash', lambda _: faults.append('页面退出'))
        page.on('download', lambda _: faults.append('意外下载'))
        page.on('response', lambda r: faults.append('HTTP '+str(r.status)) if r.status>=400 else None)
        page.goto(url,wait_until='domcontentloaded',timeout=45000)
        page.evaluate("__mediaProbe.mode('off')")
        lab.expect(page.locator('.status .version')).to_have_text('v'+opt.version,timeout=25000)
        page.evaluate('document.fonts.ready')
        first = page.wait_for_function('()=>__interactionProbe.initial()',timeout=25000)
        try:
            info = row['page'] = first.json_value()
        finally:
            first.dispose()
        if info['meta']!=opt.version or info['reduced']!=(motion=='reduce'):
            raise SetupError('版本或动效设置不一致')
        if not info['visible'] or not info['focused']:
            raise SetupError('测试页不在前台')
        if info['context']!={'webgl':'webgl2','cpu':'2d'}.get(info['mode']):
            raise SetupError('画布路径与页面模式不符')
        if engine=='cpu' and info['mode']!='cpu':
            raise SetupError('未进入软件绘制')
        if page.evaluate('document.documentElement.dataset.theme')!='light':
            raise SetupError('临时页面初始主题不符')
        for i in range(opt.samples+1):
            rows = row['first'] if not i else row['repeats']
            for step in actions():
                item = dict(name=step['name'],iteration=i,ok=False)
                rows.append(item)
                item.update(measure(page, step))
                if not item['ok'] or faults:
                    return
                if motion=='reduce' and (item['animated'] or (item['axesSteps'] or 0)>1):
                    row['residualMotion'].append(item['name'])
            print(engine,motion,row['round'],'首次' if i==0 else f'复测 {i}',info['version'],info['mode'],flush=True)
        state = lab.snapshot(page)
        lab.assert_clean(state)
        row['devices'] = {k:state[k] for k in ('calls','enumerations','permissions','otherDevices','tracks','streams','recorders')}
        if any(row['devices'].values()):
            faults.append('意外设备调用')
        row['complete'] = True
    finally:
        ctx.close()


def local(value):
    s = value.replace('\\','/')
    if s.startswith('//') or (not re.match(r'^[A-Za-z]:/',s) and re.match(r'^[A-Za-z][A-Za-z0-9+.-]*:',s)):
        raise argparse.ArgumentTypeError('只接受本机目录')
    path = Path(value).resolve()
    if str(path).replace('\\','/').startswith('//'):
        raise argparse.ArgumentTypeError('只接受本机目录')
    return path


def build(root):
    # 不写入源页面。每轮前后验证同一份本机构建，报告不包含绝对路径。
    digest = sha256()
    for path in sorted(root.rglob('*')):
        if path.is_file():
            digest.update(path.relative_to(root).as_posix().encode('utf8')+b'\0')
            digest.update(sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def main():
    p = argparse.ArgumentParser(description=__doc__,formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('docs',type=local,help='包含 relay/index.html 的本地静态网页根目录')
    p.add_argument('output',type=local,help='网页目录外的新结果目录')
    p.add_argument('--version',required=True,help='预期页面版本，例如 0.29.0')
    p.add_argument('--engine',nargs='+',choices=['edge','webkit','cpu'],default=['edge'])
    p.add_argument('--rounds',type=int,default=1,help='独立浏览器进程轮数')
    p.add_argument('--samples',type=int,default=5,help='每种动效的复测次数，另列首次')
    p.add_argument('--motion',choices=['both','normal','reduce'],default='both')
    opt = p.parse_args()
    out, docs = opt.output, opt.docs
    root = docs/'relay'
    entry = root/'index.html'
    if not entry.is_file() or out.exists() or docs in out.parents or out.is_symlink():
        p.error('须指定有效网页目录及其外部的新结果目录')
    if not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+',opt.version) or not 1<=opt.rounds<=20 or not 1<=opt.samples<=100:
        p.error('请核对版本号、轮数（1 到 20）与每轮复测次数（1 到 100）')
    import media26 as lab
    out.mkdir(parents=True)
    report = dict(format='relay-interactions-29',passed=False,expectedVersion=opt.version,
        entrySha256=sha256(entry.read_bytes()).hexdigest(),buildSha256=build(root),
        platform=sys.platform,headless=True,limitMs=LIMIT,rounds=opt.rounds,samples=opt.samples,
        runs=[],notes=[
            '仅本机合成页面，临时上下文。按引擎、进程轮次、动效分开。每轮先单列首次操作，分位仅含其后复测的成功样本。小样本 P95 往往就是最大值。',
            '起点为页面捕获可信 keydown 或 click，排除工具往返、鼠标落下至抬起、物理设备。dispatchMs 单列同时间域事件时间戳至捕获的近似值，eventFeedbackMs 将它加到 feedbackMs，不可用时两项留空。',
            'readyMs 为动画回调首次观察到预期状态。feedbackMs 再等一个有效回调，表示一次绘制机会。endMs 为目标面板或页面自身动画结束且内容就绪的首次观察，settledMs 再等一帧。普通操作仅核对状态。均非真实屏幕显示时间。',
            '视角必须同时确认选项、目标画布新绘制、方向指示变化及终点符合预设。只计方向指示至少 0.01 个 SVG 单位的变化，以最后一次变化为结束，至少再核对三帧且 90 ms 不再变化，观察期不计入 endMs。',
            'canvasMs 只在目标画布观察到新绘制调用时记入。webgl2 不推定硬件加速，2d 为工作台软件绘制，parameters-only 仅代表模型库参数可见。无动画查询接口时不填转场终点。',
            '每项保留超时或失败，当前会话在首个失败停止，未执行项不计零。浏览器探针会产生开销，回环站点仅供交互测试，不比较缓存或真实网络。'])
    def save():
        (out/'results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2,allow_nan=False)+'\n',encoding='utf8')

    modes = ['no-preference','reduce'] if opt.motion=='both' else ['reduce' if opt.motion=='reduce' else 'no-preference']
    with lab.browser_temp(out),lab.server(docs) as base,lab.sync_playwright() as pw:
        for engine in opt.engine:
            for n in range(1,opt.rounds+1):
                browser = lab.browser_for(pw,engine)
                try:
                    for mode in modes:
                        run = dict(engine=engine,browser=browser.version,round=n,motion=mode,first=[],repeats=[],
                                   faults=[],residualMotion=[],complete=False,passed=False)
                        report['runs'].append(run)
                        try:
                            if build(root)!=report['buildSha256']:
                                raise SetupError('网页目录已改变')
                            check(lab,browser,base+'relay/',engine,mode,opt,run)
                            if build(root)!=report['buildSha256']:
                                raise SetupError('网页目录已改变')
                        except Exception as exc:
                            run['failure'] = dict(kind=type(exc).__name__,why=str(exc) if isinstance(exc,SetupError) else None,
                                lines=[x.lineno for x in traceback.extract_tb(exc.__traceback__) if x.filename==__file__])
                        run['summary'] = summarize(run['repeats'])
                        run['passed'] = run['complete'] and not (run['faults'] or run.get('failure') or run['residualMotion'])
                        if not run['passed']:
                            last = (run['repeats'] or run['first'] or [{}])[-1]
                            print(engine,mode,'需复核',last.get('name'),last.get('failure'),run.get('failure'),
                                run['faults'][:2],run['residualMotion'][:2],flush=True)
                        save()
                finally:
                    browser.close()
    report['passed'] = bool(report['runs']) and all(run['passed'] for run in report['runs'])
    save()
    if not report['passed']:
        raise SystemExit(1)


if __name__=='__main__':
    main()
