import {memo,useCallback,useLayoutEffect,useRef,useState} from 'react'
import {Activity,ArrowRight,ChartSpline,Check,ChevronDown,Download,Gamepad2,Joystick,Pause,Play,RotateCcw,Trash2,X} from 'lucide-react'
import {Sheet} from '../mac/Sheet.tsx'
import {IconBtn} from '../ui.tsx'
import {LogReview} from '../io/LogReview.tsx'
import {isDesktop,saveInputCsv} from '../bridge.ts'
import {axisView,limits,PadTrace,type End,type Reading} from './pad.ts'
import {demoTrace} from '../controller/records.ts'
import {ControllerPanel} from '../controller/ControllerPanel.tsx'
import {ExamplePad} from './ExamplePad.tsx'
import {PadChecks} from './PadChecks.tsx'
import {SourcePin} from '../io/SourcePin.tsx'
import {padSource} from '../io/sourceData.ts'

type Page='pad'|'controller'|'logs'
const pages=[
  {key:'pad',name:'手柄观察',icon:Gamepad2},
  {key:'controller',name:'自定义控制器',icon:Joystick},
  {key:'logs',name:'数据日志',icon:ChartSpline}
] as const

const LogPane=memo(LogReview)
const reasons:Record<End,string>={
  manual:'已停止。可查看或导出缓存，也可重新观察。',
  denied:'此环境没有提供手柄读数或不允许访问。可以改用数据日志。',
  hidden:'窗口失去焦点或已切页。返回后请手动重新观察。',
  disconnect:'选中的手柄已断开。请重新连接，再手动观察。',
  invalid:'读数或通道异常。请检查连接后重新观察。',
  replaced:'通道配置有变或设备时间回退，请重新观察。',
  idle:'等待已超时。请检查连接，开始观察后按下手柄按键。'
}
const format=(v:number)=>Math.abs(v)<.0005?'0.000':v.toFixed(3)
const time=(v:number|null)=>v==null?'—':v.toFixed(1)+' ms'

