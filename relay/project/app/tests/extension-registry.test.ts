import test from 'node:test'
import assert from 'node:assert/strict'
import {ExtensionRegistry,matchingEntry,registry,registryLimit,type State} from '../src/extensions/registry.ts'
import type {ExtensionSpec} from '../src/extensions/manifest.ts'

function spec(name='温室 A',title='当前温度 (°C)'){
  return {
    format:'relay-extension',schema:1,name,
    cards:[{title,quantity:'temperature',display:'summary',stat:'last',tint:'teal'}]
  } satisfies ExtensionSpec
}
const stale='扩展列表已变化，请重新预览后再操作。'

test('实例相互独立，订阅接口可直接解构，读操作保持快照引用',()=>{
  const r=new ExtensionRegistry(),other=new ExtensionRegistry()
  const {read,subscribe}=r
  const start=read(),events:State[]=[]
  assert.deepEqual(start,{entries:[],revision:0,canUndo:false,canRedo:false})
  assert.equal(start,read())
  const off=subscribe(()=>events.push(read()))
  const id=r.install(spec(),start.revision)
  assert.equal(events.length,1)
  assert.equal(events[0],read())
  assert.equal(events[0].entries[0].id,id)
  assert.equal(events[0].entries[0].enabled,true)
  assert.equal(events[0].canUndo,true)
  assert.equal(events[0].canRedo,false)
  assert.deepEqual(other.read(),start)
  assert.ok(registry instanceof ExtensionRegistry)
  off();off()
  r.clear()
  assert.equal(events.length,1)
})

test('只保留独立且逐层冻结的模板，调用方和读取方都无法改写历史',()=>{
  const r=new ExtensionRegistry(),input=spec()
  const id=r.install(input,0)
  const initial=r.read(),entry=initial.entries[0]
  for(const value of [initial,initial.entries,entry,entry.spec,entry.spec.cards,entry.spec.cards[0]])
    assert.ok(Object.isFrozen(value))
  assert.notEqual(entry.spec,input)
  assert.notEqual(entry.spec.cards[0],input.cards[0])
  input.name='外部改名'
  input.cards[0].title='外部标题'
  input.cards.length=0
  assert.equal(Reflect.set(entry.spec,'name','越权改写'),false)
  assert.equal(Reflect.set(entry.spec.cards[0],'title','越权改写'),false)
  assert.equal(Reflect.set(initial.entries,'length',0),false)
  assert.deepEqual(entry,{id,spec:spec(),enabled:true})
  r.remove(id,initial.revision)
  r.undo(r.read().revision)
  assert.deepEqual(r.read().entries,[{id,spec:spec(),enabled:true}])
})

test('名称匹配与写入使用相同的 NFKC、空格和大小写规则，停用后仍占用名称',()=>{
  const r=new ExtensionRegistry()
  const id=r.install(spec(),0)
  r.setEnabled(id,false,r.read().revision)
  const state=r.read()
  assert.equal(matchingEntry(state.entries,'　温室   ａ　'),state.entries[0])
  assert.equal(matchingEntry(state.entries,'温室 B'),undefined)
  assert.throws(()=>r.install(spec('温室 ａ'),state.revision),/同名/)
  assert.equal(r.read(),state)
  r.replace(id,spec('温室 a','其他温度'),state.revision)
  assert.deepEqual(r.read().entries,[{id,spec:spec('温室 a','其他温度'),enabled:false}])
})

test('替换不改变编号、排序和启用状态，不能占用另一项的名称',()=>{
  const r=new ExtensionRegistry()
  const a=r.install(spec(),0)
  const b=r.install(spec('温室 B'),r.read().revision)
  r.setEnabled(a,false,r.read().revision)
  const before=r.read()
  assert.throws(()=>r.replace(a,spec('温室 b'),before.revision),/同名/)
  assert.equal(r.read(),before)
  const renamed=spec('温室 C')
  r.replace(a,renamed,before.revision)
  const after=r.read()
  assert.deepEqual(after.entries,[{id:a,spec:renamed,enabled:false},{id:b,spec:spec('温室 B'),enabled:true}])
  r.undo(after.revision)
  assert.deepEqual(r.read().entries,before.entries)
  r.redo(r.read().revision)
  assert.deepEqual(r.read().entries,after.entries)
})

