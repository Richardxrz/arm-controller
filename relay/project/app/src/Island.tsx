import {ChevronDown,Activity,ArrowUpRight,Pause,Radio} from 'lucide-react'
import {useEffect,useRef,useState} from 'react'
import {useLive,useStateBus} from './engine.ts'
import {fmt} from './signal.ts'

function Recording(){
  const {elapsed}=useLive()
  return <span className="island-time"><Radio size={14}/>{fmt(elapsed)}</span>
}

export function Island({page,inspect,mode}:{page:number;inspect:()=>void;mode:()=>void}){
  const {record,rate,reception,active,devices,running,plotPaused}=useStateBus()
  const [open,reveal]=useState(false)
  const root=useRef<HTMLDivElement>(null)
  const trigger=useRef<HTMLButtonElement>(null)
  const snap=open?reception.snapshot():null
  const paused=plotPaused&&page===0
  const live=record?'record':paused?'paused':page===3?'playback':'active'
  useEffect(()=>{reveal(false)},[page])
  useEffect(()=>{
    if(!open)return
    const away=(e:Event)=>{if(!root.current?.contains(e.target as Node))reveal(false)}
    const exit=(e:KeyboardEvent)=>{if(e.key==='Escape'){reveal(false);trigger.current?.focus()}}
    document.addEventListener('pointerdown',away,true)
    document.addEventListener('focusin',away,true)
    document.addEventListener('keydown',exit)
    return ()=>{
      document.removeEventListener('pointerdown',away,true)
      document.removeEventListener('focusin',away,true)
      document.removeEventListener('keydown',exit)
    }
  },[open])
  return <div className="island-rail">
    <div className={'island'+(open?' expanded':'')} data-state={live} ref={root}>
      <div className="island-line">
        <button className="environment" aria-label="模拟环境" title="查看当前环境" onClick={()=>{reveal(false);mode()}}>
          <i className="island-light" data-running={running}/><span>模拟环境</span>
        </button>
        <button className="island-toggle" ref={trigger} aria-expanded={open} aria-controls="island-details"
          aria-label={open?'收起状态岛':'展开状态岛'} title={open?'收起状态':'查看实时状态'} onClick={()=>reveal(!open)}>
          <span key={live} className="island-focus">
            {record?<Recording/>:paused?<><Pause size={12}/>波形暂停</>:page===3?<><Activity size={13}/>回放</>:
              <><Activity size={15}/>{rate?rate+' Hz':'采样中'}</>}
          </span>
          <ChevronDown className="island-chevron" size={13}/>
        </button>
      </div>
      <div id="island-details" className="island-details" aria-hidden={!open} inert={!open}>
        {snap&&<>
          <div className="island-cells">
            <div><span>当前采样</span><b>{rate?rate+' Hz':'—'}</b></div>
            <div><span>启用输入</span><b>{active} / {devices.length}</b></div>
            <div><span>收样间隔 P95</span><b>{snap.p95===null?'—':snap.p95.toFixed(1)+' ms'}</b></div>
          </div>
          <button className="island-more" onClick={()=>{reveal(false);inspect()}}>
            <span>{record?'正在录制六轴数据':paused?'仅暂停波形，仍在采样':snap.missing+snap.repeat?'采样时间戳有异常':running?'已接收 '+snap.samples.toLocaleString('zh-CN')+' 帧':'等待模拟数据'}</span>
            <strong>诊断<ArrowUpRight size={14}/></strong>
          </button>
        </>}
      </div>
    </div>
  </div>
}
