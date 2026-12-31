import {validLook,type Look} from './appearance.ts'
import {validSaved} from './bindings.ts'
import {initialDevices,durationLimit,Hz,type Device,type Route,type Frame} from './signal.ts'
import {exportProfile,importProfile,type Settings} from './loadRig.ts'

import {defaultLayout,parseLayout,type WorkbenchLayout} from './layout.ts'
import {parseEvidence,parseViewpoint,type EvidenceMap,type Viewpoint} from './workspaceState.ts'
import {maxRevisions,revisionBudget,reasons,type Trace,type Revision} from './captureContext.ts'
import {hasVisibleText,parseFileJson,readUtf8File} from './fileValidation.ts'

export type Recording={name:string;date:string;frames:Frame[];trace?:Trace}
export type Workspace={layout:WorkbenchLayout;viewpoint:Viewpoint|null;evidence:EvidenceMap}
export const freshWorkspace=():Workspace=>({layout:defaultLayout(),viewpoint:null,evidence:{}})
export type Project={
  created:string;look:Look;devices:Device[];routes:Route[];profile:Settings;clips:Recording[];workspace?:Workspace
}
export const projectLimit=32*1024*1024
export const maxClips=12
const fields=['format','version','created','look','devices','routes','profile','clips']
function check(x:unknown,msg:string):asserts x{
  if(!x)throw Error(msg)
}
function object(x:unknown):x is Record<string,unknown>{
  return !!x&&typeof x==='object'&&!Array.isArray(x)
}
function label(x:unknown,max:number){
  check(typeof x==='string'&&x.length<=max&&hasVisibleText(x)&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(x),'项目中包含无效的名称或日期')
  return x
}
function cleanLook(input:unknown):Look{
  check(validLook(input),'项目外观不受支持')
  const {wall,scheme,material,accent,opacity,sky,finish,wash,glints,art}=input
  return {wall,scheme,material,accent,opacity,sky,finish,...(wash!==undefined?{wash}:{}),...(glints!==undefined?{glints}:{}),...(art!==undefined?{art}:{})}
}
function devicesOf(input:unknown){
  const base=initialDevices()
  check(Array.isArray(input)&&input.length>=base.length&&input.length<=base.length+12,'项目的输入来源数量异常')
  const seen=new Set<string>(),names=new Set<string>()
  return input.map((row,i):Device=>{
    check(object(row)&&typeof row.id==='string'&&typeof row.active==='boolean'&&!seen.has(row.id),'输入来源格式无效或重复')
    const {id,active}=row
    seen.add(id)
    const preset=base[i]
    if(preset){
      check(id===preset.id,'内置输入来源不匹配')
      names.add(preset.name)
      return {...preset,active}
    }
    const name=label(row.name,16).trim()
    check(/^node[1-9]\d{0,8}$/.test(id)&&!names.has(name),'虚拟节点编号或名称无效')
    names.add(name)
    return {type:'node',id,active,name,info:'Virtual · 2 CH'}
  })
}
function routesOf(input:unknown,devices:Device[]):Route[]{
  check(Array.isArray(input)&&input.length===6,'项目需要六路映射')
  const nodes=new Set(devices.filter(d=>d.type==='node').map(d=>d.id))
  const validation=input.map(row=>{
    check(object(row)&&typeof row.source==='string'&&row.source.length<=24,'映射来源不正确')
    if(/^node[1-9]\d{0,8}\.[01]$/.test(row.source)){
      check(nodes.has(row.source.split('.')[0]),'映射引用了缺失的虚拟节点')
      return {...row,source:'stm.0'}
    }
    return row
  })
  check(validSaved(validation),'映射通道、按键或增益无效')
  return (input as Route[]).map(({source,flip,gain,rate,pair}):Route=>({
    source,flip,gain,...(rate!==undefined?{rate}:{}),
    ...(source==='keys.4'&&pair?{pair:[pair[0],pair[1]]}:{})
  }))
}
// 只保存已完成的六轴片段。时间和角度用 JSON 数值原精度，不经 CSV 的三位小数。
// 第 8 项单独记录不连续点，读回时在分析器中仍会截断相邻样本窗口。
function checkedRow(row:unknown,last:number):asserts row is number[]{
  check(Array.isArray(row)&&row.length===8&&row.every(Number.isFinite),'录制帧应含时间、六轴角度与连续性标记')
  check((last>=0?row[0]>last:row[0]===0)&&row[0]<=durationLimit+1e-8,'录制时间需要从零递增，最长 120 秒')
  for(let j=1;j<=6;j++)check(Math.abs(row[j])<=90,'录制关节角度超出预览范围')
  check(row[7]===0||row[7]===1,'录制中的连续性标记有误')
}
function count(n:number){
  check(n>=2&&n<=durationLimit*Hz+1,'录制长度应在 2 到 12001 帧之间')
}
function decodeClip(clip:unknown,complete:boolean):Recording{
  check(object(clip)&&Array.isArray(clip.frames),'录制片段无法读取')
  count(clip.frames.length)
  let last=-1
  const frames=clip.frames.map((row:unknown)=>{
    checkedRow(row,last)
    last=row[0]
    return {t:last,v:row.slice(1,7),...(row[7]?{cut:true}:{})}
  })
  const base={name:label(clip.name,48),date:label(clip.date,40),frames}
  if(clip.trace===undefined)return base
  check(complete,'旧版项目不能带有未声明的录制信息')
  return {...base,trace:readTrace(clip.trace,frames)}
}
function time(value:unknown){
  check(typeof value==='string'&&value.length===24&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value,'项目保存时间无效')
  return value
}
function limit(text:string){
  check(text.length<=projectLimit&&(text.length<=projectLimit/3||new TextEncoder().encode(text).length<=projectLimit),'项目文件不能超过 32 MB')
}
export async function readProjectFile(file:Blob):Promise<Project>{
  return unpackProject(await readUtf8File(file,projectLimit,'项目文件不能超过 32 MB'))
}
export function decodeProject(text:string):Project{
  limit(text)
  return unpackProject(text)
}
// 文件入口已按原字节限量。共用正文校验时不再将大文件编码成另一份 UTF-8。
function unpackProject(text:string):Project{
  const data=parseFileJson(text,'文件不完整或不是 Relay 项目')
  check(object(data)&&data.format==='relay-project'&&(data.version===1||data.version===2),'请选择兼容的 Relay 项目文件（.relay）')
  const required=data.version===2?[...fields,'workspace']:fields
  check(Object.keys(data).length===required.length&&required.every(key=>Object.hasOwn(data,key)),'项目字段缺失或版本不匹配')
  const created=time(data.created)
  const look=cleanLook(data.look)
  const devices=devicesOf(data.devices)
  const routes=routesOf(data.routes,devices)
  check(object(data.profile)&&data.profile.model==='relay-arm2-load-v2','项目参数版本不兼容')
  const profile=importProfile(JSON.stringify(data.profile))
  check(Array.isArray(data.clips)&&data.clips.length<=maxClips,'项目最多包含 12 条录制')
  const clips=data.clips.map(clip=>decodeClip(clip,data.version===2))
  return {created,look,devices,routes,profile,clips,...(data.version===2?{workspace:readWorkspace(data.workspace)}:{})}
}
const encodeDevices=(devices:Device[])=>devices.map(d=>({id:d.id,active:d.active,...(d.type==='node'?{name:d.name}:{})}))
const profileData=(settings:Settings)=>JSON.parse(exportProfile(settings))
export function encodeProject(project:Project,legacy=false):string{
  const devices=devicesOf(project.devices)
  const complete=!legacy&&(!!project.workspace||project.clips.some(c=>c.trace))
  const metadata={
    format:'relay-project',version:complete?2:1,created:time(project.created),look:cleanLook(project.look),
    devices:encodeDevices(devices),routes:routesOf(project.routes,devices),profile:profileData(project.profile),
    ...(complete?{workspace:readWorkspace(project.workspace??freshWorkspace())}:{})
  }
  check(project.clips.length<=maxClips,'项目最多包含 12 条录制')
  const clips=project.clips.map(clip=>packClip(clip,complete))
  const text=JSON.stringify({...metadata,clips})
  limit(text)
  return text
}
function readWorkspace(workspace:unknown):Workspace{
  check(object(workspace)&&Object.keys(workspace).length===3,'工程缺少工作台配置')
  return {layout:parseLayout(workspace.layout),viewpoint:parseViewpoint(workspace.viewpoint),evidence:parseEvidence(workspace.evidence)}
}

