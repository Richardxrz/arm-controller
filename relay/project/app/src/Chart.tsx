import {useEffect,useRef,useState} from 'react'
import {Activity,Pause,Play} from 'lucide-react'
import {bus,useStateBus} from './engine.ts'
import {type Frame,findFrame,clamp,palette,joints,lightInk,darkInk} from './signal.ts'
import {reasons,type LoadRow} from './loads.ts'
import {PlotWindow,plotRefresh} from './plotWindow.ts'
import {IconBtn,PanelTitle,Picker,tint} from './ui.tsx'

const pad={left:43,right:22,top:12,bottom:29}
const font='11px "Plex", ui-monospace, monospace'
type ChartProps={loads:boolean;clip?:Frame[];time?:number;focus?:number;inspect?:(i:number)=>void}
function graph(ctx:CanvasRenderingContext2D,w:number,h:number,samples:Frame[],t:number,span:number,muted:number[],focus:number,cursor:number,playing:boolean,loads:boolean){
  const dark=bus.prefs.dark
  const ink=dark?darkInk:lightInk
  const a=pad.left,b=w-pad.right,c=pad.top,d=h-pad.bottom
  const r=b-a,H=d-c
  if(r<=0||H<=0)return
  if(!samples.length){ctx.clearRect(0,0,w,h);return}
  const start=t-span
  const x=(time:number)=>a+(time-start)*r/span
  const first=Math.max(findFrame(samples,start)-1,0)
  const last=findFrame(samples,t)
  let range=50
  if(loads){
    let max=.00005
    for(let i=first;i<=last;i++)for(let j=0;j<6;j++)if(!muted.includes(j))max=Math.max(max,Math.abs(samples[i].v[j]))
    const order=10**Math.floor(Math.log10(max))
    range=([1,2,4,6,8,10].find(x=>x*order>=max)??10)*order
  }else for(let i=first;i<=last;i++)if(samples[i].v.some((v,j)=>Math.abs(v)>50&&!muted.includes(j))){range=100;break}
  const y=(v:number)=>c+H*.5-v*H/(range*2)
  ctx.clearRect(0,0,w,h)
  ctx.font=font;ctx.textBaseline='middle'
  ctx.fillStyle=dark?'#a8b2bf':'#526275'
  ctx.textAlign='right'
  ctx.lineWidth=1
  for(let i=0;i<=4;i++){
    const yi=Math.round(c+i*H/4)+.5
    ctx.beginPath();ctx.moveTo(a,yi);ctx.lineTo(b,yi)
    ctx.strokeStyle=i===2?(dark?'#4a4e56':'#acb8c3'):(dark?'#30333a':'#dfe5eb');ctx.stroke()
    const yLabel=range-i*range/2
    ctx.fillText(loads?Number(yLabel.toPrecision(3)).toString():String(yLabel)+'°',a-9,yi)
  }
  const ticks=r>780&&span===10?10:5
  ctx.textAlign='center'
  for(let i=0;i<=ticks;i++){
    const xi=Math.round(a+i*r/ticks)+.5
    ctx.beginPath();ctx.moveTo(xi,c);ctx.lineTo(xi,d)
    ctx.strokeStyle=dark?'#2e3239':'#e1e6ec';ctx.setLineDash([2,3]);ctx.stroke()
    const label=playing?(start+i*span/ticks).toFixed(span<1?2:1):String(-span+i*span/ticks)
    ctx.fillText(label+'s',xi,d+16)
  }
  ctx.setLineDash([])
  if(loads){
    ctx.fillStyle=dark?'#ffc293':'#995a18'
    for(let i=first;i<=last;i++)if((samples[i] as LoadRow).mode>1){
      const px=x(samples[i].t)
      ctx.fillRect(px,d-2,Math.max(1,(r/span)*.0101),2)
    }
  }
  ctx.save()
  ctx.beginPath();ctx.rect(a-1,c-3,r+4,H+6);ctx.clip()
  ctx.lineJoin='round'
  // Include extrema between screen pixels, even for a single-sample pulse.
  const step=Math.max(1,Math.floor((last-first)/r))
  for(let j=0;j<6;j++){
    if(muted.includes(j))continue
    ctx.beginPath()
    ctx.strokeStyle=ink[j]
    ctx.lineWidth=focus===j?2.4:1.65
    ctx.globalAlpha=focus>=0&&focus!==j?.28:1
    let prev=-Infinity
    for(let i=first;i<=last;i+=step){
      const end=Math.min(i+step,last+1)
      let low=i,high=i
      for(let k=i+1;k<end;k++){
        if(samples[k].v[j]<samples[low].v[j])low=k
        if(samples[k].v[j]>samples[high].v[j])high=k
      }
      const fst=Math.min(low,high),snd=Math.max(low,high)
      const pt=samples[fst],px=x(pt.t),py=y(pt.v[j])
      if(pt.t-prev>Math.max(.09,step*.022))ctx.moveTo(px,py)
      else ctx.lineTo(px,py)
      if(fst!==snd)ctx.lineTo(x(samples[snd].t),y(samples[snd].v[j]))
      prev=samples[snd].t
    }
    const end=samples[last]
    ctx.lineTo(x(end.t),y(end.v[j]))
    ctx.stroke()
    ctx.fillStyle=ink[j]
    ctx.beginPath();ctx.arc(x(end.t),y(end.v[j]),2.3,0,Math.PI*2);ctx.fill()
  }
  ctx.restore()
  if(cursor<a||cursor>b)return
  const item=samples[findFrame(samples,start+(cursor-a)/r*span)]
  ctx.beginPath();ctx.moveTo(cursor,c);ctx.lineTo(cursor,d);ctx.strokeStyle='#90959b';ctx.stroke()
  const width=loads?145:114
  const bx=clamp(cursor+(cursor<b-width-23?12:-width-13),a,b-width)
  const line=Math.min((H-5)/7,18)
  ctx.beginPath();ctx.roundRect(bx,c,width,7*line+7,6)
  ctx.fillStyle='#0b0d11ed';ctx.fill()
  ctx.strokeStyle='#41464d';ctx.stroke()
  ctx.fillStyle='#b3b8c1';ctx.textAlign='left'
  ctx.fillText((item.t-(playing?0:t)).toFixed(2)+' s'+(loads?' · '+reasons[(item as LoadRow).mode]:''),bx+11,c+line*.66+2)
  for(let j=0;j<6;j++){
    ctx.fillStyle=darkInk[j]
    const py=c+line*(1.66+j)+2
    ctx.textAlign='left';ctx.fillText('J'+j,bx+11,py);ctx.textAlign='right';ctx.fillText(loads?Number(item.v[j].toPrecision(4))+' N·m':item.v[j].toFixed(2)+'°',bx+width-11,py)
    if(!muted.includes(j)){ctx.beginPath();ctx.arc(x(item.t),y(item.v[j]),3.3,0,Math.PI*2);ctx.fill()}
  }
}

