import {useEffect,useRef,useState} from 'react'
import {ArrowRight,Check,Download,FileJson,Upload,X} from 'lucide-react'
import {saveMapping} from './bridge.ts'
import {isLocal} from './bindings.ts'
import {Sheet} from './mac/Sheet.tsx'
import {describeRow,mappingIssues,sameMapping,type MappingRow} from './MappingStore.ts'
import {decodeMapping,encodeMapping,mappingLimit} from './RouteEdit.ts'
import type {Editor} from './MappingProfiles.tsx'
import {palette} from './signal.ts'
import {IconBtn,tint} from './ui.tsx'

type Preview={name:string;rows:MappingRow[]}
export function RouteFiles({editor,close}:{editor:Editor;close:()=>void}){
  const input=useRef<HTMLInputElement>(null)
  const serial=useRef(0)
  const [preview,select]=useState<Preview|null>(null)
  const [busy,wait]=useState(false)
  const [failure,warn]=useState('')
  const [message,say]=useState('')
  const [dragging,hover]=useState(false)
  const {draft,devices}=editor
  const rows=preview?.rows??draft
  const count=rows.filter((row,i)=>!sameMapping(row,draft[i])).length
  const issues=preview?mappingIssues(rows,devices):[]
  useEffect(()=>()=>{serial.current++},[])
  const read=async(files:FileList)=>{
    if(!files.length)return
    const id=++serial.current
    select(null);warn('');say('');wait(true)
    try{
      const file=files[0]
      if(files.length!==1||!file.name.toLowerCase().endsWith('.json'))throw Error('请一次选择一个 .json 映射文件。')
      if(file.size>mappingLimit)throw Error('映射文件不能超过 16 KiB。')
      const bytes=await file.arrayBuffer()
      if(id!==serial.current)return
      const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
      select({name:file.name,rows:decodeMapping(text)})
    }catch(error){
      if(id===serial.current)warn(error instanceof Error&&error.constructor===Error?error.message:'请确认文件可读取且采用 UTF-8 编码。')
    }finally{if(id===serial.current)wait(false)}
  }
  const save=()=>{
    warn('');say('')
    try{saveMapping(encodeMapping(draft));say('已请求保存当前草稿，请在下载列表或保存窗口中确认。')}
    catch(e){warn(e instanceof Error?e.message:'无法导出当前映射。')}
  }
  return <Sheet kind="mapping-sheet route-files" title="方案文件" close={close}>
    <header className="sheet-head">
      <div><h2>方案文件</h2><small>仅交换六轴仿真映射。方案库、画布布局和采样数据保留在本机。</small></div>
      <IconBtn label="关闭方案文件" icon={X} onClick={close}/>
    </header>
    <div className="sheet-scroll">
      <input hidden ref={input} type="file" aria-label="导入映射文件" accept=".json,application/json"
        onChange={e=>{if(e.currentTarget.files)void read(e.currentTarget.files);e.currentTarget.value=''}}/>
      <button className="route-file-pick" data-first="" aria-label="选择文件" data-over={dragging}
        onClick={()=>input.current?.click()}
        onDragOver={e=>{e.preventDefault();e.stopPropagation();hover(true)}}
        onDragLeave={()=>hover(false)}
        onDrop={e=>{e.preventDefault();e.stopPropagation();hover(false);void read(e.dataTransfer.files)}}>
        {preview?<FileJson size={21}/>:<Upload size={20}/>}
        <span><strong>{busy?'正在校验…':preview?.name??'选择文件或拖到这里'}</strong>
          <small>{preview?'重新选择文件':'Relay 输入映射 · JSON · 最大 16 KiB'}</small></span>
      </button>
      {failure&&<p className="mac-error" role="alert">{failure} 当前草稿已保留。</p>}
      {message&&<p className="sheet-caption" role="status">{message}</p>}
      <strong className="route-file-heading" role="status">
        {preview?'文件预览 · '+(count?count+' 轴与草稿不同':'与草稿相同'):'当前草稿'}
      </strong>
      <div className="route-file-rows">{rows.map((row,i)=><div key={i} style={tint(palette[i])}>
        <b>J{i}</b><span>{describeRow(row,devices)}</span>
        <small>{isLocal(row)?row.rate?'连续 ':'直接 ':''}{row.flip?'反向 ':''}×{row.gain}</small>
        {preview&&!sameMapping(row,draft[i])&&<ArrowRight size={13} aria-label="有变更"/>}
      </div>)}</div>
      {rows.some(r=>r.node)&&<p className="sheet-caption">文件中的虚拟节点已匿名化，载入后须重新指定输入设备。</p>}
      {issues.filter(issue=>issue.kind!=='missing').map((issue,i)=><p className="route-file-warning" key={i}>{issue.text}</p>)}
      <p className="sheet-caption">载入只替换草稿，可撤销。点击「保存方案」可存入本机，点击「应用映射」后仿真才会使用。</p>
    </div>
    <footer className="sheet-tools">
      <button className="mac-plain" onClick={close}>取消</button>
      {preview?<button className="mac-primary" onClick={()=>{editor.edit(preview.rows);close()}}><Check size={14}/>载入草稿</button>:
      <button className="mac-primary" disabled={busy} onClick={save}><Download size={14}/>导出草稿</button>}
    </footer>
  </Sheet>
}
