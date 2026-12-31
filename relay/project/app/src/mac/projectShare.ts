import {maxRevisions,type Trace} from '../captureContext.ts'
import {encodeProject,maxClips,type Project,type Recording} from '../project.ts'
import {durationLimit,Hz,type Device} from '../signal.ts'
import {parseEvidence,type EvidenceMap,type Grade} from '../workspaceState.ts'

export type ShareSummary=Readonly<{
  nodeNames:number
  clipNames:number
  clipDates:number
  currentNotes:number
  historyNames:number
  historyNotes:number
  downgraded:number
  revisions:number
  started:number
}>

const needsProof=(grade:Grade)=>grade==='document'||grade==='measured'
const failure=()=>new Error('无法安全生成分享副本，请检查工程内容、配置历史和文件大小。')
function node(d:Device){
  // 文件中的虚拟来源按编号识别。类型和编号不符时不能漏掉应替换的名称。
  const virtual=/^node[1-9]\d{0,8}$/.test(d.id)
  if(virtual!==(d.type==='node'))throw failure()
  return virtual
}
function bounded<T>(rows:T[],max:number){
  if(!Array.isArray(rows)||rows.length>max)throw failure()
  // map 会跳过缺项，JSON 却将其写为 null。拒绝无法原样读回的稀疏列表。
  for(let i=0;i<rows.length;i++)if(!Object.hasOwn(rows,i))throw failure()
  return rows
}

/** 只统计会被处理的字段出现次数。预览不遍历帧，也不序列化整个工程。 */
export function inspectShare(project:Project):ShareSummary{
  try{
    const clips=bounded(project.clips,maxClips)
    const summary={
      nodeNames:project.devices.filter(node).length,clipNames:clips.length,clipDates:clips.length,
      currentNotes:0,historyNames:0,historyNotes:0,downgraded:0,revisions:0,started:0
    }
    function countNotes(input:EvidenceMap){
      let count=0
      for(const row of Object.values(parseEvidence(input))){
        if(row.note)count++
        if(needsProof(row.grade))summary.downgraded++
      }
      return count
    }
    if(project.workspace!==undefined)summary.currentNotes=countNotes(project.workspace.evidence)
    for(const clip of clips){
      if(clip.trace===undefined)continue
      summary.started++
      for(const revision of bounded(clip.trace.revisions,maxRevisions)){
        summary.revisions++
        summary.historyNames+=revision.devices.filter(node).length
        summary.historyNotes+=countNotes(revision.evidence)
      }
    }
    return Object.freeze(summary)
  }catch{throw failure()}
}

function sharedEvidence(input:EvidenceMap):EvidenceMap{
  // parseEvidence 会校验并逐项新建。未标注的组仍缺省，移除依据后不保留资料值或实测结论。
  const copy=parseEvidence(input)
  for(const row of Object.values(copy)){
    row.note=''
    if(needsProof(row.grade))row.grade='pending'
  }
  return copy
}
function sharedDevices(devices:Device[]){
  return Array.from(devices,d=>node(d)?{...d,name:'N'+d.id.slice(4)}:d)
}
function sharedTrace(trace:Trace):Trace{
  const {started,sourceStart,sampleHz,events,incompleteFrom}=trace
  // 即使两版清理后相同，仍保留各自的起始帧、配置和事件。
  const revisions=bounded(trace.revisions,maxRevisions).map(({frame,devices,routes,profile,evidence})=>({
    frame,devices:sharedDevices(devices),routes,profile,evidence:sharedEvidence(evidence)
  }))
  return {started,sourceStart,sampleHz,events,incompleteFrom,revisions}
}
function sharedClip(clip:Recording,index:number):Recording{
  return {
    name:'片段 '+String(index+1).padStart(2,'0'),date:'已隐藏',
    frames:bounded(clip.frames,durationLimit*Hz+1),
    ...(clip.trace===undefined?{}:{trace:sharedTrace(clip.trace)})
  }
}

/** 生成独立文件，不覆盖原工程。绝对时间、节点编号和数值记录仍保留。 */
export function encodeSharedProject(project:Project):string{
  try{
    const {created,look,devices,routes,profile,workspace}=project
    const clips=bounded(project.clips,maxClips).map(sharedClip)
    // 复用只读帧，由工程编码器一次性重建允许写出的字段，并检查引用、历史和字节上限。
    return encodeProject({
      created,look,devices:sharedDevices(devices),routes,profile,clips,
      ...(workspace===undefined?{}:{workspace:{
        layout:workspace.layout,viewpoint:workspace.viewpoint,evidence:sharedEvidence(workspace.evidence)
      }})
    })
  }catch{throw failure()}
}
