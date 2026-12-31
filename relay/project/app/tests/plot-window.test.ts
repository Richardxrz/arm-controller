import test from 'node:test'
import assert from 'node:assert/strict'
import {PlotWindow,plotRefresh} from '../src/plotWindow.ts'
import {findFrame,type Frame} from '../src/signal.ts'
import type {LoadRow} from '../src/loads.ts'

const frames=(first:number,n:number)=>Array.from({length:n},(_,i):Frame=>{
  const k=i+first
  return {t:k/100,v:[0,-k,1,k,k%7,k===3212?999:0],cut:k===3210}
})

// 只验证图表读取范围、历史帧和失效条件，不依赖实际估算模型。
function fixture(){
  const sizes:number[]=[]
  const cache=new WeakMap<Frame,LoadRow>()
  const series=(input:Frame[])=>{
    sizes.push(input.length)
    return input.map((frame,i)=>{
      if(!cache.has(frame))cache.set(frame,{...frame,mode:frame.cut?3:1,
        hold:[input[Math.max(0,i-64)].t],extra:[],speed:[],acc:[]})
      return cache.get(frame)!
    })
  }
  return {series,sizes}
}

test('同一回放或冻结快照只展开一次，更换配置、切换片段和关闭图层后重新读取',()=>{
  const chart=new PlotWindow(),a=fixture(),b=fixture()
  const clip=frames(0,12001)
  const all=chart.read(a,clip,true)
  for(let i=0;i<20;i++)assert.equal(chart.read(a,clip,true),all)
  assert.deepEqual(a.sizes,[12001])
  assert.equal(chart.read(b,clip,true).length,12001)
  const still=clip.slice(-3250)
  const rows=chart.read(b,still,false)
  assert.equal(rows.length,3101)
  assert.equal(chart.read(b,still,false),rows)
  chart.clear()
  assert.notEqual(chart.read(b,still,false),rows)
  assert.deepEqual(b.sizes,[12001,3101,3101])
})

test('滚动裁剪、切点、单帧尖峰和重新进入视口均与完整窗口一致',()=>{
  const chart=new PlotWindow(),fast=fixture(),reference=fixture()
  const data=frames(-3000,3001)
  const verify=()=>{
    const start=findFrame(data,Math.max(0,data.at(-1)!.t-31))
    const rows=chart.read(fast,data,false)
    assert.deepEqual(rows,reference.series(data.slice(start)))
  }
  verify()
  data.push(...frames(1,3200));data.splice(0,3000)
  verify()
  for(let n=3201;n<=3530;n+=3){
    data.push(...frames(n,3))
    if(data.length>3300)data.splice(0,200)
    verify()
    assert.ok(fast.sizes.at(-1)!<=67)
  }
  const rows=chart.read(fast,data,false)
  assert.equal(rows.find(row=>row.t===32.10)?.mode,3)
  assert.equal(Math.max(...rows.map(row=>row.v[5])),999)
  data.splice(0,data.length,...frames(10_000,3250))
  verify()
  assert.ok(fast.sizes.at(-1)!>=3101)
  assert.deepEqual(chart.read(fast,[],false),[])
})

test('一批通知最多排一帧，停止跟随、不可见及卸载均会解除相应订阅',()=>{
  const samples=new Set<()=>void>(),pending=new Map<number,FrameRequestCallback>()
  const times:number[]=[]
  let next=0
  const clock=plotRefresh(fn=>{
    samples.add(fn)
    return ()=>{samples.delete(fn)}
  },now=>times.push(now),{
    request:fn=>{const id=next++;pending.set(id,fn);return id},
    cancel:id=>{pending.delete(id)}
  })
  function flush(t:number){
    const copy=[...pending.values()];pending.clear()
    copy.forEach(job=>job(t))
  }
  clock.update(false,true)
  assert.equal(samples.size+pending.size,0)
  clock.update(true,true)
  const stale=[...samples][0]
  for(let i=0;i<8;i++)stale()
  assert.equal(pending.size,1)
  flush(0)
  assert.equal(pending.size,0)
  stale();flush(16);flush(33)
  assert.deepEqual(times,[0,33])
  stale()
  clock.update(false,true)
  stale()
  assert.equal(samples.size+pending.size,0)
  clock.update(true,false)
  assert.equal(samples.size,0)
  flush(70)
  assert.deepEqual(times,[0,33,70])
  clock.update(true,true)
  assert.equal(samples.size,1)
  clock.dispose()
  stale();clock.update(true,true)
  assert.equal(samples.size+pending.size,0)
})
