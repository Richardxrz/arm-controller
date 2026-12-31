import type {Anchor,Group,Policy} from './clock.ts'
import type {Slot,Study} from './handoff.ts'
import type {Cell,timeline} from './timeline.ts'

export type TimeView=ReturnType<typeof timeline>
export type Peer=Exclude<Slot,'A'>
export const label={checked:'复核通过',unchecked:'待复核',insufficient:'待标记',uncovered:'未覆盖',reference:'参考',rejected:'复核未通过'}
export const missing:Record<Extract<Cell,{ok:false}>['reason'],string>={
  insufficient:'缺少锚点',unchecked:'等待独立复核',uncovered:'无标记覆盖',calibration:'复核未通过',
  'reference-duplicate':'参考时刻重复','outside-fit':'超出拟合段',ambiguous:'无法唯一配对',budget:'超过时差预算'
}
export const reasons:Record<string,string>={
  span:'时间跨度太短',precision:'时间分辨率不足',residual:'锚点残差超限',inconsistent:'误差区间冲突',
  drift:'漂移范围超限',holdout:'独立事件超出容差或预算'
}
export const fieldNames:Record<keyof Policy,string>={
  maxSeparationMs:'任意两路时差预算 · ms',minSpanMs:'最短标记跨度 · ms',maxDriftPpm:'最大时钟漂移 · ppm',
  maxResidualMs:'最大锚点残差 · ms',wanderMs:'时钟非线性偏差假设 · ms'
}
export const fmt=(v:number,places=3)=>{
  if(!Number.isFinite(v))return '—'
  if(v===0)return '0'
  if(Math.abs(v)>=1e8||Math.abs(v)<10**-places)return v.toExponential(2)
  return String(Number(v.toFixed(places)))
}
// 界限向上显示，不能把超过预算的值舍入成“达标”。
export function upper(v:number){
  if(!Number.isFinite(v)||v<0)return '—'
  if(v>1e7||v>0&&v<.0001)return String(v)
  const shown=Math.ceil(v*10000)/10000
  return String(shown>=v?shown:shown+.0001)
}
export function numeric(input:string,positive=false,integer=false){
  const raw=input.trim()
  const value=Number(raw)
  if(!/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)||!Number.isFinite(value)||
      value>Number.MAX_SAFE_INTEGER||(positive&&value===0)||(integer&&!Number.isInteger(value))||
      (value===0&&/[1-9]/.test(raw.split(/[eE]/)[0])))
    throw Error(integer?'请填写存在的正整数行号。':positive?'请填写大于零的有效数值。':'请填写有效的非负数值。')
  return value
}

export function markCount(study:Study){
  return study.plan.lanes.reduce((n,l)=>n+l.groups.reduce((m,g)=>m+g.anchors.length+g.checks.length,0),0)
}
// 标记按两端的真实行序排列。更改锚点使原检查失效，留出事件必须重新确认。
export function addEvent(groups:readonly Group[],index:number,role:'anchors'|'checks',pair:Anchor){
  if(!Number.isInteger(index)||index<0||index>groups.length)throw Error('请先选择对时组。')
  const group=groups[index]
  if(role==='checks'&&(!group||group.anchors.length<2))throw Error('请先在同一连续段中添加至少两对锚点。')
  const next=groups.slice()
  if(!group)next.push({anchors:[pair],checks:[]})
  else{
    const marks=[...group[role],pair].sort((a,b)=>a.referenceLine-b.referenceLine)
    next[index]=role==='checks'?{...group,checks:marks}:{...group,anchors:marks,checks:[]}
  }
  return next.sort((a,b)=>a.anchors[0].referenceLine-b.anchors[0].referenceLine)
}

export const visibleCount=96
export function windowOf(cursor:number,count:number){
  const length=Math.min(visibleCount,count)
  const from=Math.max(0,Math.min(count-length,cursor-Math.floor(length/2)))
  return {from,length,to:from+length-1}
}
export function fractionOf(index:number,length:number){
  return length===1?.5:index/(length-1)
}
export function locate(x:number,from:number,length:number){
  return from+Math.round(Math.min(1,Math.max(0,x))*(length-1))
}
type Datum={value:number;segment:number;group:number;row:number;reference:number;index:number}
export function traces(view:TimeView,from:number,length:number){
  if(!Number.isInteger(length)||length<1||length>visibleCount||from<0||from+length>view.count)throw Error('预览范围超出本页。')
  const frames=Array.from({length},(_,n)=>view.frame(from+n))
  return view.sources.map(({slot},j)=>{
    let min=Infinity,max=-Infinity
    const values=frames.map(({reference:r,peers},index):Datum|null=>{
      const peer=j?peers[j-1]:null
      if(peer&&!peer.ok)return null
      const p=peer??r
      min=Math.min(min,p.value);max=Math.max(max,p.value)
      return {index,group:peer?.group??-1,row:p.line,segment:p.segment,reference:r.segment,value:p.value}
    })
    const scale=Math.max(Math.abs(min),Math.abs(max))||1
    const range=max/scale-min/scale
    const runs:{x:number;y:number;index:number}[][]=[]
    let last:Datum|null=null
    for(const v of values){
      if(v){
        if(!last||last.segment!==v.segment||last.group!==v.group||last.reference!==v.reference)
          runs.push([])
        runs.at(-1)!.push({x:fractionOf(v.index,length),y:range>0?(max/scale-v.value/scale)/range:.5,index:v.index})
      }
      last=v
    }
    return {slot,runs,min:runs.length?min:null,max:runs.length?max:null}
  })
}
// 仅在参考来源的当前连续段内按实际时差推进。二分定位避免跳过长暂停时逐点循环。
export function advance(view:TimeView,start:number,elapsedMs:number){
  const initial=view.sample('A',start),span=view.span('A',initial.segment)!
  let lo=start,hi=span.lastIndex
  while(lo<hi){
    const m=Math.ceil((lo+hi)/2)
    if(view.sample('A',m).localMs-initial.localMs<=elapsedMs)lo=m
    else hi=m-1
  }
  return {index:lo,stop:lo===span.lastIndex?(lo===view.count-1?'end' as const:'break' as const):null}
}
