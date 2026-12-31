import type {SourceSnapshot} from './sourceData.ts'
import {sessionChange} from '../sessionStatus.ts'

export type SavedSource=Readonly<{id:number;source:SourceSnapshot;addedAt:number}>
export const maxSources=8
export const maxPoints=300_000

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
    if(source.origin==='live')throw Error('工作台实时通道只能在诊断页查看。')
    const size=(s:SourceSnapshot)=>s.channels.reduce((n,ch)=>n+ch.points.length,0)
    const added=size(source)
    if(!added)throw Error('没有可加入的有效读数。')
    if(this.items.length>=maxSources||added+this.items.reduce((n,s)=>n+size(s.source),0)>maxPoints)
      throw Error('快照空间不足，请在设备中心先移除旧快照。')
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
