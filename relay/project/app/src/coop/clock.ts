// 各来源保留自己的相对时钟。只有显式标记和独立复核都足够时，才对单个连续段做对照。
import type {SourceSnapshot,SourcePoint} from '../io/sourceData.ts'

export type Lane=Readonly<{
  source:SourceSnapshot
  firstMs:number                  // 首条采样相对本来源原点的偏移。各来源互不共用。
  quantity:'temperature'|'humidity'|'illuminance'
  maxGapMs:number                 // 该来源可视为连续的最大采样间隔
}>
export type Anchor=Readonly<{
  referenceLine:number            // A 中同一环境事件对应的实际行
  localLine:number                // 本来源的实际行
  uncertaintyMs:number            // 两端合成的锚点时间误差上界，换算到 A 的毫秒
}>
export type Group=Readonly<{
  anchors:readonly Anchor[];checks:readonly Anchor[]
  maxSeparationMs?:number         // 仅覆盖本组对参考来源的时差预算
}>
export type Policy=Readonly<{
  minSpanMs:number
  maxDriftPpm:number
  maxResidualMs:number
  wanderMs:number                 // 真时钟关系偏离某条仿射直线的先验上界
  maxSeparationMs:number          // 包含时钟不确定度的总时间预算
}>

export type Missing='reference-duplicate'|'uncovered'|'calibration'|'outside-fit'|'ambiguous'|'budget'
export type Match=Readonly<{ok:false;reason:Missing}>|Readonly<{
  ok:true;group:number;segment:number;line:number;value:number;localMs:number;predictedMs:number
  timeDeltaMs:number;clockBoundMs:number;separationBoundMs:number
  valueDelta:number|null;differenceIssue:'quantity'|'unit'|'overflow'|null
}>
const bounded=(v:number)=>Number.isFinite(v)&&Math.abs(v)<=Number.MAX_SAFE_INTEGER
const nonnegative=(v:number)=>bounded(v)&&v>=0

export function quantityForUnit(unit:string):Lane['quantity']|null{
  if(unit==='%')return 'humidity'
  if(unit==='lx')return 'illuminance'
  return ['°C','C','°F','K'].includes(unit)?'temperature':null
}
const reasons=['cut','reversal','duplicate','gap','sequence'] as const
export type BreakReason=typeof reasons[number]
const reasonSets=Array.from({length:32},(_,n)=>Object.freeze(reasons.filter((_,i)=>n&(1<<i))))
function mask(prev:SourcePoint,p:SourcePoint,limit:number,long:boolean){
  const dt=p.time-prev.time
  const lost=(p.sequence!==undefined||prev.sequence!==undefined)&&
    (p.sequence===undefined||prev.sequence===undefined||((p.sequence-prev.sequence)>>>0)!==1)
  return (p.cut?1:0)|(dt<0?2:dt===0?4:0)|(long||dt>limit?8:0)|(lost?16:0)
}
export function breakReasons(previous:SourcePoint,current:SourcePoint,maxGapMs:number,longGap:boolean):readonly BreakReason[]{
  return reasonSets[mask(previous,current,maxGapMs,longGap)]
}

export type Track=Readonly<{
  points:readonly SourcePoint[]
  relative:(p:SourcePoint)=>number
  byLine:Readonly<{get:(line:number)=>number|undefined}>
  segmentAt:(i:number)=>number
  duplicateAt:(i:number)=>boolean
  reasonsAt:(i:number)=>readonly BreakReason[]
  withGap:(maxGapMs:number)=>Track
  summary:Readonly<{
    quantity:Lane['quantity'];unit:string;origin:SourceSnapshot['origin']
    segments:number;reasons:Readonly<Record<BreakReason,number>>
    startMs:number;endMs:number;maxGapMs:number
  }>
}>

