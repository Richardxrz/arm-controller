import {useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react'
import {createPortal} from 'react-dom'
import {Check,ChevronDown,ChevronRight,Keyboard,Mouse,Pin,PinOff,RotateCcw,SlidersHorizontal,X} from 'lucide-react'
import {bus,useInputBus,useLive} from './engine.ts'
import {isLocal,keyName} from './bindings.ts'
import {joints,palette,type Route} from './signal.ts'
import {IconBtn,tint} from './ui.tsx'
import {actuated,hintRoute,inputInfo,inspectionFocus,opposed,pressedJoint,shortKey,shortMouse,validJoint} from './inspector.ts'
import './inspector.css'

function focusRow(index:number,restore=false){
  const row=document.querySelectorAll<HTMLButtonElement>('.workspace .joint-name')[index]
  row?.focus({preventScroll:true})
  if(restore&&innerWidth<=740)requestAnimationFrame(()=>row?.scrollIntoView({block:'nearest'}))
}
export function useInspection(){
  const [chosen,setChosen]=useState(-1)
  const [fixed,fix]=useState(false)
  const [hover,inspect]=useState(-1)
  const downIndex=useSyncExternalStore(bus.liveSubscribe,()=>pressedJoint(bus.routes,bus.input,bus.devices,bus.manual,chosen))
  const select=(i:number)=>{
    inspect(-1)
    setChosen(validJoint(i)?i:-1)
    if(!validJoint(i))fix(false)
    // Wait for native keyboard focus and the responsive grid to settle. A
    // repeated choice of the same joint still needs to reveal its inspector.
    else if(innerWidth<=740)requestAnimationFrame(()=>{
      document.querySelector('.workspace .joint-inspector')?.scrollIntoView({block:'nearest'})
    })
  }
  useLayoutEffect(()=>{
    inspect(-1)
    const viaSearch=(ev:Event)=>{
      const i=(ev as CustomEvent<unknown>).detail
      if(!validJoint(i))return
      select(i)
      focusRow(i)
    }
    window.addEventListener('relay:inspect-joint',viaSearch)
    return()=>window.removeEventListener('relay:inspect-joint',viaSearch)
  },[])
  useLayoutEffect(()=>{
    if(chosen<0)return
    const key=(e:KeyboardEvent)=>{
      if(e.key!=='Escape'||e.repeat||e.isComposing||e.defaultPrevented||
        document.querySelector('dialog[open],.scene.full,.island.expanded,.route-deck,[role=dialog]')||
        (e.target as Element)?.closest?.('input:not([type=range]),select,textarea,[contenteditable=true]'))return
      if(document.activeElement?.closest('.joint-inspector'))focusRow(chosen,true)
      select(-1)
    }
    window.addEventListener('keydown',key)
    return()=>window.removeEventListener('keydown',key)
  },[chosen])
  return {chosen,fixed,fix,select,inspect,...inspectionFocus(chosen,fixed,downIndex,hover),
          pick:(i:number)=>{if(i>=0||!fixed)select(i)}}
}

type Select=(i:number)=>void

function SourceValue({route,compact=false}:{route:Route;compact?:boolean}){
  const {input,devices}=bus
  const {id,keys,name,enabled}=inputInfo(route,devices)
  if(keys)return <span className="input-pair" title={name}>
    {keys.map((k,i)=>k?<kbd key={i} className={'key-'+k+(enabled&&input.keys.has(k)?' held':'')} title={keyName(k)+' · '+(Boolean(i)!==route.flip?'正向':'负向')}
      data-sign={Boolean(i)!==route.flip?'＋':'−'}>
      {shortKey(k,compact)}
    </kbd>:<span key={i} className="key-gap" aria-label={i?'正向未绑定':'负向未绑定'}>—</span>)}
  </span>
  return id==='mouse'?<span className={'mouse-channel'+(enabled&&actuated(route,input)?' active':'')} title={name}>
    <Mouse size={13}/>{compact?shortMouse(route):name}</span>:<span className="remote-channel" title={name}>{name}</span>
}

export function JointInspector({joint,fixed,fix,close,map}:{joint:number;fixed:boolean;fix:(b:boolean)=>void;close:()=>void;map:()=>void}){
  const {last,devices,manual,routes}=useLive()
  const route=routes[joint]
  const {device,enabled,id}=inputInfo(route,devices)
  const override=manual[joint]!==null
  const local=isLocal(route)
  const source=device?.name??'未找到设备'
  const note=!enabled?'输入已停用':local?'窗口输入':'模拟信号'
  return <article className="panel events joint-inspector" data-joint={joint} aria-label={'关节检查器 J'+joint} style={tint(palette[joint])}>
    <header className="panel-head">
      <h2><b>J{joint}</b>{joints[joint]}</h2>
      <div className="panel-options">
        <IconBtn label={fixed?'取消固定关节':'固定关节'} icon={fixed?PinOff:Pin} size={15} active={fixed}
          title={fixed?'取消固定，键鼠可临时高亮其他关节':'固定检查器与高亮焦点，点击视口空白处仍保留'} onClick={()=>fix(!fixed)}/>
        <IconBtn label="关闭关节检查器" title="关闭检查器并显示事件日志 · Esc" icon={X} size={16} onClick={()=>{focusRow(joint,true);close()}}/>
      </div>
    </header>
    <div key={joint} className="inspection">
      <div className="inspection-reading">
        <output aria-live="off" aria-label={'J'+joint+' 当前角度'}>{last.v[joint].toFixed(1)}<small>°</small></output>
        {override?<button className="manual-override" aria-label={'让 J'+joint+' 恢复跟随'} onClick={()=>bus.setManual(joint,null)}
          title="手动值优先，点此恢复输入跟随"><RotateCcw size={12}/>手动接管</button>:
          <span className={'input-state'+(enabled?'':' off')}><i/>{note}</span>}
      </div>
      <div className={'inspection-source'+(!enabled||override?' detached':'')} title={source+' · '+note+(override?' · 当前由手动值覆盖':'')}>
        <span className="input-name">{source}</span>
        <SourceValue route={route}/>
      </div>
      <footer>
        <span className="inspection-gain">{!enabled?'设备停用':override?'映射已暂停':id==='keys'||id==='mouse'?route.rate?'连续调节':'直接映射':'自动跟随'}<i/>{route.flip?'反向 ':''}×{route.gain}</span>
        <button onClick={map} title="查看或编辑输入映射" aria-label={'查看 J'+joint+' 输入映射'}>映射<ChevronRight size={13}/></button>
      </footer>
    </div>
  </article>
}

// Keep keyboard hints at the edge of the viewport. The expanded map only
// reads already-bound inputs and can be dismissed without changing a route.
export function KeyHints({focus,select,map}:{focus:number;select:Select;map:()=>void}){
  const {devices,input,routes,manual}=useInputBus()
  const [shown,expand]=useState(false)
  const button=useRef<HTMLButtonElement>(null)
  const deck=useRef<HTMLElement>(null)
  const current=hintRoute(routes,devices,input,focus,manual)
  const route=routes[current]
  const mapped=route&&inputInfo(route,devices)
  const held=route&&mapped?.enabled&&actuated(route,input)
  const status=!mapped?'':!mapped.enabled?'停用':manual[current]!=null?'手动':held&&opposed(route,input)?'抵消':''
  const note=status==='手动'?'手动接管中，恢复跟随后输入才会生效':status==='停用'?'设备已停用':
    status==='抵消'?'正反方向同时按下，相互抵消':held&&current!==focus?'已固定其他关节的高亮':
    route?.source==='mouse.0'||route?.source==='mouse.1'?'鼠标移动保留当前高亮':
    held?'当前输入对应此关节':'按下映射键可联动关节、模型和波形'
  const description=mapped?'J'+current+' '+joints[current]+' · '+mapped.name+' · '+note:'当前无键鼠映射'
  const host=button.current?.closest('.application')
  const close=()=>{expand(false);button.current?.focus({preventScroll:true})}
  useLayoutEffect(()=>{
    if(!shown)return
    const portal=deck.current,origin=button.current
    if(!portal||!origin)return
    const place=()=>{
      const r=origin.getBoundingClientRect()
      const x=Math.max(8,Math.min(r.left,innerWidth-portal.offsetWidth-8))
      const top=r.top-portal.offsetHeight-10
      const y=Math.max(8,Math.min(top>8?top:r.bottom+10,innerHeight-portal.offsetHeight-8))
      portal.style.left=x+'px';portal.style.top=y+'px'
    }
    const outside=(e:Event)=>{
      if(!portal.contains(e.target as Node)&&!origin.contains(e.target as Node))expand(false)
    }
    const esc=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&!e.defaultPrevented&&!document.querySelector('dialog[open]')){
        e.preventDefault()
        close()
      }
    }
    place()
    const item=portal.querySelector<HTMLButtonElement>('.route-choice[aria-pressed=true]')||portal.querySelector<HTMLButtonElement>('.route-choice')
    item?.focus({preventScroll:true})
    const size=new ResizeObserver(place);size.observe(origin);size.observe(portal)
    window.addEventListener('resize',place)
    document.addEventListener('scroll',place,true)
    document.addEventListener('pointerdown',outside,true)
    document.addEventListener('focusin',outside,true)
    document.addEventListener('keydown',esc)
    return()=>{
      size.disconnect()
      window.removeEventListener('resize',place)
      document.removeEventListener('scroll',place,true)
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('focusin',outside,true)
      document.removeEventListener('keydown',esc)
    }
  },[shown])
  return <>
    <button ref={button} className="input-switch" aria-label="查看当前按键表" aria-expanded={shown}
      aria-controls={shown?'route-deck':undefined} aria-description={description} title={description+' · 查看全部映射'}
      data-axis={current} data-held={!!held&&!status} data-manual={manual[current]!=null} style={tint(palette[current]||'var(--accent)')}
      onClick={()=>expand(!shown)}>
      {mapped?<><b>J{current}</b><SourceValue route={route} compact/>{status&&<span className="held-state">{status}</span>}</>:
        <><Keyboard size={15}/><span>键鼠未映射</span></>}
      <ChevronDown className="input-chevron" size={13}/>
    </button>
    {shown&&host&&createPortal(<aside className="route-deck" ref={deck} id="route-deck" aria-label="按键与关节" data-capture-keys="" onKeyDown={e=>{
      if(e.key!=='ArrowDown'&&e.key!=='ArrowUp')return
      e.preventDefault()
      const rows=[...e.currentTarget.querySelectorAll<HTMLButtonElement>('.route-choice')]
      const at=rows.indexOf(document.activeElement as HTMLButtonElement)
      const index=at<0?(e.key==='ArrowDown'?0:rows.length-1):(at+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length
      rows[index]?.focus()
    }}>
      <header>输入映射 <button aria-label="编辑输入映射" onClick={()=>{expand(false);map()}}><SlidersHorizontal size={13}/>编辑</button></header>
      {routes.map((r,i)=>{
        const {name,device,enabled}=inputInfo(r,devices)
        const status=!enabled?'停用':manual[i]!=null?'手动':opposed(r,input)?'抵消':''
        return <button key={i} className="route-choice" data-row={i} style={tint(palette[i])} data-held={!status&&actuated(r,input)} aria-pressed={focus===i}
          aria-label={'查看 J'+i+' '+joints[i]+' '+(device?.name||'')+' '+name+' '+status}
          onClick={()=>{expand(false);select(i);focusRow(i)}}>
          <b>J{i}</b><span className="route-name">{joints[i]}</span>
          {status&&<span className="held-state">{status}</span>}
          {isLocal(r)?<SourceValue route={r} compact/>:<span className="route-device" title={device?.name}>{device?.name||'未连接'} · {name}</span>}
          <Check size={13}/>
        </button>
      })}
    </aside>,host)}
  </>
}
