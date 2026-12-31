import {memo,useCallback,useEffect,useRef,useState} from 'react'
import {Activity,ArrowRight,ChartSpline,Check,ChevronDown,Download,Gamepad2,Pause,Play,RotateCcw,Trash2,X} from 'lucide-react'
import {Sheet} from '../mac/Sheet.tsx'
import {IconBtn} from '../ui.tsx'
import {LogReview} from '../io/LogReview.tsx'
import {isDesktop,saveInputCsv} from '../bridge.ts'
import {axisView,limits,PadTrace,type End,type Reading} from './pad.ts'
import './input.css'

const LogPane=memo(LogReview)
const reasons:Record<End,string>={
  manual:'已停止，缓存只保留到关闭此面板。',
  denied:'此环境没有提供手柄读数或不允许访问。可以改用数据日志。',
  hidden:'窗口失去焦点或已切换页面。观察已停止。',
  disconnect:'选中的手柄已断开。不会自动改用其他设备。',
  invalid:'读数超出范围或通道为空。本次观察已停止。',
  replaced:'通道配置有变或设备时间回退，请重新观察。',
  idle:'未检测到手柄。请检查连接并在当前窗口按下手柄按键。'
}
const format=(v:number)=>Math.abs(v)<.0005?'0.000':v.toFixed(3)
const time=(v:number|null)=>v==null?'—':v.toFixed(1)+' ms'

