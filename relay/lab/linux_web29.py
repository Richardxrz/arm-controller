"""Ubuntu 22.04 / 24.04 网页与离线入口烟测。只依赖 Python 3.10+、Node 22+ 内置 WebSocket 和本机 Chrome/Chromium。
python3 relay/lab/linux_web29.py docs relay/project/app/dist/index.html --version 0.29.0 --report smoke.json
可用 --browser 指定已安装的浏览器。请以普通用户执行，浏览器保留默认沙箱。
"""
import argparse
from contextlib import contextmanager
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
import tempfile
from threading import Thread
import time
from urllib.parse import unquote, urlsplit

PREFIX = '/arm-controller/relay/'


@contextmanager
def site(root):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def handle(self):
            try:
                super().handle()
            except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):
                pass

        def do_CONNECT(self):
            # 浏览器进程的后台连接也只能到这里，绝不转发。
            self.send_response(403)
            self.send_header('Content-Length','0')
            self.end_headers()

        def do_GET(self):
            url = urlsplit(self.path)
            if url.netloc or url.scheme or not url.path.startswith(PREFIX):
                return self.send_error(403)
            path = (root/(unquote(url.path[len(PREFIX):]) or 'index.html')).resolve()
            if not path.is_relative_to(root) or not path.is_file():
                return self.send_error(404)
            mime = {'.js':'text/javascript', '.css':'text/css', '.woff2':'font/woff2'}.get(path.suffix)
            self.send_response(200)
            self.send_header('Content-Type',mime or mimetypes.guess_type(path.name)[0] or 'application/octet-stream')
            self.send_header('Content-Length',str(path.stat().st_size))
            self.end_headers()
            with path.open('rb') as body:
                shutil.copyfileobj(body,self.wfile)

    with ThreadingHTTPServer(('127.0.0.1',0),Handler) as http:
        thread = Thread(target=http.serve_forever, daemon=True)
        thread.start()
        try:
            yield 'http://127.0.0.1:'+str(http.server_port)
        finally:
            http.shutdown()
            thread.join()


