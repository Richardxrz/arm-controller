import {CooperationLaunch} from '../coop/Launch.tsx'
import {memo,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react'
import {FileDown,FolderOpen,ShieldCheck,X} from 'lucide-react'
import {Sheet} from '../mac/Sheet.tsx'
import {IconBtn} from '../ui.tsx'
import {saveObservation} from '../bridge.ts'
import {sourceCapacity,sourcePoints,sourceShelf,type SavedSource} from './sourceShelf.ts'
import {SourceCapacity} from './SourcePin.tsx'
import {candidates} from './comparison.ts'
import {demoSources,type SourceSnapshot} from './sourceData.ts'
import {diagnosticSample} from './diagnosticSeries.ts'
import {DiagnosticChart} from './DiagnosticChart.tsx'
import {prepareExport,prepareImport} from './observationJob.ts'
import './diagnostics.css'

type Transfer={kind:'import';source:SourceSnapshot;bytes:number}|{kind:'export';source:SourceSnapshot;bytes:number;text:string}
const size=(n:number)=>n<1024?n+' B':(n/1024).toLocaleString('zh-CN',{maximumFractionDigits:1})+' KiB'
const kindNames={pad:'手柄',serial:'串口',log:'日志',text:'文本',simulation:'模拟',window:'窗口'}
const notice=(e:unknown)=>e instanceof Error?e.message:'读取失败，请检查文件并重试。'

function Preview({item,saved,capacity}:{item:Transfer;saved:readonly SavedSource[];capacity:ReturnType<typeof sourceCapacity>}){
  const {source:s,bytes}=item
  const incoming=item.kind==='import'
  return <section aria-label="快照预览" className="dg-preview">
    <ShieldCheck size={30}/>
    <h3>{incoming?'检查后加入设备中心':'检查后导出快照'}</h3>
    <p>{kindNames[s.kind]}{s.origin==='demo'?'示例':'记录'} · {s.channels.length} 个通道 · {sourcePoints(s).toLocaleString('zh-CN')} 个样本 · {size(bytes)}</p>
    {incoming&&<SourceCapacity saved={saved} capacity={capacity}/>}
    <ul>{s.channels.slice(0,6).map((ch,i)=><li key={i}>
      <span>通道 {i+1}</span><span>{ch.points.length.toLocaleString('zh-CN')} 个样本</span>
      <span>首个读数 {String(ch.points[0].value)}</span>
    </li>)}</ul>
    {s.channels.length>6&&<p>另有 {s.channels.length-6} 个通道，以上只预览前 6 个。</p>}
    <p>{incoming?'确认后仅在本页增加一份只读快照。工程和映射保持原样，刷新或切换工程会清空快照。':'文件省略原名、路径、备注和时钟原点，只保留常用单位。通道按原序编号，来源与到达时钟各自减去最早时刻。'}</p>
    <p className="dg-caution">读数、行号、序号和相对时序仍可能暴露来源特征，请仅与可信的合作者分享。</p>
  </section>
}

function DiagnosticsView({initial,close}:{initial?:string;close:()=>void}){
  const saved=useSyncExternalStore(sourceShelf.subscribe,sourceShelf.read)
  const [examples]=useState(()=>[...demoSources(),diagnosticSample()])
  const choices=useMemo(()=>candidates(saved,examples),[saved,examples])
  const [id,choose]=useState(()=>initial&&!initial.startsWith('live-')?initial:
    !initial&&saved[0]?'saved-'+saved[0].id:'demo-'+(examples.length-1))
  const selected=choices.find(row=>row.id===id)??choices[choices.length-1]
  const [track,pick]=useState(0)
  const channel=selected.channels[track]??selected.channels[0]
  const [item,stage]=useState<Transfer|null>(null)
  const capacity=sourceCapacity(saved,item?.kind==='import'?item.source:undefined)
  const [busy,work]=useState(false)
  const [error,warn]=useState('')
  const [message,inform]=useState(initial?.startsWith('live-')?'实时来源仍在变化，先用内置示例查看。要分析自己的数据，请先停止观察并加入设备中心。':'')
  const signal=useRef<AbortController|null>(null)
  const picker=useRef<HTMLInputElement>(null)
  const importButton=useRef<HTMLButtonElement>(null)
  const exportButton=useRef<HTMLButtonElement>(null)
  const focusBack=useRef<'import'|'export'|null>(null)
  const cancelButton=useRef<HTMLButtonElement>(null)
  const scroll=useRef<HTMLDivElement>(null)
  const transfer=busy||item!==null
  const abort=()=>{signal.current?.abort();signal.current=null}
  const cancel=()=>{
    abort()
    stage(null);work(false);warn('')
  }
  useLayoutEffect(()=>{
    const reset=()=>{abort();close()}
    window.addEventListener('relay:project-change',reset)
    window.addEventListener('pagehide',reset)
    return ()=>{
      abort()
      window.removeEventListener('relay:project-change',reset)
      window.removeEventListener('pagehide',reset)
    }
  },[close])
  useLayoutEffect(()=>{
    if(scroll.current)scroll.current.scrollTop=0
    if(transfer)cancelButton.current?.focus({preventScroll:true})
    else if(focusBack.current){
      const ref=focusBack.current==='import'?importButton:exportButton
      ref.current?.focus({preventScroll:true})
      focusBack.current=null
    }
  },[transfer])
  // 连续按 Escape 时，部分浏览器后续的原生 dialog cancel 事件无法取消。
  // 在预览层先处理按键，避免工作台仍以为一个已被浏览器关闭的窗口处于打开状态。
  useLayoutEffect(()=>{
    if(!transfer)return
    function handleEscape(e:KeyboardEvent){
      if(e.key!=='Escape'||e.isComposing||e.defaultPrevented)return
      if(e.target instanceof Element&&e.target.closest('[data-source-capacity][data-managing="true"]'))return
      e.preventDefault()
      e.stopPropagation()
      cancel()
    }
    document.addEventListener('keydown',handleEscape,true)
    return ()=>document.removeEventListener('keydown',handleEscape,true)
  },[transfer])
  function select(next:string){
    choose(next);pick(0);inform('');warn('')
  }
  async function prepare(file?:File){
    abort()
    const job=signal.current=new AbortController()
    work(true);stage(null);warn('');inform('')
    try{
      const source=selected.source
      if(file){
        const result=await prepareImport(file,job.signal)
        if(!job.signal.aborted)stage({kind:'import',source:result,bytes:file.size})
      }else{
        const text=await prepareExport(source,job.signal)
        if(!job.signal.aborted)stage({kind:'export',source,text,bytes:new TextEncoder().encode(text).length})
      }
    }catch(e){
      if(!job.signal.aborted)warn(notice(e))
    }finally{
      if(signal.current===job){work(false);signal.current=null}
    }
  }
  function confirm(){
    if(!item||(item.kind==='import'&&!capacity.canAdd))return
    try{
      if(item.kind==='import'){
        const index=sourceShelf.add(item.source)
        select('saved-'+index)
        inform('已加入快照 #'+index+'，刷新或切换工程会清空。')
      }else{
        saveObservation(item.text)
        inform('已请求保存 .relayio，请在本机确认保存结果。')
      }
      cancel()
    }catch(e){
      if(item.kind!=='import'||sourceCapacity(sourceShelf.read(),item.source).canAdd)warn(notice(e))
    }
  }
  const leave=transfer?cancel:close
  return <Sheet title="采集诊断" close={leave} kind="io-diagnostics">
    <header className="sheet-head">
      <div><h2>采集诊断</h2><small>只读快照 · 本地分析</small></div>
      <div>
        {!transfer&&<>
          <input hidden ref={picker} type="file" accept=".relayio" aria-label="选择诊断快照" onChange={e=>{
            const file=e.target.files?.[0]
            e.target.value=''
            if(file){focusBack.current='import';void prepare(file)}
          }}/>
          <button className="mac-plain" ref={importButton} aria-label="导入快照" onClick={()=>{focusBack.current='import';picker.current?.click()}}>
            <FolderOpen size={15}/>导入<span>快照</span></button>
          <button className="mac-plain" ref={exportButton} aria-label="导出快照" onClick={()=>{focusBack.current='export';void prepare()}}>
            <FileDown size={15}/>导出<span>快照</span></button>
        </>}
        <IconBtn label={transfer?'取消操作':'关闭采集诊断'} icon={X} onClick={leave}/>
      </div>
    </header>
    <div className="sheet-scroll" ref={scroll} aria-busy={busy}>
      {busy&&<p className="dg-pending" role="status">正在本机检查快照…</p>}
      {item&&<Preview item={item} saved={saved} capacity={capacity}/>}
      {error&&<p className="dg-error" role="alert">{error}</p>}
      <div hidden={transfer}>
        {message&&<p className="dg-message" role="status">{message}</p>}
        <div className="dg-select">
          <label>来源<select data-first="" aria-label="采集诊断来源" value={selected.id} onChange={e=>select(e.target.value)}>
            {choices.map(row=><option key={row.id} value={row.id}>{row.label}</option>)}
          </select></label>
          <label>通道<select aria-label="采集诊断通道" value={selected.channels.indexOf(channel)} onChange={e=>pick(Number(e.target.value))}>
            {selected.channels.map((ch,i)=><option key={i} value={i}>{ch.name}{ch.unit?' · '+ch.unit:''}</option>)}
          </select></label>
        </div>
        <DiagnosticChart key={selected.id+'-'+track} channel={channel} source={selected.source}/>
        <div className="dg-coop"><CooperationLaunch/><span>在同一时间轴上对照多份环境记录</span></div>
      </div>
    </div>
    {transfer&&<footer className="sheet-tools">
      <span className="sheet-caption">.relayio · 本机文件</span>
      <button className="mac-plain" ref={cancelButton} onClick={cancel}>取消</button>
      {item&&<button className="mac-primary" disabled={item.kind==='import'&&!capacity.canAdd}
        onClick={confirm}>{item.kind==='import'?'确认加入':'确认导出'}</button>}
    </footer>}
  </Sheet>
}

export const Diagnostics=memo(DiagnosticsView)
