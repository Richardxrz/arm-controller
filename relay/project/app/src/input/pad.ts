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
  const na=p.axes?.length,nb=p.buttons?.length
  if(!Number.isSafeInteger(na)||!Number.isSafeInteger(nb)||na<0||nb<0||!(na||nb))return null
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
// 本次观察的活动提示只看原值的变化，与预览死区、单次静止偏移和轮询频率无关。
export const activitySpan=.05
class Activity {
  readonly seen:boolean[]=[]
  private low:number[]=[]
  private high:number[]=[]
  get count(){return this.seen.filter(Boolean).length}
  add(values:number[],pressed?:boolean[]){
    for(let i=0;i<values.length;i++){
      const v=values[i]
      this.low[i]=Math.min(this.low[i]??v,v)
      this.high[i]=Math.max(this.high[i]??v,v)
      this.seen[i]=!!(this.seen[i]||pressed?.[i]||this.high[i]-this.low[i]>=activitySpan-1e-9)
    }
  }
  stop(){this.low=[];this.high=[]}
}
export class PadTrace {
  private start=0
  private stamp:number|null=null
  private newest=-Infinity
  private rows:Sample[]=[]
  private head=0
  private slot:number|null=null
  private layout:[number,number]|null=null
  readonly axisActivity=new Activity()
  readonly keyActivity=new Activity()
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
  // 只复制用户明确选中的已停止记录，保留原值精度，不包含设备名称或按键文本。
  snapshot(){
    if(this.live)throw Error('请先停止手柄观察。')
    return this.rows.slice(this.head).map(({ms,axes,buttons})=>({ms,axes:axes.slice(),buttons:buttons.slice()}))
  }
  constructor(selected:number|null=null){this.slot=selected}
  stop(reason:End){
    if(!this.live)return
    this.latest=null;this.reason=reason;this.slots=[]
    this.axisActivity.stop();this.keyActivity.stop()
  }
  add(list:ReadonlyArray<PadInput|null>,time:number){
    if(!this.live||!Number.isFinite(time)||time<0||time-this.newest<limits.stepMs)return false
    this.newest=time
    if(!Array.isArray(list)){this.stop('invalid');return false}
    const pads=list.slice(0,limits.slots).filter((p):p is PadInput=>p?.connected===true&&Number.isInteger(p.index)&&p.index>=0&&p.index<limits.slots)
    this.slots=pads.map(p=>p.index).sort((a,b)=>a-b)
    if(this.slots.some((slot,i)=>i>0&&slot===this.slots[i-1])){this.stop('invalid');return false}
    if(this.slot===null)this.slot=this.slots[0]??null
    const pad=pads.find(p=>p.index===this.slot)
    if(!pad){
      if(this.slot!==null)this.stop('disconnect')
      return false
    }
    const row=readPad(pad)
    if(!row){this.stop('invalid');return false}
    const prev=this.latest
    if(prev&&(this.layout?.[0]!==pad.axes.length||this.layout?.[1]!==pad.buttons.length||
      prev.standard!==row.standard||(row.stamp!==null&&this.stamp!==null&&row.stamp<this.stamp))){
      this.stop('replaced');return false
    }
    if(!prev){this.start=time;this.layout=[pad.axes.length,pad.buttons.length]}
    this.axisActivity.add(row.axes)
    this.keyActivity.add(row.buttons,row.pressed)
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
