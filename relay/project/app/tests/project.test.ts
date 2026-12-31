import test from 'node:test'
import assert from 'node:assert/strict'
import {encodeProject,decodeProject,describe,type Project} from '../src/project.ts'
import {original} from '../src/appearance.ts'
import {initialSetup} from '../src/loadRig.ts'
import {LoadStudy} from '../src/loads.ts'
import {preset} from '../src/bindings.ts'
import {initialDevices,clipDemo,asCSV,parseCSV,type Frame} from '../src/signal.ts'

function demo():Project{
  const frames=clipDemo().slice(0,121)
  frames[60].cut=true
  const devices=initialDevices()
  devices[1].active=false
  devices.push({id:'node38',type:'node',active:true,info:'Virtual · 2 CH',name:'演示节点'})
  const routes=preset(true)
  routes[4]={source:'node38.1',gain:1,flip:false}
  return {created:new Date().toISOString(),look:{...original(),glints:false,wash:32},devices,routes,profile:initialSetup(),
    clips:[{name:'测试片段',date:'已导入',frames}]}
}
test('往返保留浮点精度、录制中断点、虚拟节点、已应用映射、参数和主题',()=>{
  const state=demo()
  const text=encodeProject(state)
  const again=decodeProject('\uFEFF'+text)
  assert.deepEqual(state,again)
  assert.equal(describe(again).samples,121)
  const modes=(xs:Frame[])=>{const model=new LoadStudy(state.profile);return xs.map((_,i)=>model.row(xs,i).mode)}
  const xs=state.clips[0].frames
  const before=modes(xs)
  const losses=(ys:Frame[])=>modes(ys).filter((n,i)=>n!==before[i]).length
  const csv=losses(parseCSV(asCSV(xs)))
  const relay=losses(again.clips[0].frames)
  console.log('连续性验证 · 121 帧，模式不一致数 CSV',csv,'项目文件',relay)
  assert.equal(csv,16)
  assert.equal(relay,0)
})
test('仅导出明确列出的项目设置，不含路径、原始输入、日志或额外数据',()=>{
  const value=demo()
  for(const item of [value,value.devices[5],value.look,value.routes[0],value.profile,value.clips[0],value.clips[0].frames[0]]){
    Object.assign(item,{rawKeys:'PRIVATE',path:'PRIVATE',log:['PRIVATE']})
  }
  const text=encodeProject(value)
  assert.ok(!text.includes('PRIVATE'))
  assert.equal(decodeProject(text).clips[0].name,'测试片段')
  assert.deepEqual(decodeProject(encodeProject({...demo(),clips:[]})).clips,[])
})
test('拒绝不兼容项目、损坏的帧、超限片段和无效映射',()=>{
  const text=encodeProject(demo())
  for(const edit of [
    v=>v.version=2,v=>delete v.format,v=>v.created='tomorrow',v=>v.path='private',
    v=>v.devices[0].id='usb',v=>v.devices[0].active=1,v=>v.devices.pop(),v=>v.devices.push(v.devices[5]),
    v=>v.routes[1].gain=2.01,v=>v.routes[4].source='node0.0',v=>v.routes[0].pair=['A','A'],
    v=>v.look.accent='url(test)',v=>v.profile.step='x',v=>v.profile.settings.plate=-1,
    v=>v.clips[0].date='x\n1',v=>v.clips=Array(13).fill(v.clips[0]),v=>v.clips[0].frames.length=1,
    v=>v.clips[0].frames[0][0]=.1,v=>v.clips[0].frames[4][0]=.01,v=>v.clips[0].frames[2][7]=true,
    v=>v.clips[0].frames[0][1]=null,v=>v.clips[0].frames[0][4]=90.000001,v=>v.clips[0].frames[2].pop()
  ] as ((v:any)=>void)[]){
    const val=JSON.parse(text);edit(val)
    assert.throws(()=>decodeProject(JSON.stringify(val)),String(edit))
  }
  for(const t of [text.slice(0,-3),'','null','{}','[]','1e666','x'.repeat(32*1024*1024+1)])assert.throws(()=>decodeProject(t))
})
test('12 个完整片段可以往返，合计 144012 帧',()=>{
  const v=demo()
  const frames=Array.from({length:12001},(_,i)=>({t:i/100,v:v.clips[0].frames[i%120].v,cut:i%37===0}))
  v.clips=Array.from({length:12},(_,i)=>({name:'片段 '+i,date:'已导入',frames}))
  const text=encodeProject(v)
  const state=decodeProject(text)
  assert.equal(describe(state).samples,144012)
  assert.equal(state.clips[11].frames[12000].t,120)
  assert.ok(text.length<32*1024*1024)
})
