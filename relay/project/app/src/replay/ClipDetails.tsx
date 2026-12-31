import {useMemo,useState} from 'react'
import {ArrowRight,Download,History,MapPin,SquareStack,X} from 'lucide-react'
import {Sheet} from '../mac/Sheet.tsx'
import {IconBtn} from '../ui.tsx'
import {encodeRecording,type Recording} from '../project.ts'
import {saveRecording,isDesktop} from '../bridge.ts'
import {reasonText,revisionAt,type Revision} from '../captureContext.ts'
import {categories,defaultGrade,grades,type Category} from '../workspaceState.ts'
import {stamp} from './analysis.ts'
import './clip-details.css'

function VersionDetail({snapshot}:{snapshot:Revision}){
  return <div className="trace-revision">
    <strong>当时的映射</strong>
    <div className="trace-routes">{snapshot.routes.map((r,i)=>{
      const [id,channel]=r.source.split('.')
      const node=snapshot.devices.find(d=>d.id===id)
      return <div key={i}><b>J{i}</b><span>{node?.name} · {r.pair?.join(' / ')??('CH '+channel)}</span>
        <small>{node?.active?(r.flip?'−':'')+'×'+r.gain+(r.rate?' · 速率':''):'停用'}</small></div>
    })}</div>
    <strong>参数快照</strong>
    <p className="sheet-caption">板厚 {snapshot.profile.plate} mm · 打印填充率 {snapshot.profile.fill}% · {snapshot.profile.dynamic?'动态分析':'静态分析'}</p>
    <div className="trace-grades">{(Object.keys(categories) as Category[]).map(k=>
      <div key={k}><span>{categories[k]}</span><b>{grades[snapshot.evidence[k]?.grade??defaultGrade[k]]}</b>
        {snapshot.evidence[k]?.note&&<small>{snapshot.evidence[k]?.note}</small>}</div>
    )}</div>
    <details><summary>查看原始参数</summary><pre>{JSON.stringify(snapshot.profile,null,2)}</pre></details>
  </div>
}
export function ClipDetails({clip,index,jump,close}:{clip:Recording;index:number;jump:(index:number)=>void;close:()=>void}){
  const {frames,trace}=clip
  const [at,choose]=useState(index)
  const [notice,show]=useState('')
  const [error,warn]=useState('')
  const marks=useMemo(()=>trace?.events??frames.flatMap((f,i):[number,number][]=>f.cut?[[i,128]]:[]),[trace,frames])
  const cuts=useMemo(()=>frames.filter(f=>f.cut).length,[frames])
  const [page,step]=useState(0)
  const ver=trace&&revisionAt(trace,at)
  const exportFile=()=>{
    try{
      warn('')
      saveRecording(encodeRecording(clip))
      if(!isDesktop)show('已请求下载 .relayclip')
    }catch(e){warn(e instanceof Error?e.message:'片段导出失败')}
  }
  return <Sheet title="完整片段" kind="trace-sheet" close={close}>
    <header className="sheet-head">
      <div><h2>完整片段</h2><small><bdi>{clip.name}</bdi></small></div>
      <IconBtn label="关闭片段详情" icon={X} onClick={close}/>
    </header>
    <div className="sheet-scroll">
      <div className="trace-counts">
        <span>总帧数<b>{frames.length.toLocaleString('zh-CN')}</b></span>
        <span>时长<b>{stamp(frames.at(-1)!.t)}</b></span>
        <span>中断点<b>{cuts}</b></span>
      </div>
      {trace?<p className="sheet-caption">{new Date(trace.started).toLocaleString('zh-CN',{hour12:false})} 开始 · 目标采样 {trace.sampleHz} Hz · {trace.revisions.length} 个配置版本</p>:
        <p className="sheet-caption">此片段没有录制时的配置快照。已保留原始时间、六轴角度和已有中断点，无法从 CSV 恢复丢失的标记。</p>}
      {trace?.incompleteFrom!=null&&<p className="mac-error">从第 {trace.incompleteFrom+1} 帧起的配置变更超过存储上限，仍保留角度与事件。</p>}
      <div className="trace-title"><History size={15}/>事件记录<span>{marks.length} 项</span></div>
      {marks.length?<div className="trace-list">
        {marks.slice(page*6,page*6+6).map(([i,bits])=><button key={i} aria-pressed={at===i} onClick={()=>choose(i)}>
          <span>{stamp(frames[i].t)}</span><b>{reasonText(bits)}</b><small>第 {i+1} 帧</small></button>)}
        {marks.length>6&&<div className="trace-paging">
          <button disabled={!page} onClick={()=>step(v=>v-1)}>上一页</button>
          <span>{page+1} / {Math.ceil(marks.length/6)}</span>
          <button disabled={(page+1)*6>=marks.length} onClick={()=>step(v=>v+1)}>下一页</button>
        </div>}
      </div>:<p className="sheet-caption">片段中没有事件记录。</p>}
      <div className="trace-title"><MapPin size={15}/>第 {at+1} 帧 · {frames[at].t.toFixed(3)} s
        <button className="link-action" onClick={()=>{jump(at);close()}}>定位到此帧<ArrowRight size={14}/></button>
      </div>
      {trace&&<div className="trace-select"><SquareStack size={14}/><label htmlFor="trace-version">配置版本</label>
        <select id="trace-version" value={ver?.frame??-1} onChange={e=>choose(Number(e.target.value))}>
          {!ver&&<option disabled value={-1}>未保留</option>}
          {trace.revisions.map((v,i)=><option value={v.frame} key={v.frame}>V{i+1} · 第 {v.frame+1} 帧起</option>)}
        </select></div>}
      {ver&&<VersionDetail snapshot={ver}/>}
      <p className="sheet-caption trace-note">配置仅供对照，导入后不会改写当前工作台。导出包含片段名称、虚拟来源名称及已填写的参数说明，不含原始按键日志。</p>
      {!!error&&<p role="alert" className="mac-error">{error}</p>}
    </div>
    <footer className="sheet-tools"><span role="status">{notice}</span>
      <button className="mac-primary" onClick={exportFile}><Download size={15}/>导出完整片段</button>
    </footer>
  </Sheet>
}
