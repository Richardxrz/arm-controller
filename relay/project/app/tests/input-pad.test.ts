import {test} from 'node:test'
import assert from 'node:assert/strict'
import {PadTrace,readPad,axisView,limits,type PadInput} from '../src/input/pad.ts'
import {readFileSync} from 'node:fs'

const device=(index=0,ms=10):PadInput=>({index,connected:true,mapping:'standard',timestamp:ms,
  axes:[.05,-.75,1,-1],buttons:[{pressed:true,value:1},{pressed:false,value:.1}]})
test('untrusted gamepad input never leaks a hardware ID or unrelated fields',()=>{
  const p=device()
  Object.defineProperty(p,'id',{get(){throw Error('identity read')}})
  const r=readPad(p)!
  assert.equal(r.slot,0);assert.equal(r.standard,true)
  assert.deepEqual(r.axes,p.axes);assert.deepEqual(r.buttons,[1,.1]);assert.deepEqual(r.pressed,[true,false])
  assert.equal(Object.hasOwn(r,'id'),false)
  for(const change of [{connected:false},{index:8},{index:-1},{axes:[NaN]},{axes:[-1.01]},
    {buttons:[{value:Infinity,pressed:false}]},{buttons:[{value:-.05,pressed:true}]},{buttons:[],axes:[]}]){
    assert.equal(readPad({...p,...change}),null)
  }
  const large=readPad({...p,axes:Array(20).fill(.5),buttons:Array(33).fill(p.buttons[0])})!
  assert.ok(large.limited);assert.equal(large.axes.length,16);assert.equal(large.buttons.length,32)
})
test('a selected slot is never substituted and disconnect clears the visible controls',()=>{
  const s=new PadTrace()
  s.add([null],0);assert.equal(s.live,true);assert.equal(s.latest,null)
  s.add([null,device(1)],240)
  assert.equal(s.selected,1)
  s.add([device(0),device(1)],300)
  assert.equal(s.selected,1);assert.deepEqual(s.slots,[0,1])
  s.add([device()],350);assert.equal(s.reason,'disconnect');assert.equal(s.latest,null)
  s.add([null,device(1)],400);assert.equal(s.live,false);assert.equal(s.size,2)
  assert.ok(!s.export().includes('gamepad-1'))
  const b=new PadTrace(1);b.add([device(),device(1)],0);assert.equal(b.latest!.slot,1)
  b.stop('hidden');b.add([device(),device(1)],400);assert.equal(b.latest,null);assert.equal(b.size,1)
})
test('layout changed, corrupt inputs and reversed device clocks end the run',()=>{
  for(const [patch,reason] of [[{timestamp:1},'replaced'],[{axes:[0,0]},'replaced'],[{axes:[Infinity]},'invalid']] as const){
    const t=new PadTrace()
    t.add([device()],0);t.add([{...device(),...patch}],100)
    assert.equal(t.reason,reason);assert.equal(t.size,1);assert.equal(t.latest,null)
  }
  const n=new PadTrace();assert.throws(()=>n.export())
  n.add([device(0,0)],0);n.add([device(0,0)],38)
  assert.equal(n.updates,0);assert.equal(n.latest?.stamp,null)
})
test('dead zone only affects the preview, time is relative to the page, original values retained',()=>{
  assert.equal(axisView(.05,.1),0)
  assert.equal(axisView(-.1,.1),0)
  assert.equal(axisView(-1,.1),-1)
  assert.ok(Math.abs(axisView(.55,.1)-.5)<1e-10)
  const t=new PadTrace()
  for(const ms of [700,702,732,765,764,802,900])t.add([device(0,100)],ms)
  assert.equal(t.size,5);assert.equal(t.span,200);assert.equal(t.updates,0)
  assert.deepEqual(t.timing(),{p95:98,max:98})
  const csv=t.export()
  assert.equal(csv.split('\r\n').length,32)
  assert.ok(csv.startsWith('time_ms,source,channel,value,unit\r\n0.000,gamepad-1,axis-0,0.050000,ratio\r\n'))
  assert.ok(csv.endsWith('200.000,gamepad-1,button-1,0.100000,ratio\r\n'))
  assert.equal(csv.includes('100.000,'),false)
})
test('multi-hour observation uses a fixed memory window and preserves the time origin',()=>{
  const t=new PadTrace()
  for(let i=0;i<=100_000;i++)t.add([device()],i*40)
  assert.equal(t.size,751);assert.equal(t.span,30000)
  assert.ok(t.size<=limits.capacity)
  assert.ok(t.export().startsWith('time_ms,source,channel,value,unit\r\n3970000.000,'))
  t.add([device()],5000000);assert.equal(t.size,1);assert.equal(t.timing().p95,null)
})
test('observation is intentionally separated from simulated inputs and hardware output',()=>{
  const s=['InputLab.tsx','pad.ts'].map(k=>readFileSync(new URL('../src/input/'+k,import.meta.url),'utf8')).join('\n')
  assert.doesNotMatch(s,/vibrationActuator|playEffect|sendReport|requestDevice|\.ingest\(|\.setManual\(|\.apply\(|\.localStorage|\.sessionStorage|\.id\b/)
})
test('capture observed key transitions between paints without double counting a held button',()=>{
  const trace=new PadTrace()
  const p=device(),up={...p,buttons:[{pressed:false,value:0},p.buttons[1]]}
  for(const [i,state] of [up,p,p,up,p,up].entries())trace.add([state],i*35)
  assert.deepEqual(trace.presses,[2,0])
  assert.deepEqual(trace.latest?.pressed,[false,false])
  trace.stop('disconnect')
  assert.equal(trace.latest,null)
  assert.equal(trace.size,6)
})
