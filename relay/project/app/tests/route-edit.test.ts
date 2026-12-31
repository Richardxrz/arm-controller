import test from 'node:test'
import assert from 'node:assert/strict'
import {preset} from '../src/bindings.ts'
import {deviceFor,mappingIssues,plainRoute,withDevice,type MappingRow} from '../src/MappingStore.ts'
import {
  beginEditing,board,boundPoint,channelId,connectRows,curve,decodeMapping,encodeMapping,historyLimit,
  mappingLimit,moveNode,patchNodes,revise,wireDrawing,wireEndpoints,wireValues,type Layout
} from '../src/RouteEdit.ts'
import {blankInput,defaults,initialDevices,mapped,sensorFrame,sourceValues,type Device} from '../src/signal.ts'

const node=(id:string):Device=>({id,type:'node',active:true,name:'本机私有来源 '+id,info:'离线'})
const virtual=(device:Device,ch=0)=>withDevice({source:device.id+'.'+ch,flip:true,gain:.75},device)
const original=()=>JSON.parse(encodeMapping(preset(true)))

test('文件按 J0–J5 交换映射，保留键对、单向按键、增益、反向及响应方式',()=>{
  const rows=preset(true)
  rows[0].pair=['','Digit4']
  rows[2].flip=true
  rows[3].gain=1.5
  rows[5].pair=['Z','X'] // hidden editor state, not part of this mouse route
  const text=encodeMapping(rows)
  const data=JSON.parse(text)
  assert.deepEqual(Object.keys(data).sort(),['format','routes','version'])
  assert.equal(data.format,'relay.input-mapping')
  assert.equal(data.version,1)
  assert.equal(data.routes.length,6)
  assert.deepEqual(decodeMapping('\uFEFF'+text),rows.map(plainRoute))
  assert.ok(!text.includes('"Z"'))
  assert.deepEqual(decodeMapping(encodeMapping(defaults())),defaults())
  assert.ok(new TextEncoder().encode(text).length<mappingLimit)
})

test('虚拟节点仅保留匿名分组和通道；同名、同编号的本地节点不会自动接管',()=>{
  const first=node('node42'),second=node('node37')
  const rows:MappingRow[]=defaults()
  rows[2]=virtual(first,1)
  rows[3]=virtual(second,0)
  rows[5]=virtual(first,0)
  const text=encodeMapping(rows)
  assert.ok(!text.includes(first.name))
  assert.ok(!text.includes(first.id))
  assert.ok(!text.includes(rows[2].node!.instance))
  const incoming=decodeMapping(text)
  assert.deepEqual([incoming[2].source,incoming[3].source,incoming[5].source],['node1.1','node2.0','node1.0'])
  const devices=[...initialDevices(),first,second,node('node1'),node('node2')]
  assert.equal(deviceFor(incoming[2],devices),undefined)
  assert.deepEqual(mappingIssues(incoming,devices).map(issue=>[issue.kind,issue.axes]),[['missing',[2,5]],['missing',[3]]])
  assert.equal(encodeMapping(incoming),text)
  assert.throws(()=>encodeMapping(rows.map(plainRoute)),/虚拟节点/)
})

test('拒绝异常 JSON、其他格式、未知字段、缺行、较大或非当前来源的文件',()=>{
  for(const text of ['','{}','null','{bad',JSON.stringify([]),'['.repeat(1000)]){
    assert.throws(()=>decodeMapping(text))
  }
  const data=original()
  for(const bad of [{format:'relay.project'},{version:'1'},{version:2},{routes:{}},{routes:data.routes.slice(1)},{routes:[...data.routes,data.routes[1]]},{private:'不应出现'}]){
    assert.throws(()=>decodeMapping(JSON.stringify({...data,...bad})))
  }
  assert.throws(()=>decodeMapping('中'.repeat(Math.ceil(mappingLimit/3))),/16 KiB/)
  assert.throws(()=>decodeMapping(' '.repeat(mappingLimit)+JSON.stringify(data)),/16 KiB/)
  const text=JSON.stringify(data)
  assert.equal(decodeMapping(text.padEnd(mappingLimit,' ')).length,6)
  assert.throws(()=>decodeMapping(text.replace('"gain":1','"gain":1e999')),/J0/)
  for(const extra of [
    {gain:0},{gain:'1'},{gain:null},{flip:'no'},{rate:0},{rate:null},{pair:null},{pair:['','']},
    {pair:['A','A']},{pair:['KeyJ','K']},{pair:['Shift','Ctrl']},{pair:['X']},{pair:['Z','C','V']},
    {source:'pad.0',rate:true},{source:'node2.0',node:{name:'伪造'}},{source:'keys.0'},{command:1}
  ]){
    const file=original()
    file.routes[0]={...file.routes[0],...extra}
    assert.throws(()=>decodeMapping(JSON.stringify(file)),/J0/)
  }
  for(const source of ['node0.0','node7.0','node03.0','node6.2','pad.6','stm.2','esp.2','keys.4','keys.11','mouse.8','mouse.4.foo','__proto__']){
    const file=original()
    file.routes[1]={source,gain:1,flip:false}
    assert.throws(()=>decodeMapping(JSON.stringify(file)),/J1/)
  }
  const future=original()
  future.routes[0]={source:'pad.2',gain:1,flip:false,rate:false}
  assert.throws(()=>decodeMapping(JSON.stringify(future)),/J0/)
})

