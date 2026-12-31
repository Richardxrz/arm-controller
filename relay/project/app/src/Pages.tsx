import {version} from './version.ts'
import {encodeRecording} from './project.ts'
import {isDesktop,saveRecording} from './bridge.ts'
import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {motion} from 'motion/react'
import {Activity,ArrowRight,Check,Clock3,Database,Download,FileDigit,Focus,HardDrive,History,Monitor,MousePointer2,Network,Plus,RotateCcw,Settings2,Trash2,Upload,X} from 'lucide-react'
import {bus,useLive,useStateBus,useStatusBus} from './engine.ts'
import {defaults,fmt,joints,mapped,palette,type Route} from './signal.ts'
import {useReplay} from './replay/useReplay.ts'
import {ClipDetails} from './replay/ClipDetails.tsx'
import {CooperationLaunch} from './coop/Launch.tsx'
import {ReplayTransport} from './replay/Transport.tsx'
import {DeviceList,JointMonitor} from './Workbench.tsx'
import {Glyph,IconBtn,PanelTitle,Picker,Switch,tint} from './ui.tsx'
import {Chart} from './Chart.tsx'
import {SourceControl} from './Controls.tsx'
import {Profiles,MissingInput,HelpLine,useMapping} from './MappingProfiles.tsx'
import {ReviewButton,RouteReview,RouteTitle,useRouteWorkspace} from './RouteWorkspace.tsx'
import {RouteGraph} from './RouteGraph.tsx'
import {deviceFor} from './MappingStore.ts'
import {isLocal} from './bindings.ts'
import {Viewer} from './Viewer.tsx'
import {ClipPreview,QuickLook,useQuickLook} from './QuickLook.tsx'
import {DeviceDiagnostics} from './DeviceDiagnostics.tsx'

import {Gamepad2} from 'lucide-react'

type DeviceProps={inputs:()=>void;id:string;select:(s:string)=>void;add:()=>void;map:()=>void}
export function Devices({id,select,add,map,inputs}:DeviceProps){
  const {devices,toggleDevice,remove}=useStateBus()
  const d=devices.find(row=>row.id===id)||devices[0]
  const local=d.type==='keys'||d.type==='mouse'
  const [confirm,ask]=useState(false)
  useLayoutEffect(()=>{ask(false)},[id])
  const sub=local?'窗口输入':d.type==='node'?'虚拟节点':'模拟信号'
  return <main className="device-page side-layout">
    <DeviceList select={x=>{ask(false);select(x)}} selected={d.id} add={add}/>
    <section className="detail">
      <article className="panel summary">
        <Glyph type={d.type}/>
        <div><h1>{d.name}</h1><p>{sub} <span>·</span> {d.info}</p></div>
        <div className="actions">
          <button className="secondary open-inputs" onClick={inputs} title="观察手柄、自定义控制器或导入数据日志"><Gamepad2 size={16}/>输入观察</button>
          {d.type==='node'&&<button className="danger" onClick={()=>{if(!confirm){ask(true);return}remove(d.id);select('pad');ask(false)}}>{confirm?'确认移除并重置关联映射':'移除节点'}</button>}
          <span className="muted-text">{d.active?'已启用':'已停用'}</span><Switch label={'启用 '+d.name} checked={d.active} change={()=>toggleDevice(d.id)}/>
        </div>
      </article>
      <DeviceDiagnostics key={d.id} device={d} map={map} inputs={inputs}/>
    </section>
  </main>
}

function MappedValue({i,routes}:{i:number;routes:Route[]}){
  const {sources}=useLive()
  return <output>{mapped(routes,sources,[])[i].toFixed(1)}°{routes[i].rate&&isLocal(routes[i])?'/s':''}</output>
}

