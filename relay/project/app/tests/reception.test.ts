import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ingestPacket,Reception} from '../src/measure.ts'
import {DisplayClock} from '../src/display.ts'
import {defaults,home,sensorFrame} from '../src/signal.ts'

const frame=(i:number)=>[i/100,...sensorFrame(i/100)]
test('bad rows are rejected before simulation and the last good time remains monotonic',()=>{
  const r=new Reception(),events:string[]=[]
  function receive(t:number,raw:number[]){
    const result=r.push(t,raw)
    if(result==='reject')return false
    events.push(result)
    return true
  }
  const source=(list:unknown)=>ingestPacket(list,receive,r.badFrame,r.badPacket)
  assert.equal(source([frame(1),null,frame(2),frame(2),frame(1),frame(5)]),true)
  r.arrive(10)
  assert.equal(source([{junk:true},[1,2],['1',...sensorFrame(1)],[Infinity,...sensorFrame(0)],[0,...sensorFrame(0)],
    [0.058,...sensorFrame(1)],[.06,NaN,...sensorFrame(1).slice(1)],frame(4)]),false)
  r.arrive(12)
  assert.equal(source([frame(6),frame(7)]),true)
  r.arrive(30)
  assert.deepEqual(events,['ok','ok','gap','ok','ok'])
  assert.deepEqual(r.snapshot(),{samples:5,repeat:3,invalid:8,missing:2,badBatch:0,broken:1,batch:2,times:[20],p95:20})
})
test('oversized and empty batches have independent counts and no publication',()=>{
  const r=new Reception()
  for(const bad of [{},[],null,new Array(201).fill(frame(1))])
    assert.equal(ingestPacket(bad,()=>{throw Error('unexpected dispatch')},r.badFrame,r.badPacket),false)
  assert.equal(r.snapshot().badBatch,4)
  assert.equal(r.snapshot().p95,null)
  assert.equal(r.push(0.05,sensorFrame(.05)),'gap')
  assert.equal(r.snapshot().missing,4)
  assert.equal(r.push(0.06,new Array(10)),'reject')
})
test('simulated time grid is exact after long sessions; arrival window is bounded',()=>{
  const r=new Reception()
  for(let i=1;i<=20_000;i++){
    const t=i/100
    assert.equal(r.push(t,sensorFrame(t)),'ok')
    r.arrive(i*24)
  }
  assert.equal(r.snapshot().times.length,240);assert.equal(r.snapshot().p95,24)
  assert.equal(r.push(90000,sensorFrame(0)),'gap')
  assert.equal(r.push(90000.01,sensorFrame(0)),'ok')
  assert.equal(r.snapshot().broken,1)
})
test('visual interpolation never crosses an explicit cut',()=>{
  const c=new DisplayClock(), current={t:.08,v:home.map(()=>35)}
  const a={t:0,v:home.map(()=>1)},b={t:.01,v:home.map(()=>21),cut:true}
  c.arrive(.08,80)
  const d=Array(6).fill(null)
  assert.deepEqual(c.read(55,[a,b],current,d,defaults()),current.v)
  b.cut=false
  assert.ok(Math.abs(c.read(55,[a,b],current,d,defaults())[0]-11)<1e-7)
})