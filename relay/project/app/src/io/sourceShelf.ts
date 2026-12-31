import type {SourceSnapshot} from './sourceData.ts'
import {sessionChange} from '../sessionStatus.ts'

export type SavedSource=Readonly<{id:number;source:SourceSnapshot;addedAt:number}>
export const maxSources=8
export const maxPoints=300_000

// 各通道独立占用点数。同一时刻的读数分开计数，事件和空通道不占点数。
export const sourcePoints=(source:SourceSnapshot)=>source.channels.reduce((sum,ch)=>sum+ch.points.length,0)
export function sourceCapacity(saved:readonly SavedSource[],candidate?:SourceSnapshot){
  const usedPoints=saved.reduce((n,row)=>n+sourcePoints(row.source),0)
  const remainingSources=Math.max(0,maxSources-saved.length)
  const remainingPoints=Math.max(0,maxPoints-usedPoints)
  const requiredSources=candidate?1:0
  const requiredPoints=candidate?sourcePoints(candidate):0
  const overSources=Math.max(0,requiredSources-remainingSources)
  const overPoints=Math.max(0,requiredPoints-remainingPoints)
  let reason=''
  if(candidate?.origin==='live')reason='工作台实时通道只能在诊断页查看。'
  else if(candidate&&!requiredPoints)reason='没有可加入的有效读数。'
  else if(overSources||overPoints){
    const excess=[overSources&&overSources+' 份',overPoints&&overPoints.toLocaleString('zh-CN')+' 点']
    reason='快照空间不足，超出 '+excess.filter(Boolean).join('、')+'。'
    if(requiredPoints>maxPoints)reason+='这份快照单独也超过 '+maxPoints.toLocaleString('zh-CN')+' 点上限。'
  }
  return {usedPoints,remainingSources,remainingPoints,requiredSources,requiredPoints,overSources,overPoints,
    canAdd:!reason&&remainingSources>0&&remainingPoints>0,reason} as const
}

// 独立的页面内存。没有序列化、自动保存或把快照接到设备/映射的路径。
export class SourceShelf{
  private items:readonly SavedSource[]=[]
  private serial=0
  private listeners=new Set<()=>void>()
  read=()=>this.items
  subscribe=(fn:()=>void)=>{this.listeners.add(fn);return ()=>{this.listeners.delete(fn)}}
  private replace(next:readonly SavedSource[]){
    this.items=next
    this.listeners.forEach(fn=>fn())
  }
  add(source:SourceSnapshot){
    // 预览后其他面板仍可增删快照，加入时按最新内容复核，不自动淘汰旧快照。
    const capacity=sourceCapacity(this.items,source)
    if(!capacity.canAdd||!capacity.requiredSources)throw Error(capacity.reason||'没有可加入的有效读数。')
    const item={id:++this.serial,source,addedAt:Date.now()}
    this.replace([item,...this.items])
    return item.id
  }
  remove(id:number){
    if(this.items.some(item=>item.id===id))this.replace(this.items.filter(item=>item.id!==id))
  }
  clear=()=>{if(this.items.length)this.replace([])}
}

export const sourceShelf=new SourceShelf()
sourceShelf.subscribe(()=>{
  const list=sourceShelf.read()
  sessionChange({snapshots:list.length,external:list.filter(s=>s.source.origin!=='demo').length})
})
if(typeof window!=='undefined'){
  window.addEventListener('relay:project-change',sourceShelf.clear)
  window.addEventListener('pagehide',sourceShelf.clear)
}
