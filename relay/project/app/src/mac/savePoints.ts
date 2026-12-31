import type {Project,Recording} from '../project.ts'
import type {Route} from '../signal.ts'
import {hasVisibleText} from '../fileValidation.ts'

export const keepLimit=5
export function saveName(input:string){
  const name=input.trim().normalize('NFC')
  if(!hasVisibleText(name)||[...name].length>32||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name)){
    throw Error('请输入 1 至 32 个可见字符作为保存点名称')
  }
  return name
}
export function nameTaken(a:string,b:string){
  const key=(x:string)=>x.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ')
  return key(a)===key(b)
}
function sameRoute(a:Route,b:Route){
  return a.source===b.source&&a.flip===b.flip&&a.gain===b.gain&&!!a.rate===!!b.rate&&
    a.pair?.[0]===b.pair?.[0]&&a.pair?.[1]===b.pair?.[1]
}
function sameClip(a:Recording,b:Recording){
  if(a.name!==b.name||a.date!==b.date||a.frames.length!==b.frames.length)return false
  if(!equal(a.trace,b.trace))return false
  if(a.frames===b.frames)return true
  for(let i=0;i<a.frames.length;i++){
    const u=a.frames[i],v=b.frames[i]
    if(u.t!==v.t||!!u.cut!==!!v.cut)return false
    for(let j=0;j<6;j++)if(u.v[j]!==v.v[j])return false
  }
  return true
}
// 属性顺序不同不应造成误报。这里只处理经过解码器验证的配置。
function equal(a:unknown,b:unknown):boolean{
  if(a===b)return true
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false
  const left=a as Record<string,unknown>,right=b as Record<string,unknown>
  const keys=Object.keys(left).filter(k=>left[k]!==undefined)
  return keys.length===Object.keys(right).filter(k=>right[k]!==undefined).length&&
    keys.every(k=>Object.hasOwn(right,k)&&equal(left[k],right[k]))
}
export function differences(current:Project,next:Project){
  const axes=current.routes.flatMap((r,i)=>sameRoute(r,next.routes[i])?[]:['J'+i])
  const sources=Array.from(new Set([...current.devices,...next.devices].map(d=>d.id))).filter(id=>{
    const a=current.devices.find(d=>d.id===id),b=next.devices.find(d=>d.id===id)
    return !a||!b||a.name!==b.name||a.active!==b.active
  })
  const clips=next.clips.filter((c,i)=>!current.clips[i]||!sameClip(c,current.clips[i])).length+
    Math.max(0,current.clips.length-next.clips.length)
  return {axes,sources:sources.length,clips,look:!equal(current.look,next.look),profile:!equal(current.profile,next.profile)}
}
