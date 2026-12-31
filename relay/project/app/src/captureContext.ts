import {Hz,type Device,type Route} from './signal.ts'
import type {Settings} from './loadRig.ts'
import type {EvidenceMap} from './workspaceState.ts'

// 一帧之前可能发生多种事件。位掩码允许保存同帧重叠，帧自身的 cut 仍是分析器唯一的分段依据。
export const reasons={manual:1,follow:2,mapping:4,device:8,gap:16,settings:32,source:64,other:128} as const
const names={manual:'手动调整',follow:'恢复跟随',mapping:'映射变更',device:'来源变化',gap:'采样中断',settings:'参数变更',source:'来源说明变更',other:'连续性中断'}
export type Reason=keyof typeof reasons
export const reasonText=(mask:number)=>(Object.keys(reasons) as Reason[]).filter(k=>mask&reasons[k]).map(k=>names[k]).join('、')
export type Setup={devices:Device[];routes:Route[];profile:Settings;evidence:EvidenceMap}
export type Revision=Setup&{frame:number}
export type Trace={
  started:string;sourceStart:number;sampleHz:number;events:[number,number][]
  revisions:Revision[];incompleteFrom:number|null
}
export const maxRevisions=64
export const revisionBudget=256*1024

export function revisionAt(trace:Trace,frame:number){
  if(trace.incompleteFrom!==null&&frame>=trace.incompleteFrom)return null
  for(let i=trace.revisions.length-1;i>=0;i--)if(trace.revisions[i].frame<=frame)return trace.revisions[i]
  return null
}

// 只在应用配置时才复制一次。移动鼠标或有新样本到达不拷贝配置，不采集键盘历史。
export class TraceBuilder {
  private pending=0
  private bytes=2 // JSON 数组的方括号
  private trace:Trace
  constructor(sourceStart:number,start:Setup,started=new Date().toISOString()){
    this.trace={started,sourceStart,sampleHz:Hz,events:[],revisions:[],incompleteFrom:null}
    this.revise(0,start)
  }
  private revise(frame:number,setup:Setup){
    if(this.trace.incompleteFrom!==null)return
    const row=JSON.stringify({...setup,frame})
    this.bytes+=new TextEncoder().encode(row).length+(this.trace.revisions.length?1:0)
    if(this.trace.revisions.length>=maxRevisions||this.bytes>revisionBudget){
      this.trace.incompleteFrom=frame
      return
    }
    this.trace.revisions.push(JSON.parse(row))
  }
  mark(key:Reason){this.pending|=reasons[key]}
  append(frame:number,cut:boolean,setup:()=>Setup){
    const bits=this.pending||(cut?reasons.other:0)
    if(!bits)return
    this.pending=0
    this.trace.events.push([frame,bits])
    if(bits&(reasons.mapping|reasons.device|reasons.settings|reasons.source))this.revise(frame,setup())
  }
  snapshot():Trace{
    return {...this.trace,events:this.trace.events.slice(),revisions:this.trace.revisions.slice()}
  }
}
