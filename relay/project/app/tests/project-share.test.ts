import test from 'node:test'
import assert from 'node:assert/strict'
import {inspectShare,encodeSharedProject} from '../src/mac/projectShare.ts'
import {decodeProject,encodeProject,freshWorkspace,maxClips,type Project} from '../src/project.ts'
import {maxRevisions,reasons,revisionAt,revisionBudget,type Revision} from '../src/captureContext.ts'
import {original} from '../src/appearance.ts'
import {initialSetup} from '../src/loadRig.ts'
import {initialDevices,defaults,durationLimit,Hz,type Device,type Frame} from '../src/signal.ts'

const stamp='2026-01-02T12:34:56.789Z'
const started='2026-01-01T11:22:33.456Z'
const failure='无法安全生成分享副本，请检查工程内容、配置历史和文件大小。'
const counts={nodeNames:2,clipNames:2,clipDates:2,currentNotes:2,historyNames:4,historyNotes:4,
  downgraded:4,revisions:3,started:1}
const empty={nodeNames:0,clipNames:0,clipDates:0,currentNotes:0,historyNames:0,historyNotes:0,
  downgraded:0,revisions:0,started:0}
function virtual(n:number,name:string):Device{
  return {type:'node',id:'node'+n,active:n!==38,name,info:'Virtual · 2 CH'}
}
function setup(...nodes:Device[]){
  const routes=defaults()
  if(nodes.length)routes[0]={source:nodes[0].id+'.1',gain:.75,flip:true,rate:false}
  routes[3]={source:'keys.4',gain:1,flip:false,pair:['A','D'],rate:true}
  return {devices:[...initialDevices(),...nodes],routes,profile:initialSetup()}
}
function frame(t:number,cut=false):Frame{
  return {t,v:[Math.PI,1/3,0,Number.MIN_VALUE,-.1234567890123456,1],...(cut?{cut:true}:{})}
}
function fixture():Project{
  const old=setup(virtual(999999999,'PRIVATE-已删'),virtual(38,'PRIVATE-曾用'))
  const next=setup(virtual(1,'PRIVATE-后续'))
  const revision=(n:number):Revision=>({frame:n,...next,
    evidence:{geometry:{grade:'measured',note:'PRIVATE/第'+n+'次'}}})
  const workspace=freshWorkspace()
  workspace.evidence={
    body:{grade:'measured',note:'PRIVATE/文档'},motors:{grade:'pending',note:''},
    geometry:{grade:'estimate',note:'PRIVATE 估计'}
  }
  workspace.viewpoint={view:'侧视',position:[6,7,8],target:[0,1,0],extent:[42,52,8],zoom:1.25,adaptive:false}
  workspace.layout={...workspace.layout,side:'left',secondaryHeight:45}
  return {
    created:stamp,look:{...original(),opacity:82},...setup(virtual(38,'PRIVATE-现在'),virtual(1,'PRIVATE-新')),
    workspace,clips:[
      {name:'PRIVATE-录制 11:22',date:'C:\\PRIVATE\\未核对',frames:[
        frame(0),frame(.01,true),frame(.02),frame(.05,true),frame(.06)
      ],trace:{
        started,sourceStart:1.25,sampleHz:Hz,
        events:[[1,reasons.mapping|reasons.source],[2,reasons.source],[3,reasons.gap],[4,reasons.device]],
        revisions:[
          {frame:0,...old,evidence:{body:{grade:'document',note:'PRIVATE 来源'},
            payload:{grade:'pending',note:'PRIVATE 备注'}}},revision(1),revision(2)
        ],incompleteFrom:4
      }},
      {name:'PRIVATE-来自文件名.csv',date:'PRIVATE 说明',frames:[frame(0),frame(.12345,true)]}
    ]
  }
}
function freezeTree(value:unknown){
  if(!value||typeof value!=='object'||Object.isFrozen(value))return
  Object.freeze(value)
  for(const child of Object.values(value))freezeTree(child)
}
function rejected(project:Project){
  assert.throws(()=>encodeSharedProject(project),error=>error instanceof Error&&error.message===failure)
}

