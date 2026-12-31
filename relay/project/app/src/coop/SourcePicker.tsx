import {useLayoutEffect,useMemo,useRef,useState} from 'react'
import {ArrowUpToLine,FileInput,Files,FolderOpen,Plus,RotateCcw,X} from 'lucide-react'
import {prepareImport} from '../io/observationJob.ts'
import {sourceFileLimits} from '../io/sourceFile.ts'
import type {SourceSnapshot} from '../io/sourceData.ts'
import {quantityForUnit,type BreakReason} from './clock.ts'
import type {Selection} from './handoff.ts'
import {addSource,duplicateSelection,gapValue,hasMarkingRoom,prepareChoices,quantities,readBatch,reasonNames,setReference,slots,
  sourceProblem,trackPreview,type Draft} from './selection.ts'
import './sourcePicker.css'

type PickerProps={
  initial:readonly SourceSnapshot[]
  busy:boolean
  create:(choices:readonly Selection[])=>void
  cancel:()=>void
}
const number=(n:number)=>n.toLocaleString('zh-CN',{maximumSignificantDigits:9})
const message=(e:unknown)=>e instanceof Error?e.message:'未能读取快照，请重试。'
const kind={log:'日志',serial:'串口',text:'文本',window:'窗口',simulation:'模拟',pad:'手柄'}

function SourceRow({row,slot,disabled,change,remove,reference,replace}:{
  row:Draft;slot:string;disabled:boolean;change:(next:Draft)=>void
  remove:()=>void;reference:()=>void;replace:()=>void
}){
  const {source,channel,gap,quantity}=row
  const ch=source.channels[channel]
  const allowed=quantityForUnit(ch.unit)
  const max=gapValue(gap)
  const preview=useMemo(()=>{
    try{return {...trackPreview(source,channel),error:''}}
    catch(e){return {track:null,originLine:null,error:message(e)}}
  },[source,channel])
  const detail=useMemo(()=>{
    if(!preview.track||!max)return null
    const track=preview.track.summary.maxGapMs===max?preview.track:preview.track.withGap(max)
    const {segments,reasons,startMs,endMs}=track.summary
    const breaks=(Object.keys(reasons) as BreakReason[]).filter(key=>reasons[key]).map(key=>reasonNames[key]+' '+number(reasons[key]))
    const first=segments>1?track.points.find((_,i)=>track.segmentAt(i)>0)?.line:undefined
    return {segments,breaks,first,startMs,endMs,room:hasMarkingRoom(track)}
  },[preview,max])
  return <article className="cp-row" aria-label={'来源 '+slot} data-coop-slot={slot}>
    <header>
      <span className="cp-slot">{slot}</span>
      <strong><bdi>{row.label}</bdi></strong>
      {slot==='A'?<span className="cp-reference">参考</span>:
        <button type="button" className="link-action" data-cmd="coop-reference" aria-label={'将 '+slot+' 设为参考 A'}
          disabled={disabled} onClick={reference}><ArrowUpToLine size={14}/>设为 A</button>}
      <button type="button" data-cmd="coop-replace" aria-label={'用文件更换来源 '+slot} title="用文件更换来源"
        disabled={disabled} onClick={replace}><FileInput size={15}/></button>
      <button type="button" data-cmd="coop-remove" aria-label={'移除来源 '+slot} title="移除来源"
        disabled={disabled} onClick={remove}><X size={15}/></button>
    </header>
    <div className="cp-fields">
      <label>读数通道<select data-cmd="coop-channel" aria-label={slot+' 读数通道'} disabled={disabled}
        value={channel} onChange={e=>change({...row,channel:Number(e.target.value),quantity:''})}>
        {source.channels.map((c,i)=><option key={i} value={i} disabled={!quantityForUnit(c.unit)}>
          {c.name||'通道 '+(i+1)} · {c.unit||'缺少单位'}{c.unit&&!quantityForUnit(c.unit)?'（不支持）':''}
        </option>)}
      </select></label>
      <label>物理量<select data-cmd="coop-quantity" aria-label={slot+' 物理量'} disabled={disabled}
        value={quantity} onChange={e=>change({...row,quantity:e.target.value as Draft['quantity']})}>
        <option value="">请选择</option>
        {Object.entries(quantities).map(([key,name])=><option key={key} value={key} disabled={key!==allowed}>{name}</option>)}
      </select></label>
      <label>最大连续间隔 <span className="cp-gap"><input data-cmd="coop-gap" aria-label={slot+' 最大连续间隔（毫秒）'}
        value={gap} inputMode="decimal" maxLength={32} disabled={disabled} aria-invalid={!max}
        onChange={e=>change({...row,gap:e.target.value})}/><span>ms</span></span></label>
    </div>
    <div className="cp-info">
      <span>{number(ch.points.length)} 条 · 原第 {ch.points[0].line}–{ch.points[ch.points.length-1].line} 行</span>
      {detail&&<><span>{number(detail.startMs)} 至 {number(detail.endMs)} ms · 跨度 {number(detail.endMs-detail.startMs)} ms</span>
        <span>{number(detail.segments)} 段</span></>}
    </div>
    <p className="cp-clock">{kind[source.kind]}{source.origin==='demo'?'示例':'快照'} · {source.clock}
      {preview.track&&' · 预览以原第 '+preview.originLine+' 行为零点'}</p>
    {!max&&<p className="mac-error" role="alert">请填写大于 0 的毫秒数。</p>}
    {preview.error&&<p className="mac-error" role="alert">{preview.error}</p>}
    {detail?.first&&<p className="cp-warning">第 {detail.first} 行起分段 · {detail.breaks.join(' · ')}</p>}
    {detail&&!detail.room&&<p className="cp-warning">同一段内不足三个可标记的时刻，无法同时标记两对锚点和独立复核。</p>}
  </article>
}

