import test from 'node:test'
import assert from 'node:assert/strict'
import {SourceHistory} from '../src/io/sourceHistory.ts'
import {defaults,initialDevices,type Device} from '../src/signal.ts'

const frame=()=>({
  sources:{'stm.0':0,'stm.1':0,'esp.0':20,'esp.1':2,'keys.0':4,'key:private':32},
  routes:defaults(),manual:Array(6).fill(null),running:true,rate:100,
  last:{v:Array(6).fill(0)},reception:{count:{samples:5,missing:81,repeat:8}}
})
const device=(id:string):Device=>initialDevices().find(d=>d.id===id)!

test('板卡各自维护诊断数值，零、未启用和失去读数不会混为一类',()=>{
  const stm=new SourceHistory(),esp=new SourceHistory(),f=frame(),d=device('stm')
  const start=stm.read(d,f,0)
  assert.equal(start.status,'读数为零')
  assert.equal(start.channels[0].current,0)
  assert.equal(start.events.length,0)
  assert.ok(!JSON.stringify(start).includes('missing'))
  const other=esp.read(device('esp'),f,100)
  assert.equal(other.channels[0].current,20)
  d.active=false
  const off=stm.read(d,f,100)
  assert.equal(off.status,'已停用')
  assert.equal(off.channels[0].current,null)
  assert.equal(off.channels[0].points.length,1)
  d.active=true
  const next=stm.read(d,f,200)
  assert.equal(next.channels[0].points.length,2)
  assert.ok(next.channels[0].points[1].cut)
  assert.ok(next.events.some(e=>e.message==='已停用'))
  f.running=false
  const stale=stm.read(d,f,300)
  assert.equal(stale.channels[0].current,null)
  assert.equal(stale.status,'等待采样')
  assert.equal(esp.read(device('esp'),frame(),400).events.length,0)
})

test('窗口通道只含映射前读数，隐藏时不读取，不保存输入文本和其他通道',()=>{
  const h=new SourceHistory(),f=frame(),d=device('keys')
  const first=h.read(d,f,0)
  assert.equal(first.kind,'window')
  assert.equal(first.channels[0].current,4)
  assert.doesNotMatch(JSON.stringify(first),/private/)
  const hidden=h.read(d,f,200,true)
  assert.equal(hidden.channels[0].current,null)
  assert.equal(hidden.channels[0].points.length,1)
  assert.ok(h.read(d,f,400).channels[0].points.at(-1)?.cut)
  h.pause()
  assert.ok(h.read(d,f,500).channels[0].points.at(-1)?.cut)
  h.clear()
  assert.equal(h.read(d,f,600).channels[0].points.length,1)
})

test('诊断历史有界，同一帧不重复，时间重置不混合两个历史窗口',()=>{
  const h=new SourceHistory(),d=device('stm'),f=frame()
  for(let i=0;i<500;i++)h.read(d,f,i*100)
  const rows=h.read(d,f,49900).channels[0].points
  assert.equal(rows.length,301)
  assert.equal(rows.at(-1)!.time-rows[0].time,30000)
  const reset=h.read(d,f,0)
  assert.equal(reset.channels[0].points.length,1)
  assert.ok(reset.events.some(event=>event.message.includes('时钟已重置')))
})