test('仅改允许隐藏的文字和受影响的依据等级，保留数字、完整引用、时间与所有历史',()=>{
  const project=fixture(),before=structuredClone(project)
  const expected=decodeProject(encodeProject(project))
  freezeTree(project)
  assert.deepEqual(inspectShare(project),counts)
  const text=encodeSharedProject(project)
  assert.ok(!text.includes('PRIVATE'))
  assert.equal(JSON.parse(text).version,2)
  const copy=decodeProject(text)
  expected.devices[5].name='N38'
  expected.devices[6].name='N1'
  expected.workspace!.evidence={
    body:{grade:'pending',note:''},motors:{grade:'pending',note:''},geometry:{grade:'estimate',note:''}
  }
  expected.clips[0].name='片段 01'
  expected.clips[1].name='片段 02'
  for(const clip of expected.clips)clip.date='已隐藏'
  const [first,second,third]=expected.clips[0].trace!.revisions
  first.devices[5].name='N999999999'
  first.devices[6].name='N38'
  first.evidence={body:{grade:'pending',note:''},payload:{grade:'pending',note:''}}
  for(const row of [second,third]){
    row.devices[5].name='N1'
    row.evidence={geometry:{grade:'pending',note:''}}
  }
  assert.deepEqual(copy,expected)
  assert.equal(revisionAt(copy.clips[0].trace!,3)?.frame,2)
  assert.equal(revisionAt(copy.clips[0].trace!,4),null)
  assert.deepEqual(inspectShare(copy),{...counts,currentNotes:0,historyNotes:0,downgraded:0})
  assert.equal(encodeSharedProject(copy),text)
  assert.equal(encodeSharedProject(project),text)
  assert.deepEqual(project,before)
  assert.ok(encodeProject(project).includes('PRIVATE'))
})

test('旧版预览仍为 v1，v2 可没有历史，空工程无需凭空创建标注',()=>{
  const legacy=decodeProject(encodeProject(fixture(),true))
  assert.deepEqual(inspectShare(legacy),{...empty,nodeNames:2,clipNames:2,clipDates:2})
  const text=encodeSharedProject(legacy)
  const old=decodeProject(text)
  assert.equal(JSON.parse(text).version,1)
  assert.ok(!old.workspace&&old.clips.every(clip=>!clip.trace))
  assert.equal(old.clips[1].name,'片段 02')
  assert.equal(old.clips[1].date,'已隐藏')
  assert.deepEqual(old.clips[1].frames,legacy.clips[1].frames)
  assert.ok(!text.includes('PRIVATE'))
  assert.equal(encodeSharedProject(old),text)
  const current={...legacy,workspace:freshWorkspace()}
  const modern=encodeSharedProject(current)
  assert.equal(JSON.parse(modern).version,2)
  assert.deepEqual(decodeProject(modern).workspace,current.workspace)
  const blank={created:stamp,look:original(),...setup(),clips:[]}
  assert.deepEqual(inspectShare(blank),empty)
  assert.equal(encodeSharedProject(blank),encodeProject(blank))
})

test('重复引用也逐次统计，支持 12 条片段及跨两位数的名称，不按内容折叠',()=>{
  const project=fixture()
  project.clips=Array(maxClips).fill(project.clips[0])
  assert.deepEqual(inspectShare(project),{...counts,clipNames:12,clipDates:12,historyNames:48,historyNotes:48,
    started:12,revisions:36,downgraded:37})
  const clips=decodeProject(encodeSharedProject(project)).clips
  assert.equal(clips[9].name,'片段 10')
  assert.equal(clips[11].name,'片段 12')
  for(const clip of clips)assert.equal(clip.trace!.revisions.length,3)
  project.clips.push(project.clips[0])
  rejected(project)
  assert.throws(()=>inspectShare(project),{message:failure})
})

test('复用工程白名单，额外路径、临时标记、目录名、内置来源的自定义文字不落入文件',()=>{
  const p=fixture(),clip=p.clips[0],trace=clip.trace!,revision=trace.revisions[0]
  const extra={path:'/PRIVATE/',log:['PRIVATE'],raw:'PRIVATE',owner:'PRIVATE'}
  for(const row of [p,p.look,p.profile,p.routes[0],p.workspace!,p.workspace!.viewpoint!,p.devices[5],
    clip,clip.frames[0],trace,revision,revision.devices[5],revision.profile,revision.routes[0]]){
    Object.assign(row,extra)
  }
  p.devices[0].name=revision.devices[1].name='PRIVATE'
  p.devices[5].info=revision.devices[5].info='PRIVATE'
  assert.equal(encodeSharedProject(p),encodeSharedProject(fixture()))
})

