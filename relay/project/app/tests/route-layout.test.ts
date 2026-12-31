import test from 'node:test'
import assert from 'node:assert/strict'
import {copyRows,profileKey,readLibrary,writeLibrary,type Library,type MappingRow} from '../src/MappingStore.ts'
import {beginEditing,channelId,encodeMapping,historyLimit,patchNodes} from '../src/RouteEdit.ts'
import {defaults} from '../src/signal.ts'
import {positionIndex,positionKey,positionLimit,RouteLayoutSession} from '../src/routeLayout.ts'

class Memory {
  data=new Map<string,string>()
  denied=false
  full=false
  getItem(key:string){
    if(this.denied&&key===positionKey)throw Error('禁止读取')
    return this.data.get(key)??null
  }
  setItem(key:string,value:string){
    if(this.full&&key===positionKey)throw Error('已满')
    this.data.set(key,value)
  }
  raw(){return this.data.get(positionKey)??'[]'}
  records():{key:string;shape:number[];points:number[]}[]{return JSON.parse(this.raw())}
}
const sample=(names=['草图 A','草图 B'],rows:MappingRow[]=defaults())=>{
  const memory=new Memory()
  const library=writeLibrary(readLibrary(memory),names.map(name=>({name,rows:copyRows(rows)})),memory)
  return {memory,library,session:new RouteLayoutSession(rows,memory)}
}
async function pick(s:RouteLayoutSession,lib:Library,index=0){
  const profile=lib.items[index]
  const key=await positionIndex(profile.name)
  assert.ok(key)
  s.preview(profile,lib,key)
  return key
}
const place=(s:RouteLayoutSession,x:number)=>s.dispatch({type:'move',id:'math0',point:{x,y:9}})
const position=(s:RouteLayoutSession)=>s.read().history.now.layout.math0.x
const auto=beginEditing(defaults()).now.layout.math0.x

test('草稿移动不查找同内容的方案，另存只关联当前稿，同名规则跟随方案库',async()=>{
  const {session:s,library:l,memory:m}=sample()
  assert.equal(await positionIndex('  草图 Ａ  '),await positionIndex('草图 a'))
  const a=await positionIndex(l.items[0].name)
  assert.match(a!,/^[0-9a-f]{64}$/)
  assert.notEqual(a,await positionIndex(l.items[1].name))
  place(s,385)
  assert.equal(s.read().selected,'')
  assert.equal(m.getItem(positionKey),null)
  const previous=s.read().history
  s.saved(l.items[0],l,a)
  assert.equal(s.read().history,previous)
  assert.equal(s.read().selected,l.items[0].name)
  assert.equal(m.records().length,1)
  s.dispatch({type:'undo'})
  assert.equal(position(s),auto)
  s.dispatch({type:'redo'})
  assert.equal(position(s),385)
  await pick(s,l,1)
  assert.equal(position(s),auto)
  place(s,287)
  const fresh=new RouteLayoutSession(defaults(),m)
  assert.equal(position(fresh),auto)
  assert.equal(fresh.read().selected,'')
  await pick(fresh,l)
  assert.equal(position(fresh),385)
  const history=fresh.read().history
  await pick(fresh,l)
  assert.equal(fresh.read().history,history)
  await pick(fresh,l,1)
  assert.equal(position(fresh),287)
  fresh.dispatch({type:'undo'})
  assert.equal(fresh.read().selected,l.items[0].name)
  assert.equal(position(fresh),385)
  fresh.dispatch({type:'redo'})
  assert.equal(fresh.read().selected,l.items[1].name)
  assert.equal(position(fresh),287)
})

test('另存为第二份后，先前方案的历史帧仍归原方案',async()=>{
  const {session:s,library:l,memory:m}=sample()
  await pick(s,l)
  place(s,380)
  place(s,415)
  s.saved(l.items[1],l,await positionIndex(l.items[1].name))
  assert.equal(s.read().selected,l.items[1].name)
  const before=m.raw()
  s.dispatch({type:'undo'})
  assert.equal(s.read().selected,l.items[0].name)
  assert.equal(position(s),380)
  s.dispatch({type:'redo'})
  assert.equal(s.read().selected,l.items[1].name)
  assert.equal(m.raw(),before)
})

