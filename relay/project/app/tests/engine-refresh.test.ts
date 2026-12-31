import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {sensorFrame} from '../src/signal.ts'

function fakeBrowser(t:TestContext){
  let time=0,next=0
  const jobs=new Map<number,{delay:number;run:()=>void}>()
  const doc=Object.assign(new EventTarget(),{hidden:false,documentElement:new EventTarget()})
  const win=Object.assign(new EventTarget(),{
    location:{protocol:'https:'},
    setInterval(run:()=>void,delay:number){const id=next++;jobs.set(id,{delay,run});return id},
    clearInterval(id:number){jobs.delete(id)},
    setTimeout(){return ++next}
  })
  for(const [name,value] of Object.entries({window:win,document:doc,performance:{now:()=>time}})){
    const old=Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{value,configurable:true})
    t.after(()=>{if(old)Object.defineProperty(globalThis,name,old);else Reflect.deleteProperty(globalThis,name)})
  }
  function fire(delay:number,elapsed=0){
    time+=elapsed
    for(const {delay:ms,run} of [...jobs.values()])if(ms===delay)run()
  }
  function hide(hidden:boolean){
    doc.hidden=hidden
    doc.dispatchEvent(new Event('visibilitychange'))
  }
  const delays=()=>[...jobs.values()].map(t=>t.delay).sort((a,b)=>a-b)
  return {doc,win,fire,hide,delays}
}

test('采样、实时读数和速率分开通知，状态变化与录制仍然即时更新',async t=>{
  const {fire,hide,delays}=fakeBrowser(t)
  const {bus}=await import('../src/engine.ts')
  bus.start();bus.start()
  assert.equal(bus.backend,'在线预览')
  assert.deepEqual(delays(),[20])
  let structural=0,live=0,status=0,batches=0
  const stateOff=bus.subscribe(()=>structural++)
  const liveOff=bus.liveSubscribe(()=>live++)
  const statusOff=bus.statusSubscribe(()=>status++)
  const sampleOff=bus.sampleSubscribe(()=>batches++)
  assert.deepEqual(delays(),[20,100,1000])
  for(let k=1;k<=500;k++){
    fire(20,20)
    if(k%5===0)fire(100)
    if(k%50===0)fire(1000)
  }
  assert.equal(bus.rate,100)
  assert.equal(bus.running,true)
  assert.equal(batches,500)
  assert.equal(live,100)
  assert.equal(structural,1) // 首次到样，后续正常采样不唤醒全局树。
  assert.equal(status,11)
  liveOff()
  assert.deepEqual(delays(),[20,1000])
  const samples=bus.reception.count.samples
  hide(true)
  assert.deepEqual(delays(),[])
  fire(20,15_000)
  assert.equal(bus.reception.count.samples,samples)
  assert.ok(bus.entries[0].msg.includes('页面隐藏'))
  hide(false)
  assert.deepEqual(delays(),[20,1000])
  assert.ok(bus.entries[0].msg.includes('15.0 秒'))
  fire(20,20)
  assert.equal(bus.reception.count.samples,samples+2)
  assert.equal(bus.reception.count.missing,0)
  assert.equal(bus.samples.at(-2)?.cut,true)
  assert.equal(bus.reception.snapshot().times.at(-1),15020)
  assert.equal(batches,501)
  bus.beginCapture()
  assert.ok(bus.record)
  hide(true)
  assert.deepEqual(delays(),[20])
  fire(20,1000)
  assert.equal(bus.record.length,101)
  fire(20,2500)
  assert.equal(bus.reception.count.missing,50)
  assert.equal(bus.record[101].cut,true)
  assert.equal(bus.record.length,301)
  assert.equal(batches,501)
  hide(false)
  bus.stopCapture()
  assert.equal(bus.captures[0].frames.length,301)
  assert.equal(bus.record,null)
  statusOff();stateOff();sampleOff()
  assert.deepEqual(delays(),[20])
  fire(20,20)
  assert.equal(batches,501)
})

test('旧 Qt 只消费注入的桥接批次，网页后台策略不改动批次或中断',async t=>{
  const {doc,win,delays}=fakeBrowser(t)
  let batches:(data:number[][])=>void=()=>assert.fail('未连接')
  let begun=0
  Object.assign(win,{
    qt:{webChannelTransport:{}},
    QWebChannel:class {
      constructor(_transport:unknown,ready:(channel:unknown)=>void){
        ready({objects:{relay:{
          stream:{connect:(fn:typeof batches)=>{batches=fn}},
          begin:()=>{begun++},saved:{connect:()=>{}}
        }}})
      }
    }
  })
  Object.assign(doc,{
    createElement:()=>({}),head:{appendChild:(script:{onload:()=>void})=>script.onload()}
  })
  doc.hidden=true
  const {startBridge}=await import('../src/bridge.ts?relay-test-qt')
  const received:number[]=[]
  let backend='',calls=0
  const unexpected=()=>assert.fail('Qt 批次不应调用浏览器模拟流程')
  const sync=startBridge((time:number)=>{received.push(time);return true},(name:string)=>{backend=name},
    unexpected,()=>calls++,unexpected,unexpected,{paused:unexpected,resumed:unexpected,recording:unexpected})
  assert.equal(sync,undefined)
  assert.equal(backend,'Qt 6 · C++')
  assert.equal(begun,1)
  batches([[.01,...sensorFrame(.01)],[.04,...sensorFrame(.04)]])
  assert.deepEqual(received,[.01,.04])
  assert.equal(calls,1)
  assert.deepEqual(delays(),[])
})

test('本地文件预览保留离线名称',async t=>{
  const {win,doc}=fakeBrowser(t)
  win.location.protocol='file:'
  doc.hidden=true
  const {startBridge}=await import('../src/bridge.ts?relay-test-file')
  const noop=()=>{}
  let backend=''
  startBridge(()=>true,(text:string)=>{backend=text},noop,noop,noop,noop,
    {recording:()=>false,paused:noop,resumed:noop})
  assert.equal(backend,'离线预览')
})
