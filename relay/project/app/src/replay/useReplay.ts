import {useEffect,useLayoutEffect,useMemo,useState,type KeyboardEvent} from 'react'
import {clamp,findFrame,type Frame} from '../signal.ts'
import {advance,entire,interruptions,mark,nearest,type Edge} from './analysis.ts'

export function useReplay(frames:Frame[],blocked:boolean){
  const [seek,go]=useState(0)
  const [playing,play]=useState(false)
  const [speed,setSpeed]=useState(1)
  const [loop,repeat]=useState(false)
  const [review,open]=useState(false)
  const full=useMemo(()=>entire(frames),[frames])
  const [range,save]=useState(full)
  const bounds=range.b<=full.b?range:full
  const {a,b}=bounds
  const start=frames[a].t,stop=frames[b].t,end=frames[full.b].t
  const index=findFrame(frames,seek)
  const events=useMemo(()=>interruptions(frames),[frames])

  const reset=()=>{
    play(false);go(0);open(false);repeat(false);save(full)
  }
  useLayoutEffect(reset,[frames])
  useEffect(()=>{
    if(!playing||blocked)return
    let prev=performance.now(),job=0
    const move=(now:number)=>{
      job=requestAnimationFrame(move)
      if(now-prev<23)return
      const delta=(now-prev)*speed/1000
      prev=now
      go(t=>advance(t,delta,start,stop,loop))
    }
    const resetClock=()=>{prev=performance.now()}
    job=requestAnimationFrame(move)
    document.addEventListener('visibilitychange',resetClock)
    return ()=>{
      cancelAnimationFrame(job)
      document.removeEventListener('visibilitychange',resetClock)
    }
  },[playing,speed,start,stop,blocked,loop])
  useEffect(()=>{if(seek>=stop&&!loop)play(false)},[seek,stop,loop])

  const toggle=()=>{
    if(!playing&&(seek<start||seek>=stop))go(start)
    play(!playing)
  }
  const jump=(i:number)=>{
    play(false)
    go(frames[clamp(i,0,full.b)].t)
  }
  const seekTo=(time:number)=>jump(nearest(frames,time))
  const put=(edge:Edge,i:number)=>{
    const next=mark(bounds,edge,i,full.b)
    save(next);jump(next[edge])
  }
  const clear=()=>{play(false);save(full)}
  const inspect=(openSheet:boolean)=>{play(false);open(openSheet)}
  const watch=()=>{go(start);open(false);play(true)}

  // 快捷键仅在控制条或复核面板获得焦点时有效，保留按钮与原生下拉框行为。
  const keys=(e:KeyboardEvent<HTMLElement>,limits=full)=>{
    if(e.defaultPrevented||e.metaKey||e.ctrlKey||e.altKey||e.shiftKey||e.nativeEvent.isComposing)return
    const target=e.target as HTMLElement
    if(target.closest('select,textarea,input:not([type="range"]),[contenteditable=true]'))return
    if(e.key==='ArrowLeft'||e.key==='ArrowDown')jump(Math.max(limits.a,index-1))
    else if(e.key==='ArrowRight'||e.key==='ArrowUp')jump(Math.min(limits.b,index+1))
    else if(e.key==='Home')jump(limits.a)
    else if(e.key==='End')jump(limits.b)
    else if(review&&e.code==='KeyI'){if(index<b)put('a',index)}
    else if(review&&e.code==='KeyO'){if(index>a)put('b',index)}
    else if(e.code==='Space'&&!target.closest('button')){if(!e.repeat)toggle()}
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  return {frames,full,range:bounds,partial:a!==0||b!==full.b,start,stop,end,events,review,
    seek,index,playing,speed,loop,toggle,setSpeed,repeat,reset,pause:()=>play(false),
    jump,seekTo,put,clear,inspect,watch,keys}
}

export type Replay=ReturnType<typeof useReplay>
