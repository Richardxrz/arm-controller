import {useCallback,useLayoutEffect,useRef,useState,useSyncExternalStore,type KeyboardEvent,type PointerEvent,type ReactNode} from 'react'
import {flushSync} from 'react-dom'
import {Activity,Box,Check,ClipboardList,Keyboard,Network,PanelLeft,RotateCcw,SlidersHorizontal,Undo2,X} from 'lucide-react'
import {Sheet} from './mac/Sheet.tsx'
import {bus} from './engine.ts'
import {IconBtn} from './ui.tsx'
import {defaultLayout,isPreset,layoutTitles,panelIds,panelNames,presetIds,presetLayout,revealPanel,
  selectedPreset,togglePanel,workspaceLayout,type WorkbenchLayout} from './layout.ts'
import {gridAreas,hiddenPanels,keySplit,moveSplit,planLayout,setSplit,type Grip,type LayoutPlan,type WorkspaceSize} from './layoutGrid.ts'
import './workspaceLayout.css'
import {usePersonalLayouts} from './PersonalLayouts.tsx'

const symbols={devices:Network,scene:Box,joints:SlidersHorizontal,monitor:Keyboard,chart:Activity,events:ClipboardList}
const sizes={sideWidth:'参数栏宽度',inputWidth:'输入栏宽度',secondaryHeight:'辅助区高度'}

type EditorProps={
  draft:WorkbenchLayout;previous?:WorkbenchLayout;plan:LayoutPlan;preview:(next:WorkbenchLayout)=>void;close:()=>void;apply:()=>void
}
function Choices({label,items,value,choose}:{label:string;items:readonly [string,string];value:boolean;choose:(on:boolean)=>void}){
  return <div className="layout-choices"><span>{label}</span>
    <div role="group" aria-label={label}>
      {items.map((item,i)=><button key={item} aria-pressed={value===!!i} onClick={()=>choose(!!i)}>{item}</button>)}
    </div>
  </div>
}

function Editor({draft,previous,plan,preview,close,apply}:EditorProps){
  const personal=usePersonalLayouts(draft,preview)
  const dismiss=()=>{if(personal.confirm)personal.back();else close()}
  const preset=selectedPreset(draft)
  const grips=plan.grips.filter((g,i,list)=>list.findIndex(o=>o.key===g.key)===i)
  return <Sheet title="工作台布局" kind="layout-editor" close={dismiss} stepEscape>
    <header className="sheet-head">
      <div><h2><PanelLeft size={18}/>工作台布局</h2>
        <small>实时预览 · 应用后保存到当前工程</small>
      </div>
      <IconBtn icon={X} label="关闭布局编辑" onClick={close} disabled={personal.busy}/>
    </header>
    <div className="sheet-scroll" key={personal.confirm?'personal':'main'}>
      {personal.confirm??<><section>
        <h3>工作空间<small aria-live="polite">{preset?layoutTitles[preset]:'自定义'}</small></h3>
        <div className="layout-presets" role="group" aria-label="工作空间">
          {presetIds.map(key=><button key={key} aria-pressed={key===preset}
            data-first={key===(preset??'daily')?'':undefined} onClick={()=>preview(presetLayout(key))}>
            <span className={'layout-mini '+key} aria-hidden="true"><i/><i/><i/><i/><i/></span>
            {layoutTitles[key]}
          </button>)}
        </div>
      </section>
      {personal.list}
      <section>
        <h3>显示面板<small>{draft.visible.length} / {panelIds.length}</small></h3>
        <div className="layout-panels" role="group" aria-label="面板可见性">
          {panelIds.map(key=>{
            const on=draft.visible.includes(key),Icon=symbols[key]
            const last=on&&draft.visible.length===1
            return <button key={key} role="switch" aria-checked={on} disabled={last}
              title={last?'工作台至少保留一个面板':undefined} onClick={()=>preview(togglePanel(draft,key))}>
              <Icon size={15}/>{panelNames[key]}<span aria-hidden="true">{on&&<Check size={11}/>}</span>
            </button>
          })}
        </div>
        {draft.visible.length===1&&<p role="status" className="sheet-caption">至少保留一个面板。可先打开其他面板，再关闭当前面板。</p>}
      </section>
      <section>
        <h3>面板排列</h3>
        <div className="layout-positions">
          <Choices label="参数栏" items={['左侧','右侧']} value={draft.side==='right'}
            choose={right=>preview({...draft,side:right?'right':'left'})}/>
          <Choices label="辅助区" items={['上方','下方']} value={draft.secondary==='bottom'}
            choose={lower=>preview({...draft,secondary:lower?'bottom':'top'})}/>
          <Choices label="输入设备与监视" items={['悬浮','固定']} value={draft.inputs==='docked'}
            choose={dock=>preview({...draft,inputs:dock?'docked':'floating'})}/>
        </div>
        {plan.size!=='desktop'?<p className="sheet-caption">当前窗口自动排列。放大窗口后可调整各区尺寸，已存比例会保留。</p>:
          draft.inputs==='floating'&&!draft.visible.includes('scene')&&<p className="sheet-caption">三维模型隐藏时，输入面板自动停靠在侧栏。</p>}
      </section>
      {!!grips.length&&<section>
        <h3>分隔尺寸</h3>
        {grips.map(g=><div className="layout-slider" key={g.key}>
          <label htmlFor={'layout-'+g.key}>{sizes[g.key]}</label>
          <input id={'layout-'+g.key} type="range" min={Math.round(g.min)} max={Math.round(g.max)}
            value={Math.round(g.value)} aria-valuetext={Math.round(g.value)+' 像素'}
            onChange={e=>preview(setSplit(draft,g,e.currentTarget.valueAsNumber))}/>
          <output>{Math.round(g.value)} px</output>
          <button disabled={draft[g.key]===null} className="link-action" aria-label={sizes[g.key]+'恢复自动'}
            onClick={()=>preview(setSplit(draft,g,null))}>自动</button>
        </div>)}
        <p className="sheet-caption">也可在工作台拖动分隔线，或聚焦后用方向键微调。双击或按回车恢复自动尺寸。</p>
      </section>}
      </>}
    </div>
    {!personal.confirm&&<footer className="sheet-tools">
      <div className="layout-revert">
        <button className="link-action" onClick={()=>preview(defaultLayout())}><RotateCcw size={13}/>恢复默认</button>
        {previous&&<button className="link-action" aria-label="恢复上一次布局" title="恢复上一次布局" onClick={()=>preview(previous)}>
          <Undo2 size={14}/><span>上一次</span>
        </button>}
      </div>
      <button className="mac-plain" onClick={close}>取消</button>
      <button className="mac-primary" onClick={apply}>应用布局</button>
    </footer>}
  </Sheet>
}

