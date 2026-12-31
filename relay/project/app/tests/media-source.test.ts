import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {openCamera,openPattern,sourceError} from '../src/media/source.ts'

class Track extends EventTarget{
  kind='video'
  readyState='live'
  stops=0
  settings:MediaTrackSettings={width:640,height:360,frameRate:29.97}
  getSettings(){return this.settings}
  stop(){this.stops++;this.readyState='ended'}
}
function stream(...tracks:Track[]){
  return Object.assign(new EventTarget(),{getTracks:()=>tracks,active:true}) as unknown as MediaStream
}
function fake(t:TestContext,key:string,value:unknown){
  const before=Object.getOwnPropertyDescriptor(globalThis,key)
  Object.defineProperty(globalThis,key,{value,configurable:true})
  t.after(()=>{if(before)Object.defineProperty(globalThis,key,before);else Reflect.deleteProperty(globalThis,key)})
}
function camera(t:TestContext,request:()=>Promise<MediaStream>){
  const calls:MediaStreamConstraints[]=[]
  const page=new EventTarget()
  const activation={isActive:true}
  fake(t,'window',page)
  fake(t,'isSecureContext',true)
  fake(t,'navigator',{userActivation:activation,mediaDevices:{
    getUserMedia:(constraints:MediaStreamConstraints)=>{calls.push(constraints);return request()},
    enumerateDevices:()=>assert.fail('不得枚举设备')
  }})
  return {calls,page,activation}
}
function deferred(){
  let resolve!:(s:MediaStream)=>void,reject!:(e:Error)=>void
  const promise=new Promise<MediaStream>((ok,fail)=>{resolve=ok;reject=fail})
  return {promise,resolve,reject}
}
const start=()=>new AbortController()

test('预先取消、非按钮调用和不安全页面均不触发媒体请求',async t=>{
  const {calls,activation}=camera(t,async()=>stream(new Track()))
  const c=start()
  c.abort()
  await assert.rejects(openCamera(c.signal),{name:'AbortError'})
  activation.isActive=false
  await assert.rejects(openCamera(start().signal),/点击/)
  activation.isActive=true
  Object.defineProperty(globalThis,'isSecureContext',{value:false,configurable:true})
  await assert.rejects(openCamera(start().signal),/安全页面/)
  assert.equal(calls.length,0)
})

test('只请求限定尺寸的无声视频，不查询设备标识，关闭与重复取消只释放一次',async t=>{
  const v=new Track()
  Object.defineProperty(v.settings,'deviceId',{get(){assert.fail('不得读设备标识')}})
  const media=stream(v)
  const {calls}=camera(t,async()=>media)
  const c=start()
  const source=await openCamera(c.signal)
  assert.deepEqual(calls,[{audio:false,video:{width:{ideal:960,max:1280},height:{ideal:540,max:720},frameRate:{ideal:24,max:30}}}])
  assert.equal(source.stream,media)
  assert.deepEqual([source.kind,source.width,source.height,source.fps],['camera',640,360,29.97])
  assert.ok(!source.signal.aborted)
  source.close();source.close();c.abort()
  assert.equal(v.stops,1)
  assert.equal(source.signal.reason.name,'AbortError')
  assert.ok(!Object.keys(source).includes('deviceId'))
})

test('取消时立即返回，迟到的流与拒绝都不改变下一次预览',async t=>{
  const a=deferred(),b=deferred(),next=new Track()
  const queue=[a.promise,b.promise,Promise.resolve(stream(next))]
  const {page}=camera(t,()=>queue.shift()!)
  const c=start(),old=openCamera(c.signal)
  c.abort(new Error('不应外传'))
  await assert.rejects(old,{name:'AbortError'})
  const hidden=openCamera(start().signal)
  page.dispatchEvent(new Event('pagehide'))
  await assert.rejects(hidden,{name:'AbortError'})
  const source=await openCamera(start().signal)
  const late=new Track(),audio=new Track()
  audio.kind='audio'
  a.resolve(stream(late,audio))
  b.reject(new DOMException('私有设备名称','NotAllowedError'))
  await Promise.resolve()
  assert.deepEqual([late.stops,audio.stops,next.stops],[1,1,0])
  assert.ok(!source.signal.aborted)
  page.dispatchEvent(new Event('pagehide'))
  assert.equal(next.stops,1)
})

