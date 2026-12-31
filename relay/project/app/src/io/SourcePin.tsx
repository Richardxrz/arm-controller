import {DiagnosticLaunch} from './DiagnosticLaunch.tsx'
import {useState,useSyncExternalStore} from 'react'
import {Check,PanelLeftOpen} from 'lucide-react'
import type {SourceSnapshot} from './sourceData.ts'
import {sourceShelf} from './sourceShelf.ts'

export function SourcePin({build,scope}:{build:()=>SourceSnapshot;scope:string}){
  const list=useSyncExternalStore(sourceShelf.subscribe,sourceShelf.read)
  const [id,mark]=useState(0)
  const [error,warn]=useState('')
  const added=list.some(row=>row.id===id)
  const add=()=>{
    try{mark(sourceShelf.add(build()));warn('')}
    catch(e){warn(e instanceof Error?e.message:'未能添加快照。')}
  }
  return <div className="io-pin">
    <div><strong>{scope} · 只读快照</strong>
      <span role="status">{added?'在设备中心的「来源与历史」查看。':'按需复制到设备中心。'}关闭输入观察会清除原缓存，副本仅留在本页，刷新或切换工程即清空。</span>
      {error&&<span role="alert">{error}</span>}
    </div>
    {added&&<DiagnosticLaunch className="mac-plain" initial={'saved-'+id}/>}
    <button type="button" className="mac-plain" disabled={added} onClick={add}>
      {added?<Check size={15}/>:<PanelLeftOpen size={15}/>}{added?'已加入设备中心':'加入设备中心'}
    </button>
  </div>
}