// 只在首次读入时计算正间隔中位数和固定断点。与 inspectSeries 的长间隔判据保持一致，
// 不生成曲线路径。后续改变间隔限制只需再算段号，读数对象与其余索引继续共享。
export function indexTrack(lane:Lane):Track{
  const {source,firstMs,quantity,maxGapMs}=lane
  if((source.origin!=='snapshot'&&source.origin!=='demo')||
      !['log','serial','text'].includes(source.kind))throw Error('仅允许离线的环境日志或示例。')
  const ch=source.channels[0]
  if(source.channels.length!==1||!ch?.points.length||ch.current!==null)throw Error('请选择有效离线通道。')
  if(!quantity||quantityForUnit(ch.unit)!==quantity)throw Error('请选择温度、湿度或光照并确认通道单位。')
  const points=ch.points,n=points.length
  const relative=(p:SourcePoint)=>firstMs+(p.time-points[0].time)
  const intervals=new Float64Array(n-1),flags=new Uint8Array(n)
  let count=0,startMs=Infinity,endMs=-Infinity
  for(let i=0;i<n;i++){
    const p=points[i],ms=relative(p)
    if(!Number.isInteger(p.line)||p.line<1||p.line>0x7fffffff||(i&&points[i-1].line>=p.line)
      ||!bounded(p.time)||!bounded(ms)||!Number.isFinite(p.value)
      ||(p.sequence!==undefined&&(!Number.isInteger(p.sequence)||p.sequence<0||p.sequence>0xffffffff)))
      throw Error('环境读数或来源行号无效。')
    if(i&&p.time!==points[i-1].time&&ms===relative(points[i-1]))
      throw Error('起始偏移过大，无法保留相邻时差。')
    startMs=Math.min(startMs,ms)
    endMs=Math.max(endMs,ms)
    if(i&&p.time>points[i-1].time)intervals[count++]=p.time-points[i-1].time
  }
  const sorted=intervals.subarray(0,count).sort(),mid=count>>>1
  const threshold=count<5?Infinity:3*(count%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2)
  for(let i=1;i<n;i++){
    const now=points[i].time,before=points[i-1].time
    const rounding=Number.isInteger(now)&&Number.isInteger(before)&&Number.isInteger(threshold)?0:
      4*Number.EPSILON*Math.max(Math.abs(now),Math.abs(before),threshold)
    flags[i]=mask(points[i-1],points[i],Infinity,now-before>threshold+rounding)
  }
  // 物理行号已经严格递增，用二分查找，避免为每一行维护额外键值对象。
  const byLine=Object.freeze({get(line:number){
    if(!Number.isInteger(line))return undefined
    let lo=0,hi=n
    while(lo<hi){
      const k=(lo+hi)>>>1
      if(points[k].line<line)lo=k+1
      else hi=k
    }
    return lo<n&&points[lo].line===line?lo:undefined
  }})
  const duplicateAt=(i:number)=>!!((flags[i]|flags[i+1])&4)
  function withGap(limit:number):Track{
    if(!nonnegative(limit)||!limit)throw Error('最大连续间隔须为正数。')
    const segments=new Uint32Array(n)
    const totals={cut:0,reversal:0,duplicate:0,gap:0,sequence:0}
    const reasonsAt=(i:number)=>reasonSets[flags[i]|(i&&points[i].time-points[i-1].time>limit?8:0)]
    for(let i=1;i<n;i++){
      const row=reasonsAt(i)
      if(row.length)for(const key of row)totals[key]++
      segments[i]=segments[i-1]+(row.length?1:0)
    }
    const summary=Object.freeze({quantity,unit:ch.unit,origin:source.origin,segments:segments[n-1]+1,
      reasons:Object.freeze(totals),startMs,endMs,maxGapMs:limit})
    return Object.freeze({points,relative,byLine,segmentAt:(i:number)=>segments[i],
      duplicateAt,reasonsAt,summary,withGap})
  }
  return withGap(maxGapMs)
}

function indexOf(t:Track,line:number){
  const i=t.byLine.get(line)
  if(i===undefined||t.duplicateAt(i))throw Error('锚点行不存在或含有重复时刻。')
  return i
}

