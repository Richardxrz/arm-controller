import {Vector3} from 'three'
import {useLayoutEffect,useRef,useState} from 'react'
import {SkinLibrary} from './SkinLibrary.tsx'
import {MotorDialog} from './MotorDialog.tsx'
import {Cog,Box,Expand,Minimize,Grid2x2,RotateCcw,Plus,Minus,Scan,Mouse,Touchpad,X,Move,ZoomIn,Focus,Layers,DraftingCompass,Boxes,Blend,Projector,Check,SlidersHorizontal} from 'lucide-react'
import {createViewer,type CameraView,type CameraState} from './world.ts'
import {useStateBus,useLive,bus} from './engine.ts'
import {IconBtn,Picker,tint} from './ui.tsx'
import {finishes} from './finish.ts'
import {palette} from './signal.ts'
import {chooseGestureStyle,gestureStyle,inputStyles} from './gestures.ts'
import {plainStage,resolveVisualMode,showCoords,visualInfo,visualModes,visualNames,type VisualMode} from './visualMode.ts'
import './gestures.css'
import './visualMode.css'

type ViewerProps={loads?:boolean;angles?:number[];selected?:number;activity?:number; pick?:(i:number)=>void}
function Tag({i,angles}:{i:number;angles?:number[]}){
  const live=useLive(i>=0&&!angles)
  if(i<0)return null
  return <><i/><svg viewBox="0 0 52 32"><path d="M0 32 31 1h21" stroke="currentColor" fill="none" strokeWidth="1.3"/></svg>
    <b>J{i} <em>{(angles||live.last.v)[i].toFixed(1)}°</em></b></>
}

const presets:CameraView[]=['斜视','正视','侧视','俯视']

function useRailDialog(anchor:HTMLElement|null){
  const ref=useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{
    const el=ref.current!
    el.showModal()
    const align=()=>{
      const box=anchor?.getBoundingClientRect()
      const left=(box?.left??innerWidth)-el.offsetWidth-12
      const y=(box?box.top+box.height/2:innerHeight/2)-el.offsetHeight/2
      // Keep the popover on-screen even between the resize and the next frame.
      el.style.left='clamp(10px,'+left+'px,calc(100vw - '+(el.offsetWidth+10)+'px))'
      el.style.top='clamp(10px,'+y+'px,calc(100dvh - '+(el.offsetHeight+10)+'px))'
    }
    const observer=new ResizeObserver(align)
    observer.observe(el)
    if(anchor)observer.observe(anchor)
    window.addEventListener('resize',align)
    align()
    if(!bus.reduced&&el.animate)el.animate([
      {opacity:0,transform:'translateX(6px) scale(.963)'},
      {opacity:1,transform:'none'}],{duration:185,easing:'cubic-bezier(.2,.76,.22,1)'})
    return ()=>{observer.disconnect();window.removeEventListener('resize',align);el.close()}
  },[anchor])
  return ref
}

const visualIcons={realistic:Layers,engineering:DraftingCompass,xray:Blend,wireframe:Boxes}
function VisualPanel({anchor,current,choose,close,demo}:{
  anchor:HTMLElement|null;current:VisualMode;choose:(next:VisualMode)=>void;close:()=>void;demo:boolean
}){
  const ref=useRailDialog(anchor)
  return <dialog ref={ref} className="gesture-panel visual-panel" aria-label="显示模式" data-capture-keys
    onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===ref.current)close()}}>
    <section>
      <header><Layers size={17}/><h2>显示模式</h2><IconBtn icon={X} label="关闭显示模式" onClick={close}/></header>
      <div role="group" aria-label="模型显示方式" className="visual-options">
        {visualModes.map(mode=>{
          const Icon=visualIcons[mode]
          const name=visualNames[mode]+'模式'
          return <button key={mode} aria-label={name} aria-description={visualInfo[mode]}
            aria-pressed={current===mode} onClick={()=>{choose(mode);close()}}>
            <Icon size={18}/>
            <span><b>{name}</b><small>{visualInfo[mode]}</small></span>
            {current===mode&&<Check size={15}/>}
          </button>
        })}
      </div>
      <p>仅影响当前工作台。皮肤、装配与回放保持原样。</p>
      <button className="visual-demo" onClick={()=>{
        close()
        window.dispatchEvent(new CustomEvent('relay:layout',{detail:demo?'edit':'demo'}))
      }}>
        {demo?<SlidersHorizontal size={15}/>:<Projector size={15}/>}
        {demo?'切换工作台布局':'进入演示布局'}
      </button>
    </section>
  </dialog>
}