# 浏览器只在回环端口接受当前临时配置的 CDP 会话。所有脚本均来自本文件。
DRIVER = r"""
import {once} from 'node:events'
const [endpoint,base,version,mode]=process.argv.slice(2)
const offline=mode==='offline', root=new URL(base)
const result={mode,passed:false,requests:0,external:0,errors:0}
const ws=new WebSocket(endpoint)
const pending=new Map(), rejected=new Set()
function rejectRequest(key){
  rejected.add(key)
  result.external=rejected.size
}
let id=0, stage='CDP', sessionId
function send(method,params={},session=sessionId){
  return new Promise((resolve,reject)=>{
    const n=++id
    pending.set(n,{resolve,reject})
    ws.send(JSON.stringify({id:n,sessionId:session||undefined,method,params}))
  })
}
function allowed(value){
  const u=new URL(value)
  u.hash=''
  if(u.protocol==='data:'||u.href==='about:blank')return true
  if(u.protocol==='blob:')return u.origin===root.origin
  if(offline)return u.href===root.href
  return u.origin===root.origin&&u.pathname.startsWith(root.pathname)
}
ws.addEventListener('close',()=>{for(const task of pending.values())task.reject(Error('CDP'))})
ws.addEventListener('message',e=>{
  const m=JSON.parse(e.data)
  if(m.id){
    const task=pending.get(m.id)
    pending.delete(m.id)
    if(m.error)task.reject(Error(m.error.code))
    else task.resolve(m.result)
    return
  }
  if(!sessionId||m.sessionId!==sessionId)return
  const p=m.params
  if(m.method==='Fetch.requestPaused'){
    const permit=allowed(p.request.url)&&p.request.method==='GET'
    if(!permit)rejectRequest(p.networkId||p.requestId)
    const args={requestId:p.requestId}
    if(!permit)args.errorReason='BlockedByClient'
    send(permit?'Fetch.continueRequest':'Fetch.failRequest',args).catch(()=>result.errors++)
  }else if(m.method==='Network.requestWillBeSent'){
    result.requests++
    if(!allowed(p.request.url))rejectRequest(p.requestId)
  }else if(m.method==='Runtime.exceptionThrown'||
    (m.method==='Runtime.consoleAPICalled'&&['error','assert'].includes(p.type))||
    (m.method==='Network.responseReceived'&&p.response.status>=400)||
    (m.method==='Network.loadingFailed'&&!p.canceled)||m.method==='Inspector.targetCrashed'){
    result.errors++
  }
})

// 在加载应用之前封住设备入口。离线场景额外模拟个人布局存储不可用。
function protect(offline){
  const audit=window.__linuxSmoke={devices:0,storageDenied:0,draws:new WeakMap(),sequence:0}
  const blocked=()=>{audit.devices++;throw Error('禁止外设')}
  for(const key of ['serial','hid','usb','bluetooth','mediaDevices','permissions','geolocation',
      'requestMIDIAccess','getUserMedia','webkitGetUserMedia','webkitGetGamepads','getGamepads','serviceWorker']){
    const value=key==='getGamepads'?()=>{audit.devices++;return []}:undefined
    Object.defineProperty(navigator,key,{value})
    if(Object.getOwnPropertyDescriptor(Navigator.prototype,key)?.configurable)
      Object.defineProperty(Navigator.prototype,key,{value})
  }
  for(const key of ['RTCPeerConnection','webkitRTCPeerConnection','WebSocket','WebTransport',
      'EventSource','Audio','AudioContext','webkitAudioContext'])Object.defineProperty(window,key,{value:undefined})
  HTMLMediaElement.prototype.play=blocked
  HTMLCanvasElement.prototype.captureStream=blocked
  if(offline){
    const open=IDBFactory.prototype.open
    IDBFactory.prototype.open=function(name,...args){
      if(name==='relay.personal-layouts.v1'){
        audit.storageDenied++
        throw new DOMException('临时布局','SecurityError')
      }
      return open.call(this,name,...args)
    }
  }
  for(const [proto,keys] of [[CanvasRenderingContext2D.prototype,['drawImage','putImageData']],
      [window.WebGL2RenderingContext?.prototype,['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced']]]){
    for(const key of keys){
      const draw=proto?.[key]
      if(draw)proto[key]=function(...args){
        const ret=draw.apply(this,args)
        audit.draws.set(this.canvas,++audit.sequence)
        return ret
      }
    }
  }
}

async function smoke(version,offline){
  const audit=window.__linuxSmoke, q=s=>document.querySelector(s)
  const text=s=>q(s)?.textContent.trim()
  const visible=n=>n?.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0&&
    getComputedStyle(n).visibility==='visible'
  const button=(s,title)=>Array.from(document.querySelectorAll(s)).find(b=>b.textContent.trim()===title)
  const frame=()=>new Promise(r=>requestAnimationFrame(r))
  const details={}
  let step='初始化'
  async function wait(name,fn){
    step=name
    const start=performance.now()
    while(!fn()){
      if(performance.now()-start>15000)throw Error()
      await new Promise(r=>setTimeout(r,35))
    }
  }
  function check(name,ok){
    step=name
    if(!ok)throw Error()
  }
  function click(el){
    if(!visible(el)||el.disabled)throw Error()
    el.click()
  }
  const main=()=>q('.work-layout')?.dataset.layout
  const paint=(scope,since)=>{
    const c=q(scope+' canvas')
    return visible(c)&&c.width>0&&c.height>0&&audit.draws.get(c)>since
  }
  const active=()=>localStorage.getItem('relay.workspace.layout.v1')
  try{
    await wait('工作台入口',()=>audit&&visible(q('.status .version'))&&visible(q('dialog.layout-editor[open]')))
    details.version=text('.status .version')
    check('版本',details.version==='v'+version&&q('meta[name=relay-version]')?.content===version)
    const names=['工作台','设备中心','输入映射','数据回放','模型库']
    const nav='nav[aria-label="主导航"] button'
    check('中文导航',document.documentElement.lang==='zh-CN'&&
      names.every((label,i)=>document.querySelectorAll(nav)[i]?.textContent.trim()===label))
    await wait('布局列表',()=>q('[data-cmd=personal-add]:enabled'))
    const saved=active(), label='离线检查甲'
    details.storage=q('.personal-layouts').dataset.mode
    check('初始布局',main()==='daily'&&!q('.personal-row')&&text('.personal-title h3').includes('个人布局'))
    check('存储路径',offline?details.storage==='temporary'&&audit.storageDenied>0:details.storage==='saved')
    click(button('.layout-presets button','输入调试'))
    await wait('输入布局',()=>main()==='input')
    click(q('[data-cmd=personal-add]'))
    await wait('布局表单',()=>q('.personal-form input')===document.activeElement)
    const input=q('.personal-form input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,label)
    input.dispatchEvent(new Event('input',{bubbles:true}))
    await frame()
    click(q('[data-cmd=personal-save]'))
    await wait('保存个人布局',()=>text('.personal-preview bdi')===label)
    click(button('.layout-presets button','数据分析'))
    await wait('数据分析布局',()=>main()==='analysis')
    click(q('.personal-preview'))
    await wait('预览个人布局',()=>main()==='input'&&q('.personal-preview[aria-pressed=true]'))
    check('预览不写入',active()===saved)
    click(button('.layout-editor footer button','取消'))
    await wait('取消布局预览',()=>!q('.layout-editor')&&main()==='daily'&&paint('.workspace .viewport',0))
    check('取消恢复',active()===saved)
    details.cancelled=true
    details.renderer=q('.workspace .viewport').dataset.mode
    check('工作台绘制',offline?details.renderer==='cpu':['cpu','webgl'].includes(details.renderer))
    const targets=['.work-layout','.device-page','.mapping','.replay','.lib-layout']
    details.navigation=[]
    for(const i of [1,2,3,4,0]){
      const target=button(nav,names[i]), before=audit.sequence
      step=names[i]
      click(target)
      await wait(names[i],()=>visible(q(targets[i]))&&target.getAttribute('aria-current')==='page')
      if(i===1){
        click(q('.telemetry-session .diagnose-launch'))
        await wait('合成诊断',()=>text('.dg-stats dd')==='195'&&document.querySelectorAll('.dg-history button').length===5&&
          text('.dg-selection b')==='行号 45')
        click(q('.io-diagnostics button[aria-label="下一处异常"]'))
        await wait('异常定位',()=>text('.dg-selection b')==='行号 80')
        details.demo={count:195,anomalies:5,selected:80}
        click(q('.io-diagnostics button[aria-label="关闭采集诊断"]'))
        await wait('关闭诊断',()=>!q('.io-diagnostics'))
      }else if(i===3||i===0){
        await wait('页面重绘',()=>paint(targets[i]+' .viewport',before))
      }else if(i===4){
        await wait('模型库',()=>visible(q('.lib-parts'))&&(visible(q('.lib-fallback'))||paint('.lib-canvas',before)))
        details.library=visible(q('.lib-fallback'))?'parameters-only':'webgl'
        if(offline)check('软件回退',details.library==='parameters-only')
      }
      details.navigation.push(names[i])
    }
    await frame()
    await frame()
    check('设备访问',audit.devices===0)
    check('返回工作台',main()==='daily'&&!q('dialog[open]')&&active()===saved)
    return {...details,devices:audit.devices}
  }catch{return {...details,failure:step}}
}

try{
  await once(ws,'open')
  result.browser=(await send('Browser.getVersion')).product
  const {targetId}=await send('Target.createTarget',{url:'about:blank'})
  sessionId=(await send('Target.attachToTarget',{targetId,flatten:true})).sessionId
  stage='隔离'
  for(const domain of ['Page','Runtime','Network','Fetch'])await send(domain+'.enable')
  await send('Page.bringToFront')
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false})
  await send('Page.addScriptToEvaluateOnNewDocument',{source:'('+protect+')('+offline+')'})
  if(offline)await send('Network.emulateNetworkConditions',{
    offline:true,latency:0,downloadThroughput:-1,uploadThroughput:-1})
  stage='本地入口'
  const url=base+'#layout'
  const loaded=await send('Page.navigate',{url})
  if(loaded.errorText)throw Error()
  for(let i=0;i<300;i++){
    const check=await send('Runtime.evaluate',{expression:'location.href=== '+JSON.stringify(url)+
      ' && document.readyState!=="loading"',returnByValue:true})
    if(check.result?.value===true)break
    if(i===299)throw Error()
    await new Promise(r=>setTimeout(r,50))
  }
  stage='页面检查'
  const output=await send('Runtime.evaluate',{expression:'('+smoke+')('+JSON.stringify(version)+','+offline+')',
    awaitPromise:true,returnByValue:true})
  if(output.exceptionDetails||!output.result?.value)throw Error()
  Object.assign(result,output.result.value)
  await send('Runtime.evaluate',{expression:'void 0'})
  result.passed=!result.failure&&!result.errors&&!result.external&&result.requests>0
}catch{result.failure=stage}
console.log(JSON.stringify(result))
if(ws.readyState===WebSocket.OPEN)await send('Browser.close',{},null).catch(()=>{})
ws.close()
"""


