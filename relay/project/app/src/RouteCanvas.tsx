import {useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore,type KeyboardEvent,type PointerEvent} from 'react'
import {ArrowLeftRight,Check,CircleAlert,GitFork,GripVertical,LayoutGrid,RotateCcw,X} from 'lucide-react'
import {isLocal} from './bindings.ts'
import {SourceControl} from './Controls.tsx'
import {bus} from './engine.ts'
import {board,boundPoint,channelId,connectRows,curve,patchNodes,wireDrawing,wireEndpoints,wireValues,type Layout,type PatchNode,type Point} from './RouteEdit.ts'
import {activeRoutes,type RouteLane,type RouteMap} from './RouteMap.ts'
import type {RouteWorkspace} from './RouteWorkspace.tsx'
import {joints,palette} from './signal.ts'
import {IconBtn,Picker,Switch,tint} from './ui.tsx'

type Gesture={kind:'move'|'wire'|'rewire';node:PatchNode;pointer:number;start:Point;offset:Point;moved:boolean}
type Drag={node:PatchNode;point:Point;target?:number;kind:Gesture['kind']}
const moves:Record<string,Point>={ArrowLeft:{x:-1,y:0},ArrowRight:{x:1,y:0},ArrowUp:{x:0,y:-1},ArrowDown:{x:0,y:1}}
const valueFor=(lane:RouteLane)=>wireValues(lane.row,bus.sources,!lane.missing&&!lane.disabled)
const mode=(l:RouteLane)=>l.missing?'missing':l.disabled?'off':l.shared.length?'shared':l.manual!==null?'manual':'ok'
const amount=(v:number)=>(Math.abs(v)<.05?0:v).toFixed(1)
const fault=(l:RouteLane)=>l.missing?'需重选':l.disabled?'已停用':'—'
const positionNotes={
  draft:'位置仅在草稿中。预览或另存本机方案可记住位置。',
  detached:'草稿已脱离方案，移动不会改写原方案的布局。',
  linked:'跟随所选方案，移动后在本机记住位置。',
  restored:'已恢复所选方案的节点位置。',
  saved:'位置已记在本机，重新预览此方案时恢复。',
  reset:'已恢复默认排列，并清除该方案记住的位置。',
  'draft-reset':'草稿已恢复默认排列，已存方案不变。',
  invalid:'原布局无效或已过期，已自动排列。',
  temporary:'无法保存到本机，位置仅在此页保留。',
  'temporary-reset':'此页已恢复默认排列，未写入本机。',
  conflict:'另一页已更新，已暂停记忆。请重新预览方案。',
  'conflict-reset':'仅此页恢复默认排列，保留了另一页的更新。',
  deleted:'方案已移除，当前节点位置仅留在草稿。'
}
function Readout({lane,raw=false}:{lane:RouteLane;raw?:boolean}){
  const read=()=>{
    const v=valueFor(lane)
    return !v?fault(lane):raw?amount(v.raw):amount(v.result)+v.unit
  }
  const text=useSyncExternalStore(bus.liveSubscribe,read)
  return <output aria-live="off" aria-label={'J'+lane.i+(raw?' 输入值':' 转换预览')}>{text}</output>
}

function Wires({map,layout,selected,pressed,drag,pending}:{map:RouteMap;layout:Layout;selected:number;pressed:number;drag:Drag|null;pending:number|null}){
  // Only these labels and the numeric outputs subscribe to simulated samples.
  useSyncExternalStore(bus.liveSubscribe,bus.getDataTick)
  const wires=map.lanes.flatMap(l=>{
    const v=valueFor(l)
    const attrs={
      style:tint(palette[l.i]),'data-axis':l.i,'data-state':mode(l),
      'data-focus':l.i===selected||l.i===pending,'data-live':!!(pressed&(1<<l.i)),
      'data-flow':!!v&&bus.running&&(l.i===selected&&!isLocal(l.row)||/^mouse\.[01]$/.test(l.row.source)&&Math.abs(v.raw)>.05)
    }
    return wireEndpoints(layout,l.row,l.i).map(([a,b],n)=>{
      const text=v?(n?amount(v.result)+v.unit:amount(v.raw)):fault(l)
      const width=n?76:56
      return {...wireDrawing(a,b,width),attrs,text,width}
    })
  })
  const edge=drag&&wireEndpoints(layout,map.lanes[drag.node.i].row,drag.node.i)[0]
  return <svg className="patch-lines" width={board.width} height={board.height} aria-hidden="true">
    {wires.map(({path,attrs},i)=><g key={i} {...attrs}><path d={path}/></g>)}
    {wires.map(({text,label,attrs,width},i)=>label&&<g key={i} {...attrs} transform={'translate('+label.x+' '+label.y+')'}>
      <rect x={-width/2} y={-10} width={width} height={20} rx={9}/>
      <text textAnchor="middle" x={0} y={4}>{text}</text>
    </g>)}
    {drag&&edge&&drag.kind!=='move'&&<path className="patch-wire-preview"
      d={drag.kind==='rewire'?curve(drag.point,edge[1]):curve(edge[0],drag.point)}/>}
  </svg>
}

