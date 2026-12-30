import {LoadStudy} from './loads.ts'
import {modelKey,restore,readModel,type Settings} from './loadRig.ts'
import {useSyncExternalStore} from 'react'
import {Hz,home, type Route,type Device,type Frame, type Input, mapped,initialDevices,sourceValues,blankInput,defaults,clockText,asCSV,parseCSV,sensorFrame,clipDemo,durationLimit,fmt} from './signal.ts'
import {normalKey,drive,pairOf} from './bindings.ts'
import {Reception} from './measure.ts'
import {DisplayClock} from './display.ts'
import {saveCSV,startBridge} from './bridge.ts'

type Entry={ id:number; time:string; msg:string; kind:'ok'|'info'|'warn'|'record' }
type Capture={ id:number; name:string; frames:Frame[]; date:string }
import {isFinish,storedFinish} from './finish.ts'
const readSettings=()=>{
  try{
    const s=JSON.parse(localStorage.getItem('relay.v1.preferences')||'{}')||{}
    return {sky:s.sky!==false,dark:s.dark===true,reduce:s.reduce===true,hints:s.hints!==false,grid:s.grid!==false,marks:s.marks!==false,coords:s.coords!==false}
  }catch{return {sky:true,dark:false,reduce:false,hints:true,grid:true,marks:true,coords:true}}
}

