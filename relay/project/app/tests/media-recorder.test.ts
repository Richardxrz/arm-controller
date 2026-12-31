import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {getEventListeners} from 'node:events'
import {
  beginRecording,recordingLimits,recordingProblem,recordingSupport,
  type RecordingOptions,type RecordingResult,type RecordingSession
} from '../src/media/recorder.ts'

const vp8='video/webm;codecs=vp8',vp9='video/webm;codecs=vp9'
const h264='video/mp4;codecs=avc1.4D401F'

class Track extends EventTarget{
  kind:string
  enabled=true
  readyState='live'
  stopped=0
  constructor(kind='video'){super();this.kind=kind}
  stop(){this.stopped++;this.readyState='ended'}
}
class Stream extends EventTarget{
  tracks:Track[]
  constructor(tracks:Track[]){super();this.tracks=[...tracks]}
  get active(){return this.tracks.some(t=>t.readyState==='live')}
  getTracks(){return [...this.tracks]}
  addTrack(track:Track){this.tracks.push(track);this.dispatchEvent(new Event('addtrack'))}
  removeTrack(track:Track){
    this.tracks=this.tracks.filter(t=>t!==track)
    this.dispatchEvent(new Event('removetrack'))
  }
}
const asStream=(s:Stream)=>s as unknown as MediaStream

// 每个测试独立替换编码器、时钟和轨道容器。没有设备、浏览器或真实的等待。
function setup(t:TestContext){
  let now=0,seq=0
  const tasks=new Map<number,{time:number;repeat:number;run:()=>void}>()
  function schedule(run:()=>void,ms:number,repeat=0){
    const id=++seq
    tasks.set(id,{time:now+ms,repeat,run})
    return id
  }
  function tick(ms:number){
    const until=now+ms
    while(true){
      const first=[...tasks.entries()].sort((a,b)=>a[1].time-b[1].time)[0]
      if(!first||first[1].time>until)break
      const [id,task]=first
      now=task.time
      if(task.repeat)task.time+=task.repeat
      else tasks.delete(id)
      task.run()
    }
    now=until
  }
  const original=new Map<string,PropertyDescriptor|undefined>()
  function replace(key:string,value:unknown){
    if(!original.has(key))original.set(key,Object.getOwnPropertyDescriptor(globalThis,key))
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  }
  t.after(()=>{
    for(const [name,prop] of original){
      if(prop)Object.defineProperty(globalThis,name,prop)
      else Reflect.deleteProperty(globalThis,name)
    }
  })
  const attempts:string[]=[],items:Encoder[]=[]
  const mock={
    declared:[vp8,vp9,h264],reject:new Set<string>(),
    start:(_r:Encoder)=>{},stop:(_r:Encoder)=>{}
  }
  class Encoder{
    static isTypeSupported(mime:string){return mock.declared.includes(mime)}
    source:Stream
    mimeType:string
    chunkMs=0
    stops=0
    state='inactive'
    ondataavailable:((e:{data:Blob})=>void)|null=null
    onstop:(()=>void)|null=null
    onerror:(()=>void)|null=null
    constructor(stream:Stream,opts?:{mimeType:string}){
      this.source=stream
      this.mimeType=opts?.mimeType??''
      attempts.push(this.mimeType)
      if(mock.reject.has(this.mimeType))throw Error('constructor')
      items.push(this)
    }
    start(ms:number){this.chunkMs=ms;this.state='recording';mock.start(this)}
    stop(){this.stops++;this.state='inactive';mock.stop(this)}
    data(part:string|Blob,mime=this.mimeType){
      this.ondataavailable?.({data:typeof part==='string'?new Blob([part],{type:mime}):part})
    }
  }
  replace('MediaRecorder',Encoder)
  replace('MediaStream',Stream)
  replace('performance',{now:()=>now})
  replace('setTimeout',(f:()=>void,ms:number)=>schedule(f,ms))
  replace('setInterval',(f:()=>void,ms:number)=>schedule(f,ms,ms))
  replace('clearTimeout',(id:number)=>tasks.delete(id))
  replace('clearInterval',(id:number)=>tasks.delete(id))
  const video=new Track(),stream=new Stream([video])
  const begin=(opts?:RecordingOptions)=>beginRecording(asStream(stream),opts)
  const active=()=>items.at(-1)!
  function clean(){
    assert.equal(video.stopped,0)
    assert.equal(tasks.size,0)
    for(const event of ['inactive','addtrack','removetrack'])
      assert.equal(getEventListeners(stream,event).length,0)
    assert.equal(getEventListeners(video,'ended').length,0)
    for(const item of items){
      assert.notEqual(item.source,stream)
      assert.equal(item.source.getTracks().length,0)
      assert.equal(item.ondataavailable,null)
      assert.equal(item.onstop,null)
      assert.equal(item.onerror,null)
    }
  }
  return {begin,video,stream,mock,tick,attempts,items,replace,active,clean,Encoder}
}
async function expectError(s:RecordingSession,reason:RegExp){
  const r=await s.done
  assert.equal(r.status,'error')
  assert.match(r.message,reason)
  assert.ok(!('blob' in r))
}
async function pending(s:RecordingSession){
  let resolved=false
  s.done.then(()=>{resolved=true})
  await Promise.resolve()
  assert.equal(resolved,false)
}