function readTrace(value:unknown,frames:Frame[]):Trace{
  check(object(value)&&Array.isArray(value.revisions)&&Array.isArray(value.events)&&
    value.revisions.length>0&&value.revisions.length<=maxRevisions&&value.events.length<=frames.length,'录制上下文的数量异常')
  const {sampleHz,sourceStart,incompleteFrom}=value
  check(sampleHz===Hz&&typeof sourceStart==='number'&&sourceStart>=0&&Number.isSafeInteger(Math.round(sourceStart*Hz))&&Math.abs(sourceStart*Hz-Math.round(sourceStart*Hz))<1e-5,'录制采样时基无效')
  let last=0
  const events=value.events.map((row:unknown):[number,number]=>{
    check(Array.isArray(row)&&row.length===2&&Number.isInteger(row[0])&&row[0]>last&&row[0]<frames.length&&
      Number.isInteger(row[1])&&row[1]>=1&&row[1]<=255,'片段事件越界或重复')
    last=row[0]
    return [row[0],row[1]]
  })
  check(!frames[0].cut,'录制起点不能是中断帧')
  for(const [index,bits] of events){
    if(bits&(reasons.manual|reasons.follow|reasons.mapping|reasons.gap|reasons.other))
      check(frames[index].cut,'中断事件缺少对应的切点')
  }
  for(let i=1;i<frames.length;i++){
    const ticks=(frames[i].t-frames[i-1].t)*Hz
    check(Math.abs(ticks-Math.round(ticks))<1e-4&&Math.round(ticks)>=1,'采样时刻不在记录时钟上')
    if(ticks>1.5)check(frames[i].cut,'不连续的样本缺少中断点')
  }
  const changes=new Set(events.filter(([,mask])=>mask&(reasons.mapping|reasons.device|reasons.settings|reasons.source)).map(([index])=>index))
  const markers=new Set(events.map(([frame])=>frame))
  frames.forEach((f,i)=>{if(i&&f.cut)check(markers.has(i),'中断点缺少事件说明')})
  last=-1
  const revisions=value.revisions.map((v:unknown):Revision=>{
    check(object(v)&&typeof v.frame==='number'&&Number.isInteger(v.frame)&&v.frame>last&&v.frame<frames.length&&
      (last<0?v.frame===0:changes.has(v.frame)),'片段配置版本与事件不匹配')
    const devices=devicesOf(v.devices)
    const routes=routesOf(v.routes,devices)
    check(object(v.profile)&&v.profile.model==='relay-arm2-load-v2','录制参数版本不兼容')
    last=v.frame
    changes.delete(last)
    return {frame:last,devices,routes,profile:importProfile(JSON.stringify(v.profile)),evidence:parseEvidence(v.evidence)}
  })
  check(new TextEncoder().encode(JSON.stringify(revisions)).length<=revisionBudget,'录制的配置历史过大')
  check(incompleteFrom===null?changes.size===0:typeof incompleteFrom==='number'&&incompleteFrom>last&&incompleteFrom===Math.min(...changes),
    '录制的配置历史不连续')
  return {started:time(value.started),sourceStart,sampleHz,events,revisions,incompleteFrom:incompleteFrom as number|null}
}

