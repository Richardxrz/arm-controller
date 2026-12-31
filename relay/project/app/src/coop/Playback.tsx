import {useEffect,useMemo,useRef,useState,type KeyboardEvent} from 'react'
import {ChevronLeft,ChevronRight,Pause,Play,RotateCcw,CornerDownLeft,ArrowUpRight} from 'lucide-react'
import {IconBtn} from '../ui.tsx'
import {quantities,reasonNames} from './selection.ts'
import {advance,fmt,fractionOf,locate,missing,numeric,traces,upper,windowOf,type Peer,type TimeView} from './review.ts'

type Running={start:number;time:number;speed:number}
type Props={view:TimeView;budget:number;seek:(index:number)=>boolean;edit:(peer:Peer)=>void}
function Plot({plot,offset,length,from,seek}:{plot:ReturnType<typeof traces>[number];offset:number;length:number;from:number;seek:(n:number)=>void}){
  const x=100*fractionOf(offset,length)
  const current=plot.runs.flat().find(p=>p.index===offset)
  return <div className="co-plot" aria-hidden="true" data-runs={plot.runs.length}
    onClick={e=>{
      const box=e.currentTarget.getBoundingClientRect()
      if(box.width)seek(locate((e.clientX-box.left)/box.width,from,length))
    }}>
    <svg preserveAspectRatio="none" viewBox="0 0 500 46">
      {plot.runs.map((run,i)=>run.length===1?
        <path key={i} d={'M'+run[0].x*500+' '+(run[0].y*46)+' h.01'}/>:
        <polyline key={i} points={run.map(p=>String(500*p.x)+','+46*p.y).join(' ')}/>)}
    </svg>
    <i style={{left:x+'%'}}>{current&&<b style={{top:100*current.y+'%'}}/>}</i>
    {!plot.runs.length&&<span>暂无对应读数</span>}
  </div>
}

