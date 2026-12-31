import {useEffect,useMemo,useRef,useState,useSyncExternalStore,type CSSProperties} from 'react'
import {CloudSun,Droplets,FileUp,ShieldCheck,SunMedium,Thermometer,X} from 'lucide-react'
import {diagnosticSample} from '../io/diagnosticSeries.ts'
import {prepareImport} from '../io/observationJob.ts'
import type {SourceSnapshot} from '../io/sourceData.ts'
import {sourceShelf} from '../io/sourceShelf.ts'
import {choices,formatReading,summarize,type Reading} from './readings.ts'
import {quantityText,statText} from './templates.ts'
import type {CardSpec,ExtensionSpec} from './manifest.ts'

const sample=diagnosticSample()
const glyph={temperature:Thermometer,humidity:Droplets,illuminance:SunMedium}

// 同一通道可用于多张卡，统计一次。缓存随本次面板及来源失效，绝不存回扩展模板。
type Results=Map<string,Reading|null>
function aggregate(cache:Results,source:SourceSnapshot,card:CardSpec,index:number){
  if(index<0)return null
  const key=card.quantity+':'+index
  if(!cache.has(key))cache.set(key,summarize(source,index,card.quantity))
  return cache.get(key)??null
}

function Plot({spec,values}:{spec:CardSpec;values:Reading}){
  const {min,max,path}=values
  const x=values[spec.stat]
  const magnitude=Math.max(Math.abs(min),Math.abs(max),1)
  const distance=max/magnitude-min/magnitude
  const fraction=distance>0?(x/magnitude-min/magnitude)/distance:.5
  const position=Math.max(0,Math.min(1,fraction))*100
  return <div className="ex-plot" data-display={spec.display}>
    {spec.display==='line'&&<svg className="ex-spark" viewBox="0 0 240 64" preserveAspectRatio="none" role="img"
      aria-label={values.segments+' 段趋势，按原记录顺序显示'}>
      <path d="M0 8H240M0 32H240M0 56H240" stroke="currentColor" strokeDasharray="2 4" opacity=".22"/>
      <path d={path} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
    </svg>}
    {spec.display==='range'&&<div className="ex-band" aria-hidden="true">
      <div style={{'--ex-at':position+'%'} as CSSProperties}><i/></div>
    </div>}
    {spec.display==='summary'?<span className="ex-total">有效记录 <b>{values.count.toLocaleString('zh-CN')}</b></span>:
    <div className="ex-minmax"><span>低 {formatReading(min)}</span><span>高 {formatReading(max)}</span></div>}
  </div>
}

function Cards({value,source}:{value:ExtensionSpec;source:SourceSnapshot}){
  const [channel,choose]=useState<Record<number,number>>({})
  const cache=useMemo<Results>(()=>new Map(),[source])
  const matches=useMemo(()=>Object.fromEntries(
    [...new Set(value.cards.map(c=>c.quantity))].map(k=>[k,choices(source,k)])
  ),[source,value])
  return <div className="ex-cards" data-size={Math.min(3,value.cards.length)}>
    {value.cards.map((spec,i)=>{
      const channels=matches[spec.quantity]
      const current=channels.length===1?channels[0]:channels.includes(channel[i])?channel[i]:-1
      const values=aggregate(cache,source,spec,current)
      const Glyph=glyph[spec.quantity]
      const label=quantityText[spec.quantity]
      return <article className="ex-card" key={i} data-tint={spec.tint} data-ex-card={i}
        aria-label={spec.title} data-quantity={spec.quantity} data-stat={spec.stat}>
        <header><span className="ex-glyph"><Glyph aria-hidden="true" size={17}/></span><h4>{spec.title}</h4></header>
        <span className="ex-measure">{spec.title===label?'':label+' · '}{statText[spec.stat]}{spec.stat==='last'?'读数':''}</span>
        {channels.length>1&&<select aria-label={spec.title+'的来源通道'} value={current} data-ex-channel={i}
          onChange={e=>choose({...channel,[i]:Number(e.target.value)})}>
          <option value="-1">请选择通道</option>
          {channels.map(n=><option key={n} value={n}>通道 {n+1} · {source.channels[n].unit}</option>)}
        </select>}
        {values?<><div className="ex-number">
          <strong data-ex-value={i}>{formatReading(values[spec.stat])}</strong><span>{values.unit}</span>
        </div>
        <Plot spec={spec} values={values}/>
        <p className="ex-foot">通道 {current+1} · {values.count.toLocaleString('zh-CN')} 条 · {values.segments} 段</p></>:
        <div className="ex-none" role="status">
          {!channels.length?'没有匹配的'+label+'通道':current<0?'找到 '+channels.length+' 路，请指定一路':'读数无法用于统计'}
        </div>}
      </article>
    })}
  </div>
}