function Readings({row,zone,presses}:{row:Reading;zone:number;presses:readonly number[]}){
  return <div className="pad-grid" aria-live="off">
    {row.axes.length>0&&<section>
      <h3>摇杆轴 <small>{row.axes.length} 路</small></h3>
      <div className="pad-axis labels"><span>通道</span><span>死区预览</span><span>原值</span><span>预览</span></div>
      {row.axes.map((value,i)=>{
        const filtered=axisView(value,zone)
        return <div className="pad-axis" key={i}>
          <span>A{i}</span>
          <div aria-hidden="true"><i style={{left:(50-zone*50)+'%',width:(100*zone)+'%'}}/>
            <b style={{left:(50+Math.min(0,filtered)*50)+'%',width:Math.abs(filtered)*50+'%'}}/></div>
          <output>{format(value)}</output><output>{format(filtered)}</output>
        </div>
      })}
    </section>}
    {row.buttons.length>0&&<section>
      <h3>按键 <small>{row.pressed.filter(Boolean).length} / {row.pressed.length} 按下 · 本次触发 {presses.reduce((sum,v)=>sum+v,0)} 次</small></h3>
      <div className="pad-keys">
        {row.buttons.map((v,i)=><div key={i} data-down={row.pressed[i]} data-seen={presses[i]>0}
          title={'B'+i+' · 本次触发 '+presses[i]+' 次'} aria-label={'B'+i+' 当前 '+v.toFixed(2)+'，本次触发 '+presses[i]+' 次'}>
          <strong>B{i}{row.pressed[i]?<Check size={12}/>:presses[i]>0?<small>{presses[i]>99?'99+':presses[i]}</small>:null}</strong>
          <span>{v.toFixed(2)}</span>
          <i style={{width:(v*100)+'%'}}/>
        </div>)}
      </div>
    </section>}
  </div>
}
export function InputLab({close,logs}:{close:()=>void;logs:boolean}){
  const [review,setReview]=useState(logs)
  const [incoming,route]=useState<File>()
  const [zone,adjust]=useState(8)
  const [question,confirm]=useState<number|'clear'|'restart'|null>(null)
  const [message,note]=useState('')
  const [problem,warn]=useState('')
  const ticker=useRef(0)
  const draw=useRef(0)
  const cancel=useCallback(()=>{
    clearTimeout(ticker.current);cancelAnimationFrame(draw.current)
    draw.current=0
  },[])
  const trace=useRef<PadTrace|null>(null)
  const [,redraw]=useState(0)
  const repaint=useCallback(()=>redraw(n=>n+1),[])
  const stop=useCallback((reason:End='manual')=>{
    cancel()
    trace.current?.stop(reason);repaint()
  },[repaint,cancel])
  useEffect(()=>{
    function pause(){if(trace.current?.live)stop('hidden')}
    function hidden(){if(document.hidden)pause()}
    function lost(e:GamepadEvent){
      if(trace.current?.live&&trace.current.selected===e.gamepad.index)stop('disconnect')
    }
    window.addEventListener('blur',pause)
    document.addEventListener('visibilitychange',hidden)
    window.addEventListener('gamepaddisconnected',lost)
    return ()=>{
      cancel()
      window.removeEventListener('blur',pause)
      document.removeEventListener('visibilitychange',hidden)
      window.removeEventListener('gamepaddisconnected',lost)
      trace.current=null
    }
  },[stop,cancel])
  function start(slot:number|null=null){
    if(review||document.hidden)return
    cancel()
    note('');warn('')
    const run=new PadTrace(slot)
    trace.current=run
    const begin=performance.now()
    let lastDraw=-Infinity
    // 读取与绘制分开调度。慢绘制时仍能观察键值变化，不补造中间样本。
    const poll=()=>{
      if(run!==trace.current||!run.live)return
      if(document.hidden){stop('hidden');return}
      const now=performance.now()
      try{run.add(navigator.getGamepads(),now)}
      catch{stop('denied');return}
      if(!run.live){cancel();repaint();return}
      if(!run.latest&&now-begin>=30000){stop('idle');return}
      ticker.current=window.setTimeout(poll,run.latest?limits.stepMs+1:175)
      if(run.latest&&!draw.current&&now-lastDraw>=64){
        draw.current=requestAnimationFrame(()=>{
          draw.current=0;lastDraw=performance.now()
          if(run===trace.current&&run.live)repaint()
        })
      }
    }
    poll()
    repaint()
  }
  const data=trace.current
  const row=data?.latest
  const live=data?.live
  const size=data?.size??0
  const act=(choice:number|'clear'|'restart')=>{
    confirm(null)
    if(choice==='clear'){trace.current=null;note('已清空手柄缓存');warn('');repaint()}
    else start(choice==='restart'?null:choice)
  }
  const change=(next:boolean)=>{
    if(next===review)return
    if(live)stop('hidden')
    confirm(null);setReview(next)
  }
  const useSample=(open:boolean)=>{
    if(!data||!size)return
    stop();warn('');note('')
    try{
      const csv=data.export()
      if(open){
        route(new File([csv],'手柄观察-'+(data.selected!+1)+'.csv',{type:'text/csv'}))
        change(true)
      }else{
        saveInputCsv(csv)
        if(!isDesktop)note('已请求下载 CSV。原始读数不受预览死区影响。')
      }
    }catch(e){warn(e instanceof Error?e.message:'读数未能导出，请重试。')}
  }
  const stats=data?.timing()
  let canRead=false
  try{canRead=typeof navigator.getGamepads==='function'}catch{ /* 由当前浏览器决定手柄访问权限 */ }
  return <Sheet title="输入观察" close={close} kind="input-lab">
    <header className="sheet-head">
      <div><h2>输入观察</h2><small>只读 · 与工作台模拟输入分开</small></div>
      <div><IconBtn label="关闭输入观察" icon={X} onClick={close}/></div>
    </header>
    <div className="input-switch" role="group" aria-label="观察内容">
      <button aria-pressed={!review} data-first={!logs?'':undefined} onClick={()=>change(false)}><Gamepad2 size={16}/>手柄观察</button>
      <button aria-pressed={review} data-first={logs?'':undefined} onClick={()=>change(true)}><ChartSpline size={16}/>数据日志</button>
    </div>
    <div className="sheet-scroll lab-scroll" hidden={review}>
      <div className="pad-head">
        <span className="pad-symbol" data-live={!!row}><Gamepad2 size={25}/></span>
        <div><h3>{live?row?'手柄 '+(row.slot+1):'等待手柄输入':data?.reason?'观察已停止':'检查摇杆和按键'}</h3>
          <p className="sheet-caption">{row?(row.standard?'标准布局':'原始布局')+' · '+row.axes.length+' 轴 / '+row.buttons.length+' 键':
            data?.reason?reasons[data.reason]:!canRead?reasons.denied:live?'请按一下手柄上的按键，等待最多 30 秒。':'连接手柄后开始观察，在手柄上按一下任意键。'}</p>
        </div>
        {live?<button className="mac-plain" onClick={()=>stop()}><Pause size={14}/>停止观察</button>:
          <button className="mac-primary" disabled={!canRead||question!==null} onClick={()=>size?confirm('restart'):start()}>
            {size?<RotateCcw size={14}/>:<Play size={14}/>}{size?'重新观察':'开始观察'}</button>}
      </div>
      {data&&row&&data.slots.length>1&&<div className="pad-slots" role="group" aria-label="选择要观察的手柄">
        {data.slots.map(slot=><button className="mac-plain" key={slot} aria-pressed={slot===row.slot}
          onClick={()=>{if(slot!==row.slot){stop();confirm(slot)}}}>手柄 {slot+1}</button>)}
      </div>}
      {question!==null&&<div role="group" className="pad-confirm" aria-label="确认处理缓存">
        <strong>{question==='restart'?'重新观察':question==='clear'?'清空缓存':'切换到手柄 '+(question+1)}会移除已有的 {size} 帧。</strong>
        <button className="mac-plain" onClick={()=>confirm(null)}>取消</button>
        <button className="mac-primary" onClick={()=>act(question)}>确认{question==='clear'?'清空':question==='restart'?'重新观察':'切换'}</button>
      </div>}
      {!size&&<div className="pad-empty">
        <article><Gamepad2 size={18}/><h3>现场读数</h3><p>观察当前窗口能识别的手柄。只在前台轮询，每次记录一台，失焦、切页或断开时停止。</p></article>
        <article><ChartSpline size={18}/><h3>已有数据</h3><p>从本地 CSV 查看各来源的时间、通道值和异常间隔。没有设备时可以打开示例。</p>
          <button className="link-action" onClick={()=>change(true)}>查看数据日志<ArrowRight size={14}/></button></article>
      </div>}
      {!!size&&data&&<>
        <dl className="pad-stats">
          <div><dt>缓存帧数</dt><dd>{size}</dd></div>
          <div><dt>缓存时长</dt><dd>{(data.span/1000).toFixed(2)} s</dd></div>
          <div><dt>轮询间隔 P95</dt><dd>{time(stats?.p95??null)}</dd></div>
          <div><dt>最长间隔</dt><dd>{time(stats?.max??null)}</dd></div>
        </dl>
        {row&&<>
          {!!row.axes.length&&<label className="pad-zone">摇杆死区
            <input aria-label="摇杆死区" type="range" min={0} max={40} step={1} value={zone} onChange={e=>adjust(e.target.valueAsNumber)}/>
            <output>{zone}%</output><span>仅改变预览</span>
          </label>}
          <Readings row={row} zone={zone/100} presses={data.presses}/>
          {row.limited&&<p role="status" className="sheet-caption">只观察前 16 个轴和前 32 个按键。</p>}
        </>}
        <div className="pad-files">
          <button className="mac-plain" onClick={()=>{stop();confirm('clear')}}><Trash2 size={14}/>清空</button>
          <button className="mac-plain" onClick={()=>useSample(false)}><Download size={15}/>导出 CSV</button>
          <button className="mac-primary" onClick={()=>useSample(true)}>在日志中查看<ArrowRight size={14}/></button>
        </div>
        <p className="sheet-caption"><Activity size={13}/> 间隔按浏览器轮询时刻计算，无法据此推断设备采样率。导出或打开日志会停止观察。</p>
      </>}
      {problem&&<p className="mac-error" role="alert">{problem}</p>}
      {message&&<p className="sheet-caption" role="status">{message}</p>}
      <details className="pad-privacy"><summary>观察范围与数据保留<ChevronDown size={14}/></summary>
        <p>只读取手柄前 8 个槽位中选定的一台，保留近 30 秒的轴和按键值。首次选择序号最小的已连接手柄。不会读取按键文本或记录设备名称。手柄数据不会写入项目、改变映射或向设备发送指令。</p>
        <p>按键计数从本次开始观察时累计，短于两次读取间隔的按压可能没有记录。停止后保留缓存，关闭面板时清除。已打开的日志是独立副本。导出时间为开始收到读数后的毫秒数，轴范围为 −1 至 1，按键为 0 至 1。切换窗口后需手动重新开始。</p>
      </details>
    </div>
    <div className="sheet-scroll lab-scroll" hidden={!review}><LogPane incoming={incoming}/></div>
  </Sheet>
}
