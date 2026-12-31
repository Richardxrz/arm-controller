import type {SourceChannel,SourcePoint,SourceSnapshot} from './sourceData.ts'

export const sourceFileLimits=Object.freeze({bytes:12*1024*1024,channels:256,points:300_000})
const kinds={pad:'手柄',serial:'串口',text:'文本',log:'日志'} as const
const units=new Set([
  '','ratio','%','C','°C','°F','K','lx','Pa','hPa','kPa','bar','ppm',
  'V','mV','µV','A','mA','µA','W','mW','kW','J','Wh','Ah','mAh','Ω','kΩ',
  'Hz','kHz','MHz','s','ms','µs','us','ns','m','cm','mm','µm','m/s','mm/s',
  'm/s²','m/s^2','g','kg','N','N·m','Nm','°','deg','rad','°/s','deg/s','rad/s',
  'rpm','dB','dBA','T','mT','µT'
])
type Row=[ms:number,value:number,line:number,cut?:0|1,sequence?:number|null,receivedMs?:number]
const invalid=()=>new Error('无效的 .relayio 快照。请检查文件格式、字段及记录内容。')
const tooMany=()=>new Error('快照最多包含 256 个通道，合计最多 300,000 个样本。')
const tooLarge=()=>new Error('单份 .relayio 快照不能超过 12 MiB。')
const utf8=new TextEncoder()
function checkSize(text:string){
  if(typeof text!=='string')throw invalid()
  if(text.length>sourceFileLimits.bytes)throw tooLarge()
  const bytes=utf8.encode(text).length
  if(bytes>sourceFileLimits.bytes)throw tooLarge()
  return bytes
}

function sourceType(kind:unknown,origin:unknown){
  if((kind!=='pad'&&kind!=='serial'&&kind!=='text'&&kind!=='log')||
     (origin!=='snapshot'&&origin!=='demo'))
    throw new Error('仅支持停止后的离线快照或示例，不能使用实时来源。')
  return {kind,origin} as const
}
const validTime=(v:unknown):v is number=>typeof v==='number'&&Math.abs(v)<=Number.MAX_SAFE_INTEGER
function checkRow(row:unknown,kind:keyof typeof kinds,previous:number):asserts row is Row{
  if(!Array.isArray(row)||row.length<3||row.length>6)throw invalid()
  const [time,value,line,cut,sequence,received]=row
  if(!validTime(time)||time<0||!Number.isFinite(value))throw invalid()
  if(!Number.isInteger(line)||line<=previous||line>0x7fffffff)
    throw new Error('同一通道的来源行号须为严格递增的正整数，最大为 2147483647。')
  if(row.length>=4&&cut!==0&&cut!==1)throw invalid()
  if(row.length>=5){
    if(kind!=='serial'&&kind!=='text')throw invalid()
    if(sequence===null ? row.length!==6 : !Number.isInteger(sequence)||sequence<0||sequence>0xffffffff)
      throw invalid()
  }
  if(row.length===6&&(kind!=='serial'||!validTime(received)||received<0))throw invalid()
}

// 同一来源各通道共用时间原点，到达时间另计。相减使用已有的双精度毫秒，
// 不重建时间戳原文。跨度导致两个不同时刻合并时拒绝导出，以免产生伪重复。
function relativeTo(start:number){
  const seen=new Map<number,number>()
  return (time:number)=>{
    if(start===0)return time
    const offset=time-start
    if(seen.has(offset)&&seen.get(offset)!==time)
      throw new Error('时间跨度过大，无法区分相邻时刻。请缩短记录后再导出。')
    seen.set(offset,time)
    return offset
  }
}

// 仅投影选定来源的诊断数值。事件、原始文本、文件名、时钟名和通道名均不入文件。
// 读数、行号、时序及序号仍可能透露来源特征，分享前需自行检查。
export function encodeSourceFile(source:SourceSnapshot):string{
  if(!source||!Array.isArray(source.channels)||!source.channels.length)throw invalid()
  const {kind,origin}=sourceType(source.kind,source.origin)
  if(source.channels.length>sourceFileLimits.channels)throw tooMany()
  let start=Infinity,arrival=Infinity,size=0
  for(const ch of source.channels){
    if(!ch||ch.current!==null||!Array.isArray(ch.points)||!ch.points.length)throw invalid()
    if((size+=ch.points.length)>sourceFileLimits.points)throw tooMany()
    for(const p of ch.points){
      if(!p||!validTime(p.time))throw invalid()
      start=Math.min(start,p.time)
      if(p.receivedMs!==undefined){
        if(!validTime(p.receivedMs))throw invalid()
        arrival=Math.min(arrival,p.receivedMs)
      }
    }
  }
  const ms=relativeTo(start),received=relativeTo(arrival)
  // 分块写入已经验证的数值，避免先保留几十万个元组才发现超限。
  const parts:string[]=[]
  let bytes=2 // 预留末尾的 ]}
  function append(text:string){
    if((bytes+=text.length)>sourceFileLimits.bytes)throw tooLarge()
    parts.push(text)
  }
  append('{"format":"relayio","version":1,"kind":"'+kind+'","origin":"'+origin+'","channels":[')
  for(const [index,ch] of source.channels.entries()){
    const unit=units.has(ch.unit)?ch.unit:''
    bytes+=utf8.encode(unit).length-unit.length // 唯一可能含非 ASCII 字符的字段
    const block=[(index?',':'')+'{"unit":'+JSON.stringify(unit)+',"points":[']
    let last=0
    for(const p of ch.points){
      if((p.cut!==undefined&&typeof p.cut!=='boolean')||p.sequence===null)throw invalid()
      const row:Row=[ms(p.time),p.value,p.line]
      if(p.cut||p.sequence!==undefined||p.receivedMs!==undefined)row.push(p.cut?1:0)
      if(p.sequence!==undefined||p.receivedMs!==undefined)row.push(p.sequence??null)
      if(p.receivedMs!==undefined)row.push(received(p.receivedMs))
      checkRow(row,kind,last)
      // JSON.stringify 会把读数 -0 改成 0。数值和 null 逐项写出可保留符号。
      const cells=row.map(v=>v===null?'null':Object.is(v,-0)?'-0':v)
      block.push((last?',[':'[')+cells.join(',')+']')
      last=p.line
      if(block.length>=1024){
        append(block.join(''))
        block.length=0
      }
    }
    append(block.join('')+']}')
  }
  return parts.join('')+']}'
}

