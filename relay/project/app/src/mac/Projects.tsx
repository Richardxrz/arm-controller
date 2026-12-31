import {useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react'
import {hasVisibleText} from '../fileValidation.ts'
import {onSessionChange,sessionStatus} from '../sessionStatus.ts'
import {CooperationLaunch} from '../coop/Launch.tsx'
import {DiagnosticLaunch} from '../io/DiagnosticLaunch.tsx'
import {Archive,Bookmark,BookmarkPlus,ChevronRight,Download,FileUp,ShieldCheck,FolderOpen,History,RotateCcw,Trash2,X} from 'lucide-react'
import {useStateBus,bus} from '../engine.ts'
import {collection} from '../appearance.ts'
import {saveProject,saveSharedProject,isDesktop} from '../bridge.ts'
import {IconBtn,Switch} from '../ui.tsx'
import {readProjectFile,describe,encodeProject,freshWorkspace,projectLimit,type Project} from '../project.ts'
import {handoff} from './handoff.ts'
import {Recovery} from './Recovery.tsx'
import {Sheet} from './Sheet.tsx'
import {keepLimit,differences} from './savePoints.ts'
import {checkpoint,listSnapshots,listKept,keepSnapshot,readSnapshot,removeSnapshot,setAutosave,useHistory,type Snapshot,type SavedPoint} from './storage.ts'
import {apple} from './commands.ts'
import {encodeSharedProject,inspectShare} from './projectShare.ts'
import {compareEvidence} from './evidenceChanges.ts'
import {EvidenceReview} from './EvidenceReview.tsx'
import {ShareReview} from './ShareReview.tsx'
import './projects.css'
import './projectShare.css'

const stamp=(iso:string)=>new Date(iso).toLocaleString('zh-CN',{hour12:false})
const failed=(e:unknown)=>e instanceof Error?e.message:'文件读取失败，请检查文件是否完整。'
type Pending={source:string;value:Project;demo?:boolean;origin?:string}
const example=():Pending=>({source:'交接示例 · 模拟录制',value:handoff(),demo:true})
let previous:Project|null=null
const describeRow=(p:ReturnType<typeof describe>)=>p.clips+' 个片段 · '+p.samples.toLocaleString('zh-CN')+' 帧 · '+p.devices+' 个来源'

function Comparison({now,next}:{now:Project;next:Project}){
  const diff=useMemo(()=>differences(now,next),[now,next])
  const evidence=useMemo(()=>compareEvidence(now,next),[now,next])
  const modes={light:'浅色',dark:'深色',auto:'跟随系统'}
  const appearance=[
    now.look.wall!==next.look.wall?collection[now.look.wall].name+' → '+collection[next.look.wall].name:'',
    now.look.scheme!==next.look.scheme?modes[now.look.scheme]+' → '+modes[next.look.scheme]:'',
    now.look.finish!==next.look.finish?now.look.finish+' → '+next.look.finish:''
  ].filter(Boolean).join(' · ')
  const a=now.workspace??freshWorkspace(),b=next.workspace??freshWorkspace()
  const clauses=[
    ['录制片段',diff.clips?(now.clips.length!==next.clips.length?now.clips.length+' → '+next.clips.length+' 个':diff.clips+' 个片段内容或顺序有变化'):''],
    ['输入来源',diff.sources?diff.sources+' 个来源有变化':''],
    ['输入映射',diff.axes.join('、')],
    ['工作台外观',diff.look?(appearance||'背景、颜色或面板样式有变化'):''],
    ['负载参数',diff.profile?'参数有变化':''],
    ['参数来源',evidence.current.length?evidence.current.length+' 组依据有变化':''],
    ['工作台布局',JSON.stringify(a.layout)!==JSON.stringify(b.layout)?'面板组合或尺寸有变化':''],
    ['模型视角',JSON.stringify(a.viewpoint)!==JSON.stringify(b.viewpoint)?(b.viewpoint?.view??'默认视角'):'']
  ].filter(([,v])=>v)
  return <><div className="project-compare">
    <strong>{clauses.length?'与当前项目的差异':'与当前已应用的配置和录制一致'}</strong>
    {!!clauses.length&&<dl>{clauses.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
    {!!next.clips.length&&<details><summary>查看目标项目的 {next.clips.length} 个片段</summary>
      {next.clips.map((c,i)=><p key={i}><bdi>{c.name}</bdi><span>{c.frames.length.toLocaleString('zh-CN')} 帧 · {c.frames.at(-1)!.t.toFixed(2)} s</span></p>)}
    </details>}
  </div><EvidenceReview result={evidence}/></>
}

export function ProjectInfo(){
  const {mode,enabled}=useHistory()
  const title=mode==='unavailable'?'请导出文件':!enabled?'手动存档':mode==='queued'||mode==='saving'?'存档中…':mode==='saved'?'已在本机存档':'项目与存档'
  return <><FolderOpen size={14}/>{title}</>
}
export function Projects({close,restored,sources,sample,review=false}:{sample:boolean;review?:boolean;close:()=>void;restored:()=>void;sources:()=>void}){
  const state=useStateBus()
  const session=useSyncExternalStore(onSessionChange,sessionStatus)
  const status=useHistory()
  const [list,setList]=useState<Snapshot[]>([])
  const [points,setPoints]=useState<SavedPoint[]>([])
  const [pointsAvailable,canKeep]=useState(true)
  const [naming,nameFor]=useState<Project|null>(null)
  const [title,rename]=useState('')
  const [available,setAvailable]=useState(true)
  const [waiting,busy]=useState(false)
  const [message,announce]=useState('')
  const [error,warn]=useState('')
  const [confirm,ask]=useState<string|null>(null)
  const [pending,stage]=useState<Pending|null>(()=>sample?example():null)
  const [share,setShare]=useState<Project|null>(()=>review&&pending?pending.value:null)
  const [receipt,setReceipt]=useState('')
  const shareButton=useRef<HTMLButtonElement>(null)
  const backButton=useRef<HTMLButtonElement>(null)
  const previewBack=useRef<HTMLButtonElement>(null)
  const prevMode=useRef({share:false,naming:false,origin:''})
  useLayoutEffect(()=>{
    const prior=prevMode.current
    const origin=pending?.demo?'sample':pending?.origin??''
    const panel=shareButton.current?.closest('dialog')
    const focus=(selector:string)=>{
      const el=panel?.querySelector<HTMLButtonElement>(selector+':enabled')
      if(el)el.focus()
      else panel?.querySelector<HTMLButtonElement>('[data-cmd="open-file"]:enabled')?.focus()
    }
    if(share)backButton.current?.focus({preventScroll:true})
    else if(prior.share)shareButton.current?.focus()
    else if(prior.naming)focus('[data-cmd="project-keep"]')
    else if(pending)previewBack.current?.focus({preventScroll:true})
    else if(prior.origin){
      // 只使用内部的入口标识，不用文件名或保存点名称拼接选择器。
      if(/^(keep|recent)-[0-9]+$/.test(prior.origin))focus('[data-key="'+prior.origin+'"] .project-load')
      else focus(prior.origin==='sample'?'[data-cmd="project-sample"]':prior.origin==='undo'?'.project-undo':'[data-cmd="open-file"]')
    }
    prevMode.current={share:!!share,naming:!!naming,origin}
  },[share,naming,pending])
  const file=useRef<HTMLInputElement>(null)
  const mounted=useRef(true)
  useEffect(()=>()=>{mounted.current=false},[])
  useEffect(()=>{
    let current=true
    listKept().then(items=>{if(current){setPoints(items);canKeep(true)}})
      .catch(()=>{if(current)canKeep(false)})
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
    const value=await readProjectFile(f)
    if(mounted.current)stage({source:f.name,value,origin:'file'})
  })
  const download=(project?:Project,legacy=false)=>void run(async()=>{
    if(bus.record)throw Error('请先停止录制')
    saveProject(encodeProject(project??bus.snapshot(),legacy))
    if(!isDesktop)announce('已请求下载，请在浏览器中确认文件已保存。')
  })
  const shareCheck=()=>{
    if(waiting||bus.record)return
    ask(null);warn('');announce('');setReceipt('')
    try{
      const target=pending?.value??bus.snapshot()
      inspectShare(target)
      setShare(target)
    }catch{warn('当前工程无法生成分享副本，请先核对来源和历史。')}
  }
  const returnToProject=()=>{
    if(waiting)return
    setShare(null);setReceipt('');warn('');announce('')
  }
  const exportShare=()=>void run(async()=>{
    setReceipt('')
    if(!share||bus.record)throw Error('请停止录制后重新检查分享副本。')
    const text=encodeSharedProject(share)
    const result=await saveSharedProject(text)
    if(!mounted.current)return
    setReceipt(result)
    announce(result==='requested'?'已请求下载，请在浏览器中确认。':result==='saved'?'已另存分享副本。':'已取消保存。')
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
  const cancel=()=>{ask(null);stage(null);nameFor(null);rename('');warn('');announce('')}
  const stop=()=>{if(share){returnToProject();return}if(naming){nameFor(null);rename('');warn('');return}if(pending||confirm!==null)cancel();else close()}
  const locked=waiting||!!state.record
  const current=useMemo(()=>state.snapshot(),[state.projectRevision])
  const now=describe(pending?.value??current)
  const shareLaunch=<button type="button" ref={shareButton} className="project-share-open" disabled={locked} data-cmd="share-check" onClick={shareCheck}>
    <ShieldCheck size={18} aria-hidden="true"/><span>分享前检查<small>隐藏自定义文字，另存 .relay 文件</small></span><ChevronRight size={14} aria-hidden="true"/>
  </button>
  const rowView=(row:Snapshot|SavedPoint)=>{
    const kept='name' in row
    const id=(kept?'keep-':'recent-')+row.id
    const label=kept?row.name:stamp(row.created)
    return <div key={id} className="project-row" data-kept={kept} data-key={id}>
      {confirm===id?<><span>删除{kept?'保存点「'+row.name+'」':'本机的这份存档'}？</span>
        <button className="link-action" onClick={cancel}>取消</button>
        <button className="link-action remove-snap" disabled={locked} onClick={()=>void run(async()=>{
          await removeSnapshot(row.id,kept,row);announce('已删除选中的'+(kept?'保存点':'本机存档'))
        })}>确认删除</button></>:
        <><button className="project-load" disabled={locked} aria-label={kept?'预览保存点 '+row.name:'预览存档 '+row.id} onClick={()=>void run(async()=>{
            const value=await readSnapshot(row.id,kept,row)
            if(mounted.current)stage({source:kept?'保存点 · '+row.name:'本机存档 · '+label,value,origin:id})
          })}>
          <div><strong>{label}</strong><small>{describeRow(row)}</small>
            {kept&&<small>{stamp(row.created)}</small>}</div>
          <ChevronRight size={14}/></button>
          <IconBtn label={kept?'删除保存点 '+row.name:'删除存档 '+row.id} icon={Trash2} size={14} disabled={locked} onClick={()=>ask(id)}/></>}
    </div>
  }
  const startName=(v:Project)=>{warn('');announce('');ask(null);rename('');nameFor(v)}
  return <Sheet title="项目与存档" close={stop} kind="project-sheet" stepEscape>
    <header className="sheet-head"><div><h2>{share?'分享前检查':'项目与存档'}</h2>
      <small>{share?'仅在本机处理 · 不自动发送':naming?'保留本机副本':pending?pending.value.workspace?'新版工程 · 打开前预览':'旧版工程 · 使用默认布局与视角':'本机工作区 · '+(apple?'⌘ S':'Ctrl S')}</small></div>
      <div><IconBtn label="关闭项目面板" icon={X} disabled={!!share&&waiting} onClick={close}/></div>
    </header>
    <div key={share?'sharing':naming?'naming':pending?'preview':'list'} className="sheet-scroll project-content">
      {share?<ShareReview project={share} preview={!!pending} demo={!!pending?.demo}/>:<div className="project-intro"><span><Archive size={23}/></span>
        <div><strong>{pending?.source??'当前项目'}</strong><small>{describeRow(now)}</small>
        <small>{collection[now.wall].name} · 6 路已应用映射 · 负载参数</small></div>
      </div>}
      {state.record&&<p className="mac-error" role="alert">正在录制，请先停止录制并确认片段已加入回放。</p>}
      {share?null:naming?<form className="project-savepoint" id="savepoint-form" onSubmit={e=>{
        e.preventDefault()
        if(locked||!hasVisibleText(title))return
        void run(async()=>{
          await keepSnapshot(title,naming)
          if(mounted.current){nameFor(null);rename('');announce('已创建保存点 · '+title.trim())}
        })
      }}>
        <label htmlFor="savepoint-name">保存点名称</label>
        <input id="savepoint-name" autoFocus autoComplete="off" placeholder="例如 周五联调前" value={title}
          onChange={e=>{rename(e.target.value);warn('')}} maxLength={64}/>
        <p className="sheet-caption">保存{pending?'正在预览的项目':'当前已应用的配置与录制'}，不会被最近存档轮换掉。更换设备或清理本机数据前，请另行导出 .relay 文件。</p>
      </form>:pending?<div className="open-confirm">
        <h3>切换到这个项目？</h3>
        {pending.demo&&<p className="sample-note">这份合成示例共有 121 帧，第 61 帧有一次中断。可直接导出预览副本。确认切换后点「完整片段」，查看事件和两个配置版本。</p>}
        <p>{stamp(now.created)} · {pending.value.look.finish}材质</p>
        <Comparison now={current} next={pending.value}/>
        <p>当前的 {state.captures.length-1} 个片段、输入来源、映射、外观、布局、视角和参数会被替换。未应用的映射和手动角度会清空，录制只用于回放。</p>
        {!!(session.snapshots||session.lanes)&&<aside className="project-session-note" role="note">
          <strong>切换会清空本页的临时数据</strong>
          <p>{[session.snapshots?session.snapshots+' 份采集快照':'',session.lanes?session.lanes+' 路联合回放及标记':''].filter(Boolean).join('、')}不随工程保存，撤回工程切换也无法恢复。请先单独导出需要保留的记录。</p>
          <div>{!!session.snapshots&&<DiagnosticLaunch/>}{!!session.lanes&&<CooperationLaunch/>}</div>
        </aside>}
        <p>工程切换可以撤回一次。下方操作只针对正在预览的项目。</p>
        {shareLaunch}
        <div className="project-files">
          <button className="link-action" disabled={locked} onClick={()=>download(pending.value)}><Download size={14}/>导出预览副本</button>
          {pointsAvailable&&points.length<keepLimit&&<button className="link-action" disabled={locked} data-cmd="project-keep" onClick={()=>startName(pending.value)}><BookmarkPlus size={14}/>保留为保存点</button>}
        </div>
      </div>:<>
        <div className="project-actions">
          <button className="mac-plain" disabled={locked} onClick={()=>file.current?.click()} aria-label="打开项目文件" data-cmd="open-file">
            <FileUp size={16}/>打开文件</button>
          <input type="file" aria-label="选择项目文件" ref={file} hidden accept=".relay" onChange={e=>{
            const f=e.target.files?.[0];e.target.value='';if(f)openFile(f)
          }}/>
          <button className="mac-primary" aria-label="导出项目文件" disabled={locked} onClick={()=>download()}>
            <Download size={16}/>导出 .relay</button>
        </div>
        <p className="sheet-caption">新版工程保存已应用的配置、录制、布局、视角和参数来源。普通导出保留自定义文字。外部模型、输入快照、联合回放与个人方案库不随工程导出。</p>
        {shareLaunch}
        <div className="project-files"><button className="link-action project-evidence" disabled={waiting} onClick={sources}>
          <Bookmark size={14}/>参数来源 · 已标注 {Object.keys(state.evidence).length} / 4 组</button>
          <button className="link-action" disabled={locked} data-cmd="project-sample" onClick={()=>{cancel();stage(example())}}>预览交接示例<ChevronRight size={14}/></button></div>
        <details className="project-legacy">
          <summary>与 0.19–0.21 版协作</summary>
          <p className="sheet-caption">兼容版保留六轴数值与中断点、映射和当前参数，省略新增加的布局、视角、来源说明和录制过程中的配置历史。</p>
          <button className="link-action" disabled={locked} onClick={()=>download(undefined,true)}><Download size={14}/>导出兼容版 .relay</button>
        </details>
        {previous&&<button className="link-action project-undo" disabled={locked} onClick={()=>{cancel();stage({source:'切换前的项目',value:previous!,origin:'undo'})}}>
          <RotateCcw size={14}/>撤回上次项目切换</button>}
        <div className="look-rule"/>
        <div className="project-head"><strong><Bookmark size={15}/>保存点 <small>{points.length} / {keepLimit}</small></strong>
          <button className="link-action" disabled={locked||!pointsAvailable||points.length>=keepLimit}
            data-cmd="project-keep" onClick={()=>startName(state.snapshot())}><BookmarkPlus size={15}/>新建保存点</button>
        </div>
        {!pointsAvailable?<p className="mac-error">无法读取保存点，请导出项目文件。</p>:
          <p className="sheet-caption">{points.length>=keepLimit?'本机保存点已满。备份后删除旧保存点可腾出位置。':'可命名的本机副本，不参与自动轮换。'}</p>}
        {points.map(rowView)}
        <div className="look-rule"/>
        <div className="look-row"><strong>本机自动存档</strong>
          <Switch label="本机自动存档" checked={status.enabled} change={()=>setAutosave(!status.enabled)}/>
        </div>
        <p className="sheet-caption">{!available||status.mode==='unavailable'?'本机存储不可用或空间不足，请导出项目文件。':
          status.enabled?'录制、布局、视角或配置变更后保留最近 3 份。本机存档不能替代导出备份。':'已暂停自动保存。现有存档保留，可手动存档或导出文件。'}</p>
        <Recovery locked={locked} revision={status.revision} enabled={status.enabled} run={run} restored={restored}/>
        <div className="project-head"><strong><History size={15}/>最近存档</strong>
          <button className="link-action" disabled={locked||status.mode==='saving'} onClick={()=>void run(async()=>{
            if(!await checkpoint())throw Error('未完成存档，请导出项目文件')
            announce('已在本机存档')
          })}>{status.mode==='saving'?'保存中…':'立即存档'}</button>
        </div>
        {!list.length&&!status.damagedSnapshots&&<p className="project-empty">还没有本机存档</p>}
        {list.map(rowView)}
      </>}
    </div>
    <footer className="sheet-tools">
      {error?<span role="alert" className="mac-error">{error}</span>:<span role="status" data-share-result={share?receipt:undefined} className="project-status">{message||(!share&&!pending&&status.mode==='queued'?'等待自动存档…':'')}</span>}
      {share?<><button ref={backButton} type="button" data-cmd="share-cancel" className="mac-plain" disabled={waiting} onClick={returnToProject}>返回</button>
        <button className="mac-primary" type="button" data-cmd="share-export" disabled={locked} onClick={exportShare}>
          {waiting?'准备副本…':'另存分享副本'}</button></>:naming?<><button className="mac-plain" onClick={stop}>取消</button>
        <button className="mac-primary" form="savepoint-form" type="submit" disabled={locked||!hasVisibleText(title)}>保存副本</button></>:pending?<><button className="mac-plain" ref={previewBack} onClick={cancel}>返回</button>
        <button className="mac-primary" disabled={locked} onClick={replace}>确认切换</button></>:<button className="mac-plain" onClick={close}>完成</button>}
    </footer>
  </Sheet>
}