test('共用输入形成一对多连线并报告冲突，不改变目标的增益、反向或直接响应方式',()=>{
  const rows=preset(true)
  rows[3].gain=1.5
  rows[3].flip=true
  const shared=connectRows(rows,0,3)
  assert.deepEqual(shared[3],{source:'keys.4',pair:['A','D'],flip:true,gain:1.5,rate:false})
  assert.equal(rows[3].source,'mouse.0')
  assert.notEqual(shared[3].pair,rows[0].pair)
  assert.equal(patchNodes(shared).length,17)
  assert.equal(channelId(shared[0]),channelId(shared[3]))
  assert.deepEqual(mappingIssues(shared,initialDevices()).map(i=>[i.kind,i.axes]),[['shared',[0,3]]])
  assert.equal(connectRows(shared,0,3),shared)
  assert.equal(connectRows(shared,7,0),shared)
  assert.equal(connectRows(shared,1,1,true),shared)
})

test('交换输入保留目标转换，移动虚拟节点引用且不把键鼠响应方式附到模拟信号',()=>{
  const d=node('node5')
  const rows:MappingRow[]=preset(false)
  rows[4]=virtual(d)
  const swap=connectRows(rows,1,4,true)
  assert.equal(deviceFor(swap[1],[d]),d)
  assert.notEqual(swap[1].node,rows[4].node)
  assert.deepEqual(plainRoute(swap[1]),{source:'node5.0',gain:1,flip:false})
  assert.deepEqual(swap[4],{source:'keys.4',gain:.75,flip:true,pair:['S','W'],rate:true})
  assert.equal(swap[4].node,undefined)
  assert.equal(swap[1].rate,undefined)
  assert.deepEqual(connectRows(swap,1,4,true).map(plainRoute),rows.map(plainRoute))
})

test('共享但不同的键对保持独立卡片，仍可定位按键和鼠标组合冲突',()=>{
  const rows=preset(true)
  rows[1].pair=['A','W']
  rows[3].source='mouse.6'
  rows[4].source='mouse.2'
  assert.equal(patchNodes(rows).length,18)
  assert.deepEqual(mappingIssues(rows,initialDevices()).map(issue=>issue.axes),[[0,1],[3,4]])
})

test('连线数值复用仿真公式，区分速度和角度，缺样和停用不伪装成零位',()=>{
  const input=blankInput()
  input.keys.add('A')
  input.x=.5
  const values=sourceValues(.7,sensorFrame(.7),initialDevices(),input)
  const rows=preset(true)
  rows[0].flip=true
  rows[0].gain=1.5
  assert.deepEqual(wireValues(rows[0],values,true),{raw:-32,result:48,unit:'°/s'})
  assert.deepEqual(wireValues(rows[3],values,true),{raw:18,result:18,unit:'°'})
  assert.equal(wireValues(rows[0],values,false),null)
  assert.equal(wireValues(rows[0],{},true),null)
  assert.equal(wireValues(rows[0],{'keys.4':NaN},true),null)
  const simulated=defaults()
  const output=mapped(simulated,values,[])
  assert.deepEqual(simulated.map(r=>wireValues(r,values,true)?.result),output)
})

