import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {motion} from 'motion/react'
import {Activity,ArrowRight,Check,ChevronRight,Clock3,Database,Download,FileDigit,Focus,HardDrive,History,Info,Monitor,MousePointer2,Network,Pause,Play,Plus,RotateCcw,Settings2,SlidersHorizontal,Trash2,Upload,Workflow,X} from 'lucide-react'
import {bus,useLive,useStateBus} from './engine.ts'
import {channels,clamp,defaults,fmt,findFrame,joints,mapped,palette,type Route} from './signal.ts'
import {DeviceList,DeviceMeter,JointMonitor} from './Workbench.tsx'
import {Glyph,IconBtn,PanelTitle,Picker,Switch,tint} from './ui.tsx'
import {Chart} from './Chart.tsx'
import {Profiles,SourceControl,HelpLine} from './Controls.tsx'
import {label,isLocal} from './bindings.ts'
import {Viewer} from './Viewer.tsx'

type DeviceProps={id:string;select:(s:string)=>void;add:()=>void;map:()=>void}
export function Devices({id,select,add,map}:DeviceProps){
  const {devices,routes,sources,toggleDevice,remove}=useLive()
  const d=devices.find(row=>row.id===id)||devices[0]
  const local=d.type==='keys'||d.type==='mouse'
  const labels=channels(d)
  const assigned=routes.map((r,i)=>({r,i})).filter(({r})=>r.source.startsWith(d.id+'.'))
  const [confirm,ask]=useState(false)
  useLayoutEffect(()=>{ask(false)},[id])
  const sub=local?'窗口输入':'模拟信号'
  return <main className="device-page side-layout">
    <DeviceList select={x=>{ask(false);select(x)}} selected={d.id} add={add}/>
    <section className="detail">
      <article className="panel summary">
        <Glyph type={d.type}/>
        <div><h1>{d.name}</h1><p>{sub} <span>·</span> {d.info}</p></div>
        <div className="actions">
          {d.type==='node'&&<button className="danger" onClick={()=>{if(!confirm){ask(true);return}remove(d.id);select('pad');ask(false)}}>{confirm?'确认移除并重置关联映射':'移除节点'}</button>}
          <span className="muted-text">{d.active?'已启用':'已停用'}</span><Switch label={'启用 '+d.name} checked={d.active} change={()=>toggleDevice(d.id)}/>
        </div>
      </article>
      <div className="device-detail">
        <article className="panel">
          <PanelTitle icon={SlidersHorizontal} count={labels.length}>输入通道</PanelTitle>
          <div className="subnote">{d.type==='keys'?'到输入映射中录入按键。下方显示常用键组的原始输入。':d.type==='mouse'?'移动鼠标，按下左、中、右键或滚动滚轮。':'以下是虚拟设备生成的信号，按映射角度显示。'}</div>
          <DeviceMeter values={labels.map((_,i)=>sources[d.id+'.'+i]).filter((_,i)=>d.id!=='keys'||i!==4)} labels={labels.filter((_,i)=>d.id!=='keys'||i!==4)}/>
        </article>
        <article className="panel link-list">
          <PanelTitle icon={Workflow} count={assigned.length}>关联关节</PanelTitle>
          <div className="links">
            {assigned.map(({r,i})=><div className="link-line" key={i} style={tint(palette[i])}><span>{label(r)||labels[Number(r.source.split('.')[1])]}</span><ArrowRight size={15}/><b>J{i}</b><span>{joints[i]}</span></div>)}
            {!assigned.length&&<p className="blank">还没有关联关节</p>}
          </div>
          <button className="secondary" onClick={map}>编辑输入映射<ChevronRight size={15}/></button>
        </article>
      </div>
      <div className="notice-line"><Info size={16}/>{!d.active?'停用后，关联关节回到预览基准角。已接管的手动角度保留。':local?'只读取当前窗口内的指定输入，不保存键盘文本。':'虚拟设备只用于本地演示，不访问物理接口。'}</div>
    </section>
  </main>
}

function MappedValue({i,routes}:{i:number;routes:Route[]}){
  const {sources}=useLive()
  return <output>{mapped(routes,sources,[])[i].toFixed(1)}°{routes[i].rate&&isLocal(routes[i])?'/s':''}</output>
}

