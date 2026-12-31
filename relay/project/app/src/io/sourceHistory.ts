import {deviceSnapshot,type TelemetryFrame} from '../telemetry.ts'
import type {Device} from '../signal.ts'
import type {SourceSnapshot,SourceEvent,SourcePoint} from './sourceData.ts'

const stateText={
  disabled:'已停用',waiting:'等待采样',empty:'暂无读数',partial:'部分缺失',
  zero:'读数为零',sampled:'有读数'
}
const span=30_000,limit=360

// 仅在来源页可见时使用映射前的数值快照。既不监听原始键盘事件，也不保留输入文本。
export class SourceHistory{
  private tracks=new Map<string,SourcePoint[]>()
  private breaks=new Set<string>()
  private events:SourceEvent[]=[]
  private last=-Infinity
  private line=0
  private previous=''
  clear(){
    this.tracks.clear();this.breaks.clear();this.events=[]
    this.last=-Infinity;this.line=0;this.previous=''
  }
  pause(){
    for(const id of this.tracks.keys())this.breaks.add(id)
    this.previous='paused'
  }
  private mark(message:string,time:number,alert:boolean){
    this.events=[{message,time,alert},...this.events.slice(0,15)]
  }
  read(device:Device,frame:TelemetryFrame,stamp:number,paused=false):SourceSnapshot{
    const {status,rows,origin}=deviceSnapshot(device,frame)
    const active=paused?'paused':status
    const label=paused?'观察暂停':stateText[status]
    const category=active==='zero'||active==='sampled'?'receiving':active
    if(this.last>stamp){
      this.tracks.clear();this.last=-Infinity
      this.mark('模拟时钟已重置，历史从此处重新计时',stamp,true)
    }
    if(this.previous!==category){
      if(this.previous||category!=='receiving')this.mark(
        category==='receiving'?'通道恢复读数':label,stamp,
        category==='partial'||category==='empty'||category==='waiting')
      this.previous=category
    }
    const gap=Number.isFinite(this.last)&&stamp-this.last>1000
    const append=!paused&&stamp-this.last>=80
    if(append){this.last=stamp;this.line++}
    const ids=new Set(rows.map(row=>row.id))
    for(const id of this.tracks.keys())if(!ids.has(id)){this.tracks.delete(id);this.breaks.delete(id)}
    const channels=rows.map(row=>{
      let points=this.tracks.get(row.id)??[]
      const current=paused?null:row.value
      if(current===null)this.breaks.add(row.id)
      else if(append){
        points=points.concat({time:stamp,value:current,line:this.line,cut:gap||this.breaks.has(row.id)})
        this.breaks.delete(row.id)
      }
      if(points.length>limit)points=points.slice(-limit)
      if(points.length&&points[0].time<stamp-span)points=points.filter(p=>p.time>=stamp-span)
      this.tracks.set(row.id,points)
      return {id:row.id,name:row.name,unit:'',current,points}
    })
    return {
      kind:origin,origin:'live',name:device.name,status:label,
      identity:origin==='window'?'本机窗口 · '+device.info:'虚拟设备 · '+device.info,
      clock:'工作台模拟时钟 · 毫秒',
      note:'显示诊断页可见时的映射前数值，最多保留近 30 秒。诊断频率不代表硬件采样率。',
      channels,events:this.events
    }
  }
}
