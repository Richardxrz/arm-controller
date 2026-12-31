import {validLook,type Look} from './appearance.ts'
import {validSaved} from './bindings.ts'
import {initialDevices,durationLimit,Hz,type Device,type Route,type Frame} from './signal.ts'
import {exportProfile,importProfile,type Settings} from './loadRig.ts'

export type Recording={name:string;date:string;frames:Frame[]}
export type Project={
  created:string;look:Look;devices:Device[];routes:Route[];profile:Settings;clips:Recording[]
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
  check(typeof x==='string'&&x.trim()&&x.length<=max&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(x),'项目中包含无效的名称或日期')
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
function decodeClip(clip:unknown):Recording{
  check(object(clip)&&Array.isArray(clip.frames),'录制片段无法读取')
  count(clip.frames.length)
  let last=-1
  const frames=clip.frames.map((row:unknown)=>{
    checkedRow(row,last)
    last=row[0]
    return {t:last,v:row.slice(1,7),...(row[7]?{cut:true}:{})}
  })
  return {name:label(clip.name,48),date:label(clip.date,40),frames}
}
function time(value:unknown){
  check(typeof value==='string'&&value.length===24&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value,'项目保存时间无效')
  return value
}
function limit(text:string){
  check(text.length<=projectLimit&&(text.length<=projectLimit/3||new TextEncoder().encode(text).length<=projectLimit),'项目文件不能超过 32 MB')
}
export function decodeProject(text:string):Project{
  limit(text)
  let data:unknown
  try{data=JSON.parse(text.replace(/^\uFEFF/,''))}catch{throw Error('文件不完整或不是 Relay 项目')}
  check(object(data)&&data.format==='relay-project'&&data.version===1,'请选择兼容的 Relay 项目文件（.relay）')
  check(Object.keys(data).length===fields.length&&fields.every(key=>Object.hasOwn(data,key)),'项目字段缺失或版本不匹配')
  const created=time(data.created)
  const look=cleanLook(data.look)
  const devices=devicesOf(data.devices)
  const routes=routesOf(data.routes,devices)
  check(object(data.profile)&&data.profile.model==='relay-arm2-load-v2','项目参数版本不兼容')
  const profile=importProfile(JSON.stringify(data.profile))
  check(Array.isArray(data.clips)&&data.clips.length<=maxClips,'项目最多包含 12 条录制')
  return {created,look,devices,routes,profile,clips:data.clips.map(decodeClip)}
}
export function encodeProject(project:Project):string{
  const devices=devicesOf(project.devices)
  const metadata={
    format:'relay-project',version:1,created:time(project.created),look:cleanLook(project.look),
    devices:devices.map(d=>({id:d.id,active:d.active,...(d.type==='node'?{name:d.name}:{})})),
    routes:routesOf(project.routes,devices),profile:JSON.parse(exportProfile(project.profile))
  }
  check(project.clips.length<=maxClips,'项目最多包含 12 条录制')
  const clips=project.clips.map(clip=>{
    count(clip.frames.length)
    let last=-1
    const frames=clip.frames.map(f=>{
      const row=[f.t,...f.v,f.cut?1:0]
      checkedRow(row,last);last=f.t
      return row
    })
    return {name:label(clip.name,48),date:label(clip.date,40),frames}
  })
  const text=JSON.stringify({...metadata,clips})
  limit(text)
  return text
}
export function describe(project:Project){
  return {
    created:project.created,clips:project.clips.length,
    samples:project.clips.reduce((n,c)=>n+c.frames.length,0),
    devices:project.devices.length,wall:project.look.wall
  }
}
