import assert from 'node:assert/strict'
import test from 'node:test'
import {defaults,initialDevices,type Device} from '../src/signal.ts'
import {preset} from '../src/bindings.ts'
import {copyRows,deviceFor,duplicate,fromApplied,mappingIssues,plainRoute,profileKey,readLibrary,sameMapping,uniqueName,withDevice,writeLibrary} from '../src/MappingStore.ts'

function memory(){
  const data=new Map<string,string>()
  return {getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>{data.set(key,value)}}
}
const node=():Device=>({type:'node',id:'node15',name:'测试节点',info:'2 CH',active:true})

test('保存多个独立快照，重新命名、删除和预览均不改变已应用的映射',()=>{
  const store=memory()
  const applied=preset(false)
  const draft=fromApplied(applied,initialDevices())
  draft[0].pair![1]='V'
  draft[4].flip=true
  draft[5].gain=.75
  const saved=writeLibrary(readLibrary(store),[{name:'六轴键盘',rows:draft},{name:'组合',rows:preset(true)}],store)
  draft[0].pair![1]='U'
  assert.equal(saved.items[0].rows[0].pair?.[1],'V')
  assert.equal(applied[0].pair?.[1],'D')
  assert.equal(applied[4].flip,false)
  const read=readLibrary(store)
  assert.deepEqual(read.items,saved.items)
  const preview=copyRows(read.items[0].rows)
  preview[0].pair![1]='W'
  assert.equal(read.items[0].rows[0].pair?.[1],'V')
  assert.ok(!sameMapping(preview[0],read.items[0].rows[0]))
  const renamed=writeLibrary(read,[{...read.items[0],name:'方案 1'}],store)
  assert.equal(renamed.items.length,1)
  assert.equal(readLibrary(store).items[0].name,'方案 1')
  assert.deepEqual(applied,preset(false))
  assert.deepEqual(writeLibrary(renamed,[],store).items,[])
})

test('检测大小写、全角和空白重名，另存自动补号，避免覆盖',()=>{
  const items=['A','A 2','A 3'].map(name=>({name,rows:defaults()}))
  assert.equal(duplicate(items,' Ａ '),true)
  assert.equal(duplicate(items,'a'),true)
  assert.equal(duplicate(items,'a',items[0]),false)
  assert.equal(uniqueName(items,'A'),'A 4')
})

test('旧版单槽只读兼容，保存或删除新库后不复活旧数据',()=>{
  const store=memory(),old=JSON.stringify(preset(false))
  store.setItem('relay.keymap.1',old)
  const previous=readLibrary(store)
  assert.deepEqual(previous.items,[{name:'旧版方案',rows:preset(false)}])
  assert.equal(store.getItem(profileKey),null)
  writeLibrary(previous,[],store)
  assert.deepEqual(readLibrary(store).items,[])
  assert.equal(store.getItem('relay.keymap.1'),old)
})

test('同一临时节点可预览，重开的同编号同名节点不会被误认为原件',()=>{
  const store=memory(),d=node()
  const rows=fromApplied(defaults(),[...initialDevices(),d])
  rows[2]=withDevice({...rows[2],source:'node15.1',gain:1.5},d)
  const saved=writeLibrary(readLibrary(store),[{name:'带节点',rows}],store)
  const r=saved.items[0].rows[2]
  assert.equal(deviceFor(r,[d]),d)
  assert.equal(deviceFor(r,[node()]),undefined)
  assert.equal(deviceFor(r,[]),undefined)
  assert.equal(mappingIssues(rows,[...initialDevices(),d]).length,0)
  const issues=mappingIssues(rows,[...initialDevices(),node()])
  assert.deepEqual(issues.map(x=>[x.kind,x.axes]),[['missing',[2]]])
  assert.match(issues[0].text,/测试节点/)
  assert.deepEqual(plainRoute(r),{source:'node15.1',gain:1.5,flip:false})
  assert.equal('node' in r,true)
})

test('共享的按键和鼠标组合按实际关节分组，同时保留设备停用提示',()=>{
  const rows=preset(true),devices=initialDevices()
  rows[1].pair=['A','D']
  rows[2].pair=['','D']
  rows[3].source='mouse.6'
  rows[4].source='mouse.2'
  devices.find(d=>d.id==='mouse')!.active=false
  const issues=mappingIssues(rows,devices)
  assert.deepEqual(issues.map(x=>[x.kind,x.axes]),[['off',[3,4,5]],['shared',[0,1]],['shared',[0,1,2]],['shared',[3,4]]])
  assert.match(issues[1].text,/J0、J1 共用 A/)
  assert.match(issues[2].text,/共用 D/)
  assert.match(issues[3].text,/鼠标左键/)
  rows[3].source='mouse.1'
  rows[1].source='keys.0'
  rows[2].pair=['S','W']
  assert.match(mappingIssues(rows,devices)[1].text,/共用 A、D/)
})

test('拒绝无效通道、重复名称、非法节点或破损库，保留未读出的内容',()=>{
  const rows=defaults(),good={name:'方案',rows}
  const bad=[null,{},[good,good],[{...good,name:' '}],[{...good,rows:[null,...rows.slice(1)]}],
    ...[{gain:123},{source:'keys.4'},{source:'node3.0'},{source:'nodeX.1',node:{name:'n',instance:'v'}},
      {source:'node15.2',node:{name:'n',instance:'v'}},{source:'node1.1',node:{instance:'',name:'n'}},{source:'pad.1',node:{name:'n',instance:'v'}}]
      .map(patch=>[{...good,rows:[{...rows[0],...patch},...rows.slice(1)]}])]
  for(const raw of ['{',...bad.map(x=>JSON.stringify(x))]){
    const store=memory()
    store.setItem(profileKey,raw)
    const state=readLibrary(store)
    assert.equal(state.mode,'protected')
    assert.throws(()=>writeLibrary(state,[],store),/原数据已保留/)
    assert.equal(store.getItem(profileKey),raw)
  }
})

test('只读、空间不足和其他窗口改动均不覆盖已有数据',()=>{
  const blocked={getItem(){throw Error('denied')},setItem(){throw Error('denied')}}
  const rows=preset(true)
  const temp=writeLibrary(readLibrary(blocked),[{name:'临时',rows}],blocked)
  assert.equal(temp.mode,'temporary')
  assert.equal(readLibrary(blocked).items[0].name,'临时')
  writeLibrary(temp,[],blocked)
  const store=memory()
  const initial=readLibrary(store)
  const first=writeLibrary(initial,[{name:'本机',rows}],store)
  assert.throws(()=>writeLibrary(initial,[],store),/方案库已更改/)
  assert.throws(()=>writeLibrary(first,[],{...store,setItem(){throw Error('quota')}}),/原数据已保留/)
  assert.equal(readLibrary(store).items[0].name,'本机')
})
