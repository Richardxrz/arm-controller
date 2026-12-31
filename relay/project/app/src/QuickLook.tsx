import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type KeyboardEvent,type ReactNode} from 'react'
import {ChevronLeft,ChevronRight,Eye,Pause,Play,X} from 'lucide-react'
import {bus} from './engine.ts'
import {findFrame,fmt,palette,type Frame} from './signal.ts'
import {IconBtn} from './ui.tsx'
import {adjacent,previewTrace} from './quicklook.ts'
import './quicklook.css'

type Target={id:number|string;name:string}

export function useQuickLook<T extends Target>(items:readonly T[]){
  const [selected,choose]=useState<T|null>(null)
  const source=useRef<HTMLButtonElement|null>(null)
  // A project replacement can reuse file names and local numeric IDs.
  const index=selected?items.indexOf(selected):-1
  const close=useCallback(()=>choose(null),[])
  useLayoutEffect(()=>{if(index<0&&selected)close()},[index,selected,close])
  useEffect(()=>{
    window.addEventListener('relay:project-change',close)
    return ()=>window.removeEventListener('relay:project-change',close)
  },[close])
  function open(row:T,button:HTMLButtonElement){
    if(button.disabled||document.querySelector('dialog[open]'))return
    source.current=button
    bus.clearInput()
    choose(row)
  }
  function keys(row:T){
    return {
      'data-ql-choice':'',
      'data-capture-keys':'',
      'aria-keyshortcuts':'Space',
      onClickCapture:(e:{currentTarget:HTMLButtonElement})=>e.currentTarget.focus({preventScroll:true}),
      onKeyDown:(e:KeyboardEvent<HTMLButtonElement>)=>{
        if(e.nativeEvent.isComposing||e.metaKey||e.altKey||e.ctrlKey||e.shiftKey)return
        if(e.code==='Space'||e.key===' '){
          e.preventDefault();e.stopPropagation()
          if(!e.repeat)open(row,e.currentTarget)
        }else if(['ArrowUp','ArrowDown','ArrowRight','ArrowLeft'].includes(e.key)){
          // Keyboard browsing must not select a new model or start playback.
          const rows=e.currentTarget.closest('[data-ql-list]')?.querySelectorAll<HTMLButtonElement>('[data-ql-choice]:enabled')
          if(!rows?.length)return
          e.preventDefault();e.stopPropagation()
          const step=e.key==='ArrowUp'||e.key==='ArrowLeft'?-1:1
          rows[adjacent(Array.from(rows).indexOf(e.currentTarget),step,rows.length)].focus()
        }
      }
    }
  }
  function eye(row:T,disabled=false){
    return <IconBtn className="ql-eye" icon={Eye} label={'快速查看 '+row.name}
      data-capture-keys="" aria-haspopup="dialog" size={16} title={'快速查看 '+row.name+' · 空格键'}
      disabled={disabled} onClick={e=>open(row,e.currentTarget)}/>
  }
  const active=index>=0?items[index]:null
  const move=(step:number)=>choose(items[adjacent(index,step,items.length)]??null)
  const controls={index,itemKey:active?.id,total:items.length,move,close,source:source.current}
  return {keys,eye,active,controls}
}