test('只探测编码器声明，未启动录制。缺少接口时返回中文原因',async t=>{
  const x=setup(t)
  assert.equal(recordingSupport().available,true)
  assert.deepEqual(recordingSupport().mimeTypes,[vp8,vp9,h264])
  assert.deepEqual(x.attempts,[])
  x.replace('MediaRecorder',undefined)
  assert.equal(recordingSupport().available,false)
  assert.match(recordingSupport().message,/不支持/)
  await expectError(x.begin(),/不支持/)
  x.clean()
})

test('拒绝无视频、音频、混合轨、多路视频、已停用或已结束来源，不触碰原轨',async t=>{
  const x=setup(t),audio=new Track('audio')
  audio.enabled=false
  const ended=new Track(),disabled=new Track()
  ended.readyState='ended';disabled.enabled=false
  for(const tracks of [[],[audio],[x.video,audio],[x.video,new Track()],[ended],[disabled]]){
    const source=asStream(new Stream(tracks))
    assert.ok(recordingProblem(source))
    await expectError(beginRecording(source),/音轨|视频轨/)
    assert.ok(tracks.every(track=>track.stopped===0))
  }
  assert.equal(recordingProblem(asStream(x.stream)),'')
  assert.equal(x.attempts.length,0)
  x.clean()
})

test('时长和容量只接受正安全整数，拒绝超过硬上限的选项',async t=>{
  const x=setup(t)
  for(const key of ['maxMs','maxBytes'] as const){
    for(const value of [0,-1,1.5,NaN,Infinity,recordingLimits[key]+1,null,'10'])
      await expectError(x.begin({[key]:value}),/60 秒、32 MiB/)
  }
  await expectError(x.begin({onProgress:true} as unknown as RecordingOptions),/选项/)
  assert.equal(x.attempts.length,0)
  x.clean()
})

test('等待停止后的尾块，实际 MIME 和扩展名由片段决定，经过时间不含收尾等待',async t=>{
  const x=setup(t)
  x.mock.declared=[h264]
  const s=x.begin(),r=x.active()
  assert.deepEqual(r.source.getTracks(),[x.video])
  assert.equal(r.chunkMs,recordingLimits.chunkMs)
  x.tick(731)
  s.stop();s.stop()
  assert.equal(r.stops,1)
  await pending(s)
  x.tick(400)
  r.data('abc','video/mp4;codecs=avc1.4d001f')
  r.data('def','')
  await pending(s)
  r.onstop!()
  s.cancel()
  const out=await s.done
  assert.equal(out.status,'ok')
  assert.equal(out.elapsedMs,731)
  assert.equal(out.extension,'mp4')
  assert.equal(out.mime,'video/mp4;codecs=avc1.4d001f')
  assert.equal(out.blob.type,out.mime)
  assert.equal(await out.blob.text(),'abcdef')
  assert.deepEqual(x.stream.getTracks(),[x.video])
  x.clean()
})

