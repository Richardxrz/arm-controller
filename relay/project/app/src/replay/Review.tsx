import {useEffect,useMemo,useState} from 'react'
import {ArrowRight,Download,Maximize2,Minimize2,Play,RotateCcw,SkipForward,X} from 'lucide-react'
import {bus} from '../engine.ts'
import {isDesktop} from '../bridge.ts'
import {joints,palette} from '../signal.ts'
import {IconBtn,tint} from '../ui.tsx'
import {Sheet} from '../mac/Sheet.tsx'
import {analyze,csvReady,seconds,selection,stamp,type Edge} from './analysis.ts'
import {PlaybackButtons,PlaybackOptions} from './Controls.tsx'
import {ReviewPlot} from './ReviewPlot.tsx'
import type {Replay} from './useReplay.ts'

type Props={r:Replay;name:string;focus:number;select:(i:number)=>void}
function degree(n:number,signed=false){
  const text=n.toFixed(2)
  return (signed&&Number(text)>0?'+':'')+(text==='-0.00'?'0.00':text)+'°'
}
export function Review({r,name,focus,select}:Props){
  const {frames,index,range}=r
  const [axis,show]=useState(focus<0?0:focus)
  const [magnify,zoom]=useState(false)
  const [sent,notify]=useState<null|typeof range>(null)
  const zoomed=magnify&&r.partial&&index>=range.a&&index<=range.b
  const stats=useMemo(()=>analyze(frames,range,r.events),[frames,range,r.events])
  const canExport=useMemo(()=>csvReady(frames,range),[frames,range])
  useEffect(()=>{
    if(!sent)return
    if(sent!==range){notify(null);return}
    const timer=window.setTimeout(()=>notify(null),3000)
    return ()=>window.clearTimeout(timer)
  },[sent,range])
  const change=(i:number)=>{show(i);select(i)}
  const close=()=>r.inspect(false)
  const point=(edge:Edge)=>{
    const left=edge==='a'
    const title=left?'起点 A':'终点 B'
    const i=range[edge]
    const canSet=left?index<range.b:index>range.a
    return <div className="rp-pin">
      <button className="rp-go" aria-label={'跳至'+title} title={'跳至'+title+' · 第 '+(i+1)+' 帧 · '+seconds(frames[i].t)}
        onClick={()=>r.jump(i)}><b>{edge.toUpperCase()}</b>{stamp(frames[i].t)}</button>
      <button className="rp-set" aria-label={'设为'+title} aria-keyshortcuts={left?'I':'O'}
        title={canSet?'将当前帧设为'+title:'起点须早于终点'} disabled={!canSet||index===i}
        onClick={()=>r.put(edge,index)}>设{left?' A':' B'}</button>
    </div>
  }
  const next=stats.within.find(e=>e.index>index)??stats.within[0]
  const at=stats.within.find(e=>e.index===index)
  const state=at?(at.kind==='cut'?'分段点':'长间隔后'):index===0?'首帧':index===r.full.b?'末帧':
    index===range.a?'起点 A':index===range.b?'终点 B':r.playing?'播放中':'已暂停'
  const download=()=>{
    const csv=selection(frames,range)
    if(!csv)return
    r.pause()
    bus.export(csv)
    if(!isDesktop)notify(range)
  }
  return <Sheet title="区间复核" kind="rp-review" close={close}>
    <header className="sheet-head" onKeyDown={r.keys}>
      <div><h2>区间复核</h2><small title={name}>{name} · {frames.length.toLocaleString('zh-CN')} 帧</small></div>
      <div>
        <button className="link-action" disabled={!r.partial} onClick={()=>{zoom(false);r.clear()}}>
          <RotateCcw size={13}/>恢复整段</button>
        <IconBtn icon={X} label="关闭区间复核" onClick={close}/>
      </div>
    </header>
    <div className="sheet-scroll" onKeyDown={r.keys}>
      <div className="rp-graph" style={tint(palette[axis])}>
        <div className="rp-graph-top">
          <strong><i/>J{axis} <span>{joints[axis]}</span><b>{degree(frames[index].v[axis])}</b></strong>
          {!r.partial?<span className="rp-tip">拖动 A / B 选段</span>:<button className="rp-magnify" aria-pressed={zoomed}
            onClick={()=>{if(!zoomed)r.jump(range.a);zoom(!zoomed)}}>
            {zoomed?<Minimize2 size={13}/>:<Maximize2 size={13}/>}{zoomed?'查看整段':'放大选段'}
          </button>}
        </div>
        <ReviewPlot r={r} axis={axis} zoom={zoomed}/>
        <div className="rp-control">
          <PlaybackButtons r={r}/>
          <div className="rp-current">
            <strong title={seconds(frames[index].t)}>{stamp(frames[index].t)}</strong>
            <span>第 {index+1} 帧</span><small>{state}</small>
          </div>
          <PlaybackOptions r={r}/>
        </div>
      </div>
      <div className="rp-range">
        {point('a')}
        <div className="rp-duration"><ArrowRight size={14}/><strong>{seconds(stats.duration)}</strong> · {stats.count} 帧</div>
        {point('b')}
      </div>
      {!!next&&<div className="rp-note">
        <span>{[stats.cuts&&stats.cuts+' 处分段',stats.gaps&&stats.gaps+' 处长间隔'].filter(Boolean).join(' · ')}
          {at&&' · 相邻样本间隔 '+seconds(at.dt)}{stats.gaps>0&&!at?'（超过整段中位间隔的 3 倍）':''}</span>
        <button title={'跳至第 '+(next.index+1)+' 帧'} onClick={()=>r.jump(next.index)}><SkipForward size={13}/>下一处</button>
      </div>}
      <table className="rp-stats" aria-label="六轴选段对比">
        <thead><tr><th>关节</th><th>起点 A</th><th>终点 B</th><th>差值 B−A</th><th>最小值</th><th>最大值</th></tr></thead>
        <tbody>{stats.axes.map(({axis:i,first,last,diff,min,max})=>
          <tr key={i} style={tint(palette[i])} data-focus={axis===i} onClick={()=>change(i)}>
            <th><button aria-label={'查看 J'+i+' 曲线'} aria-pressed={axis===i}>
              <i/>J{i}<span>{joints[i]}</span>
            </button></th>
            <td>{degree(first)}</td><td>{degree(last)}</td><td>{degree(diff,true)}</td>
            {[min,max].map((n,k)=><td key={k}>
              <button title={'跳至第 '+(n+1)+' 帧 · '+seconds(frames[n].t)}
                aria-label={'跳至 J'+i+(k?' 最大值':' 最小值')} onClick={()=>r.jump(n)}>
                {degree(frames[n].v[i])}
              </button>
            </td>)}
          </tr>)}</tbody>
      </table>
      <div className="rp-small-stats">
        {[stats.axes[axis].min,stats.axes[axis].max].map((i,k)=><button key={k} onClick={()=>r.jump(i)}>
          J{axis} {k?'最大':'最小'} {degree(frames[i].v[axis])}
        </button>)}
      </div>
      <p className="rp-help"><span>← → 逐帧 · I / O 标记起止 · </span>点关节切换曲线，点极值跳帧。</p>
      {!canExport?<p className="mac-error" role="alert">选段时间取三位小数后会重合，请用项目文件保留原始精度。</p>:
        <p className="sheet-caption" role="status">{sent===range?'已请求下载。':''}CSV 从 A 点计时，时间和角度保留三位小数，不含分段标记。</p>}
    </div>
    <footer className="sheet-tools" onKeyDown={r.keys}>
      <button className="mac-plain" disabled={!canExport} onClick={download}><Download size={15}/>导出选段 CSV</button>
      <button className="mac-primary" onClick={r.watch} title="从 A 点开始在三维视图中回放">
        <Play size={14} fill="currentColor"/>三维回放</button>
    </footer>
  </Sheet>
}
