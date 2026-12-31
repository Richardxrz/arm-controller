import test from 'node:test'
import assert from 'node:assert/strict'
import {SourceShelf,maxPoints,maxSources,sourceCapacity,sourcePoints} from '../src/io/sourceShelf.ts'
import type {SourcePoint,SourceSnapshot} from '../src/io/sourceData.ts'

function sample(...lengths:number[]):SourceSnapshot{
  // 容量只与各通道长度有关。复用合成读数，避免生成数十万个对象。
  const point:SourcePoint={line:1,time:0,value:0}
  return {
    kind:'log',origin:'snapshot',name:'合成记录',identity:'',status:'',clock:'',note:'',
    events:[{message:'测试事件',alert:true}],
    channels:lengths.map((length,i)=>({
      id:String(i),name:'通道 '+i,unit:'',current:null,points:Array<SourcePoint>(length).fill(point)
    }))
  }
}

test('空库显示完整剩余额度，没有候选时不虚构本次用量',()=>{
  const shelf=new SourceShelf()
  assert.deepEqual(sourceCapacity(shelf.read()),{
    usedPoints:0,remainingSources:8,remainingPoints:300_000,requiredSources:0,requiredPoints:0,
    overSources:0,overPoints:0,canAdd:true,reason:''
  })
  assert.equal(sourcePoints(sample(2,0,5)),7)
  const id=shelf.add(sample(2,0,5))
  const next=sourceCapacity(shelf.read(),sample(10,6))
  assert.equal(next.usedPoints,7)
  assert.equal(next.remainingSources,maxSources-1)
  assert.equal(next.remainingPoints,maxPoints-7)
  assert.equal(next.requiredSources,1)
  assert.equal(next.requiredPoints,16)
  assert.equal(next.canAdd,true)
  assert.equal(shelf.read()[0].id,id)
})

test('实时来源、无通道与全空通道均被拒绝，异常事件不占点数',()=>{
  const shelf=new SourceShelf()
  const before=shelf.read()
  // 查看容量允许省略候选，但运行时丢失参数的加入调用必须拒绝。
  assert.throws(()=>Reflect.apply(shelf.add,shelf,[]),/有效读数/)
  assert.equal(shelf.read(),before)
  for(const source of [sample(),sample(0,0),{...sample(1),origin:'live' as const}]){
    const preview=sourceCapacity(before,source)
    assert.equal(preview.canAdd,false)
    assert.match(preview.reason,source.origin==='live'?/实时通道/:/有效读数/)
    assert.throws(()=>shelf.add(source),{message:preview.reason})
    assert.equal(shelf.read(),before)
  }
})

test('恰好用满点数时仍可加入，之后超出一个点也不覆盖旧快照',()=>{
  const shelf=new SourceShelf()
  const first=shelf.add(sample(maxPoints-2))
  const two=sample(1,1)
  assert.equal(sourceCapacity(shelf.read(),two).canAdd,true)
  shelf.add(two)
  const before=shelf.read()
  const full=sourceCapacity(before)
  assert.equal(full.remainingSources,maxSources-2)
  assert.equal(full.remainingPoints,0)
  assert.equal(full.canAdd,false)
  const extra=sourceCapacity(before,sample(1))
  assert.equal(extra.overSources,0)
  assert.equal(extra.overPoints,1)
  assert.equal(extra.reason,'快照空间不足，超出 1 点。')
  assert.throws(()=>shelf.add(sample(1)),{message:extra.reason})
  assert.equal(shelf.read(),before)
  shelf.remove(first)
  assert.equal(shelf.read()[0].source,two)
  assert.equal(sourceCapacity(shelf.read(),sample(maxPoints-2)).canAdd,true)
})

test('只满份数、两项恰好用满和同时超限分别准确提示',()=>{
  const shelf=new SourceShelf()
  for(let i=0;i<maxSources;i++)shelf.add(sample(1))
  const next=sample(1)
  const onlySlots=sourceCapacity(shelf.read(),next)
  assert.equal(onlySlots.remainingPoints,maxPoints-maxSources)
  assert.equal(onlySlots.overSources,1)
  assert.equal(onlySlots.overPoints,0)
  assert.equal(onlySlots.reason,'快照空间不足，超出 1 份。')
  assert.throws(()=>shelf.add(next),{message:onlySlots.reason})
  shelf.remove(shelf.read()[0].id)
  const fillsBoth=sample(maxPoints-maxSources+1)
  assert.equal(sourceCapacity(shelf.read(),fillsBoth).canAdd,true)
  shelf.add(fillsBoth)
  const before=shelf.read()
  const large=sample(1234,1)
  const over=sourceCapacity(before,large)
  assert.equal(over.remainingPoints,0)
  assert.equal(over.remainingSources,0)
  assert.equal(over.overSources,1)
  assert.equal(over.overPoints,1235)
  assert.equal(over.reason,'快照空间不足，超出 1 份、1,235 点。')
  assert.throws(()=>shelf.add(large),{message:over.reason})
  assert.equal(shelf.read(),before)
})

test('单份超限不会提示用户移除旧副本来解决',()=>{
  const shelf=new SourceShelf()
  const huge=sample(maxPoints,1)
  const state=sourceCapacity(shelf.read(),huge)
  assert.equal(state.canAdd,false)
  assert.equal(state.overPoints,1)
  assert.match(state.reason,/超出 1 点.*单独.*300,000 点/)
  assert.throws(()=>shelf.add(huge),{message:state.reason})
  assert.equal(shelf.read().length,0)
})

test('两处预览同步更新，旧预览提交时复核并允许原样重试',()=>{
  const shelf=new SourceShelf()
  const candidate=sample(2,3)
  const first=shelf.add(sample(maxPoints-5))
  const before=shelf.read()
  const original=sourceCapacity(before,candidate)
  assert.equal(original.canAdd,true)
  const notices:boolean[]=[],counts:number[]=[]
  const stopPreview=shelf.subscribe(()=>notices.push(sourceCapacity(shelf.read(),candidate).canAdd))
  const stopCenter=shelf.subscribe(()=>counts.push(sourceCapacity(shelf.read()).remainingPoints))
  const addedElsewhere=shelf.add(sample(1))
  const full=shelf.read()
  assert.throws(()=>shelf.add(candidate),/超出 1 点/)
  assert.equal(shelf.read(),full)
  assert.equal(before.length,1)
  assert.deepEqual(sourceCapacity(before,candidate),original)
  shelf.remove(addedElsewhere)
  shelf.remove(addedElsewhere)
  const current=shelf.add(candidate)
  assert.deepEqual(shelf.read().map(item=>item.id),[current,first])
  assert.equal(shelf.read()[0].source,candidate)
  assert.equal(current,addedElsewhere+1)
  shelf.clear()
  shelf.clear()
  assert.deepEqual(notices,[false,true,false,true])
  assert.deepEqual(counts,[4,5,0,maxPoints])
  stopPreview();stopCenter()
  shelf.add(sample(1))
  assert.equal(counts.length,4)
  assert.equal(notices.length,4)
})

test('预检仅读取通道长度，不遍历点数组或接触内容',()=>{
  const source=sample(maxPoints)
  const channel=source.channels[0]
  const points=new Proxy(channel.points,{get(target,key){
    assert.equal(key,'length')
    return target.length
  }})
  const snapshot={...source,channels:[{...channel,points}]}
  const shelf=new SourceShelf()
  assert.equal(sourceCapacity(shelf.read(),snapshot).requiredPoints,maxPoints)
  shelf.add(snapshot)
  assert.equal(sourceCapacity(shelf.read()).remainingPoints,0)
})
