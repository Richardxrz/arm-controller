import {test} from 'node:test'
import assert from 'node:assert/strict'
import {initialDevices, defaults, blankInput, sourceValues, mapped, sensorFrame, type Device} from '../src/signal.ts'
import {preset} from '../src/bindings.ts'
import {deviceSnapshot, type ReadonlySource} from '../src/telemetry.ts'

const [pad,stm,esp,keys,mouse] = initialDevices()
const node: Device = {id:'node6', type:'node', name:'虚拟节点', info:'Virtual', active:true}
const devices = [pad,stm,esp,keys,mouse,node]
function frame(routes = defaults(), input = blankInput()) {
  const sources = sourceValues(.9,sensorFrame(.9),devices,input)
  return {sources,routes,running:true,rate:99,manual:routes.map(():number|null => null),
    last:{v:mapped(routes,sources,[])},reception:{count:{samples:1150,missing:2,repeat:1}}}
}

test('模拟来源、窗口输入和虚拟节点仅共享整体数据流统计',()=>{
  const data = frame()
  const snapshots = devices.map(d=>deviceSnapshot(d,data))
  assert.deepEqual(snapshots.map(s=>s.origin),['simulation','simulation','simulation','window','window','simulation'])
  assert.deepEqual(snapshots.map(s=>s.rows.length),[6,2,2,10,8,2])
  assert.deepEqual(snapshots.map(s=>s.status),['sampled','sampled','sampled','zero','zero','sampled'])
  assert.deepEqual(snapshots.map(s=>s.links.length),[6,0,0,0,0,0])
  for (const s of snapshots) {
    assert.deepEqual(s.session,{rate:99,samples:1150,missing:2,repeat:1})
    assert.equal('rate' in s,false)
    assert.equal('latency' in s,false)
    assert.equal('connected' in s,false)
  }
  assert.equal(snapshots[1].rows[0].value,data.sources['stm.0'])
  assert.equal(snapshots[2].rows[1].value,data.sources['esp.1'])
  assert.equal(snapshots[5].rows[0].value,data.sources['node6.0'])
})

test('区分停用、启动、停流、缺数、部分缺失与有效零值，丢弃过时的读数',()=>{
  const data = frame()
  const disabled = deviceSnapshot({...pad,active:false},data)
  assert.equal(disabled.status,'disabled')
  assert.ok(disabled.rows.every(row=>row.value===null))
  assert.ok(disabled.links.every(link=>link.state==='disabled' && link.value===null))
  const waiting = deviceSnapshot(pad,{...data,running:false,rate:0})
  assert.equal(waiting.status,'waiting')
  assert.equal(waiting.session.rate,0)
  assert.ok(waiting.rows.every(row=>row.value===null))
  assert.ok(waiting.links.every(link=>link.state==='waiting'))
  assert.equal(deviceSnapshot(pad,{...data,rate:0}).session.rate,null)
  data.reception.count.samples=0
  assert.equal(deviceSnapshot(pad,data).status,'waiting')
  assert.equal(deviceSnapshot(pad,data).session.rate,null)
  data.reception.count.samples=1
  assert.equal(deviceSnapshot(pad,{...data,sources:{}}).status,'empty')
  const partial = deviceSnapshot(stm,{...data,sources:{'stm.0':0,'stm.1':NaN}})
  assert.equal(partial.status,'partial')
  assert.deepEqual(partial.rows.map(r=>r.value),[0,null])
  assert.equal(deviceSnapshot(keys,data).status,'zero')
})

test('自定义键组按已配置的方向分组，忽略无关的键事件且快照不随下一帧变化',()=>{
  const input=blankInput()
  input.keys=new Set(['V','A','UnrelatedKey'])
  const routes=preset(false)
  routes[0].pair=['V','B']
  routes[1].pair=['B','V']
  routes[2].pair=['V','B']
  routes[3].pair=['A','D']
  const data=frame(routes,input)
  const copy=structuredClone(data)
  const s=deviceSnapshot(keys,data)
  assert.deepEqual(data,copy)
  assert.equal(s.rows.length,12)
  assert.equal(s.rows.find(r=>r.name==='V / B')?.value,-32)
  assert.equal(s.rows.find(r=>r.name==='B / V')?.value,32)
  assert.equal(s.rows.find(r=>r.name==='A / D')?.value,-32)
  assert.deepEqual(s.links.slice(0,4).map(r=>r.channel),['V / B','B / V','V / B','A / D'])
  assert.ok(s.links.every(link=>link.mode==='velocity'))
  assert.doesNotMatch(JSON.stringify(s),/key:|UnrelatedKey/)
  data.sources['key:V']=0
  data.routes[0].pair=['W','E']
  data.reception.count.samples++
  assert.equal(s.rows.find(r=>r.name==='V / B')?.value,-32)
  assert.equal(s.links[0].channel,'V / B')
  assert.equal(s.session.samples,1150)
})

test('映射前数值独立于角度预览、反向增益、手动接管和同名前缀的节点',()=>{
  const routes=defaults()
  routes[0]={source:'node6.0',gain:.5,flip:true}
  routes[1]={source:'node60.0',gain:1,flip:false}
  routes[2]={source:'node6.0',gain:2,flip:false}
  const data=frame(routes)
  data.manual[2]=33
  const snapshot=deviceSnapshot(node,data)
  assert.deepEqual(snapshot.links.map(l=>l.index),[0,2])
  assert.equal(snapshot.links[0].value,-.5*data.sources['node6.0'])
  assert.equal(snapshot.rows[0].value,data.sources['node6.0'])
  assert.equal(snapshot.links[1].state,'manual')
  assert.equal(deviceSnapshot({...node,active:false},data).links[1].value,33)
  assert.equal(deviceSnapshot({...node,active:false},data).links[1].state,'manual')
})

test('可以替换只读数据来源，停用时不暴露缓存值',()=>{
  const source:ReadonlySource={origin:'simulation',channelId:r=>r.source,read:()=>[{id:'pad.0',name:'测试通道',value:7}]}
  const data=frame()
  const s=deviceSnapshot(pad,data,source)
  assert.equal(s.rows[0].value,7)
  assert.equal(s.links[0].channel,'测试通道')
  assert.equal(s.links[1].state,'waiting')
  assert.equal(deviceSnapshot({...pad,active:false},data,source).rows[0].value,null)
})
