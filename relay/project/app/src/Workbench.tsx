import {useState} from 'react'
import {WorkspaceGrid} from './WorkspaceLayout.tsx'
import {JointInspector,KeyHints,useInspection} from './Inspector.tsx'
import {Activity,Check,CheckCircle2,ChevronRight,CircleAlert,CircleDot,ClipboardList,Info,Keyboard,Network,PanelLeftClose,PanelLeftOpen,Plus,RotateCcw,SlidersHorizontal,Trash2} from 'lucide-react'
import {AnimatePresence,motion} from 'motion/react'
import {supported} from './loads.ts'
import {LoadDialog,LoadValue,LoadFoot,LoadTabs,type View} from './LoadPanel.tsx'
import {Chart} from './Chart.tsx'
import {SourceBadge} from './Controls.tsx'
import {isLocal} from './bindings.ts'
import {Viewer} from './Viewer.tsx'
import {bus,useInputBus,useLive,useStateBus} from './engine.ts'
import {joints,palette,clamp,type Frame,type Device} from './signal.ts'
import {Glyph,IconBtn,PanelTitle,tint} from './ui.tsx'

export function DeviceRow({d,select,chosen=false}:{d:Device;select:()=>void;chosen?:boolean}){
  return <button className={'device-row'+(chosen?' selected':'')+(d.active?'':' inactive')} onClick={select} aria-label={'查看 '+d.name} title={d.name+' · '+d.info+(d.active?'':' · 已停用')}>
    <Glyph type={d.type}/><div className="dev-label"><strong>{d.name}</strong><small>{d.info}</small></div>
    <span className={'dot '+(d.active?'live':'')} aria-label={d.active?'启用':'停用'}/>
  </button>
}

export function DeviceList({select,add,selected}:{select:(d:string)=>void;add:()=>void;selected?:string}){
  const {devices,active}=useStateBus()
  const [shown,expand]=useState(false)
  return <article className={'panel devices'+(shown?' unfolded':'')}>
    {selected===undefined&&<div className="device-trigger">
      <IconBtn label={shown?'收起设备':'展开设备'} icon={shown?PanelLeftClose:PanelLeftOpen} size={17} aria-expanded={shown} onClick={()=>expand(!shown)}/>
      {shown&&<strong>输入设备</strong>}
    </div>}
    <PanelTitle icon={Network} count={active} extra={<IconBtn icon={Plus} label="添加虚拟设备" onClick={add} size={18}/>}>输入设备</PanelTitle>
    <div className="device-list">
      {['虚拟设备','窗口输入'].map((name,i)=><div key={name} className="device-section">
        <h3>{name}</h3>
        {devices.filter(d=>(d.type==='keys'||d.type==='mouse')===Boolean(i)).map(d=><DeviceRow d={d} key={d.id} chosen={selected===d.id} select={()=>select(d.id)}/>)}
      </div>)}
    </div>
  </article>
}

type MonitorProps={focus:number;select:(i:number)=>void;map:()=>void}
function KeyMonitor(props:MonitorProps){
  const {input,connected}=useInputBus()
  return <div className="controller-readout">
    <KeyHints {...props}/>
    <div className={'mouse-icon'+(connected('mouse')?'':' off')}>
    <svg viewBox="0 0 56 88" aria-label="鼠标按键">
      <path d="M2 27C2 12 13 2 28 2s26 10 26 25v33C54 75 43 86 28 86S2 75 2 60Z" className="shell"/>
      <path d="M2 31v-4C2 13 12 2 27.9 2v29Z" className={input.buttons&1?'held':''}/>
      <path d="M54 31v-4C54 13 44 2 28 2v29Z" className={input.buttons&2?'held':''}/>
      <rect x="24.5" y="12" width="7" height="14" rx="3.5" className={input.buttons&4||input.wheel?'held':'wheel'}/>
      <path d="M24 71h8" stroke="currentColor" strokeLinecap="round" strokeWidth="2"/>
    </svg>
    </div>
  </div>
}

function AxesReadout(){
  const {input,connected}=useInputBus(true)
  const toString=(x:number)=>(x>=0?'+':'')+x.toFixed(2)
  const enabled=connected('mouse')
  return <div className="mouse-position" aria-label="鼠标相对坐标">
    <span>X <b>{enabled?toString(input.x):'—'}</b></span>
    <span>Y <b>{enabled?toString(input.y):'—'}</b></span>
  </div>
}
function Monitor({open,...props}:MonitorProps&{open:()=>void}){
  const {prefs}=useStateBus()
  return <article className="panel monitor">
    <PanelTitle icon={Keyboard} extra={<IconBtn icon={ChevronRight} label="查看窗口输入" onClick={open}/>}>输入监视</PanelTitle>
    <KeyMonitor {...props}/>
    <button className="open-map" onClick={props.map} title="编辑按键与关节的对应关系" aria-label="配置键鼠映射">映射</button>
    <AxesReadout/>
    {prefs.hints&&<p className="monitor-note">监听当前窗口内的按键与鼠标</p>}
  </article>
}