class Engine{
  devices=initialDevices()
  routes:Route[]=defaults()
  manual:(number|null)[]=home.map(()=>null)
  samples:Frame[]=[]
  last:Frame={t:0,v:[...home]}
  input:Input=blankInput()
  private pressedCodes=new Set<string>()
  sources:Record<string,number>={}
  entries:Entry[]=[]
  captures:Capture[]=[{id:0,name:'六轴联动演示',date:'内置示例',frames:clipDemo()}]
  record:Frame[]|null=null
  private startTime=0
  mostRecent=0
  backend='启动中'
  prefs=readSettings()
  finish=storedFinish()
  assemblyFinish=this.finish==='樱铠'?'粉晶':this.finish
  setFinish=(name:string)=>{
    if(!isFinish(name)||name===this.finish)return
    if(name!=='樱铠')this.assemblyFinish=name
    this.finish=name
    try{localStorage.setItem('relay.visual.finish',name)}catch{/* Optional only. */}
    this.update()
  }
  loadStudy=new LoadStudy(restore())
  configureLoad=(s:Settings)=>{
    const next=readModel(JSON.stringify(s))
    this.loadStudy=new LoadStudy(next)
    let saved=true
    try{localStorage.setItem(modelKey,JSON.stringify(next))}catch{saved=false}
    this.update();this.signal()
    return saved
  }
  private nextCut=false
  plotPaused=false
  hiddenMotors=0
  setHiddenMotors=(mask:number)=>{this.hiddenMotors=mask;this.update()}
  rate=0
  notice=''
  problem=false
  private timeout=0
  private seq=0
  private tick=0
  private dataTick=0
  private lastPoll=0
  private updateTimer=0
  private observers=new Set<()=>void>()
  private liveObservers=new Set<()=>void>()
  subscribe=(cb:()=>void)=>{this.observers.add(cb);return ()=>{this.observers.delete(cb)}}
  liveSubscribe=(cb:()=>void)=>{this.liveObservers.add(cb);return ()=>{this.liveObservers.delete(cb)}}
  getTick=()=>this.tick
  getDataTick=()=>this.dataTick
  update=()=>{this.tick++;this.observers.forEach(cb=>cb())}
  signal=()=>{this.dataTick++;this.liveObservers.forEach(cb=>cb())}
  get elapsed(){return this.record?.at(-1)?.t||0}
  get active(){return this.devices.filter(d=>d.active).length}
  get overrides(){return this.manual.filter(v=>v!==null).length}
  readonly reception=new Reception()
  private readonly clock=new DisplayClock()
  private motion=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')
  get reduced(){return this.prefs.reduce || this.motion?.matches===true}
  private firstBatch=false
  get running(){return this.firstBatch || this.rate>0}
  preview=(now:number)=>this.clock.read(now,this.samples,this.last,this.manual,this.routes)
  private arrive=()=>{
    if(!this.lastPoll)return
    const stamp=performance.now()
    this.clock.arrive(this.last.t,stamp)
    this.reception.arrive(stamp)
    if(!this.running){this.firstBatch=true;this.update()}
  }
  connected=(id:string)=>!!this.devices.find(d=>d.id===id)?.active
  log=(msg:string,kind:Entry['kind']='info')=>{
    this.entries.unshift({id:++this.seq,time:clockText(new Date()),msg,kind})
    if(this.entries.length>70)this.entries.pop()
    this.update()
  }
  toast=(msg:string,problem=false)=>{
    this.problem=problem
    clearTimeout(this.timeout)
    this.notice=msg
    this.update()
    this.timeout=window.setTimeout(()=>{this.notice='';this.update()},2600)
  }
  setting=(k:keyof Engine['prefs'])=>{
    this.prefs={...this.prefs,[k]:!this.prefs[k]}
    try{localStorage.setItem('relay.v1.preferences',JSON.stringify(this.prefs))}catch{/* Local preferences are optional. */}
    this.update()
  }
  toggleDevice=(id:string)=>{
    const d=this.devices.find(dev=>dev.id===id)
    if(!d)return
    this.nextCut=true
    d.active=!d.active
    if(!d.active){
      if(id==='keys')this.pressedCodes.clear()
      if(id==='keys'){this.input.keys.clear();this.pressedCodes.clear()}
      if(id==='mouse'){this.input.wheel=0;this.input.buttons=0;this.input.x=this.input.y=0}
    }
    this.log(d.name+(d.active?' 已启用':' 已停用'), d.active?'ok':'warn')
    this.signal()
  }
  add=(name:string)=>{
    const d:Device={type:'node',id:'node'+(++this.seq),name,info:'Virtual · 2 CH',active:true}
    this.devices.push(d)
    this.log('添加了 '+name,'ok')
    return d.id
  }
  remove=(id:string)=>{
    if(this.devices.find(d=>d.id===id)?.type!=='node')return
    this.nextCut=true
    this.devices=this.devices.filter(d=>d.id!==id)
    this.routes=this.routes.map((r,i)=>r.source.startsWith(id+'.')?defaults()[i]:r)
    this.log('移除了虚拟节点','warn')
  }
  setManual=(i:number,value:number|null)=>{
    const changed=(this.manual[i]===null)!==(value===null)
    this.manual[i]=value
    this.nextCut=true
    this.last={t:this.last.t,cut:true,v:mapped(this.routes,this.sources,this.manual).map((v,k)=>
      this.routes[k].rate&&this.manual[k]===null?this.last.v[k]:v)}
    if(changed)this.log('J'+i+(value===null?' 已恢复跟随':' 已切至手动'),'info')
    this.signal()
  }
  follow=()=>{
    this.manual.fill(null)
    this.nextCut=true
    this.last={t:this.last.t,cut:true,v:mapped(this.routes,this.sources,this.manual).map((v,k)=>
      this.routes[k].rate&&this.manual[k]===null?this.last.v[k]:v)}
    this.log('全部关节已恢复跟随','ok')
    this.signal()
  }
  apply=(routes:Route[])=>{
    this.clearInput()
    const current=this.last.v
    this.routes=routes.map((r,i)=>this.devices.some(d=>d.id===r.source.split('.')[0])?{...r}:defaults()[i])
    this.manual.fill(null)
    this.nextCut=true
    this.last={t:this.last.t,cut:true,v:mapped(this.routes,this.sources,this.manual)}
    this.routes.forEach((r,i)=>{if(r.rate&&this.connected(r.source.split('.')[0]))this.last.v[i]=current[i]})
    this.log('已应用六轴输入映射','ok')
    this.toast('映射已生效 · 已恢复自动跟随')
    this.signal()
  }
  beginCapture=()=>{
    if(this.record || !this.running || this.captures.length>=13)return
    this.startTime=this.last.t
    this.record=[{t:0,v:[...this.last.v]}]
    this.log('开始录制关节数据','record')
  }
  stopCapture=()=>{
    if(!this.record)return
    if(this.record.length<2){this.record=null;this.toast('录制时间过短',true);return}
    const now=new Date()
    const name='工作台录制 '+clockText(now)
    const id=++this.seq
    this.captures.unshift({id,name,date:now.toLocaleDateString('zh-CN'),frames:this.record})
    this.mostRecent=id
    const duration=fmt(this.elapsed)
    this.record=null
    this.log('录制完成 · '+duration,'ok')
    this.toast('录制已加入「数据回放」 · '+duration)
  }
  importClip=async(file:File)=>{
    try{
      if(file.size>2000000)throw Error('片段文件过大，请选择小于 2 MB 的 CSV')
      const frames=parseCSV(await file.text())
      if(this.captures.length+(this.record?1:0)>=13)throw Error('片段已满，请先删除一条')
      const id=++this.seq
      const name=file.name.replace(/\.csv$/i,'').slice(0,48)
      this.captures.unshift({id,name:name||'导入片段',date:'已导入',frames})
      this.mostRecent=id
      this.log('已导入回放片段','ok')
      this.toast('已导入 '+fmt(frames.at(-1)!.t)+' 的片段')
    }catch(error){this.toast(error instanceof Error?error.message:'文件读取失败',true)}
  }
  export=(frames:Frame[])=>saveCSV(asCSV(frames))
  ingest=(t:number,raw:number[])=>{
    this.sources=sourceValues(t,raw,this.devices,this.input)
    const values=mapped(this.routes,this.sources,this.manual)
    for(let i=0;i<values.length;i++){
      const route=this.routes[i]
      if(route.rate&&this.manual[i]===null&&this.sources[route.source]!==undefined)
        values[i]=drive(route,values[i],this.last.v[i],t-this.last.t)
    }
    this.last=this.nextCut?{t,v:values,cut:true}:{t,v:values}
    this.nextCut=false
    this.samples.push(this.last)
    if(this.samples.length>Hz*33)this.samples.splice(0,Hz*2)
    if(this.record){
      if(t-this.startTime>durationLimit+.0001)this.stopCapture()
      else {
        this.record.push({t:t-this.startTime,v:[...this.last.v],cut:this.last.cut})
        if(this.elapsed>=durationLimit-.0001)this.stopCapture()
      }
    }
    if(t>0){this.lastPoll++;this.reception.push(t)}
  }
  clearInput=()=>{
    this.pressedCodes.clear()
    this.input=blankInput()
    this.signal()
  }
  start=()=>{
    // Before the first input there are only six unmodified default pad channels.
    for(let i=-30*Hz;i<0;i++)this.samples.push({t:i/Hz,v:sensorFrame(i/Hz).slice(0,6)})
    this.ingest(0,sensorFrame(0))
    this.log('工作台已就绪','ok')
    this.log('已加载 6 路输入映射')
    this.log('3 个虚拟设备已接入','ok')
    this.log('键鼠输入仅在窗口内生效')
    startBridge(this.ingest,s=>{this.backend=s;this.update()},this.toast,this.arrive)
    const pressedCodes=this.pressedCodes
    const inactive=()=>!!document.querySelector('dialog[open],.tab-host:not([hidden]) .lib-layout')
    const setKey=(e:KeyboardEvent,on:boolean)=>{
      const k=normalKey(e.code)
      if(!k||!this.connected('keys'))return
      if(on){
        if(e.isComposing||inactive()||(e.target as HTMLElement)?.closest?.('input,textarea,select,dialog,[contenteditable=true],[role=dialog]')||e.metaKey||e.ctrlKey||e.altKey)return
        const used=this.routes.some(r=>r.source.startsWith('keys.')&&pairOf(r).includes(k))
        if(used&&e.cancelable)e.preventDefault()
        if(e.repeat||!used&&e.code==='Space'&&(e.target as HTMLElement)?.closest?.('button'))return
        pressedCodes.add(e.code);this.input.keys.add(k)
      }else{
        pressedCodes.delete(e.code)
        if(!Array.from(pressedCodes).some(c=>normalKey(c)===k))this.input.keys.delete(k)
      }
      this.signal()
    }
    let wheelTimer=0
    const leave=()=>{this.input.buttons=0;this.input.x=0;this.input.y=0;this.input.wheel=0;this.signal()}
    const pointer=(e:PointerEvent)=>{
      if(!this.connected('mouse')||e.pointerType!=='mouse')return
      if(inactive()){if(this.input.buttons)leave();return}
      if(e.type==='pointerdown'&&(e.target as HTMLElement)?.closest?.('button,select,input,textarea,a,.tools'))return
      // Only the first mouse button triggers pointerdown. Subsequent
      // buttons are reported as changes to the complete pointermove mask.
      this.input.buttons=e.type==='pointermove'&&!this.input.buttons?0:e.buttons
      this.input.x=e.clientX/innerWidth*2-1
      this.input.y=1-e.clientY/innerHeight*2
      if(e.type!=='pointermove')this.signal()
    }
    window.addEventListener('keydown',e=>setKey(e,true))
    window.addEventListener('contextmenu',e=>{
      if(this.connected('mouse')&&this.routes.some(r=>r.source==='mouse.3'||r.source==='mouse.6')&&(e.target as HTMLElement)?.closest?.('.workspace'))e.preventDefault()
    })
    window.addEventListener('keyup',e=>setKey(e,false))
    window.addEventListener('pointermove',pointer)
    window.addEventListener('pointerdown',pointer,true)
    window.addEventListener('pointerup',pointer,true)
    window.addEventListener('wheel',e=>{
      if(!this.connected('mouse')||!e.deltaY||e.ctrlKey||e.metaKey||e.altKey||inactive())return
      if(!(e.target as HTMLElement)?.closest?.('.workspace,.device-page,.mapping'))return
      if((e.target as HTMLElement)?.closest?.('input,select,dialog'))return
      if(this.routes.some(r=>r.source==='mouse.5')&&(e.target as HTMLElement)?.closest?.('.workspace .viewport')){
        e.preventDefault();e.stopPropagation()
      }
      this.input.wheel=-Math.sign(e.deltaY)
      clearTimeout(wheelTimer)
      wheelTimer=window.setTimeout(()=>{this.input.wheel=0;this.signal()},160)
      this.signal()
    },{capture:true,passive:false})
    const clear=this.clearInput
    window.addEventListener('blur',clear)
    document.addEventListener('focusin',e=>{
      if((e.target as HTMLElement)?.closest?.('input,textarea,select,dialog,[contenteditable=true],[role=dialog]'))clear()
    })
    document.addEventListener('visibilitychange',()=>{if(document.hidden)clear();else{this.update();this.signal()}})
    document.documentElement.addEventListener('pointerleave',leave)
    window.addEventListener('pointercancel',leave)
    window.setInterval(()=>{if(!document.hidden)this.signal()},100)
    this.updateTimer=performance.now()
    let prev=0
    window.setInterval(()=>{
      const time=performance.now()
      this.rate=Math.round((this.lastPoll-prev)*1000/(time-this.updateTimer))
      prev=this.lastPoll;this.updateTimer=time;this.firstBatch=false
      if(!document.hidden)this.update()
    },1000)
  }
}
export const bus=new Engine()
export function useStateBus(){
  useSyncExternalStore(bus.subscribe,bus.getTick)
  return bus
}
export function useLive(enabled=true){
  useSyncExternalStore(enabled?bus.liveSubscribe:bus.subscribe,enabled?bus.getDataTick:bus.getTick)
  return bus
}