test('构造或启动失败后依次换格式，旧候选迟到的消息对新录制无效',async t=>{
  const x=setup(t)
  x.mock.reject.add(vp8)
  let stale=()=>{}
  x.mock.start=r=>{
    if(r.mimeType!==vp9)return
    const late=r.ondataavailable!,done=r.onstop!,failure=r.onerror!
    stale=()=>{late({data:new Blob(['old'])});failure();done()}
    throw Error('start')
  }
  const s=x.begin(),r=x.active()
  assert.deepEqual(x.attempts,[vp8,vp9,h264])
  stale()
  await pending(s)
  r.data('new')
  s.stop();r.onstop!()
  const out=await s.done
  assert.equal(out.status,'ok')
  assert.equal(await out.blob.text(),'new')
  assert.equal(out.extension,'mp4')
  x.clean()
})

test('声明缺失、抛错或没有命中时只尝试默认编码，允许浏览器在最后提供格式',async t=>{
  const x=setup(t)
  for(const method of [undefined,()=>{throw Error('probe')},()=>false]){
    Object.defineProperty(x.Encoder,'isTypeSupported',{value:method,configurable:true})
    assert.deepEqual(recordingSupport().mimeTypes,[])
    const s=x.begin(),r=x.active()
    assert.equal(r.mimeType,'')
    r.data('default','')
    s.stop()
    r.mimeType='VIDEO/WEBM; codecs="VP8"'
    r.onstop!()
    const out=await s.done
    assert.equal(out.status,'ok')
    assert.equal(out.extension,'webm')
    x.clean()
  }
  assert.deepEqual(x.attempts,['','',''])
})

test('默认 60 秒请求停止，恰好 32 MiB 可完成，收尾时限内仍接收最后一块',async t=>{
  const x=setup(t),s=x.begin(),r=x.active()
  const chunk=new Blob([new Uint8Array(1024*1024)],{type:vp8})
  for(let i=0;i<31;i++)r.data(chunk)
  x.tick(59_999)
  assert.equal(r.stops,0)
  x.tick(1)
  assert.equal(r.stops,1)
  x.tick(2499)
  await pending(s)
  r.data(chunk);r.onstop!()
  const out=await s.done
  assert.equal(out.status,'ok')
  assert.equal(out.blob.size,32*1024*1024)
  assert.equal(out.elapsedMs,60_000)
  x.clean()
})

test('首块或尾块超限立即丢弃，迟到 stop 与 data 不会产生成功',async t=>{
  const x=setup(t)
  for(const tail of [true,false]){
    const s=x.begin({maxBytes:3}),r=x.active()
    const data=r.ondataavailable!,done=r.onstop!
    if(tail){r.data('abc');s.stop()}
    r.data(tail?'d':'abcd')
    await expectError(s,/容量/)
    done();data({data:new Blob(['late'])})
    x.tick(70_000)
    await expectError(s,/容量/)
    x.clean()
  }
})

test('取消立即生效，收尾途中也能取消。迟到通知、重复调用均不恢复数据',async t=>{
  const x=setup(t)
  for(const mode of ['start','during','closing']){
    const calls:number[]=[]
    const s=x.begin({onProgress:(_,n)=>calls.push(n)}),r=x.active()
    const data=r.ondataavailable!,fail=r.onerror!,done=r.onstop!
    if(mode!=='start')r.data('first')
    if(mode==='closing')s.stop()
    s.cancel();s.cancel();s.stop()
    const previous=calls.length
    const result=await s.done
    assert.equal(result.status,'cancelled')
    assert.equal('blob' in result,false)
    assert.equal(r.stops,1)
    data({data:new Blob(['late'])});fail();done();x.tick(65_000)
    assert.equal(calls.length,previous)
    assert.equal(await s.done,result)
    x.clean()
  }
})

