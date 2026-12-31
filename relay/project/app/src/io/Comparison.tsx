import {useLayoutEffect,useMemo,useState} from 'react'
import {ChevronLeft,ChevronRight,RotateCcw,X} from 'lucide-react'
import {Sheet} from '../mac/Sheet.tsx'
import {IconBtn} from '../ui.tsx'
import {candidates,compareAt,makeTrack,parseMs,sharedScale,type Candidate,type Track} from './comparison.ts'
import {formatLogNumber as number} from './logSeries.ts'
import type {SourceChannel,SourceSnapshot} from './sourceData.ts'
import type {SavedSource} from './sourceShelf.ts'

type Selection={id:string;channel:string}
const pick=(item:Candidate,unit?:string):Selection=>({
  id:item.id,channel:(item.channels.find(ch=>unit&&ch.unit===unit)??item.channels[0]).id
})
const unit=(ch:SourceChannel)=>ch.unit||'未标单位'
const label=(item:Candidate,n:number)=>(item.source.kind==='pad'?'样本 ':'行 ')+n
const signed=(n:number)=>(n>0?'+':'')+number(n)

function Choose({side,all,item,channel,exclude,change}:{side:'A'|'B';all:Candidate[];item:Candidate;channel:SourceChannel;exclude:string;change:(s:Selection)=>void}){
  return <section className="compare-picker" data-side={side}>
    <b>{side}</b>
    <select data-first={side==='A'?'':undefined} aria-label={side+' 来源'} value={item.id}
      onChange={e=>change(pick(all.find(c=>c.id===e.target.value)!))}>
      {all.map(row=><option value={row.id} key={row.id} disabled={row.id===exclude}>{row.label}</option>)}
    </select>
    <select aria-label={side+' 通道'} value={channel.id} onChange={e=>change({id:item.id,channel:e.target.value})}>
      {item.channels.map(c=><option key={c.id} value={c.id}>{c.name} · {unit(c)}</option>)}
    </select>
    <small title={item.source.clock}>{item.source.clock}</small>
  </section>
}

function Readout({side,item,track,i,offset}:{side:'A'|'B';item:Candidate;track:Track;i:number;offset:number}){
  const p=track.points[i]
  const flags=track.plot.flags.get(i)
  return <div data-side={side} className="compare-readout">
    <strong>{side} · {track.channel.name}</strong>
    <output aria-live="off">{p.rawValue??String(p.value)} {unit(track.channel)}</output>
    <small>{label(item,p.line)} · 相对 {number(track.at(i))} ms{offset!==0?' · 平移后 '+number(track.at(i)+offset)+' ms':''}</small>
    {flags?.length?<small className="compare-note">{flags.join(' · ')}</small>:null}
  </div>
}