function JointValue({index,value,replay}:{index:number;value:number;replay:boolean}){
  const [entry,edit]=useState<string|null>(null)
  const valid=entry!==null&&/^[+-]?(?:\d{1,2}(?:\.\d?)?|\.\d)$/.test(entry)&&Math.abs(Number(entry))<=90
  const commit=()=>{
    if(entry!==null&&valid){
      bus.setManual(index,Math.round(Number(entry)*10)/10)
      edit(null)
    }
  }
  const reading=<output aria-live="off">{value.toFixed(1)}<em>°</em></output>
  if(replay)return reading
  if(entry===null)return <button className="value-btn" aria-label={'精确输入 J'+index+' 角度'}
      title="单击输入角度，范围为正负 90 度" onClick={()=>edit(value.toFixed(1))}>{reading}</button>
  return <input type="text" className="degree-input" inputMode="decimal" maxLength={6} value={entry} aria-invalid={!valid}
    aria-label={'J'+index+' 目标角度'} title="按回车确认，Esc 取消。范围为正负 90 度"
    autoFocus onFocus={e=>e.currentTarget.select()} onChange={e=>edit(e.target.value.replace('。','.').replace('−','-'))}
    onBlur={()=>{if(valid)commit();else edit(null)}} onKeyDown={e=>{
      if(e.nativeEvent.isComposing)return
      if(e.key==='Escape'){e.preventDefault();edit(null)}
      if(e.key==='Enter'){
        e.preventDefault()
        if(valid)commit()
        else bus.toast('请输入 −90 至 90 度，最多一位小数',true)
      }
    }}/>
}

export function JointMonitor({focus=-1,inspect,pin,select,angles,loads,showLoad,clip,index,seek}:{loads:boolean;showLoad:(v:boolean)=>void;clip?:Frame[];index?:number;seek?:(t:number)=>void;focus?:number;inspect?:(i:number)=>void;pin?:number;select?:(i:number)=>void;angles?:number[]}){
  const [view,open]=useState<View|null>(null)
  // 分析弹窗持有打开时的快照，避免每 100 ms 重绘固定的峰值表。
  const {last,manual,overrides}=useLive(!angles&&!view)
  useStateBus()
  const [detail,setDetail]=useState(1)
  const v=angles||last.v
  const frames=clip||bus.samples
  const current=index??frames.length-1
  const study=bus.loadStudy
  const row=loads?(!clip&&last!==frames[current]?study.row([last],0):study.row(frames,current)):null
  const inspectLoad=(i:number)=>{setDetail(i);open('detail')}
  return <article className={'panel joints'+(loads?' load-mode':'')}>
    <PanelTitle icon={SlidersHorizontal} extra={loads?
      <div className="load-actions">{!angles&&overrides>0&&<IconBtn label="恢复全部跟随" icon={RotateCcw} size={14} onClick={bus.follow}/>}
        <button className="load-open" onClick={()=>inspectLoad(pin!=null&&pin>=0?pin:detail)}>负载分析<ChevronRight size={14}/></button></div>:
      angles?<span className="tag-neutral">回放</span>:overrides?
      <button className="text-btn follow" onClick={bus.follow}><RotateCcw size={13}/>恢复跟随</button>:
      <span className="tag-live"><span className="dot live"/>自动跟随</span>}>
      <LoadTabs loads={loads} set={showLoad}/>
    </PanelTitle>
    <div className="joint-stack">
    {joints.map((name,i)=>{
      const reading=Number(v[i].toFixed(1))
      const p=Math.round((clamp(reading,-90,90)+90)*1000/180)/10,locked=manual[i]!==null&&!angles
      return <div key={name} className={'joint'+(focus===i?' focus':'')+(locked?' manual':'')} style={tint(palette[i])}
          onPointerEnter={()=>inspect?.(i)} onPointerLeave={()=>inspect?.(-1)}>
        <div className="joint-label">
          <button className="joint-name" title={(angles?'定位 ':'检查 ')+name+(angles?'':' · 输入与波形')} onClick={()=>select?.(pin===i?-1:i)} aria-pressed={pin===i}>
            <b>J{i}</b>{!loads&&<span>{name}</span>}
          </button>
          {row&&<LoadValue row={row} i={i} onClick={()=>inspectLoad(i)}/>}
          {locked&&!loads&&<button className="return-one"  onClick={()=>bus.setManual(i,null)} title={'恢复 J'+i+' 跟随'} aria-label={'恢复 J'+i+' 跟随'}><RotateCcw size={11}/>手动</button>}
          {!loads&&!locked&&!angles&&isLocal(bus.routes[i])&&<SourceBadge i={i}/>}
          <JointValue index={i} value={v[i]} replay={!!angles}/>
        </div>
        <div className="rail">
          <div className="scale-ticks"/>
          <div className="line"><span style={{left:Math.min(50,p)+'%',width:Math.abs(p-50).toFixed(1)+'%'}}/><b style={{left:p+'%'}}/></div>
          {!angles&&<input type="range" aria-label={'J'+i+' '+name} title={'调整 '+name+'，双击恢复'} value={reading} min="-90" max="90" step="0.1"
            onChange={e=>bus.setManual(i,Number(e.target.value))}
            onDoubleClick={()=>bus.setManual(i,null)} onFocus={()=>inspect?.(i)} onBlur={()=>inspect?.(-1)}/>}
        </div>
      </div>
    })}
    </div>
    {row?<LoadFoot row={row} grams={study.rig.tool.grams} open={open}/>:<div className="limits" aria-label="预览范围"><span>−90°</span>
        <button className="payload-link" aria-label="末端装配与质量" onClick={()=>{if(!supported()){bus.toast('当前浏览器无法加载离线计算模块',true);return}showLoad(true);open('model')}}>
          {study.settings.tool.enabled?'发射机构 5.0':'末端外载'} · {study.rig.tool.grams?(study.rig.tool.grams/1000).toFixed(3)+' kg':'空载'}<ChevronRight size={12}/>
        </button><span>+90°</span></div>}
    {view&&row&&<LoadDialog start={view} axis={detail} row={row} study={study} close={()=>open(null)}
      seek={seek} clip={clip} select={setDetail}/>}
  </article>
}

