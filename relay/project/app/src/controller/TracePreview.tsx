import {useId,useState} from 'react'
import {ChevronDown,ChevronLeft,ChevronRight,Download,LineChart,MoveRight,Trash2} from 'lucide-react'
import {saveControllerCsv} from '../bridge.ts'
import type {Reading,WireTrace} from './records.ts'
import {SourcePin} from '../io/SourcePin.tsx'
import {wireSource} from '../io/sourceData.ts'

const round=(x:number)=>Number.isInteger(x)?String(x):String(+x.toFixed(3))
const num=(x:number)=>x.toLocaleString('zh-CN')
function compact(v:number){
  if(!v)return '0'
  if(Math.abs(v)>999999||(Math.abs(v)<.001&&Math.abs(v)>0))return v.toExponential(2)
  return round(v)
}
type PlotPoint={x:number,y:number,breakLine:boolean}
function curve(rows:Reading[],column:number){
  const values=rows.map(frame=>Number(frame.values[column]))
  const lo=Math.min(...values),hi=Math.max(...values)
  const points=values.map((value,i):PlotPoint=>({
    x:rows.length<2?334:i*668/(rows.length-1),
    y:hi===lo?60:109-98*(value-lo)/(hi-lo),
    breakLine:i===0||rows[i].cut
  }))
  const parts:string[]=[],wash:string[]=[]
  let start=0
  for(let i=0;i<points.length;i++){
    const pos=points[i]
    if(pos.breakLine)start=i
    const d=(start===i?'M':'L')+pos.x.toFixed(2)+' '+pos.y.toFixed(2)
    parts.push(d);wash.push(d)
    if(i===points.length-1||points[i+1].breakLine)wash.push('L'+pos.x.toFixed(2)+' 120 L'+points[start].x.toFixed(2)+' 120 Z')
  }
  return {points,parts:parts.join(''),wash:wash.join(''),lo:compact(lo),hi:compact(hi)}
}