test('第八项后拒绝新增，允许原位替换，移除腾出位置且不回收旧编号',()=>{
  const r=new ExtensionRegistry()
  assert.equal(registryLimit,8)
  const ids=Array.from({length:registryLimit},(_,i)=>r.install(spec('温室 '+i),r.read().revision))
  r.setEnabled(ids[0],false,r.read().revision)
  const full=r.read()
  assert.throws(()=>r.install(spec(),full.revision),/8/)
  assert.equal(r.read(),full)
  r.replace(ids[0],spec(),full.revision)
  assert.equal(r.read().entries[0].enabled,false)
  r.remove(ids[3],r.read().revision)
  const next=r.install(spec('温室 3'),r.read().revision)
  assert.ok(next>Math.max(...ids))
  assert.equal(r.read().entries.length,registryLimit)
})

test('写入都以预览时的版本为准，重复、无变化和非法请求也必须先拒绝旧版本',()=>{
  const r=new ExtensionRegistry()
  const id=r.install(spec(),0)
  const now=r.read()
  for(const write of [
    ()=>r.install(spec(),0),()=>r.replace(-1,spec(),0),()=>r.remove(id,0),
    ()=>r.setEnabled(id,true,0),()=>r.undo(0),()=>r.redo(0),
    ()=>r.install(spec(),NaN),()=>r.remove(id,'1' as unknown as number)
  ]){
    assert.throws(write,{message:stale})
    assert.equal(r.read(),now)
  }
  for(const write of [
    ()=>r.remove(-1,now.revision),()=>r.setEnabled(id,1 as unknown as boolean,now.revision),
    ()=>r.replace(NaN,spec(),now.revision),()=>r.setEnabled(id+1,false,now.revision)
  ]){
    assert.throws(write)
    assert.equal(r.read(),now)
  }
})

test('非法字段、快照夹带、空卡和非法枚举不会进入当前状态或撤销历史',()=>{
  const r=new ExtensionRegistry(),input=spec()
  const id=r.install(input,0)
  r.setEnabled(id,false,r.read().revision)
  r.undo(r.read().revision)
  const checkpoint=r.read()
  const extra={samples:[{time:0,value:12}],label:'PrivateSample-XYZ'}
  for(const invalid of [
    null,{...input,schema:2},{...input,cards:[]},{...input,snapshot:extra},
    {...input,cards:[{...input.cards[0],source:extra}]},
    {...input,cards:[{...input.cards[0],display:'script'}]}
  ]){
    const bad=invalid as unknown as ExtensionSpec
    for(const write of [()=>r.install(bad,checkpoint.revision),()=>r.replace(id,bad,checkpoint.revision)]){
      assert.throws(write,{message:'扩展模板无效，请检查后重新预览。'})
      assert.equal(r.read(),checkpoint)
    }
  }
  r.redo(checkpoint.revision)
  assert.deepEqual(r.read().entries,[{id,spec:input,enabled:false}])
})

test('读取清单期间列表被清空时再次核对版本，不将旧输入装入新列表',()=>{
  const r=new ExtensionRegistry()
  const id=r.install(spec(),0)
  const rev=r.read().revision
  const input=new Proxy(spec('温室 B'),{
    ownKeys(target){if(r.read().revision===rev)r.clear();return Reflect.ownKeys(target)}
  })
  assert.throws(()=>r.replace(id,input,rev),{message:stale})
  assert.deepEqual(r.read(),{entries:[],revision:rev+1,canUndo:false,canRedo:false})
})

test('最后一项移除后仍可撤销，重做回到空列表时也保留撤销入口',()=>{
  const r=new ExtensionRegistry()
  const id=r.install(spec(),0)
  r.remove(id,r.read().revision)
  assert.deepEqual(r.read(),{entries:[],revision:2,canUndo:true,canRedo:false})
  r.undo(2)
  assert.deepEqual(r.read().entries,[{id,spec:spec(),enabled:true}])
  r.undo(3)
  assert.deepEqual(r.read(),{entries:[],revision:4,canUndo:false,canRedo:true})
  r.redo(4);r.redo(5)
  assert.deepEqual(r.read(),{entries:[],revision:6,canUndo:true,canRedo:false})
})

test('等价替换、重复开关和历史边界不提交版本、不通知订阅者、不截断重做',()=>{
  const r=new ExtensionRegistry()
  let notices=0
  r.subscribe(()=>notices++)
  const initial=r.read()
  r.undo(0);r.redo(0)
  assert.equal(r.read(),initial)
  const id=r.install(spec(),0)
  r.setEnabled(id,false,1);r.undo(2)
  const before=r.read()
  r.setEnabled(id,true,before.revision)
  r.replace(id,spec('  温室   A  '),before.revision)
  assert.equal(r.read(),before)
  assert.equal(notices,3)
  r.redo(before.revision)
  assert.equal(r.read().entries[0].enabled,false)
  assert.equal(notices,4)
  r.redo(r.read().revision)
  assert.equal(notices,4)
})