function Result({left,right,a,b,shift,tolerance,index,seek}:{
  left:Candidate;right:Candidate;a:Track;b:Track;shift:number;tolerance:number;index:number;seek:(i:number)=>void
}){
  const scale=sharedScale(a,b,shift)
  if(Math.abs(scale.start)>Number.MAX_SAFE_INTEGER||Math.abs(scale.end)>Number.MAX_SAFE_INTEGER)
    return <p role="alert" className="mac-error">偏移后时间超出可用范围，请减小偏移。</p>
  const match=compareAt(a,b,index,shift,tolerance)
  const x=scale.fraction(a.at(index))*720
  return <>
    <figure className="compare-plot">
      <div className="compare-legend">
        {[a,b].map((t,i)=><span key={i} data-side={i?'B':'A'}>
          {i?'B':'A'}　{number(t.plot.low)} 至 {number(t.plot.high)} {unit(t.channel)}
        </span>)}
      </div>
      <svg viewBox="0 0 720 192" preserveAspectRatio="none" role="img" aria-label="相对时间对照，A 在上方，B 在下方"
        onClick={e=>{
          const bounds=e.currentTarget.getBoundingClientRect()
          if(bounds.width)seek(scale.nearestA((e.clientX-bounds.left)/bounds.width))
        }}>
        {[0,1,2,3,4].map(n=><line key={n} x1={n*180} x2={n*180} y1={0} y2={192} stroke="var(--line)" strokeDasharray="4 4"/>)}
        <line x1="0" x2="720" y1="96" y2="96" stroke="var(--line)"/>
        <line x1={x} x2={x} y1="0" y2="192" stroke="var(--medium)" strokeWidth="1.2" vectorEffect="non-scaling-stroke"/>
        {[a,b].map((t,i)=>{
          const offset=i?shift:0,base=i?106:10
          const {x,w}=scale.project(t,offset)
          const row=i?(match.ok?match.index:null):index
          return <g key={i} data-side={i?'B':'A'}>
            <path transform={'translate('+(x*720)+' '+base+') scale('+w+' 0.5)'} d={t.plot.path}
              stroke="currentColor" strokeWidth={t.plot.dense?1.25:1.8} strokeLinecap="round" fill="none" vectorEffect="non-scaling-stroke"/>
            {row!==null&&<circle r={5} cx={scale.fraction(t.at(row)+offset)*720}
              cy={base+t.plot.y(t.points[row].value)*75} fill="currentColor" stroke="var(--panel)" strokeWidth="2"/>}
          </g>
        })}
      </svg>
      <figcaption><span>{number(scale.start)} ms</span><span>各通道独立纵轴</span><span>{number(scale.end)} ms</span></figcaption>
      <div className="compare-cursor">
        <IconBtn label="上一条 A 记录" icon={ChevronLeft} disabled={!index} onClick={()=>seek(index-1)}/>
        <input type="range" aria-label="对照记录位置" min={0} max={a.points.length-1} value={index} disabled={a.points.length===1}
          aria-valuetext={'A 第 '+(index+1)+' 条，共 '+a.points.length+' 条'} onChange={e=>seek(e.currentTarget.valueAsNumber)}/>
        <IconBtn label="下一条 A 记录" icon={ChevronRight} disabled={index===a.points.length-1} onClick={()=>seek(index+1)}/>
        <span>A {index+1} / {a.points.length}</span>
      </div>
    </figure>
    <div className="compare-values">
      <Readout item={left} side="A" track={a} i={index} offset={0}/>
      {match.ok?<Readout item={right} side="B" track={b} i={match.index} offset={shift}/>:
        <div className="compare-readout" data-side="B">
          <strong>B · {b.channel.name}</strong><output aria-live="off">无相邻样本</output><small>{match.reason}</small>
        </div>}
    </div>
    <div className="compare-deltas" data-matched={match.ok} aria-live="off">
      <span>数值差 A − B <b>{match.ok&&match.valueDelta!==null?signed(match.valueDelta)+' '+unit(a.channel):'—'}</b></span>
      <span>相对时差 A − B <b>{match.ok?signed(match.timeDelta)+' ms':'—'}</b></span>
      {match.ok&&match.reason&&<span className="compare-note">{match.reason}，不计算数值差。</span>}
      {match.ok&&match.tie&&<span>两条 B 记录等距，取较早的一条。</span>}
    </div>
  </>
}