function GesturePanel({anchor,close,current,choose,mapped}:{
  anchor:HTMLElement|null;close:()=>void;current:CameraView;choose:(value:CameraView)=>void;mapped:boolean
}){
  const ref=useRailDialog(anchor)
  const [mode,setMode]=useState(gestureStyle)
  return <dialog ref={ref} className="gesture-panel" aria-label="视角与手势" data-capture-keys
    onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===ref.current)close()}}>
    <section>
      <header><Touchpad size={17}/><h2>视角与手势</h2><IconBtn icon={X} label="关闭手势设置" onClick={close}/></header>
      <div className="gesture-views" role="group" aria-label="标准视角">
        {presets.map((value,i)=><button key={value} title={'切换到'+value} aria-pressed={current===value}
          onClick={()=>{choose(value);close()}}>
          <svg aria-hidden="true" viewBox="0 0 28 30" strokeLinejoin="round">
            {['M2 8 14 14 14 28 2 21Z','M26 8 14 14 14 28 26 21Z','M2 8 14 2 26 8 14 14Z'].map((path,face)=>
              <path key={path} d={path} fill="currentColor" stroke="currentColor" strokeWidth="1.15"
                fillOpacity={i===0?[.34,.62,.15][face]:i===face+1 ? .65 : .036}/>)}
          </svg>
          {value}
        </button>)}
      </div>
      <div className="gesture-modes" role="group" aria-label="滚动方式">
        {inputStyles.map(item=><button key={item} aria-pressed={mode===item}
          onClick={()=>{chooseGestureStyle(item);setMode(item)}}>{item}</button>)}
      </div>
      <dl>
        <dt><Move size={14}/>平移</dt><dd>{mode==='鼠标'?'右键拖动':'双指滚动或右键拖动'}</dd>
        <dt><ZoomIn size={14}/>缩放</dt><dd>{mode==='触控板'||mapped?'捏合，或 Alt + 滚轮':'捏合或滚轮'}</dd>
        <dt><RotateCcw size={14}/>旋转</dt><dd>拖动模型{mode!=='鼠标'?'，支持时可双指旋转':''}</dd>
        <dt><Focus size={14}/>聚焦</dt><dd>双击零件，双击空白居中</dd>
      </dl>
      <p>{mode==='自动'?'若滚动识别有误，可手动指定设备。':mode==='触控板'?'像素滚动仅平移视图。':'鼠标滚轮用于缩放或指定的输入。'}
        {mapped&&' 已有滚轮映射。按住 Alt 仅调整镜头。'}</p>
    </section>
  </dialog>
}