test('撤销后创建新分支不复用旧编号，清空重做和撤销仍保留订阅',()=>{
  const r=new ExtensionRegistry()
  const a=r.install(spec(),0)
  const b=r.install(spec('温室 B'),1)
  r.undo(2)
  const c=r.install(spec('温室 C'),3)
  assert.ok(c>b&&b>a)
  assert.equal(r.read().canRedo,false)
  r.undo(4)
  assert.ok(r.read().canUndo&&r.read().canRedo)
  const history=r.read()
  let notices=0
  r.subscribe(()=>notices++)
  r.clear()
  assert.deepEqual(r.read(),{entries:[],revision:history.revision+1,canUndo:false,canRedo:false})
  assert.throws(()=>r.install(spec(),history.revision),{message:stale})
  const empty=r.read()
  r.undo(empty.revision);r.redo(empty.revision)
  assert.equal(r.read(),empty)
  r.clear()
  assert.throws(()=>r.install(spec(),empty.revision),{message:stale})
  const d=r.install(spec(),r.read().revision)
  assert.ok(d>c)
  assert.equal(notices,3)
})

test('只保留最近二十次真实变更，来回遍历期间版本单调递增',()=>{
  const r=new ExtensionRegistry()
  const id=r.install(spec(),0)
  const timeline=[r.read()]
  for(let i=0;i<25;i++){
    const name='温室 '+i
    r.replace(id,spec(name),r.read().revision)
    timeline.push(r.read())
    r.replace(id,spec(name),r.read().revision)
  }
  let revision=r.read().revision
  for(let i=24;i>=5;i--){
    r.undo(revision++)
    assert.equal(r.read().revision,revision)
    assert.deepEqual(r.read().entries,timeline[i].entries)
  }
  const oldest=r.read()
  assert.ok(!oldest.canUndo&&oldest.canRedo)
  r.undo(revision)
  assert.equal(r.read(),oldest)
  for(let i=6;i<=25;i++){
    r.redo(revision++)
    assert.equal(r.read().revision,revision)
    assert.deepEqual(r.read().entries,timeline[i].entries)
  }
  assert.ok(r.read().canUndo&&!r.read().canRedo)
})

test('订阅者异常不影响其他订阅者，重复订阅与取消互相独立',()=>{
  const r=new ExtensionRegistry()
  const seen:number[]=[]
  const listen=()=>seen.push(r.read().revision)
  r.subscribe(()=>{throw Error('监听失败')})
  const offA=r.subscribe(listen),offB=r.subscribe(listen)
  const id=r.install(spec(),0)
  assert.deepEqual(seen,[1,1])
  offA();offA()
  r.remove(id,1)
  assert.deepEqual(seen,[1,1,2])
  offB()
  r.undo(2)
  assert.deepEqual(seen,[1,1,2])
  assert.equal(r.read().entries[0].id,id)
})

test('通知中同步写入时只推送最新状态，已取消的订阅不再接收旧通知',()=>{
  const r=new ExtensionRegistry()
  const first:number[]=[],last:number[]=[]
  let off:()=>void,removedCalls=0
  r.subscribe(()=>{
    const now=r.read()
    first.push(now.revision)
    if(now.revision===1){
      off()
      r.setEnabled(now.entries[0].id,false,now.revision)
    }
  })
  off=r.subscribe(()=>removedCalls++)
  r.subscribe(()=>last.push(r.read().revision))
  const id=r.install(spec(),0)
  assert.deepEqual(first,[1,2])
  assert.deepEqual(last,[2])
  assert.equal(removedCalls,0)
  assert.deepEqual(r.read().entries,[{id,spec:spec(),enabled:false}])
  r.undo(2)
  assert.equal(r.read().entries[0].enabled,true)
})

test('安装、撤销、重做和清空均不读取或写入浏览器持久存储',t=>{
  let calls=0
  for(const key of ['localStorage','sessionStorage','indexedDB']){
    const original=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{configurable:true,get(){calls++;throw Error('不得访问存储')}})
    t.after(()=>{
      if(original)Object.defineProperty(globalThis,key,original)
      else Reflect.deleteProperty(globalThis,key)
    })
  }
  const r=new ExtensionRegistry()
  const id=r.install(spec(),0)
  r.replace(id,spec('温室 B'),1)
  r.setEnabled(id,false,2)
  r.remove(id,3)
  r.undo(4);r.redo(5);r.clear()
  assert.equal(calls,0)
})
