import {useLayoutEffect,useMemo,useRef,useState} from 'react'
import {ChevronLeft,ChevronRight,Info,TriangleAlert} from 'lucide-react'
import {diagnosticSeries,nextIssue} from './diagnosticSeries.ts'
import {formatLogNumber} from './logSeries.ts'
import type {ChannelQuality} from './quality.ts'
import type {SourceChannel,SourceSnapshot} from './sourceData.ts'

const num=(v:number|null|undefined)=>v==null||!Number.isFinite(v)?'—':formatLogNumber(v)
const ms=(v:number|null|undefined)=>v==null||!Number.isFinite(v)?'—':num(v)+' ms'
const count=(n:number)=>n.toLocaleString('zh-CN')
const label=(source:SourceSnapshot)=>source.kind==='pad'?'样本':'行号'
const field=(text:string,value:string)=><div><dt>{text}</dt><dd>{value}</dd></div>

function MoreStats({q,source}:{q:ChannelQuality;source:SourceSnapshot}){
  const rx=q.reception,seq=q.sequence
  return <details className="dg-more">
    <summary><Info size={14}/>时间、序号与统计口径</summary>
    <dl>
      {field('时间重复 / 倒序',q.duplicates+' / '+q.reversals)}
      {field('长间隔 / 来源切点',q.longGaps+' / '+q.cuts)}
      {field('最长连续时长',ms(q.longestMs))}
      {field('长间隔阈值',ms(q.thresholdMs))}
      {seq&&<>
        {field('有序号的样本',count(seq.present)+' / '+count(q.count))}
        {field('跳号次数 / 跳过数量',seq.jumps+' / '+count(seq.skipped))}
        {field('重复 / 回退',seq.repeats+' / '+seq.resets)}
        {field('自然回绕',String(seq.wraps))}
      </>}
      {rx&&<>
        {field('含到达时间的样本',count(rx.present))}
        {field('到达间隔中位数',ms(rx.medianMs))}
        {field('到达间隔 P95',ms(rx.p95Ms))}
        {field('到达抖动 MAD',ms(rx.jitterMs))}
        {field('同时到达 / 倒序',rx.simultaneous+' / '+rx.reversals)}
        {field('有效到达间隔',count(rx.count))}
      </>}
    </dl>
    <p>{source.clock}。{source.note}</p>
    <p>按原行序检查有效样本。时钟重复或回退、切点、序号不连续和长间隔都会断段。至少有 5 个候选间隔时，以其中位数的 3 倍判断长间隔。每行只计一次异常，可同时有多种原因。</p>
    <p>仅统计段内间隔。P95 取从小到大累计 95% 的位置，抖动 MAD 是各间隔偏离中位数的绝对值的中位数。缺少依据时显示「—」。</p>
    <p>{seq?'跳号也可能源于过滤或无效数据，不能据此确定丢包率。':'来源没有序号，无法推算丢包率。'}
      {rx?'两个时钟没有同步依据，到达间隔仅反映本机收样节奏，无法得出单向延迟。':'没有独立的到达时间，无法分析传输延迟。'}</p>
  </details>
}