export function Viewer({loads=false,angles,selected,activity=-1,pick}:ViewerProps){
  const viewport=useRef<HTMLDivElement>(null),tag=useRef<HTMLButtonElement>(null),axes=useRef<SVGSVGElement>(null)
  const loadPoint=useRef<SVGSVGElement>(null)
  const coords=useRef<HTMLDivElement>(null)
  const api=useRef<ReturnType<typeof createViewer>|null>(null)
  const [initial]=useState(()=>angles?null:bus.viewpoint)
  const saved=useRef<CameraState|null>(null)
  const started=useRef(false)
  if(!started.current){
    started.current=true
    if(initial)saved.current={position:new Vector3().fromArray(initial.position),target:new Vector3().fromArray(initial.target),
      extent:new Vector3().fromArray(initial.extent),zoom:initial.zoom,adaptive:initial.adaptive}
  }
  const panel=useRef<HTMLElement>(null)
  const rect=useRef<DOMRect|null>(null)
  const [view,setView]=useState<CameraView>(initial?.view??'斜视')
  const [full,setFull]=useState(false)
  const [local,setLocal]=useState(-1)
  const [library,showLibrary]=useState(false)
  const [catalog,setCatalog]=useState(false)
  const [failed,setFailed]=useState(false)
  const [gestures,showGestures]=useState(false)
  const [modes,showModes]=useState(false)
  const [requestedMode,setVisual]=useState<VisualMode>('realistic')
  const visual=resolveVisualMode(requestedMode,!angles)
  const plain=plainStage(visual)
  const rail=useRef<HTMLDivElement>(null)
  const active=selected??local
  const signal=angles?-1:activity
  const state=useRef({angles,active,signal,pick,loads,view,visual})
  state.current={angles,active,signal,pick,loads,view,visual}
  const {prefs,hiddenMotors,finish,loadStudy}=useStateBus()
  const cosmetic=finish==='樱铠'
  const previous=useRef(cosmetic)
  useLayoutEffect(()=>{
    const session=bus.workspaceId
    let timer:number|undefined
    const capture=()=>{
      if(timer===undefined||session!==bus.workspaceId||!api.current)return
      clearTimeout(timer);timer=undefined
      const {position,target,extent,zoom,adaptive}=api.current.snapshot()
      try{
        bus.setViewpoint({position:position.toArray(),target:target.toArray(),extent:extent.toArray(),
          zoom,adaptive,view:state.current.view})
      }catch{bus.toast('本次镜头位置无法保存，保留上一次视角',true)}
    }
    const changed=()=>{
      if(state.current.angles||!api.current)return
      clearTimeout(timer)
      timer=window.setTimeout(capture,420)
    }
    // 只记录用户主动调整的工作台镜头，忽略模型跟随和回放视图。
    window.addEventListener('relay:flush-camera',capture)
    window.addEventListener('pagehide',capture)
    try{
      previous.current=cosmetic
      api.current=createViewer({saved:saved.current,root:viewport.current!,overlay:tag.current!,gizmo:axes.current!,position:coords.current!,
        pose:now=>state.current.angles||bus.preview(now), live:()=>!state.current.angles,
        payload:loadPoint.current!, showPayload:()=>state.current.loads,
        selected:()=>state.current.active,activity:()=>state.current.signal,
        cameraChanged:changed,visual:()=>state.current.visual,
        onPick:i=>(state.current.pick||setLocal)(i),
        onCenter:()=>api.current?.view(state.current.view,true)
      })
      if(!saved.current&&view!=='斜视')api.current.view(view,true,false)
    }catch(error){
      console.error(error); setFailed(true)
    }
    return ()=>{
      window.removeEventListener('relay:flush-camera',capture)
      window.removeEventListener('pagehide',capture)
      capture();clearTimeout(timer)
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
    const end=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!catalog&&!library&&!gestures&&!modes&&!document.querySelector('dialog[open]'))toggleFull(false)}
    window.addEventListener('keydown',end)
    return ()=>window.removeEventListener('keydown',end)
  },[full,catalog,library,gestures,modes])
  useLayoutEffect(()=>{api.current?.invalidate()},[angles,active,signal,visual,prefs,hiddenMotors,finish,loads,loadStudy])
  useLayoutEffect(()=>{
    if(previous.current===cosmetic)return
    previous.current=cosmetic
    api.current?.view(view,view!=='斜视',true)
  },[cosmetic,view])
  const reset=()=>{setView('斜视');api.current?.view('斜视',false)}
  const choose=(next:CameraView)=>{setView(next);api.current?.view(next,true)}
  useLayoutEffect(()=>{
    const command=(event:Event)=>{
      const action=(event as CustomEvent<string>).detail
      if(!panel.current?.isConnected)return
      if(presets.includes(action as CameraView))choose(action as CameraView)
      else if(action==='重置视角')reset()
      else if(action==='居中适配')api.current?.view(state.current.view,true)
      else if(action==='放大'||action==='缩小')api.current?.zoom(action==='放大'?1.18:1/1.18)
      else if(action==='手势设置')showGestures(true)
      else if(action==='显示模式'&&!state.current.angles)showModes(true)
      else if(action==='放大视图'||action==='退出大图')toggleFull(action==='放大视图')
      else if(!state.current.angles){
        const match=visualModes.find(key=>visualNames[key]+'模式'===action)
        if(match)setVisual(match)
      }
    }
    window.addEventListener('relay:camera',command)
    return ()=>window.removeEventListener('relay:camera',command)
  },[])
  return <article ref={panel} className={'panel scene'+(full?' full':'')} aria-label="姿态预览">
    <div className="viewport" ref={viewport} data-visual={visual} data-input-joint={signal>=0?signal:undefined}/>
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
    <button type="button" className="target" aria-label={'查看关节 J'+active} data-capture-keys
      style={tint(palette[active])} ref={tag} hidden onClick={()=>{if(active>=0)(pick||setLocal)(active)}}>
      <Tag i={active} angles={angles}/>
    </button>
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
        <Picker label="观察视角" value={view} values={presets} change={s=>choose(s as CameraView)}/>
        <div className="separator"/>
        <IconBtn label={plain?'当前模式隐藏地面网格':prefs.grid?'隐藏网格':'显示网格'} icon={Grid2x2} disabled={plain}
          active={!plain&&prefs.grid} onClick={()=>bus.setting('grid')}/>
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
    <div className="zoom tools" ref={rail} data-capture-keys>
      <IconBtn label="放大" icon={Plus} onClick={()=>api.current?.zoom(1.18)}/>
      <IconBtn label="居中适配" icon={Scan} onClick={()=>api.current?.view(view,true)}/>
      <IconBtn label="缩小" icon={Minus} onClick={()=>api.current?.zoom(1/1.18)}/>
      <IconBtn label="手势设置" icon={Touchpad} aria-haspopup="dialog" aria-expanded={gestures}
        title="视角与手势 · 双指平移，捏合缩放" onClick={()=>showGestures(true)}/>
      {!angles&&<IconBtn label="显示模式" className="visual-control" icon={visualIcons[visual]} aria-haspopup="dialog"
        aria-expanded={modes} aria-description={'当前为'+visualNames[visual]+'模式'} active={visual!=='realistic'}
        title={failed?'三维显示不可用':'显示模式 · '+visualNames[visual]} disabled={failed} onClick={()=>showModes(true)}/>}
    </div>
    {!angles&&modes&&<VisualPanel anchor={rail.current} current={visual} choose={setVisual}
      demo={panel.current?.closest('.workspace')?.getAttribute('data-layout')==='demo'} close={()=>showModes(false)}/>}
    {gestures&&<GesturePanel anchor={rail.current} current={view} choose={choose} close={()=>showGestures(false)}
      mapped={!angles&&bus.connected('mouse')&&bus.routes.some(r=>r.source==='mouse.5')}/>}
    <svg className="axes" width="66" height="66" viewBox="-32 -32 64 64" ref={axes} aria-label="坐标方向">
    {['X','Y','Z'].map((label,i)=><g key={i} color={['var(--x)','var(--y)','var(--z)'][i]}>
      <line x1="0" y1="0" x2="10" y2="10" stroke="currentColor" strokeWidth="1.6"/>
      <g><circle r="6.6" fill="var(--axis-fill)"/><text x="0" y="3.6" fill="currentColor" textAnchor="middle" fontSize="10.5" fontWeight="700">{label}</text></g>
    </g>)}
    </svg>
    <div className="coords" ref={coords} hidden={!showCoords(visual,prefs.coords)} aria-label="J5 在模型基坐标系内的位置，单位毫米">
      <span>J5 <em>· mm</em></span>
      {['X','Y','Z'].map((axis,i)=><div key={axis} style={tint(['var(--x)','var(--y)','var(--z)'][i])}><i>{axis}</i><b>—</b></div>)}
    </div>
    <div className="measure" hidden={plain||!prefs.grid} aria-label="视图比例尺"><span>100 mm</span><i/></div>
    {prefs.hints&&<div className="scene-hint"><Mouse size={13}/>拖动旋转<span/>捏合缩放<span/>右键平移</div>}
  </article>
}