export function Mapping({done}:{done:()=>void}){
  const {devices}=useStateBus()
  const editor=useMapping(devices)
  const view=useRouteWorkspace(editor,done)
  const {draft,edit,issues,changed,missing,options,replace,update}=editor
  return <main className="mapping detail">
    <div className="page-title">
      <RouteTitle view={view}/>
      <div className="actions">
        <button className="secondary" onClick={()=>edit(defaults())}><RotateCcw size={15}/>恢复默认</button>
        <ReviewButton view={view}/>
        <button className="primary" disabled={missing} onClick={view.request}><Check size={16}/>应用映射</button>
      </div>
    </div>
    <Profiles editor={editor}/>
    {view.graph!==null?<RouteGraph view={view}/>:<article className="panel map-panel">
      <div className="map-row map-cols"><span>输入设备</span><span>输入通道</span><span>增益</span><span>反向</span><span/><span>目标关节</span><span>实时预览</span></div>
      {draft.map((r,i)=>{
        const d=deviceFor(r,devices)
        const issue=issues.find(x=>x.axes.includes(i))
        return <div className="map-row" style={tint(palette[i])} key={i} data-axis={i} data-changed={changed[i]} data-issue={issue?.kind}>
          <Picker label={'J'+i+' 输入设备'} values={d?options:[['','失效 · '+r.node?.name],...options]} value={d?.id??''} change={id=>replace(i,id)}/>
          {d?<SourceControl i={i} d={d} r={r} change={p=>update(i,p)}/>:<MissingInput i={i} row={r}/>}
          <Picker label={'J'+i+' 增益'} values={['0.25','0.5','0.75','1','1.25','1.5','2'].map(s=>[s,s+' ×'])} value={String(r.gain)} change={s=>update(i,{gain:Number(s)})}/>
          <Switch label={'J'+i+' 反向'} checked={r.flip} change={()=>update(i,{flip:!r.flip})}/>
          <ArrowRight size={16}/>
          <button className="joint-name route-jump" aria-label={'在连接图查看 J'+i} onClick={()=>view.open(i)}
            data-manual={view.map.lanes[i].manual!==null} title={issue?.text||'在连接图查看 J'+i}><b>J{i}</b>{joints[i]}</button>
          {d?.active?<MappedValue i={i} routes={draft}/>:<output>{d?'已停用':'待重选'}</output>}
        </div>
      })}
    </article>}
    {(view.graph===null||issues.length>0)&&<HelpLine editor={editor} locate={view.locate}/>}
    {view.review&&<RouteReview view={view}/>}
  </main>
}

function ClipHint(){
  const {record,elapsed}=useLive(!!bus.record)
  return <p className="clip-note">{record?'录制中 '+fmt(elapsed)+' · 停止后可回放':'片段含中断、名称和已有说明。CSV 仅含时间和角度。'}</p>
}

