// 浏览器读取的是当前状态。轮询时间和设备更新时间各自独立，导出只使用本次观察的单调时钟。
export const limits={slots:8,axes:16,buttons:32,windowMs:30_000,stepMs:32,capacity:960} as const
export type PadInput=Pick<Gamepad,'index'|'connected'|'timestamp'|'axes'|'mapping'>&{
  buttons:ReadonlyArray<Pick<GamepadButton,'value'|'pressed'>>
}
export type Reading={slot:number,standard:boolean,stamp:number|null,axes:number[],buttons:number[],pressed:boolean[],limited:boolean}
export type Sample={ms:number,axes:number[],buttons:number[]}
export type End='manual'|'denied'|'hidden'|'disconnect'|'invalid'|'replaced'|'idle'
const valid=(v:unknown,lo:number):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=lo&&v<=1
export function readPad(p:PadInput):Reading|null{
  if(!p.connected||!Number.isInteger(p.index)||p.index<0||p.index>=limits.slots)return null
  const na=p.axes.length,nb=p.buttons.length
  if(!(na||nb))return null
  const axes:number[]=[],buttons:number[]=[],pressed:boolean[]=[]
  for(let i=0;i<Math.min(limits.axes,na);i++){
    const v=p.axes[i]
    if(!valid(v,-1))return null
    axes.push(v)
  }
  for(let i=0;i<Math.min(limits.buttons,nb);i++){
    const b=p.buttons[i]
    if(!b||!valid(b.value,0)||typeof b.pressed!=='boolean')return null
    buttons.push(b.value)
    pressed.push(b.pressed)
  }
  return {slot:p.index,standard:p.mapping==='standard',stamp:Number.isFinite(p.timestamp)&&p.timestamp>0?p.timestamp:null,
    axes,buttons,pressed,limited:na>limits.axes||nb>limits.buttons}
}
export function axisView(value:number,zone:number){
  // 仅影响界面。保留原始通道并线性映射剩余量程。
  const z=Math.min(.4,Math.max(0,zone))
  return Math.abs(value)<=z?0:Math.sign(value)*(Math.abs(value)-z)/(1-z)
}
export class PadTrace {
  private start=0
  private stamp:number|null=null
  private newest=-Infinity
  private rows:Sample[]=[]
  private head=0
  private slot:number|null=null
  latest:Reading|null=null
  slots:number[]=[]
  reason:End|null=null
  total=0
  updates=0
  readonly presses:number[]=[]
  get selected(){return this.slot}
  get size(){return this.rows.length-this.head}
  get span(){return this.size>1?this.rows.at(-1)!.ms-this.rows[this.head].ms:0}
  get live(){return this.reason===null}
  constructor(selected:number|null=null){this.slot=selected}
  stop(reason:End){
    if(!this.live)return
    this.latest=null;this.reason=reason;this.slots=[]
  }
  add(list:ReadonlyArray<PadInput|null>,time:number){
    if(!this.live||!Number.isFinite(time)||time<0||time-this.newest<limits.stepMs)return false
    this.newest=time
    const pads=list.slice(0,limits.slots).filter((p):p is PadInput=>!!p?.connected&&Number.isInteger(p.index)&&p.index>=0&&p.index<limits.slots)
    this.slots=pads.map(p=>p.index)
    if(this.slot===null)this.slot=this.slots[0]??null
    const pad=pads.find(p=>p.index===this.slot)
    if(!pad){
      if(this.slot!==null)this.stop('disconnect')
      return false
    }
    const row=readPad(pad)
    if(!row){this.stop('invalid');return false}
    const prev=this.latest
    if(prev&&(prev.axes.length!==row.axes.length||prev.buttons.length!==row.buttons.length||
      prev.standard!==row.standard||(row.stamp!==null&&this.stamp!==null&&row.stamp<this.stamp))){
      this.stop('replaced');return false
    }
    if(!prev)this.start=time
    for(let i=0;i<row.pressed.length;i++){
      this.presses[i]=(this.presses[i]??0)+(row.pressed[i]&&!prev?.pressed[i]?1:0)
    }
    if(row.stamp!==null){
      if(this.stamp!==null&&row.stamp>this.stamp)this.updates++
      this.stamp=row.stamp
    }
    const ms=Math.round((time-this.start)*1000)/1000
    this.total++
    this.latest=row
    this.rows.push({ms,axes:row.axes,buttons:row.buttons})
    while(this.size>limits.capacity||ms-this.rows[this.head].ms>limits.windowMs)this.head++
    if(this.head>=128){this.rows=this.rows.slice(this.head);this.head=0}
    return true
  }
  timing(){
    const gaps:number[]=[]
    for(let i=this.head+1;i<this.rows.length;i++)gaps.push(this.rows[i].ms-this.rows[i-1].ms)
    gaps.sort((a,b)=>a-b)
    return {p95:gaps[Math.ceil(.95*gaps.length)-1]??null,max:gaps.at(-1)??null}
  }
  export(){
    if(!this.size||this.slot===null)throw Error('当前没有可导出的读数')
    const source='gamepad-'+(this.slot+1)
    const lines=['time_ms,source,channel,value,unit']
    for(let i=this.head;i<this.rows.length;i++){
      const r=this.rows[i],prefix=r.ms.toFixed(3)+','+source+','
      r.axes.forEach((v,index)=>lines.push(prefix+'axis-'+index+','+v.toFixed(6)+',ratio'))
      r.buttons.forEach((v,index)=>lines.push(prefix+'button-'+index+','+v.toFixed(6)+',ratio'))
    }
    return lines.join('\r\n')+'\r\n'
  }
}
