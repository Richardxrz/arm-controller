"""由 extension_readings.py 调用。在浏览器内核对本页创建的临时 Worker 脚本地址。"""

import traceback
from pathlib import Path

# 只有本页内存地址通过此探针，不打印地址、代码或文件名。对照先验证可读及已撤销两种情况。
# Worker.terminate 与取消点击事件内分别发起读请求，记录此时页面是否已经调用 revokeObjectURL。
URL_WATCH = r"""()=>{
  const tracker=window.__workerCheck={entries:[],mode:'ordinary',hold:false,cancelled:false}
  const create=URL.createObjectURL.bind(URL), revoke=URL.revokeObjectURL.bind(URL)
  const readable=async url=>{
    if(!url.startsWith('blob:'+location.origin+'/'))throw Error('仅检查本页创建的 Blob')
    try{
      const response=await fetch(url,{redirect:'error',credentials:'omit',referrerPolicy:'no-referrer'})
      return response.ok
    }catch{return false}
  }
  URL.createObjectURL=blob=>{
    const url=create(blob)
    if(/^(text|application)\/javascript\b/.test(blob.type)){
      if(!url.startsWith('blob:'+location.origin+'/'))throw Error('预期本页内存地址')
      tracker.entries.push({url,mode:tracker.mode,bytes:blob.size,revoked:false})
    }
    return url
  }
  URL.revokeObjectURL=url=>{
    revoke(url)
    const entry=tracker.entries.find(e=>e.url===url)
    if(entry)entry.revoked=true
  }
  const native=window.Worker,post=native.prototype.postMessage,terminate=native.prototype.terminate
  const add=native.prototype.addEventListener,remove=native.prototype.removeEventListener
  const held=new WeakMap(),owners=new WeakMap()
  window.Worker=new Proxy(native,{construct(target,args){
    const entry=tracker.entries.find(e=>e.url===args[0])
    if(entry&&tracker.mode==='blocked')throw new DOMException('synthetic','SecurityError')
    const worker=Reflect.construct(target,args)
    if(entry)owners.set(worker,entry)
    return worker
  }})
  native.prototype.terminate=function(){
    const entry=owners.get(this)
    const result=terminate.call(this)
    if(entry){
      entry.revokedAtTermination=entry.revoked
      entry.atTermination=readable(entry.url)
    }
    return result
  }
  // 可信点击会在事件冒泡至 document 以前把按钮切回非取消态，先在捕获阶段辨认同一事件。
  const cancels=new WeakSet()
  document.addEventListener('click',event=>{
    if(event.target.closest?.('[data-cmd="extension-data-cancel"]'))cancels.add(event)
  },true)
  document.addEventListener('click',event=>{
    if(!cancels.has(event))return
    const entry=tracker.entries.at(-1)
    if(!entry)return
    entry.revokedAtClick=entry.revoked
    entry.atClick=readable(entry.url)
  })
  // 延迟第一次 message 回调，取消后再交付一次已在队列中的通知。
  native.prototype.addEventListener=function(type,fn,...opts){
    if(type==='message'&&tracker.mode==='hold'&&!held.has(this)&&owners.has(this)){
      const wrap=event=>{
        tracker.hold=true
        tracker.release=()=>{
          tracker.hold=false
          tracker.release=null
          fn.call(this,event)
        }
      }
      held.set(this,{fn,wrap})
      return add.call(this,type,wrap,...opts)
    }
    return add.call(this,type,fn,...opts)
  }
  native.prototype.removeEventListener=function(type,fn,...opts){
    const saved=held.get(this)
    return remove.call(this,type,type==='message'&&saved?.fn===fn?saved.wrap:fn,...opts)
  }
  native.prototype.postMessage=function(message,...args){
    const entry=owners.get(this)
    const result=post.call(this,message,...args)
    if(entry&&tracker.mode.startsWith('early-')){
      const start=performance.now()
      setTimeout(()=>{
        const button=document.querySelector('[data-cmd="extension-data-cancel"]')
        if(button){
          entry.elapsedMs=Math.round(100*(performance.now()-start))/100
          button.click()
          tracker.cancelled=true
        }
        tracker.earlyDone=true
      },tracker.delay)
    }
    return result
  }
  tracker.check=async()=>{
    const sample=create(new Blob(['control']))
    const live=await readable(sample)
    revoke(sample)
    const revoked=await readable(sample)
    const entries=[]
    for(const e of tracker.entries){
      const remains=await readable(e.url)
      entries.push({mode:e.mode,bytes:e.bytes,elapsedMs:e.elapsedMs,revoked:e.revoked,
        revokedAtTermination:e.revokedAtTermination,readableAtTermination:await e.atTermination,
        revokedAtClick:e.revokedAtClick,readableAtClick:await e.atClick,remains})
      if(remains)revoke(e.url)
    }
    return {live,revoked,entries}
  }
}"""