function Readings({row,zone,data}:{row:Reading;zone:number;data:PadTrace}){
  const {presses,axisActivity,keyActivity}=data
  return <div className="pad-grid" aria-live="off">
    {row.axes.length>0&&<section>
      <h3>摇杆轴 <small>{row.axes.length} 路</small></h3>
      <div className="pad-axis labels"><span>通道</span><span>死区预览</span><span>原值</span><span>预览</span></div>
      {row.axes.map((value,i)=>{
        const filtered=axisView(value,zone)
        return <div className="pad-axis" key={i} data-active={axisActivity.seen[i]}>
          <span aria-label={'A'+i+(axisActivity.seen[i]?' 本次有变化':' 尚未检测到变化')} title={axisActivity.seen[i]?'本次有变化':'尚未检测到变化'}>A{i}</span>
          <div aria-hidden="true"><i style={{left:(50-zone*50)+'%',width:(100*zone)+'%'}}/>
            <b style={{left:(50+Math.min(0,filtered)*50)+'%',width:Math.abs(filtered)*50+'%'}}/></div>
          <output>{format(value)}</output><output>{format(filtered)}</output>
        </div>
      })}
    </section>}
    {row.buttons.length>0&&<section>
      <h3>按键 <small>{row.pressed.filter(Boolean).length} / {row.pressed.length} 按下 · 本次触发 {presses.reduce((sum,v)=>sum+v,0)} 次</small></h3>
      <div className="pad-keys">
        {row.buttons.map((v,i)=><div key={i} data-down={row.pressed[i]} data-seen={presses[i]>0} data-active={keyActivity.seen[i]}
          title={'B'+i+(keyActivity.seen[i]?' · 本次有活动':'')+' · 触发 '+presses[i]+' 次'} aria-label={'B'+i+' 当前 '+v.toFixed(2)+(keyActivity.seen[i]?'，本次有活动':'')+'，本次触发 '+presses[i]+' 次'}>
          <strong>B{i}{row.pressed[i]?<Check size={12}/>:presses[i]>0?<small>{presses[i]>99?'99+':presses[i]}</small>:null}</strong>
          <span>{v.toFixed(2)}</span>
          <i style={{width:(v*100)+'%'}}/>
        </div>)}
      </div>
    </section>}
  </div>
}
export function InputLab({close,logs,initialController=false,initialDemo=false}:{close:()=>void;logs:boolean;initialController?:boolean;initialDemo?:boolean}){
  const [page,setPage]=useState<Page>(initialController?'controller':logs?'logs':'pad')
  const [demo,showDemo]=useState(initialDemo&&!initialController&&!logs)
  const tabs=useRef<HTMLDivElement>(null)
  const pane=useRef<HTMLDivElement>(null)
  const demoButton=useRef<HTMLButtonElement>(null)
  const restoreDemo=useRef(false)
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
  const [initialTrace]=useState(()=>initialController&&initialDemo?demoTrace():null)
  const controllerCache=useRef(initialTrace)
  const [,redraw]=useState(0)
  const repaint=useCallback(()=>redraw(n=>n+1),[])
  const stop=useCallback((reason:End='manual')=>{
    cancel()
    trace.current?.stop(reason);repaint()
  },[repaint,cancel])
  useLayoutEffect(()=>{
    if(page==='pad'&&pane.current){
      pane.current.scrollTop=0
      if(!demo&&restoreDemo.current){
        demoButton.current?.focus({preventScroll:true})
        demoButton.current?.scrollIntoView({block:'nearest'})
      }
    }
    restoreDemo.current=false
  },[page,demo])
  useLayoutEffect(()=>()=>{cancel();trace.current=null},[cancel])
  const running=!!trace.current?.live
  useLayoutEffect(()=>{
    if(!running)return
    function pause(){if(trace.current?.live)stop('hidden')}
    function hidden(){if(document.hidden)pause()}
    function lost(e:GamepadEvent){
      if(trace.current?.live&&trace.current.selected===e.gamepad?.index)stop('disconnect')
    }
    window.addEventListener('blur',pause)
    window.addEventListener('pagehide',pause)
    document.addEventListener('visibilitychange',hidden)
    window.addEventListener('gamepaddisconnected',lost)
    return ()=>{
      window.removeEventListener('blur',pause)
      window.removeEventListener('pagehide',pause)
      document.removeEventListener('visibilitychange',hidden)
      window.removeEventListener('gamepaddisconnected',lost)
    }
  },[running,stop])
  function start(slot:number|null=null){
    if(page!=='pad'||demo||document.hidden)return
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
      let pads
      try{pads=navigator.getGamepads()}
      catch{stop('denied');return}
      try{run.add(pads,now)}
      catch{stop('invalid');return}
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
  const size=data?.size??0
  const act=(choice:number|'clear'|'restart')=>{
    confirm(null)
    if(choice==='clear'){trace.current=null;note('已清空手柄缓存');warn('');repaint()}
    else start(choice==='restart'?null:choice)
  }
  const change=(next:Page)=>{
    tabs.current?.querySelector<HTMLButtonElement>('[data-page="'+next+'"]')?.focus({preventScroll:true})
    if(next===page)return
    if(trace.current?.live)stop('hidden')
    confirm(null)
    showDemo(false)
    setPage(next)
  }
  const leaveDemo=()=>{
    restoreDemo.current=true
    showDemo(false)
  }
  const openLog=(file:File)=>{
    route(file)
    change('logs')
  }
  const useSample=(open:boolean)=>{
    if(!data||!size||page!=='pad'||demo)return
    stop();warn('');note('')
    try{
      const csv=data.export()
      if(open){
        openLog(new File([csv],'手柄观察-'+(data.selected!+1)+'.csv',{type:'text/csv'}))
      }else{
        saveInputCsv(csv)
        if(!isDesktop)note('已请求下载 CSV。原始读数不受预览死区影响。')
      }
    }catch(e){warn(e instanceof Error?e.message:'读数未能导出，请重试。')}
  }
  const stats=page==='pad'&&!demo?data?.timing():undefined
  let canRead=false
  if(page==='pad'&&!demo){
    try{canRead=typeof navigator.getGamepads==='function'}catch{ /* 由当前浏览器决定手柄访问权限 */ }
  }
  const exampleEntry=!running&&<button ref={demoButton} className="link-action" disabled={question!==null}
    onClick={()=>showDemo(true)}>体验示例<ArrowRight size={14}/></button>
  return <Sheet title="输入观察" close={demo?leaveDemo:close} kind="input-lab">
    <header className="sheet-head">
      <div><h2>输入观察</h2><small data-example={demo}>{demo?'体验示例 · 仅模拟，未读取手柄':'只读 · 与工作台模拟输入分开'}</small></div>
      <div><IconBtn label="关闭输入观察" icon={X} onClick={close}/></div>
    </header>
    <div className="input-switch" role="group" aria-label="观察内容" ref={tabs}
      onKeyDown={e=>{
        if(e.ctrlKey||e.metaKey||e.altKey)return
        const focus=(e.target as HTMLElement).closest('button')?.dataset.page
        const at=pages.findIndex(p=>p.key===(focus??page))
        const i=e.key==='ArrowLeft'?(at+pages.length-1)%pages.length:e.key==='ArrowRight'?(at+1)%pages.length:
          e.key==='Home'?0:e.key==='End'?pages.length-1:-1
        if(i>=0){e.preventDefault();change(pages[i].key)}
      }}>
      {pages.map(({key,name,icon:Icon})=><button key={key} data-page={key} aria-pressed={page===key}
        data-first={page===key?'':undefined} onClick={()=>change(key)}><Icon size={16}/>{name}</button>)}
    </div>
    {page==='pad'&&<div className="sheet-scroll lab-scroll" ref={pane}>
      {demo?<ExamplePad cached={size} leave={leaveDemo}/>:<>
      <div className="pad-head">
        <span className="pad-symbol" data-live={!!row}><Gamepad2 size={25}/></span>
        <div><h3>{running?row?'手柄 '+(row.slot+1):'等待手柄输入':data?.reason?'观察已停止':'检查摇杆和按键'}</h3>
          <p className="sheet-caption">{row?(row.standard?'标准布局':'原始布局')+' · '+row.axes.length+' 轴 / '+row.buttons.length+' 键':
            data?.reason?reasons[data.reason]:!canRead?reasons.denied:running?'请按一下手柄上的按键，等待最多 30 秒。':'连接手柄后开始观察，按下任意手柄键。'}</p>
        </div>
        {running?<button className="mac-plain" onClick={()=>stop()}><Pause size={14}/>停止观察</button>:
          <button className="mac-primary" disabled={!canRead||question!==null} onClick={()=>size?confirm('restart'):start()}>
            {size?<RotateCcw size={14}/>:<Play size={14}/>}{size?'重新观察':'开始观察'}</button>}
      </div>
      <PadChecks data={data} canRead={canRead}/>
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
        <article><Gamepad2 size={18}/><h3>{running?'等待连接':'没有手柄也能试'}</h3>
          {running?<p>请在当前窗口按一下手柄键。选中后只观察一台，失焦、切页或断开都会停止。</p>:<>
            <p>拖动模拟摇杆，切换按键或调整死区。示例不会访问设备或写入观察缓存。</p>
            {exampleEntry}
          </>}
        </article>
        <article><ChartSpline size={18}/><h3>已有数据</h3><p>从本地 CSV 查看来源、通道值和异常间隔。也可以使用内置日志示例。</p>
          <button className="link-action" onClick={()=>change('logs')}>查看数据日志<ArrowRight size={14}/></button></article>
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
          <Readings row={row} zone={zone/100} data={data}/>
          {row.limited&&<p role="status" className="sheet-caption">只观察前 16 个轴和前 32 个按键。</p>}
        </>}
        <div className="pad-files">
          <button className="mac-plain" onClick={()=>{stop();confirm('clear')}}><Trash2 size={14}/>清空</button>
          <button className="mac-plain" onClick={()=>useSample(false)}><Download size={15}/>导出 CSV</button>
          <button className="mac-primary" onClick={()=>useSample(true)}>在日志中查看<ArrowRight size={14}/></button>
        </div>
        <p className="sheet-caption"><Activity size={13}/> 保留最近 30 秒，关闭输入观察时清除。{data.total>size?'更早的读数已移除。':''}
          {running?'导出或打开日志会停止观察。':'缓存来自手柄 '+(data.selected!+1)+'。'}</p>
        {!running&&question===null&&<SourcePin scope="当前手柄缓存" build={()=>padSource(data)}/>}
        {!running&&exampleEntry}
      </>}
      {problem&&<p className="mac-error" role="alert">{problem}</p>}
      {message&&<p className="sheet-caption" role="status">{message}</p>}
      <details className="pad-privacy"><summary>观察范围与数据保留<ChevronDown size={14}/></summary>
        <p>只读取手柄前 8 个槽位中选定的一台，保留近 30 秒的轴和按键值。首次选择序号最小的已连接手柄。不会读取按键文本或记录设备名称。手柄数据不会写入项目、改变映射或向设备发送指令。</p>
        <p>圆点标记有变化的轴和压力键，按键角标显示本次观察到的按下次数。短于两次读取间隔的按压可能漏记。间隔按浏览器轮询时刻计算，不能据此推断设备采样率。</p>
        <p>停止后保留缓存，关闭面板时清除。已打开的日志是独立副本。导出时间从首次读数起计，单位为毫秒。轴范围为 −1 至 1，按键为 0 至 1。切换窗口后需手动重新开始。</p>
      </details>
      </>}
    </div>}
    {page==='controller'&&<div className="sheet-scroll lab-scroll"><ControllerPanel cache={controllerCache} onLog={openLog}/></div>}
    <div className="sheet-scroll lab-scroll" hidden={page!=='logs'}><LogPane incoming={incoming}/></div>
  </Sheet>
}
