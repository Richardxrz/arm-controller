import {PadTrace,type End} from '../input/pad.ts'
import {demoTrace,type WireTrace} from '../controller/records.ts'
import {demoLog,type LogBook,type LogPoint,type LogSource,type LogTrack} from './logCsv.ts'
import {inspectSeries} from './logSeries.ts'

// 数值、通道和时钟随来源一起传递。没有设备句柄、写入方法或工作台映射。
export type SourcePoint=LogPoint & Readonly<{cut?:boolean;sequence?:number;receivedMs?:number;rawValue?:string}>
export type SourceChannel=Readonly<{
  id:string;name:string;unit:string;current:number|null;points:readonly SourcePoint[]
}>
export type SourceEvent=Readonly<{message:string;line?:number;time?:number;alert:boolean}>
export type SourceSnapshot=Readonly<{
  kind:'simulation'|'window'|'pad'|'serial'|'text'|'log'
  origin:'live'|'snapshot'|'demo'
  name:string;identity:string;status:string;clock:string;note:string
  channels:readonly SourceChannel[];events:readonly SourceEvent[]
}>
const track=(id:string,name:string,unit:string,points:SourcePoint[]):SourceChannel=>
  ({id,name,unit,current:null,points})

const stopReasons:Record<End,string>={
  manual:'手动停止',denied:'读取未获允许',hidden:'失焦或切换页面，观察停止',
  disconnect:'手柄断开',invalid:'通道读数异常',replaced:'通道变化或时钟回退',idle:'等待超时'
}
export function padSource(trace:PadTrace,demo=false):SourceSnapshot{
  const rows=trace.snapshot()
  if(!rows.length||trace.selected===null||!trace.reason)throw Error('没有可加入的手柄读数。')
  const channels:SourceChannel[]=[]
  for(const field of ['axes','buttons'] as const){
    rows[0][field].forEach((_,i)=>{
      const name=(field==='axes'?'A':'B')+i
      channels.push(track(name,name,'ratio',rows.map((row,k)=>({
        time:row.ms,line:trace.total-rows.length+k+1,value:row[field][i]
      }))))
    })
  }
  const message=stopReasons[trace.reason]
  return {
    kind:'pad',origin:demo?'demo':'snapshot',name:demo?'模拟手柄':'手柄 '+(trace.selected+1),
    identity:rows[0].axes.length+' 轴 · '+rows[0].buttons.length+' 键',
    status:message,clock:'本机轮询时钟 · 首次读数为 0 ms',
    note:'使用死区处理前的原值。轮询间隔不能推断设备采样频率。',
    channels,events:[{message,alert:trace.reason!=='manual',time:rows.at(-1)!.ms}]
  }
}

export type WireEnd='stopped'|'failed'|'background'|'timeout'
const wireEnd:Record<WireEnd,string>={
  stopped:'接收已停止',failed:'连接或接收异常',background:'离开面板或窗口，接收停止',timeout:'等待数据超时'
}
// 终止原因只随原缓存存活，不保留端口名或驱动错误原文。
export const wireStops=new WeakMap<WireTrace,WireEnd>()
export function wireSource(trace:WireTrace):SourceSnapshot{
  if(!trace.closed)throw Error('请先停止接收。')
  const rows=trace.rows(),header=trace.header
  if(!rows.length||!header)throw Error('没有可加入的有效读数。')
  const port=trace.kind==='port',demo=trace.kind==='demo'
  const events:SourceEvent[]=trace.incidents.map(e=>({message:e.description,line:e.line,alert:true}))
  const end=wireStops.get(trace)??'stopped'
  if(port)events.unshift({message:wireEnd[end],alert:end!=='stopped'})
  return {
    kind:trace.kind==='text'?'text':'serial',origin:demo?'demo':'snapshot',
    name:demo?'串口示例 · 环境传感器':port?'串口记录':'粘贴的读数',
    status:port?wireEnd[end]:'静态记录',
    identity:(header.sequence?'含序号':'无序号')+' · '+trace.stats.invalid+' 行无效',
    clock:(port?'发送端':'数据列')+' '+header.time+' · 转为毫秒',
    note:port?'到达时间从本次缓存首行起计，与发送端没有同步基准。':'按原始行序显示，不推断跨设备的时间偏移。',
    events,channels:header.columns.map(({name,unit},i)=>track(name,name,unit,rows.map(row=>({
      time:row.micros/1000,value:Number(row.values[i]),rawValue:row.values[i],line:row.row,
      sequence:row.seq??undefined,cut:row.cut,
      receivedMs:port?row.received-rows[0].received:undefined
    }))))
  }
}

