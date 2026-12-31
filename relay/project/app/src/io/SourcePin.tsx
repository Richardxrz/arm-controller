import {DiagnosticLaunch} from './DiagnosticLaunch.tsx'
import {useId,useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react'
import {Check,PanelLeftOpen} from 'lucide-react'
import type {SourceSnapshot} from './sourceData.ts'
import {sourceCapacity,sourcePoints,sourceShelf,type SavedSource} from './sourceShelf.ts'
import './sourceCapacity.css'

const points=(n:number)=>n.toLocaleString('zh-CN')+' 点'

export function SourceCapacity({saved,capacity}:{saved:readonly SavedSource[];capacity:ReturnType<typeof sourceCapacity>}){
  const {usedPoints,remainingSources,remainingPoints,requiredSources,requiredPoints,overSources,overPoints,canAdd,reason}=capacity
  const [open,show]=useState(false)
  const [pending,ask]=useState<number|null>(null)
  const header=useRef<HTMLButtonElement>(null)
  const status=useRef<HTMLDivElement>(null)
  const listId=useId()
  const canManage=requiredSources>0&&saved.length>0
  const managing=canManage&&open
  useLayoutEffect(()=>{
    if(!canManage)show(false)
    ask(null)
  },[canManage,saved])
  const toggle=()=>{show(!open);ask(null)}
  const remove=(id:number)=>{
    if(id!==pending||saved!==sourceShelf.read())return
    ask(null)
    if(saved.length===1){show(false);status.current?.focus({preventScroll:true})}
    else header.current?.focus({preventScroll:true})
    sourceShelf.remove(id)
  }
  return <div className="io-capacity" data-source-capacity="" data-available={canAdd} data-managing={managing}
    data-remaining-sources={remainingSources} data-remaining-points={remainingPoints}
    data-required-sources={requiredSources} data-required-points={requiredPoints}
    data-over-sources={overSources} data-over-points={overPoints}
    onKeyDown={e=>{
      if(!managing||e.key!=='Escape'||e.nativeEvent.isComposing)return
      e.preventDefault();e.stopPropagation()
      if(e.repeat)return
      if(pending!==null)ask(null)
      else show(false)
      header.current?.focus({preventScroll:true})
    }}>
    <div className="io-capacity-top">
      <div role="status" aria-atomic="true" ref={status} tabIndex={-1}>
        <div className="io-capacity-data">
          <span>本页剩余 <b>{remainingSources} 份</b> · <b>{points(remainingPoints)}</b></span>
          <span>{requiredSources?<>本次需要 <b>{requiredSources} 份</b> · <b>{points(requiredPoints)}</b></>:
            <>已存 {saved.length} 份 · {points(usedPoints)}</>}</span>
        </div>
        {reason&&<div className="io-capacity-hint">{reason}</div>}
      </div>
      {canManage&&<button type="button" ref={header} aria-expanded={managing} aria-controls={managing?listId:undefined}
        data-cmd="manage-snapshots" onClick={e=>{e.currentTarget.focus({preventScroll:true});toggle()}}>
        {managing?'收起管理':'管理快照'}</button>}
    </div>
    {managing&&<div id={listId} className="io-capacity-list" role="group" aria-label="管理本页快照">
      <div>仅移除选中的本页副本，原文件和本次预览不受影响。</div>
      {saved.map(({id,source})=><div key={id} data-snapshot-id={id}>
        <div>#{id} {source.name} · {points(sourcePoints(source))}</div>
        <button type="button" data-cmd={pending===id?'cancel-remove-snapshot':'remove-snapshot'}
          aria-label={(pending===id?'保留快照 #':'移除快照 #')+id}
          onClick={e=>{e.currentTarget.focus({preventScroll:true});ask(pending===id?null:id)}}>
          {pending===id?'保留':'移除'}</button>
        {pending===id&&<button type="button" data-cmd="confirm-remove-snapshot" aria-label={'确认移除快照 #'+id}
          onClick={()=>remove(id)}>确认移除</button>}
      </div>)}
    </div>}
  </div>
}

export function SourcePin({build,scope}:{build:()=>SourceSnapshot;scope:string}){
  const list=useSyncExternalStore(sourceShelf.subscribe,sourceShelf.read)
  // 调用方在来源或缓存切换时重建此组件。只构造一次静态预览，管理旧副本时保留同一份内容。
  const [preview]=useState(()=>{
    try{return {source:build(),error:''}}
    catch(e){return {source:undefined,error:e instanceof Error?e.message:'未能准备快照。'}}
  })
  const [id,mark]=useState(0)
  const [failure,warn]=useState('')
  const added=list.some(row=>row.id===id)
  const capacity=sourceCapacity(list,added?undefined:preview.source)
  const error=preview.error||failure
  useLayoutEffect(()=>warn(''),[list])
  const add=()=>{
    if(added||!capacity.canAdd||!preview.source)return
    try{mark(sourceShelf.add(preview.source));warn('')}
    catch(e){if(list===sourceShelf.read())warn(e instanceof Error?e.message:'未能添加快照。')}
  }
  return <div className="io-pin">
    <div><strong>{scope} · 只读快照</strong>
      <span role="status">{added?'在设备中心的「来源与历史」查看。':'按需复制到设备中心。'}关闭输入观察会清除原缓存，副本仅留在本页，刷新或切换工程即清空。</span>
      <SourceCapacity saved={list} capacity={capacity}/>
      {error&&<span role="alert">{error}</span>}
    </div>
    {/* 诊断窗口通过 Portal 独立显示。移除启动它的快照时只隐藏入口，保留待加入的预览。 */}
    {id>0&&<span hidden={!added}><DiagnosticLaunch className="mac-plain" initial={'saved-'+id}/></span>}
    <button type="button" className="mac-plain" disabled={added||!capacity.canAdd||!preview.source} onClick={add}>
      {added?<Check size={15}/>:<PanelLeftOpen size={15}/>}{added?'已加入设备中心':'加入设备中心'}
    </button>
  </div>
}