export function Preview({value}:{value:ExtensionSpec}){
  return <><p className="ex-demo"><CloudSun size={15}/>预览使用内置环境示例。模板没有读取你的文件。</p>
    <Cards value={value} source={sample}/></>
}

export function Board({value}:{value:ExtensionSpec}){
  const snapshots=useSyncExternalStore(sourceShelf.subscribe,sourceShelf.read)
  const [selected,select]=useState('demo')
  const [imported,keep]=useState<SourceSnapshot|null>(null)
  const [loading,wait]=useState(false)
  const [problem,fail]=useState('')
  const file=useRef<HTMLInputElement>(null)
  const pending=useRef<AbortController|null>(null)
  const available=snapshots.filter(({source})=>source.origin!=='live'&&
    (source.kind==='serial'||source.kind==='log'||source.kind==='text'))
  const saved=available.find(item=>selected==='snapshot-'+item.id)
  const current=selected==='file'?imported:selected==='demo'?sample:saved?.source
  useEffect(()=>()=>{pending.current?.abort();pending.current=null},[])
  function cancel(){
    pending.current?.abort()
    pending.current=null
    wait(false)
  }
  function change(key:string){
    cancel();select(key);fail('')
    if(key!=='file')keep(null)
  }
  async function read(f:File){
    cancel()
    const request=new AbortController()
    pending.current=request
    wait(true);fail('')
    try{
      const next=await prepareImport(f,request.signal)
      if(pending.current!==request)return
      if(!value.cards.some(card=>choices(next,card.quantity).length)){
        fail('快照中没有当前卡片所需的单位，原来的读数已保留。')
        return
      }
      keep(next);select('file')
      generation(n=>n+1)
    }catch{
      if(pending.current===request)fail('无法打开这份快照。请从采集诊断重新导出完整的 .relayio 文件，最大 12 MiB。')
    }finally{
      if(pending.current===request){pending.current=null;wait(false)}
    }
  }
  const [fileVersion,generation]=useState(0)
  return <div className="ex-board" data-ex-source={selected}>
    <div className="ex-source">
      <label>读数来源
        <select aria-label="扩展读数来源" value={current?selected:''} onChange={e=>change(e.target.value)}>
          {!current&&<option value="" disabled>原快照已移除</option>}
          <option value="demo">内置环境示例</option>
          {imported&&<option value="file">临时文件 · {imported.channels.length} 个通道</option>}
          {available.map(item=><option key={item.id} value={'snapshot-'+item.id}>
            本页快照 #{item.id} · {item.source.channels.length} 个通道
          </option>)}
        </select>
      </label>
      <input hidden ref={file} type="file" data-cmd="extension-data-file" accept=".relayio" aria-label="选择扩展快照"
        onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)void read(f)}}/>
      {loading?<button className="mac-plain" data-cmd="extension-data-cancel" onClick={cancel}>取消读取</button>:
        <button className="mac-plain" data-cmd="extension-data" onClick={()=>file.current?.click()}><FileUp size={14}/>打开快照</button>}
      {imported&&<button className="link-action" data-cmd="extension-clear-data" onClick={()=>change('demo')}>
        <X size={14}/>移除文件
      </button>}
    </div>
    {problem&&<p className="ex-alert" role="alert">{problem}</p>}
    {loading&&<p role="status">正在本地核对快照，完成前保留当前画面…</p>}
    {current?<Cards source={current} value={value} key={selected+'-'+fileVersion}/>:
      <p className="ex-alert" role="status">原快照已移除，请选择新的读数来源。</p>}
    <div className="ex-notes">
      <p><ShieldCheck size={15}/>模板只定义显示内容。导出模板时不带读数和通道绑定。</p>
      <p>可用采集诊断导出的 .relayio。按记录顺序统计，保留原单位。均值按读数计算，分段之间不连线。</p>
      {imported&&<p>临时文件仅用于这次查看。切换模板、编辑或退出时会移除。</p>}
    </div>
  </div>
}