test('断开、意外增加音轨或移除原轨道时，停止全部轨道并通知预览层',async t=>{
  let media:MediaStream
  camera(t,async()=>media)
  for(const event of ['ended','inactive','addtrack','removetrack','abort']){
    const c=start(),v=new Track(),audio=new Track()
    audio.kind='audio'
    media=stream(v)
    const source=await openCamera(c.signal)
    if(event==='addtrack')media.getTracks().push(audio as unknown as MediaStreamTrack)
    if(event==='removetrack')media.getTracks().pop()
    if(event==='abort')c.abort()
    else (event==='ended'?v:media).dispatchEvent(new Event(event))
    assert.equal(source.signal.aborted,true)
    assert.equal(v.stops,1)
    assert.equal(audio.stops,event==='addtrack'?1:0)
    assert.match(sourceError(source.signal.reason),event==='abort'?/取消/:/断开|轨道/)
    source.close()
    assert.equal(v.stops,1)
  }
})

test('拒绝空流、已结束的轨道、多条视频和意外音轨，均不泄漏',async t=>{
  const audio=new Track(),dead=new Track()
  audio.kind='audio'
  dead.readyState='ended'
  let media:MediaStream
  camera(t,async()=>media)
  for(const group of [[],[dead],[new Track(),new Track()],[audio,new Track()]]){
    media=stream(...group)
    await assert.rejects(openCamera(start().signal),group.includes(audio)?/音轨/:/视频轨道/)
    assert.ok(group.every(track=>track.stops===1))
  }
})

test('未知尺寸不造数，异常尺寸与超出上限的帧率拒绝接收',async t=>{
  let v=new Track()
  camera(t,async()=>stream(v))
  for(const settings of [{width:1281},{height:721},{frameRate:60},{frameRate:NaN},{width:-1},{height:1.5}]){
    v=new Track();v.settings=settings
    await assert.rejects(openCamera(start().signal),/上限/)
    assert.equal(v.stops,1)
  }
  for(const settings of [{},{width:1280,height:720,frameRate:30}]){
    v=new Track();v.settings=settings
    const p=await openCamera(start().signal)
    assert.deepEqual([p.width,p.height,p.fps],[settings.width??0,settings.height??0,settings.frameRate??0])
    p.close()
  }
})

test('权限、占用、缺失与约束错误有独立提示，拒绝回显原始信息',async t=>{
  let failure:DOMException
  camera(t,()=>{if(failure.name==='SecurityError')throw failure;return Promise.reject(failure)})
  const cases:Record<string,RegExp>={NotAllowedError:/权限/,SecurityError:/权限/,NotReadableError:/占用/,
    NotFoundError:/未找到/,OverconstrainedError:/尺寸/,AbortError:/中断/,UnknownError:/失败/}
  for(const [name,pattern] of Object.entries(cases)){
    failure=new DOMException('私有设备名称',name)
    await assert.rejects(openCamera(start().signal),(error:Error)=>{
      assert.match(sourceError(error),pattern)
      assert.doesNotMatch(error.message,/私有/)
      return true
    })
  }
  assert.doesNotMatch(sourceError(new Error('私有设备名称')),/私有/)
})

test('拒绝原因的属性不可读取或名称异常时只给通用提示',async t=>{
  const secret='测试设备信息'
  const proxy=new Proxy({},{getPrototypeOf(){throw new Error(secret)},has(){throw new Error(secret)}})
  const cases:unknown[]=[{get name(){throw new Error(secret)}},{name:{toString(){throw new Error(secret)}}},proxy,null]
  camera(t,()=>Promise.reject(cases.shift()))
  assert.equal(sourceError(proxy),'视频预览启动失败，请重试或选择合成画面。')
  for(let i=0;i<4;i++)await assert.rejects(openCamera(start().signal),{message:'视频预览启动失败，请重试或选择合成画面。'})
})

test('只读一次浏览器错误名称，区分系统中断与用户取消',async t=>{
  let reads=0
  camera(t,()=>Promise.reject({get name(){reads++;return reads===1?'AbortError':'NotFoundError'}}))
  await assert.rejects(openCamera(start().signal),{message:'摄像头启动中断，请稍后重试。'})
  assert.equal(reads,1)
  assert.equal(sourceError(new DOMException('模拟取消','AbortError')),'已取消视频预览。')
})

test('浏览器禁用媒体接口或读取接口抛错时，不会泄露浏览器详情',async t=>{
  const {calls}=camera(t,async()=>stream(new Track()))
  Object.defineProperty(navigator,'mediaDevices',{value:undefined,configurable:true})
  await assert.rejects(openCamera(start().signal),/不支持/)
  Object.defineProperty(navigator,'mediaDevices',{get(){throw new DOMException('私有详情','SecurityError')}})
  await assert.rejects(openCamera(start().signal),(error:Error)=>{
    assert.match(error.message,/权限/)
    assert.doesNotMatch(error.message,/私有详情/)
    return true
  })
  assert.equal(calls.length,0)
})

