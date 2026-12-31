import {useLayoutEffect,useState,type MouseEvent} from 'react'
import {ArrowRight,Check,ClipboardCheck,GitCompareArrows,Network,Workflow,Pencil,RotateCcw,Table2,TriangleAlert,X} from 'lucide-react'
import {bus} from './engine.ts'
import {Sheet} from './mac/Sheet.tsx'
import {copyRows} from './MappingStore.ts'
import {focusSource,type Editor} from './MappingProfiles.tsx'
import {routeMap,type RouteLane} from './RouteMap.ts'
import {joints,palette} from './signal.ts'
import {IconBtn,tint} from './ui.tsx'
import './RouteWorkspace.css'
import './routeEdit.css'
import './routeLayout.css'

const canvasView=-2

export function useRouteWorkspace(editor:Editor,done:()=>void){
  const [graph,openGraph]=useState<number|null>(null)
  const [review,show]=useState(false)
  const {draft,current,devices,issues}=editor
  const map=routeMap(draft,current,devices,bus.manual,issues)
  // The workbench inspector can navigate straight to an individual device
  // selector. Re-enter on the editor without discarding any draft changes.
  useLayoutEffect(()=>{openGraph(null)},[])
  const locate=(i:number,channel=false)=>{
    show(false)
    openGraph(null)
    focusSource(i,channel&&!map.lanes[i].missing)
  }
  const open=(i=-1)=>{
    openGraph(i)
    if(i>=0)requestAnimationFrame(()=>{
      const target=document.querySelector<HTMLButtonElement>('.route-goal[data-axis="'+i+'"] button')
      target?.focus({preventScroll:true})
      target?.scrollIntoView({block:'nearest'})
    })
  }
  const restore=(i:number)=>{
    const row=copyRows(current)[i]
    editor.edit(rows=>rows.map((r,k)=>k===i?row:r))
  }
  const inspect=(e:MouseEvent<HTMLButtonElement>)=>{
    e.currentTarget.focus({preventScroll:true})
    show(true)
  }
  const commit=()=>{
    if(!map.missing&&editor.apply()){
      show(false)
      openGraph(null)
      done()
    }
  }
  const request=(e:MouseEvent<HTMLButtonElement>)=>map.confirm?inspect(e):commit()
  return {graph,map,editor,canvas:graph===canvasView,openCanvas:()=>openGraph(canvasView),review,open,locate,restore,inspect,request,commit,close:()=>show(false),table:()=>openGraph(null)}
}
export type RouteWorkspace=ReturnType<typeof useRouteWorkspace>

export function RouteTitle({view}:{view:RouteWorkspace}){
  const manual=view.map.overrides.map(l=>'J'+l.i).join('、')
  return <div className="route-title">
    <div><h1>输入映射</h1>
      <div className="route-tabs" role="group" aria-label="映射视图">
        <button aria-pressed={view.graph===null} onClick={view.table} title="简单模式 · 逐行编辑输入映射"><Table2 size={14}/>表格编辑</button>
        <button aria-pressed={view.graph!==null&&!view.canvas} onClick={()=>view.open()} title="查看输入来源、通道与仿真关节的连接"><Network size={14}/>连接图</button>
        <button data-open-patch="" aria-pressed={view.canvas} onClick={view.openCanvas} title="高级模式 · 拖动节点，连接通道与关节"><Workflow size={14}/>节点编辑</button>
      </div>
    </div>
    {manual?<p className="route-override-note">{manual} 由手动值接管，应用前请审查。</p>:
    <p>{view.graph===null?'简单模式 · 编辑草稿，点击「应用映射」后生效。':view.canvas?'高级模式 · 连线只改变草稿，点击「应用映射」后生效。':'连接图显示草稿。点关节查看差异，点通道编辑。'}</p>}
  </div>
}

export function ReviewButton({view}:{view:RouteWorkspace}){
  const {changed,confirm}=view.map
  const Icon=confirm?TriangleAlert:ClipboardCheck
  return <button className="secondary review-button" aria-label="审查更改" data-warning={confirm} onClick={view.inspect}
    title={'对比工作台与草稿 · '+changed+' 轴有改动'}><Icon size={15}/>审查更改{changed>0&&<span>{changed}</span>}</button>
}

function Changes({lane}:{lane:RouteLane}){
  return <>
    <div className="before-route">
      <strong>{lane.before.name} · {lane.before.channel}</strong>
      <small>{lane.before.detail}</small>
    </div>
    <ArrowRight className="change-arrow" size={15}/>
    <div className="after-route">
      <strong>{lane.next.name} · {lane.next.channel}</strong>
      <small>{lane.next.detail}</small>
    </div>
  </>
}

export function RouteReview({view}:{view:RouteWorkspace}){
  const {map,locate,restore,close,commit}=view
  const mode=map.missing?'存在失效节点，请先重选设备。':map.overrides.length?'应用将解除手动接管。':'确认后，工作台将使用草稿。'
  return <Sheet title="审查映射" close={close} kind="route-review">
    <header className="sheet-head">
      <div><h2>审查映射</h2><small>{map.changed?map.changed+' 个关节的映射将改变':'映射与工作台一致'} · {mode}</small></div>
      <IconBtn label="关闭映射审查" icon={X} onClick={close}/>
    </header>
    <div className="sheet-scroll">
      {map.confirm&&<div className="route-warnings" role="status">
        {map.overrides.length>0&&<p><TriangleAlert size={14}/>应用后，{map.overrides.map(x=>'J'+x.i+'（'+x.manual!.toFixed(1)+'°）').join('、')} 将恢复跟随输入。</p>}
        {map.issues.map((issue,i)=><p key={i} data-kind={issue.kind}><TriangleAlert size={14}/>{issue.text}</p>)}
      </div>}
      <div className="change-grid review-labels"><span>仿真关节</span><span>当前已应用</span><GitCompareArrows size={15}/><span>待应用草稿</span><span/></div>
      {map.lanes.map(l=><div key={l.i} className="change-grid review-line" data-axis={l.i} data-changed={l.changed} data-missing={l.missing} style={tint(palette[l.i])}>
        <div className="review-joint"><b>J{l.i}</b>{joints[l.i]}</div>
        <Changes lane={l}/>
        <div className="review-actions">
          <IconBtn icon={RotateCcw} size={14} label={'还原 J'+l.i+' 映射'} disabled={!l.changed} onClick={e=>{
            e.currentTarget.nextElementSibling instanceof HTMLButtonElement&&e.currentTarget.nextElementSibling.focus({preventScroll:true})
            restore(l.i)
          }}/>
          <IconBtn icon={Pencil} size={14} label={'编辑 J'+l.i+' 映射'} onClick={()=>locate(l.i)}/>
        </div>
      </div>)}
    </div>
    <footer className="sheet-tools">
      <small aria-live="polite">{map.missing?'请重选失效的输入':map.changed?'可逐行还原改动':'已是当前映射'}</small>
      <button className="mac-plain" data-first="" onClick={close}>返回编辑</button>
      <button className="mac-primary" disabled={map.missing||(!map.changed&&!map.confirm)} onClick={commit}>
        <Check size={14}/>确认应用
      </button>
    </footer>
  </Sheet>
}
