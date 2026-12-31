import {clamp,findFrame,type Frame} from '../signal.ts'

export type Interval={a:number;b:number}
export type Edge='a'|'b'
export type Break={index:number;dt:number;kind:'cut'|'gap'}
export const entire=(frames:Frame[]):Interval=>({a:0,b:frames.length-1})

export function stamp(t:number){
  // 先取整再分解，避免在分钟交界处出现 00:59.1000。
  const ms=Math.round(Math.max(0,t)*1000)
  const two=(n:number)=>String(n).padStart(2,'0')
  return two(Math.floor(ms/60000))+':'+two(Math.floor(ms/1000)%60)+'.'+String(ms%1000).padStart(3,'0')
}
export function seconds(t:number){
  const precision=Math.abs(t*1000-Math.round(t*1000))<1e-7?3:6
  return t.toFixed(precision)+' s'
}

// 点击吸附到最近的实际样本。连续播放仍保留上一帧，直至下一帧的时间戳。
export function nearest(frames:Frame[],time:number){
  const left=findFrame(frames,time)
  if(left===frames.length-1)return left
  return time>(frames[left].t+frames[left+1].t)/2?left+1:left
}

export function mark(range:Interval,edge:Edge,index:number,last:number):Interval{
  return edge==='a'?{a:clamp(index,0,range.b-1),b:range.b}:{a:range.a,b:clamp(index,range.a+1,last)}
}

export function advance(time:number,elapsed:number,start:number,end:number,repeat:boolean){
  const next=(time<start||time>end?start:time)+elapsed
  if(next<end)return next
  if(!repeat||end<=start)return end
  return start+(next-start)%(end-start)
}

export function interruptions(frames:Frame[]):Break[]{
  const deltas=frames.slice(1).map((f,i)=>f.t-frames[i].t).sort((a,b)=>a-b)
  const mid=Math.floor(deltas.length/2)
  // 不把慢速采样当丢帧。至少有三个间隔才提示相对中位数异常长的时间段。
  const median=deltas.length<3?Infinity:deltas.length%2?deltas[mid]:(deltas[mid-1]+deltas[mid])/2
  const events:Break[]=[]
  for(let i=1;i<frames.length;i++){
    const dt=frames[i].t-frames[i-1].t
    if(frames[i].cut)events.push({index:i,dt,kind:'cut'})
    else if(dt>3*median+1e-9)events.push({index:i,dt,kind:'gap'})
  }
  return events
}

// 间断属于相邻两帧之间的边。A 之前的间断不计入本次选段。
export function analyze(frames:Frame[],range:Interval,events:Break[]){
  const {a,b}=range
  const axes=frames[a].v.map((first,axis)=>{
    const last=frames[b].v[axis]
    let min=a,max=a
    for(let i=a+1;i<=b;i++){
      const v=frames[i].v[axis]
      if(v<frames[min].v[axis])min=i
      if(v>frames[max].v[axis])max=i
    }
    return {axis,first,last,diff:last-first,min,max}
  })
  const within=events.filter(e=>e.index>a&&e.index<=b)
  const cuts=within.filter(e=>e.kind==='cut').length
  return {axes,within,cuts,gaps:within.length-cuts,count:b-a+1,duration:frames[b].t-frames[a].t}
}

// 七列 CSV 按既有格式写三位小数。时间舍入后重叠时，拒绝导出无法重新导入的选段。
export function csvReady(frames:Frame[],range:Interval){
  const {a,b}=range
  if(a<0||b>=frames.length||b<=a)return false
  const origin=frames[a].t
  for(let i=a+1;i<=b;i++){
    const current=frames[i].t,previous=frames[i-1].t
    // 相差超过 1 ms 的相邻帧必定写出不同的时间。只在边界附近实际格式化。
    if(current-previous<=.001000001&&(current-origin).toFixed(3)===(previous-origin).toFixed(3))return false
  }
  return true
}
export function selection(frames:Frame[],range:Interval):Frame[]|null{
  if(!csvReady(frames,range))return null
  const origin=frames[range.a].t
  return frames.slice(range.a,range.b+1).map(f=>({t:f.t-origin,v:f.v.slice()}))
}

export function curve(frames:Frame[],axis:number,domain:Interval,events:Break[],width=960){
  const {a,b}=domain
  const start=frames[a].t,span=frames[b].t-start
  const x=(i:number)=>(frames[i].t-start)/span*width
  const value=(i:number)=>frames[i].v[axis]
  let low=value(a),high=low
  for(let i=a+1;i<=b;i++){low=Math.min(low,value(i));high=Math.max(high,value(i))}
  const pad=Math.max(.1,(high-low)*.1)
  const top=high+pad,bottom=low-pad
  const y=(i:number)=>(top-value(i))/(top-bottom)*100
  const breaks=new Set<number>()
  let ticks='',gaps='',line='',fill=''
  for(const event of events){
    const i=event.index
    if(i<=a||i>b)continue
    breaks.add(i)
    ticks+='M'+x(i).toFixed(2)+' 0v100'
    if(event.kind==='gap')gaps+='M'+x(i-1).toFixed(2)+' 0H'+x(i).toFixed(2)+'v100H'+x(i-1).toFixed(2)+'Z'
  }
  // 按真实时间在每个屏幕列中保留首、尾和峰谷。选点始终用未抽稀的原帧。
  let part='',first=0
  for(let i=a;i<=b;){
    const pixel=Math.floor(x(i))
    let next=i+1,lo=i,hi=i
    while(next<=b&&!breaks.has(next)&&Math.floor(x(next))===pixel){
      if(value(next)<value(lo))lo=next
      if(value(next)>value(hi))hi=next
      next++
    }
    if(!part)first=i
    let last=-1
    for(const n of [i,Math.min(lo,hi),Math.max(lo,hi),next-1]){
      if(n===last)continue
      part+=(part?'L':'M')+x(n).toFixed(2)+' '+y(n).toFixed(2)
      last=n
    }
    if(next>b||breaks.has(next)){
      if(first===next-1)part+='h0.01'
      line+=part
      fill+=part+'V100H'+x(first).toFixed(2)+'Z'
      part=''
    }
    i=next
  }
  return {x,y,width,top,bottom,start,span,line,fill,ticks,gaps}
}