function measure(node?:HTMLElement):WorkspaceSize{
  const vw=window.innerWidth,vh=window.innerHeight
  const css=node&&getComputedStyle(node)
  return {width:node?.clientWidth||vw,height:node?.clientHeight||Math.max(1,vh-102),
    viewportWidth:vw,viewportHeight:vh,padding:css?parseFloat(css.paddingLeft)||0:20,
    gap:css?parseFloat(css.columnGap)||0:14}
}

type Adjustment={
  grip:Grip;target:HTMLElement;pointer:number|null;at:number
  original:WorkbenchLayout;next:WorkbenchLayout
}
type Props={inspecting:boolean;children:ReactNode}
export function WorkspaceGrid({inspecting,children}:Props){
  const committed=useSyncExternalStore(workspaceLayout.subscribe,workspaceLayout.snapshot)
  const main=useRef<HTMLElement>(null)
  const [size,resize]=useState(()=>measure())
  const [editor,edit]=useState<WorkbenchLayout|null>(null)
  const [drag,preview]=useState<WorkbenchLayout|null>(null)
  const [peek,show]=useState<'scene'|'chart'|null>(null)
  const undo=useRef<{before:WorkbenchLayout;after:WorkbenchLayout}|null>(null)
  const current=editor??drag??(peek?revealPanel(committed,peek):committed)
  const plan=planLayout(current,size,inspecting)
  const session=useRef<Adjustment|null>(null)
  const warned=useRef(false)
  const commit=useCallback((layout:WorkbenchLayout)=>{
    const before=workspaceLayout.snapshot()
    workspaceLayout.replace(layout)
    const after=workspaceLayout.snapshot()
    if(before===after)return
    undo.current={before,after}
    if(workspaceLayout.temporary&&!warned.current){
      warned.current=true
      bus.toast('布局暂存于当前窗口，导出工程文件可保留布局。',true)
    }
  },[])
  const finish=useCallback((apply:boolean)=>{
    const step=session.current
    if(!step)return
    session.current=null
    if(step.pointer!==null&&step.target.hasPointerCapture(step.pointer))step.target.releasePointerCapture(step.pointer)
    preview(null)
    if(apply&&workspaceLayout.snapshot()===step.original)commit(step.next)
  },[commit])

  useLayoutEffect(()=>{
    const el=main.current!
    const refresh=()=>{
      const next=measure(el)
      resize(last=>last.width===next.width&&last.height===next.height&&last.viewportWidth===next.viewportWidth&&
        last.viewportHeight===next.viewportHeight&&last.padding===next.padding&&last.gap===next.gap?last:next)
    }
    const cancel=()=>finish(false)
    const resized=()=>{cancel();refresh()}
    const camera=(e:Event)=>{
      if(!el.isConnected||(e as CustomEvent).detail==='退出大图'||workspaceLayout.snapshot().visible.includes('scene'))return
      // 先让视口获得实际尺寸，再交给原有镜头命令处理。
      flushSync(()=>show('scene'))
    }
    const command=(e:Event)=>{
      if(!el.isConnected)return
      const action=(e as CustomEvent<unknown>).detail??'edit'
      if(action!=='edit'&&action!=='reset'&&!isPreset(action))return
      cancel()
      if(el.querySelector('.scene.full'))window.dispatchEvent(new CustomEvent('relay:camera',{detail:'退出大图'}))
      show(null)
      if(action==='edit')edit(workspaceLayout.snapshot())
      else{
        edit(null)
        const key=action==='reset'?'daily':action
        commit(presetLayout(key))
        if(!workspaceLayout.temporary)bus.toast(action==='reset'?'已恢复默认布局':'工作空间已切换到「'+layoutTitles[key]+'」')
      }
    }
    const observer=new ResizeObserver(refresh)
    observer.observe(el);refresh()
    window.addEventListener('resize',resized)
    window.addEventListener('blur',cancel)
    window.addEventListener('relay:layout',command)
    window.addEventListener('relay:camera',camera,true)
    return ()=>{
      observer.disconnect()
      window.removeEventListener('resize',resized)
      window.removeEventListener('blur',cancel)
      window.removeEventListener('relay:layout',command)
      window.removeEventListener('relay:camera',camera,true)
      session.current=null
    }
  },[commit,finish])
  useLayoutEffect(()=>{
    finish(false);preview(null);edit(null);show(null)
  },[committed,finish])

  function begin(e:PointerEvent<HTMLDivElement>,grip:Grip){
    if(e.button!==0||!e.isPrimary||session.current||editor)return
    const target=e.currentTarget
    e.preventDefault()
    target.focus({preventScroll:true})
    try{target.setPointerCapture(e.pointerId)}catch{return}
    session.current={grip,target,pointer:e.pointerId,at:grip.axis==='x'?e.clientX:e.clientY,original:committed,next:committed}
  }
  function slide(e:PointerEvent<HTMLDivElement>){
    const active=session.current
    if(!active||active.pointer!==e.pointerId)return
    const delta=(active.grip.axis==='x'?e.clientX:e.clientY)-active.at
    active.next=Math.abs(delta)<1?active.original:moveSplit(active.original,active.grip,delta)
    preview(active.next)
  }
  function keydown(e:KeyboardEvent<HTMLDivElement>,grip:Grip){
    if(e.key==='Escape'&&session.current){e.preventDefault();finish(false);return}
    if(e.altKey||e.ctrlKey||e.metaKey||e.nativeEvent.isComposing||session.current?.pointer!=null)return
    const next=keySplit(current,grip,e.key,e.shiftKey)
    if(!next)return
    e.preventDefault()
    session.current={grip,target:e.currentTarget,pointer:null,at:0,original:committed,next}
    preview(next)
  }
  return <main ref={main} className="workspace work-layout" data-inspecting={inspecting?'true':undefined}
    data-layout={selectedPreset(current)??'custom'} data-omit={hiddenPanels(current)}
    data-size={plan.size} data-docked={plan.docked||undefined}
    data-side={current.side} data-secondary={current.secondary}
    data-narrow={plan.size==='desktop'&&!plan.stock&&plan.centerWidth<675||undefined}
    data-sizing={drag?'true':undefined}
    onClickCapture={event=>{
      if(!committed.visible.includes('chart')&&(event.target as Element).closest('.chart'))show('chart')
    }}
    style={plan.stock?undefined:{gridTemplateColumns:plan.columns,gridTemplateRows:plan.rows,gridTemplateAreas:gridAreas(plan)}}>
    {children}
    {peek&&!editor&&<button className="layout-restore" data-capture-keys="" data-target={peek}
      title="关闭临时显示的面板，返回原布局" style={{gridArea:peek}} onClick={()=>show(null)}>
      <Undo2 size={14}/>返回原布局
    </button>}
    {!peek&&plan.grips.map(g=><div className="layout-grip" key={g.key+'-'+g.column} role="separator"
      aria-keyshortcuts={g.axis==='x'?'ArrowLeft ArrowRight Home End Enter Escape':'ArrowUp ArrowDown Home End Enter Escape'}
      aria-label={g.label} aria-orientation={g.axis==='x'?'vertical':'horizontal'}
      aria-valuemin={Math.round(g.min)} aria-valuemax={Math.round(g.max)} aria-valuenow={Math.round(g.value)}
      aria-valuetext={Math.round(g.value)+' 像素'} data-axis={g.axis} data-capture-keys=""
      title={g.label+' · 拖动或按方向键调整，双击恢复自动'} tabIndex={0}
      style={{gridColumn:g.column,gridRow:g.row}}
      onPointerDown={e=>begin(e,g)} onPointerMove={slide}
      onPointerUp={e=>{if(session.current?.pointer===e.pointerId){slide(e);finish(true)}}}
      onLostPointerCapture={e=>{if(session.current?.pointer===e.pointerId)finish(false)}}
      onPointerCancel={e=>{if(session.current?.pointer===e.pointerId)finish(false)}}
      onDoubleClick={()=>commit(setSplit(committed,g,null))}
      onKeyDown={e=>keydown(e,g)} onKeyUp={()=>{if(session.current?.pointer===null)finish(true)}}
      onBlur={()=>{if(session.current?.pointer===null)finish(true)}}
      onContextMenu={e=>{e.preventDefault();finish(false);edit(committed)}}/>)}
    {editor&&<Editor draft={editor} previous={undo.current?.after===committed?undo.current.before:undefined} plan={plan} preview={edit} close={()=>edit(null)} apply={()=>{edit(null);commit(editor)}}/>}
  </main>
}
