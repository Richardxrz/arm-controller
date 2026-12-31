import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {activitySpan,limits,PadTrace,readPad,type PadInput} from '../src/input/pad.ts'
import {centered,nudge,stickAt} from '../src/input/example.ts'

function pad(axes:number[]=[],value=0,pressed=false,index=0):PadInput{
  return {index,connected:true,timestamp:0,mapping:'standard',axes,buttons:[{value,pressed}]}
}
test('activity ignores fixed offsets, counts the threshold, and does not require device timestamps',()=>{
  const t=new PadTrace()
  t.add([pad([-.6,.4],.3)],0)
  t.add([pad([-.58,.4],.31)],40)
  t.add([pad([-.58,.4+activitySpan],.3+activitySpan)],80)
  assert.deepEqual(t.axisActivity.seen,[false,true])
  assert.equal(t.axisActivity.count,1)
  assert.equal(t.keyActivity.count,1)
  assert.deepEqual(t.presses,[0])
  assert.equal(t.updates,0)
  assert.equal(t.latest?.stamp,null)
})
test('a real press counts even with constant pressure; no stale readings or extra activity after stopping',()=>{
  const t=new PadTrace()
  t.add([pad([],0,false)],0)
  t.add([pad([],0,true)],40)
  t.add([pad([],0,false)],80)
  assert.equal(t.axisActivity.seen.length,0)
  assert.equal(t.keyActivity.count,1)
  assert.deepEqual(t.presses,[1])
  t.stop('hidden')
  t.add([pad([],0,true)],120)
  assert.equal(t.latest,null)
  assert.deepEqual(t.slots,[])
  assert.equal(t.keyActivity.count,1)
  assert.deepEqual(t.presses,[1])
  assert.equal(t.size,3)
})
test('activity spans the whole session, but the CSV contains only the rolling raw data',()=>{
  const t=new PadTrace()
  t.add([pad([.8])],0)
  t.add([pad([0])],40)
  t.add([pad([0])],limits.windowMs+80)
  assert.equal(t.axisActivity.count,1)
  assert.equal(t.size,1)
  assert.equal(t.total,3)
  assert.doesNotMatch(t.export(),/0\.800000/)
  assert.equal(t.export().trim().split('\r\n').length,3)
})
test('choose the lowest slot deterministically, refuse duplicates and a changed layout even above the cap',()=>{
  const t=new PadTrace()
  const axes=Array(limits.axes+1).fill(.2)
  const first=pad(axes,0,false,1)
  const second=pad([-.5],0,false,5)
  t.add([second,null,first],0)
  assert.equal(t.selected,1)
  assert.deepEqual(t.slots,[1,5])
  assert.equal(t.axisActivity.seen.length,limits.axes)
  assert.equal(t.latest?.limited,true)
  t.add([{...first,axes:[...axes,.1]}],40)
  assert.equal(t.reason,'replaced')
  assert.equal(t.size,1)
  const duplicate=new PadTrace()
  duplicate.add([first,second,first],0)
  assert.equal(duplicate.reason,'invalid')
  assert.equal(duplicate.size,0)
})
test('missing or malformed collections cannot become an apparently valid empty stream',()=>{
  for(const bad of [undefined,null,{length:-1},{length:.5},{length:Infinity}]){
    assert.equal(readPad({...pad([0]),axes:bad} as unknown as PadInput),null)
    assert.equal(readPad({...pad([0]),buttons:bad} as unknown as PadInput),null)
  }
  const trace=new PadTrace()
  trace.add({length:1} as unknown as PadInput[],0)
  assert.equal(trace.reason,'invalid')
  assert.equal(trace.latest,null)
})
test('example motion stays inside the unit circle and keyboard position can be reset',()=>{
  assert.deepEqual(stickAt(0,-4),{x:0,y:-1})
  assert.deepEqual(stickAt(3,4),{x:.6,y:.8})
  assert.deepEqual(stickAt(NaN,0),centered)
  let point=centered
  for(let i=0;i<12;i++)point=nudge(point,'ArrowRight')!
  assert.deepEqual(point,{x:1,y:0})
  assert.deepEqual(nudge(point,'Home'),centered)
  assert.deepEqual(nudge(centered,'ArrowUp'),{x:0,y:-.1})
  assert.equal(nudge(point,'Escape'),null)
  for(const key of ['ArrowLeft','ArrowUp','ArrowRight','ArrowDown']){
    for(let i=0;i<22;i++){
      point=nudge(point,key)!
      assert.ok(Math.hypot(point.x,point.y)<=1+1e-12)
    }
  }
})
test('the interactive example cannot poll devices, record data, pass logs or export values',()=>{
  const code=['ExamplePad.tsx','example.ts'].map(file=>readFileSync(new URL('../src/input/'+file,import.meta.url),'utf8')).join('\n')
  assert.doesNotMatch(code,/navigator|bridge|ControllerPanel|readPad|PadTrace|new File|saveInput|setInterval|[sS]torage|fetch\(|postMessage|\.export\(|\bbus\b/)
})
