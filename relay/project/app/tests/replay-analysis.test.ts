import assert from 'node:assert/strict'
import test from 'node:test'
import {asCSV,parseCSV,type Frame} from '../src/signal.ts'
import {advance,analyze,csvReady,curve,entire,interruptions,mark,nearest,seconds,selection,stamp} from '../src/replay/analysis.ts'

const sample=(t:number,v=0,cut=false):Frame=>({t,v:[v,-v,v/2,0,-1,1],cut})
const irregular=[sample(0),sample(.006,8),sample(.009,-5,true),sample(.018,2),sample(.120,-3),sample(.13,3)]

test('按真实采样时间定位，恰在两帧正中优先较早帧',()=>{
  assert.deepEqual([-.1,.003,.0031,.0064,.009,.016,.05,.108,.2].map(t=>nearest(irregular,t)),[0,0,1,1,2,3,3,4,5])
  assert.equal(stamp(59.9998),'01:00.000')
  assert.equal(stamp(120),'02:00.000')
  assert.equal(seconds(.006),'0.006 s')
  assert.equal(seconds(.000035),'0.000035 s')
})
test('区间端点不能交叉或越界，最小选段包含两个样本',()=>{
  const base=entire(irregular)
  assert.deepEqual(mark(base,'a',120,5),{a:4,b:5})
  assert.deepEqual(mark(base,'b',-1,5),{a:0,b:1})
  assert.deepEqual(mark({a:1,b:4},'b',15,5),{a:1,b:5})
  assert.deepEqual(mark({a:1,b:4},'a',-100,5),{a:0,b:4})
  assert.deepEqual(base,{a:0,b:5})
})
test('区间播放停在 B，循环在跳帧时保留余量',()=>{
  assert.equal(advance(1.25,.5,1,2,false),1.75)
  assert.equal(advance(1.25,2.5,1,2,false),2)
  assert.equal(advance(1.25,2.5,1,2,true),1.75)
  assert.equal(advance(1.25,.75,1,2,true),1)
  assert.equal(advance(0,.25,1,2,false),1.25)
  assert.equal(advance(3,.5,1,2,false),1.5)
})
test('只在区间内部计算显式分段和长间隔，慢速采样和首帧不触发',()=>{
  const events=interruptions(irregular)
  assert.deepEqual(events.map(e=>[e.kind,e.index]),[['cut',2],['gap',4]])
  const stats=analyze(irregular,{a:2,b:5},events)
  assert.equal(stats.count,4)
  assert.equal(stats.cuts,0)
  assert.equal(stats.gaps,1)
  assert.equal(stats.duration,.13-.009)
  assert.deepEqual(stats.axes[0],{axis:0,first:-5,last:3,diff:8,min:2,max:5})
  assert.equal(stats.axes[1].diff,-8)
  assert.equal(stats.axes[3].min,2)
  assert.equal(stats.axes[3].max,2)
  assert.deepEqual(interruptions([sample(0,3,true),sample(1),sample(2),sample(3)]),[])
  assert.deepEqual(interruptions([sample(0),sample(.01),sample(.02),sample(.05)]),[])
  assert.deepEqual(interruptions([sample(0),sample(.01),sample(.02),sample(.12,0,true)]).map(e=>e.kind),['cut'])
})
test('曲线在间断处分开，实际时间决定横坐标，局部放大保留原时间',()=>{
  const events=interruptions(irregular)
  const line=curve(irregular,0,entire(irregular),events,130)
  assert.equal(line.line.match(/M/g)?.length,3)
  assert.equal(line.fill.match(/Z/g)?.length,3)
  assert.equal(line.ticks.match(/M/g)?.length,2)
  assert.equal(line.gaps.match(/M/g)?.length,1)
  assert.ok(Math.abs(line.x(2)-9)<1e-8)
  const zoom=curve(irregular,0,{a:2,b:3},events)
  assert.equal(zoom.start,.009);assert.equal(zoom.span,.009)
  assert.equal(zoom.x(2),0);assert.equal(zoom.x(3),960)
  assert.equal(zoom.ticks,'')
  const flat=curve(irregular,3,entire(irregular),events)
  assert.equal(flat.y(3),50)
})
test('12001 帧压缩至有限图宽后，单帧峰值、谷值和断点不丢失',()=>{
  const frames=Array.from({length:12001},(_,i)=>sample(i/100,i===704?-70:i===709?70:0,i===6047))
  const line=curve(frames,0,entire(frames),interruptions(frames))
  assert.ok(line.line.includes(line.y(704).toFixed(2)))
  assert.ok(line.line.includes(line.y(709).toFixed(2)))
  assert.equal(line.line.match(/M/g)?.length,2)
  assert.ok(line.line.length<70000)
  const all=selection(frames,entire(frames))!
  assert.equal(parseCSV(asCSV(all)).at(-1)?.t,120)
})
test('七列 CSV 只导出选段并从零计时，原始数据与分段标记保持不变',()=>{
  const snapshot=JSON.stringify(irregular)
  const part=selection(irregular,{a:1,b:4})!
  const csv=asCSV(part)
  const restored=parseCSV(csv)
  assert.deepEqual(restored.map(f=>f.t),[0,.003,.012,.114])
  assert.deepEqual(restored.map(f=>f.v[0]),[8,-5,2,-3])
  assert.equal(csv.split('\r\n')[0],'time_s,J0_deg,J1_deg,J2_deg,J3_deg,J4_deg,J5_deg')
  assert.ok(restored.every(f=>f.cut===undefined))
  part[0].v[0]=0
  assert.equal(JSON.stringify(irregular),snapshot)
})
test('选段的毫秒舍入发生碰撞时拒绝导出，不伪造或丢弃帧',()=>{
  const dense=[sample(0),sample(.00015),sample(.01)]
  assert.equal(selection(dense,entire(dense)),null)
  assert.ok(selection(dense,{a:1,b:2}))
  assert.equal(selection(dense,{a:1,b:1}),null)
  assert.equal(selection(dense,{a:-1,b:10}),null)
})

test('选段可导出性与实际 CSV 的三位小数一致，包括平移后的半毫秒边界',()=>{
  const times=[0,.0004,.00051,.0012,.0015,.0021,.0031,.0035,.0045,.007,1.25,1.2501]
  const frames=times.map(t=>sample(t))
  for(let a=0;a<frames.length-1;a++)for(let b=a+1;b<frames.length;b++){
    const data=frames.slice(a,b+1).map(f=>({...f,t:f.t-frames[a].t}))
    let valid=true
    try{parseCSV(asCSV(data))}catch{valid=false}
    assert.equal(csvReady(frames,{a,b}),valid)
  }
})
