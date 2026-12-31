import test from 'node:test'
import assert from 'node:assert/strict'
import {decodeProject,encodeProject,decodeRecording,encodeRecording,type Project,type Recording} from '../src/project.ts'
import {initialSetup} from '../src/loadRig.ts'
import {original} from '../src/appearance.ts'
import {TraceBuilder,reasons,revisionAt,type Setup} from '../src/captureContext.ts'
import {clipDemo,initialDevices,defaults,asCSV,parseCSV,type Frame} from '../src/signal.ts'
import {presetLayout} from '../src/layout.ts'
import {parseEvidence,parseViewpoint,invalidateEvidence} from '../src/workspaceState.ts'
import {LoadStudy} from '../src/loads.ts'

const iso='2026-12-30T02:01:00.000Z'
function scenario(){
  const setup:Setup={routes:defaults(),devices:initialDevices(),profile:initialSetup(),evidence:{body:{grade:'estimate',note:'图纸估算'}}}
  const frames=clipDemo().slice(0,121)
  frames[60].cut=true
  const trace=new TraceBuilder(12.3,setup,iso)
  trace.mark('mapping');trace.mark('manual')
  setup.routes[0].gain=.5
  trace.append(60,true,()=>setup)
  const recording:Recording={date:'12/30',name:'一次中断',frames,trace:trace.snapshot()}
  const project:Project={created:iso,look:original(),devices:setup.devices,routes:setup.routes,profile:setup.profile,
    workspace:{layout:presetLayout('analysis'),evidence:setup.evidence,viewpoint:{
      view:'正视',position:[0,20,1300],target:[2,100,5],extent:[45,35,5],zoom:1.2,adaptive:false
    }},clips:[recording]}
  return {recording,project,setup}
}
test('第 61 帧的一次中断，完整片段和两种工程保留切点与原始精度，七列 CSV 如实显示差异',()=>{
  const {recording,project}=scenario()
  const compare=(frames:Frame[])=>{
    const model=new LoadStudy(project.profile)
    return frames.map((_,i)=>model.row(frames,i).mode)
  }
  const before=compare(recording.frames)
  const diff=(xs:Frame[])=>compare(xs).filter((x,i)=>before[i]!==x).length
  const full=decodeRecording('\uFEFF'+encodeRecording(recording))
  const current=decodeProject(encodeProject(project))
  const legacy=decodeProject(encodeProject(project,true))
  assert.deepEqual(full,recording)
  assert.deepEqual(current,project)
  assert.equal(legacy.workspace,undefined)
  assert.equal(legacy.clips[0].trace,undefined)
  assert.deepEqual(legacy.clips[0].frames,recording.frames)
  const result=[diff(parseCSV(asCSV(recording.frames))),diff(full.frames),diff(current.clips[0].frames),diff(legacy.clips[0].frames)]
  console.log('121 帧 · 七列 CSV / 完整片段 / 新版工程 / 兼容工程',result)
  assert.deepEqual(result,[16,0,0,0])
})
test('录制时的映射、来源和参数快照独立保存，时间相同的事件正确合并',()=>{
  const {recording,setup}=scenario()
  const t=recording.trace!
  setup.routes[0].gain=1.3
  assert.equal(revisionAt(t,59)?.routes[0].gain,1)
  assert.equal(revisionAt(t,60)?.routes[0].gain,.5)
  assert.deepEqual(t.events,[[60,reasons.manual|reasons.mapping]])
  const legacy={...recording,trace:undefined}
  assert.equal(decodeRecording(encodeRecording(legacy)).trace,undefined)
})
test('上下文只保留声明字段，工程兼容导出不泄漏本机日志、额外键值及路径',()=>{
  const {recording,project}=scenario()
  for(const dst of [project,recording,recording.trace!,recording.trace!.revisions[0],recording.trace!.revisions[0].devices[0]]){
    Object.assign(dst,{inputLog:'PRIVATE',unsafePath:'PRIVATE'})
  }
  for(const file of [encodeRecording(recording),encodeProject(project,true),encodeProject(project)])assert.ok(!file.includes('PRIVATE'))
})
test('拒绝伪造的时基、错位事件、未支持版本和未知字段的配置',()=>{
  const {project,recording}=scenario()
  for(const edit of [
    v=>v.sampleHz=-1,v=>v.started='invalid',v=>v.events[0][0]=121,v=>v.events[0][1]=0,v=>v.events=[],
    v=>v.revisions[0].frame=1,v=>v.revisions[1].frame=52,v=>v.revisions[0].routes[0].source='unknown.0',
    v=>v.revisions.pop(),v=>v.incompleteFrom=0,v=>v.revisions[0].evidence.body.grade='false'
  ]){
    const d=JSON.parse(encodeRecording(recording))
    edit(d.clip.trace)
    assert.throws(()=>decodeRecording(JSON.stringify(d)),String(edit))
  }
  for(const edit of [v=>v.version=8,v=>delete v.workspace,v=>v.workspace.viewpoint.zoom=900,
      v=>v.workspace.viewpoint.position=[1,2],v=>v.workspace.viewpoint.extent=[-1,1,1],
      v=>v.workspace.layout.visible=['unknown'],v=>v.workspace.evidence.body.note='a'.repeat(97)]){
    const d=JSON.parse(encodeProject(project))
    edit(d)
    assert.throws(()=>decodeProject(JSON.stringify(d)))
  }
  assert.throws(()=>parseViewpoint({view:'正视'}))
  assert.throws(()=>parseEvidence({motors:{grade:'measured',note:' '}}))
})
test('修改数值时只撤销有关的来源标签，避免沿用旧的实测判断',()=>{
  const {setup}=scenario()
  const evidence=parseEvidence({body:{grade:'measured',note:'样件 A'},motors:{grade:'document',note:'目录 A'}})
  const changed=invalidateEvidence(evidence,setup.profile,{...setup.profile,plate:5})
  assert.deepEqual(changed,{motors:evidence.motors})
  assert.equal(evidence.body?.grade,'measured')
})
test('配置历史达到上限后不伪造后续版本，切点和事件仍可保留',()=>{
  const {setup}=scenario()
  const frames=clipDemo().slice(0,84)
  const trace=new TraceBuilder(0,setup)
  frames.slice(1).forEach((f,i)=>{trace.mark('device');trace.append(i+1,true,()=>setup);f.cut=true})
  const out=decodeRecording(encodeRecording({name:'频繁切换',date:'模拟',frames,trace:trace.snapshot()}))
  assert.equal(out.trace?.incompleteFrom,64)
  assert.equal(revisionAt(out.trace!,65),null)
  assert.equal(out.trace?.events.length,83)
  assert.equal(out.frames.filter(f=>f.cut).length,83)
})

test('不能用缺失的中断位、虚假时钟或非整拍样本伪造连续的完整片段',()=>{
  const {recording}=scenario()
  for(const edit of [
    v=>v.frames[60][7]=0,v=>v.frames[0][7]=1,v=>v.trace.sourceStart=1e302,
    v=>v.frames[120][0]+=2,v=>v.frames[120][0]+=.001
  ]){
    const data=JSON.parse(encodeRecording(recording))
    edit(data.clip)
    assert.throws(()=>decodeRecording(JSON.stringify(data)),String(edit))
  }
})

test('交接示例独立生成，离开预览前后不引用其他示例中的数据',async()=>{
  const {handoff}=await import('../src/mac/handoff.ts')
  const before=handoff(iso),other=handoff(iso)
  before.routes[0].gain=.5
  assert.equal(other.routes[0].gain,1)
  const copy=decodeProject(encodeProject(other))
  assert.equal(copy.clips[0].frames.length,121)
  assert.equal(copy.clips[0].frames[60].cut,true)
  assert.equal(copy.clips[0].trace?.revisions.length,2)
  assert.deepEqual(copy.clips[0].trace?.events,[[60,reasons.manual|reasons.source]])
})