type LookProps={
  name:string;info:string;index:number;itemKey?:Target['id'];total:number;move:(delta:number)=>void
  close:()=>void;source:HTMLButtonElement|null;children:ReactNode
}
export function QuickLook({name,info,index,itemKey,total,move,close,source,children}:LookProps){
  const dialog=useRef<HTMLDialogElement>(null)
  const focus=useRef<HTMLDivElement>(null)
  const transition=useRef<Animation|null>(null)
  const closing=useRef(false)
  const origin=useCallback(()=>{
    if(!source?.isConnected||bus.reduced)return null
    const rect=source.getBoundingClientRect()
    const dx=rect.x+rect.width/2-innerWidth/2,dy=rect.y+rect.height/2-innerHeight/2
    return {opacity:.06,transform:'translate('+dx*.54+'px,'+dy*.54+'px) scale(.53)'}
  },[source])
  function dismiss(){
    if(closing.current)return
    const d=dialog.current,goal=origin()
    if(!d?.animate||!goal)return close()
    // Reverse even a partially opened animation without snapping to full size.
    const current=getComputedStyle(d)
    const from={opacity:current.opacity,transform:current.transform}
    closing.current=true
    transition.current?.cancel()
    transition.current=d.animate([from,goal],{duration:148,easing:'cubic-bezier(.32,0,.6,1)',fill:'forwards'})
    transition.current.onfinish=close
  }
  useLayoutEffect(()=>{
    const d=dialog.current!
    d.showModal()
    focus.current?.focus({preventScroll:true})
    const start=origin()
    if(start&&d.animate)transition.current=d.animate([start,{opacity:1,transform:'none'}],
      {duration:242,easing:'cubic-bezier(.17,.85,.28,1)'})
    return ()=>{
      if(transition.current)transition.current.onfinish=null
      transition.current?.cancel()
      d.close()
      if(source?.isConnected&&!source.disabled&&!document.querySelector('dialog[open]'))source.focus({preventScroll:true})
    }
  },[source,origin])
  function handle(e:KeyboardEvent<HTMLDialogElement>){
    if(e.metaKey||e.altKey||e.ctrlKey||e.shiftKey||e.nativeEvent.isComposing)return
    const slider=(e.target as Element).closest('input,textarea,select,[contenteditable=true]')
    if(e.key==='Escape'||(!slider&&(e.code==='Space'||e.key===' '))){
      e.preventDefault();e.stopPropagation()
      if(!e.repeat)dismiss()
    }else if(!slider&&(e.key==='ArrowRight'||e.key==='ArrowLeft')){
      e.preventDefault();e.stopPropagation()
      if(total>1&&!closing.current)move(e.key==='ArrowRight'?1:-1)
    }
  }
  return <dialog ref={dialog} className="ql-window" aria-label="快速查看" data-capture-keys=""
    onKeyDown={handle} onCancel={e=>{e.preventDefault();dismiss()}}
    onClick={e=>{if(e.target===e.currentTarget)dismiss()}}>
    <div className="ql-content" tabIndex={-1} ref={focus}>
      <header className="ql-top">
        <div className="ql-nav">
          <IconBtn label="预览上一个" icon={ChevronLeft} size={18} disabled={total<2} onClick={()=>move(-1)}/>
          <IconBtn label="预览下一个" icon={ChevronRight} size={18} disabled={total<2} onClick={()=>move(1)}/>
        </div>
        <div className="ql-title" aria-live="polite" aria-atomic="true">
          <h2 title={name}>{name}</h2>
          <span>{info} · 只读预览</span>
        </div>
        <IconBtn label="关闭快速查看" icon={X} size={18} onClick={dismiss}/>
      </header>
      <div key={itemKey} className="ql-body">{children}</div>
      <div className="ql-footer">
        <span>{index+1} / {total}</span>
        {total>1&&<span><kbd>←</kbd><kbd>→</kbd> 切换</span>}
        <span><kbd>空格</kbd><span className="ql-or"> 或 <kbd>Esc</kbd></span> 关闭</span>
      </div>
    </div>
  </dialog>
}

export function ClipPreview({frames}:{frames:Frame[]}){
  const {paths,limit,width,end}=useMemo(()=>previewTrace(frames),[frames])
  const [t,seek]=useState(0)
  const [playing,play]=useState(false)
  const cursor=findFrame(frames,t)
  useEffect(()=>{
    if(!playing)return
    let prev=performance.now(),job=0
    function tick(now:number){
      if(now-prev>=25){
        const step=(now-prev)/1000;prev=now
        seek(x=>Math.min(end,x+step))
      }
      job=requestAnimationFrame(tick)
    }
    job=requestAnimationFrame(tick)
    return ()=>cancelAnimationFrame(job)
  },[playing,end])
  useEffect(()=>{if(t>=end)play(false)},[t,end])
  return <div className="ql-clip">
    <div className="ql-stats">
      {frames[cursor].v.map((v,i)=><span key={i} style={{color:palette[i]}}>
        <b>J{i}</b><output>{v.toFixed(1)}°</output>
      </span>)}
    </div>
    <div className="ql-plot">
      <div className="ql-axis"><span>{limit}°</span><span>0°</span><span>−{limit}°</span></div>
      <div className="ql-plot-inner">
        <svg aria-label="录制片段六轴角度曲线" role="img" viewBox={'0 0 '+width+' 200'} preserveAspectRatio="none">
          {paths.map((d,i)=><path key={i} d={d} vectorEffect="non-scaling-stroke" fill="none"
            stroke={palette[i]} strokeWidth={1.65} strokeLinecap="round" strokeLinejoin="round"/>)}
        </svg>
        <i className="ql-head" style={{left:t/end*100+'%'}}/>
      </div>
    </div>
    <div className="ql-transport">
      <IconBtn label={playing?'暂停预览':'播放预览'} icon={playing?Pause:Play}
        onClick={()=>{if(t>=end)seek(0);play(!playing)}}/>
      <input type="range" aria-label="预览进度" min={0} max={end} step=".001" value={t}
        aria-valuetext={fmt(t)} onChange={e=>{play(false);seek(e.currentTarget.valueAsNumber)}}/>
      <span>{fmt(t)} <i>/</i> {fmt(end)}</span>
    </div>
  </div>
}