test('停录后迟迟没有 stop 事件按收尾时限结束，最后不生成残缺片段',async t=>{
  const x=setup(t),s=x.begin({maxMs:20}),r=x.active()
  r.data('before')
  x.tick(20)
  assert.equal(r.stops,1)
  const late=r.onstop!
  x.tick(recordingLimits.finalizeMs-1)
  await pending(s)
  x.tick(1)
  await expectError(s,/收尾超时/)
  late()
  await expectError(s,/收尾超时/)
  x.clean()
})

test('无数据、未知容器、伪音频和中途切换容器均不能作为正常视频返回',async t=>{
  const x=setup(t)
  for(const mime of ['audio/mp4','video/mpeg','video/webm;codecs=opus','video/webm;codecs=vp8,opus']){
    const s=x.begin()
    x.active().data('x',mime)
    await expectError(s,/WebM/)
    x.clean()
  }
  let s=x.begin(),r=x.active()
  r.data('a','video/mp4');r.data('b','video/webm')
  await expectError(s,/WebM/)
  x.clean()
  s=x.begin();r=x.active()
  r.data('');s.stop();r.onstop!()
  await expectError(s,/没有收到/)
  x.clean()
  x.mock.declared=[]
  s=x.begin();r=x.active()
  r.data('a','');s.stop();r.onstop!()
  await expectError(s,/可识别/)
  x.clean()
})

test('开录和收尾均可同步交付数据，进度回调可以抛错或发起停止',async t=>{
  const x=setup(t)
  x.mock.start=r=>r.data('before')
  x.mock.stop=r=>{r.data('after');r.onstop!()}
  const progress:[number,number][]=[]
  const s=x.begin({onProgress:(elapsed,n)=>{
    progress.push([elapsed,n])
    if(elapsed===250)throw Error('observer')
    if(elapsed===500)s.stop()
  }})
  assert.deepEqual(progress,[])
  x.tick(500)
  const out=await s.done
  assert.equal(out.status,'ok')
  assert.equal(out.elapsedMs,500)
  assert.equal(await out.blob.text(),'beforeafter')
  assert.deepEqual(progress,[[250,6],[500,6]])
  x.tick(4000)
  assert.equal(progress.length,2)
  x.clean()
})

test('浏览器未交付数据时仍报告时间。最后一块通知可取消且不会发布成功',async t=>{
  const x=setup(t)
  const progress:[number,number][]=[]
  const s=x.begin({onProgress:(elapsed,n)=>{
    progress.push([elapsed,n])
    if(n)s.cancel()
  }})
  const r=x.active()
  x.tick(251)
  s.stop()
  const late=r.onstop!
  x.tick(401)
  r.data('tail');late()
  assert.equal((await s.done).status,'cancelled')
  assert.deepEqual(progress,[[250,0],[251,4]])
  x.clean()
})

test('来源改变、外部停止或混入音轨立即丢弃，不停止预览轨，不改调用者监听',async t=>{
  const x=setup(t)
  for(const reason of ['ended','inactive','removetrack','addtrack']){
    const video=new Track(),stream=new Stream([video]),audio=new Track('audio')
    let calls=0
    const caller=()=>{calls++}
    video.addEventListener('ended',caller)
    const s=beginRecording(asStream(stream))
    const r=x.active()
    r.data('partial')
    assert.notEqual(r.source,stream)
    if(reason==='ended')video.dispatchEvent(new Event(reason))
    if(reason==='inactive')stream.dispatchEvent(new Event(reason))
    if(reason==='addtrack')stream.addTrack(audio)
    if(reason==='removetrack')stream.removeTrack(video)
    await expectError(s,/预览来源/)
    assert.equal(video.stopped,0)
    assert.equal(audio.stopped,0)
    assert.deepEqual(getEventListeners(video,'ended'),[caller])
    assert.equal(calls,reason==='ended'?1:0)
    assert.deepEqual(stream.getTracks(),reason==='addtrack'?[video,audio]:reason==='removetrack'?[]:[video])
    x.clean()
  }
})

