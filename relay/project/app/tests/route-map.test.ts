import test from 'node:test'
import assert from 'node:assert/strict'
import {activeRoutes,pathFor,routeMap} from '../src/RouteMap.ts'
import {copyRows,fromApplied,withDevice} from '../src/MappingStore.ts'
import {blankInput,defaults,initialDevices,type Device} from '../src/signal.ts'
import {preset} from '../src/bindings.ts'

const manual=()=>Array<number|null>(6).fill(null)
test('草稿按输入来源分组，六条连线和表格保持同一个关节顺序',()=>{
  const devices=initialDevices(),current=defaults()
  const map=routeMap(preset(true),current,devices,manual())
  assert.equal(map.changed,6)
  assert.deepEqual(map.sources.map(s=>[s.id,s.axes]),[['keys',[0,1,2]],['mouse',[3,4,5]]])
  assert.deepEqual(map.lanes.map(l=>l.next.channel),['A / D','S / W','Q / E','水平位置','垂直位置','滚轮 ↓ / ↑'])
  assert.match(pathFor(map,map.lanes[0]),/^M220 150 .*M630 50 H720$/)
  assert.match(pathFor(map,map.lanes[5]),/^M220 450 .*M630 550 H720$/)
  assert.equal(map.confirm,false)
  assert.deepEqual(current,defaults())
})
test('按键、鼠标与共键联动只读取已有窗口输入，鼠标移动不会触发整张图',()=>{
  const devices=initialDevices(),rows=preset(true),input=blankInput()
  rows[2].pair=['Q','D']
  const map=routeMap(rows,defaults(),devices,manual())
  assert.equal(map.confirm,true)
  assert.deepEqual(map.lanes[2].shared[0].axes,[0,2])
  input.x=1;input.y=1
  assert.equal(activeRoutes(map,input),0)
  input.keys.add('D')
  assert.equal(activeRoutes(map,input),5)
  input.wheel=-1
  assert.equal(activeRoutes(map,input),37)
  devices.find(d=>d.id==='keys')!.active=false
  const off=routeMap(rows,defaults(),devices,manual())
  assert.equal(activeRoutes(off,input),32)
  assert.equal(off.lanes[0].disabled,true)
  assert.equal(off.lanes[0].shared.length,1)
})
test('即使为零度的手动接管也触发确认，连续和反向增益清楚显示',()=>{
  const overrides=manual(),current=preset(false),rows=copyRows(current)
  overrides[5]=0
  rows[2].gain=1.5;rows[2].flip=true
  const map=routeMap(rows,current,initialDevices(),overrides)
  assert.equal(map.confirm,true)
  assert.equal(map.changed,1)
  assert.deepEqual(map.overrides.map(l=>l.i),[5])
  assert.equal(map.lanes[5].manual,0)
  assert.equal(map.lanes[2].next.detail,'连续调节 · 反向 ×1.5')
  assert.equal(map.lanes[2].before.detail,'连续调节 · ×1')
  assert.equal(current[2].flip,false)
  assert.equal(routeMap(current,current,initialDevices(),manual()).confirm,false)
})
test('被移除的虚拟节点与同名替身分组独立，失效节点阻止应用',()=>{
  const node:Device={type:'node',id:'node5',name:'临时',active:true,info:'2 CH'}
  const replacement={...node}
  const devices=[...initialDevices(),replacement]
  const current=fromApplied(defaults(),devices),draft=copyRows(current)
  draft[1]=withDevice({...draft[1],source:'node5.1'},node)
  draft[4]=withDevice({...draft[4],source:'node5.0'},replacement)
  const map=routeMap(draft,current,devices,manual())
  assert.equal(map.sources.length,3)
  assert.equal(map.lanes[1].missing,true)
  assert.equal(map.lanes[1].next.channel,'模拟量 B')
  assert.equal(map.lanes[4].missing,false)
  assert.equal(map.missing,true)
  assert.equal(map.confirm,true)
})
test('六个来源相交时，图上的输入端顺序和各关节索引可追溯',()=>{
  const node:Device={type:'node',id:'node12',name:'节点',active:true,info:'2 CH'}
  const devices=[node,...initialDevices()]
  const rows=devices.map(d=>withDevice({source:d.id+'.0',gain:1,flip:false},d))
  const map=routeMap(rows,defaults(),devices,manual())
  assert.deepEqual(map.sources.map(s=>s.axes),[[0],[1],[2],[3],[4],[5]])
  for(const lane of map.lanes){
    const pos=lane.i*100+50
    assert.ok(pathFor(map,lane).startsWith('M220 '+pos+' '))
    assert.ok(pathFor(map,lane).endsWith('M630 '+pos+' H720'))
  }
})
