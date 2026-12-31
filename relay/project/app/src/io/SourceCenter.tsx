import {ExtensionLaunch} from '../extensions/ExtensionLaunch.tsx'
import {VideoLaunch} from '../media/VideoLaunch.tsx'
import {CooperationLaunch} from '../coop/Launch.tsx'
import {DiagnosticLaunch} from './DiagnosticLaunch.tsx'
import {useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react'
import {Activity,ArrowLeft,ChartSpline,GitCompareArrows,ChevronRight,ClipboardPlus,FlaskConical,History,Trash2} from 'lucide-react'
import {bus,useStateBus} from '../engine.ts'
import type {Device} from '../signal.ts'
import {clockText} from '../signal.ts'
import {formatLogNumber as number} from './logSeries.ts'
import {demoSources,diagnose,type SourceChannel,type SourceSnapshot} from './sourceData.ts'
import {Comparison} from './Comparison.tsx'
import {SourceHistory} from './sourceHistory.ts'
import {sourceCapacity,sourceShelf,maxSources,maxPoints} from './sourceShelf.ts'
import {SourceCapacity} from './SourcePin.tsx'

const kinds={window:'窗口输入',simulation:'模拟板卡',pad:'手柄',serial:'串口',text:'文本',log:'日志'}
const time=(ms:number)=>number(ms)+' ms'
const value=(v:number|null)=>v===null?'—':number(v)
const rateNames={window:'诊断频率',simulation:'诊断频率',pad:'轮询频率',serial:'时间列频率',text:'时间列频率',log:'时间列频率'}

function Timeline({source,channel}:{source:SourceSnapshot;channel:SourceChannel}){
  const points=channel.points
  const [pin,pointTo]=useState<number|null>(null)
  const analysis=useMemo(()=>diagnose(points),[points])
  const match=pin===null?-1:points.findIndex(p=>p.line===pin)
  const index=match<0?points.length-1:match
  const point=points[index]
  const plot=analysis?.plot
  const live=source.origin==='live'
  const sequence=analysis?.sequence
  const issues=[...source.events,...(analysis?.events??[]).filter(item=>
    !source.events.some(other=>other.line===item.line))]
  const locate=(line:number)=>{if(points.some(p=>p.line===line))pointTo(line)}
  const rate=analysis?.rate
  return <div className="io-history">
    <div className="io-chart-head">
      <strong>{channel.name}{channel.unit&&' · '+channel.unit}</strong>
      <span>{points.length.toLocaleString('zh-CN')} 个样本</span>
    </div>
    {point&&plot?<figure>
      <svg viewBox="0 0 720 150" preserveAspectRatio="none" role="img" aria-label={channel.name+' 的采样历史'}
        onClick={e=>{
          const rect=e.currentTarget.getBoundingClientRect()
          if(rect.width)pointTo(points[plot.nearest((e.clientX-rect.left)/rect.width)].line)
        }}>
        {[1,2,3].map(i=><line key={i} x1="0" y1={i*37.5} x2="720" y2={i*37.5} stroke="var(--line)" strokeDasharray="4 4"/>)}
        <path d={plot.path} stroke="var(--accent)" strokeWidth={plot.dense?1.35:2} fill="none" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
        <line x1={plot.x(point.time)*720} x2={plot.x(point.time)*720} y1="0" y2="150" stroke="var(--medium)" vectorEffect="non-scaling-stroke"/>
        <circle cx={plot.x(point.time)*720} cy={plot.y(point.value)*150} r="5" fill="var(--accent)" stroke="var(--panel)" strokeWidth="2"/>
      </svg>
      <figcaption><span>{time(plot.start)}</span><span>范围 {number(plot.low)} 至 {number(plot.high)}</span><span>{time(plot.end)}</span></figcaption>
      <div className="io-cursor">
        <input aria-label="历史记录位置" type="range" value={index} min="0" max={points.length-1} disabled={points.length===1}
          onChange={e=>pointTo(points[e.currentTarget.valueAsNumber].line)}/>
        <button onClick={()=>pointTo(null)} aria-pressed={match<0}>{live?'跟随最新':'末条'}</button>
      </div>
      <div className="io-point" aria-live="off">
        <b>{point.rawValue??String(point.value)} {channel.unit}</b>
        <span>{time(point.time)} · {live||source.kind==='pad'?'样本':'行'} {point.line}</span>
        {point.rawTime!==undefined&&<span>时间原值 {point.rawTime}</span>}
        {point.sequence!==undefined&&<span>序号 {point.sequence}</span>}
        {point.receivedMs!==undefined&&<span>到达 {time(point.receivedMs)}</span>}
        {plot.flags.has(index)&&<em>{plot.flags.get(index)?.join(' · ')}</em>}
      </div>
    </figure>:<p className="io-empty">尚无有效样本。通道停用或等待输入时不填零。</p>}
    <dl className="io-stats">
      <div><dt>{rateNames[source.kind]}</dt><dd>{rate==null?'—':number(rate)+' Hz'}</dd></div>
      <div><dt>间隔中位数</dt><dd>{plot?.median==null?'—':time(plot.median)}</dd></div>
      <div><dt>序号空缺</dt><dd>{sequence?sequence.skipped+' 个 · '+number(100*sequence.ratio)+'%':'—'}</dd></div>
    </dl>
    <section className="io-events" aria-label="历史与异常">
      <h3><History size={15}/>历史与异常</h3>
      {plot&&<p>时刻重复 {plot.duplicates}　倒序 {plot.reversals}　长间隔 {plot.longGaps}</p>}
      {issues.length?<ul>{issues.map((item,i)=>{
        const seek=item.line!==undefined&&points.some(p=>p.line===item.line)
        return <li key={i} data-alert={item.alert}>
          <span>{item.line!==undefined?(live||source.kind==='pad'?'样本 ':'行 ')+item.line:
            item.time!==undefined?time(item.time):'状态'}</span>
          <strong>{item.message}</strong>
          {seek&&<button onClick={()=>locate(item.line!)} aria-label={'定位记录 '+item.line}>定位<ChevronRight size={13}/></button>}
        </li>
      })}</ul>:<p>当前窗口未记录异常。</p>}
    </section>
    <details className="io-basis"><summary>时间基准与诊断依据</summary>
      <p>{source.clock}。{source.note}</p>
      <p>频率按本通道正时间差的中位数估计。缺少间隔或出现时间倒序时不显示频率。至少有 5 个正间隔后，超过中位数 3 倍的间隔会标出。</p>
      <p>序号空缺率为跳过的序号数除以样本数与跳号数之和。没有序号、发生重复或回退时不估算。缺少收发端同步与计数依据，无法确认端到端延迟和硬件丢包率。</p>
      <p>曲线按来源时间绘制，滑块按记录顺序移动。列表保留近期事件和通道最近 16 个异常时刻，不跨来源合并时钟。</p>
    </details>
  </div>
}

function SourceView({source}:{source:SourceSnapshot}){
  const [channel,select]=useState('')
  const selected=source.channels.find(c=>c.id===channel)??source.channels[0]
  return <>
    <div className="io-description">
      <div><h2>{source.name}</h2><span>{source.origin==='demo'?'合成示例':source.origin==='snapshot'?'独立快照':kinds[source.kind]} · {source.identity}</span></div>
      <b>{source.status}</b>
    </div>
    <div className="io-clock"><Activity size={14}/>{source.clock}</div>
    <div className="io-detail">
      <div className="io-tracks">
        <h3>{source.channels.length} 个通道 <span>{source.origin==='live'?'当前值':'末条值'}</span></h3>
        <div role="group" aria-label="诊断通道">
          {source.channels.map(ch=>
            <button key={ch.id} onClick={()=>select(ch.id)} aria-pressed={ch.id===selected?.id}>
              <span>{ch.name}{ch.unit&&<small>{ch.unit}</small>}</span>
              <b>{value(source.origin==='live'?ch.current:ch.points.at(-1)?.value??null)}</b>
            </button>)}
        </div>
      </div>
      {selected?<Timeline key={selected.id} channel={selected} source={source}/>:<p>未定义通道。</p>}
    </div>
  </>
}

function LiveView({device,history}:{device:Device;history:SourceHistory}){
  const [source,show]=useState<SourceSnapshot>()
  useLayoutEffect(()=>{
    let blurred=false,last=-Infinity
    const sample=()=>{
      const paused=blurred||document.hidden||!!document.querySelector('dialog[open]')
      show(history.read(device,bus,Math.round(bus.last.t*1000),paused))
    }
    const blur=()=>{blurred=true;sample()}
    const focus=()=>{blurred=false;sample()}
    const update=bus.liveSubscribe(()=>{
      const now=performance.now()
      if(document.hidden||blurred||now-last<80)return
      last=now;sample()
    })
    const change=bus.subscribe(sample)
    document.addEventListener('visibilitychange',sample)
    window.addEventListener('blur',blur)
    window.addEventListener('focus',focus)
    sample()
    return ()=>{
      update();change();history.pause()
      document.removeEventListener('visibilitychange',sample)
      window.removeEventListener('blur',blur)
      window.removeEventListener('focus',focus)
    }
  },[device,history])
  return source?<SourceView source={source}/>:null
}

export function SourceCenter({device,inputs,close}:{device:Device;inputs?:()=>void;close:()=>void}){
  const {devices}=useStateBus()
  const saved=useSyncExternalStore(sourceShelf.subscribe,sourceShelf.read)
  const [examples]=useState(demoSources)
  const [comparing,compare]=useState(false)
  const [histories]=useState(()=>new Map(devices.map(d=>[d.id,new SourceHistory()])))
  const [sourceId,pick]=useState(()=>saved.length?'saved-'+saved[0].id:'live-'+device.id)
  const [confirm,ask]=useState<'one'|'clear'|null>(null)
  const recent=useRef(saved[0]?.id??0)
  const title=useRef<HTMLHeadingElement>(null)
  const panel=useRef<HTMLDivElement>(null)
  const active=saved.find(row=>'saved-'+row.id===sourceId)
  const example=examples.find((_,i)=>'demo-'+i===sourceId)
  const live=devices.find(d=>'live-'+d.id===sourceId)??device
  const snapshot=active?.source??example
  const choose=(id:string)=>{ask(null);pick(id)}
  useLayoutEffect(()=>{
    title.current?.focus({preventScroll:true})
    return ()=>{histories.forEach(history=>history.clear())}
  },[histories])
  useEffect(()=>{
    const newest=saved[0]?.id
    if(newest&&newest>recent.current){recent.current=newest;choose('saved-'+newest)}
    else if(sourceId.startsWith('saved-')&&!active)choose('live-'+device.id)
  },[saved,active,sourceId,device.id])
  useLayoutEffect(()=>{if(panel.current)panel.current.scrollTop=0},[sourceId])
  // 其他面板改变来源库后，旧确认不能用于清空新的列表。
  useLayoutEffect(()=>ask(null),[saved])
  const remove=()=>{
    if(saved!==sourceShelf.read()){ask(null);return}
    if(confirm==='one'&&active)sourceShelf.remove(active.id)
    else if(confirm==='clear')sourceShelf.clear()
    choose('live-'+device.id)
  }
  const history=histories.get(live.id)??new SourceHistory()
  if(!histories.has(live.id))histories.set(live.id,history)
  return <><article className="panel io-center" aria-label="来源与历史">
    <div className="io-title">
      <button className="io-back" onClick={close} aria-label="返回设备详情"><ArrowLeft size={17}/></button>
      <h2 ref={title} tabIndex={-1}><ChartSpline size={17}/>来源与历史</h2>
      <button className="io-compare" aria-haspopup="dialog" onClick={e=>{e.currentTarget.focus({preventScroll:true});ask(null);compare(true)}}><GitCompareArrows size={14}/>来源对照</button>
      <button className="io-example" onClick={()=>choose('demo-0')}><FlaskConical size={14}/>串口示例</button>
      {inputs&&<button className="io-open" onClick={inputs}><ClipboardPlus size={14}/>输入观察</button>}
    </div>
    <div className="io-tools">
      <label>诊断来源
        <select aria-label="诊断来源" value={sourceId} onChange={e=>choose(e.target.value)}>
          <optgroup label="工作台 · 实时">
            {devices.map(d=><option key={d.id} value={'live-'+d.id}>{d.name}{!d.active?' · 已停用':''}</option>)}
          </optgroup>
          {!!saved.length&&<optgroup label="本页 · 只读快照">{saved.map(row=>
            <option key={row.id} value={'saved-'+row.id}>#{row.id} {row.source.name} · {clockText(new Date(row.addedAt))}</option>)}</optgroup>}
          <optgroup label="内置示例 · 无需设备">{examples.map((s,i)=>
            <option key={i} value={'demo-'+i}>{s.name} · {s.identity}</option>)}</optgroup>
        </select>
      </label>
      <DiagnosticLaunch initial={sourceId}/>
      <CooperationLaunch/>
      <VideoLaunch/>
      <ExtensionLaunch/>
      {active&&<button onClick={()=>ask('one')}><Trash2 size={13}/>移除快照</button>}
      {!!saved.length&&<button onClick={()=>ask('clear')}>清空快照 ({saved.length})</button>}
    </div>
    {confirm&&<div className="io-confirm" role="group" aria-label="确认移除快照">
      <span>{confirm==='one'?'移除当前快照？':'清空本页的全部快照？'}原始文件不受影响。</span>
      <button onClick={()=>ask(null)}>取消</button><button onClick={remove}>{confirm==='one'?'确认移除':'确认清空'}</button>
    </div>}
    <div className="io-scroll" ref={panel}>
      <SourceCapacity saved={saved} capacity={sourceCapacity(saved)}/>
      {snapshot?<SourceView source={snapshot} key={sourceId}/>:<LiveView key={live.id} device={live} history={history}/>}
      <div className="io-lifetime">
        <strong>仅观察 · 不接入映射</strong>
        <p>实时历史只记录选中来源的数值，最多保留近 30 秒，退出来源页即清空。内置示例不连接设备。</p>
        <p>在「输入观察」中停止观察或打开日志，点「加入设备中心」复制快照。关闭输入观察会清除原缓存。最多保留 {maxSources} 份副本，各通道合计最多 {maxPoints.toLocaleString('zh-CN')} 点。刷新、切换工程或离开本页即清空，不写入工程。</p>
      </div>
    </div>
  </article>
  {comparing&&<Comparison saved={saved} examples={examples} initial={sourceId} close={()=>compare(false)}/>}</>
}
