import {useState,useSyncExternalStore} from 'react'
import {Check,Copy,Gauge,Layers3,Sparkles,X,Zap} from 'lucide-react'
import {Sheet} from './mac/Sheet.tsx'
import {IconBtn} from './ui.tsx'
import {displayPerf,displayNames,type DisplayMode} from './displayPerf.ts'
import {version} from './version.ts'

const options=[
  ['auto',Sparkles,'持续卡顿时自动减轻渲染负担，画面稳定后恢复细节。'],
  ['smooth',Zap,'运动时降低绘制分辨率，简化阴影和玻璃动效。适合高缩放或拖动卡顿时使用。'],
  ['detail',Layers3,'运动时也保留完整分辨率。适合近看模型和截图。']
] as const
const short=(n:number)=>n.toFixed(1)
const measure=()=>({...displayPerf.stats(),series:displayPerf.series()})
type RecordView=ReturnType<typeof measure>
const renderer=(s:RecordView)=>s.backend==='webgl'?'WebGL 2':s.backend==='cpu'?'CPU 绘制':'等待绘制'
function summary(s:RecordView){
  const values=[
    'Relay '+version+' · 画面性能',
    [displayNames[s.mode],renderer(s),s.ratio?s.ratio.toFixed(2)+'× 绘制比例':'',s.simple?'简化背景与阴影':''].filter(Boolean).join(' · '),
    s.fps?short(s.fps)+' FPS · 间隔 P95 '+short(s.gap95)+' ms · 提交 P95 '+short(s.submit95)+' ms':'前台样本不足',
    s.count+' 个间隔中 '+s.slow+' 个超过 50 ms'
  ]
  return values.join('\n')
}
function FrameChart({sample:s}:{sample:RecordView}){
  const max=Math.max(65,...s.series)
  const y=(n:number)=>62-n/max*59
  return <div className="frame-chart">
    <div className="frame-chart-title"><span>前台帧间隔</span><small>近 5 秒 · 每 100 ms 取最大值</small></div>
    <svg viewBox="0 0 350 66" role="img" aria-label={'超过 50 毫秒的帧间隔有 '+s.slow+' 个'}>
      <path d={'M0 '+y(50)+'H313'} stroke="currentColor" strokeDasharray="2 3" opacity=".45"/>
      <text x="349" y={Math.max(10,y(50)+3)} fill="currentColor" textAnchor="end">50 ms</text>
      {s.series.map((n,i)=>n>0&&<rect key={i} x={6.25*i} width="4.2" rx="2" y={y(n)} height={Math.max(1,62-y(n))} fill={n>50?'var(--warn)':'var(--accent)'} opacity={n>50?1:.77}/>)}
    </svg>
    <div className="frame-count"><span>{s.count} 个间隔</span><span>超过 50 ms <b>{s.slow}</b> 次</span></div>
  </div>
}
export function DisplayPanel({close}:{close:()=>void}){
  // 打开后弹窗会让工作台主动降频，诊断只展示打开前的前台表现。
  const [sample]=useState(measure)
  const mode=useSyncExternalStore(displayPerf.subscribe,displayPerf.current)
  const [temporary,setTemporary]=useState(displayPerf.temporary)
  const [copied,copy]=useState<'ready'|'ok'|'manual'>('ready')
  const choose=(m:DisplayMode)=>{
    displayPerf.setMode(m)
    setTemporary(displayPerf.temporary)
  }
  const share=async()=>{
    try{await navigator.clipboard.writeText(summary(sample));copy('ok')}
    catch{copy('manual')}
  }
  return <Sheet title="画面性能" close={close} kind="display-panel">
    <header className="sheet-head">
      <div><h2>画面性能</h2><small>仅调整这台设备的显示效果</small></div>
      <IconBtn label="关闭" icon={X} onClick={close}/>
    </header>
    <div className="sheet-scroll">
      <div role="group" aria-label="绘制偏好" className="display-options">
        {options.map(([id,Icon])=><button key={id} onClick={()=>choose(id)} aria-pressed={mode===id}
          data-first={mode===id?'':undefined}><Icon size={15}/>{displayNames[id]}</button>)}
      </div>
      <p className="sheet-caption display-tip" aria-live="polite">{options.find(([id])=>id===mode)?.[2]}
        {temporary&&<strong> 当前选择仅本次生效。</strong>}</p>
      <div className="frame-info"><Gauge size={15}/>打开前的工作台
        <span>{displayNames[sample.mode]}{sample.simple&&sample.mode==='auto'?'（已简化）':''} · {renderer(sample)}</span>
      </div>
      {sample.fps>0?<><div className="frame-metrics">
        <div><small>平均帧率</small><strong>{short(sample.fps)} <small>FPS</small></strong></div>
        <div><small>帧间隔 P95</small><strong>{short(sample.gap95)} <small>ms</small></strong></div>
        <div><small>绘制比例</small><strong>{sample.ratio.toFixed(2)}<small> ×</small></strong></div>
      </div><FrameChart sample={sample}/>
      <p className="sheet-caption">仅统计三维画面提交，设备采样率单独显示。95% 的帧间隔不超过 {short(sample.gap95)} ms。切换模式后，回到工作台拖动几秒再查看。</p></>:
        <p className="sheet-caption frame-wait">前台样本还不够。请回到工作台拖动模型几秒，再打开此面板。</p>}
      {copied==='manual'&&<textarea aria-label="性能摘要" value={summary(sample)} readOnly onFocus={e=>e.target.select()}/>}
    </div>
    <div className="sheet-tools">
      <button className="mac-plain" onClick={share} disabled={!sample.fps}>
        {copied==='ok'?<Check size={14}/>:<Copy size={14}/>}{copied==='ok'?'已复制':'复制摘要'}
      </button>
      <button className="mac-primary" onClick={close}>完成</button>
    </div>
  </Sheet>
}