type Props={trace:WireTrace;live:boolean;onLog:(file:File)=>void;clear:()=>void;warn:(v:string)=>void}
export function TracePreview({trace,live,onLog,clear,warn}:Props){
  const gradient='wire'+useId().replace(/[^a-z0-9]/gi,'')
  const [channel,select]=useState(0)
  const [marker,cursor]=useState<number|null>(null)
  const [inDetail,expand]=useState(false)
  const [confirm,ask]=useState(false)
  const records=trace.rows()
  const slot=trace.header?.columns[channel]??trace.header?.columns[0]
  const {stats,incidents}=trace
  const chosen=marker===null?-1:records.findIndex(r=>r.row===marker)
  const index=chosen<0?records.length-1:chosen
  const now=records[index]
  const shape=now&&slot?curve(records,channel):null
  const position=shape?.points[index]
  const errors=stats.duplicates+stats.backward+stats.long
  function send(log:boolean){
    try{
      const csv=trace.csv()
      if(log)onLog(new File([csv],'控制器-'+trace.kind+'.csv',{type:'text/csv'}))
      else saveControllerCsv(csv)
    }catch(e){warn((e as Error).message)}
  }
  return <>
    <dl className="wire-metrics">
      <div><dt>有效帧</dt><dd>{num(stats.received)}</dd></div>
      <div><dt>典型间隔</dt><dd>{trace.typicalMs===null?'—':round(trace.typicalMs)}{trace.typicalMs!==null&&<small> ms</small>}</dd></div>
      <div data-attn={stats.invalid>0}><dt>无效行</dt><dd>{num(stats.invalid)}</dd></div>
      <div data-attn={errors>0}><dt>时间异常</dt><dd>{num(errors)}</dd></div>
      <div data-attn={stats.seqBreaks>0}><dt>序号异常</dt><dd>{trace.header?.sequence?num(stats.seqBreaks):'—'}</dd></div>
    </dl>
    {now&&shape&&position&&slot?<section className="wire-graph" aria-label="控制器读数曲线">
      <div className="wire-graph-head">
        <label className="wire-picker"><LineChart size={16}/>
          <select aria-label="观察通道" value={channel} onChange={e=>select(Number(e.target.value))}>
            {trace.header!.columns.map((col,i)=><option key={col.name} value={i}>{col.name}{col.unit?' · '+col.unit:''}</option>)}
          </select><ChevronDown size={14}/>
        </label>
        <output aria-live="off" className="wire-reading">{now.values[channel]} <small>{slot.unit}</small></output>
      </div>
      <div className="wire-plot">
        <svg viewBox="0 0 668 120" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="currentColor" stopOpacity=".20"/><stop offset="1" stopColor="currentColor" stopOpacity=".017"/>
          </linearGradient></defs>
          <path d="M0 11H668M0 60H668M0 109H668" stroke="var(--edge)" strokeDasharray="4 4" fill="none"/>
          <path d={shape.wash} fill={'url(#'+gradient+')'}/>
          <path d={shape.parts} stroke="currentColor" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
          {shape.points.length<200&&shape.points.map((pt,i)=>(pt.breakLine||shape.points[i+1]?.breakLine)&&<circle key={i} cx={pt.x} cy={pt.y} r={2.2} fill="currentColor"/>)}
          <path d={'M'+position.x+' 0 V120'} stroke="currentColor" strokeDasharray="3 3" opacity=".6"/>
        </svg>
        <i className="wire-dot" style={{left:position.x/668*100+'%',top:position.y/120*100+'%'}}/>
        <input type="range" min={0} max={records.length-1} step={1} aria-label="按接收顺序查看读数"
          aria-valuetext={'第 '+now.row+' 行，'+now.micros/1000+' 毫秒，读数 '+now.values[channel]}
          value={index} onChange={e=>cursor(records[e.currentTarget.valueAsNumber].row)}/>
      </div>
      <div className="wire-extrema"><span>按接收顺序 · 第 {now.row} 行</span><span>范围 {shape.lo} 至 {shape.hi}</span></div>
      <div className="wire-cursor">
        <button aria-label="上一条读数" disabled={index<=0} onClick={()=>cursor(records[index-1].row)}><ChevronLeft size={16}/></button>
        <span>{now.micros/1000} ms{now.seq!==null?' · 序号 '+now.seq:''}</span>
        <button aria-label="下一条读数" disabled={index+1>=records.length} onClick={()=>cursor(records[index+1].row)}><ChevronRight size={16}/></button>
        <button className="wire-small" disabled={chosen<0} onClick={()=>cursor(null)}>{live?'跟随最新':'末帧'}</button>
      </div>
      {now.event&&<div className="wire-cue">{now.event}</div>}
    </section>:<div className="wire-wait">
      <strong>{trace.header?'已读到列定义，等待读数':'等待时间表头和读数'}</strong>
      <span>{stats.bytes?'收到 '+num(stats.bytes)+' 字节':'尚未收到字节'} · {trace.header?'每条记录需以换行结束':'设备只发数值时，请在开始前填写列名。'}</span>
    </div>}
    {!!incidents.length&&<section className="wire-events">
      <button className="wire-disclose" aria-expanded={inDetail} onClick={()=>expand(!inDetail)}>
        <span><b>异常记录</b> · 第 {incidents[0].line} 行 · {incidents[0].description}</span><ChevronDown size={15}/>
      </button>
      {inDetail&&<div className="wire-event-body">
        <p>最近 {incidents.length} 条记录。可定位仍在缓存中的有效行。时间异常包括重复 {stats.duplicates} 次、倒序 {stats.backward} 次、长间隔 {stats.long} 次。{trace.header?.sequence?'累计跳过 '+num(stats.skipped)+' 个序号。':''}计数不能证明硬件丢包。</p>
        <ol>{incidents.map(({line,description,invalid})=>{
          const kept=!invalid&&records.some(row=>row.row===line)
          return <li key={line}><span>第 {line} 行</span> <span>{description}</span>{kept?<button onClick={()=>cursor(line)} aria-label={'定位第 '+line+' 行'}>定位</button>:<small>{invalid?'未收录':'已移出'}</small>}</li>
        })}</ol>
      </div>}
    </section>}
    <p className="wire-footnote">
      {trace.kind==='port'?('串口缓存 '+num(trace.size)+' 帧 · 最近 '+(trace.spanMs/1000).toFixed(2)+' 秒 · 最多 30 秒或 4096 帧。'):
        trace.kind==='demo'?'示例含无效行、跳号和重复时刻。导出时保留示例标记。':'本地文本只在当前面板中保留。'}
      {live?'请先停止再导出或查看日志。':' 导出保留缓存内的有效帧，时间统一为毫秒。'}
    </p>
    {!live&&(!!trace.size||trace.kind==='port')&&<div className="wire-buttons">
      <button className="mac-plain wire-first" onClick={()=>ask(true)}><Trash2 size={14}/>清空记录</button>
      <button className="mac-plain" disabled={!trace.size} onClick={()=>send(false)}><Download size={14}/>导出控制器 CSV</button>
      <button className="mac-primary" disabled={!trace.size} onClick={()=>send(true)}>在日志中查看<MoveRight size={14}/></button>
    </div>}
    {!confirm&&!live&&!!trace.size&&<SourcePin scope="当前记录和异常" build={()=>wireSource(trace)}/>}
    {confirm&&!live&&<div className="wire-buttons wire-confirm" role="group" aria-label="清空控制器缓存">
      <span>清空后将无法恢复本次读数。</span>
      <button className="mac-plain" onClick={()=>ask(false)}>取消</button><button className="mac-primary" onClick={clear}>确认清空</button>
    </div>}
  </>
}