test('编码器同步报错、意外停止及启动后抛错均只结算一次，不拼接不同候选的数据',async t=>{
  const x=setup(t)
  for(const mode of ['error','stop','partial','overflow']){
    const before=x.attempts.length
    x.mock.start=r=>{
      if(mode==='error')r.onerror!()
      else if(mode==='stop')r.onstop!()
      else if(mode==='overflow')r.data('oversized')
      else{r.data('x');throw Error('start after data')}
    }
    const s=x.begin({maxBytes:3})
    await expectError(s,/中断|容量/)
    assert.equal(x.attempts.length,before+1)
    s.stop();s.cancel();x.tick(500)
    x.clean()
  }
})

test('构造、结束和回调数据异常均安全清理，错误中不回显底层异常文本',async t=>{
  const x=setup(t)
  x.mock.reject=new Set([...x.mock.declared,''])
  await expectError(x.begin(),/未能启动/)
  x.clean()
  x.mock.reject.clear()
  x.mock.stop=()=>{throw Error('synthetic-private-detail')}
  const s=x.begin()
  s.stop()
  await expectError(s,/未能正常停止/)
  assert.ok(!JSON.stringify(await s.done).includes('synthetic-private-detail'))
  x.clean()
  const other=x.begin()
  x.active().ondataavailable!({get data():Blob{throw Error('data')}})
  await expectError(other,/中断/)
  x.clean()
})

test('同源独立会话分别清理，不因另一份完成或取消而终止预览',async t=>{
  const x=setup(t)
  const first=x.begin(),a=x.active(),second=x.begin(),b=x.active()
  assert.notEqual(a.source,b.source)
  a.data('a');b.data('b')
  first.cancel()
  assert.equal((await first.done).status,'cancelled')
  assert.equal(b.state,'recording')
  assert.equal(getEventListeners(x.video,'ended').length,1)
  second.stop();b.onstop!()
  const out:RecordingResult=await second.done
  assert.equal(out.status,'ok')
  assert.equal(await out.blob.text(),'b')
  x.clean()
})

test('分块的容器可逐步补全编码信息，但不能在两块之间无声切换视频编码',async t=>{
  const x=setup(t)
  let s=x.begin(),r=x.active()
  r.data('a','video/webm')
  r.data('b','video/webm;codecs=vp8')
  r.data('c','video/webm; codecs="vp8"')
  s.stop();r.onstop!()
  const valid=await s.done
  assert.equal(valid.status,'ok')
  assert.equal(valid.mime,vp8)
  assert.equal(valid.blob.size,3)
  x.clean()
  s=x.begin();r=x.active()
  r.data('x',vp8);r.data('y',vp9)
  await expectError(s,/可识别/)
  x.clean()
})

test('进度观察器返回的异步失败被隔离，完成后不会继续通知',async t=>{
  const x=setup(t)
  let count=0
  const s=x.begin({onProgress:async()=>{count++;throw Error('observer')}}),r=x.active()
  x.tick(250);r.data('abc')
  s.stop();r.onstop!()
  assert.equal((await s.done).status,'ok')
  x.tick(1000)
  await new Promise<void>(ok=>setImmediate(ok))
  assert.equal(count,2)
  x.clean()
})

test('最终字节数与分块声称的大小不一致不能作为成功片段交付',async t=>{
  const x=setup(t)
  const s=x.begin({maxBytes:2}),r=x.active()
  const block=new Blob(['abcdef'],{type:vp8})
  Object.defineProperty(block,'size',{value:1})
  r.data(block)
  s.stop();r.onstop?.()
  await expectError(s,/中断|容量/)
  x.clean()
})
