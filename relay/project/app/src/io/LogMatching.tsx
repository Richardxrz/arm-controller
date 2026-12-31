import {useLayoutEffect, useRef, useState} from 'react'
import {ChevronDown, Columns3, FileUp, Table2, Thermometer} from 'lucide-react'
import {channelsOf, headerTimeUnit, matchIssue, suggestMatch, type Column, type LogTable, type Match} from './logWide.ts'
import './logMatching.css'

type Props = {
  tables: readonly LogTable[]
  loading: boolean
  error: string
  pick: () => void
  demo: () => void
  cancel: () => void
  changed: () => void
  submit: (matches: readonly (Match | undefined)[]) => void
}

function RawSamples({table}: {table: LogTable}) {
  return <div className="log-raw" tabIndex={0} role="region" aria-label="原始样本，可横向滚动">
    <table aria-label="原始样本">
      <thead><tr><th scope="col">原行</th>
        {table.header.map((label,i)=><th scope="col" key={i}>{label}</th>)}
      </tr></thead>
      <tbody>{table.samples.map(row=><tr key={row.line}>
        <th scope="row">{row.line}</th>
        {row.cells.map((s,i)=><td key={i}>{s || <em>空</em>}</td>)}
      </tr>)}</tbody>
    </table>
  </div>
}

function Columns({table, match, edit}: {table:LogTable; match:Match; edit:(match:Match)=>void}) {
  const {time, scale, source, clock, columns} = match
  const selected = channelsOf(match)
  const available = columns.map((_,i) => i).filter(i=>![time,source,clock].includes(i))
  const options = table.header.map((name,i)=><option value={i} key={i}>{i+1} · {name}</option>)
  const inferred = time >= 0 && headerTimeUnit(table.header[time])
  function update(index:number, patch:Partial<Column>) {
    edit({...match,columns:columns.map((c,i)=>index===i ? {...c,...patch} : c)})
  }
  return <>
    <div className="log-options">
      <label>时间列<span><select aria-label="时间列" value={time} onChange={e=>{
        const index=Number(e.target.value)
        edit({...match,time:index,scale:index<0?'':headerTimeUnit(table.header[index])})
      }}>
        <option value={-1}>请选择时间列</option>{options}
      </select><ChevronDown size={14}/></span></label>
      <label>时间单位<span><select aria-label="时间单位" value={scale} onChange={e=>edit({...match,scale:e.target.value as Match['scale']})}>
        <option value="">请选择单位</option><option value="ms">毫秒 · ms</option>
        <option value="s">秒 · s</option><option value="us">微秒 · µs</option>
      </select><ChevronDown size={14}/></span></label>
      <label>来源列<span><select aria-label="来源列" value={source} onChange={e=>edit({...match,source:+e.target.value})}>
        <option value={-1}>固定名称</option>{options}
      </select><ChevronDown size={14}/></span></label>
      <label>时钟列<span><select aria-label="时钟列" value={clock} onChange={e=>edit({...match,clock:+e.target.value})}>
        <option value={-1}>每个来源独立计时</option>{options}
      </select><ChevronDown size={14}/></span></label>
      {source<0 && <label className="log-fixed">固定来源名称
        <input aria-label="固定来源名称" maxLength={64} value={match.fixed} onChange={e=>edit({...match,fixed:e.target.value})}/>
      </label>}
    </div>
    {inferred && scale && inferred!==scale && <p className="log-warning" role="status">所选时间单位与表头不一致，将按所选单位换算。</p>}
    <div className="log-channel-head">
      <h4>通道 · 已选 {selected.length} / {available.length}</h4>
      {available.length>0 && <button type="button" className="log-link"
        onClick={()=>edit({...match,columns:columns.map((c,i)=>available.includes(i) ?
          {...c,selected:selected.length!==available.length}:c)})}>
        {selected.length===available.length?'取消全选':'全部选中'}
      </button>}
    </div>
    {available.length>0 && <div className="log-columns" role="group" aria-label="通道匹配">
      <div aria-hidden="true"><span>原始列</span><span>通道名称</span><span>单位</span></div>
      {available.map(i=>{
        const c=columns[i], label=table.header[i]
        return <div key={i}>
          <label title={label}><input type="checkbox" aria-label={'导入第 '+(i+1)+' 列 '+label}
            checked={c.selected} onChange={e=>update(i,{selected:e.target.checked})}/><span>{label}</span></label>
          <input aria-label={'第 '+(i+1)+' 列通道名'} maxLength={64} value={c.name} disabled={!c.selected}
            onChange={e=>update(i,{name:e.target.value})}/>
          <input aria-label={'第 '+(i+1)+' 列单位'} maxLength={24} placeholder="可空" value={c.unit}
            disabled={!c.selected} onChange={e=>update(i,{unit:e.target.value})}/>
        </div>
      })}
    </div>}
    <p className="log-hint">通道单位仅作标注，读数按原值导入。{selected.some(c=>!c.unit.trim()) && '空白单位显示为「未标单位」。'}</p>
  </>
}

