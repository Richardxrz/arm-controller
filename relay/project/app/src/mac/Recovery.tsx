import {useEffect,useState} from 'react'
import {History,RefreshCw} from 'lucide-react'
import {IconBtn} from '../ui.tsx'
import {bus} from '../engine.ts'
import {saveRecording} from '../bridge.ts'
import {encodeRecording} from '../project.ts'
import {draftKey,listDrafts,readDraft,removeDraft,type DraftInfo} from './recovery.ts'
import {journal} from './storage.ts'

type Props={locked:boolean;revision:number;enabled:boolean;run:(action:()=>Promise<void>)=>void;restored:()=>void}
export function Recovery({locked,revision,enabled,run,restored}:Props){
  const [rows,items]=useState<DraftInfo[]>([])
  const [available,show]=useState(true)
  const [refresh,reload]=useState(0)
  const [confirm,ask]=useState('')
  useEffect(()=>{
    let mounted=true
    journal.pending().then(listDrafts).then(list=>{
      if(!mounted)return
      const visible=list.filter(row=>row.id!==journal.activeId())
      items(visible);ask(key=>visible.some(r=>draftKey(r)===key)?key:'');show(true)
    }).catch(()=>{if(mounted)show(false)})
    return ()=>{mounted=false}
  },[revision,refresh,locked])
  const update=()=>{ask('');reload(x=>x+1)}
  if(!available)return <p className="sheet-caption">暂时无法读取临时录制。<button className="link-action" onClick={update}>重试</button></p>
  if(!rows.length)return <p className="sheet-caption">{enabled?'录制时约每 2 秒留一份临时副本，存档成功后清除。中断前未写入的帧可能丢失。':'未完成录制的自动备份也已暂停。'}</p>
  return <section className="recovery-list" aria-label="临时录制">
    <div className="project-head"><strong><History size={15}/>临时录制 · {rows.length} / 6</strong>
      <IconBtn label="刷新临时录制" size={15} icon={RefreshCw} onClick={update}/></div>
    <p className="sheet-caption">可能包括其他窗口正在录制的内容。恢复只会添加片段，保留当前配置和临时副本。确认导出或存档后再清理。</p>
    {rows.map(row=><div className="recovery-item" key={row.id}>
      <strong>{new Date(row.updated).toLocaleString('zh-CN',{hour12:false})}</strong>
      <span>{row.count} 帧 · {row.seconds.toFixed(2)} s</span>
      {confirm===draftKey(row)?<div><button className="link-action" onClick={()=>ask('')}>取消</button>
        <button className="link-action remove-snap" disabled={locked} onClick={()=>run(async()=>{await removeDraft(row);update()})}>确认丢弃</button></div>:
        <div><button className="link-action" disabled={locked} onClick={()=>run(async()=>{
          const epoch=bus.workspaceId
          const clip=await readDraft(row)
          if(bus.record||bus.workspaceId!==epoch)throw Error('项目状态已变化，请重新选择')
          bus.appendRecording(clip);restored()
        })}>恢复到回放</button>
          <button className="link-action" disabled={locked} onClick={()=>run(async()=>saveRecording(encodeRecording(await readDraft(row))))}>导出副本</button>
          <button className="link-action remove-snap" disabled={locked} onClick={()=>ask(draftKey(row))}>丢弃</button></div>}
    </div>)}
  </section>
}
