// 控制器面板只读取带时间列的传感器表格。缓存以本机接收时刻裁切，数据分析使用设备时间。
export const wireLimits = {channels:16,capacity:4096,windowMs:30000,lineBytes:512,pasteBytes:262144,maxRecordBytes:8*1024*1024} as const
export const wireExample='time_ms,seq,temperature[C],humidity[%],light[lx]'
export type CaptureKind='port'|'demo'|'text'
export type Column={name:string,unit:string}
export type Header={time:'time_ms'|'time_us'|'time_s',sequence:boolean,columns:Column[]}
export type Reading={row:number,received:number,micros:number,seq:number|null,values:string[],event:string,cut:boolean}
type Incident={line:number,description:string,invalid:boolean}
const timeUnits={time_us:0,time_ms:3,time_s:6}
const decimal=/^-?\d{1,12}(?:\.\d{1,12})?(?:[eE][+-]?\d{1,2})?$/
const column=/^([a-zA-Z][a-zA-Z0-9_]{0,23})(?:\[((?:[a-zA-Z][a-zA-Z0-9/_\-.]{0,11}|%))\])?$/
const headerStart=/^time_(?:us|ms|s)(?:\s*,|$)/
const split=(s:string)=>s.split(',').map(v=>v.trim())
export function parseHeader(s:string):Header {
  if(!s.trim()||s.length>wireLimits.lineBytes||/[^\x20-\x7e]/.test(s))throw Error('表头请使用一行英文列名，用半角逗号分隔。')
  const [time,...items]=split(s)
  if(time!=='time_ms'&&time!=='time_s'&&time!=='time_us')throw Error('第一列须为 time_ms、time_us 或 time_s。')
  const sequence=items[0]==='seq'
  if(sequence)items.shift()
  if(items.length<1||items.length>wireLimits.channels)throw Error('请提供 1 到 16 个测量通道。')
  const names=new Set(['seq','time_ms','time_us','time_s'])
  const columns=items.map((item,i)=>{
    const match=column.exec(item)
    if(!match)throw Error('第 '+(i+(sequence?3:2))+' 列需用英文字母开头的通道名，可附单位，例如 temp[C]。')
    const [,name,unit='']=match
    if(names.has(name.toLowerCase()))throw Error('通道名重复或属于保留字。')
    names.add(name.toLowerCase())
    return {name,unit}
  })
  return {time,sequence,columns}
}
function parseTime(s:string,unit:Header['time']){
  const digits=timeUnits[unit]
  if(s.length>24||!/^\d+(?:\.\d+)?$/.test(s))return -1
  const [whole,fraction='']=s.split('.')
  if(fraction.length>digits)return -1
  const micros=Number(whole+fraction.padEnd(digits,'0'))
  if(!Number.isSafeInteger(micros))return -1
  // 日志视图采用 JS 毫秒数。拒绝不能精确往返到该微秒值的时间戳。
  return Math.round(micros/1000*1000)===micros?micros:-1
}
function milliseconds(us:number){
  const s=String(us).padStart(4,'0')
  return s.slice(0,-3)+'.'+s.slice(-3)
}
function typical(gaps:readonly number[]){
  if(gaps.length<5)return null
  const times=gaps.slice().sort((a,b)=>a-b)
  const middle=Math.floor(times.length/2)
  return times.length%2?times[middle]:(times[middle-1]+times[middle])/2
}
export class WireTrace {
  readonly kind:CaptureKind
  readonly stats={received:0,bytes:0,invalid:0,duplicates:0,backward:0,seqBreaks:0,skipped:0,long:0,partial:0}
  readonly incidents:Incident[]=[]
  header:Header|null=null
  private readonly manual:Header|null
  private bodyStarted=false
  private readonly data:(Reading|undefined)[]=new Array(wireLimits.capacity)
  private readonly positive:number[]=[]
  private head=0
  private length=0
  private lastByteAt=0
  private tail=''
  private tooLong=false
  private pendingCut=false
  private line=0
  private ended=false
  private recent:Reading|null=null
  constructor(kind:CaptureKind,heading=''){
    this.kind=kind
    this.manual=heading.trim()?parseHeader(heading):null
    this.header=this.manual
  }
  get latest(){return this.recent}
  get size(){return this.length}
  get typicalMs(){const med=typical(this.positive);return med===null?null:med/1000}
  get spanMs(){return this.length?this.recent!.received-this.data[this.head]!.received:0}
  get hasBytes(){return this.stats.bytes>0}
  get closed(){return this.ended}
  rows(count=this.length){
    const rows:Reading[]=[]
    for(let i=Math.max(0,this.length-count);i<this.length;i++)rows.push(this.data[(this.head+i)%wireLimits.capacity]!)
    return rows
  }
  private issue(description:string,invalid:boolean){
    this.incidents.unshift({line:this.line,description,invalid})
    if(this.incidents.length>32)this.incidents.pop()
    if(invalid){this.stats.invalid++;this.pendingCut=true}
  }
  private accept(line:string,at:number){
    if(line.endsWith('\r'))line=line.slice(0,-1)
    if(this.line===1&&line.startsWith('\xef\xbb\xbf'))line=line.slice(3)
    if(!line.trim())return
    if(/[^\x20-\x7e]/.test(line)){this.issue('含非 ASCII 字节或控制符。',true);return}
    line=line.trim()
    if(!this.header||headerStart.test(line)){
      if(!this.header&&!headerStart.test(line)){
        this.issue('等待读取时间表头。设备只发送数值时，请先填写表头。',true)
        return
      }
      let found:Header
      try{found=parseHeader(line)}catch(e){
        if(this.header)this.endForHeader()
        this.issue((e as Error).message,true);return
      }
      if(this.header&&(this.bodyStarted||JSON.stringify(this.header)!==JSON.stringify(found)))this.endForHeader()
      this.header=found;this.bodyStarted=true
      return
    }
    this.bodyStarted=true
    const {time,sequence,columns}=this.header
    const fields=split(line)
    if(fields.length!==1+Number(sequence)+columns.length){this.issue('列数与表头不一致。',true);return}
    const micros=parseTime(fields[0],time)
    if(micros<0){this.issue('时间超出范围或精度高于微秒。',true);return}
    const seq=sequence?Number(fields[1]):null
    if(seq!==null&&(!/^\d{1,10}$/.test(fields[1])||seq>4294967295)){this.issue('序号需要 0 到 4294967295 的整数。',true);return}
    const values=fields.slice(sequence?2:1)
    for(let i=0;i<values.length;i++){
      const field=values[i]
      if(field.length>24||!decimal.test(field)||!Number.isFinite(Number(field))){
        this.issue(columns[i].name+' 不是有效的数字。',true);return
      }
    }
    const messages:string[]=[]
    const prev=this.recent
    if(prev){
      const gap=micros-prev.micros
      if(gap===0){this.stats.duplicates++;messages.push('时间重复')}
      else if(gap<0){this.stats.backward++;messages.push('时间倒序');this.positive.length=0}
      else {
        const median=typical(this.positive)
        if(median!==null&&gap>median*3){this.stats.long++;messages.push('长间隔 '+gap/1000+' ms')}
        if(this.positive.length>=31)this.positive.shift()
        this.positive.push(gap)
      }
      if(seq!==null&&prev.seq!==null){
        const step=(seq-prev.seq)>>>0
        if(step!==1){
          this.stats.seqBreaks++
          if(!step)messages.push('序号重复')
          else if(gap<0||step>=2147483648)messages.push('序号回退或重置')
          else {this.stats.skipped+=step-1;messages.push('序号跳过 '+(step-1)+' 个')}
        }
      }
    }
    const event=messages.join(' · ')
    if(event)this.issue(event,false)
    const reading={row:this.line,received:at,micros,seq,values,event,cut:this.pendingCut||!!event}
    this.pendingCut=false
    while(this.length===wireLimits.capacity||(this.length&&at-this.data[this.head]!.received>wireLimits.windowMs)){
      this.data[this.head]=undefined
      this.head=(this.head+1)%wireLimits.capacity
      this.length--
    }
    this.data[(this.head+this.length)%wireLimits.capacity]=reading
    this.length++
    this.stats.received++
    this.recent=reading
  }
  private endForHeader():never{
    this.ended=true
    this.issue('接收期间出现新表头，本次记录在这里结束。',true)
    throw Error('数据表头重复或改变，请单独开始下一段观察。')
  }
  append(chunk:Uint8Array,at:number){
    if(this.ended)return
    if(!Number.isFinite(at)||at<this.lastByteAt)throw Error('本机计时发生变化，观察已停止。')
    this.lastByteAt=at
    for(const byte of chunk){
      this.stats.bytes++
      if(byte===10){
        this.line++
        const line=this.tail,excess=this.tooLong
        this.tail='';this.tooLong=false
        if(excess)this.issue('一行超过 512 字节，已整行跳过。',true)
        else this.accept(line,at)
      }else if(!this.tooLong){
        if(this.tail.length>=wireLimits.lineBytes){this.tooLong=true;this.tail=''}
        else this.tail+=String.fromCharCode(byte)
      }
    }
  }
  // 串口只收完整行，停止时不能把残缺数字拼成有效数据。粘贴文本自带文件结束边界。
  finish(){
    if(this.ended)return
    this.ended=true
    if(this.tooLong||this.tail){
      this.line++
      if(this.tooLong)this.issue('一行超过 512 字节，已整行跳过。',true)
      else if(this.kind==='port'){this.stats.partial++;this.issue('停止时尾行不完整，已忽略。',true)}
      else this.accept(this.tail,this.lastByteAt)
    }
    this.tail='';this.tooLong=false
  }
  csv(){
    if(!this.header||!this.length)throw Error('暂时没有可导出的有效数据。')
    const {columns}=this.header,source='controller-'+this.kind
    const lines=['time_ms,source,channel,value,unit']
    for(const frame of this.rows()){
      const prefix=milliseconds(frame.micros)+','+source+','
      if(frame.seq!==null)lines.push(prefix+'seq,'+frame.seq+',count')
      for(let i=0;i<columns.length;i++)lines.push(prefix+columns[i].name+','+frame.values[i]+','+columns[i].unit)
    }
    const csv=lines.join('\r\n')+'\r\n'
    if(csv.length>wireLimits.maxRecordBytes)throw Error('记录过大，请缩短观察时长再导出。')
    return csv
  }
}
export function parsePaste(text:string,heading=''){
  if(text.length>wireLimits.pasteBytes)throw Error('粘贴文本上限为 256 KiB。')
  const bytes=new TextEncoder().encode(text)
  if(bytes.length>wireLimits.pasteBytes)throw Error('粘贴文本上限为 256 KiB。')
  const trace=new WireTrace('text',heading)
  trace.append(bytes,0)
  trace.finish()
  if(!trace.size)throw Error(trace.incidents[0]?.description||'请输入表头和至少一行读数。')
  if(trace.size!==trace.stats.received)throw Error('文本超过 4096 帧，请分段粘贴或在数据日志里匹配列。')
  return trace
}
// 传感器示例包含一段长间隔、一条坏行和一次重复，专用于解释诊断。
export function demoCsv(){
  const lines=[wireExample]
  for(let i=0;i<121;i++){
    const n=i<57?i:i+5
    const time=i===95?(n-1)*100:n*100
    const temp=(22+Math.sin(n*.074)*1.4+.4*Math.cos(n*.045)).toFixed(2)
    const humidity=(52+Math.cos(n*.056)*3+Math.sin(n*.18)).toFixed(1)
    lines.push([time,n,i===36?'N/A':temp,humidity,Math.round(305+Math.sin(n*.108)*64+9*Math.cos(n*.43))].join(','))
  }
  return lines.join('\n')
}
export function demoTrace(){
  const trace=new WireTrace('demo')
  const encoder=new TextEncoder()
  for(const [i,row] of demoCsv().split('\n').entries())trace.append(encoder.encode(row+'\n'),i*100)
  trace.finish()
  return trace
}