// 数字可能用短指数表示，转回 JS 十进制形式后会变长。记录可能增加的字节数。
// 同时避免极小数被解析成 0、带小数的行号或版本被四舍五入成整数。
function numberGrowth(raw:string,integer:boolean){
  if(raw.length<16&&!/[eE]/.test(raw))return 0
  const value=Number(raw)
  if(!Number.isFinite(value))throw invalid()
  if(value===0||integer){
    const [mantissa,exponent='0']=raw.split(/[eE]/)
    if(value===0&&/[1-9]/.test(mantissa))throw invalid()
    const point=mantissa.indexOf('.')
    const shift=Number(exponent)-(point<0?0:mantissa.length-point-1)
    if(shift<0&&/[1-9]/.test(mantissa.replace('.','').slice(shift)))throw invalid()
  }
  return Math.max(0,String(value).length-raw.length)
}

// 在 JSON.parse 之前限制容器数量、深度和每层宽度。v1 根对象恰好 5 个键，
// 通道对象恰好 2 个键；同时检查物理键数和解析后的自有键，拒绝重复键。
// 最长合法字符串为 channels / snapshot，全部使用 Unicode 转义时为 48 个字符。
function parse(text:string){
  let estimate=checkSize(text)
  const tokens=/"(?:[^"\\]|\\.){0,48}"|[{}\[\],"]|[0-9.eE+-]+/g
  let depth=0,channels=0,points=0
  const commas=[0,0,0,0,0,0]
  const widths=[0,5,sourceFileLimits.channels,2,sourceFileLimits.points,6]
  let match:RegExpExecArray|null
  while((match=tokens.exec(text))){
    const token=match[0]
    switch(token){
      case '{':
        if(depth!==0&&depth!==2)throw invalid()
        if(depth===2&&++channels>sourceFileLimits.channels)throw tooMany()
        commas[++depth]=0
        break
      case '[':
        if(depth!==1&&depth!==3&&depth!==4)throw invalid()
        if(depth===4&&++points>sourceFileLimits.points)throw tooMany()
        commas[++depth]=0
        break
      case '}':case ']':
        if(--depth<0)throw invalid()
        break
      case ',':
        if(++commas[depth]>=widths[depth])throw depth===2||depth===4?tooMany():invalid()
        break
      case '"':throw invalid()
      default:
        if(token[0]==='"'){
          if(depth!==1&&depth!==3)throw invalid()
          break
        }
        estimate+=numberGrowth(token,depth===1||(depth===5&&commas[depth]>=2&&commas[depth]<=4))
    }
  }
  if(depth!==0)throw invalid()
  try{return {file:JSON.parse(text) as unknown,checkExport:estimate>sourceFileLimits.bytes}}
  catch{throw invalid()}
}
function object(value:unknown,keys:string[]):asserts value is Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||
      keys.some(k=>!Object.hasOwn(value,k)))throw invalid()
}

export function decodeSourceFile(text:string):SourceSnapshot{
  const {file,checkExport}=parse(text)
  object(file,['format','version','kind','origin','channels'])
  if(file.format!=='relayio'||file.version!==1)throw new Error('仅支持 .relayio 格式的版本 1 快照。')
  const {kind,origin}=sourceType(file.kind,file.origin)
  if(!Array.isArray(file.channels)||!file.channels.length)throw invalid()
  let start=Infinity,arrival=Infinity
  const channels:SourceChannel[]=file.channels.map((ch:unknown,i:number)=>{
    object(ch,['unit','points'])
    if(typeof ch.unit!=='string'||!units.has(ch.unit)||!Array.isArray(ch.points)||!ch.points.length)
      throw invalid()
    let last=0
    const points=ch.points.map((row:unknown):SourcePoint=>{
      checkRow(row,kind,last)
      const [time,value,line,cut,sequence,receivedMs]=row
      last=line
      start=Math.min(start,time)
      if(receivedMs!==undefined)arrival=Math.min(arrival,receivedMs)
      return {time,value,line,...(cut?{cut:true}:{}),...(sequence!=null?{sequence}:{}),
        ...(receivedMs!==undefined?{receivedMs}:{})}
    })
    return {id:'relayio-'+(i+1),name:'通道 '+(i+1),unit:ch.unit,current:null,points}
  })
  if(start!==0||(arrival!==Infinity&&arrival!==0))
    throw new Error('快照的来源时间和接收时间须分别从 0 ms 起计。')
  const source:SourceSnapshot={
    kind,origin,name:'导入的'+kinds[kind]+(origin==='demo'?'示例':'快照'),
    identity:'.relayio v1',status:'只读 · 离线导入',
    clock:'来源最早时刻为 0 ms'+(arrival===Infinity?'':' · 到达时间独立归零'),
    note:'使用双精度相对毫秒，保留来源行序。无原始名称、事件文本和绝对时间，不能据此推断跨来源同步。',
    channels,events:[]
  }
  // 空格与转义字符可能抵消数字增长，仅在估算超限时核实完整大小。
  if(checkExport)encodeSourceFile(source)
  return source
}
