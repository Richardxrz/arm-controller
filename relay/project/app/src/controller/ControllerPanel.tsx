import {useLayoutEffect,useRef,useState} from 'react'
import {Activity,ArrowLeft,Cable,ChevronDown,ClipboardList,FlaskConical,Info,Pause,Play,RefreshCw} from 'lucide-react'
import {isDesktop,nativePorts} from '../bridge.ts'
import {describePortError,listNative,observePort,rates,webSerial,type BrowserPort,type PortChoice,type Source} from './ports.ts'
import {demoTrace,parsePaste,WireTrace,wireExample} from './records.ts'
import {ReceivePanel,watchTransport} from './ReceivePanel.tsx'
import {TracePreview} from './TracePreview.tsx'
import {wireStops,type ObservationLog} from '../io/sourceData.ts'

type Stage='overview'|'setup'|'paste'
type Capture={job:AbortController;trace:WireTrace;stop:string;timer:number;timeout:number;lastGood:number}
type Props={cache:{current:WireTrace|null};onLog:(log:ObservationLog)=>void}
const demoRows=wireExample+'\n0,0,22.4,55.0,314\n100,1,22.5,55.1,321\n200,2,22.6,55.3,332'
const title=(t:WireTrace|null,live:boolean)=>!t?'控制器输入':t.kind==='demo'?'内置示例':t.kind==='text'?'粘贴的读数':live?'正在接收':'串口记录'
const hint=(t:WireTrace|null)=>!t?'观察带时间戳的 CSV 读数。数据不会送入关节映射。':t.kind==='demo'?'温湿度与光照 · 合成数据，未连接设备':t.kind==='text'?'本地文本 · 未连接设备':'仅接收 · 关闭输入观察后清空记录'

function FormatHelp(){
  return <details className="wire-help"><summary><Info size={14}/>数据格式与时间说明<ChevronDown size={13}/></summary>
    <p>每行用英文逗号分隔，串口每帧以 LF 或 CRLF 换行。首列为 time_ms、time_us 或 time_s，时间非负，最多精确到微秒。可在第二列加入 32 位无符号序号 seq。</p>
    <pre>{demoRows}</pre>
    <p>后接 1 至 16 列测量值。列名以英文字母开头，可含数字和下划线，最多 24 个字符。可附简短单位，例如 temperature[C]。每行最多 512 字节。遇到新的表头会停止接收，避免把两个时段合并。</p>
    <p>图表按接收顺序排列。典型间隔为最近 31 个正时间差的中位数，有 5 个间隔后才显示。超过当时中位数的 3 倍提示长间隔。时间倒序、重复、序号异常及无效行会使曲线断开。</p>
    <p>不同格式可在「数据日志」中匹配列。观察数据只保留在当前面板中，关闭前请导出。</p>
  </details>
}