// 应用内查看直接复用同一份只读快照。五列 CSV 无法表示切点、到达时刻和原始行号。
export type ObservationLog=Readonly<{book:LogBook;snapshot:SourceSnapshot}>
function observationLog(snapshot:SourceSnapshot,name:string,tracks:LogTrack[]):ObservationLog{
  const source={name,file:snapshot.name,fileNumber:1,clock:snapshot.clock,tracks}
  const rows=tracks.reduce((sum,track)=>sum+track.points.length,0)
  return {snapshot,book:{files:0,sources:[source],channels:tracks.length,rows}}
}
export function padLog(trace:PadTrace,demo=false):ObservationLog{
  const snapshot=padSource(trace,demo)
  // 保持原日志的选择项名称，数值直接取停止后的观察副本，不按 CSV 小数位数舍入。
  const tracks=snapshot.channels.map(({name,unit,points})=>({
    name:(name[0]==='A'?'axis-':'button-')+name.slice(1),unit,points
  }))
  return observationLog(snapshot,'gamepad-'+(trace.selected!+1),tracks)
}
export function wireLog(trace:WireTrace):ObservationLog{
  const snapshot=wireSource(trace)
  const tracks:LogTrack[]=snapshot.channels.map(({name,unit,points})=>({name,unit,points}))
  const first=snapshot.channels[0].points
  // 延续日志中单独查看序号的入口。加入设备中心时仍由各测量点携带序号。
  if(first[0].sequence!==undefined){
    tracks.unshift({name:'seq',unit:'count',points:first.map(p=>({
      line:p.line,time:p.time,value:p.sequence!,cut:p.cut
    }))})
  }
  return observationLog(snapshot,'controller-'+trace.kind,tracks)
}

export function logSource(source:LogSource,demo=false):SourceSnapshot{
  // 只复制选中的文件分组。相同名称或 clock_id 也不能作为跨文件同步证据。
  if(!source.tracks.length)throw Error('该日志来源没有通道。')
  const clock=source.clock?'时钟 '+source.clock:'独立时钟'
  const origin=source.origin?' · 原点 '+source.origin.raw+' '+source.origin.unit:' · 毫秒'
  return {
    kind:'log',origin:demo?'demo':'snapshot',name:source.name,
    status:'日志快照',identity:'文件 #'+source.fileNumber+' · '+clock,clock:clock+origin,
    note:'保留文件行序和通道单位。各文件、来源和时钟独立，不自动对齐。',
    events:[],channels:source.tracks.map((row,i)=>track('track-'+i,row.name,row.unit,
      row.points.map(({time,line,value,rawTime})=>({time,line,value,rawTime}))))
  }
}

// 仅报告可以从当前窗口验证的序号跳过。倒序、回退、重置或重复序号使比例失去依据。
function sequenceGaps(points:readonly SourcePoint[]){
  if(points.length<2||points[0].sequence===undefined)return null
  let skipped=0
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i]
    if(a.sequence===undefined||b.sequence===undefined||b.time<a.time)return null
    const delta=(b.sequence-a.sequence)>>>0
    if(!delta||delta>=2147483648)return null
    skipped+=delta-1
  }
  return {skipped,ratio:skipped/(skipped+points.length)}
}

export function diagnose(points:readonly SourcePoint[]){
  if(!points.length)return null
  const plot=inspectSeries(points)
  const hz=plot.median===null?null:1000/plot.median
  const rate=hz!==null&&Number.isFinite(hz)&&!plot.reversals?hz:null
  const events=plot.warnings.slice(-16).reverse().map((i):SourceEvent=>({
    message:plot.flags.get(i)!.join(' · '),line:points[i].line,time:points[i].time,alert:true
  }))
  return {plot,rate,sequence:sequenceGaps(points),events}
}

export function demoSources():SourceSnapshot[]{
  const pad=new PadTrace(0)
  for(let i=0;i<100;i++){
    const down=i%25<6
    pad.add([{index:0,connected:true,timestamp:i*40,mapping:'standard',
      axes:[Math.sin(i/10),Math.cos(i/13)],buttons:[{value:down?1:0,pressed:down}]}],i*40)
  }
  pad.stop('manual')
  return [wireSource(demoTrace()),padSource(pad,true),...demoLog().sources.map(s=>logSource(s,true))]
}