function Properties({view,lane}:{view:RouteWorkspace;lane:RouteLane}){
  const {i,row,next}=lane
  const {options,update,replace}=view.editor
  const d=next.source
  return <div className="patch-properties" data-capture-keys="" style={tint(palette[i])} role="group" aria-label={'J'+i+' 节点属性'}>
    <strong>J{i} · {joints[i]}</strong>
    <Picker label={'J'+i+' 输入设备'} values={d?options:[['','重选设备'],...options]} value={d?.id??''} change={id=>replace(i,id)}/>
    {d?<SourceControl i={i} d={d} r={row} change={p=>update(i,p)}/>:<span className="patch-missing">节点已失效</span>}
    <Picker label={'J'+i+' 增益'} values={['0.25','0.5','0.75','1','1.25','1.5','2'].map(v=>[v,v+' ×'])}
      value={String(row.gain)} change={v=>update(i,{gain:Number(v)})}/>
    <span className="patch-reverse">反向<Switch label={'J'+i+' 反向'} checked={row.flip} change={()=>update(i,{flip:!row.flip})}/></span>
    <IconBtn label={'还原 J'+i+' 映射'} icon={RotateCcw} size={15} disabled={!lane.changed} onClick={()=>view.restore(i)}/>
  </div>
}

function Body({node,lane}:{node:PatchNode;lane:RouteLane}){
  const {row,i,next}=lane
  if(node.kind==='channel')return <>
    <span><strong>{next.channel}</strong><small>{next.name}</small></span>
    <Readout lane={lane} raw/>
  </>
  if(node.kind==='math')return <>
    <span><strong>{row.flip?'反向':'正向'} × {row.gain}</strong>
      <small>{row.rate&&isLocal(row)?'连续调节':'直接映射'}</small></span>
    <em>{lane.shared.length?'共用':'J'+i}</em>
  </>
  return <>
    <span><strong>J{i} · {joints[i]}</strong>
      <small>{lane.manual!==null?'手动 '+amount(lane.manual)+'°':lane.changed?'已编辑':'仿真预览'}</small></span>
    <Readout lane={lane}/>
  </>
}