def check(lab, browser, engine, base, out, paths, isolate, watch, token, panel):
    faults = []
    url = base + 'relay/#extensions'
    ctx = lab.session(browser, url, False, faults)
    ctx.add_init_script(script=isolate)
    page = ctx.new_page()
    page.set_default_timeout(15000)
    page.on('pageerror', lambda e:faults.append('页面异常'))
    page.on('download', lambda d:faults.append('意外下载'))
    sheet = page.locator(panel)
    board = sheet.locator('[data-ex-source]')
    picker = board.locator('[data-cmd=extension-data-file]')
    cancel = board.locator('[data-cmd=extension-data-cancel]')
    report = dict(version=browser.version, passed=False, faults=faults)
    stage = 'start'
    try:
        page.goto(url,wait_until='domcontentloaded', timeout=45000)
        lab.expect(sheet).to_be_visible(timeout=25000)
        lab.expect(board).to_have_attribute('data-ex-source','demo')
        page.evaluate('document.fonts.ready')
        page.evaluate(watch,token)
        page.evaluate(URL_WATCH)
        stage = 'wave'
        expected = [dict(value=v,unit=u,channel=i+1,count=100000,segments=3)
                    for i,(v,u) in enumerate([('22.5','°C'),('55','%'),('400','lx')])]
        page.evaluate('e=>__reads.arm(e)',expected)
        picker.set_input_files(paths['wave'])
        page.wait_for_function('__reads.result!==null',timeout=45000)
        result = page.evaluate('__reads.result')
        assert result['valid'] and result['distinctPaths'] == 3
        report['wave'] = result
        if out:
            page.screenshot(path=out/(engine+'-wave.png'),animations='disabled')
        before = page.evaluate('__reads.snapshot()')
        stage = 'queued-worker-message'
        page.evaluate("__workerCheck.mode='hold'")
        picker.set_input_files(paths['late'])
        page.wait_for_function('__workerCheck.hold')
        cancel.click()
        lab.expect(cancel).to_have_count(0)
        page.evaluate('__workerCheck.release()')
        page.evaluate('()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))')
        assert page.evaluate('__reads.snapshot()') == before
        lab.expect(board.locator('[role=alert]')).to_have_count(0)
        report['heldMessagePreserved'] = True
        stage = 'early-cancel'
        for delay in [0,0,0,1,4,16,32]:
            page.evaluate("""delay=>Object.assign(__workerCheck,{
              mode:'early-'+delay,delay,cancelled:false,earlyDone:false
            })&&true""", delay)
            picker.set_input_files(paths['one'])
            page.wait_for_function('__workerCheck.earlyDone')
            lab.expect(cancel).to_have_count(0)
            page.evaluate('()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))')
            assert page.evaluate('__workerCheck.cancelled') and page.evaluate('__reads.snapshot()') == before
        report['earlyPreserved'] = True
        stage = 'bad-input'
        page.evaluate("__workerCheck.mode='invalid'")
        picker.set_input_files(paths['bad-utf8'])
        lab.expect(board.locator('[role=alert]')).to_be_visible()
        assert page.evaluate('__reads.snapshot()') == before
        stage = 'constructor-fallback'
        page.evaluate("__workerCheck.mode='blocked'")
        picker.set_input_files(paths['late'])
        lab.expect(board.locator('[data-ex-value="0"]')).to_have_text('37')
        lab.expect(board.locator('[role=alert]')).to_have_count(0)
        report['constructorFallback'] = True
        stage = 'check-urls'
        report['audit'] = audit = page.evaluate('__reads.summary()')
        assert not any(audit[k] for k in ('exposed','bad','held','media')), audit
        assert audit['workers']==audit['stopped']==10
        report['pageCounters'] = lab.snapshot(page)
        assert not any(report['pageCounters'][k] for k in (
            'calls','enumerations','otherDevices','permissions','tracks','streams','recorders'))
        report['memory'] = memory = page.evaluate('__workerCheck.check()')
        assert memory['live'] and not memory['revoked'] and len(memory['entries']) == 11
        cancelled = [e for e in memory['entries'] if e['mode']=='hold' or e['mode'].startswith('early-')]
        launched = [e for e in memory['entries'] if e['mode']!='blocked']
        assert not faults
        assert len(cancelled) == 8 and len(launched) == 10
        assert all(e.get('revokedAtClick') and e.get('readableAtClick') is False for e in cancelled)
        assert all(e.get('revokedAtTermination') and e.get('readableAtTermination') is False for e in launched)
        assert all(e['revoked'] and not e['remains'] for e in memory['entries'])
        assert not report['pageCounters']['liveUrls']
        report['passed'] = True
    except Exception as e:
        report['failure'] = dict(stage=stage, kind=type(e).__name__,
            lines=[s.lineno for s in traceback.extract_tb(e.__traceback__) if Path(s.filename).name==Path(__file__).name])
    finally:
        ctx.close()
    return report
