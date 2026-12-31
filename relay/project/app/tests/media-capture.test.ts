import test from 'node:test'
import assert from 'node:assert/strict'
import {getEventListeners} from 'node:events'
import {CaptureSession,type VideoPhase} from '../src/media/capture.ts'
import type {PreviewSource} from '../src/media/source.ts'
import type {RecordingOptions,RecordingResult,RecordingSession} from '../src/media/recorder.ts'
import type {Clip} from '../src/media/clip.ts'

// 所有入口均注入替身。测试既不创建真实播放器或编码器，也不查询浏览器权限。
type Overrides=NonNullable<ConstructorParameters<typeof CaptureSession>[1]>
type Kind=PreviewSource['kind']
const secret='PrivateSample-XYZ'
const file=new File(['sample'],secret+'.webm',{type:'video/webm'})
const local:Clip={origin:'file',blob:file.slice(0,file.size,file.type),extension:'webm',elapsedMs:1200}
const result=():Extract<RecordingResult,{status:'ok'}>=>({
  status:'ok',extension:'webm',mime:'video/webm',elapsedMs:1250,blob:new Blob(['last chunk'],{type:'video/webm'})
})
function deferred<T>(){
  let resolve!:(value:T)=>void,reject!:(error:Error)=>void
  const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no})
  return {promise,resolve,reject}
}
class Player extends EventTarget{
  videoWidth=640
  videoHeight=360
  muted=false
  playsInline=false
  srcObject:MediaStream|null=null
  plays=0
  pauses=0
  ready=()=>Promise.resolve()
  play(){this.plays++;return this.ready()}
  pause(){this.pauses++}
  detached(){
    assert.equal(this.srcObject,null)
    for(const name of ['error','resize'])assert.equal(getEventListeners(this,name).length,0)
  }
}
function preview(kind:Kind,order:string[]=[],hasStream=true){
  const controller=new AbortController()
  const source:PreviewSource={
    kind,stream:hasStream?{} as MediaStream:null,width:960,height:540,fps:24,signal:controller.signal,
    close(){order.push('close');controller.abort()}
  }
  const disconnect=()=>controller.abort(new Error(secret))
  return {source,order,disconnect}
}
function recorder(order:string[]=[]){
  const job=deferred<RecordingResult>()
  let progress:RecordingOptions['onProgress']
  const session:RecordingSession={done:job.promise,stop(){order.push('stop')},cancel(){order.push('cancel')}}
  const record:NonNullable<Overrides['record']>=(_stream,options)=>{
    order.push('record')
    progress=options?.onProgress
    return session
  }
  const report=(ms:number,bytes:number)=>progress?.(ms,bytes)
  const complete=async(value:RecordingResult=result())=>{job.resolve(value);await job.promise}
  return {record,session,report,complete,reject:job.reject}
}
function fixture(overrides:Overrides={},desktop=false){
  const order:string[]=[],requests:AbortSignal[]=[],sources:ReturnType<typeof preview>[]=[]
  const rec=recorder(order),video=new Player()
  const create=(kind:Kind,signal:AbortSignal)=>{
    requests.push(signal)
    const item=preview(kind,order)
    sources.push(item)
    return item.source
  }
  const session=new CaptureSession(desktop,{
    camera:async signal=>create('camera',signal),pattern:(_,signal)=>create('pattern',signal),
    file:async(_,signal)=>{requests.push(signal);return local},
    support:()=>({available:true,mimeTypes:['video/webm'],message:''}),problem:()=>'',
    record:rec.record,...overrides
  })
  const begin=(kind:Kind='camera')=>session.begin(kind,{} as HTMLCanvasElement,video as unknown as HTMLVideoElement)
  return {session,begin,order,sources,rec,requests,video}
}
function idle(s:CaptureSession){
  const state=s.read()
  assert.equal(state.phase,'idle')
  assert.equal(state.kind,null)
  assert.equal(state.clip,null)
  assert.equal(state.bytes,0)
  assert.equal(state.elapsedMs,0)
  assert.equal(s.needsBackup(),false)
  assert.ok(!JSON.stringify(state).includes(secret))
}

