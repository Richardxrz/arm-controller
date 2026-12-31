import assert from 'node:assert/strict'
import {test} from 'node:test'
import {defaultLayout,presetIds,presetLayout,type WorkbenchLayout} from '../src/layout.ts'
import {editLayouts,emptyLayouts,layoutName,nameKey,personalLimit,readLayouts,sameCollection,type Collection} from '../src/layoutCollection.ts'
import {openLayouts,saveLayouts} from '../src/layoutRepository.ts'

const one=(name='专用面板')=>editLayouts(emptyLayouts(),{type:'add',name,layout:defaultLayout()})
test('个人布局名称支持中英、合成字符和可见图形，拒绝空白、控制符和超长内容',()=>{
  assert.equal(layoutName('  台架   一　组  '),'台架 一 组')
  assert.equal(layoutName('e\u0301'),'é')
  assert.equal(layoutName('🌿'.repeat(32)),'🌿'.repeat(32))
  for(const raw of ['','  ','\u200b\u2060','\u2800','\u0301','左\n右','\u202eabc','ok\u2066','A\u0000','\ud800','\udf00','甲'.repeat(33),'🌿'.repeat(33)]){
    assert.throws(()=>layoutName(raw))
  }
  assert.equal(nameKey('  Ｒelay　A '),nameKey('relay a'))
  assert.equal(nameKey('台\u200b架'),nameKey('台架'))
})
test('全角和大小写不产生同名副本，改名失败保持原记录不变',()=>{
  const first=one('Ａ 组')
  const two=editLayouts(first,{type:'add',name:'右页',layout:presetLayout('input')})
  const copy=structuredClone(two)
  assert.throws(()=>editLayouts(two,{type:'rename',index:1,name:'a　组'}),/同名/)
  assert.throws(()=>editLayouts(two,{type:'add',name:'a 组',layout:defaultLayout()}),/同名/)
  assert.throws(()=>editLayouts(two,{type:'add',name:'右\u2060页',layout:defaultLayout()}),/同名/)
  assert.deepEqual(two,copy)
  const renamed=editLayouts(two,{type:'rename',index:1,name:'下方'})
  assert.deepEqual(renamed.items[1].layout,two.items[1].layout)
  assert.equal(renamed.items[1].name,'下方')
  assert.equal(two.items[1].name,'右页')
})
test('新增和替换均保留精确比例与排列，不持有草稿的可变数组',()=>{
  for(const preset of presetIds){
    const layout={...presetLayout(preset),side:'left',secondary:'top',inputWidth:17.03,sideWidth:29.5,secondaryHeight:32.64} as const
    const expected=structuredClone(layout)
    const saved=editLayouts(emptyLayouts(),{type:'add',name:'主',layout})
    const replaced=editLayouts(one(),{type:'replace',index:0,layout})
    ;(layout.visible as string[]).splice(0)
    for(const snapshot of [saved,replaced]){
      assert.deepEqual(snapshot.items[0].layout,expected)
      for(const obj of [snapshot,snapshot.items,snapshot.items[0],snapshot.items[0].layout,snapshot.items[0].layout.visible])assert.ok(Object.isFrozen(obj))
      const restored=readLayouts(JSON.parse(JSON.stringify(snapshot)))
      assert.deepEqual(restored,snapshot)
      assert.ok(sameCollection(restored,snapshot))
    }
  }
})
test('存满后可改名、替换或腾出一个位置，修订号严格递增',()=>{
  let value=emptyLayouts()
  for(let i=0;i<personalLimit;i++)value=editLayouts(value,{type:'add',name:'工作区 '+i,layout:defaultLayout()})
  assert.equal(value.revision,8)
  assert.throws(()=>editLayouts(value,{type:'add',name:'工作区 9',layout:defaultLayout()}),/8 套/)
  value=editLayouts(value,{type:'rename',index:2,name:'新称呼'})
  value=editLayouts(value,{type:'replace',index:2,layout:presetLayout('model')})
  assert.equal(value.items[2].name,'新称呼')
  assert.deepEqual(value.items[2].layout.visible,['scene','joints'])
  value=editLayouts(value,{type:'remove',index:3})
  assert.equal(value.items[3].name,'工作区 4')
  assert.equal(value.items.length,7)
  value=editLayouts(value,{type:'add',name:'工作区 3',layout:presetLayout('demo')})
  assert.equal(value.revision,12)
  assert.equal(value.items[7].name,'工作区 3')
})
test('列表不接受越界下标、未知字段、损坏比例、格式变化和重复名称',()=>{
  const base=one()
  for(const index of [-1,.5,1,Infinity,NaN])assert.throws(()=>editLayouts(base,{type:'remove',index}))
  for(const revision of [-1,.25,Infinity,Number.MAX_SAFE_INTEGER+1,'2',null])assert.throws(()=>readLayouts({...base,revision}))
  assert.throws(()=>editLayouts({...base,revision:Number.MAX_SAFE_INTEGER},{type:'remove',index:0}))
  for(const layout of [null,{...defaultLayout(),version:2},{...defaultLayout(),sideWidth:100},
    {...defaultLayout(),visible:[]},{...defaultLayout(),visible:['scene','scene']},{...defaultLayout(),device:'私有'}]){
    assert.throws(()=>editLayouts(base,{type:'replace',index:0,layout:layout as WorkbenchLayout}))
  }
  for(const malformed of [null,{},[],{...base,other:1},{...base,items:[{...base.items[0],other:1}]},
    {...base,items:[{...base.items[0],name:' 改名'}]},{...base,items:[...base.items,...base.items]},
    {...base,items:Array.from({length:9},(_,i)=>({...base.items[0],name:String(i)}))}]){
    assert.throws(()=>readLayouts(malformed))
  }
})
test('同修订号但名称、排列、数量改变的快照不可用于覆盖',()=>{
  const base=one()
  const changes:Collection[]=[one('同版'),{...base,revision:2},{...base,items:[]},
    {...base,items:[{...base.items[0],layout:presetLayout('analysis')}]}]
  for(const changed of changes)assert.equal(sameCollection(base,changed),false)
})
test('无浏览器存储时只在当前进程留存，过期操作或损坏记录不能覆盖原数据',async()=>{
  const first=await openLayouts()
  assert.equal(first.mode,'temporary')
  const latest=await saveLayouts(first,{type:'add',name:'临时',layout:defaultLayout()})
  assert.equal(latest.mode,'temporary')
  assert.deepEqual(await openLayouts(),latest)
  await assert.rejects(saveLayouts(first,{type:'add',name:'旧窗口',layout:presetLayout('analysis')}),/另一个窗口/)
  await assert.rejects(saveLayouts({...latest,mode:'protected'},{type:'remove',index:0}),/暂停写入/)
  assert.deepEqual(await openLayouts(),latest)
})
