import test from 'node:test'
import assert from 'node:assert/strict'
import {createStudy,encodeStudy,examine,limits,PairEditor} from '../src/coop/handoff.ts'
import {timeline} from '../src/coop/timeline.ts'
import {rules} from '../src/coop/sample.ts'
import {capacityInput} from '../../../lab/scale25.mjs'

test('4×75,000 个点恰好占 12 MiB，移动游标和编辑、撤销、重做不触发再次解析',async t=>{
  const input=await capacityInput({wideEnd:true})
  const first=1_000_000,wide=10_000_000
  const parser=t.mock.method(JSON,'parse')
  const start=performance.now()
  const study=createStudy(input,rules)
  const initial=examine(study)
  assert.equal(parser.mock.callCount(),4)
  const prepared=performance.now()
  const bytes=await encodeStudy(study)
  assert.equal(bytes.length,limits.bytes)
  assert.equal(initial.tracks.reduce((sum,s)=>sum+s.points.length,0),limits.points)
  const t0=timeline(study),editor=new PairEditor(study)
  assert.equal(t0.count,75_000)
  assert.ok(t0.initial.jointWithinBudget)
  // 配置只增长一个字节时也必须拒绝，不允许改变当前版本或撤销栈。
  assert.throws(()=>editor.setBudget('B',0,40),/12 MiB/)
  assert.throws(()=>editor.setCursor(wide),/已满.*游标/)
  const b=study.plan.lanes[1].groups[0]
  assert.throws(()=>editor.replace('B',[{...b,checks:[...b.checks,{
    referenceLine:first+60_000,localLine:first+60_000,uncertaintyMs:.1
  }]}]),/容量不足/)
  assert.equal(editor.current,study)
  assert.equal(editor.canUndo,false)
  // 释放空间后可向更大行号移动。此时旧配置放不下更长的游标，历史须保留。
  editor.setBudget('B',0,null)
  const wideRow=editor.setCursor(wide)
  assert.equal(timeline(wideRow).initial.reference.index,t0.count-1)
  assert.throws(()=>editor.undo(),/游标/)
  assert.equal(editor.current,wideRow)
  assert.equal(editor.canUndo,true)
  assert.equal(editor.canRedo,false)
  editor.setCursor(first)
  assert.equal(editor.undo(),study)
  const beforeCursor=performance.now()
  for(let k=0;k<1000;k++){
    const i=(k*7919)%(t0.count-1)
    const moved=editor.setCursor(first+i),updated=timeline(moved)
    assert.equal(updated.reports,t0.reports)
    assert.equal(updated.initial.reference.index,i)
    assert.equal(updated.initial.reference.localMs,i*100)
    assert.equal(moved.records,study.records)
    assert.equal(examine(moved).tracks,initial.tracks)
    assert.equal(examine(moved).groups,initial.groups)
  }
  const beforeEdit=performance.now()
  for(let i=0;i<32;i++){
    editor.setBudget('B',0,i%2?4:3)
    assert.equal(editor.current.records,study.records)
    assert.ok(timeline(editor.current).initial.jointWithinBudget)
  }
  for(let i=0;i<32;i++)assert.ok(timeline(editor.undo()).initial.jointWithinBudget)
  for(let i=0;i<32;i++)assert.ok(timeline(editor.redo()).initial.jointWithinBudget)
  const d=study.plan.lanes[3].groups[0]
  const checks=d.checks.map(p=>({...p,referenceLine:p.referenceLine+1,localLine:p.localLine+1}))
  editor.replace('D',[{...d,checks}])
  editor.setPolicy({maxSeparationMs:6})
  editor.setGap('B',300)
  const edited=examine(editor.current)
  for(const [j,s] of edited.tracks.entries()){
    assert.equal(s.points,initial.tracks[j].points)
    assert.equal(s.byLine,initial.tracks[j].byLine)
    assert.equal(s.points[45678],initial.tracks[j].points[45678])
    if(j!==1)assert.equal(s,initial.tracks[j])
  }
  assert.equal(parser.mock.callCount(),4)
  parser.mock.restore()
  const beforeScan=performance.now()
  const last=timeline(editor.current)
  let complete=0
  for(let i=0;i<last.count;i++)complete+=Number(last.frame(i).jointWithinBudget)
  assert.equal(complete,75000)
  t.diagnostic('总计 '+bytes.length+' 字节，来源解析 4 次。建库 '+(prepared-start).toFixed(1)+
    ' ms，1000 次游标 '+(beforeEdit-beforeCursor).toFixed(1)+' ms，编辑及历史切换 '+
    (beforeScan-beforeEdit).toFixed(1)+' ms，逐帧查看 '+(performance.now()-beforeScan).toFixed(1)+' ms。')
})
