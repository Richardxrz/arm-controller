import {useId,useMemo,useRef,type KeyboardEvent,type PointerEvent} from 'react'
import {clamp} from '../signal.ts'
import {curve,nearest,seconds,type Edge} from './analysis.ts'
import type {Replay} from './useReplay.ts'

type Props={r:Replay;axis:number;zoom:boolean}
export function ReviewPlot({r,axis,zoom}:Props){
  const track=useRef<HTMLDivElement>(null)
  const gradient=useId().replace(/[^a-z0-9]/gi,'')
  const domain=zoom?r.range:r.full
  const plot=useMemo(()=>curve(r.frames,axis,domain,r.events),[r.frames,axis,domain,r.events])
  const pct=(i:number)=>plot.x(i)/plot.width*100+'%'
  const sample=(clientX:number)=>{
    const rect=track.current!.getBoundingClientRect()
    const ratio=clamp((clientX-rect.left)/Math.max(rect.width,1),0,1)
    return nearest(r.frames,plot.start+ratio*plot.span)
  }
  const drag=(e:PointerEvent<HTMLElement>,edge?:Edge)=>{
    if(!e.isPrimary||e.button!==0)return
    e.currentTarget.focus({preventScroll:true})
    e.currentTarget.setPointerCapture(e.pointerId)
    if(edge)r.jump(r.range[edge])
    else r.jump(sample(e.clientX))
  }
  const move=(e:PointerEvent<HTMLElement>,edge?:Edge)=>{
    if(!e.currentTarget.hasPointerCapture(e.pointerId))return
    const i=sample(e.clientX)
    if(edge){if(i!==r.range[edge])r.put(edge,i)}
    else if(i!==r.index)r.jump(i)
  }
  const handle=(edge:Edge)=>{
    const start=edge==='a'
    const name=start?'起点 A':'终点 B'
    const i=r.range[edge],min=start?0:r.range.a+1,max=start?r.range.b-1:r.full.b
    const key=(e:KeyboardEvent)=>{
      if(e.metaKey||e.ctrlKey||e.altKey||e.shiftKey)return
      if(e.key==='ArrowLeft'||e.key==='ArrowDown')r.put(edge,i-1)
      else if(e.key==='ArrowRight'||e.key==='ArrowUp')r.put(edge,i+1)
      else if(e.key==='Home')r.put(edge,min)
      else if(e.key==='End')r.put(edge,max)
      else return
      e.preventDefault();e.stopPropagation()
    }
    return <div className={'rp-bound rp-'+edge} style={{left:pct(i)}}>
      {zoom?<b>{edge.toUpperCase()}</b>:
        <button role="slider" aria-label={name} title={'拖动调整'+name} aria-valuemin={min+1} aria-valuemax={max+1}
          aria-valuenow={i+1} aria-valuetext={'第 '+(i+1)+' 帧，'+seconds(r.frames[i].t)}
          onPointerDown={e=>drag(e,edge)} onPointerMove={e=>move(e,edge)}
          onKeyDown={key} onClick={e=>{if(e.detail===0)r.jump(i)}}>
          <b>{edge.toUpperCase()}</b>
        </button>}
    </div>
  }
  const tickDigits=plot.span<.004?6:plot.span<.4?3:plot.span<4?2:1
  const degrees=plot.top-plot.bottom<1?2:1
  return <div className="rp-plot">
    <div className="rp-levels" aria-hidden="true">
      {[plot.top,(plot.top+plot.bottom)/2,plot.bottom].map((v,i)=><span key={i}>{v.toFixed(degrees)}°</span>)}
    </div>
    <div className="rp-track" ref={track}>
      <svg viewBox={'0 0 '+plot.width+' 100'} preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--tint)" stopOpacity={.24}/>
          <stop offset="1" stopColor="var(--tint)" stopOpacity={.015}/>
        </linearGradient></defs>
        <path className="rp-grid" d="M0 0H960M0 25H960M0 50H960M0 75H960M0 100H960M240 0V100M480 0V100M720 0V100"/>
        <path fill={'url(#'+gradient+')'} d={plot.fill}/>
        <path className="rp-line" d={plot.line}/>
        <path fill="var(--warn)" opacity={.1} d={plot.gaps}/>
        <path className="rp-cuts" d={plot.ticks}/>
      </svg>
      <div className="rp-mask" style={{width:pct(r.range.a)}}/>
      <div className="rp-mask" style={{left:pct(r.range.b),right:0}}/>
      <div className="rp-scrub" role="slider" tabIndex={0} data-first="" aria-label="逐帧定位"
        aria-valuemin={domain.a+1} aria-valuemax={domain.b+1} aria-valuenow={r.index+1}
        aria-valuetext={'第 '+(r.index+1)+' 帧，'+seconds(r.frames[r.index].t)}
        onKeyDown={e=>r.keys(e,domain)} onPointerDown={e=>drag(e)} onPointerMove={e=>move(e)} onPointerUp={e=>move(e)}/>
      <div className="rp-head" style={{left:pct(r.index)}}>
        <i style={{top:plot.y(r.index)+'%'}}/>
      </div>
      {handle('a')}{handle('b')}
      <div className="rp-times" aria-hidden="true">
        {[0,1,2,3,4].map(i=><span key={i} style={{left:i*25+'%'}}>{(plot.start+plot.span*i/4).toFixed(tickDigits)}s</span>)}
      </div>
    </div>
  </div>
}