def debug_endpoint(process, profile):
    port_file = profile/'DevToolsActivePort'
    for _ in range(400):
        if process.poll() is not None:
            break
        if port_file.is_file():
            lines = port_file.read_text(encoding='ascii').splitlines()
            if len(lines)>=2 and lines[0].isdigit() and re.fullmatch('/devtools/browser/[0-9a-fA-F-]+',lines[1]):
                return 'ws://127.0.0.1:'+lines[0]+lines[1]
        time.sleep(.05)
    raise RuntimeError('无法启动浏览器，请检查本机安装、普通用户及沙箱环境')


def run(browser, node, base, url, version, mode, folder):
    # 额外的本机代理阻断非页面的浏览器后台连接。仅本机静态站点直接访问。
    with tempfile.TemporaryDirectory(prefix='relay-smoke-',dir=folder) as workspace:
        profile = Path(workspace)/'profile'
        env = dict(os.environ,TMPDIR=workspace,TMP=workspace,TEMP=workspace,NO_PROXY='127.0.0.1,localhost')
        if sys.platform=='linux':
            env.update(XDG_CONFIG_HOME=workspace,XDG_CACHE_HOME=workspace,XDG_DATA_HOME=workspace)
        args = [browser,'--headless=new','--no-first-run','--no-default-browser-check',
                '--disable-background-networking','--disable-component-update','--disable-sync',
                '--disable-extensions','--user-data-dir='+str(profile),'--lang=zh-CN',
                '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
                '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
                '--proxy-server='+base,'--proxy-bypass-list=127.0.0.1']
        if mode=='offline':
            args.append('--disable-webgl')
        process = subprocess.Popen(args+['about:blank'],env=env,stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        try:
            endpoint = debug_endpoint(process,profile)
            task = subprocess.run([node,'--input-type=module','-',endpoint,url,version,mode],
                input=DRIVER,env=env,capture_output=True,encoding='utf-8',timeout=100)
            if task.returncode:
                raise RuntimeError('CDP 驱动退出，请检查 Node 内置 WebSocket 支持')
            return json.loads(task.stdout)
        finally:
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.terminate()
                process.wait(timeout=10)


def local(value):
    s = value.replace('\\','/')
    if s.startswith('//') or (not re.match(r'^[A-Za-z]:/',s) and re.match(r'^[A-Za-z][A-Za-z0-9+.-]*:',s)):
        raise argparse.ArgumentTypeError('只接受本机路径')
    path = Path(value).resolve()
    if str(path).replace('\\','/').startswith('//'):
        raise argparse.ArgumentTypeError('只接受本机路径')
    return path


def main():
    p = argparse.ArgumentParser(description=__doc__,formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('docs',type=local)
    p.add_argument('offline',type=local)
    p.add_argument('--version',required=True)
    p.add_argument('--report',type=local,help='可选，指定一个新 JSON 文件')
    p.add_argument('--browser',type=local,help='已安装浏览器的本机路径')
    opt = p.parse_args()
    root = opt.docs/'relay'
    entry = root/'index.html'
    if not entry.is_file() or not opt.offline.is_file() or not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+',opt.version):
        p.error('请指定有效的网页、离线入口和版本号')
    if opt.report and (opt.report.exists() or opt.docs in opt.report.parents or opt.offline.parent in opt.report.parents):
        p.error('报告须为静态页面目录以外的新文件')
    if hasattr(os,'geteuid') and os.geteuid()==0:
        p.error('请使用普通用户，保持浏览器沙箱开启')
    browser = str(opt.browser) if opt.browser else next((path for key in
        ('google-chrome','google-chrome-stable','chromium','chromium-browser','chrome')
        if (path:=shutil.which(key))),None)
    node = shutil.which('node')
    if not browser or not Path(browser).is_file() or not node:
        p.error('需要已安装的 Chrome/Chromium 和 Node 22+')
    if subprocess.run([node,'-e','process.exit(typeof WebSocket==="function"?0:1)']).returncode:
        p.error('需要启用内置 WebSocket 的 Node 22+')
    folder = opt.report.parent if opt.report else None
    if folder:
        folder.mkdir(parents=True,exist_ok=True)
    result = dict(expected=opt.version,system=platform.system(),runs=[],passed=False,
        scope='仅核对页面请求、异常、中文 DOM 和本地绘制。浏览器后台连接由回环代理拒绝，不转发。')
    if sys.platform=='linux':
        result['distribution']=platform.freedesktop_os_release().get('PRETTY_NAME','Linux')
    with site(root) as base:
        for mode,url,path in [('web',base+PREFIX,entry),('offline',opt.offline.as_uri(),opt.offline)]:
            try:
                row = run(browser,node,base,url,opt.version,mode,folder)
            except (OSError,RuntimeError,subprocess.TimeoutExpired,json.JSONDecodeError) as exc:
                row = dict(mode=mode,passed=False,failure=str(exc) if isinstance(exc,RuntimeError) else type(exc).__name__)
            row['entrySha256']=sha256(path.read_bytes()).hexdigest()
            result['runs'].append(row)
    result['passed'] = all(row['passed'] for row in result['runs'])
    payload=json.dumps(result,ensure_ascii=False,indent=2)+'\n'
    if opt.report:
        with opt.report.open('x',encoding='utf-8') as out:
            out.write(payload)
    print(payload,end='')
    if not result['passed']:
        raise SystemExit(1)


if __name__=='__main__':
    main()
