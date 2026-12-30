import {createRoot} from 'react-dom/client'
import {createPortal} from 'react-dom'
import {Activity as Surface, useRef, type ReactNode} from 'react'
import {useEffect,useLayoutEffect,useState,type CSSProperties} from 'react'
import {AnimatePresence,MotionConfig,motion} from 'motion/react'
import {LayoutDashboard,Cable,Workflow,History,Settings2,Circle,Square,Radio,Check,CircleAlert,Box,Signal,Clock3,Layers3,Sun,Moon} from 'lucide-react'
import {Brand,IconBtn} from './ui.tsx'
import {Workbench} from './Workbench.tsx'
import {Devices,Mapping,Playback,Dialog,type DialogId} from './Pages.tsx'
import {bus,useLive,useStateBus} from './engine.ts'
import {isDesktop} from './bridge.ts'
import {clockText,fmt,lightInk,darkInk} from './signal.ts'
import './han.css'
import './style.css'
import './studio.css'
import './pages.css'
import './responsive.css'
import './motors.css'
import './atelier.css'
import './rose.css'
import './bindings.css'
import './loads.css'
import {Library} from './library/Library.tsx'
import {Island} from './Island.tsx'

const tabs=[
  {title:'工作台',icon:LayoutDashboard},
  {title:'设备中心',icon:Cable},
  {title:'输入映射',icon:Workflow},
  {title:'数据回放',icon:History},
  {title:'模型库',icon:Box},
]
function RecordBtn(){
  const {record,elapsed,beginCapture,stopCapture,running,captures}=useLive(!!bus.record)
  const limit=captures.length>=13
  return record?<button className="primary recording" onClick={stopCapture} aria-label="停止录制"><Square size={13} fill="currentColor"/><span>{fmt(elapsed)}</span></button>:
    <button className="primary" onClick={beginCapture} disabled={!running||limit} aria-label="开始录制" title={limit?'已达 12 条，先在数据回放中删除一条':'录制当前六轴角度，单段最多 120 秒'}>
      <Circle className="rec-icon" size={13} strokeWidth={2.15}/><span>开始录制</span>
    </button>
}

function Footer({inspect}:{inspect:()=>void}){
  const {active,devices,rate,backend,record,running}=useStateBus()
  const [now,setNow]=useState(new Date())
  useEffect(()=>{const t=window.setInterval(()=>setNow(new Date()),1000);return()=>clearInterval(t)},[])
  return <footer className="status">
    <div className="status-left">
      <span><i className={'dot '+(running?'live':'')}/>{rate?'运行正常':running?'开始采样':'等待数据'}</span>
      <i className="divider"/><span><Layers3/>设备 <b>{active}/{devices.length}</b></span>
      <i className="divider"/><button className="inspect-rate" title="查看接收速率、样本连续性和到达间隔" aria-label="采样诊断" onClick={inspect}><Signal/>采样 <b>{rate?Math.max(1,rate)+' Hz':'—'}</b></button>
      {record&&<span className="status-rec"><Radio/>录制中</span>}
    </div>
    <div className="status-right"><span><Box/>{backend}</span><i className="divider"/><span className="version">v0.17.0</span>
      <i className="divider"/><span><Clock3/><b>{clockText(now)}</b></span>
    </div>
  </footer>
}

// Retain the state of a visited page, including an in-progress mapping and
// a frozen plot. React Activity suspends effects when its surface is inactive.
// Detach the DOM as well, so only the active monitor is focusable or searchable.
function WorkspaceTab({active,children}:{active:boolean;children:ReactNode}){
  const holder=useRef<HTMLDivElement>(null)
  const [pane]=useState(()=>{const el=document.createElement('div');el.className='tab';return el})
  const visited=useRef(false)
  useLayoutEffect(()=>{
    if(!active)return
    visited.current=true
    holder.current!.appendChild(pane)
    return ()=>pane.remove()
  },[active,pane])
  return <div className="tab-host" ref={holder} hidden={!active}>
    {(active||visited.current)&&createPortal(<Surface mode={active?'visible':'hidden'}>{children}</Surface>,pane)}
  </div>
}

