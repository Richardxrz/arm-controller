import {useLayoutEffect,useRef,useState} from 'react'
import {SkinLibrary} from './SkinLibrary.tsx'
import {MotorDialog} from './MotorDialog.tsx'
import {Cog,Box,Expand,Minimize,Grid2x2,RotateCcw,Plus,Minus,Scan,Mouse} from 'lucide-react'
import {createViewer,type CameraView,type CameraState} from './world.ts'
import {useStateBus,useLive,bus} from './engine.ts'
import {IconBtn,Picker,tint} from './ui.tsx'
import {finishes} from './finish.ts'
import {palette} from './signal.ts'

type ViewerProps={loads?:boolean;angles?:number[];selected?:number; pick?:(i:number)=>void}
function Tag({i,angles}:{i:number;angles?:number[]}){
  const live=useLive(i>=0&&!angles)
  if(i<0)return null
  return <><i/><svg viewBox="0 0 52 32"><path d="M0 32 31 1h21" stroke="currentColor" fill="none" strokeWidth="1.3"/></svg>
    <b>J{i} <em>{(angles||live.last.v)[i].toFixed(1)}°</em></b></>
}

export function Viewer({loads=false,angles,selected,pick}:ViewerProps){
  const viewport=useRef<HTMLDivElement>(null),tag=useRef<HTMLDivElement>(null),axes=useRef<SVGSVGElement>(null)
  const loadPoint=useRef<SVGSVGElement>(null)
  const coords=useRef<HTMLDivElement>(null)
  const api=useRef<ReturnType<typeof createViewer>|null>(null)
  const saved=useRef<CameraState|null>(null)
  const panel=useRef<HTMLElement>(null)
  const rect=useRef<DOMRect|null>(null)
  const [view,setView]=useState<CameraView>('斜视')
  const [full,setFull]=useState(false)
  const [local,setLocal]=useState(-1)
  const [library,showLibrary]=useState(false)
  const [catalog,setCatalog]=useState(false)
  const [failed,setFailed]=useState(false)
  const active=selected??local
  const state=useRef({angles,active,pick,loads})
  state.current={angles,active,pick,loads}
  const {prefs,hiddenMotors,finish,loadStudy}=useStateBus()
  const cosmetic=finish==='樱铠'
  const previous=useRef(cosmetic)
  useLayoutEffect(()=>{
    try{
      previous.current=cosmetic
      api.current=createViewer({saved:saved.current,root:viewport.current!,overlay:tag.current!,gizmo:axes.current!,position:coords.current!,
        pose:now=>state.current.angles||bus.preview(now), live:()=>!state.current.angles,
        payload:loadPoint.current!, showPayload:()=>state.current.loads,
        selected:()=>state.current.active,
        onPick:i=>(state.current.pick||setLocal)(i)
      })
      if(!saved.current&&view!=='斜视')api.current.view(view,true,false)
    }catch(error){
      console.error(error); setFailed(true)
    }
    return ()=>{
      const viewer=api.current
      if(viewer){
        saved.current=viewer.snapshot()
        viewer.dispose();api.current=null
      }
    }
  },[])
  const toolPose=[loadStudy.settings.tool.enabled,...loadStudy.settings.tool.shift,loadStudy.settings.tool.yaw].join('|')
  const lastTool=useRef(toolPose)
  useLayoutEffect(()=>{
    if(toolPose!==lastTool.current){
      lastTool.current=toolPose
      api.current?.view(view,view!=='斜视',true)
    }
  },[toolPose,view])
  const toggleFull=(next:boolean)=>{
    rect.current=panel.current?.getBoundingClientRect()??null
    setFull(next)
  }
  useLayoutEffect(()=>{
    const node=panel.current,from=rect.current
    rect.current=null
    if(!node||!from||bus.reduced||!node.animate)return
    const to=node.getBoundingClientRect()
    if(!to.width||!to.height)return
    const x=from.left+from.width/2-(to.left+to.width/2)
    const y=from.top+from.height/2-(to.top+to.height/2)
    const ratio=Math.min(from.width/to.width,from.height/to.height)
    // A uniform scale keeps circular motors round while the viewport expands.
    const anim=node.animate([
      {transform:'translate3d('+x+'px,'+y+'px,0) scale('+ratio+')',borderRadius:'21px'},
      {transform:'none',borderRadius:getComputedStyle(node).borderRadius}
    ],{duration:325,easing:'cubic-bezier(.22,.75,.24,1)'})
    const stop=(event:PointerEvent)=>{
      if(!(event.target instanceof Element))return
      const button=event.target.closest('button')
      // The moving toolbar must stay under the same pointer through pointerup.
      if(button){
        if(anim.playState==='running'&&event.button===0&&event.isPrimary&&button.isConnected)
          try{button.setPointerCapture(event.pointerId)}catch{/* Pointer already released. */}
        return
      }
      if(!event.target.closest('.tools,select'))anim.cancel()
    }
    node.addEventListener('pointerdown',stop,true)
    return ()=>{anim.cancel();node.removeEventListener('pointerdown',stop,true)}
  },[full])
  useLayoutEffect(()=>{
    if(!full)return
    const end=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!catalog&&!library&&!document.querySelector('dialog[open]'))toggleFull(false)}
    window.addEventListener('keydown',end)
    return ()=>window.removeEventListener('keydown',end)
  },[full,catalog,library])
  useLayoutEffect(()=>{api.current?.invalidate()},[angles,active,prefs,hiddenMotors,finish,loads,loadStudy])
  useLayoutEffect(()=>{
    if(previous.current===cosmetic)return
    previous.current=cosmetic
    api.current?.view(view,view!=='斜视',true)
  },[cosmetic,view])
  const reset=()=>{setView('斜视');api.current?.view('斜视',false)}
  return <article ref={panel} className={'panel scene'+(full?' full':'')} aria-label="姿态预览">
    <div className="viewport" ref={viewport} onDoubleClick={()=>api.current?.view(view,true)}/>
    {failed&&<div className="fail">当前环境不支持三维显示</div>}
    <svg className="payload-mark" ref={loadPoint} aria-label={'外载重心 '+Number(loadStudy.rig.tool.grams.toFixed(1))+' 克'} style={{display:'none'}}>
      <line stroke="var(--control)" strokeWidth={3}/>
      <line stroke="currentColor" strokeWidth={1.4} strokeDasharray="4 3"/>
      <g>
        <circle className="payload-radius" strokeDasharray="3 3"/>
        <circle r={7.5} fill="var(--control)" stroke="currentColor" strokeWidth="1.5"/>
        <path d="M0 -6A6 6 0 0 1 6 0H0V6A6 6 0 0 1 -6 0H0Z" fill="currentColor"/>
        <g className="payload-label"><rect width="100" height="22" x="-50" y="-11" rx="11"/>
          <text y="4" textAnchor="middle">重心 {Number(loadStudy.rig.tool.grams.toFixed(1))} g</text></g>
      </g>
    </svg>
    <div className="target" style={tint(palette[active])} ref={tag} hidden><Tag i={active} angles={angles}/></div>
    <header className="scene-head">
      <h2><Box size={17}/>姿态预览</h2>
      <div className="tools">
        <div className="surface" title="点击色样打开皮肤库">
          <button className="swatch" aria-label="皮肤库" onClick={()=>showLibrary(true)}><i style={{backgroundColor:'#'+finishes[finish].color[2].toString(16).padStart(6,'0')}}/></button>
          <Picker label="表面材质" values={Object.keys(finishes)} value={finish} change={bus.setFinish}/>
        </div>
        <div className="separator"/>
        <button className="drive-button" title="电机模型与参数" aria-label="电机模型" onClick={()=>{if(cosmetic)bus.setFinish(bus.assemblyFinish);setCatalog(true)}}><Cog size={16}/><span>电机</span></button>
        <div className="separator"/>
        <Picker label="观察视角" value={view} values={['斜视','正视','侧视','俯视']} change={s=>{setView(s as CameraView);api.current?.view(s as CameraView,true)}}/>
        <div className="separator"/>
        <IconBtn label={prefs.grid?'隐藏网格':'显示网格'} icon={Grid2x2} active={prefs.grid} onClick={()=>bus.setting('grid')}/>
        <IconBtn label="重置视角" icon={RotateCcw} onClick={reset}/>
        <IconBtn label={full?'退出大图':'放大视图'} icon={full?Minimize:Expand} onClick={()=>toggleFull(!full)}/>
      </div>
    </header>
    {library&&<SkinLibrary close={()=>showLibrary(false)}/>}
    {cosmetic&&<span className="skin-caption">樱铠 · 外观预览</span>}
    {catalog&&<MotorDialog initial={active} close={()=>setCatalog(false)} locate={i=>{
        if(!bus.prefs.marks)bus.setting('marks')
        ;(pick||setLocal)(i)
        setCatalog(false)
      }}/>}
    <div className="zoom tools">
      <IconBtn label="放大" icon={Plus} onClick={()=>api.current?.zoom(1.18)}/>
      <IconBtn label="居中适配" icon={Scan} onClick={()=>api.current?.view(view,true)}/>
      <IconBtn label="缩小" icon={Minus} onClick={()=>api.current?.zoom(1/1.18)}/>
    </div>
    <svg className="axes" width="66" height="66" viewBox="-32 -32 64 64" ref={axes} aria-label="坐标方向">
    {['X','Y','Z'].map((label,i)=><g key={i} color={['var(--x)','var(--y)','var(--z)'][i]}>
      <line x1="0" y1="0" x2="10" y2="10" stroke="currentColor" strokeWidth="1.6"/>
      <g><circle r="6.6" fill="var(--axis-fill)"/><text x="0" y="3.6" fill="currentColor" textAnchor="middle" fontSize="10.5" fontWeight="700">{label}</text></g>
    </g>)}
    </svg>
    <div className="coords" ref={coords} hidden={!prefs.coords} aria-label="J5 在模型基坐标系内的位置，单位毫米">
      <span>J5 <em>· mm</em></span>
      {['X','Y','Z'].map((axis,i)=><div key={axis} style={tint(['var(--x)','var(--y)','var(--z)'][i])}><i>{axis}</i><b>—</b></div>)}
    </div>
    <div className="measure" hidden={!prefs.grid} aria-label="视图比例尺"><span>100 mm</span><i/></div>
    {prefs.hints&&<div className="scene-hint"><Mouse size={13}/>拖动旋转<span/>滚轮缩放<span/>右键平移</div>}
  </article>
}
