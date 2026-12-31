import {fit,type Match} from './clock.ts'
import {examine,type Slot,type Study} from './handoff.ts'

type Pending='insufficient'|'unchecked'
export type Cell=Match|Readonly<{ok:false;reason:Pending}>
export type ConfidenceStatus=Pending|'checked'|'rejected'|'reference'|'uncovered'
const messages={
  insufficient:'锚点不足。每段至少需要两对明确的对应行，暂不配对。',
  unchecked:'尚无独立事件复核。请留出一对未用于拟合的对应行，暂不配对。',
  rejected:'该段未通过时间误差或独立复核检查，暂不配对。',
  checked:'已通过所选事件的独立复核。误差界取决于标记与时钟变化假设。',
  reference:'参考记录使用自身的时间和行序。',
  uncovered:'此处没有锚点覆盖。'
}
const missing:Record<Extract<Cell,{ok:false}>['reason'],string>={
  insufficient:messages.insufficient,unchecked:messages.unchecked,uncovered:messages.uncovered,
  calibration:messages.rejected,'reference-duplicate':'参考时刻重复，不能唯一配对。',
  'outside-fit':'超出拟合覆盖时段，不外推。',ambiguous:'有多个可能的邻点，无法唯一配对。',
  budget:'计入时钟误差后超过本组时差预算。'
}