test('未点击不打开任何入口，拒绝重复请求，取消后迟到来源无法顶替新预览',async()=>{
  const gate=deferred<PreviewSource>(),late=preview('camera')
  const calls:AbortSignal[]=[]
  const h=fixture({camera:signal=>{calls.push(signal);return gate.promise}})
  const s=h.session,phases:VideoPhase[]=[]
  const unsubscribe=s.subscribe(()=>phases.push(s.read().phase))
  s.cancel();s.stop();s.discard();s.startRecording();s.hide()
  idle(s)
  assert.equal(calls.length,0)
  const first=h.begin()
  await h.begin()
  await h.begin('pattern')
  await s.openFile(file)
  assert.equal(calls.length,1)
  assert.equal(h.requests.length,0)
  assert.equal(s.read().phase,'requesting')
  s.cancel()
  assert.ok(calls[0].aborted)
  idle(s)
  await h.begin('pattern')
  const fresh=s.read()
  gate.resolve(late.source)
  await first
  assert.equal(s.read(),fresh)
  assert.deepEqual(late.order,['close'])
  assert.equal(h.video.plays,0)
  assert.deepEqual(phases,['requesting','idle','requesting','preview'])
  unsubscribe();unsubscribe();s.dispose()
  assert.equal(phases.length,4)
  assert.ok(h.requests[0].aborted)
  idle(s)
})

test('隐藏或关闭时中断申请，迟到的拒绝不会覆盖后续回看',async()=>{
  for(const action of ['hide','dispose'] as const){
    const gate=deferred<PreviewSource>()
    let signal!:AbortSignal
    const h=fixture({camera:q=>{signal=q;return gate.promise}})
    const work=h.begin()
    h.session[action]()
    assert.ok(signal.aborted)
    await h.session.openFile(file)
    const current=h.session.read()
    gate.reject(new DOMException(secret,'NotAllowedError'))
    await work
    assert.equal(h.session.read(),current)
    assert.equal(current.clip,local)
    assert.equal(h.video.plays,0)
  }
})

test('源申请失败、已断开或无流时关闭且不传播设备详情',async()=>{
  const ended=preview('camera')
  ended.disconnect()
  for(const camera of [
    async()=>{throw new DOMException(secret,'NotAllowedError')},
    async()=>ended.source,
    async()=>preview('camera',[],false).source
  ]){
    const h=fixture({camera})
    await h.begin()
    idle(h.session)
    assert.ok(h.session.read().problem)
    assert.equal(h.video.plays,0)
  }
})

test('播放尚未就绪时切换，同一播放器上旧请求完成或失败均不影响新源',async()=>{
  for(const rejected of [false,true]){
    const h=fixture(),gate=deferred<void>(),playing=deferred<void>()
    h.video.ready=()=>{playing.resolve();return gate.promise}
    const work=h.begin()
    await playing.promise
    assert.ok(h.video.muted&&h.video.playsInline)
    assert.equal(h.video.srcObject,h.sources[0].source.stream)
    h.session.cancel()
    h.video.detached()
    h.video.ready=()=>Promise.resolve()
    await h.begin()
    const current=h.session.read()
    if(rejected)gate.reject(new Error(secret))
    else gate.resolve()
    await work
    assert.equal(h.session.read(),current)
    assert.equal(current.phase,'preview')
    assert.equal(h.video.srcObject,h.sources[1].source.stream)
    assert.equal(h.video.pauses,1)
    h.session.hide()
    h.video.detached()
    idle(h.session)
    assert.deepEqual(h.order,['close','close'])
  }
})

test('播放卡住时收回摄像头，超时后的成功信号不会恢复预览',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const h=fixture(),gate=deferred<void>(),playing=deferred<void>()
  h.video.ready=()=>{playing.resolve();return gate.promise}
  const work=h.begin()
  await playing.promise
  t.mock.timers.tick(8001)
  idle(h.session)
  h.video.detached()
  assert.ok(h.session.read().problem)
  gate.resolve()
  await work
  assert.deepEqual(h.order,['close'])
  idle(h.session)
})

