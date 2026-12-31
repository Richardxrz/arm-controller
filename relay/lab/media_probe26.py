"""只用画布生成视频。创建页面前调用 context.add_init_script(script=INIT)。

可使用 init_script('late', drop_stop=True) 注入迟到请求与录像 stop 通知丢失。
页面中用 __mediaProbe.mode('ok') 切换模式，release(id) 放行请求，disconnect(id)
模拟断开。退出后用 assert_clean(snapshot(page)) 复核资源已释放。
"""
from contextlib import contextmanager
import json
import os
import tempfile
from pathlib import Path
from tempfile import TemporaryDirectory

MODES = ('ok', 'late', 'denied', 'missing', 'busy', 'off')

_SCRIPT = r"""
((cfg)=>{
  'use strict'
  // 先封住入口。若初始化中断，仍然看不到原始媒体对象。
  let media, mode=cfg.mode, dropStop=cfg.drop_stop
  function mask(name,get){
    Object.defineProperty(navigator,name,{get})
    const proto=Object.getPrototypeOf(navigator)
    if(Object.getOwnPropertyDescriptor(proto,name)?.configurable)
      Object.defineProperty(proto,name,{get,configurable:false})
  }
  mask('mediaDevices',()=>mode==='off'?undefined:media)
  const counters={calls:0,badAudio:0,badVideo:0,enumerations:0,permissions:0,otherDevices:0,recorderAudio:0,
    streams:0,lateStreams:0,tracks:0,endedTracks:0,stopCalls:0,disconnected:0,
    urlsCreated:0,urlsRevoked:0,recorders:0,recorderStops:0,droppedStops:0,chunks:0,bytes:0}
  const denied=()=>new DOMException('仅限合成测试','NotAllowedError')
  const block=async()=>{counters.otherDevices++;throw denied()}
  const fixed=(key,value)=>mask(key,()=>value)
  for(const key of ['getUserMedia','webkitGetUserMedia','mozGetUserMedia','msGetUserMedia','webkitGetGamepads'])
    fixed(key,undefined)
  fixed('getGamepads',()=>{counters.otherDevices++;return []})
  fixed('requestMIDIAccess',block)
  fixed('serial',{requestPort:block,getPorts:block})
  for(const key of ['usb','hid','bluetooth'])fixed(key,{requestDevice:block,getDevices:block})
  fixed('geolocation',{getCurrentPosition:block,watchPosition:block})
  fixed('permissions',{query:async()=>{counters.permissions++;return {state:'denied'}}})
  for(const key of ['RTCPeerConnection','webkitRTCPeerConnection','WebSocket','WebTransport','EventSource'])
    Object.defineProperty(window,key,{value:undefined})
  const canvas=HTMLCanvasElement.prototype, capture=canvas.captureStream
  const nativeStop=window.MediaStreamTrack?.prototype.stop
  const requests=[], pending=new Map(), running=new Map(), timers=new Map(), urls=new Set()
  const tracked=new WeakMap(), recording=new Set()
  function sweep(){
    for(const [track] of running)if(track.readyState==='ended'){
      running.delete(track);counters.endedTracks++
    }
    const inUse=new Set(running.values())
    for(const [id,timer] of timers)if(!inUse.has(id)){
      clearInterval(timer);timers.delete(id)
    }
  }
  function watch(track,id){
    if(tracked.has(track))return
    tracked.set(track,id);running.set(track,id);counters.tracks++
    track.addEventListener('ended',sweep,{once:true})
  }
  // 同时跟踪页面自己用画布建立的录制轨道和克隆，防止只检查主预览轨。
  if(capture){
    canvas.captureStream=function(...args){
      const stream=capture.apply(this,args)
      for(const t of stream.getTracks())watch(t,0)
      return stream
    }
    const proto=MediaStreamTrack.prototype, clone=proto.clone
    const copy=MediaStream.prototype.clone
    proto.stop=function(){
      if(tracked.has(this))counters.stopCalls++
      nativeStop.call(this);sweep()
    }
    proto.clone=function(){
      const track=clone.call(this)
      if(tracked.has(this))watch(track,tracked.get(this))
      return track
    }
    MediaStream.prototype.clone=function(){
      const stream=copy.call(this), source=this.getTracks()
      stream.getTracks().forEach((track,i)=>{
        if(tracked.has(source[i]))watch(track,tracked.get(source[i]))
      })
      return stream
    }
  }
  function synthetic(row){
    if(!capture)throw new DOMException('没有画布视频流','NotSupportedError')
    const c=document.createElement('canvas')
    const w=c.width=640,h=c.height=360,ctx=c.getContext('2d')
    let frame=0
    function draw(){
      ctx.fillStyle='#193348';ctx.fillRect(0,0,w,h)
      ctx.fillStyle='#91e4db';ctx.fillRect((frame*5)%(w-80),120,80,110)
      ctx.fillStyle='white';ctx.font='22px sans-serif'
      ctx.fillText('SYNTHETIC  /  '+row.id+'  /  '+frame++,26,52)
    }
    draw()
    const stream=capture.call(c,20)
    for(const t of stream.getTracks())watch(t,row.id)
    timers.set(row.id,setInterval(draw,50))
    counters.streams++
    if(row.mode==='late')counters.lateStreams++
    row.status='granted'
    return stream
  }
  async function getUserMedia(options){
    const video=options?.video
    const row={id:++counters.calls,mode,audioFalse:options?.audio===false,
      video:video===true||!!video&&typeof video==='object'&&!Array.isArray(video),status:'pending'}
    requests.push(row)
    if(requests.length>64)requests.shift()
    if(!row.audioFalse)counters.badAudio++
    if(!row.video)counters.badVideo++
    const error=!row.audioFalse||!row.video?'NotAllowedError':
      ({denied:'NotAllowedError',missing:'NotFoundError',busy:'NotReadableError',off:'NotSupportedError'})[mode]
    if(error){row.status=error;throw new DOMException('合成拒绝',error)}
    if(row.mode==='late'){
      await new Promise(resolve=>pending.set(row.id,resolve))
      pending.delete(row.id)
    }
    try{return synthetic(row)}catch(e){row.status=e.name;throw e}
  }
  media=Object.assign(new EventTarget(),{getUserMedia,getDisplayMedia:block,
    enumerateDevices:async()=>{counters.enumerations++;return []},
    getSupportedConstraints:()=>({width:true,height:true,frameRate:true})})
  function release(id){
    let n=0
    for(const [key,done] of pending)if(done&&(id===undefined||key===id)){
      pending.set(key,null);done();n++
    }
    return n
  }
  function disconnect(id){
    let n=0
    for(const [track,key] of [...running])if(key>0&&running.has(track)&&(id===undefined||id===key)){
      nativeStop.call(track)
      // stop() 本身不触发 ended。这里模拟来源离开，区别于用户主动停止。
      track.dispatchEvent(new Event('ended'));n++;counters.disconnected++
    }
    return n
  }
  const create=URL.createObjectURL.bind(URL), revoke=URL.revokeObjectURL.bind(URL)
  URL.createObjectURL=blob=>{
    const url=create(blob)
    urls.add(url);counters.urlsCreated++
    return url
  }
  URL.revokeObjectURL=url=>{
    revoke(url)
    if(urls.delete(String(url)))counters.urlsRevoked++
  }
  if(cfg.no_recorder)Object.defineProperty(window,'MediaRecorder',{value:undefined})
  else if(typeof window.MediaRecorder==='function'){
    window.MediaRecorder=new Proxy(window.MediaRecorder,{construct(target,args){
      const audio=args[0]?.getAudioTracks?.().length??0
      if(audio){counters.recorderAudio+=audio;throw denied()}
      const rec=new target(...args)
      counters.recorders++
      rec.addEventListener('start',()=>recording.add(rec))
      rec.addEventListener('dataavailable',e=>{counters.chunks++;counters.bytes+=e.data.size})
      rec.addEventListener('stop',e=>{
        recording.delete(rec);counters.recorderStops++
        if(dropStop){e.stopImmediatePropagation();counters.droppedStops++}
      },true)
      return rec
    }})
  }
  function snapshot(){
    sweep()
    return {...counters,mode,canvas:!!capture,recorder:typeof window.MediaRecorder==='function',
      requests:requests.map(row=>({...row})),pending:[...pending.keys()],
      activeRequests:[...timers.keys()],activeTracks:running.size,activeTimers:timers.size,
      liveUrls:urls.size,activeRecorders:recording.size}
  }
  Object.defineProperty(window,'__mediaProbe',{value:Object.freeze({
    snapshot,release,disconnect,dropStop:value=>{dropStop=!!value},
    mode:value=>{if(!cfg.modes.includes(value))throw Error('未知模式');mode=value}
  })})
})(__OPTIONS__)
"""


