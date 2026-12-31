import {useState,useSyncExternalStore} from 'react'
import {ArrowRight,ChevronRight,CircleAlert,Pencil,RotateCcw,Unplug,X} from 'lucide-react'
import {isLocal,pairOf} from './bindings.ts'
import {bus} from './engine.ts'
import {shortKey} from './inspector.ts'
import {activeRoutes,pathFor,type RouteLane} from './RouteMap.ts'
import {RouteCanvas} from './RouteCanvas.tsx'
import {type RouteWorkspace} from './RouteWorkspace.tsx'
import {joints,mapped,palette} from './signal.ts'
import {Glyph,IconBtn,tint} from './ui.tsx'

// Keep rapidly changing values isolated from the graph layout and SVG paths.
function Reading({lane}:{lane:RouteLane}){
  const read=()=>{
    if(lane.missing)return '待重选'
    if(lane.disabled)return '已停用'
    if(lane.manual!==null)return '手动 '+lane.manual.toFixed(1)+'°'
    if(bus.sources[lane.row.source]===undefined)return '—'
    const speed=lane.row.rate&&isLocal(lane.row)
    return mapped([lane.row],bus.sources,[])[0].toFixed(1)+(speed?'°/s':'°')
  }
  const text=useSyncExternalStore(bus.liveSubscribe,read)
  return <output aria-live="off" aria-label={'J'+lane.i+' '+(lane.manual!==null?'手动值':'草稿预览')}>{text}</output>
}

function Channel({lane}:{lane:RouteLane}){
  const {row,next}=lane
  const keys=row.source.startsWith('keys.')
  return <>
    <span className="route-from">{next.name}</span>
    {keys?<span className="route-key-pair">{pairOf(row).map((k,n)=>
      <kbd key={n} data-sign={Boolean(n)!==row.flip?'＋':'−'}>{k?shortKey(k,true):'—'}</kbd>)}</span>:
      <strong>{next.channel}</strong>}
    <small>{lane.shared.length?'共用':lane.missing?'失效':lane.disabled?'停用':(row.flip?'反向 ':'')+'×'+row.gain}</small>
    <ChevronRight size={13}/>
  </>
}

type Selection=number|string|null
function Detail({view,value,clear}:{view:RouteWorkspace;value:Selection;clear:()=>void}){
  const source=view.map.sources.find(d=>d.id===value)
  const lane=typeof value==='number'?view.map.lanes[value]:null
  return <footer className="route-detail">
    {lane?<><div className="route-compare">
      <b style={tint(palette[lane.i])}>J{lane.i}</b>
      <span title={lane.before.description}><small>已应用</small>{lane.before.description}</span>
      <ArrowRight size={14}/>
      <span title={lane.next.description}><small>草稿</small>{lane.next.description}</span>
    </div>
    <div className="route-detail-buttons">
      {lane.changed&&<button onClick={()=>view.restore(lane.i)} aria-label={'还原 J'+lane.i+' 映射'}><RotateCcw size={13}/>还原</button>}
      <button onClick={()=>view.locate(lane.i,true)}>{lane.missing?'重选设备':'编辑通道'}</button>
    </div></>:source?<div className="route-group">
      <strong>{source.name}</strong><span>关联 {source.axes.map(i=>'J'+i).join('、')}</span>
    </div>:<span>选择输入来源可高亮关联关节。试按映射键可查看输入响应。</span>}
    {value!==null&&<IconBtn label="清除连接图选择" size={14} icon={X} onClick={clear}/>}
  </footer>
}
export function RouteGraph({view}:{view:RouteWorkspace}){
  return view.canvas?<RouteCanvas view={view}/>:<Overview view={view}/>
}

