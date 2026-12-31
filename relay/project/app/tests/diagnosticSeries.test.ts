import test from 'node:test'
import assert from 'node:assert/strict'
import {diagnosticSample,diagnosticSeries,nextIssue} from '../src/io/diagnosticSeries.ts'
import {encodeSourceFile,decodeSourceFile} from '../src/io/sourceFile.ts'

test('异常示例使用只读解析器，交接后保留行序、分段和到达间隔',()=>{
  const source=diagnosticSample()
  assert.equal(source.origin,'demo')
  const restored=decodeSourceFile(encodeSourceFile(source))
  for(const [i,ch] of source.channels.entries()){
    const {quality:q,path}=diagnosticSeries(ch.points)
    assert.equal(q.count,195)
    assert.deepEqual(q.issues.map(e=>e.line),[45,80,114,148,173])
    assert.deepEqual(q.issues.map(e=>e.deltaMs),[101,0,720,-35,202])
    assert.deepEqual(q.interval,{count:189,medianMs:100,p95Ms:102,jitterMs:1})
    assert.equal(q.reception?.simultaneous,11)
    assert.equal(q.sequence?.skipped,4)
    assert.equal(q.segments,6)
    assert.equal(path.match(/M/g)?.length,6)
    assert.deepEqual(diagnosticSeries(restored.channels[i].points).quality,q)
  }
})
test('箭头按行序循环查找异常，手动停在中间时也能向前和向后',()=>{
  const items=[{index:2},{index:5},{index:7}]
  assert.equal(nextIssue(items,5,1),7)
  assert.equal(nextIssue(items,2,-1),7)
  assert.equal(nextIssue(items,7,1),2)
  assert.equal(nextIssue(items,6,-1),5)
  assert.equal(nextIssue(items,6,1),7)
  assert.equal(nextIssue([],5,1),5)
})
test('密集图限制 SVG 复杂度，保留极值、首末和原记录次序',()=>{
  const pts=Array.from({length:50000},(_,i)=>({value:i===3?-Number.MAX_VALUE:Number.MAX_VALUE,time:i,line:i+1}))
  const p=diagnosticSeries(pts)
  assert.equal(p.dense,true)
  assert.ok(p.path.length<24000)
  assert.match(p.path,/^M0 0\.00V132\.00/)
  assert.doesNotMatch(p.path,/NaN|Infinity/)
  for(const i of [0,3,49999])assert.equal(p.nearest(p.x(i)),i)
  assert.equal(p.nearest(2),49999)
  assert.equal(p.nearest(-1),0)
})
test('早期断点不因仅保留最近 64 条详情而消失，空值处不连线',()=>{
  const pts=Array.from({length:84},(_,i)=>({value:i===3?NaN:0,time:i,line:i+1,cut:true}))
  const p=diagnosticSeries(pts)
  assert.equal(p.quality.issues.length,64)
  assert.equal(p.quality.issueCount,84)
  assert.equal(p.path.match(/M/g)?.length,83)
  assert.doesNotMatch(p.path,/NaN|Infinity|L/)
  assert.equal(p.y(0),.5)
  assert.throws(()=>diagnosticSeries([]))
  const single=diagnosticSeries([pts[0]])
  assert.equal(single.x(0),.5)
  assert.equal(single.nearest(1),0)
})