// 只核实显式标记的归属、行序和断点，不自动搜索事件或拟合时钟。
export function inspectGroup(a:Track,b:Track,marks:Group){
  const {anchors:pairs,checks}=marks
  if(!pairs.length||pairs.length>32)throw Error('每组需 1 至 32 对明确锚点。')
  const ai=indexOf(a,pairs[0].referenceLine),bi=indexOf(b,pairs[0].localLine)
  const a0=a.points[ai].time,b0=b.points[bi].time
  let aj=ai-1,bj=bi-1
  const knots=pairs.map(p=>{
    const i=indexOf(a,p.referenceLine),j=indexOf(b,p.localLine)
    if(i<=aj||j<=bj)throw Error('锚点需在两份来源中同时严格递增。')
    if(a.segmentAt(i)!==a.segmentAt(ai)||b.segmentAt(j)!==b.segmentAt(bi))
      throw Error('锚点不能跨越切点、缺失、倒序或重复时刻。请分段标记。')
    if(!nonnegative(p.uncertaintyMs))throw Error('请指定有效的锚点不确定度。')
    aj=i;bj=j
    return {referenceLine:p.referenceLine,localLine:p.localLine,
      x:b.points[j].time-b0,y:a.points[i].time-a0,u:p.uncertaintyMs}
  })
  // 复核事件从未进入拟合。两侧必须使用全新的行，并落在对应的相邻锚点内。
  if(checks.length>32)throw Error('每组独立复核事件最多 32 对。')
  const retained=checks.map((p,k)=>{
    const i=indexOf(a,p.referenceLine),j=indexOf(b,p.localLine)
    const right=knots.findIndex(q=>q.referenceLine>p.referenceLine)
    if(right<1||p.referenceLine<=knots[right-1].referenceLine||
       p.localLine<=knots[right-1].localLine||p.localLine>=knots[right].localLine||
       (k&&(p.referenceLine<=checks[k-1].referenceLine||p.localLine<=checks[k-1].localLine))||
       !nonnegative(p.uncertaintyMs))
      throw Error('独立复核必须位于相应锚点之间，按行序排列且不复用任一侧的行。')
    return {i,j,p}
  })
  return {ai,bi,aj,bj,a0,b0,knots,retained}
}