export function DiagnosticChart({source,channel}:{source:SourceSnapshot;channel:SourceChannel}){
  const points=channel.points
  const plot=useMemo(()=>diagnosticSeries(points),[points])
  const {quality:q,nearest,x,y,path,width,height}=plot
  const {issues,interval}=q
  const [index,go]=useState(()=>issues[0]?.index??0)
  const active=issues.find(row=>row.index===index)
  const point=points[index],prev=points[index-1]
  const history=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const list=history.current
    const target=list?.querySelector<HTMLElement>('[aria-pressed=true]')
    if(list&&target){
      const top=target.offsetTop
      if(top<list.scrollTop)list.scrollTop=top
      else if(top+target.offsetHeight>list.scrollTop+list.clientHeight)list.scrollTop=top+target.offsetHeight-list.clientHeight
    }
  },[index])
  const coordinate=label(source)+' '+point.line
  const summary=coordinate+'，'+ms(point.time)+'，'+num(point.value)+' '+channel.unit
  const rate=interval.medianMs!==null&&interval.medianMs>0?1000/interval.medianMs:null
  return <>
    <dl className="dg-stats">
      {field('有效样本',count(q.valid))}
      {field('连续片段',count(q.segments))}
      {field(source.kind==='pad'?'轮询间隔中位数':'间隔中位数',ms(interval.medianMs))}
      {field('间隔 P95',ms(interval.p95Ms))}
      {field('抖动 MAD',ms(interval.jitterMs))}
    </dl>
    <div className="dg-work">
      <section className="dg-curve" aria-label="读数曲线">
        <header><div>
          <strong>{num(point.value)}</strong><span>{channel.unit}</span>
        </div><div className="dg-selection"><b>{coordinate}</b><span>{ms(point.time)}</span></div></header>
        <div className="dg-track" onClick={e=>{
          const rect=e.currentTarget.getBoundingClientRect()
          if(rect.width)go(nearest((e.clientX-rect.left)/rect.width))
        }}>
          <svg viewBox={'0 0 '+width+' '+height} preserveAspectRatio="none" aria-hidden="true">
            <path d={path} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
          </svg>
          {issues.map(row=><i key={row.index} style={{left:x(row.index)*100+'%',top:y(points[row.index].value)*100+'%'}}/>)}
          <div style={{left:x(index)*100+'%'}} className="dg-line"><b style={{top:y(point.value)*100+'%'}}/></div>
        </div>
        <input type="range" aria-label="按记录顺序查看样本" aria-valuetext={summary} min={0} max={points.length-1}
          disabled={points.length===1} value={index} onChange={e=>go(Number(e.target.value))}/>
        <div className="dg-axis"><span>{label(source)} {points[0].line}</span>
          <span>{plot.dense?'按记录顺序 · 每列极值':'按记录顺序'}</span>
          <span>{label(source)} {points.at(-1)!.line}</span></div>
        <dl className="dg-read">
          {field('距上一条',prev?ms(point.time-prev.time):'—')}
          {point.sequence!==undefined&&field('序号',String(point.sequence))}
          {point.receivedMs!==undefined&&field('到达时刻',ms(point.receivedMs))}
          {point.receivedMs===undefined&&field('读数范围',num(q.low)+' ~ '+num(q.high))}
        </dl>
      </section>
      <section className="dg-issues" aria-label="异常定位">
        <header><h3><TriangleAlert size={15}/>异常行 <b>{count(q.issueCount)}</b></h3>
          <div>
            <button aria-label="上一处异常" disabled={!issues.length} onClick={()=>go(nextIssue(issues,index,-1))}><ChevronLeft size={16}/></button>
            <button aria-label="下一处异常" disabled={!issues.length} onClick={()=>go(nextIssue(issues,index,1))}><ChevronRight size={16}/></button>
          </div>
        </header>
        {!issues.length&&<p>{q.count<2?'仅有一个样本，无法判断连续性。':'当前窗口内未发现时间、切点或序号异常。'}</p>}
        {q.issueCount>issues.length&&<p>显示最近 {issues.length} 行</p>}
        <div ref={history} className="dg-history">
          {issues.map(row=><button key={row.index} data-line={row.line} aria-pressed={row.index===index} onClick={()=>go(row.index)}>
            <span>{label(source)} {row.line}</span><strong>{row.flags.filter(f=>row.flags.length===1||f!=='来源切点').join(' · ')}</strong>
          </button>)}
        </div>
      </section>
    </div>
    <div className="dg-readout" role="status">
      <span>{active?coordinate+' · '+active.flags.join(' · '):summary}</span>
      <span>{source.kind==='pad'?'轮询':'段内'}参考频率 {rate!==null&&Number.isFinite(rate)?num(rate)+' Hz':'—'}</span>
    </div>
    <MoreStats q={q} source={source}/>
  </>
}