test('不保存键值、设备、来源、名称和坐标之外的输入，方案文件与库字节不变',async()=>{
  const rows:MappingRow[]=defaults()
  rows[0]={...rows[0],source:'node903.0',node:{name:'PRIVATE节点',instance:'PRIVATE实例'}}
  rows[1]={...rows[1],source:'keys.4',pair:['NumpadAdd','Digit3']}
  rows[2]={...rows[0]}
  const {session:s,library:l,memory:m}=sample(['PRIVATE方案'],rows)
  const text=encodeMapping(rows),raw=m.getItem(profileKey)
  const key=await pick(s,l)
  const id=channelId(rows[0])
  s.dispatch({type:'move',id,point:{x:64,y:9}})
  const [record]=m.records()
  assert.deepEqual(Object.keys(record),['key','shape','points'])
  assert.equal(record.key,key)
  assert.ok(record.points.every(Number.isSafeInteger))
  assert.equal(record.points.length,patchNodes(rows).length*2)
  assert.deepEqual(record.shape.slice(4),[0,1,0,3,4,5])
  assert.doesNotMatch(m.raw(),/PRIVATE|node903|NumpadAdd|Digit3|keys\.|pad\.|instance|source|gain|flip/)
  assert.equal(m.getItem(profileKey),raw)
  assert.equal(encodeMapping(s.read().history.now.rows),text)
  const fresh=new RouteLayoutSession(defaults(),m)
  await pick(fresh,l)
  assert.equal(fresh.read().history.now.layout[id].x,64)
  const other=copyRows(rows)
  other[2]={...rows[1]}
  const modified=writeLibrary(l,[{name:l.items[0].name,rows:other}],m)
  await pick(fresh,modified)
  assert.equal(fresh.read().notice,'invalid')
  assert.equal(fresh.read().history.now.layout[id].x,20)
})

test('修改草稿脱离方案，撤销可回去，无改动函数不制造历史，显式换稿不靠内容绑定',async()=>{
  const {session:s,library:l,memory:m}=sample()
  await pick(s,l)
  place(s,397)
  const saved=m.raw(),before=s.read()
  s.dispatch({type:'rows',next:rows=>rows})
  assert.equal(s.read(),before)
  s.dispatch({type:'rows',next:rows=>rows.map((r,i)=>i?r:{...r,gain:.75})})
  assert.equal(s.read().notice,'detached')
  assert.equal(s.read().selected,'')
  place(s,280)
  s.dispatch({type:'arrange'})
  assert.equal(s.read().notice,'draft-reset')
  assert.equal(m.raw(),saved)
  for(let i=0;i<3;i++)s.dispatch({type:'undo'})
  assert.equal(s.read().selected,l.items[0].name)
  assert.equal(position(s),397)
  s.dispatch({type:'rows',next:copyRows(l.items[0].rows)})
  assert.equal(s.read().notice,'detached')
  place(s,280)
  assert.equal(m.raw(),saved)
})

test('恢复默认排列只清除当前方案，撤销与重做同步，重复恢复不堆积历史',async()=>{
  const {session:s,library:l,memory:m}=sample()
  const b=await pick(s,l,1)
  place(s,287)
  await pick(s,l)
  place(s,398)
  const saved=m.raw()
  s.dispatch({type:'arrange'})
  assert.equal(position(s),auto)
  assert.equal(s.read().notice,'reset')
  assert.deepEqual(m.records().map(r=>r.key),[b])
  const current=s.read().history
  s.dispatch({type:'arrange'})
  assert.equal(s.read().history,current)
  s.dispatch({type:'undo'})
  assert.equal(m.raw(),saved)
  s.dispatch({type:'redo'})
  assert.deepEqual(m.records().map(r=>r.key),[b])
  for(let i=0;i<85;i++)place(s,270+i)
  assert.equal(s.read().history.past.length,historyLimit)
})

