import {version} from './version.ts'
import {hasWebUpdate,useVersions,versionChecks} from './versionService.ts'
import {createRoot} from 'react-dom/client'
import {createPortal,flushSync} from 'react-dom'
import {Activity as Surface, useRef, useSyncExternalStore, type ReactNode, type ComponentProps} from 'react'
import {useCallback,useEffect,useLayoutEffect,useState,type CSSProperties} from 'react'
import {AnimatePresence,MotionConfig,motion} from 'motion/react'
import {Gauge,LayoutDashboard,Cable,Workflow,History,Circle,Square,Radio,Check,CircleAlert,Box,Signal,Clock3,Layers3,Sun,Moon} from 'lucide-react'
import {Brand} from './ui.tsx'
import {Workbench} from './Workbench.tsx'
import {Devices,Mapping,Playback,Dialog,type DialogId} from './Pages.tsx'
import {bus,useLive,useStateBus,useStatusBus} from './engine.ts'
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
import {useGlass} from './mac/glass.ts'
import {appearanceTokens,highlights,skies,collection,type Sky} from './appearance.ts'
import {Scenery} from './mac/Scenery.tsx'
import {Backdrop} from './mac/Backdrop.tsx'
import {deferred} from './mac/Deferred.tsx'
import {DiagnosticSheet} from './io/DiagnosticLaunch.tsx'
import {ExtensionSheet} from './extensions/ExtensionLaunch.tsx'
import {VideoSheet} from './media/VideoLaunch.tsx'
import {CooperationSheet} from './coop/Launch.tsx'
import {hasTemporaryData} from './sessionStatus.ts'
import {DisplayPanel} from './DisplayPanel.tsx'
import {displayPerf,displayNames} from './displayPerf.ts'
import {ToolbarEditor} from './mac/Toolbar.tsx'
import {Spotlight} from './mac/Spotlight.tsx'
import {combo,tools,readTools,toolKey} from './mac/commands.ts'
import {Evidence} from './mac/Evidence.tsx'
import {ProjectInfo,Projects} from './mac/Projects.tsx'
import {monitorProjects} from './mac/storage.ts'
import './mac/shell.css'
import './mac/glass.css'
import './display.css'
// 这些样式也用于设备中心。面板脚本独立重试，避免样式请求失败后打开无样式窗口。
import './input/example.css'
import './controller/controller.css'
import './io/logMatching.css'
import './io/logReview.css'
import './io/comparison.css'
import './input/input.css'

const Versions=deferred<{close:()=>void}>('版本与更新',
  ()=>import('./mac/Versions.tsx').then(m=>m.Versions))
const Themes=deferred<ComponentProps<typeof import('./mac/Themes.tsx').Themes>>('主题库',
  ()=>import('./mac/Themes.tsx').then(m=>m.Themes))
const InputLab=deferred<ComponentProps<typeof import('./input/InputLab.tsx').InputLab>>('输入观察',
  ()=>import('./input/InputLab.tsx').then(m=>m.InputLab))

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

