import {useMemo,useState} from 'react'
import {ChevronLeft,ChevronRight,FileCheck2,FileText,ShieldCheck} from 'lucide-react'
import type {Project} from '../project.ts'
import {categories,grades,type Category,type EvidenceMap} from '../workspaceState.ts'
import {inspectShare} from './projectShare.ts'

type Entry={place:string;field:string;value:string}
function listText(project:Project){
  const out:Entry[]=[]
  const add=(place:string,field:string,value:string)=>{if(value)out.push({place,field,value})}
  function collect(place:string,devices:Project['devices'],evidence?:EvidenceMap){
    devices.forEach(d=>{if(d.type==='node')add(place,'虚拟来源 '+d.id,d.name)})
    if(evidence)for(const group of Object.keys(categories) as Category[]){
      const row=evidence[group]
      if(row?.note)add(place,categories[group]+' · '+grades[row.grade],row.note)
    }
  }
  collect('当前配置',project.devices,project.workspace?.evidence)
  project.clips.forEach((clip,index)=>{
    const location='片段 '+(index+1)
    add(location,'片段名称',clip.name)
    add(location,'显示日期',clip.date)
    clip.trace?.revisions.forEach(r=>collect(location+' · 第 '+(r.frame+1)+' 帧',r.devices,r.evidence))
  })
  return out
}

// 只有主动展开后才把要复核的原文放入 DOM，关闭时移除。大工程只呈现当前页。
function TextReview({project}:{project:Project}){
  const list=useMemo(()=>listText(project),[project])
  const [page,setPage]=useState(0)
  const count=6,start=page*count,total=Math.ceil(list.length/count)
  return <div className="share-originals">
    <ol start={start+1}>
      {list.slice(start,start+count).map((item,i)=><li key={start+i}>
        <small>{item.place} · {item.field}</small><bdi>{item.value}</bdi>
      </li>)}
    </ol>
    {total>1&&<div className="share-pages">
      <button type="button" className="link-action" disabled={!page} onClick={()=>setPage(page-1)}><ChevronLeft size={14}/>上一页</button>
      <span aria-live="polite">第 {page+1} / {total} 页</span>
      <button type="button" className="link-action" disabled={page+1>=total} onClick={()=>setPage(page+1)}>下一页<ChevronRight size={14}/></button>
    </div>}
  </div>
}

export function ShareReview({project,preview,demo}:{project:Project;preview:boolean;demo:boolean}){
  const summary=useMemo(()=>inspectShare(project),[project])
  const [visible,reveal]=useState(false)
  const {nodeNames,clipNames,clipDates,currentNotes,historyNames,historyNotes,downgraded,revisions,started}=summary
  const count=nodeNames+clipNames+clipDates+currentNotes+historyNames+historyNotes
  const clips=project.clips.length
  const frames=project.clips.reduce((sum,c)=>sum+c.frames.length,0)
  const missing=project.clips.filter(c=>!c.trace||c.trace.incompleteFrom!==null).length
  return <div className="share-review" data-share-review="" data-origin={demo?'sample':preview?'preview':'current'}>
    <div className="share-summary">
      <span aria-hidden="true"><ShieldCheck size={24} strokeWidth={1.75}/></span>
      <div><strong>{demo?'交接示例 · 合成记录':preview?'预览项目的分享副本':'当前项目的分享副本'}</strong>
        <p>{clips} 个片段 · {frames.toLocaleString('zh-CN')} 帧 · {revisions} 版配置历史</p>
      </div>
    </div>
    <section aria-labelledby="share-replaced">
      <h3 id="share-replaced">另存时隐藏的文字</h3>
      <dl className="share-fields">
        <div><dt>虚拟来源名</dt><dd>当前 {nodeNames} 处 · 历史 {historyNames} 处</dd></div>
        <div><dt>片段名称和显示日期</dt><dd>{clipNames} 个名称 · {clipDates} 个日期</dd></div>
        <div><dt>参数依据说明</dt><dd>当前 {currentNotes} 处 · 历史 {historyNotes} 处</dd></div>
      </dl>
      {count>0&&<p className="share-secondary">来源名与片段名改用编号，显示日期改为「已隐藏」，依据说明留空。</p>}
      {downgraded>0&&<p className="share-warning" data-share-downgraded={downgraded}>清除说明后，副本中 {downgraded} 处「实测」或「资料值」会改为「待核对」。参数数值保留。</p>}
      {count>0?<details className="share-peek" onToggle={e=>reveal(e.currentTarget.open)}>
        <summary>在本机查看原文 · {count} 处</summary>
        {visible&&<TextReview project={project}/>}
      </details>:<p className="share-secondary">没有发现自定义名称、显示日期或依据说明。</p>}
    </section>
    <section className="share-keep" aria-labelledby="share-retained">
      <h3 id="share-retained"><FileText size={15} aria-hidden="true"/>副本仍包含</h3>
      <p>项目创建时间{started>0?'、'+started+' 个片段的录制时间':''}、来源编号、键位、配置、数值记录及已有事件。接收人仍可能据此识别来源。</p>
      {missing>0&&<p>有 {missing} 个片段缺少部分或全部配置历史，副本会保持现状。</p>}
    </section>
    <p className="share-local"><FileCheck2 size={15} aria-hidden="true"/><span>仅生成新的 .relay 文件。请另选文件名保存，确认内容后再自行发送。当前工作区和本机存档保持不变。</span></p>
  </div>
}
