import test from 'node:test'
import assert from 'node:assert/strict'
import {adjacent,previewTrace} from '../src/quicklook.ts'
import {clipDemo} from '../src/signal.ts'

test('快速查看可首尾切换，空列表和单项列表不越界',()=>{
  assert.equal(adjacent(0,-1,0),-1)
  assert.equal(adjacent(0,-1,1),0)
  assert.equal(adjacent(0,-1,3),2)
  assert.equal(adjacent(2,1,3),0)
  assert.equal(adjacent(1,-1,3),0)
})

test('快速查看保留峰谷和顺序，不跨中断连线，也不改写原始数据',()=>{
  const f=[0,25,90,-90,0,1,0].map((x,i)=>({t:i/100,v:[x,x*-.5,0,0,0,0],cut:i===4}))
  const before=JSON.stringify(f)
  const r=previewTrace(f,1)
  assert.equal(r.limit,90)
  assert.equal(r.paths.length,6)
  assert.match(r.paths[0],/^M0.00 100.00L0.33 10.00L0.50 190.00M0.67 100.00/)
  assert.ok(r.paths.every(p=>(p.match(/M/g)||[]).length===2))
  assert.ok(r.paths.every(p=>!p.includes('NaN')&&!p.includes('Infinity')))
  assert.equal(JSON.stringify(f),before)
})

test('长录制按列抽样，使用真实的时间间隔并保留首末帧',()=>{
  const f=Array.from({length:12001},(_,i)=>({t:i/100,v:[i%19,i%8,i%7,i%3,0,0]}))
  const {paths,width,end}=previewTrace(f)
  assert.equal(end,120)
  assert.ok(paths.every(p=>(p.match(/[LM]/g)||[]).length<=4*width+1))
  assert.ok(paths.every(p=>p.startsWith('M0.00 ')&&p.includes('L720.00 ')))
  const uneven=clipDemo().slice(0,3)
  uneven[2].t=1
  assert.match(previewTrace(uneven,100).paths[0],/L1.00 /)
})
