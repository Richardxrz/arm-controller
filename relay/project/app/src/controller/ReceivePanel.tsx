import {useEffect,useReducer} from 'react'
import {Activity,ChevronDown} from 'lucide-react'
import type {WireTrace} from './records.ts'
import type {ReceiveMeter} from './receive.ts'
import './receive.css'

// 计数和原始流同寿命。无全局设备档案，切换工程和端口时不沿用上一份计量。
const meters=new WeakMap<WireTrace,ReceiveMeter>()
export const watchTransport=(trace:WireTrace,meter:ReceiveMeter)=>meters.set(trace,meter)

const format=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1})
const measure=(v:number|null,unit=' ms')=>v===null?'—':format.format(v)+unit
const names={native:'Qt 本机计时',browser:'浏览器计时',bridge:'页面计时'}
export function ReceivePanel({trace,active}:{trace:WireTrace;active:boolean}){
  const [,redraw]=useReducer((n:number)=>n+1,0)
  useEffect(()=>{
    if(!active)return
    const timer=window.setInterval(redraw,300)
    return ()=>window.clearInterval(timer)
  },[active])
  const v=meters.get(trace)?.read()
  if(!v)return null
  const peak=v.limit!==null&&v.highWater!==null?Math.round(100*v.highWater/v.limit):null
  return <details className="receive" data-clock={v.clock} data-blocks={v.packets}>
    <summary><Activity size={14}/><strong>接收统计</strong>
      <span>{names[v.clock]} · {measure(v.bytes,' B')} · {v.packets?measure(v.packets,' 块'):active?'等待首块':'未收到数据'}</span>
      <ChevronDown size={14}/>
    </summary>
    <dl aria-live="off">
      <div><dt>观察时长</dt><dd>{measure(v.elapsedMs)}</dd></div>
      <div><dt>首次读到数据</dt><dd>{measure(v.firstMs)}</dd></div>
      <div><dt>距上次读取</dt><dd>{measure(v.idleMs)}</dd></div>
      <div><dt>已读字节</dt><dd>{measure(v.bytes,' B')}</dd></div>
      <div><dt>待取字节</dt><dd>{measure(v.buffered,' B')}</dd></div>
      <div><dt>缓存峰值</dt><dd>{measure(v.highWater,' B')}{peak!==null&&<small> · {peak}%</small>}</dd></div>
    </dl>
    {v.limit!==null&&v.highWater!==null&&<meter aria-label="已观察到的缓存峰值" min={0} max={v.limit} value={v.highWater}/>}
    <p>从打开成功起计，到最近一次读取或停止为止。每次非空读取算一块，一块可能包含多帧或半行。首次读取的等待时间含轮询开销，不能用作设备延迟。</p>
    <p>{v.clock==='native'?'缓存峰值取 Qt 实际观测的最大待读量，上限为 '+measure(v.limit,' B')+'。':
      (v.clock==='bridge'?'当前宿主未提供一致的缓存统计。':'浏览器未提供底层缓存读数。')+'只显示页面收到的字节与本机时刻。'}</p>
  </details>
}