test('损坏、过期、越界、重叠、非整数、重复或多余字段整组退回自动排列，修复只影响该项',async()=>{
  const {session:s,library:l,memory:m}=sample()
  await pick(s,l,1)
  place(s,288)
  await pick(s,l)
  place(s,400)
  const [record,other]=m.records(),xy=record.points
  const bad=[{...record,points:[9000,...xy.slice(1)]},{...record,points:[31.2,...xy.slice(1)]},
    {...record,points:[...xy.slice(2,4),...xy.slice(2)]},{...record,points:xy.slice(2)},
    {...record,shape:[841,...record.shape.slice(1)]},{...record,shape:[1]},{...record,extra:'PRIVATE'}]
  const broken=bad.map(row=>JSON.stringify([row,other]))
  broken.push(JSON.stringify([record,record,other]))
  for(const raw of [...broken,'!','{}',' '.repeat(16385),JSON.stringify(Array(25).fill(record))]){
    m.setItem(positionKey,raw)
    const fresh=new RouteLayoutSession(defaults(),m)
    await pick(fresh,l)
    assert.equal(fresh.read().notice,'invalid')
    assert.equal(position(fresh),auto)
    assert.equal(m.raw(),raw)
    place(fresh,420)
    if(broken.includes(raw))assert.deepEqual(m.records()[1],other)
    assert.equal(fresh.read().notice,'saved')
    await pick(fresh,l)
    assert.equal(position(fresh),420)
  }
})

test('重命名保留位置，同一索引也可改名，删除后旧历史不得复活记录',async()=>{
  const {session:s,library:l,memory:m}=sample()
  let key=await pick(s,l)
  place(s,403)
  let lib=l
  for(const name of ['草图 ａ','合成图 C']){
    const old=lib.items[0].name
    lib=writeLibrary(lib,[{...lib.items[0],name},lib.items[1]],m)
    const next=await positionIndex(name)
    assert.ok(next)
    s.change(lib,old,key,name,next)
    assert.equal(s.read().selected,name)
    assert.deepEqual(m.records().map(e=>e.key),[next])
    key=next
  }
  const fresh=new RouteLayoutSession(defaults(),m)
  await pick(fresh,lib)
  assert.equal(position(fresh),403)
  const next=writeLibrary(lib,[lib.items[1]],m)
  s.change(next,lib.items[0].name,key)
  assert.equal(s.read().notice,'deleted')
  assert.equal(s.read().selected,'')
  assert.equal(position(s),403)
  s.dispatch({type:'undo'})
  place(s,290)
  assert.equal(m.raw(),'[]')
})

test('未预览的方案在新页面改名时迁移位置，删除后同名重建无旧坐标',async()=>{
  const {session:s,library:l,memory:m}=sample()
  const old=await pick(s,l)
  place(s,288)
  const fresh=new RouteLayoutSession(defaults(),m)
  const profile={...l.items[0],name:'新名'}
  const lib=writeLibrary(l,[profile],m)
  const key=await positionIndex(profile.name)
  fresh.change(lib,l.items[0].name,old,profile.name,key)
  assert.equal(fresh.read().selected,'')
  assert.deepEqual(m.records().map(e=>e.key),[key])
  const empty=writeLibrary(lib,[],m)
  fresh.change(empty,profile.name,key)
  const again=writeLibrary(empty,[profile],m)
  await pick(fresh,again)
  assert.equal(position(fresh),auto)
})

test('跨页不覆盖较新的位置或重置，事件到达前也比较；另一个方案单独保存',async()=>{
  const {session:s,library:l,memory:m}=sample()
  const second=new RouteLayoutSession(defaults(),m)
  await pick(s,l)
  await pick(second,l)
  place(second,288)
  const updated=m.raw()
  place(s,403)
  assert.equal(s.read().notice,'conflict')
  assert.equal(s.read().selected,'')
  s.dispatch({type:'arrange'})
  assert.equal(s.read().notice,'conflict-reset')
  assert.equal(m.raw(),updated)
  await pick(s,l)
  assert.equal(position(s),288)
  second.dispatch({type:'arrange'})
  s.external()
  assert.equal(s.read().notice,'conflict')
  place(s,306)
  assert.equal(m.raw(),'[]')
  await pick(s,l,1)
  place(s,300)
  second.external()
  assert.equal(second.read().selected,l.items[0].name)
  place(second,408)
  assert.equal(m.records().length,2)
  s.external()
  assert.equal(s.read().selected,l.items[1].name)
  writeLibrary(l,[l.items[0]],m)
  s.external()
  assert.equal(s.read().notice,'conflict')
})

