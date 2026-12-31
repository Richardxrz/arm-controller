import {useEffect,useRef,useState} from 'react'
import {Archive,ChevronRight,Download,FileUp,FolderOpen,History,RotateCcw,Trash2,X} from 'lucide-react'
import {useStateBus,bus} from '../engine.ts'
import {collection} from '../appearance.ts'
import {saveProject,isDesktop} from '../bridge.ts'
import {IconBtn,Switch} from '../ui.tsx'
import {decodeProject,describe,encodeProject,projectLimit,type Project} from '../project.ts'
import {Sheet} from './Sheet.tsx'
import {checkpoint,listSnapshots,readSnapshot,removeSnapshot,setAutosave,useHistory,type Snapshot} from './storage.ts'
import {apple} from './commands.ts'
import './projects.css'

const stamp=(iso:string)=>new Date(iso).toLocaleString('zh-CN',{hour12:false})
const failed=(e:unknown)=>e instanceof Error?e.message:'文件读取失败，请检查文件是否完整。'
type Pending={source:string;value:Project}
let previous:Project|null=null
const describeRow=(p:ReturnType<typeof describe>)=>p.clips+' 个片段 · '+p.samples.toLocaleString('zh-CN')+' 帧 · '+p.devices+' 个来源'

export function ProjectInfo(){
  const {mode,enabled}=useHistory()
  const title=mode==='unavailable'?'请导出文件':!enabled?'手动存档':mode==='queued'||mode==='saving'?'存档中…':mode==='saved'?'已在本机存档':'项目与存档'
  return <><FolderOpen size={14}/>{title}</>
}
export function Projects({close,restored}:{close:()=>void;restored:()=>void}){
  const state=useStateBus()
  const status=useHistory()
  const [list,setList]=useState<Snapshot[]>([])
  const [available,setAvailable]=useState(true)
  const [waiting,busy]=useState(false)
  const [message,announce]=useState('')
  const [error,warn]=useState('')
  const [confirm,ask]=useState<number|null>(null)
  const [pending,stage]=useState<Pending|null>(null)
  const file=useRef<HTMLInputElement>(null)
  const mounted=useRef(true)
  useEffect(()=>()=>{mounted.current=false},[])
  useEffect(()=>{
    let current=true
    listSnapshots().then(items=>{if(current){setList(items);setAvailable(true)}})
      .catch(()=>{if(current)setAvailable(false)})
    return ()=>{current=false}
  },[status.revision])
  const run=async(action:()=>Promise<void>)=>{
    if(waiting)return
    busy(true);warn('');announce('');ask(null)
    try{await action()}catch(e){if(mounted.current)warn(failed(e))}
    finally{if(mounted.current)busy(false)}
  }
  const openFile=(f:File)=>void run(async()=>{
    if(f.size>projectLimit)throw Error('请选择小于 32 MB 的 Relay 项目文件')
    const value=decodeProject(await f.text())
    if(mounted.current)stage({source:f.name,value})
  })
  const download=()=>void run(async()=>{
    if(bus.record)throw Error('请先停止录制')
    saveProject(encodeProject(bus.snapshot()))
    if(!isDesktop)announce('已请求下载，请在浏览器中确认文件已保存。')
  })
  const replace=()=>{
    if(!pending)return
    const before=bus.snapshot()
    try{
      const saved=bus.restoreProject(pending.value)
      previous=before
      restored()
      bus.toast(saved?'项目已打开 · 可在项目面板撤回切换':'项目已打开，偏好设置未能写入本地',!saved)
    }catch(e){warn(failed(e))}
  }
  const cancel=()=>{ask(null);stage(null);warn('');announce('')}
  const stop=()=>{if(pending||confirm!==null)cancel();else close()}
  const locked=waiting||!!state.record
  const now=describe(pending?.value??state.snapshot())
  return <Sheet title="项目与存档" close={stop} kind="project-sheet">
    <header className="sheet-head"><div><h2>项目与存档</h2>
      <small>{pending?'打开前预览':'本机工作区 · '+(apple?'⌘ S':'Ctrl S')}</small></div>
      <div><IconBtn label="关闭项目面板" icon={X} onClick={close}/></div>
    </header>
    <div className="sheet-scroll project-content">
      <div className="project-intro"><span><Archive size={23}/></span>
        <div><strong>{pending?.source??'当前项目'}</strong><small>{describeRow(now)}</small>
        <small>{collection[now.wall].name} · 6 路已应用映射 · 负载参数</small></div>
      </div>
      {state.record&&<p className="mac-error" role="alert">正在录制，请先停止录制并确认片段已加入回放。</p>}
      {pending?<div className="open-confirm">
        <h3>切换到这个项目？</h3>
        <p>{stamp(now.created)} · {pending.value.look.finish}材质</p>
        <p>当前的 {state.captures.length-1} 个片段、输入来源、映射、外观与负载参数会被替换。未应用的映射和手动角度会清空，录制只用于回放。</p>
        <p>本次打开后可撤回一次切换。如需长期保留当前项目，请先导出文件。</p>
      </div>:<>
        <div className="project-actions">
          <button className="mac-plain" disabled={locked} onClick={()=>file.current?.click()} aria-label="打开项目文件">
            <FileUp size={16}/>打开文件</button>
          <input type="file" aria-label="选择项目文件" ref={file} hidden accept=".relay" onChange={e=>{
            const f=e.target.files?.[0];e.target.value='';if(f)openFile(f)
          }}/>
          <button className="mac-primary" aria-label="导出项目文件" disabled={locked} onClick={download}>
            <Download size={16}/>导出 .relay</button>
        </div>
        <p className="sheet-caption">项目文件保留角度精度和中断标记。只包含已应用的配置与已完成的录制，外部模型文件、按键历史及本机方案库不会打包。</p>
        {previous&&<button className="link-action project-undo" disabled={locked} onClick={()=>{cancel();stage({source:'切换前的项目',value:previous!})}}>
          <RotateCcw size={14}/>撤回上次项目切换</button>}
        <div className="look-rule"/>
        <div className="look-row"><strong>本机自动存档</strong>
          <Switch label="本机自动存档" checked={status.enabled} change={()=>setAutosave(!status.enabled)}/>
        </div>
        <p className="sheet-caption">{!available||status.mode==='unavailable'?'本机存储不可用或空间不足，请导出项目文件。':
          status.enabled?'录制列表、映射、来源或参数变更后保存最近 3 份。更换浏览器、清理数据或移动网页都可能影响读取。':'已暂停自动保存。现有存档保留，可手动存档或导出文件。'}</p>
        <div className="project-head"><strong><History size={15}/>最近存档</strong>
          <button className="link-action" disabled={locked||status.mode==='saving'} onClick={()=>void run(async()=>{
            if(!await checkpoint())throw Error('未完成存档，请导出项目文件')
            announce('已在本机存档')
          })}>{status.mode==='saving'?'保存中…':'立即存档'}</button>
        </div>
        {!list.length&&<p className="project-empty">还没有本机存档</p>}
        {list.map(row=><div key={row.id} className="project-row">
          {confirm===row.id?<><span>删除本机的这份存档？</span>
            <button className="link-action" onClick={cancel}>取消</button>
            <button className="link-action remove-snap" onClick={()=>void run(async()=>{
              await removeSnapshot(row.id);announce('已删除选中的本机存档')
            })}>确认删除</button></>:
            <><button className="project-load" disabled={locked} aria-label={'预览存档 '+row.id} onClick={()=>void run(async()=>{
                const value=await readSnapshot(row.id)
                if(mounted.current)stage({source:'本机存档 · '+stamp(row.created),value})
              })}>
              <div><strong>{stamp(row.created)}</strong><small>{describeRow(row)}</small></div>
              <ChevronRight size={14}/></button>
              <IconBtn label={'删除存档 '+row.id} icon={Trash2} size={14} disabled={waiting} onClick={()=>ask(row.id)}/></>}
        </div>)}
      </>}
    </div>
    <footer className="sheet-tools">
      {error?<span role="alert" className="mac-error">{error}</span>:<span role="status" className="project-status">{message||(!pending&&status.mode==='queued'?'等待自动存档…':'')}</span>}
      {pending?<><button className="mac-plain" onClick={cancel}>返回</button>
        <button className="mac-primary" disabled={locked} onClick={replace}>确认切换</button></>:<button className="mac-plain" onClick={close}>完成</button>}
    </footer>
  </Sheet>
}