function Overview({view}:{view:RouteWorkspace}){
  const {map}=view
  const [selection,choose]=useState<Selection>(view.graph!==null&&view.graph>=0?view.graph:null)
  const [hover,over]=useState<Selection>(null)
  const pressed=useSyncExternalStore(bus.liveSubscribe,()=>activeRoutes(map,bus.input))
  const pinned=typeof selection==='string'&&!map.sources.some(d=>d.id===selection)?null:selection
  const scope=pinned??hover
  const focus=(lane:RouteLane)=>scope===null?(pressed?!!(pressed&(1<<lane.i)):undefined):scope===lane.i||scope===lane.next.id
  const clear=()=>{choose(null);over(null)}
  const toggle=(value:Selection)=>{
    choose(pinned===value?null:value)
    over(null)
    if(typeof value==='number'&&pinned!==value&&innerWidth<=740)requestAnimationFrame(()=>{
      document.querySelector('.mapping .route-compare')?.closest('footer')?.scrollIntoView({block:'nearest'})
    })
  }
  const hoverProps=(value:Selection)=>({
    onPointerEnter:()=>over(value),onPointerLeave:()=>over(null),
    onFocus:()=>over(value),onBlur:()=>over(null)
  })
  const flags=(l:RouteLane)=>({
    'data-axis':l.i,'data-focus':focus(l),'data-live':!!(pressed&(1<<l.i)),
    'data-state':l.missing?'missing':l.disabled?'off':l.shared.length?'shared':l.manual!==null?'manual':undefined,
    'data-changed':l.changed
  })
  return <article className="panel map-panel route-board" aria-label="输入连接图" onKeyDown={e=>{
    if(e.key==='Escape'&&!e.defaultPrevented&&!e.nativeEvent.isComposing&&!document.querySelector('dialog[open],.island.expanded')){
      e.preventDefault()
      clear()
    }
  }}>
    <div className="route-labels"><span>输入来源 <small>{map.sources.length}</small></span><span>输入通道</span><span>仿真关节 <small>预览</small></span></div>
    <div className="route-matrix" onClick={e=>{if(e.target===e.currentTarget)clear()}}>
      <svg className="route-lines" viewBox="0 0 1000 600" preserveAspectRatio="none" aria-hidden="true">
        {map.lanes.map(l=><path key={l.i} {...flags(l)} style={tint(palette[l.i])} d={pathFor(map,l)} vectorEffect="non-scaling-stroke"/>)}
      </svg>
      <div className="route-origins" style={{gridTemplateRows:'repeat('+map.sources.length+',1fr)'}}>
        {map.sources.map(s=>{
          const d=s.device
          const mode=!d?'已失效':!d.active?'已停用':d.type==='keys'||d.type==='mouse'?'窗口输入':'离线模拟'
          const hot=s.axes.some(i=>focus(map.lanes[i]))
          return <button key={s.id} className="route-origin" {...hoverProps(s.id)}
            data-source={d?.id??'missing'} data-off={!d?.active} data-focus={hot?true:scope===null&&!pressed?undefined:false}
            aria-label={'高亮来源 '+s.name} aria-pressed={pinned===s.id} onClick={()=>toggle(s.id)} title={s.name+' · '+mode+' · '+s.axes.map(i=>'J'+i).join('、')}>
            {d?<Glyph type={d.type}/>:<Unplug size={18}/>}
            <span><strong>{s.name}</strong><small>{mode}</small></span><b>{s.axes.length}</b>
          </button>
        })}
      </div>
      {map.lanes.map(l=><div className="route-lane" key={l.i} {...flags(l)} style={tint(palette[l.i])}>
        <button className="route-channel" {...hoverProps(l.i)} onClick={()=>view.locate(l.i,true)}
          aria-label={'编辑 J'+l.i+' 输入通道'} title={[l.next.description,...l.shared.map(x=>x.text)].join('\n')}>
          <Channel lane={l}/>
        </button>
        <div className="route-goal" data-axis={l.i} {...hoverProps(l.i)}>
          <button className="route-select" aria-label={'对比 J'+l.i+' 映射'} aria-pressed={pinned===l.i} onClick={()=>toggle(l.i)}
            title={l.changed?'与已应用映射不同，点击对比':'查看已应用映射'}>
            <span><b>J{l.i}</b>{joints[l.i]}</span>
            <Reading lane={l}/>
            {l.missing&&<CircleAlert size={13}/>}
          </button>
          <IconBtn icon={Pencil} size={14} label={'编辑 J'+l.i+' 输入设备'} onClick={()=>view.locate(l.i)}/>
        </div>
      </div>)}
    </div>
    <Detail view={view} value={pinned} clear={clear}/>
  </article>
}