function pattern(t:TestContext,capture?: (rate:number)=>MediaStream){
  let now=0,key=0,paints=0,deviceReads=0
  const motion=Object.assign(new EventTarget(),{matches:false})
  const jobs=new Map<number,()=>void>()
  const enqueue=(run:()=>void)=>{jobs.set(++key,run);return key}
  const cancel=(id:number)=>jobs.delete(id)
  const page=Object.assign(new EventTarget(),{setTimeout:enqueue,clearTimeout:cancel})
  const clock=(ms:number)=>{
    now=ms
    const pending=[...jobs.values()]
    jobs.clear()
    for(const run of pending)run()
  }
  fake(t,'window',page)
  fake(t,'performance',{now:()=>now})
  fake(t,'matchMedia',(q:string)=>{assert.equal(q,'(prefers-reduced-motion: reduce)');return motion})
  fake(t,'requestAnimationFrame',enqueue)
  fake(t,'cancelAnimationFrame',cancel)
  fake(t,'navigator',{get mediaDevices(){deviceReads++;throw Error('禁止访问设备')}})
  const text:string[]=[],arcs:number[]=[]
  const context={
    fillRect(_x:number,_y:number,w:number){if(w===960)paints++},
    fillText(label:string){text.push(label)},
    arc(_x:number,y:number){arcs.push(y)},
    beginPath(){},lineTo(){},closePath(){},fill(){}
  }
  const canvas={getContext:()=>context,captureStream:capture,width:0,height:0} as unknown as HTMLCanvasElement
  t.after(()=>assert.equal(deviceReads,0))
  return {canvas,clock,jobs,text,arcs,motion,page,paints:()=>paints}
}

test('无 captureStream 仍显示本地画布，按单调时间节流，取消后不再计时',t=>{
  const p=pattern(t),c=start()
  const source=openPattern(p.canvas,c.signal)
  assert.equal(source.kind,'pattern')
  assert.equal(source.stream,null)
  assert.deepEqual([p.canvas.width,p.canvas.height,source.fps],[960,540,24])
  assert.ok(p.text.includes('00:00'))
  for(let i=1;i<=120;i++)p.clock(1000*i/120)
  assert.equal(p.paints(),25)
  assert.ok(p.text.includes('00:01'))
  assert.notEqual(p.arcs[0],p.arcs.at(-6))
  assert.ok(Math.min(...p.arcs)-65>=110)
  p.clock(61000)
  assert.ok(p.text.includes('01:01'))
  c.abort()
  assert.equal(p.jobs.size,0)
  p.clock(62000)
  assert.ok(!p.text.includes('01:02'))
  assert.ok(source.signal.aborted)
})

test('减少动态效果只刷新整秒时间，偏好切换不叠加动画，断开时清理',t=>{
  const v=new Track()
  const media=stream(v)
  const p=pattern(t,rate=>{assert.equal(rate,24);return media})
  p.motion.matches=true
  const source=openPattern(p.canvas,start().signal)
  assert.equal(source.stream,media)
  assert.equal(source.fps,1)
  p.clock(1000);p.clock(2000)
  assert.equal(p.paints(),3)
  assert.deepEqual(p.arcs.slice(0,6),p.arcs.slice(-6))
  assert.ok(p.text.includes('00:02'))
  p.motion.matches=false
  p.motion.dispatchEvent(new Event('change'))
  assert.equal(p.jobs.size,1)
  assert.equal(source.fps,24)
  p.clock(2050)
  assert.notEqual(p.arcs[0],p.arcs.at(-6))
  v.dispatchEvent(new Event('ended'))
  assert.equal(v.stops,1)
  assert.equal(p.jobs.size,0)
  p.motion.dispatchEvent(new Event('change'))
  assert.equal(p.jobs.size,0)
  assert.match(sourceError(source.signal.reason),/断开/)
})

test('浏览器拒绝从画布捕获时仍能预览，页面离开后停止',t=>{
  const p=pattern(t,()=>{throw new DOMException('不支持','NotSupportedError')})
  const source=openPattern(p.canvas,start().signal)
  assert.equal(source.stream,null)
  p.page.dispatchEvent(new Event('pagehide'))
  assert.equal(p.jobs.size,0)
  assert.ok(source.signal.aborted)
})

test('合成入口也拒绝附带音轨，预先取消不碰画布',t=>{
  const v=new Track(),a=new Track()
  a.kind='audio'
  const p=pattern(t,()=>stream(v,a))
  const c=start()
  c.abort()
  assert.throws(()=>openPattern(p.canvas,c.signal),{name:'AbortError'})
  assert.equal(p.canvas.width,0)
  assert.throws(()=>openPattern(p.canvas,start().signal),/音轨/)
  assert.equal(p.jobs.size,0)
  assert.deepEqual([v.stops,a.stops],[1,1])
})