def init_script(mode='ok', *, drop_stop=False, no_recorder=False):
    """off 隐藏整个媒体入口，missing 表示没有视频源，busy 表示视频源忙。"""
    if mode not in MODES:
        raise ValueError('未知合成模式')
    options = dict(mode=mode, modes=MODES, drop_stop=bool(drop_stop), no_recorder=bool(no_recorder))
    return _SCRIPT.replace('__OPTIONS__', json.dumps(options))


INIT = init_script()


def snapshot(page):
    return page.evaluate('window.__mediaProbe.snapshot()')


def assert_clean(state):
    """调用前先退出预览、删除片段并等待页面自身清理，不代替页面释放资源。"""
    unexpected = {k: state[k] for k in ('badAudio', 'badVideo', 'enumerations', 'permissions',
                  'otherDevices', 'recorderAudio', 'pending', 'activeTracks', 'activeTimers', 'liveUrls',
                  'activeRecorders') if state[k]}
    if unexpected or state['tracks'] != state['endedTracks'] or state['urlsCreated'] != state['urlsRevoked']:
        raise AssertionError(f'存在未释放资源或意外请求 {unexpected or state}')


@contextmanager
def browser_temp(directory: Path):
    """在进入 sync_playwright 之前使用。仅修改本进程和子进程的临时目录。"""
    old = {k: os.environ.get(k) for k in ('TEMP', 'TMP', 'TMPDIR')}
    previous = tempfile.tempdir
    with TemporaryDirectory(prefix='media-test-', dir=directory.resolve()) as temp:
        try:
            tempfile.tempdir = temp
            os.environ.update({k: temp for k in old})
            yield Path(temp)
        finally:
            tempfile.tempdir = previous
            for k, value in old.items():
                if value is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = value