test('预览不访问帧和数值，导出每帧只读取一次数据列，守住容量上限',()=>{
  const p=fixture()
  let reads=0
  const value=frame(0).v
  const frames=Array.from({length:durationLimit*Hz+1},(_,i)=>({
    t:i/Hz,get v(){reads++;return value}
  }))
  p.clips[1].frames=frames
  for(let i=0;i<10;i++)assert.deepEqual(inspectShare(p),counts)
  assert.equal(reads,0)
  const text=encodeSharedProject(p)
  assert.equal(reads,frames.length)
  assert.equal(decodeProject(text).clips[1].frames.length,12001)
  frames.push(frame(121))
  rejected(p)
})

test('损坏的引用、身份、非连续历史和异常输入统一拒绝，错误不带原文',()=>{
  const damage:((p:Project)=>void)[]=[
    p=>{p.created='PRIVATE'},
    p=>{p.devices[5].type='pad'},
    p=>{p.devices[5].id='PRIVATE'},
    p=>{p.routes[0].source='node8.0'},
    p=>{p.workspace!.evidence.body!.note=''},
    p=>{Object.assign(p.workspace!.evidence.body!,{path:'PRIVATE'})},
    p=>{p.clips[0].trace!.started='PRIVATE'},
    p=>{p.clips[0].trace!.incompleteFrom=null},
    p=>{p.clips[0].trace!.revisions[0].routes[0].source='node8.0'},
    p=>{p.clips[0].trace!.revisions[0].devices[5].id='node0'},
    p=>{p.clips[0].trace!.revisions[0].evidence.body!.note='PRIVATE\n'},
    p=>{p.clips[0].trace!.revisions=Array(maxRevisions+1).fill(p.clips[0].trace!.revisions[0])},
    p=>{p.clips[0].frames[0].v[0]=NaN},
    p=>{delete p.clips[1].frames[0]},
    p=>{delete p.clips[1]},
    p=>{Object.defineProperty(p,'profile',{get(){throw Error('PRIVATE')}})}
  ]
  for(const mutate of damage){
    const p=fixture()
    mutate(p)
    rejected(p)
  }
})

test('合法原件接近 256 KiB 历史上限时，替换成更长的编号超限须拒绝，不能截断',()=>{
  const p=fixture(),clip=p.clips[0],trace=clip.trace!
  // 只用合成数值和一字符标签填充历史预算。每版 12 个节点的代号均会变长。
  const nodes=Array.from({length:12},(_,i)=>virtual(900000000+i,String.fromCharCode(65+i)))
  const {devices,profile}=setup(...nodes)
  const routes=defaults().map(row=>({...row,source:'keys.4',pair:['NumpadMultiply','NumpadSubtract'] as [string,string],rate:true}))
  const tiny=1.2345678901234567e-200,n=1.2345678901234567
  profile.grams=Object.fromEntries(Array.from({length:41},(_,i)=>[i,tiny]))
  Object.assign(profile,{imRated:tiny,payload:tiny,radius:tiny,ratio:n,centre:[tiny,tiny,tiny],
    plate:n,glass:n,aluminium:n,polymer:n,fill:n})
  Object.assign(profile.tool,{shift:[tiny,tiny,tiny],yaw:tiny,weighed:tiny,rotorFraction:tiny})
  const grade={grade:'pending' as const,note:''}
  const evidence={body:grade,payload:grade,motors:grade,geometry:grade}
  trace.revisions=Array.from({length:maxRevisions},(_,frame)=>({frame,devices,routes,profile,evidence}))
  trace.events=trace.revisions.slice(1).map(row=>[row.frame,reasons.device])
  trace.incompleteFrom=null
  clip.frames=trace.revisions.map(row=>frame(row.frame/Hz))
  const saved=encodeProject(p),before=decodeProject(saved)
  const rows=before.clips[0].trace!.revisions
  const bytes=new TextEncoder().encode(JSON.stringify(rows)).length
  assert.ok(bytes<=revisionBudget&&bytes+9*12*maxRevisions>revisionBudget)
  assert.equal(inspectShare(before).revisions,64)
  rejected(before)
  assert.equal(encodeProject(before),saved)
})
