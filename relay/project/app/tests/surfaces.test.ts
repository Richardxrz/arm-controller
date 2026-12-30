import test from 'node:test'
import assert from 'node:assert/strict'
import {finishes,sheetOpacity,storedFinish,isFinish} from '../src/finish.ts'
import {evaluate,standard,withShoulder,exportMass} from '../assembly/physical.ts'
import {clipDemo,parseCSV} from '../src/signal.ts'
import {readFileSync} from 'node:fs'
import {offsets as origin} from '../src/geometry.ts'

test('八款显示预设不写入机械参数，电机和法兰始终为不透明金属',()=>{
  assert.equal(storedFinish(),'粉晶')
  for(const k of ['none',null,undefined,'constructor','__proto__'])assert.ok(!isFinish(k))
  assert.equal(Object.keys(finishes).length,8)
  for(const name of Object.keys(finishes)){
    assert.ok(isFinish(name))
    const f=finishes[name]
    assert.deepEqual(Object.keys(f),['color','metal','rough'])
    assert.equal(f.color.length,4)
    for(const v of [...f.metal,...f.rough])assert.ok(0<=v&&v<=1)
    assert.equal(sheetOpacity(name,1),1);assert.equal(sheetOpacity(name,3),1)
    for(const i of [0,2])assert.equal(sheetOpacity(name,i)<1,name==='烟晶'||name==='冰晶'||name==='粉晶')
  }
})

test('J5 俯仰不改变定子合成质心与惯量，J4 滚转会改变 J5 的惯量方向',()=>{
  const a=[20,-15,53,42,-17,-88]
  for(const mask of [standard,withShoulder]){
    const x=evaluate(a,mask,origin)
    assert.deepEqual(x,evaluate([...a.slice(0,5),72],mask,origin))
    assert.notDeepEqual(x.tensor,evaluate([...a.slice(0,4),60,a[5]],mask,origin).tensor)
    assert.ok(Math.abs(x.kg-(mask===standard?1.982:2.878))<1e-10)
    assert.ok(x.tensor.slice(0,3).every(i=>i>0))
  }
  assert.throws(()=>evaluate(a,0,origin));assert.throws(()=>evaluate(a,4,origin))
  assert.throws(()=>evaluate([NaN,...a.slice(1)],standard,origin))
  assert.throws(()=>evaluate(a.slice(1),standard,origin))
})

test('导出质量表和六轴 CSV 是两种不同的数据',()=>{
  const f=clipDemo(),mass=exportMass(f,standard,origin)
  assert.equal(mass.trim().split('\n').length,f.length+1)
  assert.throws(()=>parseCSV(mass))
  const demo=parseCSV(readFileSync(new URL('../../Relay-demo.csv',import.meta.url),'utf8'))
  assert.equal(demo.length,1601);assert.equal(demo.at(-1)?.t,16)
})