function ComparePair({all,left,right,lc,rc,setL,setR}:{
  all:Candidate[];left:Candidate;right:Candidate;lc:SourceChannel;rc:SourceChannel;setL:(s:Selection)=>void;setR:(s:Selection)=>void
}){
  const a=useMemo(()=>makeTrack(left,lc),[left,lc])
  const b=useMemo(()=>makeTrack(right,rc),[right,rc])
  const [index,seek]=useState(0)
  const [offset,move]=useState('0')
  const [limit,allow]=useState('50')
  const shift=parseMs(offset),tolerance=parseMs(limit,false)
  const reset=()=>{move('0');allow('50');seek(0)}
  return <>
    <div className="compare-choices">
      <Choose side="A" item={left} channel={lc} all={all} exclude={right.id} change={s=>{seek(0);setL(s)}}/>
      <Choose side="B" item={right} channel={rc} all={all} exclude={left.id} change={setR}/>
    </div>
    <div className="compare-inputs">
      <label>B 偏移 <input type="text" inputMode="decimal" maxLength={26} spellCheck={false} value={offset}
        aria-label="B 时间偏移（毫秒）" aria-invalid={shift===null} onChange={e=>move(e.currentTarget.value)}/> ms</label>
      <label>容差 ± <input type="text" inputMode="decimal" maxLength={26} spellCheck={false} value={limit}
        aria-label="相邻样本容差（毫秒）" aria-invalid={tolerance===null} onChange={e=>allow(e.currentTarget.value)}/> ms</label>
      <button className="link-action" onClick={reset}><RotateCcw size={13}/>复位</button>
    </div>
    {shift===null||tolerance===null?<p role="alert" className="mac-error">请填写毫秒数。偏移可正可负，容差至少为 0。</p>:
      <Result a={a} b={b} left={left} right={right} shift={shift} tolerance={tolerance} index={index} seek={seek}/>}
    <details className="compare-basis">
      <summary>时间与取值依据</summary>
      {[left,right].map((c,i)=><p key={c.id}>{i?'B':'A'} 首帧 · {label(c,c.origin.line)} · {c.origin.rawTime!==undefined?
        '时间原值 '+c.origin.rawTime:c.origin.time+' ms'}。{c.source.clock}。</p>)}
      <p>选取 A 的一条记录，再按平移后的相对时刻查找容差内最近的 B 记录。正偏移使 B 右移。切换来源会复位偏移和容差。</p>
      <p>各来源保留原记录顺序，游标按 A 的记录顺序移动。范围外、断点间、长间隔内或 B 同刻有多条读数时留空。至少 5 个正间隔后，超过中位数 3 倍视为长间隔。</p>
      <p>不插值，不推算设备延迟。仅在单位明确且完全相同时相减，请确认两者测量的是同一物理量。对照只保留到本次窗口关闭。</p>
    </details>
  </>
}

export function Comparison({saved,examples,initial,close}:{
  saved:readonly SavedSource[];examples:readonly SourceSnapshot[];initial:string;close:()=>void
}){
  const all=useMemo(()=>candidates(saved,examples),[saved,examples])
  const initialLeft=all.find(c=>c.id===initial)??all.find(c=>c.id.startsWith('saved-'))??all.find(c=>c.id==='demo-1')??all[0]
  const initialUnit=initialLeft?.channels[0].unit
  const others=all.filter(c=>c!==initialLeft)
  const compatible=(c:Candidate)=>initialUnit&&c.channels.some(ch=>ch.unit===initialUnit)
  const recorded=others.filter(c=>c.id.startsWith('saved-'))
  const initialRight=recorded.find(compatible)??recorded[0]??others.find(compatible)??others[0]
  const [l,setL]=useState<Selection|null>(()=>initialLeft?pick(initialLeft):null)
  const [r,setR]=useState<Selection|null>(()=>initialRight?pick(initialRight,initialUnit):null)
  const left=all.find(c=>c.id===l?.id),right=all.find(c=>c.id===r?.id)
  const lc=left?.channels.find(ch=>ch.id===l?.channel),rc=right?.channels.find(ch=>ch.id===r?.channel)
  useLayoutEffect(()=>{
    if(l&&!left||r&&!right)close()
  },[l,r,left,right,close])
  return <Sheet title="来源对照" close={close} kind="io-comparison">
    <header className="sheet-head">
      <div><h2>来源对照</h2><small>各来源首帧独立记为 0 ms。手动平移仅用于查看，不代表时钟同步。</small></div>
      <IconBtn label="关闭来源对照" icon={X} onClick={close}/>
    </header>
    <div className="sheet-scroll">
      {left&&right&&lc&&rc?
        <ComparePair key={left.id+'|'+right.id} all={all} left={left} right={right} lc={lc} rc={rc} setL={setL} setR={setR}/>:
        <p className="sheet-caption">至少需要两个含有效记录的示例或快照。</p>}
    </div>
  </Sheet>
}