export function fit(a:Track,b:Track,range:ReturnType<typeof inspectGroup>,policy:Policy,group:number){
  const {ai,bi,aj,bj,a0,b0,knots,retained}=range
  if(knots.length<2||!retained.length)throw Error('锚点不足或缺少独立复核。')
  const n=knots.length,span=knots[n-1].x,duration=knots[n-1].y
  if(knots.some((p,i)=>i>0&&(p.x<=knots[i-1].x||p.y<=knots[i-1].y)))
    throw Error('当前时间精度无法区分相邻锚点。')
  // 横坐标先归一化再中心化，避免大时间原点淹没毫秒级差值。
  const meanX=knots.reduce((s,p)=>s+p.x/span,0)/n
  const meanY=knots.reduce((s,p)=>s+p.y,0)/n
  let xy=0,xx=0
  for(const p of knots){
    const dx=p.x/span-meanX
    xy+=dx*(p.y-meanY)
    xx+=dx*dx
  }
  const slope=(xy/xx)/span,base=meanY-xy/xx*meanX
  if(!(slope>0&&Number.isFinite(slope)&&bounded(base)))throw Error('时钟尺度无效，无法比较。')
  const predict=(x:number)=>base+slope*x
  const driftPpm=(slope-1)*1e6
  const pivotAMs=a.relative(a.points[ai]),pivotBMs=b.relative(b.points[bi])
  const guard=64*Number.EPSILON*Math.max(1,Math.abs(a0),Math.abs(b0)*slope,
    Math.abs(pivotAMs),Math.abs(pivotBMs)*slope,duration)
  const residuals=knots.map(p=>predict(p.x)-p.y)
  const rmsMs=Math.sqrt(residuals.reduce((s,r)=>s+r*r,0)/n)
  const maxResidualMs=Math.max(...residuals.map(Math.abs))
  // 若存在满足所有锚点误差预算的同一仿射趋势，其斜率必须在所有两点区间交集中。
  const margins=knots.map(p=>p.u+policy.wanderMs+guard)
  let lo=0,hi=Infinity
  for(let i=0;i<n-1;i++)for(let j=i+1;j<n;j++){
    const dx=knots[j].x-knots[i].x,dy=knots[j].y-knots[i].y
    const radius=margins[i]+margins[j]
    lo=Math.max(lo,(dy-radius)/dx)
    hi=Math.min(hi,(dy+radius)/dx)
  }
  const driftRangePpm=[(lo-1)*1e6,(hi-1)*1e6] as const
  const failures:string[]=[]
  if(Math.min(span,duration)<policy.minSpanMs)failures.push('span')
  if(duration<=guard*64)failures.push('precision')
  if(maxResidualMs>policy.maxResidualMs+guard)failures.push('residual')
  if(lo>hi||!Number.isFinite(hi))failures.push('inconsistent')
  else if(Math.max(Math.abs(driftPpm),...driftRangePpm.map(Math.abs))>policy.maxDriftPpm)
    failures.push('drift')
  // 短段内不外推。局部时钟误差界只用包围该时刻的两个锚点。
  const envelope=knots.map((_,i)=>Math.abs(residuals[i])+margins[i]+policy.wanderMs+guard)
  function estimate(index:number,t:number){
    const x=b.points[index].time-b0
    let i=1
    while(i<n-1&&knots[i].x<x)i++
    const w=(x-knots[i-1].x)/(knots[i].x-knots[i-1].x)
    const bound=(1-w)*envelope[i-1]+w*envelope[i]
    const predicted=predict(x),delta=t-predicted
    return {index,predicted,delta,bound,upper:Math.abs(delta)+bound,lower:Math.abs(delta)-bound}
  }
  const holdouts=retained.map(({i,j,p})=>{
    const e=estimate(j,a.points[i].time-a0),limitMs=e.bound+p.uncertaintyMs
    return {referenceLine:p.referenceLine,localLine:p.localLine,residualMs:-e.delta,
      limitMs,ok:Math.abs(e.delta)<=limitMs&&limitMs<=policy.maxSeparationMs}
  })
  if(holdouts.some(p=>!p.ok))failures.push('holdout')
  const report={
    count:n,redundant:n>2,holdouts,pivotAMs,pivotBMs,localSpanMs:span,referenceSpanMs:duration,
    slope,driftPpm,driftRangePpm,offsetAtFirstMs:pivotAMs+base-pivotBMs,
    interceptMs:pivotAMs+base-slope*pivotBMs,guardMs:guard,rmsMs,maxResidualMs,failures:Object.freeze(failures),
    anchors:knots.map((k,i)=>({...k,residualMs:residuals[i]}))
  }
  function match(i:number):Match{
    if(i<ai||i>aj)return {ok:false,reason:'uncovered'}
    if(failures.length)return {ok:false,reason:'calibration'}
    const t=a.points[i].time-a0
    if(t<predict(0)-guard||t>predict(span)+guard)return {ok:false,reason:'outside-fit'}
    let left=bi,right=bj
    while(left<right){
      const m=(left+right)>>>1
      if(predict(b.points[m].time-b0)<t)left=m+1
      else right=m
    }
    const nearest=left>bi&&Math.abs(predict(b.points[left-1].time-b0)-t)<=
      Math.abs(predict(b.points[left].time-b0)-t)?left-1:left
    if(b.duplicateAt(nearest))return {ok:false,reason:'ambiguous'}
    const best=estimate(nearest,t)
    // 时钟在本段严格递增时，只需排除左右邻点可能同样接近的情形。
    for(const j of [nearest-1,nearest+1]){
      if(j>=bi&&j<=bj&&estimate(j,t).lower<=best.upper)return {ok:false,reason:'ambiguous'}
    }
    if(best.upper>policy.maxSeparationMs)return {ok:false,reason:'budget'}
    const p=b.points[nearest],difference=a.points[i].value-p.value
    const issue=a.summary.quantity!==b.summary.quantity?'quantity':
      a.summary.unit!==b.summary.unit?'unit':!Number.isFinite(difference)?'overflow':null
    return {ok:true,group,segment:b.segmentAt(nearest),line:p.line,value:p.value,
      localMs:b.relative(p),predictedMs:pivotAMs+best.predicted,
      timeDeltaMs:best.delta,clockBoundMs:best.bound,separationBoundMs:best.upper,
      valueDelta:issue?null:difference,differenceIssue:issue}
  }
  return {ai,aj,bi,bj,report,match}
}