// Keep a single backing store for each of the two plot dimensions.
const plots = new Map<string,HTMLCanvasElement>()
export function Chart({loads,clip,time,focus=-1,inspect}:ChartProps){
  const [muted,setMuted]=useState<number[]>([])
  const [span,setSpan]=useState(10)
  const [frozen,freeze]=useState<Frame[]|null>(null)
  const cursor=useRef(-1)
  const ref=useRef<HTMLDivElement>(null)
  const wake=useRef<()=>void>(()=>{})
  const state=useRef({clip,time,muted,span,frozen,focus,loads})
  state.current={clip,time,muted,span,frozen,focus,loads}
  const {prefs,loadStudy}=useStateBus()
  useEffect(()=>{
    cursor.current=-1
    const key=state.current.clip?'play':'live'
    const canvas=plots.get(key)??document.createElement('canvas')
    plots.delete(key)
    canvas.setAttribute('aria-label','六个关节的角度变化')
    ref.current!.appendChild(canvas)
    const ctx=canvas.getContext('2d')!
    const series=new PlotWindow()
    const scene=canvas.closest('main')?.querySelector('.scene')
    let w=0,h=0
    let inView=typeof IntersectionObserver==='undefined'
    const redraw=plotRefresh(bus.sampleSubscribe,draw)
    const refresh=()=>{
      const {clip,frozen,loads}=state.current
      if(!loads)series.clear()
      const visible=inView&&w>0&&h>0&&!document.hidden&&!scene?.classList.contains('full')
      // 只在可见且实时跟随时订阅新批次。回放、暂停和指针悬停由显式更新唤醒。
      redraw.update(visible,!clip&&!frozen)
    }
    wake.current=refresh
    const resize=()=>{
      const dpr=Math.min(window.devicePixelRatio||1,1.5)
      w=canvas.clientWidth;h=canvas.clientHeight
      const width=Math.floor(w*dpr),height=Math.floor(h*dpr)
      if(canvas.width!==width)canvas.width=width
      if(canvas.height!==height)canvas.height=height
      ctx.setTransform(dpr,0,0,dpr,0,0)
      refresh()
    }
    function draw(){
      if(document.hidden)return
      const {clip,time,muted,span,frozen,focus,loads}=state.current
      const raw=clip||frozen||bus.samples
      if(!raw.length)return
      const samples=loads?series.read(bus.loadStudy,raw,!!clip):raw
      const label=loads?'六轴输出扭矩估算，单位牛米':'六个关节的角度变化'
      if(canvas.getAttribute('aria-label')!==label)canvas.setAttribute('aria-label',label)
      const length=samples[samples.length-1].t
      const width=clip?Math.max(.01,Math.min(span,length)):span
      const start=clip?clamp((time||0)-width*.52,0,Math.max(0,length-width)):0
      const t=clip?start+width:length
      graph(ctx,w,h,samples,t,width,muted,muted.includes(focus)?-1:focus,cursor.current,!!clip,loads)
      if(clip){
        const px=pad.left+((time||0)-start)/width*(w-pad.left-pad.right)
        ctx.beginPath();ctx.moveTo(px,pad.top);ctx.lineTo(px,h-pad.bottom)
        ctx.lineWidth=1.75;ctx.strokeStyle=bus.prefs.dark?'#ebf3ff':'#162f4b';ctx.stroke()
      }
    }
    const observer=new ResizeObserver(resize)
    const intersection=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{
      inView=!!entries.at(-1)?.isIntersecting
      refresh()
    })
    const full=scene&&typeof MutationObserver!=='undefined'?new MutationObserver(refresh):null
    if(scene)full?.observe(scene,{attributes:true,attributeFilter:['class']})
    intersection?.observe(canvas)
    resize();observer.observe(canvas)
    document.addEventListener('visibilitychange',refresh)
    return ()=>{
      redraw.dispose();wake.current=()=>{}
      document.removeEventListener('visibilitychange',refresh)
      intersection?.disconnect();full?.disconnect();observer.disconnect()
      canvas.remove();plots.set(key,canvas)
    }
  },[])
  useEffect(()=>{if(!prefs.hints)cursor.current=-1;wake.current()},[clip,time,muted,span,frozen,focus,prefs,loads,loadStudy])
  return <article className="panel chart">
    <PanelTitle icon={Activity} extra={<>
      <div className="legend">{joints.map((name,i)=><button key={name} className={muted.includes(i)?'muted':''} data-focus={focus===i} title={name+(muted.includes(i)?' · 点击显示':' · 点击隐藏')} aria-label={'显示 J'+i} aria-pressed={!muted.includes(i)}
       style={tint(palette[i])} onPointerEnter={()=>inspect?.(i)} onPointerLeave={()=>inspect?.(-1)}
       onClick={()=>setMuted(muted.includes(i)?muted.filter(n=>n!==i):[...muted,i])}><i/>J{i}</button>)}</div>
      <div className="options-end">
      {!clip&&<IconBtn icon={frozen?Play:Pause} active={!!frozen} label={frozen?'继续波形':'暂停波形'} size={15} onClick={()=>{bus.plotPaused=!frozen;freeze(frozen?null:bus.samples.slice());bus.update()}}/>}
      <Picker label="波形时间范围" values={[[ '5','5 s'],['10','10 s'],['30','30 s']]} value={String(span)} change={v=>setSpan(Number(v))}/>
      </div>
    </>}>{loads?(frozen?'暂停 · N·m':'扭矩 · N·m'):clip?'录制波形':frozen?'波形已暂停':'实时波形'}</PanelTitle>
    <div className="plot" ref={ref}
      onPointerMove={e=>{if(prefs.hints){cursor.current=e.nativeEvent.offsetX;wake.current()}}} onPointerLeave={()=>{cursor.current=-1;wake.current()}}/>
  </article>
}