export function ControllerPanel({cache,onLog}:Props){
  const [stage,setStage]=useState<Stage>('overview')
  const [trace,show]=useState<WireTrace|null>(()=>cache.current)
  const [note,setNote]=useState('')
  const [warning,warn]=useState('')
  const [text,paste]=useState('')
  const [header,writeHeader]=useState('')
  const [ports,setPorts]=useState<PortChoice[]>([])
  const [key,pick]=useState('')
  const [web,hold]=useState<BrowserPort|null>(null)
  const [rate,setRate]=useState(115200)
  const [phase,setPhase]=useState<'idle'|'choosing'|'opening'|'reading'|'closing'>('idle')
  const [confirmed,consent]=useState(false)
  const [epoch,update]=useState(0)
  const [,refresh]=useState(0)
  const selection=useRef<AbortController|null>(null)
  const current=useRef<Capture|null>(null)
  const live=phase==='reading'||phase==='opening'||phase==='closing'
  const occupied=phase!=='idle'
  const api=isDesktop?null:webSerial()
  const available=isDesktop?!!nativePorts():!!api
  const chosen=isDesktop?!!key:!!web
  const replace=!!cache.current?.size&&cache.current.kind!=='demo'
  const canReplace=!replace||confirmed
  const keep=(item:WireTrace|null)=>{
    cache.current=item;show(item);update(n=>n+1)
  }
  function resetSelection(){
    selection.current?.abort();selection.current=null
    hold(null);pick('');setPorts([])
  }
  function navigate(next:Stage){
    resetSelection();consent(false);setNote('');warn('');setStage(next);setPhase('idle')
  }
  function stop(reason='已停止接收。'){
    const capture=current.current
    if(!capture||capture.stop)return
    capture.stop=reason
    clearInterval(capture.timer)
    clearTimeout(capture.timeout)
    setPhase('closing')
    capture.job.abort()
  }
  useLayoutEffect(()=>{
    const blur=()=>stop('窗口不在前台，接收已停止。')
    const hidden=()=>{if(document.hidden)blur()}
    window.addEventListener('blur',blur)
    window.addEventListener('pagehide',blur)
    document.addEventListener('visibilitychange',hidden)
    return ()=>{
      window.removeEventListener('blur',blur)
      window.removeEventListener('pagehide',blur)
      document.removeEventListener('visibilitychange',hidden)
      selection.current?.abort()
      selection.current=null
      const cap=current.current
      current.current=null
      if(cap){
        clearInterval(cap.timer);clearTimeout(cap.timeout)
        cap.job.abort();cap.trace.finish()
        if(cap.trace.size){wireStops.set(cap.trace,'background');cache.current=cap.trace}
      }
    }
  },[cache])
  async function choose(){
    if(occupied||current.current)return
    resetSelection();warn('');setNote('')
    const query=new AbortController()
    selection.current=query
    setPhase('choosing')
    try{
      if(isDesktop){
        const bridge=nativePorts()
        if(!bridge)throw Error('桌面桥接尚未就绪。')
        const options=await listNative(bridge,query.signal)
        if(query.signal.aborted)return
        setPorts(options)
        if(!options.length)setNote('没有找到可用串口。可检查连接后刷新，或先体验示例。')
      }else{
        if(!api)throw Error('当前浏览器没有提供串口选择，可使用 Windows 桌面版。')
        const port=await api.requestPort()
        if(!query.signal.aborted)hold(port)
      }
    }catch(e){if(!query.signal.aborted)warn(describePortError(e))}
    finally{
      if(selection.current===query){selection.current=null;setPhase('idle')}
    }
  }
  function analyze(){
    if(!canReplace)return
    try{
      const result=parsePaste(text,header)
      navigate('overview');keep(result);paste('')
      setNote('已读取 '+result.stats.received+' 帧。'+(result.stats.invalid?'无效行见异常记录。':''))
    }catch(e){warn((e as Error).message)}
  }
  async function start(){
    if(!chosen||!canReplace||occupied||current.current||document.hidden)return
    warn('');setNote('')
    let draft:WireTrace
    try{draft=new WireTrace('port',header)}catch(e){warn((e as Error).message);return}
    const bridge=nativePorts()
    const source:Source|undefined=isDesktop?(bridge&&key?{type:'native',bridge,key}:undefined):web?{type:'web',port:web}:undefined
    if(!source){warn('请重新选择串口。');return}
    const cap:Capture={job:new AbortController(),trace:draft,stop:'',timer:0,timeout:0,lastGood:performance.now()}
    current.current=cap;setPhase('opening')
    cap.timeout=window.setTimeout(()=>stop('打开等待超时，已取消本次接收。'),10000)
    let issue=''
    try{
      await observePort(source,rate,{
        begin(meter){
          if(current.current!==cap||cap.job.signal.aborted)return
          clearTimeout(cap.timeout)
          watchTransport(draft,meter)
          setStage('overview');show(draft);update(n=>n+1);setPhase('reading')
          cap.lastGood=performance.now()
          let seen=-1
          cap.timer=window.setInterval(()=>{
            if(current.current!==cap||cap.job.signal.aborted)return
            if(performance.now()-cap.lastGood>30000){stop('30 秒未收到有效记录，接收已停止。');return}
            if(seen!==draft.stats.bytes){seen=draft.stats.bytes;refresh(n=>n+1)}
          },120)
        },
        consume(chunk){
          if(current.current!==cap||cap.job.signal.aborted)return
          if(document.hidden){stop('页面已隐藏，接收已停止。');return}
          const now=performance.now(),before=draft.stats.received
          draft.append(chunk,now)
          if(draft.stats.received!==before)cap.lastGood=now
        }
      },cap.job.signal)
    }catch(e){issue=describePortError(e)}
    finally{
      clearInterval(cap.timer);clearTimeout(cap.timeout)
      if(current.current===cap){
        current.current=null
        draft.finish();setPhase('idle');resetSelection();consent(false)
        wireStops.set(draft,issue?'failed':/超时|未收到/.test(cap.stop)?'timeout':
          /隐藏|前台/.test(cap.stop)?'background':'stopped')
        if(draft.size||(!cache.current&&draft.hasBytes)){
          keep(draft);setStage('overview')
        }else{
          show(cache.current)
          if(!draft.size&&draft.incidents.length&&!issue)issue=draft.incidents[0].description
          if(!draft.size&&cache.current)setNote('没有收到有效记录，已保留原数据。')
        }
        if(issue)warn(issue)
        if(draft.size||!cache.current)setNote(cap.stop||(!issue?'本次接收已结束。':''))
        else if(cap.stop)setNote(cap.stop+' 未取得有效帧，原记录已保留。')
      }
    }
  }
  const overview=stage==='overview'
  const serial=stage==='setup'
  const inDemo=trace?.kind==='demo'
  const preview=()=>{navigate('overview');keep(demoTrace())}
  return <div className="wire-panel" data-stage={stage}>
    <div className="wire-head">
      <span className={'wire-sign'+(phase==='reading'?' online':'')}>
        {overview&&inDemo?<FlaskConical size={20}/>:stage==='paste'||(overview&&trace?.kind==='text')?<ClipboardList size={20}/>:<Cable size={20}/>}
      </span>
      <div>
        <h3>{overview?title(trace,phase==='reading'):serial?'串口接收':'粘贴数据'}</h3>
        <p>{overview?hint(trace):serial?(isDesktop?'Qt 6 · 只接收，不发送指令':'浏览器 · 手动授权后接收'):'按时间列读取控制器文本，原始文件不会改变。'}</p>
      </div>
      {live?<button className="mac-plain" disabled={phase==='closing'} onClick={()=>stop()}><Pause size={14}/>{phase==='closing'?'正在停止':phase==='opening'?'取消打开':'停止接收'}</button>:
        !overview?<button className="mac-plain" onClick={()=>navigate('overview')}><ArrowLeft size={14}/>返回</button>:
        <div className="wire-buttons">
          <button className="mac-plain" onClick={()=>navigate('paste')}><ClipboardList size={15}/>粘贴数据</button>
          <button className="mac-primary" onClick={()=>navigate('setup')}><Cable size={15}/>串口接收</button>
        </div>}
    </div>
    {overview&&!trace&&<section className="wire-start">
      <div><span className="wire-tag"><FlaskConical size={14}/>离线示例</span>
        <h3>温湿度与光照</h3><p>用 120 帧合成读数检查曲线、长间隔和序号跳变，无需连接设备。</p>
        <button className="mac-plain" onClick={preview}><Play size={13}/>查看示例</button></div>
      <svg aria-hidden="true" viewBox="0 0 250 102" preserveAspectRatio="xMidYMid meet">
        {[18,49,80].map((y,i)=><path key={i} d={'M2 '+y+'H248'} fill="none" stroke="currentColor" strokeWidth=".8" strokeOpacity=".18" strokeDasharray="3 4"/>)}
        {[1,0].map(i=><polyline key={i} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.1" opacity={i ? .36 : .9}
          points={Array.from({length:80},(_,j)=>[4+j*3.07,48+Math.sin(j*.114+2.6*i)*24+Math.cos(j*.31+i)*8+9*i].join(',')).join(' ')}/>)}
        <path stroke="currentColor" d="M171 5V95" strokeDasharray="3 4" opacity=".55"/>
        <circle cx="171" cy="40" r="4" fill="currentColor"/>
      </svg>
    </section>}
    {!overview&&<section className="wire-form">
      {serial?<><div className="wire-port">
        <div><label htmlFor="wire-key">输入端口</label>
          <div className="wire-select-row">
            {isDesktop?<select id="wire-key" value={key} disabled={!ports.length||occupied} onChange={e=>pick(e.target.value)}>
              <option value="">{ports.length?'选择端口':'请先查找端口'}</option>
              {ports.map(port=><option key={port.key} value={port.key}>{port.name}</option>)}
            </select>:<span className="wire-choice" id="wire-key">{web?'已授权选择，尚未打开':available?'尚未选择':'当前环境未提供串口'}</span>}
            <button className="mac-plain" disabled={!available||occupied} onClick={choose}><RefreshCw size={13}/>{phase==='choosing'?'正在选择':isDesktop?'查找端口':web?'重新选择':'选择串口'}</button>
          </div>
        </div>
        <div><label htmlFor="wire-rate">波特率</label><select id="wire-rate" disabled={occupied} value={rate} onChange={e=>setRate(+e.target.value)}>{rates.map(v=><option key={v} value={v}>{v}</option>)}</select></div>
      </div>
      {!available&&<p className="wire-message">当前环境无法选择串口。可在 Windows 桌面版操作，或返回粘贴已有读数。</p>}
      <p>8 个数据位、无校验、1 个停止位，不使用流控。打开串口可能使部分开发板复位。请只选择允许接入的测试设备。失焦或切页会停止接收，断开后须手动重选。</p>
      </>:<label>原始文本<textarea aria-label="控制器原始文本" spellCheck={false} rows={5} placeholder={demoRows} value={text} onChange={e=>paste(e.target.value)} /></label>}
      <label>列名 <small>只有数据不带表头时才需要填写</small>
        <input aria-label="手动指定控制器表头" type="text" spellCheck={false} placeholder={wireExample} value={header} maxLength={512} disabled={occupied} onChange={e=>writeHeader(e.target.value)}/>
      </label>
      {replace&&<label className="wire-check"><input type="checkbox" disabled={occupied} checked={confirmed} onChange={e=>consent(e.target.checked)}/>成功读取后替换已有的 {cache.current!.size} 帧记录</label>}
      <div className="wire-buttons">
        <span>{serial?'仅接收换行分隔的数字 CSV':'最多 256 KiB · 4096 帧'}</span>
        {serial?<button className="mac-primary" onClick={start} disabled={!chosen||!canReplace||occupied}><Play size={14}/>{phase==='opening'?'正在打开':'开始接收'}</button>:
          <button className="mac-primary" onClick={analyze} disabled={!text.trim()||!canReplace}><Activity size={15}/>检查数据</button>}
      </div>
    </section>}
    {note&&<p className="wire-message" role="status">{note}</p>}
    {warning&&<p className="wire-message error" role="alert">{warning}</p>}
    {overview&&trace?.kind==='port'&&<ReceivePanel key={'wire'+epoch} trace={trace} active={phase==='reading'}/>}
    {overview&&trace&&<TracePreview key={epoch} trace={trace} live={live} warn={warn} onLog={onLog} clear={()=>{keep(null);navigate('overview')}}/>}
    <FormatHelp/>
  </div>
}
