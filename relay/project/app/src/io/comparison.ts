import {inspectSeries} from './logSeries.ts'
import type {SourceChannel,SourcePoint,SourceSnapshot} from './sourceData.ts'
import type {SavedSource} from './sourceShelf.ts'

export type Candidate={id:string;label:string;source:SourceSnapshot;channels:readonly SourceChannel[];origin:SourcePoint}

// Only stopped records and built-in examples. The origin belongs to the
// source, not to a channel selected later, nor to the earliest numeric timestamp.
export function candidates(saved:readonly SavedSource[],examples:readonly SourceSnapshot[]){
  const result:Candidate[]=[]
  function add(id:string,label:string,source:SourceSnapshot){
    if(source.origin==='live')return
    const channels=source.channels.filter(ch=>ch.points.length>0)
    if(!channels.length)return
    const origin=channels.reduce((p,ch)=>ch.points[0].line<p.line?ch.points[0]:p,channels[0].points[0])
    result.push({id,label,source,origin,channels})
  }
  for(const item of saved)add('saved-'+item.id,'快照 #'+item.id+' · '+item.source.name,item.source)
  examples.forEach((source,i)=>add('demo-'+i,'示例 · '+source.name,source))
  return result
}

export function parseMs(text:string,negative=true){
  const s=text.trim()
  if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s))return null
  const n=Number(s)
  if(!Number.isFinite(n)||Math.abs(n)>Number.MAX_SAFE_INTEGER||(!negative&&n<0))return null
  return n
}

// The original file order is kept for the plot and A cursor. A separate
// index handles B nearest-neighbour queries without resampling or interpolation.
export function makeTrack(candidate:Candidate,channel:SourceChannel){
  const points=channel.points
  const origin=candidate.origin.time
  const plot=inspectSeries(points)
  const order=points.map((_,i)=>i)
  if(plot.reversals)order.sort((a,b)=>points[a].time-points[b].time||points[a].line-points[b].line)
  const at=(i:number)=>points[i].time-origin
  return {channel,plot,points,at,order,start:plot.start-origin,end:plot.end-origin}
}
export type Track=ReturnType<typeof makeTrack>
const epsilon=(x:number,y:number)=>Math.min(1e-9,4*Number.EPSILON*Math.max(1,Math.abs(x),Math.abs(y)))
const same=(x:number,y:number)=>Math.abs(x-y)<=epsilon(x,y)

export function sharedScale(a:Track,b:Track,shift:number){
  const start=Math.min(a.start,b.start+shift,0,shift)
  const end=Math.max(a.end,b.end+shift,0,shift)
  const span=end-start
  const fraction=(t:number)=>span===0?.5:(t-start)/span
  const project=(t:Track,offset:number)=>{
    const w=t.start===t.end?1:(t.end-t.start)/span
    const x=fraction(t.start+offset)-(t.start===t.end?.5:0)
    return {x,w}
  }
  return {start,end,fraction,project,nearestA:(fraction:number)=>{
    const t=start+span*fraction
    return a.plot.nearest(a.end===a.start?0:(t-a.start)/(a.end-a.start))
  }}
}

type Match={ok:true;index:number;timeDelta:number;tie:boolean;valueDelta:number|null;reason:string}
  |{ok:false;reason:string}

export function compareAt(a:Track,b:Track,index:number,shift:number,tolerance:number):Match{
  const none=(reason:string):Match=>({ok:false,reason})
  if(!a.points[index]||!Number.isFinite(shift)||!Number.isFinite(tolerance)||tolerance<0)return none('记录位置或时间设置无效')
  const t=a.at(index)-shift
  if(t<b.start&&!same(t,b.start)||t>b.end&&!same(t,b.end))return none('超出 B 通道记录范围')
  const {order,points,at}=b
  let lo=0,hi=order.length-1
  while(lo<hi){
    const mid=(lo+hi)>>>1
    if(at(order[mid])<t)lo=mid+1
    else hi=mid
  }
  const hiTime=at(order[lo]),lowTime=lo?at(order[lo-1]):hiTime
  const distLeft=Math.abs(t-lowTime),distRight=Math.abs(hiTime-t)
  const tie=lo>0&&same(distLeft,distRight)&&lowTime!==hiTime
  const chosen=lo&&(tie||distLeft<distRight)?lo-1:lo
  const i=order[chosen],match=at(i)
  // Never bridge a missing interval even when the chosen tolerance is large.
  if(lo&&!same(t,lowTime)&&!same(t,hiTime)){
    const left=order[lo-1],right=order[lo]
    if(right!==left+1||points[right].cut||b.plot.flags.get(right)?.includes('长间隔'))return none('B 在此处有断点、长间隔或时间回退')
  }
  const delta=same(t,match)?0:t-match
  if(Math.abs(delta)>tolerance&&!same(Math.abs(delta),tolerance))return none('最近记录超出指定容差')
  if(chosen>0&&at(order[chosen-1])===match||chosen<order.length-1&&at(order[chosen+1])===match)
    return none('B 同刻有多条记录，无法唯一选择')
  const unitA=a.channel.unit.trim(),unitB=b.channel.unit.trim()
  const diff=a.points[index].value-points[i].value
  const reason=!unitA||!unitB?'单位缺失':unitA!==unitB?'单位不同':!Number.isFinite(diff)?'差值超出数值范围':''
  return {ok:true,index:i,timeDelta:delta,tie,valueDelta:reason?null:diff,reason}
}