export function LogMatching({tables,loading,error,pick,demo,cancel,changed,submit}:Props) {
  const [matches,setMatches] = useState(()=>tables.map(t=>t.standard?undefined:suggestMatch(t)))
  const [file,select] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const warning = useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{heading.current?.focus()},[])
  useLayoutEffect(()=>{if(error)warning.current?.focus()},[error])
  const table=tables[file], match=matches[file]
  const issues=matches.map((m,i)=>m?matchIssue(m,tables[i].header.length):'')
  const invalid=issues.findIndex(Boolean)
  return <section className="log-match" aria-label="匹配日志列"
    onKeyDown={e=>{if(e.key==='Escape' && !e.nativeEvent.isComposing){e.preventDefault();e.stopPropagation();cancel()}}}>
    <div className="log-match-head">
      <h3 ref={heading} tabIndex={-1}><Columns3 size={17}/>匹配列</h3>
      {table && <button type="button" className="log-link" onClick={pick}>更换文件</button>}
      <button type="button" className="log-link" onClick={cancel}>取消匹配</button>
    </div>
    {!table ? <div className="log-start">
      <Table2 size={30}/>
      <h4>一列时间，多列读数</h4>
      <p>选择或拖入 CSV、TSV 文件，先看原始样本，再选择要保留的通道。</p>
      <div>
        <button type="button" className="primary" disabled={loading} onClick={pick}><FileUp size={15}/>选择文件</button>
        <button type="button" className="secondary" disabled={loading} onClick={demo}><Thermometer size={15}/>环境示例</button>
      </div>
    </div> : <fieldset className="log-stage" aria-label="列设置" disabled={loading} onChange={changed}>
      <div className="log-file-select">
        {tables.length === 1 ? <strong>{table.file}</strong> :
          <label><span>预览文件</span><select aria-label="预览文件" value={file} onChange={e=>select(+e.target.value)}>
            {tables.map((t,i)=><option value={i} key={i}>{i+1} · {t.file}{issues[i]?'  待确认':''}</option>)}
          </select></label>}
        <span>{table.separator==='\t'?'TSV':'CSV'} · 前 {table.samples.length} 行样本</span>
      </div>
      <RawSamples table={table}/>
      {match ? <Columns table={table} match={match} edit={next=>setMatches(matches.map((m,i)=>file===i ? next : m))}/> :
        <p className="log-hint">已识别标准长表，保留原始毫秒时间、来源和各通道的单位。</p>}
      <p className="log-hint">各文件、来源和时钟分开分析。宽表以每组首条记录为零点，保留原始时间和行号。</p>
    </fieldset>}
    {(error || invalid>=0) && <div tabIndex={-1} ref={warning} role={error?'alert':'status'} className={error?'log-error':'log-warning'}>
      {error ? error + ' 当前日志未更改。' : issues[file] || '第 '+(invalid+1)+' 个文件尚未完成匹配。'}
    </div>}
    {table && <div className="log-match-actions">
      <span>确认后替换当前日志</span>
      {invalid>=0 && !issues[file] ? <button type="button" className="secondary" onClick={()=>select(invalid)}>查看待确认文件</button> :
        <button type="button" className="primary" disabled={invalid>=0 || loading} onClick={()=>submit(matches)}>
          {loading?'校验中…':'确认导入'}
        </button>}
    </div>}
  </section>
}