test('别页增删改其他方案不阻止已选方案，事件前后和打开中的旧列表都单独核实',async()=>{
  const {session:s,library:l,memory:m}=sample()
  const key=await pick(s,l)
  place(s,288)
  const [a,b]=l.items
  const extra={name:'旁支',rows:copyRows(a.rows)}
  const added=writeLibrary(l,[extra,b,a],m)
  s.external()
  assert.equal(s.read().selected,a.name)
  const renamed=writeLibrary(added,[a,{...b,name:'另一组'},extra],m)
  place(s,302)
  assert.equal(s.read().notice,'saved')
  const remaining=writeLibrary(renamed,[a],m)
  await pick(s,l)
  assert.equal(position(s),302)
  assert.equal(s.read().notice,'restored')
  place(s,399)
  assert.equal(m.records()[0].key,key)
  const fresh=new RouteLayoutSession(defaults(),m)
  await pick(fresh,remaining)
  assert.equal(position(fresh),399)
})

test('当前方案被别页改名、删除、改行或换来源时，旧页不写入、不清除、不重新绑定旧列表',async()=>{
  const rows:MappingRow[]=defaults()
  rows[1]={...rows[1],source:'node1.0',node:{name:'合成',instance:'本页'}}
  for(const change of ['rename','delete','row','label','identity']){
    const {session:s,library:l,memory:m}=sample(['A'],rows)
    await pick(s,l)
    place(s,278)
    const updated={name:'A',rows:copyRows(rows)}
    if(change==='rename')updated.name='ａ'
    if(change==='row')updated.rows[4].gain=.75
    if(change==='label')updated.rows[1].node!.name='合成改名'
    if(change==='identity')updated.rows[1].node!.instance='另一页'
    const before=m.raw()
    writeLibrary(l,change==='delete'?[]:[updated],m)
    if(change==='rename'||change==='identity')s.external()
    place(s,320)
    assert.equal(s.read().notice,'conflict')
    assert.equal(s.read().selected,'')
    s.dispatch({type:'arrange'})
    assert.equal(s.read().notice,'conflict-reset')
    await pick(s,l)
    assert.equal(s.read().notice,'conflict')
    place(s,345)
    assert.equal(m.raw(),before)
  }
})

test('无存储、浏览器摘要不可用、配额耗尽、临时拒读时不谎报成功且同页可恢复',async()=>{
  for(const failure of ['storage','digest','full','deny']){
    const {library:l,memory:m}=sample()
    const temporary:Library={...l,mode:'temporary'}
    const s=new RouteLayoutSession(defaults(),failure==='storage'?null:m)
    const preview=async(i=0)=>{
      if(failure==='digest')s.preview(l.items[i],l,null)
      else await pick(s,failure==='storage'?temporary:l,i)
    }
    m.denied=failure==='deny'
    await preview()
    m.full=failure==='full'
    place(s,385)
    assert.equal(s.read().notice,'temporary')
    await preview(1)
    await preview()
    assert.equal(position(s),385)
    s.dispatch({type:'arrange'})
    assert.equal(s.read().notice,'temporary-reset')
    assert.equal(m.raw(),'[]')
  }
})

test('容量限制保留最近改动，移除最早记录不改方案库',async()=>{
  const names=Array.from({length:positionLimit+4},(_,i)=>'测试 '+i)
  const {session:s,library:l,memory:m}=sample(names)
  for(let i=0;i<names.length;i++){
    await pick(s,l,i)
    place(s,370+i)
  }
  assert.equal(m.records().length,positionLimit)
  assert.ok(new TextEncoder().encode(m.raw()).byteLength<=16384)
  assert.equal(m.records()[0].key,await positionIndex(names.at(-1)!))
  assert.equal(m.records().at(-1)!.key,await positionIndex(names[4]))
  assert.equal(m.getItem(profileKey),l.raw)
  await pick(s,l)
  assert.equal(position(s),auto)
})