export function SourcePicker({initial,busy,create,cancel}:PickerProps){
  const [rows,setRows]=useState<readonly Draft[]>([])
  const [previous,remember]=useState<readonly Draft[]|null>(null)
  const [selected,select]=useState<number|null>(null)
  const [loading,setLoading]=useState(false)
  const [error,warn]=useState('')
  const input=useRef<HTMLInputElement>(null)
  const job=useRef<AbortController|null>(null)
  const replace=useRef<number|undefined>(undefined)
  const pending=busy||loading
  const full=rows.length===slots.length
  const candidates=useMemo(()=>initial.map((source,i)=>({source,i,problem:sourceProblem(source),
    label:(source.origin==='demo'?'示例':'快照')+' '+(i+1)+' · '+source.name})),[initial])
  const taken=(s:SourceSnapshot)=>rows.some(row=>row.source===s)
  const available=candidates.filter(c=>!c.problem&&!taken(c.source))
  const current=available.find(c=>c.i===selected)??available[0]
  const channels=rows.map(r=>r.source.channels[r.channel])
  const duplicate=useMemo(()=>duplicateSelection(channels),[channels[0],channels[1],channels[2],channels[3]])
  const count=channels.reduce((total,ch)=>total+ch.points.length,0)
  const mismatch=rows.some((r,i)=>i&&r.quantity&&rows[0].quantity&&
    (r.quantity!==rows[0].quantity||channels[i].unit!==channels[0].unit))
  const missing=rows.findIndex((r,i)=>!r.quantity||r.quantity!==quantityForUnit(channels[i].unit))
  const blocked=count>sourceFileLimits.points?'选定通道合计最多 300,000 条读数。':
    duplicate?'请更换重复通道':rows.length<2?'还需 '+(2-rows.length)+' 份来源':missing>=0?'请确认 '+slots[missing]+' 的物理量':
      rows.some(r=>!gapValue(r.gap))?'请检查最大连续间隔':''
  useLayoutEffect(()=>()=>{
    job.current?.abort()
    job.current=null
  },[])
  function stop(){
    job.current?.abort()
    job.current=null
    setLoading(false)
  }
  function commit(next:readonly Draft[],undo=true){
    remember(undo?rows:null)
    setRows(next)
    warn('')
  }
  function add(){
    if(!current||pending)return
    try{commit(addSource(rows,current.source,current.label))}
    catch(e){warn(message(e))}
  }
  function open(index?:number){
    if(!input.current||pending)return
    replace.current=index
    input.current.multiple=index===undefined
    input.current.click()
  }
  async function read(files:readonly File[]){
    if(!files.length||busy||job.current)return
    const current=job.current=new AbortController()
    setLoading(true);warn('')
    try{
      const next=await readBatch(rows,files,current.signal,prepareImport,replace.current)
      if(job.current===current)commit(next)
    }catch(e){
      if(job.current===current)warn(message(e))
    }finally{
      if(job.current===current){job.current=null;setLoading(false)}
    }
  }
  function confirm(){
    if(blocked||pending||job.current)return
    warn('')
    try{create(prepareChoices(rows))}
    catch(e){warn(message(e))}
  }
  return <>
    <div className="sheet-scroll coop-picker" aria-busy={pending}>
      <div className="cp-title">
        <h3>选择来源 <small>{rows.length} / {slots.length}</small></h3>
        <span>{number(count)} 条读数</span>
        {previous&&<button className="link-action" type="button" data-cmd="coop-undo" disabled={pending}
          onClick={()=>commit(previous,false)}><RotateCcw size={13}/>撤销</button>}
      </div>
      <div className="cp-add">
        <input hidden ref={input} type="file" accept=".relayio" multiple aria-label="选择对照快照文件"
          data-cmd="coop-file-input" disabled={pending} onChange={e=>{
            const files:File[]=[]
            for(const file of e.currentTarget.files??[]){
              files.push(file)
              if(files.length>slots.length)break
            }
            e.currentTarget.value=''
            void read(files)
          }}/>
        <button type="button" className="mac-plain" data-cmd="coop-files" data-first="" disabled={pending||full}
          onClick={()=>open()}><FolderOpen size={15}/>导入 .relayio</button>
        {candidates.length>0&&<div>
          <select data-cmd="coop-existing" aria-label="本页已有快照" value={current?.i??''}
            disabled={pending||full||!current} onChange={e=>select(Number(e.target.value))}>
            {!current&&<option value="">{rows.length?'已选完可用快照':'暂无可用的环境快照'}</option>}
            {candidates.map(c=><option key={c.i} value={c.i} disabled={!!c.problem||taken(c.source)}>
              {c.label}{c.problem?' · '+c.problem:taken(c.source)?' · 已选':''}
            </option>)}
          </select>
          <button type="button" className="mac-plain" data-cmd="coop-add" disabled={pending||full||!current}
            onClick={add}><Plus size={15}/>加入</button>
        </div>}
      </div>
      <p className="cp-hint">每份快照只选一个通道。单份文件和最终交接包各限 12 MiB，选中读数合计不超过 30 万条。</p>
      {loading&&<div className="cp-loading" role="status">正在逐份检查快照…
        <button className="link-action" type="button" data-cmd="coop-stop" onClick={stop}>取消读取</button></div>}
      {error&&<p role="alert" className="mac-error">{error}</p>}
      {!rows.length?<div className="cp-empty">
        <Files size={30}/>
        <h3>先选一份快照作为参考 A</h3>
        <p>按顺序加入 2 至 4 份温度、湿度或光照记录。<br/>只有确认创建后才会切换对照。</p>
      </div>:rows.map((row,i)=><SourceRow key={slots[i]} row={row} slot={slots[i]} disabled={pending}
        change={next=>commit(rows.map((r,k)=>k===i?next:r),false)}
        reference={()=>commit(setReference(rows,i))} replace={()=>open(i)}
        remove={()=>commit(rows.filter((_,k)=>k!==i))}/>)}
      {duplicate&&<p role="alert" className="mac-error" data-coop-duplicate="">{duplicate}</p>}
      {mismatch&&<p className="cp-warning">与 A 的物理量或单位不同，可查看时序，不换算单位或计算读数差。</p>}
      <aside>
        <p>各来源时钟独立。请在创建后手动标记同一事件，缺少锚点或独立复核时配对留空。</p>
        <p>超过连续间隔上限、出现长间隔或遇到断点时分段，不跨段补值。</p>
        <p>分享时省略文件名、原名称、备注和到达时间。读数、行号与相对时序仍可能识别来源。</p>
      </aside>
    </div>
    <footer className="sheet-tools cp-footer">
      <span role="status" className="sheet-caption">{busy?'正在创建…':loading?'正在读取…':blocked||'只读预览'}</span>
      <button type="button" className="mac-plain" data-cmd="coop-cancel" disabled={busy}
        onClick={()=>{stop();cancel()}}>取消</button>
      <button type="button" className="mac-primary" data-cmd="coop-create" disabled={pending||!!blocked}
        onClick={confirm}>确认创建</button>
    </footer>
  </>
}