export function Mapping({done}:{done:()=>void}){
  const {devices}=useStateBus()
  const [draft,edit]=useState(()=>bus.routes.map(r=>({...r})))
  useLayoutEffect(()=>{
    edit(current=>current.map((r,i)=>bus.devices.some(d=>r.source.startsWith(d.id+'.'))?r:{...bus.routes[i]}))
  },[])
  const update=(i:number,p:Partial<Route>)=>edit(draft.map((r,k)=>i===k?{...r,...p}:r))
  const options:[string,string][]=devices.map(d=>[d.id,d.name+(d.active?'':'（停用）')])
  return <main className="mapping detail">
    <div className="page-title">
      <div><h1>输入映射</h1><p>为每个关节选择信号源，实时预览角度。</p></div>
      <div className="actions">
        <button className="secondary" onClick={()=>edit(defaults())}><RotateCcw size={15}/>恢复默认</button>
        <button className="primary" onClick={()=>{bus.apply(draft);done()}}><Check size={16}/>应用映射</button>
      </div>
    </div>
    <Profiles routes={draft} edit={edit}/>
    <article className="panel map-panel">
      <div className="map-row map-cols"><span>输入设备</span><span>输入通道</span><span>增益</span><span>反向</span><span/><span>目标关节</span><span>实时预览</span></div>
      {draft.map((r,i)=>{
        const [id]=r.source.split('.')
        const d=devices.find(d=>d.id===id)??devices[0]
        return <div className="map-row" style={tint(palette[i])} key={i}>
          <Picker label={'J'+i+' 输入设备'} values={options} value={id} change={d=>update(i,{source:d+'.0',rate:false})}/>
          <SourceControl i={i} d={d} r={r} change={p=>update(i,p)}/>
          <Picker label={'J'+i+' 增益'} values={['0.25','0.5','0.75','1','1.25','1.5','2'].map(s=>[s,s+' ×'])} value={String(r.gain)} change={s=>update(i,{gain:Number(s)})}/>
          <Switch label={'J'+i+' 反向'} checked={r.flip} change={()=>update(i,{flip:!r.flip})}/>
          <ArrowRight size={16}/>
          <div className="joint-name"><b>J{i}</b>{joints[i]}</div>
          <MappedValue i={i} routes={draft}/>
        </div>
      })}
    </article>
    <HelpLine routes={draft}/>
  </main>
}

function ClipHint(){
  const {record,elapsed}=useLive(!!bus.record)
  return <p className="clip-note">{record?'录制中 '+fmt(elapsed)+' · 停止后可回放':'自录片段仅保留在本次会话。关闭前请导出 CSV。'}</p>
}