export function RouteCanvas({view}:{view:RouteWorkspace}){
  const {editor,map}=view
  const {layout,draft,dispatch}=editor
  const [selected,select]=useState(0)
  const [swap,exchange]=useState(false)
  const [pending,arm]=useState<number|null>(null)
  const [drag,paint]=useState<Drag|null>(null)
  const [status,say]=useState('')
  const connectionNotice=useRef('')
  const [zoom,scale]=useState(1)
  const gesture=useRef<Gesture|null>(null)
  const suppress=useRef(false)
  const stage=useRef<HTMLDivElement>(null)
  const scroll=useRef<HTMLDivElement>(null)
  const active=map.lanes[selected]
  const nodes=patchNodes(draft)
  const pressed=useSyncExternalStore(bus.liveSubscribe,()=>activeRoutes(map,bus.input))
  const visible=drag?.kind==='move'?{...layout,[drag.node.id]:drag.point}:layout
  const source=drag?.kind==='wire'?drag.node.i:pending
  const cancel=()=>{gesture.current=null;paint(null);arm(null)}
  useLayoutEffect(()=>{
    const el=scroll.current!
    const fit=()=>scale(Math.max(.86,Math.min(1.25,(el.clientWidth-2)/board.width,(el.clientHeight-4)/board.height)))
    fit()
    const observer=new ResizeObserver(fit)
    observer.observe(el)
    return ()=>observer.disconnect()
  },[])
  useEffect(()=>{
    const abort=()=>{cancel();say('')}
    window.addEventListener('blur',abort)
    return ()=>window.removeEventListener('blur',abort)
  },[])
  // Each edited or restored frame has a distinct layout. Announce a new wire
  // only when its frame lands and clear the message on undo, redo or import.
  useLayoutEffect(()=>{
    cancel()
    say(connectionNotice.current)
    connectionNotice.current=''
  },[layout])
  useEffect(()=>{
    if(!status)return
    const id=window.setTimeout(()=>say(''),3500)
    return ()=>window.clearTimeout(id)
  },[status])
  function connect(from:number,to:number){
    cancel()
    select(to)
    if(map.lanes[from].missing||swap&&map.lanes[to].missing){say('请先为失效节点重选设备。');return}
    const next=connectRows(draft,from,to,swap)
    if(next===draft){say('这个关节已经使用该通道。');return}
    connectionNotice.current=swap?'已交换 J'+from+' 与 J'+to+' 的输入。':'已将 J'+from+' 的输入同时连接到 J'+to+'。'
    editor.edit(next)
  }
  const begin=(e:PointerEvent<HTMLButtonElement>,kind:Gesture['kind'],node:PatchNode)=>{
    if(e.button!==0||!e.isPrimary||gesture.current)return
    const start=position(e)
    const p=layout[node.id]
    gesture.current={kind,node,start,moved:false,pointer:e.pointerId,offset:{x:start.x-p.x,y:start.y-p.y}}
    e.currentTarget.setPointerCapture(e.pointerId)
    say('')
  }
  const position=(e:PointerEvent)=>{
    const rect=stage.current!.getBoundingClientRect()
    return {x:(e.clientX-rect.left)*board.width/rect.width,y:(e.clientY-rect.top)*board.height/rect.height}
  }
  const preview=(e:PointerEvent,g:Gesture):Drag=>{
    const cursor=position(e)
    if(g.kind!=='move'){
      const attr=g.kind==='wire'?'data-route-drop':'data-route-origin'
      const el=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('['+attr+']')
      const target=el&&stage.current!.contains(el)?Number(el.getAttribute(attr)):undefined
      return {node:g.node,kind:g.kind,point:cursor,target}
    }
    return {node:g.node,kind:g.kind,point:boundPoint({x:cursor.x-g.offset.x,y:cursor.y-g.offset.y})}
  }
  const move=(e:PointerEvent)=>{
    const g=gesture.current
    if(!g||g.pointer!==e.pointerId)return
    const p=position(e)
    if(!g.moved){
      if(Math.hypot(p.x-g.start.x,p.y-g.start.y)<4)return
      g.moved=true
      suppress.current=true
      select(g.node.i)
      arm(null)
    }
    const viewport=scroll.current!
    const rect=viewport.getBoundingClientRect()
    if(e.clientX>rect.right-28)viewport.scrollLeft+=16
    if(e.clientX<rect.left+28)viewport.scrollLeft-=16
    paint(preview(e,g))
  }
  const complete=(e:PointerEvent)=>{
    const g=gesture.current
    if(!g||g.pointer!==e.pointerId)return
    gesture.current=null
    if(!g.moved)return
    paint(null)
    const {node,point,target}=preview(e,g)
    if(g.kind==='move')dispatch({type:'move',id:node.id,point})
    else if(target!==undefined){
      if(g.kind==='rewire')connect(target,node.i)
      else connect(node.i,target)
    }
    else say('已取消连线，原通道保留。')
  }
  const choose=(node:PatchNode)=>{
    if(pending!==null&&node.kind!=='channel'){connect(pending,node.i);return}
    select(node.i);arm(null);say('')
  }
  const toggle=(i:number)=>{
    select(i)
    arm(pending===i?null:i)
    say('')
  }
  const nudge=(e:KeyboardEvent,node:PatchNode)=>{
    const step=moves[e.key]
    if(!step||e.metaKey||e.ctrlKey||e.altKey||e.nativeEvent.isComposing)return
    e.preventDefault()
    select(node.i)
    const p=layout[node.id],jump=e.shiftKey?24:8
    dispatch({type:'move',id:node.id,point:{x:p.x+jump*step.x,y:p.y+jump*step.y}})
  }
  const reverse=drag?.kind==='rewire'
  const hint=reverse?'将 J'+drag.node.i+' 的连线拖回左侧任一输入通道，Esc 取消':source!==null?'J'+source+' → 请选择转换节点或目标关节，Esc 取消':
    drag?'松开定位 · 放到另一个节点上可交换位置':
    status||'拖动卡片布局，从通道圆点拖至转换或关节，也可依次点选。'
  const issue=map.issues.find(issue=>issue.axes.includes(selected))
  return <article className="panel map-panel route-studio" aria-label="节点编辑器"
    onKeyDown={e=>{
      if(e.key==='Escape'&&!e.defaultPrevented&&!e.nativeEvent.isComposing&&!document.querySelector('dialog[open],.island.expanded')){
        e.preventDefault();cancel();say('已取消操作。')
      }
    }}>
    <header className="patch-tools">
      <div role="group" aria-label="连线方式" className="patch-modes">
        <button aria-pressed={!swap} onClick={()=>{exchange(false);say('多个关节可以共用同一输入，会提示联动。')}} title="保留原连接，其他关节一起响应"><GitFork size={14}/>共用</button>
        <button aria-pressed={swap} onClick={()=>{exchange(true);say('仅交换输入，保留各关节的增益和反向设置。')}} title="交换两轴的输入通道"><ArrowLeftRight size={14}/>交换</button>
      </div>
      <span className="patch-hints">
        <span role="status">{hint}</span>
        <small role="status" data-route-layout={editor.notice}>{positionNotes[editor.notice]}</small>
      </span>
      {source!==null?<IconBtn icon={X} label="取消连线" onClick={cancel}/>:
        <button title="仅恢复节点位置，不改动映射。可撤销。" data-cmd="route-layout-reset" className="patch-arrange"
          onClick={()=>dispatch({type:'arrange'})}><LayoutGrid size={14}/>恢复默认排列</button>}
    </header>
    <div ref={scroll} className="patch-scroll" tabIndex={0} aria-label="节点画布。方向键移动选中卡片，空白处可试按映射键。">
      <div className="patch-size" style={{width:zoom*board.width,height:zoom*board.height}}>
        <div className="patch-stage" ref={stage} style={{width:board.width,height:board.height,transform:'scale('+zoom+')'}}
          onPointerDownCapture={()=>{suppress.current=false}} onPointerMove={move} onPointerUp={complete}
          onPointerCancel={cancel} onLostPointerCapture={e=>{if(gesture.current?.pointer===e.pointerId)cancel()}}
          onClickCapture={e=>{if(e.detail&&suppress.current){e.preventDefault();e.stopPropagation();suppress.current=false}}}
          onClick={e=>{if(e.target===stage.current){cancel();say('试按映射键，可查看仿真输入与转换预览。');scroll.current?.focus({preventScroll:true})}}}>
          <Wires map={map} layout={visible} selected={selected} pressed={pressed} drag={drag} pending={pending}/>
          {nodes.map(node=>{
            const input=node.kind==='channel'
            const i=input&&channelId(active.row)===node.id?selected:node.i
            const current={...node,i}
            const lane=map.lanes[i]
            const p=visible[node.id]
            const kind=input?'输入通道':node.kind==='math'?'数值转换':'仿真关节'
            const label='J'+i+' '+kind
            const focused=selected===i
            const live=!!(pressed&(1<<i))
            return <div className="patch-node" key={node.id} data-capture-keys="" data-kind={node.kind} data-axis={i}
              data-route-origin={input&&!lane.missing?i:undefined} data-route-drop={input?undefined:i} data-focus={focused} data-moving={drag?.kind==='move'&&drag.node.id===node.id}
              data-state={mode(lane)} data-live={live} data-target={input===reverse&&drag?.target===i}
              data-ready={reverse?input&&!lane.missing:!input&&source!==null&&source!==i} style={{...tint(palette[i]),left:p.x,top:p.y,width:board.w,height:board.h}}>
              <button className="patch-card" aria-pressed={focused} aria-label={label} title={[label,lane.next.description,'拖动或用方向键移动节点',...lane.shared.map(x=>x.text)].join('\n')}
                onPointerDown={e=>begin(e,'move',current)} onKeyDown={e=>nudge(e,current)} onClick={()=>choose(current)}>
                <GripVertical size={14}/><Body node={node} lane={lane}/>
              </button>
              {input?<button className="patch-port patch-out" disabled={lane.missing} aria-label={'从 J'+i+' 输入连线'}
                aria-pressed={pending===i} title="从这里拖出连线，或点击后选择目标" onPointerDown={e=>begin(e,'wire',current)}
                onClick={()=>toggle(i)}><span/></button>:node.kind==='math'?<>
                <button className="patch-port patch-in" aria-label={'连接到 J'+i} title="拖回输入通道，或接入已选通道"
                  onPointerDown={e=>begin(e,'rewire',current)} onClick={()=>choose(current)}><span/></button>
                <i className="patch-dot patch-end"/>
              </>:<i className="patch-dot patch-start"/>}
            </div>
          })}
        </div>
      </div>
    </div>
    <footer className="patch-inspector">
      <div className="patch-row">
        <div role="group" aria-label="选择关节" className="patch-joints">
          {map.lanes.map(l=><button key={l.i} style={tint(palette[l.i])} aria-label={(source===null?'选择 J':'接入 J')+l.i}
            aria-pressed={l.i===selected} onClick={()=>{if(pending!==null)connect(pending,l.i);else{select(l.i);say('')}}}>J{l.i}</button>)}
        </div>
        {issue?<span className="patch-issue" title={issue.text}><CircleAlert size={14}/><span>{issue.text}</span></span>:
        <span><Check size={14}/>输入值 → 转换预览 · {active.manual!==null?'当前手动接管':'仅本地仿真'}</span>}
      </div>
      <Properties key={selected} lane={active} view={view}/>
    </footer>
  </article>
}