export function Playback(){
  const {captures,mostRecent}=useStateBus()
  const look=useQuickLook(captures)
  const file=useRef<HTMLInputElement>(null)
  const [id,setId]=useState(mostRecent)
  const [focus,select]=useState(-1)
  const [ask,confirm]=useState(false)
  const clip=captures.find(c=>c.id===id)||captures[captures.length-1]
  const [inspected,inspect]=useState<number|null>(null)
  const timeline=useReplay(clip.frames,!!look.active||inspected===clip.id)
  const [loads,showLoad]=useState(false)
  const {index,seek}=timeline
  const v=clip.frames[index].v
  const change=(id:number)=>{
    setId(id);timeline.reset();confirm(false)
  }
  const exportClip=()=>{
    try{
      saveRecording(encodeRecording(clip))
      if(!isDesktop)bus.toast('已请求下载完整片段 · .relayclip')
    }catch{bus.toast('无法导出片段，请检查内容和文件大小',true)}
  }
  const newest=useRef(mostRecent)
  useLayoutEffect(()=>{
    if(newest.current!==mostRecent){newest.current=mostRecent;change(mostRecent)}
    else{timeline.pause();confirm(false);select(-1)}
  },[mostRecent])
  return <main className="replay">
    <article className="panel library">
      <PanelTitle icon={History} count={captures.length}>录制片段</PanelTitle>
      <div className="clips" data-ql-list="">
      {captures.map(c=><div className="ql-row" key={c.id}>
        <button {...look.keys(c)} data-clip={c.id} className={'clip'+(clip.id===c.id?' chosen':'')} onClick={()=>change(c.id)}>
          <FileDigit size={17}/><div><strong>{c.name}</strong><small>{c.date} · {fmt(c.frames.at(-1)!.t)}</small></div>
        </button>
        {look.eye(c)}
      </div>)}
      </div>
      <ClipHint/>
      <div className="replay-links">
        <CooperationLaunch pause={timeline.pause}/>
        <button className="trace-launch" aria-label="完整片段" onClick={()=>{timeline.pause();inspect(clip.id)}}><History size={14}/>完整片段<ArrowRight size={13}/></button>
      </div>
      <input hidden ref={file} type="file" accept=".relayclip,.csv,text/csv" aria-label="选择录制文件" onChange={e=>{const f=e.target.files?.[0];if(f)void bus.importClip(f);e.target.value=''}}/>
      <button className="secondary load" title="导入 .relayclip 或七列 CSV" onClick={()=>file.current?.click()}><Upload size={15}/>导入 CSV / 片段</button>
      <div className="clip-exports" role="group" aria-label="导出所选片段">
        <button className="secondary" data-cmd="download-clip" aria-label="直接导出完整片段" title="完整片段 · 含原始时间、中断点和已有配置历史" onClick={exportClip}>
          <Download size={14}/>导出片段</button>
        <button className="secondary" data-cmd="download-csv" title="七列 CSV · 仅时间和角度" onClick={()=>bus.export(clip.frames)}>导出 CSV</button>
      </div>
      {clip.id!==0&&<button className="remove" onClick={()=>{
        if(!ask){confirm(true);return}
        bus.captures=bus.captures.filter(c=>c.id!==clip.id);bus.mostRecent=bus.captures[0].id
        change(bus.mostRecent);bus.projectChanged();bus.log('已删除录制片段','warn')
      }}><Trash2 size={14}/>{ask?'确认删除此片段':'删除片段'}</button>}
    </article>
    <Viewer loads={loads} angles={v} selected={focus} pick={select}/>
    <JointMonitor loads={loads} showLoad={showLoad} clip={clip.frames} index={index} seek={timeline.seekTo} angles={v} focus={focus} pin={focus} select={select}/>
    {inspected===clip.id&&<ClipDetails clip={clip} index={index} jump={timeline.jump} close={()=>inspect(null)}/>}
    <ReplayTransport r={timeline} name={clip.name} focus={focus} select={select}/>
    <Chart loads={loads} clip={clip.frames} time={seek} focus={focus} inspect={select}/>
    {look.active&&<QuickLook {...look.controls} name={look.active.name} info={look.active.frames.length.toLocaleString('zh-CN')+' 帧'}>
      <ClipPreview frames={look.active.frames}/>
    </QuickLook>}
  </main>
}