function App(){
  const [page,setPage]=useState(0)
  const content=useRef<HTMLDivElement>(null)
  const lastPage=useRef(page)
  useLayoutEffect(()=>{
    bus.clearInput()
    const direction=Math.sign(page-lastPage.current)
    lastPage.current=page
    const node=content.current?.querySelector<HTMLElement>('.tab-host:not([hidden]) .tab')
    if(!node||!direction||bus.reduced||!node.animate)return
    const offset=direction*Math.min(innerWidth*.026,26)
    const anim=node.animate([
      {opacity:.56,transform:'translate3d('+offset+'px,0,0) scale(.997)'},
      {opacity:1,transform:'translate3d(0,0,0) scale(1)'}
    ],{duration:310,easing:'cubic-bezier(.21,.78,.26,1)'})
    return ()=>anim.cancel()
  },[page])
  const [dialog,modal]=useState<DialogId>(null)
  const [device,select]=useState('pad')
  const {prefs,notice,problem,finish}=useStateBus()
  useEffect(()=>{
    document.documentElement.dataset.hasRecordings=(bus.captures.length>1||bus.record)?'yes':'no'
  },[bus.captures.length,bus.record])
  const theme=prefs.dark?'dark':'light'
  useLayoutEffect(()=>{
    document.documentElement.dataset.theme=theme
    if(isDesktop)document.title='Relay · I/O 控制终端'+(prefs.dark?' · 深色':'')
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',prefs.dark?'#261e29':'#fce2ea')
  },[theme])
  const colors=Object.fromEntries((prefs.dark?darkInk:lightInk).map((color,i)=>['--channel-'+i,color])) as CSSProperties
  const open=(id:string)=>{select(id);setPage(1)}
  const add=()=>modal('add')
  return <MotionConfig reducedMotion={prefs.reduce?'always':'user'}>
    <div className={'application'+(prefs.reduce?' reduce':'')} data-glass={finish==='粉晶'||finish==='烟晶'||finish==='冰晶'?'true':undefined} data-theme={theme} style={colors}>
      {prefs.sky&&<div aria-hidden="true" className={'spring-sky'+(page===0?' focus-sky':'')}/>}
      <header className="topbar">
        <div className="identity"><Brand/><span className="word-divider"/><span className="brand-caption">机械臂终端</span></div>
        <nav aria-label="主导航">
          {tabs.map(({title,icon:Icon},i)=><button key={title} onClick={()=>setPage(i)} aria-current={i===page?'page':undefined}>
            <Icon size={17}/><span>{title}</span>{i===page&&<motion.i layoutId="nav-line" transition={{duration:bus.reduced?0:.31,ease:[.2,.8,.3,1]}}/>}
          </button>)}
        </nav>
        <Island page={page} inspect={()=>modal('health')} mode={()=>modal('mode')}/>
        <div className="top-actions">
          <IconBtn icon={prefs.dark?Sun:Moon} label="切换主题" size={17} title={prefs.dark?'切换至浅色':'切换至深色'} onClick={()=>bus.setting('dark')}/>
          <IconBtn icon={Settings2} label="工作台设置" size={19} onClick={()=>modal('prefs')}/>
          <RecordBtn/>
        </div>
      </header>
      <div className="content" ref={content}>
        <WorkspaceTab active={page===0}><Workbench open={open} add={add} map={()=>setPage(2)}/></WorkspaceTab>
        <WorkspaceTab active={page===1}><Devices id={device} select={select} add={add} map={()=>setPage(2)}/></WorkspaceTab>
        <WorkspaceTab active={page===2}><Mapping done={()=>setPage(0)}/></WorkspaceTab>
        <WorkspaceTab active={page===3}><Playback/></WorkspaceTab>
        <WorkspaceTab active={page===4}><Library/></WorkspaceTab>
      </div>
      <Footer inspect={()=>modal('health')}/>
      <AnimatePresence>
        {dialog&&<Dialog mode={dialog} key={dialog} close={()=>modal(null)} added={open}/>}
        {notice&&<motion.div className={'toast'+(problem?' problem':'')} role="status" key="notice" initial={{y:16,opacity:0}} animate={{y:0,opacity:1}} exit={{opacity:0,y:10}}>{problem?<CircleAlert size={17}/>:<Check size={17}/>}{notice}</motion.div>}
      </AnimatePresence>
    </div>
  </MotionConfig>
}
if(!isDesktop)window.addEventListener('beforeunload',event=>{
  if(bus.captures.length>1||bus.record){event.preventDefault();event.returnValue=true}
})
bus.start()
createRoot(document.getElementById('root')!).render(<App/>)