export function Playback(){
  const {captures,mostRecent}=useStateBus()
  const file=useRef<HTMLInputElement>(null)
  const [id,setId]=useState(mostRecent)
  const [seek,go]=useState(0)
  const [playing,play]=useState(false)
  const [speed,setSpeed]=useState(1)
  const [focus,select]=useState(-1)
  const [ask,confirm]=useState(false)
  const clip=captures.find(c=>c.id===id)||captures[captures.length-1]
  const end=clip.frames.at(-1)!.t
  const [loads,showLoad]=useState(false)
  const index=findFrame(clip.frames,seek)
  const v=clip.frames[index].v
  const change=(id:number)=>{
    setId(id);go(0);play(false);confirm(false)
  }
  const newest=useRef(mostRecent)
  useLayoutEffect(()=>{
    if(newest.current!==mostRecent){newest.current=mostRecent;change(mostRecent)}
    else{play(false);confirm(false);select(-1)}
  },[mostRecent])
  useEffect(()=>{
    if(!playing)return
    let prev=performance.now(),job=0
    const move=(now:number)=>{
      job=requestAnimationFrame(move)
      if(now-prev<23)return
      const elapsed=(now-prev)/1000
      prev=now
      go(t=>Math.min(end,t+elapsed*speed))
    }
    job=requestAnimationFrame(move)
    return()=>cancelAnimationFrame(job)
  },[playing,speed,end])
  useEffect(()=>{if(seek>=end)play(false)},[seek,end])
  const toggle=()=>{if(seek>=end)go(0);play(!playing)}
  return <main className="replay">
    <article className="panel library">
      <PanelTitle icon={History} count={captures.length}>录制片段</PanelTitle>
      <div className="clips">
      {captures.map(c=><button key={c.id} className={'clip'+(clip.id===c.id?' chosen':'')} onClick={()=>change(c.id)}>
        <FileDigit size={17}/><div><strong>{c.name}</strong><small>{c.date} · {fmt(c.frames.at(-1)!.t)}</small></div>
      </button>)}
      </div>
      <ClipHint/>
      <input hidden ref={file} type="file" accept=".csv,text/csv" aria-label="选择录制文件" onChange={e=>{const f=e.target.files?.[0];if(f)void bus.importClip(f);e.target.value=''}}/>
      <button className="secondary load" onClick={()=>file.current?.click()}><Upload size={15}/>导入 CSV</button>
      <button className="secondary" onClick={()=>bus.export(clip.frames)}><Download size={15}/>导出 CSV</button>
      {clip.id!==0&&<button className="remove" onClick={()=>{
        if(!ask){confirm(true);return}
        bus.captures=bus.captures.filter(c=>c.id!==clip.id);bus.mostRecent=bus.captures[0].id
        change(bus.mostRecent);bus.log('已删除录制片段','warn')
      }}><Trash2 size={14}/>{ask?'确认删除此片段':'删除片段'}</button>}
    </article>
    <Viewer loads={loads} angles={v} selected={focus} pick={select}/>
    <JointMonitor loads={loads} showLoad={showLoad} clip={clip.frames} index={index} seek={t=>{play(false);go(t)}} angles={v} focus={focus} pin={focus} select={select}/>
    <div className="transport panel">
      <button className="play" aria-label={playing?'暂停回放':'播放片段'} onClick={toggle}>{playing?<Pause size={15} fill="currentColor"/>:<Play size={15} fill="currentColor"/>}</button>
      <span>{fmt(seek)} <i>/</i> {fmt(end)}</span>
      <span className="transport-indicator">{playing?'播放中':seek>=end?'已结束':'已暂停'}</span>
      <input aria-label="回放进度" type="range" min={0} max={end} step=".01" value={seek} onChange={e=>go(clamp(+e.target.value,0,end))}/>
      <Picker label="回放速度" value={String(speed)} values={['0.25','0.5','1','1.5','2'].map(s=>[s,s+' ×'])} change={s=>setSpeed(Number(s))}/>
    </div>
    <Chart loads={loads} clip={clip.frames} time={seek} focus={focus} inspect={select}/>
  </main>
}

