import test from 'node:test'
import assert from 'node:assert/strict'
import {previewLoop} from '../src/previewLoop.ts'
import {Reception} from '../src/measure.ts'

function harness(hidden=false){
  const state={hidden,recording:false,now:0,pauses:0,resumes:[] as number[],until:Infinity}
  const reception=new Reception()
  const ticks:number[]=[]
  const tasks=new Set<()=>void>()
  const sync=previewLoop((t,raw)=>{
    const status=reception.push(t,raw)
    assert.notEqual(status,'reject')
    ticks.push(Math.round(t*100))
    if(t>=state.until)state.recording=false
  },()=>reception.arrive(state.now),{
    recording:()=>state.recording,
    paused:()=>{state.pauses++},
    resumed:ms=>state.resumes.push(ms)
  },{
    now:()=>state.now,hidden:()=>state.hidden,
    repeat:fn=>{tasks.add(fn);return ()=>{tasks.delete(fn)}}
  })
  const advance=(ms:number)=>{state.now+=ms;for(const task of tasks)task()}
  const hide=(hidden:boolean)=>{state.hidden=hidden;sync()}
  return {state,reception,ticks,tasks,advance,hide,sync}
}

test('后台未录制时停表，恢复时不补采，保留真实的批次到达间隔',()=>{
  const {state,reception,ticks,tasks,advance,hide,sync}=harness()
  advance(20)
  const delayed=Array.from(tasks)[0]
  hide(true);sync()
  assert.equal(tasks.size,0)
  advance(15_000)
  delayed()
  assert.deepEqual(ticks,[1,2])
  hide(false);sync()
  assert.equal(tasks.size,1)
  assert.equal(state.pauses,1)
  assert.deepEqual(state.resumes,[15_000])
  advance(20)
  assert.deepEqual(ticks,[1,2,3,4])
  assert.deepEqual(reception.snapshot().times,[15_020])
  assert.equal(reception.count.missing,0)
})

test('初始化位于后台和反复切换均不重复创建时钟',()=>{
  const {state,ticks,tasks,advance,hide}=harness(true)
  assert.equal(tasks.size,0)
  for(let i=1;i<=10;i++){
    advance(10_000)
    hide(false);hide(false)
    assert.equal(tasks.size,1)
    advance(20)
    assert.equal(ticks.length,2*i)
    hide(true);hide(true)
    assert.equal(tasks.size,0)
  }
  assert.equal(state.resumes.length,10)
})

test('后台录制沿用原来的样本节奏与中断诊断，不将卡顿误当作停表',()=>{
  const {state,reception,ticks,tasks,advance,hide}=harness()
  state.recording=true
  advance(20)
  hide(true)
  assert.equal(tasks.size,1)
  advance(1000)
  assert.equal(ticks.length,102)
  assert.equal(reception.count.missing,0)
  advance(2500)
  assert.equal(reception.count.missing,50)
  assert.equal(reception.count.broken,1)
  assert.equal(ticks.at(-1),352)
  hide(false)
  assert.equal(state.pauses,0)
  assert.deepEqual(state.resumes,[])
  advance(20)
  assert.equal(ticks.at(-1),354)
})

test('后台一批数据中途达到录制上限后，剩余时间不会成为下一批追补样本',()=>{
  const {state,reception,ticks,tasks,advance,hide}=harness()
  state.recording=true
  state.until=.75
  hide(true)
  advance(1000)
  assert.equal(tasks.size,0)
  assert.equal(ticks.length,75)
  advance(30_000)
  hide(false);advance(20)
  assert.equal(ticks.length,77)
  assert.equal(reception.count.missing,0)
})

test('前台长阻塞仍产生明确的中断和跳帧计数',()=>{
  const {state,reception,advance}=harness()
  advance(20);advance(4500)
  assert.equal(state.pauses,0)
  assert.equal(reception.count.missing,250)
  assert.equal(reception.count.broken,1)
  assert.equal(reception.snapshot().batch,200)
})
