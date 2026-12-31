// 独立记录工作台实际提交的三维帧。此处不订阅设备，也不在绘制回调中更新 React。
export type DisplayMode='auto'|'smooth'|'detail'
type Renderer='webgl'|'cpu'
export const displayNames={auto:'自动',smooth:'流畅',detail:'精细'} as const
const key='relay.display.mode.v1'
const duration=5000
const capacity=720
function preference():DisplayMode{
  try{
    const id=localStorage.getItem(key)
    if(id==='detail'||id==='smooth')return id
  }catch{ /* 受限存储下仍可访问工作台 */ }
  return 'auto'
}
export class DisplayHistory {
  mode:DisplayMode
  temporary=false
  private listeners=new Set<()=>void>()
  private effectListeners=new Set<()=>void>()
  private simplified=false
  private pressure=0
  private stableFrom=0
  private wait=6000
  simple=()=>this.mode==='smooth'||(this.mode==='auto'&&this.simplified)
  subscribeEffects=(fn:()=>void)=>{
    this.effectListeners.add(fn)
    return ()=>{this.effectListeners.delete(fn)}
  }
  private setSimple(enable:boolean){
    this.pressure=0;this.stableFrom=0
    this.simplified=enable
    for(const fn of this.effectListeners)fn()
  }
  private assess(now:number,dt:number){
    if(this.mode!=='auto')return
    if(!this.simplified){
      // 单次编译和快速切换页面不算持续卡顿。
      this.pressure=dt>65&&dt<1500?this.pressure+1:Math.max(0,this.pressure-2)
      if(this.pressure>=5)this.setSimple(true)
    }else if(dt>27){
      this.stableFrom=0
    }else if(!this.stableFrom){
      this.stableFrom=now
    }else if(now-this.stableFrom>this.wait){
      this.wait=Math.min(this.wait*3,60000)
      this.setSimple(false)
    }
  }
  private last=-1
  private at=new Float64Array(capacity)
  private intervals=new Float64Array(capacity)
  private submits=new Float64Array(capacity)
  private cursor=0
  private size=0
  private paused=false
  private backend:Renderer|undefined
  private ratio=0
  private light=false
  private start=true
  constructor(initial=preference(),temporary=false){
    this.mode=initial
    this.temporary=temporary
  }
  subscribe=(fn:()=>void)=>{
    this.listeners.add(fn)
    return ()=>{this.listeners.delete(fn)}
  }
  current=()=>this.mode
  setMode=(next:DisplayMode)=>{
    if(!(Object.hasOwn(displayNames,next)))return
    try{localStorage.setItem(key,next);this.temporary=false}catch{this.temporary=true}
    if(next===this.mode)return
    this.mode=next
    this.wait=6000
    this.clear()
    this.setSimple(false)
    for(const fn of this.listeners)fn()
  }
  clear(){
    this.size=0
    this.last=-1
    this.start=true
    this.pressure=0;this.stableFrom=0
    this.light=false
    this.ratio=0
  }
  pause(value:boolean){
    if(this.paused===value)return
    this.paused=value
    this.idle()
  }
  idle(){
    this.pressure=0;this.stableFrom=0
    this.start=true
  }
  frame(now:number,renderMs:number,ratio:number,backend:Renderer,light:boolean){
    if(this.paused||!Number.isFinite(now)||now<0||!Number.isFinite(renderMs)||renderMs<0||!Number.isFinite(ratio)||ratio<=0)return
    if(backend!==this.backend){this.clear();this.backend=backend}
    if(now<=this.last)return
    this.ratio=ratio
    this.light=light
    if(!this.start){
      this.assess(now,now-this.last)
      this.at[this.cursor]=now
      this.intervals[this.cursor]=now-this.last
      this.submits[this.cursor]=renderMs
      this.cursor=(this.cursor+1)%capacity
      if(this.size<capacity)this.size++
    }
    this.last=now
    this.start=false
  }
  // 每 100 ms 取最大间隔。空桶表示未采集，不补零帧。
  series(){
    const points=Array.from<number>({length:duration/100}).fill(0)
    for(let n=1;n<=this.size;n++){
      const i=(this.cursor+capacity-n)%capacity
      const ix=points.length-1-Math.floor((this.last-this.at[i])/100)
      if(ix<0)break
      points[ix]=Math.max(points[ix],this.intervals[i])
    }
    return points
  }
  stats(now=performance.now()){
    const intervals:number[]=[],costs:number[]=[]
    let span=0,slow=0
    // 只在用户查看或页脚刷新时读取环形缓冲。暂停期间保留最后的前台样本。
    for(let n=1;n<=this.size;n++){
      const i=(this.cursor+capacity-n)%capacity
      if(this.last-this.at[i]>=duration)break
      const dt=this.intervals[i]
      intervals.push(dt)
      costs.push(this.submits[i])
      span+=dt
      if(dt>50)slow++
    }
    const count=intervals.length
    const p95=(values:number[])=>values.sort((a,b)=>a-b)[Math.ceil(.95*count)-1]??0
    return {paused:this.paused||this.start||now-this.last>1500,backend:this.backend,ratio:this.ratio,
      light:this.light,simple:this.simple(),count,slow,span,mode:this.mode,fps:span>=400&&count>=2?1000*count/span:0,
      gap95:p95(intervals),submit95:p95(costs)}
  }
}
const quick=typeof location!=='undefined'&&location.hash==='#smooth'
export const displayPerf=quick?new DisplayHistory('smooth',true):new DisplayHistory()