test('无有效尺寸、超限、播放器失败或预览期间尺寸越界均释放轨道与监听',async()=>{
  for(const [w,h] of [[0,360],[640,0],[1281,720],[1280,721]]){
    const u=fixture()
    u.video.videoWidth=w;u.video.videoHeight=h
    await u.begin()
    idle(u.session)
    u.video.detached()
    assert.deepEqual(u.order,['close'])
  }
  for(const event of ['error','resize','reject','disconnect']){
    const u=fixture()
    if(event==='reject')u.video.ready=()=>Promise.reject(new Error(secret))
    await u.begin()
    if(event==='disconnect')u.sources[0].disconnect()
    else if(event!=='reject'){
      assert.equal(u.session.read().phase,'preview')
      if(event==='resize')u.video.videoHeight=1080
      u.video.dispatchEvent(new Event(event))
    }
    idle(u.session)
    assert.ok(u.session.read().problem)
    u.video.detached()
    assert.deepEqual(u.order,['close'])
  }
})

test('桌面端不申请摄像头、不启动编码器，合成预览和本地回看仍可用',async()=>{
  const h=fixture({},true),s=h.session
  await h.begin()
  assert.equal(h.requests.length,0)
  idle(s)
  assert.match(s.read().problem,/桌面|网页/)
  await h.begin('pattern')
  assert.equal(s.read().phase,'preview')
  assert.match(s.read().blocked,/桌面|网页/)
  s.startRecording()
  assert.deepEqual(h.order,[])
  assert.equal(h.video.plays,0)
  s.cancel()
  assert.deepEqual(h.order,['close'])
  await s.openFile(file)
  assert.equal(s.read().phase,'review')
  assert.equal(s.read().clip,local)
  assert.equal(s.needsBackup(),false)
  s.hide();s.cancel();s.startRecording()
  assert.equal(s.read().clip,local)
  s.discard()
  idle(s)
  assert.match(s.read().notice,/原文件/)
})

test('仅画布预览、不支持录制和轨道不合规时不能越过录制限制',async()=>{
  const plain=preview('pattern',[],false)
  const cases:Overrides[]=[
    {pattern:()=>plain.source},
    {support:()=>({available:false,mimeTypes:[],message:'无可用编码器'})},
    {problem:()=>'不能包含音轨'}
  ]
  for(const overrides of cases){
    const h=fixture(overrides)
    await h.begin('pattern')
    h.session.startRecording()
    assert.equal(h.session.read().phase,'preview')
    assert.ok(h.session.read().blocked)
    assert.equal(h.session.needsBackup(),false)
    assert.deepEqual(h.order,[])
    h.session.dispose()
    idle(h.session)
  }
  assert.deepEqual(plain.order,['close'])
})

test('文件读取被取消、隐藏或关闭后，过期文件和读取异常均不干扰当前预览',async()=>{
  for(const action of ['cancel','hide','dispose'] as const){
    const gate=deferred<Clip>(),args:AbortSignal[]=[]
    const h=fixture({file:(_,signal)=>{args.push(signal);return gate.promise}}),s=h.session
    const pending=s.openFile(file)
    assert.equal(s.read().phase,'reading')
    assert.equal(s.needsBackup(),false)
    await h.begin()
    await s.openFile(file)
    assert.equal(args.length,1)
    assert.equal(h.requests.length,0)
    s[action]()
    assert.ok(args[0].aborted)
    idle(s)
    await h.begin('pattern')
    const current=s.read()
    if(action==='hide')gate.reject(new Error(secret))
    else gate.resolve(local)
    await pending
    assert.equal(s.read(),current)
    s.dispose()
  }
})