function ReceptionInfo(){
  const {backend,rate,reception}=useStatusBus()
  const {samples,batch,missing,repeat,invalid,badBatch,broken,p95,times}=reception.snapshot()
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
      ['最近一批',batch+' 帧'],['时间戳跳过',missing+' 帧'],['重复或倒序',repeat+' 帧'],
      ['格式异常',invalid+' 帧 · '+badBatch+' 批'],['中断次数',broken+' 次']
    ].map(([title,v])=><div key={title}><dt>{title}</dt><dd>{v}</dd></div>)}</dl>
    <p>仅统计 100 Hz 模拟流。异常批次、坏帧和重复倒序帧会被跳过。时间中断在录制中标记，批次到达间隔受窗口状态影响。</p>
    <p className="caption"><Clock3 size={13}/> {backend} · 每秒更新</p>
  </div>
}
export type DialogId='health'|'add'|'prefs'|'mode'|null
export function Dialog({mode,close:requestClose,added,versions}:{mode:Exclude<DialogId,null>;close:()=>void;added:(s:string)=>void;versions:()=>void}){
  const {prefs,setting,devices,backend}=useStateBus()
  const number=devices.filter(d=>d.type==='node').length+1
  const [name,set]=useState('虚拟节点 '+number)
  const invalidName=/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name)
  const same=devices.some(d=>d.name===name.trim())
  const ref=useRef<HTMLDialogElement>(null)
  const close=()=>{ref.current?.close();requestClose()}
  useEffect(()=>{
    const el=ref.current!
    el.showModal()
    return()=>el.close()
  },[])
  const items:[keyof typeof prefs,string,string][]=[
    ['dark','深色外观','在明亮工作区与深色工作区之间切换'],
    ['sky','主题背景','浅色可选素灰、柔光或风景，深色可隐藏背景图案'],
    ['grid','地面网格','在三维视图中显示参考平面'],
    ['marks','关节标注','悬停或点击时标记关节位置'],
    ['coords','末端坐标','显示模型中 J5 原点的位置，单位为毫米'],
    ['hints','操作提示','显示视图提示和曲线读数'],
    ['reduce','减少动效','简化界面切换和视角惯性']
  ]
  return <motion.dialog ref={ref} className="modal" onCancel={e=>{e.preventDefault();close()}} aria-labelledby="dialog-title"
    onClick={e=>{if(e.target===ref.current)close()}} initial={bus.reduced?false:{opacity:0,scale:.99}} animate={{opacity:1,scale:1}} exit={{opacity:0}} transition={{duration:bus.reduced?0:.14}}>
    <div className="modal-in">
      <header><h2 id="dialog-title">{mode==='add'?<><Plus size={18}/>添加虚拟设备</>:mode==='health'?<><Activity size={18}/>采样诊断</>:mode==='mode'?<><Focus size={18}/>模拟环境</>:<><Settings2 size={18}/>工作台设置</>}</h2><IconBtn label="关闭" icon={X} onClick={close}/></header>
      {mode==='add'?<form onSubmit={e=>{e.preventDefault();if(!name.trim()||invalidName||same||number>12)return;const id=bus.add(name.trim());added(id);close()}}>
        <div className="device-box"><Glyph type="node"/><div><strong>双通道模拟节点</strong><p>两路连续信号，可分别映射到关节。</p></div></div>
        <label>设备名称<input maxLength={16} value={name} onChange={e=>set(e.target.value)} required autoFocus onFocus={e=>e.target.select()}/></label>
        {invalidName&&<p className="field-error">请移除名称中的控制字符或方向标记。</p>}
        {same&&<p className="field-error">已存在同名设备</p>}
        {number>12&&<p className="field-error">已达 12 个节点，请先移除一个节点。</p>}
        <div className="actions"><button type="button" className="secondary" onClick={close}>取消</button><button type="submit" className="primary" disabled={!name.trim()||invalidName||same||number>12}>添加设备</button></div>
      </form>:mode==='health'?<ReceptionInfo/>:mode==='prefs'?<>
        {items.map(([key,label,note])=><div className="setting-row" key={key}><div><strong>{label}</strong><p>{note}</p></div><Switch label={label} checked={prefs[key]} change={()=>setting(key)}/></div>)}
        <p className="caption update-entry">Relay {version} · {backend}
          <button type="button" data-cmd="settings-versions" aria-haspopup="dialog" onClick={()=>{close();versions()}}>版本与更新</button>
        </p>
      </>:<>
        <p className="intro">这是一份离线交互原型，所有机械臂动作仅显示在屏幕内。</p>
        {[
          [Network,'设备接入','控制器、STM32 和 ESP32 均使用模拟数据。'],
          [MousePointer2,'键鼠输入','仅处理窗口内指定按键与鼠标状态。'],
          [Database,'数据录制','只记录六轴角度，单段最多 120 秒，共 12 段。'],
          [HardDrive,'保存方式','在「项目与存档」中导出文件，或从本机存档恢复。']
        ].map(([Icon,title,note])=>{const Symbol=Icon as typeof Monitor;return <div className="info-line" key={String(title)}><Symbol size={17}/><div><strong>{String(title)}</strong><p>{String(note)}</p></div></div>})}
        <p className="caption"><Clock3 size={13}/> 100 Hz 目标采样率 · {backend}</p>
      </>}
    </div>
  </motion.dialog>
}