function EventLog(){
  const {entries,prefs}=useStateBus()
  const marks={ok:CheckCircle2,info:Info,warn:CircleAlert,record:CircleDot}
  return <article className="panel events">
    <PanelTitle icon={ClipboardList} extra={<IconBtn label="清空事件" icon={Trash2} size={15} disabled={!entries.length} onClick={()=>{bus.entries=[];bus.update()}}/>}>事件日志</PanelTitle>
    <div className="event-list" aria-live="polite">
      <AnimatePresence initial={false}>
      {entries.map(e=>{
        const Mark=marks[e.kind]
        return <motion.div key={e.id} className={'event '+e.kind} initial={prefs.reduce?false:{opacity:0,y:-3}} animate={{opacity:1,y:0}} exit={{opacity:0}} transition={{duration:prefs.reduce?0:.14}}>
          <time>{e.time}</time><Mark size={14}/><span title={e.msg}>{e.msg}</span>
        </motion.div>
      })}
      </AnimatePresence>
      {!entries.length&&<div className="blank"><Check size={16}/>暂无新事件</div>}
    </div>
  </article>
}

export function Workbench({open,add,map}:{open:(id:string)=>void;add:()=>void;map:()=>void}){
  const [loads,showLoad]=useState(false)
  const {chosen,fixed,fix,focus,activity,select,inspect,pick}=useInspection()
  const editRoute=()=>{
    map()
    requestAnimationFrame(()=>{
      const field=document.querySelector<HTMLSelectElement>('.mapping select[aria-label="J'+chosen+' 输入设备"]')
      field?.focus({preventScroll:true})
      field?.scrollIntoView({block:'nearest',inline:'nearest'})
    })
  }
  return <WorkspaceGrid inspecting={chosen>=0}>
    <DeviceList select={open} add={add}/>
    <Viewer loads={loads} selected={focus} activity={activity} pick={pick}/>
    <JointMonitor loads={loads} showLoad={showLoad} inspect={inspect} focus={focus} pin={chosen} select={select}/>
    <Monitor open={()=>open('keys')} focus={focus} select={select} map={map}/>
    <Chart loads={loads} focus={focus} inspect={inspect}/>
    {chosen<0?<EventLog/>:<JointInspector joint={chosen} fixed={fixed} fix={fix} close={()=>select(-1)} map={editRoute}/>}
  </WorkspaceGrid>
}

export function DeviceMeter({values,labels}:{values:number[];labels:string[]}){
  return <div className="meter-group">{labels.map((label,i)=><div key={label} className="meter-row" style={tint(palette[i])}>
    <span><Activity size={14}/>{label}</span><div className="meter-line"><div style={{width:clamp(((values[i]??0)+45)/90*100,0,100)+'%'}}/></div>
    <output>{values[i]===undefined?'—':values[i].toFixed(2)+'°'}</output>
  </div>)}</div>
}