test('编辑、连线及拖动共享历史，撤销和重做不修改已应用数据，分叉后清空重做',()=>{
  const original=preset(false)
  const start=beginEditing(original)
  original[0].pair![0]='Z'
  assert.deepEqual(start.now.rows,preset(false))
  const shared=revise(start,{type:'rows',next:rows=>connectRows(rows,5,0)})
  assert.equal(Object.keys(shared.now.layout).length,17)
  const id=channelId(shared.now.rows[0])
  assert.deepEqual(shared.now.layout[id],start.now.layout[id])
  const moved=revise(shared,{type:'move',id,point:{x:100,y:334}})
  assert.deepEqual(moved.now.layout[id],{x:100,y:334})
  const back=revise(moved,{type:'undo'})
  assert.deepEqual(back.now,shared.now)
  assert.deepEqual(revise(back,{type:'redo'}).now,moved.now)
  assert.deepEqual(revise(back,{type:'undo'}).now,start.now)
  assert.equal(revise(back,{type:'rows',next:shared.now.rows}),back)
  const fork=revise(back,{type:'rows',next:rows=>{rows[1].gain=.25;return rows}})
  assert.equal(shared.now.rows[1].gain,1)
  assert.equal(fork.future.length,0)
  assert.equal(revise(fork,{type:'redo'}),fork)
  assert.equal(revise(start,{type:'undo'}),start)
})

test('位置受画布约束；覆盖一个节点时交换位置，覆盖多个或无效输入时不隐藏控件',()=>{
  const {layout,rows}=beginEditing(defaults()).now
  const a=channelId(rows[0]),b=channelId(rows[1])
  const swapped=moveNode(layout,a,layout[b])
  assert.deepEqual(swapped[b],layout[a])
  assert.deepEqual(swapped[a],layout[b])
  assert.equal(moveNode(layout,a,{x:20,y:110}),layout)
  assert.equal(moveNode(layout,a,{x:NaN,y:0}),layout)
  assert.deepEqual(boundPoint({x:-80,y:1200}),{x:18,y:board.height-board.h-6})
  const [[from,mid],[out,goal]]=wireEndpoints(swapped,rows[0],0)
  assert.equal(from.y,layout[b].y+board.h/2)
  assert.equal(out.x-mid.x,board.w)
  assert.equal(out.y,goal.y)
  assert.ok(curve(from,mid).endsWith(mid.x+' '+mid.y))
})

function checkLayout(layout:Layout,rows:MappingRow[]){
  const points=Object.values(layout)
  assert.equal(points.length,patchNodes(rows).length)
  for(let i=0;i<points.length;i++){
    const a=points[i]
    assert.deepEqual(a,boundPoint(a))
    for(const b of points.slice(i+1))assert.ok(Math.abs(a.x-b.x)>=board.w||Math.abs(a.y-b.y)>=board.h)
  }
  rows.forEach((r,i)=>assert.equal(wireEndpoints(layout,r,i).length,2))
}

test('连续移动、交换、重置与重新分配后，卡片均可达且历史有界',()=>{
  let history=beginEditing(defaults())
  for(let i=0;i<260;i++){
    const nodes=patchNodes(history.now.rows)
    history=revise(history,{type:'move',id:nodes[i%nodes.length].id,point:{x:(i*421)%915,y:(i*73)%480}})
    if(i%3===0)history=revise(history,{type:'rows',next:rows=>connectRows(rows,i%6,(i+1)%6,i%2===0)})
    if(i%7===0)history=revise(history,{type:'rows',next:preset(i%2===0)})
    if(i%31===0)history=revise(history,{type:'arrange'})
    checkLayout(history.now.layout,history.now.rows)
  }
  assert.equal(history.past.length,historyLimit)
  for(let i=0;i<historyLimit;i++)history=revise(history,{type:'undo'})
  assert.equal(history.past.length,0)
  assert.equal(history.future.length,historyLimit)
})

test('交换后的两条线在各自目标旁读值，自由反向排布时绕开卡片',()=>{
  const a={x:186,y:33},b={x:337,y:99}
  const forward=wireDrawing(a,b,56)
  const reverse=wireDrawing({...a,y:b.y},{...b,y:a.y},56)
  assert.equal(forward.label?.y,b.y)
  assert.equal(reverse.label?.y,a.y)
  assert.notDeepEqual(forward.label,reverse.label)
  assert.equal(wireDrawing(a,{x:210,y:70},56).label,null)
  const back=wireDrawing({x:800,y:33},{x:20,y:33},76)
  assert.equal(back.label,null)
  assert.ok(back.path.includes('65'))
  assert.ok(back.path.endsWith('20 33'))
})
