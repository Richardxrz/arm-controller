import {useState} from 'react'
import {hasVisibleText} from '../fileValidation.ts'
import {FileCheck2,RotateCcw,X} from 'lucide-react'
import {bus} from '../engine.ts'
import {categories,defaultGrade,grades,type Category,type EvidenceMap,type Grade} from '../workspaceState.ts'
import {IconBtn} from '../ui.tsx'
import {Sheet} from './Sheet.tsx'
import './evidence.css'

const keys=Object.keys(categories) as Category[]
const hints:Record<Category,string>={
  body:'板材与材料设置、各零件质量',
  payload:'附加质量、重心及所选附件',
  motors:'额定值与传动参数',
  geometry:'厚度、位置、尺寸与惯量估计'
}
export function Evidence({close}:{close:()=>void}){
  const [draft,set]=useState<EvidenceMap>(bus.evidence)
  const [error,warn]=useState('')
  const apply=()=>{
    try{bus.setEvidence(draft);close();bus.toast('已保存参数来源')}
    catch(e){warn(e instanceof Error?e.message:'请检查来源说明')}
  }
  const need=keys.some(k=>{
    const row=draft[k]
    return row&&(row.grade==='document'||row.grade==='measured')&&!hasVisibleText(row.note)
  })
  return <Sheet title="参数来源" close={close} kind="evidence-sheet">
    <header className="sheet-head"><div><h2>参数来源</h2><small>本工程 · {Object.keys(draft).length} / 4 组已标注</small></div>
      <div><IconBtn label="关闭参数来源" icon={X} onClick={close}/></div></header>
    <div className="sheet-scroll evidence-body">
      <p className="sheet-caption">标注由项目成员填写，仅说明当前数值的依据。更改相关数值后，该组会恢复默认标注。软件不验证测量结果。</p>
      {keys.map(key=>{
        const row=draft[key]??{grade:defaultGrade[key],note:''}
        const required=row.grade==='document'||row.grade==='measured'
        const title=categories[key]
        const change=(patch:Partial<typeof row>)=>{set({...draft,[key]:{...row,...patch}});warn('')}
        return <section className="evidence-block" key={key}>
          <div><strong>{title}</strong>
            <select aria-label={title+'来源'} value={row.grade} onChange={e=>change({grade:e.target.value as Grade})}>
              {Object.entries(grades).map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select>
            <IconBtn label={'恢复默认标注 '+title} icon={RotateCcw} size={14} disabled={!draft[key]}
              onClick={()=>{const next={...draft};delete next[key];set(next);warn('')}}/>
          </div>
          <small>{!draft[key]?'默认 · ':''}{hints[key]}</small>
          <input aria-label={title+'依据'} autoComplete="off" maxLength={96} required={required}
            value={row.note} placeholder={required?'必填，填写资料页码或测量记录编号':'说明（可选）'} onChange={e=>change({note:e.target.value})}/>
        </section>
      })}
      <p className="sheet-caption">说明会随项目和录制片段分享。请用文档版本号、页码或记录编号，避免填写个人路径、联系方式等信息。</p>
    </div>
    <footer className="sheet-tools">
      <span role="status" className={error?'mac-error':'sheet-caption'}>{error||(need?'资料值、实测均需依据':'每组最多 96 字')}</span>
      <button className="mac-plain" onClick={close}>取消</button>
      <button className="mac-primary" disabled={need} onClick={apply}><FileCheck2 size={15}/>保存标注</button>
    </footer>
  </Sheet>
}