test('外部文件错误仅显示受控文案，不回显文件名、路径或浏览器原始信息',async()=>{
  for(const error of [new Error('D:/private/'+file.name),new DOMException(secret,'NotReadableError'),secret]){
    const h=fixture({file:async()=>{throw error}})
    await h.session.openFile(file)
    idle(h.session)
    assert.match(h.session.read().problem,/打开|读取/)
  }
})

test('手动与隐藏停止先请求编码收尾，再关闭来源，收到最后一块前不生成短片',async()=>{
  for(const action of ['stop','hide'] as const){
    const h=fixture(),s=h.session
    await h.begin()
    assert.match(s.read().details,/640 × 360/)
    assert.equal(s.needsBackup(),false)
    s.startRecording();s.startRecording()
    await h.begin('pattern')
    await s.openFile(file)
    assert.equal(h.requests.length,1)
    assert.equal(s.read().phase,'recording')
    assert.equal(s.needsBackup(),true)
    h.rec.report(1000,170)
    assert.deepEqual([s.read().elapsedMs,s.read().bytes],[1000,170])
    s[action]()
    assert.equal(s.read().phase,'finishing')
    assert.equal(s.read().clip,null)
    assert.equal(s.needsBackup(),true)
    assert.ok(h.requests[0].aborted)
    h.video.detached()
    const finishing=s.read()
    h.rec.report(1200,200)
    s.stop();s.hide();s.startRecording();s.discard()
    await h.begin()
    await s.openFile(file)
    assert.equal(s.read(),finishing)
    assert.deepEqual(h.order,['record','stop','close'])
    const saved=result()
    await h.rec.complete(saved)
    const reviewed=s.read()
    assert.equal(reviewed.phase,'review')
    assert.equal(reviewed.clip?.origin,'camera')
    assert.equal(reviewed.clip?.blob,saved.blob)
    assert.equal(reviewed.clip?.extension,'webm')
    assert.equal(reviewed.clip?.elapsedMs,1250)
    assert.equal(s.needsBackup(),true)
    s.hide();s.cancel();s.stop();s.startRecording()
    await h.begin()
    await s.openFile(file)
    assert.equal(s.read(),reviewed)
    assert.deepEqual(h.order,['record','stop','close'])
    s.discard()
    idle(s)
  }
})

test('自动达到录制上限后直接回看，保留合成源标记并允许明确清除',async()=>{
  const h=fixture(),s=h.session
  await h.begin('pattern')
  s.startRecording()
  await h.rec.complete()
  assert.equal(s.read().phase,'review')
  assert.equal(s.read().clip?.origin,'pattern')
  assert.equal(s.needsBackup(),true)
  assert.deepEqual(h.order,['record','close'])
  s.dispose()
  idle(s)
})

test('录制途中断开设备，取消编码并拒收迟到片段和进度',async()=>{
  const h=fixture(),s=h.session
  await h.begin()
  s.startRecording()
  h.rec.report(1000,50)
  h.sources[0].disconnect()
  idle(s)
  assert.ok(s.read().problem)
  h.video.detached()
  assert.deepEqual(h.order,['record','cancel','close'])
  const closed=s.read()
  h.rec.report(2000,100)
  await h.rec.complete()
  assert.equal(s.read(),closed)
})

test('取消录制或收尾后立即开始下一段，旧回调不可停止、覆盖或修改新段',async()=>{
  for(const action of ['cancel','dispose'] as const)for(const finishing of [true,false]){
    const first=recorder(),second=recorder()
    const queue=[first,second]
    const h=fixture({record:(stream,options)=>queue.shift()!.record(stream,options)})
    const s=h.session
    await h.begin('pattern')
    s.startRecording()
    if(finishing)s.stop()
    s[action]()
    idle(s)
    await h.begin()
    s.startRecording()
    second.report(100,15)
    const newer=s.read()
    first.report(1000,150)
    await first.complete()
    assert.equal(s.read(),newer)
    assert.equal(s.read().phase,'recording')
    assert.equal(s.needsBackup(),true)
    assert.equal(h.video.srcObject,h.sources[1].source.stream)
    s.stop()
    await second.complete()
    assert.equal(s.read().clip?.origin,'camera')
    assert.deepEqual(h.order,['close','close'])
  }
})