function ReceptionInfo(){
  const {backend,rate,reception}=useStateBus()
  const {samples,batch,missing,repeat,p95,times}=reception.snapshot()
  const ymax=Math.max(60,Math.ceil(Math.max(...times,0)/20)*20)
  const graph=times.map((v,i)=>((240-times.length+i)*360/239).toFixed(1)+','+(67-64*v/ymax).toFixed(1)).join(' ')
  return <div className="health">
    <div className="arrival">
      <div><span>收样速率</span><strong>{rate||'—'} <small>Hz</small></strong></div>
      <div><span>到达间隔 P95</span><strong>{p95===null?'—':p95.toFixed(1)} <small>ms</small></strong></div>
    </div>
    <div className="gap-trend">
      <div><span>最近 {times.length} 个批次间隔</span><span>{ymax} ms</span></div>
      <svg viewBox="0 0 360 70" preserveAspectRatio="none" role="img" aria-label="按时间从左到右的批次间隔趋势">
        <path d="M0 3h360 M0 35h360 M0 67h360" fill="none" stroke="var(--edge)" strokeWidth="1" strokeDasharray="3 3"/>
        <polyline fill="none" points={graph} stroke="var(--accent)" strokeWidth="1.35" strokeLinejoin="round"/>
      </svg>
    </div>
    <dl>{[
      ['本次收到的样本',samples.toLocaleString('zh-CN')+' 帧'],
      ['最近一批',batch+' 帧'],['时间戳跳过',missing+' 帧'],['重复或倒序',repeat+' 帧']
    ].map(([title,v])=><div key={title}><dt>{title}</dt><dd>{v}</dd></div>)}</dl>
    <p>统计本次模拟会话。到达间隔取自页面收样时刻，受调度和窗口状态影响。时间戳按 100 Hz 检查连续性。</p>
    <p className="caption"><Clock3 size={13}/> {backend} · 每秒更新</p>
  </div>
}
export type DialogId='health'|'add'|'prefs'|'mode'|null
export function Dialog({mode,close,added}:{mode:Exclude<DialogId,null>;close:()=>void;added:(s:string)=>void}){
  const {prefs,setting,devices,backend}=useStateBus()
  const number=devices.filter(d=>d.type==='node').length+1
  const [name,set]=useState('虚拟节点 '+number)
  const same=devices.some(d=>d.name===name.trim())
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const el=ref.current!
    el.showModal()
    return()=>el.close()
  },[])
  const items:[keyof typeof prefs,string,string][]=[
    ['dark','深色外观','在明亮工作区与深色工作区之间切换'],
    ['sky','樱花渐变','显示粉紫色天空与远景'],
    ['grid','地面网格','在三维视图中显示参考平面'],
    ['marks','关节标注','悬停或点击时标记关节位置'],
    ['coords','末端坐标','显示模型中 J5 原点的位置，单位为毫米'],
    ['hints','操作提示','显示视图提示和曲线读数'],
    ['reduce','减少动效','简化界面切换和视角惯性']
  ]
  return <motion.dialog ref={ref} className="modal" onCancel={e=>{e.preventDefault();close()}} aria-labelledby="dialog-title"
    onClick={e=>{if(e.target===ref.current)close()}} initial={bus.reduced?false:{opacity:0,scale:.99}} animate={{opacity:1,scale:1}} exit={{opacity:0}} transition={{duration:.14}}>
    <div className="modal-in">
      <header><h2 id="dialog-title">{mode==='add'?<><Plus size={18}/>添加虚拟设备</>:mode==='health'?<><Activity size={18}/>采样诊断</>:mode==='mode'?<><Focus size={18}/>模拟环境</>:<><Settings2 size={18}/>工作台设置</>}</h2><IconBtn label="关闭" icon={X} onClick={close}/></header>
      {mode==='add'?<form onSubmit={e=>{e.preventDefault();if(!name.trim()||same||number>12)return;const id=bus.add(name.trim());added(id);close()}}>
        <div className="device-box"><Glyph type="node"/><div><strong>双通道模拟节点</strong><p>两路连续信号，可分别映射到关节。</p></div></div>
        <label>设备名称<input maxLength={16} value={name} onChange={e=>set(e.target.value)} required autoFocus onFocus={e=>e.target.select()}/></label>
        {same&&<p className="field-error">已存在同名设备</p>}
        {number>12&&<p className="field-error">已达 12 个节点，请先移除一个节点。</p>}
        <div className="actions"><button type="button" className="secondary" onClick={close}>取消</button><button type="submit" className="primary" disabled={!name.trim()||same||number>12}>添加设备</button></div>
      </form>:mode==='health'?<ReceptionInfo/>:mode==='prefs'?<>
        {items.map(([key,label,note])=><div className="setting-row" key={key}><div><strong>{label}</strong><p>{note}</p></div><Switch label={label} checked={prefs[key]} change={()=>setting(key)}/></div>)}
        <p className="caption">Relay 0.14.0 · {backend}</p>
      </>:<>
        <p className="intro">这是一份离线交互原型，所有机械臂动作仅显示在屏幕内。</p>
        {[
          [Network,'设备接入','控制器、STM32 和 ESP32 均使用模拟数据。'],
          [MousePointer2,'键鼠输入','仅处理窗口内指定按键与鼠标状态。'],
          [Database,'数据录制','只记录六轴角度，单段最多 120 秒，共 12 段。'],
          [HardDrive,'保存方式','录制与映射在关闭后清空，CSV 可导入或导出。']
        ].map(([Icon,title,note])=>{const Symbol=Icon as typeof Monitor;return <div className="info-line" key={String(title)}><Symbol size={17}/><div><strong>{String(title)}</strong><p>{String(note)}</p></div></div>})}
        <p className="caption"><Clock3 size={13}/> 100 Hz 目标采样率 · {backend}</p>
      </>}
    </div>
  </motion.dialog>
}