export function Playback({view,budget,seek,edit}:Props){
  const {cursor,count,initial:frame}=view
  const {reference:a,peers,jointBoundMs,jointWithinBudget}=frame
  const {from,length,to}=windowOf(cursor,count)
  const plots=useMemo(()=>traces(view,from,length),[view.frame,from,length])
  const [running,play]=useState<Running|null>(null)
  const [speed,setSpeed]=useState(1)
  const [notice,report]=useState('')
  const jump=useRef<HTMLInputElement>(null)
  const go=(index:number)=>{play(null);report('');seek(Math.min(count-1,Math.max(0,index)))}
  const playOrPause=()=>{
    report('')
    if(running){play(null);return}
    const next=cursor===count-1?0:cursor
    if(next!==cursor&&!seek(next))return
    play({start:next,time:performance.now(),speed})
  }
  useEffect(()=>{
    if(!running)return
    let last=running.start,old=0,id=0
    const hide=()=>{if(document.hidden){play(null);report('页面已离开前台，回放已暂停。')}}
    const tick=(now:number)=>{
      if(now-old>=1000/30){
        old=now
        const {index,stop}=advance(view,running.start,(now-running.time)*running.speed)
        if(index!==last&&!seek(index)){play(null);return}
        last=index
        if(stop){
          play(null)
          report(stop==='break'?'A 在此断开。点「下一条」进入下一段。':'已到末条。')
          return
        }
      }
      id=requestAnimationFrame(tick)
    }
    id=requestAnimationFrame(tick)
    document.addEventListener('visibilitychange',hide)
    return ()=>{cancelAnimationFrame(id);document.removeEventListener('visibilitychange',hide)}
  },[running,view.frame,seek])
  const keys=(e:KeyboardEvent)=>{
    if(e.target!==e.currentTarget||e.ctrlKey||e.metaKey||e.altKey)return
    const step=e.shiftKey?10:1
    if(e.key==='ArrowLeft')go(cursor-step)
    else if(e.key==='ArrowRight')go(cursor+step)
    else if(e.key==='Home')go(0)
    else if(e.key==='End')go(count-1)
    else if(e.key===' '){if(!e.repeat&&count>1)playOrPause()}
    else return
    e.preventDefault();e.stopPropagation()
  }
  const valid=peers.filter(p=>p.ok).length
  return <section className="co-player" aria-label="按 A 的采样顺序回放，方向键逐条移动，空格播放或暂停"
    tabIndex={0} data-first="" data-cmd="coop-player" onKeyDown={keys}>
    <div className="co-summary">
      <div><b>参考行 {a.line}</b><span>第 {a.segment+1} 段 · {fmt(a.localMs)} ms</span></div>
      <div data-budget={jointBoundMs===null?'pending':jointWithinBudget?'ok':'over'}>
        <strong>{jointBoundMs===null?valid+' / '+peers.length+' 路可对照':jointWithinBudget?'全组在预算内':'部分来源间可能超限'}</strong>
        <span>{jointBoundMs===null?'缺少可靠配对':'两两时差上界 '+upper(jointBoundMs)+' ms'} · 预算 {budget} ms</span>
      </div>
    </div>
    <div className="co-curves">
      {view.sources.map((s,i)=>{
        const b=i?peers[i-1]:null
        const p=b===null?a:b.ok?b:null
        const point=p&&view.atLine(s.slot,p.line)
        const status=view.confidence(s.slot,a.line)!
        return <div className="co-lane" key={s.slot} data-source={s.slot} data-row={p?.line??''}
          data-gap={b&&!b.ok?b.reason:''} title={status.message}>
          <div className="co-field">
            <div><strong className="co-letter">{s.slot}</strong><span>{quantities[s.quantity]}</span></div>
            <b title={p?String(p.value)+' '+s.unit:status.message}>{p?fmt(p.value,4):'—'}<small>{s.unit}</small></b>
          </div>
          <Plot plot={plots[i]} offset={cursor-from} length={length} from={from} seek={go}/>
          <div className="co-read">
            {p&&point?<><b>行 {p.line} · 第 {p.segment+1} 段</b>
              <span title={String(p.localMs)+' ms'}>{fmt(p.localMs)} ms{point.reasons.length?' · '+point.reasons.map(x=>reasonNames[x]).join('、'):''}</span></>:
              <><b>{b&&!b.ok?missing[b.reason]:'—'}</b><span>保持空缺</span></>}
          </div>
          <div className="co-cert">
            {b===null?<><b>参考源</b><span>{s.count.toLocaleString('zh-CN')} 条 · {s.segments} 段</span></>:
             b.ok?<><b title={'A 时间 − 预测时间 '+b.timeDeltaMs+' ms · 时钟误差界 '+b.clockBoundMs+' ms'}>时差 ≤ {upper(b.separationBoundMs)} ms</b>
               <span>{b.valueDelta!==null?'A − '+s.slot+'  '+fmt(b.valueDelta,4)+' '+s.unit:
                 b.differenceIssue==='quantity'?'不同物理量':b.differenceIssue==='unit'?'不同单位':'差值越界'}</span></>:
             <span>{status.message}</span>}
          </div>
          {s.slot!=='A'&&<IconBtn icon={ArrowUpRight} size={15} label={'检查 '+s.slot+' 对时'} onClick={()=>edit(s.slot as Peer)}/>}
        </div>
      })}
    </div>
    <div className="co-scale">
      <span>A 行 {view.sample('A',from).line}</span>
      <span>横轴为 A 的采样顺序 · 每行独立纵轴</span>
      <span>{view.sample('A',to).line}</span>
    </div>
    <input type="range" className="co-seek" min={0} max={count-1} step={1} value={cursor} data-cmd="coop-seek"
      aria-label="联合回放进度" aria-valuetext={'参考行 '+a.line+'，第 '+(cursor+1)+' 条，共 '+count+' 条'}
      disabled={count===1} onChange={e=>go(Number(e.target.value))}/>
    <div className="co-controls">
      <div>
        <IconBtn label="上一条" icon={ChevronLeft} onClick={()=>go(cursor-1)} disabled={cursor===0} data-cmd="coop-prev"/>
        <IconBtn label={running?'暂停联合回放':cursor===count-1?'从头播放':'播放联合回放'} data-cmd="coop-play" className="co-play"
          icon={running?Pause:cursor===count-1?RotateCcw:Play} onClick={playOrPause} disabled={count===1}/>
        <IconBtn label="下一条" icon={ChevronRight} onClick={()=>go(cursor+1)} disabled={cursor===count-1} data-cmd="coop-next"/>
        <select value={speed} aria-label="联合回放倍速" onChange={e=>{play(null);setSpeed(Number(e.target.value))}}>
          {[.25,.5,1,2,4].map(n=><option key={n} value={n}>{n} ×</option>)}
        </select>
        <span>{cursor+1} / {count}</span>
      </div>
      <form onSubmit={e=>{
        e.preventDefault()
        try{
          const row=view.atLine('A',numeric(jump.current!.value,true,true))
          if(!row)throw Error('A 中找不到此行。')
          go(row.index);jump.current!.value=''
        }catch(err){play(null);report((err as Error).message)}
      }}>
        <input ref={jump} inputMode="numeric" autoComplete="off" aria-label="跳转到 A 原始行" placeholder="A 行号" maxLength={12}/>
        <button type="submit" className="mac-plain" data-cmd="coop-go">跳转<CornerDownLeft size={13}/></button>
      </form>
    </div>
    <p className="co-note" role="status">{notice||'点击曲线定位，聚焦图表后可用方向键逐条查看。只显示有依据的配对，不跨空白连线。'}</p>
  </section>
}
