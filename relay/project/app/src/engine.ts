import {LoadStudy} from './loads.ts'
import {modelKey,restore,readModel,type Settings} from './loadRig.ts'
import {useSyncExternalStore} from 'react'
import {Hz,home, type Route,type Device,type Frame, type Input, mapped,initialDevices,sourceValues,blankInput,defaults,clockText,asCSV,parseCSV,sensorFrame,clipDemo,durationLimit,fmt} from './signal.ts'
import {normalKey,drive,pairOf} from './bindings.ts'
import {isViewerWheel} from './gestures.ts'
import {Reception} from './measure.ts'
import {DisplayClock} from './display.ts'
import {saveCSV,startBridge} from './bridge.ts'

type Entry={ id:number; time:string; msg:string; kind:'ok'|'info'|'warn'|'record' }
type Capture=Recording & { id:number }
import {isFinish,storedFinish} from './finish.ts'
import {freshWorkspace,decodeRecording,recordingLimit,type Recording,type Project} from './project.ts'
import {TraceBuilder,type Setup} from './captureContext.ts'
import {workspaceLayout} from './layout.ts'
import {parseEvidence,parseViewpoint,invalidateEvidence,type EvidenceMap,type Viewpoint} from './workspaceState.ts'
import {readLook,appearanceKey,darkFor,type Look} from './appearance.ts'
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
  private trace:TraceBuilder|null=null
  evidence:EvidenceMap={}
  viewpoint:Viewpoint|null=null
  private switching=false
  get workspaceId(){return this.projectEpoch}
  private setup=():Setup=>({devices:this.devices,routes:this.routes,profile:this.loadStudy.settings,evidence:this.evidence})
  setViewpoint=(value:Viewpoint)=>{
    const next=parseViewpoint(value)
    if(JSON.stringify(this.viewpoint)===JSON.stringify(next))return
    this.viewpoint=next
    this.projectChanged()
  }
  setEvidence=(input:EvidenceMap)=>{
    const next=parseEvidence(input)
    if(JSON.stringify(this.evidence)===JSON.stringify(next))return
    this.evidence=next
    this.trace?.mark('source')
    this.projectChanged()
  }
  mostRecent=0
  backend='启动中'
  prefs=readSettings()
  private systemDark=globalThis.matchMedia?.('(prefers-color-scheme: dark)')
  look=readLook(this.prefs.dark,this.prefs.sky,storedFinish())
  private committed=this.look
  get finish(){return this.look.finish}
  projectRevision=0
  projectChanged=()=>{this.projectRevision++;this.update()}
  assemblyFinish=this.finish==='樱铠'?'粉晶':this.finish
  constructor(){
    workspaceLayout.subscribe(()=>{if(!this.switching)this.projectChanged()})
    this.prefs={...this.prefs,sky:this.look.sky,dark:darkFor(this.look,!!this.systemDark?.matches)}
  }
  setLook=(look:Look,commit=true)=>{
    this.look=look
    this.prefs={...this.prefs,sky:look.sky,dark:darkFor(look,!!this.systemDark?.matches)}
    if(commit){
      if(JSON.stringify(this.committed)!==JSON.stringify(look))this.projectRevision++
      this.committed=look
      if(look.finish!=='樱铠')this.assemblyFinish=look.finish
      try{
        localStorage.setItem(appearanceKey,JSON.stringify(look))
        localStorage.setItem('relay.visual.finish',look.finish)
        localStorage.setItem('relay.v1.preferences',JSON.stringify(this.prefs))
      }catch{this.toast('外观仅在本次打开时生效，无法写入本机',true);return false}
    }
    this.update()
    return true
  }
  setFinish=(name:string)=>{
    if(isFinish(name)&&name!==this.finish)this.setLook({...this.look,finish:name})
  }
  loadStudy=new LoadStudy(restore())
  configureLoad=(s:Settings)=>{
    const next=readModel(JSON.stringify(s))
    this.evidence=invalidateEvidence(this.evidence,this.loadStudy.settings,next)
    this.loadStudy=new LoadStudy(next)
    this.trace?.mark('settings')
    let saved=true
    try{localStorage.setItem(modelKey,JSON.stringify(next))}catch{saved=false}
    this.projectChanged();this.signal()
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
  private statusTick=0
  private lastPoll=0
  private started=false
  private liveTimer?:number
  private rateTimer?:number
  private observers=new Set<()=>void>()
  private liveObservers=new Set<()=>void>()
  private statusObservers=new Set<()=>void>()
  private sampleObservers=new Set<()=>void>()
  subscribe=(cb:()=>void)=>{this.observers.add(cb);return ()=>{this.observers.delete(cb)}}
  sampleSubscribe=(cb:()=>void)=>{this.sampleObservers.add(cb);return ()=>{this.sampleObservers.delete(cb)}}
  liveSubscribe=(cb:()=>void)=>{
    this.liveObservers.add(cb);this.syncTimers()
    return ()=>{this.liveObservers.delete(cb);this.syncTimers()}
  }
  statusSubscribe=(cb:()=>void)=>{
    this.statusObservers.add(cb);this.syncTimers()
    return ()=>{this.statusObservers.delete(cb);this.syncTimers()}
  }
  getTick=()=>this.tick
  getDataTick=()=>this.dataTick
  getStatusTick=()=>this.statusTick
  private refreshStatus=()=>{this.statusTick++;this.statusObservers.forEach(cb=>cb())}
  update=()=>{this.tick++;this.observers.forEach(cb=>cb());this.refreshStatus()}
  signal=()=>{this.dataTick++;this.liveObservers.forEach(cb=>cb())}
  // 读数和采样诊断使用独立时钟。没有订阅者或页面隐藏时不唤醒 React。
  private syncTimers=()=>{
    if(!this.started)return
    if(!document.hidden&&this.liveObservers.size){
      this.liveTimer??=window.setInterval(this.signal,100)
    }else if(this.liveTimer!==undefined){
      window.clearInterval(this.liveTimer);this.liveTimer=undefined
    }
    if(document.hidden||!this.statusObservers.size){
      if(this.rateTimer!==undefined){window.clearInterval(this.rateTimer);this.rateTimer=undefined}
    }else if(this.rateTimer===undefined){
      let previous=this.lastPoll,stamp=performance.now()
      this.rateTimer=window.setInterval(()=>{
        const now=performance.now()
        if(now<=stamp)return
        const running=this.running
        this.rate=Math.round((this.lastPoll-previous)*1000/(now-stamp))
        previous=this.lastPoll;stamp=now;this.firstBatch=false
        // 录制按钮依赖运行状态，仅在启停边界唤醒普通订阅。
        if(running!==this.running)this.update()
        else this.refreshStatus()
      },1000)
    }
  }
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
    if(!document.hidden)this.sampleObservers.forEach(cb=>cb())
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
    if(k==='dark'){this.setLook({...this.look,scheme:this.prefs.dark?'light':'dark'});return}
    if(k==='sky'){this.setLook({...this.look,sky:!this.prefs.sky});return}
    this.prefs={...this.prefs,[k]:!this.prefs[k]}
    try{localStorage.setItem('relay.v1.preferences',JSON.stringify(this.prefs))}catch{/* Local preferences are optional. */}
    this.update()
  }
  toggleDevice=(id:string)=>{
    const d=this.devices.find(dev=>dev.id===id)
    if(!d)return
    this.nextCut=true
    this.projectRevision++
    this.trace?.mark('device')
    d.active=!d.active
    if(!d.active){
      if(id==='keys'){this.input.keys.clear();this.pressedCodes.clear()}
      if(id==='mouse'){this.input.wheel=0;this.input.buttons=0;this.input.x=this.input.y=0}
    }
    this.log(d.name+(d.active?' 已启用':' 已停用'), d.active?'ok':'warn')
    this.signal()
  }
  add=(name:string)=>{
    let next=(++this.seq)%999999999||999999999
    while(this.devices.some(d=>d.id==='node'+next))next=next%999999999+1
    const d:Device={type:'node',id:'node'+next,name,info:'Virtual · 2 CH',active:true}
    this.projectRevision++
    this.trace?.mark('device')
    this.devices.push(d)
    this.log('添加了 '+name,'ok')
    return d.id
  }
  remove=(id:string)=>{
    if(this.devices.find(d=>d.id===id)?.type!=='node')return
    this.nextCut=true
    this.projectRevision++
    this.trace?.mark('device')
    this.devices=this.devices.filter(d=>d.id!==id)
    this.routes=this.routes.map((r,i)=>r.source.startsWith(id+'.')?defaults()[i]:r)
    this.log('移除了虚拟节点','warn')
  }
  setManual=(i:number,value:number|null)=>{
    const changed=(this.manual[i]===null)!==(value===null)
    this.trace?.mark(value===null?'follow':'manual')
    this.manual[i]=value
    this.nextCut=true
    this.last={t:this.last.t,cut:true,v:mapped(this.routes,this.sources,this.manual).map((v,k)=>
      this.routes[k].rate&&this.manual[k]===null?this.last.v[k]:v)}
    if(changed)this.log('J'+i+(value===null?' 已恢复跟随':' 已切至手动'),'info')
    this.signal()
  }
  follow=()=>{
    this.trace?.mark('follow')
    this.manual.fill(null)
    this.nextCut=true
    this.last={t:this.last.t,cut:true,v:mapped(this.routes,this.sources,this.manual).map((v,k)=>
      this.routes[k].rate&&this.manual[k]===null?this.last.v[k]:v)}
    this.log('全部关节已恢复跟随','ok')
    this.signal()
  }
  apply=(routes:Route[])=>{
    this.trace?.mark('mapping')
    this.clearInput()
    const current=this.last.v
    this.projectRevision++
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
    this.trace=new TraceBuilder(this.startTime,this.setup())
    this.record=[{t:0,v:[...this.last.v]}]
    this.log('开始录制关节数据','record')
  }
  stopCapture=()=>{
    if(!this.record)return
    if(this.record.length<2){this.record=null;this.trace=null;this.toast('录制时间过短',true);return}
    const now=new Date()
    const name='工作台录制 '+clockText(now)
    const id=++this.seq
    this.captures.unshift({id,name,date:now.toLocaleDateString('zh-CN'),frames:this.record,trace:this.trace?.snapshot()})
    this.projectRevision++
    this.mostRecent=id
    const duration=fmt(this.elapsed)
    this.record=null;this.trace=null
    this.log('录制完成 · '+duration,'ok')
    this.toast('录制已加入「数据回放」 · '+duration)
  }
  inProgress=():Recording|null=>{
    if(!this.record||!this.trace||this.record.length<2)return null
    const trace=this.trace.snapshot()
    return {name:'恢复的录制',date:trace.started.slice(0,10),frames:this.record.slice(),trace}
  }
  private projectEpoch=0
  snapshot=():Project=>({
    created:new Date().toISOString(),look:{...this.committed},
    profile:this.loadStudy.settings,
    workspace:{layout:workspaceLayout.snapshot(),viewpoint:this.viewpoint,evidence:this.evidence},
    devices:this.devices.map(d=>({...d})),routes:this.routes.map(r=>({...r})),
    // 完成的片段是不可变的，避免重复复制整段记录。
    clips:this.captures.filter(c=>c.id!==0).map(({name,date,frames,trace})=>({name,date,frames,...(trace?{trace}:{})}))
  })
  restoreProject=(project:Project)=>{
    if(this.record)throw Error('请先停止录制，再打开项目')
    const study=new LoadStudy(project.profile)
    const view=project.workspace??freshWorkspace()
    this.switching=true
    try{workspaceLayout.replace(view.layout)}finally{this.switching=false}
    this.viewpoint=view.viewpoint
    this.evidence=view.evidence
    const demo=this.captures.find(c=>c.id===0)!
    this.projectEpoch++
    this.pressedCodes.clear()
    this.input=blankInput()
    this.devices=project.devices.map(d=>({...d}))
    for(const d of this.devices)if(d.type==='node')this.seq=Math.max(this.seq,Number(d.id.slice(4)))
    this.routes=project.routes.map(r=>({...r}))
    this.manual.fill(null)
    this.plotPaused=false
    this.hiddenMotors=0
    this.captures=[...project.clips.map(c=>({...c,id:++this.seq})),demo]
    this.mostRecent=this.captures[0].id
    const t=this.last.t
    this.sources=sourceValues(t,sensorFrame(t),this.devices,this.input)
    this.last={t,v:mapped(this.routes,this.sources,this.manual),cut:true}
    this.samples=[this.last]
    this.nextCut=true
    this.loadStudy=study
    let retained=this.setLook(project.look)
    try{localStorage.setItem(modelKey,JSON.stringify(study.settings))}catch{retained=false}
    this.projectRevision++
    this.log('已切换项目 · '+project.clips.length+' 个片段','ok')
    this.signal()
    window.dispatchEvent(new Event('relay:project-change'))
    return retained
  }
  appendRecording=(clip:Recording)=>{
    if(this.captures.length+(this.record?1:0)>=13)throw Error('片段已满，请先删除一条')
    const id=++this.seq
    this.captures.unshift({...clip,id})
    this.mostRecent=id
    this.projectRevision++
    this.log('已导入回放片段','ok')
    this.toast('已导入 '+fmt(clip.frames.at(-1)!.t)+' 的片段')
  }
  importClip=async(file:File)=>{
    const epoch=this.projectEpoch
    try{
      const complete=/\.relayclip$/i.test(file.name)
      if(complete){
        if(file.size>recordingLimit)throw Error('完整片段不能超过 5 MB')
        const clip=decodeRecording(await file.text())
        if(this.projectEpoch===epoch)this.appendRecording(clip)
        return
      }
      if(file.size>2000000)throw Error('片段文件过大，请选择小于 2 MB 的 CSV')
      const frames=parseCSV(await file.text())
      if(this.projectEpoch!==epoch)return
      const name=file.name.replace(/\.csv$/i,'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,48)
      this.appendRecording({name:name||'导入片段',date:'已导入',frames})
    }catch(error){this.toast(error instanceof Error?error.message:'文件读取失败',true)}
  }
  export=(frames:Frame[])=>saveCSV(asCSV(frames))
  ingest=(t:number,raw:number[])=>{
    const state=this.reception.push(t,raw)
    if(state==='reject')return false
    this.lastPoll++
    this.accept(t,raw,state==='gap')
    return true
  }
  private accept(t:number,raw:number[],interrupted=false){
    if(interrupted){this.nextCut=true;this.trace?.mark('gap')}
    this.sources=sourceValues(t,raw,this.devices,this.input)
    const values=mapped(this.routes,this.sources,this.manual)
    for(let i=0;i<values.length;i++){
      const route=this.routes[i]
      if(route.rate&&this.manual[i]===null&&this.sources[route.source]!==undefined)
        values[i]=drive(route,values[i],this.last.v[i],interrupted?0:t-this.last.t)
    }
    this.last=this.nextCut?{t,v:values,cut:true}:{t,v:values}
    this.nextCut=false
    this.samples.push(this.last)
    if(this.samples.length>Hz*33)this.samples.splice(0,Hz*2)
    if(this.record){
      if(t-this.startTime>durationLimit+.0001)this.stopCapture()
      else {
        this.trace?.append(this.record.length,!!this.last.cut,this.setup)
        this.record.push({t:t-this.startTime,v:[...this.last.v],cut:this.last.cut})
        if(this.elapsed>=durationLimit-.0001)this.stopCapture()
      }
    }
  }
  clearInput=()=>{
    this.pressedCodes.clear()
    this.input=blankInput()
    this.signal()
  }
  start=()=>{
    if(this.started)return
    this.started=true
    // Before the first input there are only six unmodified default pad channels.
    for(let i=-30*Hz;i<0;i++)this.samples.push({t:i/Hz,v:sensorFrame(i/Hz).slice(0,6)})
    this.accept(0,sensorFrame(0))
    this.log('工作台已就绪','ok')
    this.log('已加载 6 路输入映射')
    this.log('3 个虚拟设备已接入','ok')
    this.log('键鼠输入仅在窗口内生效')
    const syncPreview=startBridge(this.ingest,s=>{this.backend=s;this.update()},this.toast,
      this.arrive,this.reception.badFrame,this.reception.badPacket,{
        recording:()=>!!this.record,
        paused:()=>{
          this.rate=0;this.firstBatch=false
          this.log('页面隐藏且未在录制，已暂停网页模拟采样')
        },
        resumed:ms=>{
          this.nextCut=true
          this.log('网页模拟已恢复，隐藏期间暂停 '+(ms/1000).toFixed(1)+' 秒，未补采')
        }
      })
    this.systemDark?.addEventListener('change',()=>{if(this.look.scheme==='auto')this.setLook(this.look,false)})
    const pressedCodes=this.pressedCodes
    const inactive=()=>!!document.querySelector('dialog[open],.island.expanded,.tab-host:not([hidden]) .lib-layout')
    let keyboardNavigation=false
    window.addEventListener('pointerdown',()=>{keyboardNavigation=false},true)
    const setKey=(e:KeyboardEvent,on:boolean)=>{
      if(e.code==='Tab')keyboardNavigation=true
      const k=normalKey(e.code)
      if(!k||!this.connected('keys'))return
      if(on){
        if(e.defaultPrevented||e.isComposing||inactive()||(e.target as HTMLElement)?.closest?.('input,textarea,select,dialog,[contenteditable=true],[role=dialog],[data-capture-keys]')||e.metaKey||e.ctrlKey||e.altKey)return
        const used=this.routes.some(r=>r.source.startsWith('keys.')&&pairOf(r).includes(k))
        if(e.code==='Space'&&(!used||keyboardNavigation)&&(e.target as HTMLElement)?.closest?.('button,[role=button]'))return
        if(used&&e.cancelable)e.preventDefault()
        if(e.repeat)return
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
      if(inactive()||(e.target as HTMLElement)?.closest?.('[data-capture-keys],.topbar,.status')){
        if(this.input.buttons||this.input.x||this.input.y)leave()
        return
      }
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
      if(isViewerWheel(e,this.connected('mouse')&&this.routes.some(r=>r.source==='mouse.5')))return
      if(!this.connected('mouse')||!e.deltaY||e.ctrlKey||e.metaKey||e.altKey||inactive())return
      if(!(e.target as HTMLElement)?.closest?.('.workspace,.device-page,.mapping'))return
      if((e.target as HTMLElement)?.closest?.('input,select,dialog,[data-capture-keys],.topbar'))return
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
      if((e.target as HTMLElement)?.closest?.('input,textarea,select,dialog,[contenteditable=true],[role=dialog],[data-capture-keys]'))clear()
    })
    document.addEventListener('visibilitychange',()=>{
      syncPreview?.()
      this.syncTimers()
      if(document.hidden)clear();else{this.update();this.signal()}
    })
    document.documentElement.addEventListener('pointerleave',leave)
    window.addEventListener('pointercancel',leave)
    this.syncTimers()
  }
}
export const bus=new Engine()
export function useStateBus(){
  useSyncExternalStore(bus.subscribe,bus.getTick)
  return bus
}
export function useStatusBus(){
  useSyncExternalStore(bus.statusSubscribe,bus.getStatusTick)
  return bus
}
const held=()=>[bus.input.buttons,bus.input.wheel||0,...bus.input.keys].join('|')
const coordinates=()=>bus.input.x.toFixed(2)+'|'+bus.input.y.toFixed(2)
export function useInputBus(position=false){
  useSyncExternalStore(bus.liveSubscribe,position?coordinates:held)
  return useStateBus()
}
export function useLive(enabled=true){
  useSyncExternalStore(enabled?bus.liveSubscribe:bus.subscribe,enabled?bus.getDataTick:bus.getTick)
  return bus
}
