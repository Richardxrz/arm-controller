// 只调度显示，不改变采样、回放时钟或原始帧。
export type RenderPath='webgl'|'cpu'
export type RenderMode='auto'|'smooth'|'detail'

export function frameRate(path:RenderPath,interacting:boolean,covered:boolean){
  if(covered)return path==='cpu'?8:12
  if(path==='cpu')return 30
  return interacting?90:60
}

// 每次从上一目标时刻往前排，而非从实际提交时间重新计时。
// 保留一次刷新带来的余量，75 / 90 Hz 屏幕不会长期掉到半频。
// 长时间停顿、焦点变化或切换帧率后，直接从当前帧开始，不追赶漏帧。
export class RenderPacer {
  private due=-Infinity
  private previous=-Infinity
  private rate=0
  reset(){this.due=this.previous=-Infinity;this.rate=0}
  ready(now:number,rate:number){
    if(!Number.isFinite(now)||!(rate>0)||!Number.isFinite(rate))return false
    const step=1000/rate
    const fresh=rate!==this.rate||now<this.previous||now-this.due>=step
    if(!fresh&&now+.35<this.due)return false
    this.due=(fresh?now:this.due)+step
    this.previous=now
    this.rate=rate
    return true
  }
}

// 自动档只在持续掉帧时让出像素预算。GPU 提交通常是异步操作，
// 因此还要观察相邻真实绘制之间的时间，不能只看同步提交用时。
export const settleMs=185
export class MotionBudget {
  private lastMotion=-Infinity
  private lastSubmit=-Infinity
  private pressure=0
  private reduced=false
  private stableSince=-Infinity
  private recoveryMs=2000
  reset(){
    this.lastMotion=this.lastSubmit=-Infinity
    this.pressure=0;this.reduced=false
    this.stableSince=-Infinity;this.recoveryMs=2000
  }
  light(now:number,mode:RenderMode,path:RenderPath,moving:boolean,covered:boolean){
    if(moving)this.lastMotion=now
    else {
      // 中间已正常处理过静止画面，下一帧的间隔来自稀疏输入，不代表渲染超时。
      this.lastSubmit=-Infinity
      this.pressure=0
    }
    if(now-this.lastMotion>=settleMs){
      this.reset()
      return false
    }
    return mode!=='detail'&&(mode==='smooth'||path==='cpu'||covered||this.reduced)
  }
  submitted(now:number,ms:number,covered:boolean){
    const gap=now-this.lastSubmit
    this.lastSubmit=covered?-Infinity:now
    if(covered||!Number.isFinite(gap)||gap<=0)return
    // 软件实现的 WebGL 可能连一次绘制也超过静止宽限；连续慢绘制仍应降载。
    if(gap>=settleMs&&this.lastMotion!==now)return
    // 单次换肤、着色器编译或偶发慢帧不触发来回重分配。
    const late=ms>=13||(gap>31&&gap<1000)
    this.pressure=late?Math.min(3,this.pressure+1):Math.max(0,this.pressure-1)
    if(this.pressure>=3)this.reduced=true
    // 连续的模拟数据可能令模型一直在动。启动慢帧过后也能逐步恢复原分辨率。
    if(covered||late||!this.reduced||gap>23||ms>8){
      this.stableSince=-Infinity
    }else if(!Number.isFinite(this.stableSince)){
      this.stableSince=now
    }else if(now-this.stableSince>=this.recoveryMs){
      this.reduced=false;this.pressure=0;this.stableSince=-Infinity
      this.recoveryMs=Math.min(30000,this.recoveryMs*3)
    }
  }
}

// 以 CSS 尺寸决定投影，绘图缓冲区可以独立调整。静止时恢复原始分辨率。
export function renderRatio(path:RenderPath,w:number,h:number,dpr:number,light:boolean){
  const area=Math.max(1,w*h)
  const cpu=path==='cpu'
  const normal=cpu?Math.min(1.45,Math.sqrt(850000/area)):
    Math.min(1.5,Math.max(1.16,dpr||1),Math.sqrt(1920*1200/area))
  if(!light)return normal
  return Math.min(1,normal*(cpu?.72:.8),Math.sqrt((cpu?380000:1280*810)/area))
}