function packClip(clip:Recording,complete:boolean){
  count(clip.frames.length)
  let last=-1
  const frames=clip.frames.map(f=>{
    const row=[f.t,...f.v,f.cut?1:0]
    checkedRow(row,last);last=f.t
    return row
  })
  const base={name:label(clip.name,48),date:label(clip.date,40),frames}
  if(!complete||!clip.trace)return base
  const {started,sourceStart,sampleHz,events,revisions,incompleteFrom}=clip.trace
  const trace={started,sourceStart,sampleHz,events:events.map(([f,bits])=>[f,bits] as [number,number]),incompleteFrom,
    revisions:revisions.map(row=>({
      frame:row.frame,devices:encodeDevices(row.devices),routes:routesOf(row.routes,row.devices),
      profile:profileData(row.profile),evidence:parseEvidence(row.evidence)
    }))}
  readTrace(trace,clip.frames)
  return {...base,trace}
}

export const recordingLimit=5*1024*1024
function limitRecording(value:string){
  check(value.length<=recordingLimit&&new TextEncoder().encode(value).length<=recordingLimit,'完整片段不能超过 5 MB')
}
export function encodeRecording(clip:Recording){
  const data=JSON.stringify({format:'relay-recording',version:1,clip:packClip(clip,true)})
  limitRecording(data)
  return data
}
export async function readRecordingFile(file:Blob):Promise<Recording>{
  return unpackRecording(await readUtf8File(file,recordingLimit,'完整片段不能超过 5 MB'))
}
export function decodeRecording(value:string):Recording{
  limitRecording(value)
  return unpackRecording(value)
}
function unpackRecording(value:string):Recording{
  const row=parseFileJson(value,'无法读取完整片段，请检查文件是否完整')
  check(object(row)&&Object.keys(row).length===3&&row.format==='relay-recording'&&row.version===1,'请选择兼容的 .relayclip 片段')
  return decodeClip(row.clip,true)
}

export function describe(project:Project){
  return {
    created:project.created,clips:project.clips.length,
    samples:project.clips.reduce((n,c)=>n+c.frames.length,0),
    devices:project.devices.length,wall:project.look.wall
  }
}