function Footer({inspect,project,display,versions}:{inspect:()=>void;project:()=>void;display:()=>void;versions:()=>void}){
  const updated=hasWebUpdate(useVersions().result)
  const screen=displayPerf.stats()
  const {active,devices,rate,backend,record,running,reception}=useStatusBus()
  const counts=reception.count
  const flagged=counts.repeat+counts.invalid+counts.badBatch+counts.broken>0
  const now=new Date()
  return <footer className="status">
    <div className="status-left">
      <span title={flagged?'本次会话有过时间中断或无效输入。可点击采样查看累计记录。':undefined}><i className={'dot '+(running?'live':'')}/>{rate?(flagged?'曾有异常':'运行正常'):running?'开始采样':'等待数据'}</span>
      <i className="divider"/><span><Layers3/>设备 <b>{active}/{devices.length}</b></span>
      <i className="divider"/><button className="inspect-rate" title="查看接收速率、样本连续性和到达间隔" aria-label="采样诊断" onClick={inspect}><Signal/>采样 <b>{rate?Math.max(1,rate)+' Hz':'—'}</b></button>
      <i className="divider display-split"/><button className="inspect-rate display-access" aria-label="画面性能" onClick={display}
        title={'画面性能 · '+displayNames[screen.mode]+' · 三维帧率与设备采样率分开统计'}><Gauge/>画面 <b>
        {screen.fps&&!screen.paused?Math.round(screen.fps)+' FPS':displayNames[screen.mode]}</b></button>
      {record&&<span className="status-rec"><Radio/>录制中</span>}
    </div>
    <div className="status-right"><button className="project-access" aria-label="项目与存档" onClick={project}><ProjectInfo/></button><span><Box/>{backend}</span><i className="divider"/><button className="version versions-link" aria-label="版本与更新" aria-haspopup="dialog" data-cmd="versions" data-new={updated||undefined}
        title={updated?'有新版网页 · 点击查看版本与更新':'版本与更新 · 核对交接环境'} onClick={e=>{e.currentTarget.focus({preventScroll:true});versions()}}>v{version}</button>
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

// 地址只允许打开指定面板和示例，不应用设置，不请求设备权限。
const entry=!isDesktop?location.hash:''
const landing=!isDesktop?(
  entry==='#extensions'?'extensions':entry==='#video'?'video':entry==='#sync'?'sync':entry==='#versions'?'versions':entry==='#diagnostics'?'diagnostics':
  location.hash==='#controller-demo'?'demo-controller':
  location.hash==='#gamepad-demo'?'demo-pad':
  location.hash==='#logs-demo'?'logs':entry==='#project'?'project':entry==='#handoff'?'handoff':entry==='#share'?'share':''
):''
function App(){
  const [page,setPage]=useState(entry==='#mapping'?2:entry==='#library'?4:entry==='#replay'||entry==='#sync'?3:
    entry==='#devices'||(landing&&landing!=='project'&&landing!=='handoff'&&landing!=='share'&&landing!=='versions')?1:0)
  const [epoch,resetWorkspace]=useState(0)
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
  const {prefs,notice,problem,finish,look}=useStateBus()
  const [sheet,present]=useState<string>(landing)
  useEffect(()=>versionChecks.start(),[])
  const closeSheet=useCallback(()=>present(''),[])
  useEffect(()=>{
    if(entry==='#layout')window.dispatchEvent(new CustomEvent('relay:layout',{detail:'edit'}))
    if(entry==='#mapping'||entry==='#devices'){
      const selector=entry==='#mapping'?'[data-open-patch]':'.source-launch'
      document.querySelector<HTMLButtonElement>('.tab-host:not([hidden]) '+selector)?.click()
    }
  },[])
  const [bar,arrange]=useState(readTools)
  useLayoutEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(e.defaultPrevented||e.isComposing||e.altKey||e.repeat||!(e.metaKey||e.ctrlKey))return
      const project=e.code==='KeyS'
      const shortcut=project||e.code==='KeyK'||e.code==='Slash'
      if(!shortcut)return
      const opened=document.querySelector('dialog[open]')
      if(opened&&!opened.classList.contains('spotlight')){
        if(project)e.preventDefault()
        return
      }
      e.preventDefault()
      window.dispatchEvent(new Event('relay:dismiss-center'))
      if(project)window.dispatchEvent(new Event('relay:flush-camera'))
      present(project?'project':opened?'':'spot')
    }
    window.addEventListener('keydown',key,true)
    return ()=>window.removeEventListener('keydown',key,true)
  },[])
  useEffect(()=>{
    document.documentElement.dataset.hasRecordings=(bus.captures.length>1||bus.record)?'yes':'no'
  },[bus.captures.length,bus.record])
  const theme=prefs.dark?'dark':'light'
  const display=useSyncExternalStore(displayPerf.subscribe,displayPerf.current)
  const simple=useSyncExternalStore(displayPerf.subscribeEffects,displayPerf.simple)
  const liveGlass=highlights(look)&&!prefs.reduce&&!simple
  useGlass(liveGlass)
  useLayoutEffect(()=>{
    const root=document.documentElement
    root.dataset.theme=theme
    root.dataset.material=look.material
    if(look.material==='glass'&&look.opacity<100)root.dataset.lens=liveGlass?'live':'still'
    else delete root.dataset.lens
    root.dataset.scenery=look.wall
    for(const [name,value] of Object.entries(appearanceTokens(look,prefs.dark)))root.style.setProperty(name,value)
    if(isDesktop)document.title='Relay · I/O 控制终端'+(prefs.dark?' · 深色':'')
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',collection[look.wall][theme][0])
  },[theme,look,liveGlass])
  const colors=Object.fromEntries((prefs.dark?darkInk:lightInk).map((color,i)=>['--channel-'+i,color])) as CSSProperties
  const open=(id:string)=>{select(id);setPage(1)}
  const add=()=>modal('add')
  const run=(id:string)=>{
    window.dispatchEvent(new Event('relay:dismiss-center'))
    const [action,value]=id.split(':')
    if(id==='project')window.dispatchEvent(new Event('relay:flush-camera'))
    const navigate:Record<string,number>={home:0,devices:1,mapping:2,playback:3,library:4}
    const pageFor:Record<string,number>={j:0,gesture:0,view:0,layout:0,importClip:3,importModel:4,clip:3,wave:0}
    if(Object.hasOwn(pageFor,action)){
      flushSync(()=>{present('');setPage(pageFor[action])})
      const send=(name:string,detail?:string|number)=>window.dispatchEvent(new CustomEvent('relay:'+name,{detail}))
      if(action==='layout')send('layout',value||'edit')
      if(action==='j')send('inspect-joint',Number(value))
      if(action==='view'||action==='gesture')send('camera',action==='gesture'?'手势设置':value)
      if(action==='importModel')send('pick-model')
      if(action==='importClip')document.querySelector<HTMLInputElement>('.replay input[type=file]')?.click()
      if(action==='clip'){
        const i=bus.captures.findIndex(c=>c.id===Number(value))
        document.querySelectorAll<HTMLButtonElement>('.replay .clips .clip')[i]?.click()
      }
      if(action==='wave')document.querySelector<HTMLButtonElement>('.workspace .chart [aria-label="暂停波形"],.workspace .chart [aria-label="继续波形"]')?.click()
      return
    }
    present('')
    if(Object.hasOwn(navigate,id))setPage(navigate[id])
    else if(id==='extensions'||id==='video'||id==='sync'||id==='versions'||id==='diagnostics'||id==='performance'||id==='controller'||id==='inputs'||id==='logs'||id==='project'||id==='evidence'||id==='theme'||id==='edit'||id==='spot'||action==='wall')present(id)
    else if(id==='prefs'||id==='health'||id==='mode')modal(id)
    else if(id==='center')requestAnimationFrame(()=>window.dispatchEvent(new Event('relay:center')))
    else if(action==='device')open(value)
    else if(id==='dark'||id==='grid'||id==='sky'||id==='reduce'||id==='marks'||id==='coords')bus.setting(id)
  }
  return <MotionConfig reducedMotion={prefs.reduce?'always':'user'}>
    <div className={'application'+(prefs.reduce?' reduce':'')} data-display={display} data-simple={simple?'yes':undefined} data-glass={finish==='粉晶'||finish==='烟晶'||finish==='冰晶'?'true':undefined} data-theme={theme} style={colors}>
      {simple&&<Backdrop look={look} dark={prefs.dark}/>}
      <div className={'desk-art'+(page!==0?' muted':'')} key={look.wall+theme} aria-hidden="true">
        <Scenery look={look} dark={prefs.dark}/>
      </div>
      <header className="topbar" onContextMenu={e=>{e.preventDefault();run('edit')}}>
        <div className="identity"><Brand/><span className="word-divider"/><span className="brand-caption">机械臂终端</span></div>
        <nav aria-label="主导航">
          {tabs.map(({title,icon:Icon},i)=><button key={title} onClick={()=>setPage(i)} aria-current={i===page?'page':undefined}>
            <Icon size={17}/><span>{title}</span>{i===page&&<motion.i layoutId="nav-line" transition={{duration:bus.reduced?0:.31,ease:[.2,.8,.3,1]}}/>}
          </button>)}
        </nav>
        <Island page={page} run={run} pinned={bar} inspect={()=>modal('health')} mode={()=>modal('mode')}/>
        <div className="top-actions">
          {bar.map((key,i)=>{
            const tool=tools[key]
            const Icon=key==='dark'?(prefs.dark?Sun:Moon):tool.icon
            const title=key==='dark'?(prefs.dark?'切换至浅色':'切换至深色'):key==='spot'?'全局搜索 · '+combo:tool.name
            return <button className={'ib pinned tool-'+key} key={key} data-order={i}
              aria-label={tool.name} title={title} onClick={()=>run(key)}>
              <Icon size={17}/>{key==='theme'&&<span>主题库</span>}{key==='spot'&&<kbd>{combo}</kbd>}
            </button>
          })}
          <RecordBtn/>
        </div>
      </header>
      <div className="content" ref={content}>
        <WorkspaceTab key={'tab0-'+epoch} active={page===0}><Workbench open={open} add={add} map={()=>setPage(2)}/></WorkspaceTab>
        <WorkspaceTab key={'tab1-'+epoch} active={page===1}><Devices inputs={()=>run('inputs')} id={device} select={select} add={add} map={()=>setPage(2)}/></WorkspaceTab>
        <WorkspaceTab key={'tab2-'+epoch} active={page===2}><Mapping done={()=>setPage(0)}/></WorkspaceTab>
        <WorkspaceTab key={'tab3-'+epoch} active={page===3}><Playback/></WorkspaceTab>
        <WorkspaceTab active={page===4}><Library/></WorkspaceTab>
      </div>
      <Footer versions={()=>run('versions')} inspect={()=>modal('health')} project={()=>run('project')} display={()=>run('performance')}/>
      {sheet==='extensions'&&<ExtensionSheet close={closeSheet}/>}
      {sheet==='video'&&<VideoSheet close={closeSheet}/>}
      {sheet==='sync'&&<CooperationSheet close={closeSheet}/>}
    {sheet==='versions'&&<Versions close={closeSheet}/>}
      {sheet==='diagnostics'&&<DiagnosticSheet close={closeSheet}/>}
      {sheet==='performance'&&<DisplayPanel close={()=>present('')}/>}
      {(sheet==='inputs'||sheet==='logs'||sheet==='controller'||sheet==='demo-controller'||sheet==='demo-pad')&&
        <InputLab initialController={sheet==='controller'||sheet==='demo-controller'} initialDemo={sheet==='demo-pad'||sheet==='demo-controller'}
          logs={sheet==='logs'} close={()=>present('')}/>}
      {(sheet==='evidence'||sheet==='project-sources')&&<Evidence close={()=>present(sheet==='project-sources'?'project':'')}/>}
      {(sheet==='project'||sheet==='handoff'||sheet==='share')&&<Projects sample={sheet==='handoff'||sheet==='share'} review={sheet==='share'} sources={()=>present('project-sources')} close={()=>present('')} restored={()=>{
        present('');select('pad');resetWorkspace(n=>n+1);setPage(bus.mostRecent?3:0)
      }}/>}
      {sheet==='spot'&&<Spotlight close={()=>present('')} run={run}/>}
      {(sheet==='theme'||sheet.startsWith('wall:'))&&<Themes close={()=>present('')}
        preview={skies.find(k=>k===sheet.slice(5)) as Sky|undefined}/>}
      {sheet==='edit'&&<ToolbarEditor current={bar} close={()=>present('')} apply={next=>{
        arrange(next);present('')
        try{localStorage.setItem(toolKey,JSON.stringify(next))}
        catch{bus.toast('工具栏更改仅在本次会话中保留',true)}
      }}/>}
      <AnimatePresence>
        {dialog&&<Dialog mode={dialog} key={dialog} close={()=>modal(null)} added={open} versions={()=>run('versions')}/>}
        {notice&&<motion.div className={'toast'+(problem?' problem':'')} role="status" key="notice" initial={{y:16,opacity:0}} animate={{y:0,opacity:1}} exit={{opacity:0,y:10}}>{problem?<CircleAlert size={17}/>:<Check size={17}/>}{notice}</motion.div>}
      </AnimatePresence>
    </div>
  </MotionConfig>
}
if(!isDesktop)window.addEventListener('beforeunload',event=>{
  if(bus.captures.length>1||bus.record||hasTemporaryData()){event.preventDefault();event.returnValue=true}
})
bus.start()
monitorProjects()
createRoot(document.getElementById('root')!).render(<App/>)