function compile(study:Study){
  const {tracks,groups}=examine(study)
  const {lanes,policy}=study.plan
  const models=groups.slice(1).map((ranges,j)=>ranges.map((range,k)=>{
    const maxSeparationMs=lanes[j+1].groups[k].maxSeparationMs??policy.maxSeparationMs
    if(range.knots.length<2)return {range,maxSeparationMs,status:'insufficient' as const}
    if(!range.retained.length)return {range,maxSeparationMs,status:'unchecked' as const}
    const model=fit(tracks[0],tracks[j+1],range,{...policy,maxSeparationMs},k)
    const status=model.report.failures.length?'rejected' as const:'checked' as const
    const {anchors,holdouts,driftRangePpm}=model.report
    for(const row of [...anchors,...holdouts])Object.freeze(row)
    Object.freeze(anchors)
    Object.freeze(holdouts)
    Object.freeze(driftRangePpm)
    Object.freeze(model.report)
    return {range,maxSeparationMs,status,model}
  }))
  const reports=Object.freeze(models.map((row,j)=>Object.freeze({
    slot:lanes[j+1].slot,
    groups:Object.freeze(row.map((m,k)=>Object.freeze({
      group:k,status:m.status,message:messages[m.status],fit:m.model?.report??null,
      maxSeparationMs:m.maxSeparationMs,firstLine:tracks[0].points[m.range.ai].line,
      lastLine:tracks[0].points[m.range.aj].line
    }))),
    notices:Object.freeze(row.length?row.filter(m=>m.status!=='checked').map(m=>messages[m.status]):[messages.insufficient])
  })))
  const laneIndex=(slot:Slot)=>lanes.findIndex(l=>l.slot===slot)
  function sample(slot:Slot,index:number){
    const track=tracks[laneIndex(slot)]
    if(!track||!Number.isInteger(index)||!track.points[index])throw RangeError('读数位置超出范围。')
    const p=track.points[index]
    return {slot,index,line:p.line,value:p.value,localMs:track.relative(p),segment:track.segmentAt(index),
      cutBefore:index>0&&track.segmentAt(index)!==track.segmentAt(index-1),
      sequence:p.sequence,cut:!!p.cut,reasons:track.reasonsAt(index)}
  }
  function atLine(slot:Slot,line:number){
    const index=tracks[laneIndex(slot)]?.byLine.get(line)
    return index===undefined?null:sample(slot,index)
  }
  function span(slot:Slot,segment?:number){
    const track=tracks[laneIndex(slot)]
    if(!track)return null
    const {points,summary}=track
    function lowerBound(id:number){
      let lo=0,hi=points.length
      while(lo<hi){
        const k=(lo+hi)>>>1
        if(track.segmentAt(k)<id)lo=k+1
        else hi=k
      }
      return lo
    }
    if(segment!==undefined&&(!Number.isInteger(segment)||segment<0||segment>=summary.segments))return null
    const firstIndex=segment===undefined?0:lowerBound(segment)
    const lastIndex=segment===undefined?points.length-1:lowerBound(segment+1)-1
    const first=points[firstIndex],last=points[lastIndex]
    const firstMs=track.relative(first),lastMs=track.relative(last)
    const startMs=segment===undefined?summary.startMs:firstMs
    const endMs=segment===undefined?summary.endMs:lastMs
    return {slot,firstIndex,lastIndex,firstLine:first.line,lastLine:last.line,
      firstMs,lastMs,startMs,endMs,durationMs:endMs-startMs,count:lastIndex-firstIndex+1,
      segments:segment===undefined?summary.segments:1}
  }
  function groupAt(j:number,index:number){
    const row=models[j]
    let lo=0,hi=row.length
    while(lo<hi){
      const k=(lo+hi)>>>1
      if(row[k].range.aj<index)lo=k+1
      else hi=k
    }
    return lo<row.length&&row[lo].range.ai<=index?lo:-1
  }
  function cell(j:number,index:number,group=groupAt(j,index)):Cell{
    if(tracks[0].duplicateAt(index))return {ok:false,reason:'reference-duplicate'}
    if(!models[j].length)return {ok:false,reason:'insufficient'}
    if(group<0)return {ok:false,reason:'uncovered'}
    const m=models[j][group]
    if(m.status==='insufficient'||m.status==='unchecked')return {ok:false,reason:m.status}
    return m.model.match(index)
  }
  function confidence(slot:Slot,referenceLine:number){
    const index=tracks[0].byLine.get(referenceLine),s=laneIndex(slot)
    if(index===undefined||s<0)return null
    if(s===0){
      const repeated=tracks[0].duplicateAt(index)
      return {slot,status:'reference' as const,group:null,segment:tracks[0].segmentAt(index),trusted:!repeated,
        reason:repeated?'reference-duplicate' as const:null,maxSeparationMs:policy.maxSeparationMs,
        clockBoundMs:0,separationBoundMs:0,message:repeated?missing['reference-duplicate']:messages.reference}
    }
    const group=groupAt(s-1,index),m=models[s-1][group],row=cell(s-1,index,group)
    const status:ConfidenceStatus=m?.status??(models[s-1].length?'uncovered':'insufficient')
    return {slot,status,group:group<0?null:group,segment:m?tracks[s].segmentAt(m.range.bi):null,
      trusted:row.ok,reason:row.ok?null:row.reason,maxSeparationMs:m?.maxSeparationMs??policy.maxSeparationMs,
      clockBoundMs:row.ok?row.clockBoundMs:null,separationBoundMs:row.ok?row.separationBoundMs:null,
      message:row.ok?messages[status]:missing[row.reason]}
  }
  function frame(index:number){
    const reference=sample('A',index)
    const peers=models.map((_,j)=>cell(j,index))
    // 各组可分别调整与 A 的时差预算。全组仍用统一预算检查每一对来源。
    let jointBoundMs:number|null=0
    for(let j=0;j<peers.length;j++){
      const p=peers[j]
      if(!p.ok){jointBoundMs=null;break}
      jointBoundMs=Math.max(jointBoundMs,p.separationBoundMs)
      for(let i=0;i<j;i++){
        const q=peers[i]
        if(q.ok)jointBoundMs=Math.max(jointBoundMs,
          Math.abs(p.timeDeltaMs-q.timeDeltaMs)+p.clockBoundMs+q.clockBoundMs)
      }
    }
    return {reference,peers,jointBoundMs,
      jointWithinBudget:jointBoundMs!==null&&jointBoundMs<=policy.maxSeparationMs}
  }
  function frameAtLine(referenceLine:number){
    const index=tracks[0].byLine.get(referenceLine)
    return index===undefined?null:frame(index)
  }
  const sources=Object.freeze(tracks.map((track,i)=>Object.freeze({slot:lanes[i].slot,count:track.points.length,
    firstMs:lanes[i].firstMs,...track.summary})))
  return {sources,reports,count:tracks[0].points.length,sample,atLine,span,confidence,frame,frameAtLine}
}

// 配置变更生成新的只读 lanes，游标移动共享旧 lanes、记录、时钟报告及已拟合模型。
const cache=new WeakMap<Study['plan']['lanes'],ReturnType<typeof compile>>()
export function timeline(study:Study){
  const {cursor}=examine(study)
  let shared=cache.get(study.plan.lanes)
  if(!shared){
    shared=compile(study)
    cache.set(study.plan.lanes,shared)
  }
  return {...shared,cursor,initial:shared.frame(cursor)}
}
