import {useState} from 'react'
import {categories,grades} from '../workspaceState.ts'
import type {EvidenceValue,EvidenceComparison,EvidenceChange,EvidenceClip,EvidenceHistory} from './evidenceChanges.ts'

const label=(value:EvidenceValue|null)=>value?grades[value.grade]+(value.explicit?'':'（默认）'):''
const changeText={same:'',added:'新增说明',removed:'清除说明',changed:'说明变更',unpaired:'单侧记录'}
function Changes({items}:{items:EvidenceChange[]}){
  return <ul className="share-diff-items">{items.map(item=>{
    const {before,after}=item
    const transition=before&&after&&(item.gradeChanged||item.explicitChanged)
    const tag=transition?label(before)+' → '+label(after):label(after??before)
    return <li key={item.key} data-evidence-group={item.key}>
      <span>{categories[item.key]}</span>
      <span>{tag}{item.noteChange!=='same'&&item.noteChange!=='unpaired'?' · '+changeText[item.noteChange]:''}</span>
      {(before?.note||after?.note)&&<Note item={item}/>}
    </li>
  })}</ul>
}
function Note({item}:{item:EvidenceChange}){
  const [shown,set]=useState(false)
  return <details onToggle={e=>set(e.currentTarget.open)}>
    <summary>查看说明原文</summary>
    {shown&&<>
      {item.before?.note&&<p>当前　<bdi>{item.before.note}</bdi></p>}
      {item.after?.note&&<p>预览　<bdi>{item.after.note}</bdi></p>}
    </>}
  </details>
}
const place=(clip:EvidenceClip|null,side:string)=>clip?side+'片段 '+(clip.index+1):''
const reason={paired:'同一时间线',unmatched:'单侧记录',ambiguous:'来源重复，分列查看','no-trace':'无配置历史'}
function HistoryItem({row}:{row:EvidenceHistory}){
  const [open,setOpen]=useState(false)
  const [page,setPage]=useState(0)
  const size=4,total=Math.ceil(row.revisions.length/size)
  const title=[place(row.before,'当前'),place(row.after,'预览')].filter(Boolean).join(' → ')
  return <details data-history-reason={row.reason} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{title} · {reason[row.reason]}</summary>
    {open&&<>
      {([row.before,row.after] as const).map((clip,i)=>clip&&clip.incompleteFrom!==null&&
        <p key={i}>{i?'预览':'当前'}片段从第 {clip.incompleteFrom+1} 帧开始缺少历史。</p>)}
      {row.revisions.slice(page*size,(page+1)*size).map(rev=><section key={rev.side+'-'+rev.frame} data-revision={rev.frame}>
        <h5>{rev.side==='both'?'':rev.side==='before'?'仅当前 · ':'仅预览 · '}第 {rev.frame+1} 帧起</h5>
        <Changes items={rev.changes}/>
      </section>)}
      {total>1&&<div className="share-pages">
        <button type="button" className="link-action" disabled={!page} onClick={()=>setPage(page-1)}>上一组</button>
        <span aria-live="polite">{page+1} / {total}</span>
        <button type="button" className="link-action" disabled={page+1===total} onClick={()=>setPage(page+1)}>下一组</button>
      </div>}
    </>}
  </details>
}

export function EvidenceReview({result}:{result:EvidenceComparison}){
  const {current,history}=result
  if(!current.length&&!history.length)return null
  return <aside className="share-diff" aria-label="参数来源对照">
    {current.length>0&&<section data-evidence-current="">
      <h4>当前参数来源 · {current.length} 组变化</h4>
      <Changes items={current}/>
    </section>}
    {history.length>0&&<details className="share-histories">
      <summary>核对配置历史 · {history.length} 项</summary>
      <p>只比较来源唯一且片段名、日期、帧时间与中断位置均一致的记录。未匹配的版本分别列出。历史缺失处保持空缺。</p>
      {history.map((row,i)=><HistoryItem row={row} key={i}/>)}
    </details>}
  </aside>
}