test('编码器失败、取消和异步拒绝都不生成半份短片',async()=>{
  for(const mode of ['error','cancelled','rejected'] as const){
    const h=fixture(),s=h.session
    await h.begin()
    s.startRecording()
    h.rec.report(100,50)
    if(mode==='rejected'){h.rec.reject(new Error(secret));await Promise.resolve()}
    else await h.rec.complete({status:mode,message:'编码结束，未保留短片。'})
    idle(s)
    h.video.detached()
    assert.ok(s.read().problem)
    assert.equal(h.order.filter(x=>x==='close').length,1)
  }
})

test('订阅者同步取消申请或读取时，底层入口不会在关闭后继续启动',async()=>{
  const h=fixture(),s=h.session
  const unsubscribe=s.subscribe(()=>{
    const phase=s.read().phase
    if(phase==='requesting'||phase==='reading')s.cancel()
  })
  await h.begin()
  await h.begin('pattern')
  await s.openFile(file)
  assert.equal(h.requests.length,0)
  assert.equal(h.video.plays,0)
  idle(s)
  unsubscribe()
})

test('收到录制或收尾状态后立即关闭，旧编码器只取消一次且不再调用停止',async()=>{
  for(const phase of ['recording','finishing'] as const){
    const h=fixture(),s=h.session
    await h.begin()
    const unsubscribe=s.subscribe(()=>{if(s.read().phase===phase)s.dispose()})
    s.startRecording()
    s.stop()
    unsubscribe()
    assert.deepEqual(h.order,['record','cancel','close'])
    h.video.detached()
    await h.rec.complete()
    idle(s)
  }
})

test('编码器在返回会话前同步报告进度，不会访问未初始化会话或启动失败',async()=>{
  const rec=recorder()
  const h=fixture({record:(stream,options)=>{
    options?.onProgress?.(0,0)
    return rec.record(stream,options)
  }})
  await h.begin('pattern')
  h.session.startRecording()
  assert.equal(h.session.read().phase,'recording')
  rec.report(400,50)
  assert.equal(h.session.read().bytes,50)
  h.session.stop()
  await rec.complete()
  assert.equal(h.session.read().phase,'review')
  h.session.dispose()
})

test('开始编码时来源同步断开，迟到返回的编码器只能取消',async()=>{
  const p=preview('camera'),order:string[]=[],rec=recorder(order)
  const h=fixture({camera:async()=>p.source,record:(stream,options)=>{
    const session=rec.record(stream,options)
    p.disconnect()
    return session
  }})
  await h.begin()
  h.session.startRecording()
  assert.deepEqual(order,['record','cancel'])
  h.video.detached()
  await rec.complete()
  idle(h.session)
})

test('编码器同步启动和停止异常都能关闭来源，不回显浏览器异常',async()=>{
  for(const atStart of [true,false]){
    const rec=recorder(),h=fixture({record:()=>{
      if(atStart)throw new Error(secret)
      return {...rec.session,stop(){throw new Error(secret)}}
    }})
    await h.begin()
    h.session.startRecording()
    if(!atStart){
      assert.equal(h.session.read().phase,'recording')
      h.session.stop()
    }
    await rec.complete()
    idle(h.session)
    h.video.detached()
    assert.ok(h.session.read().problem)
    assert.deepEqual(h.order,['close'])
  }
})

test('核对录制支持或视频轨时来源同步断开，禁止重新显示已关闭的预览',async()=>{
  for(const step of ['support','problem']){
    const p=preview('pattern')
    const h=fixture({
      pattern:()=>p.source,
      support:()=>{
        if(step==='support')p.disconnect()
        return {available:true,mimeTypes:[],message:''}
      },
      problem:()=>{if(step==='problem')p.disconnect();return ''}
    })
    await h.begin('pattern')
    idle(h.session)
    assert.ok(h.session.read().problem)
    assert.deepEqual(p.order,['close'])
  }
})
