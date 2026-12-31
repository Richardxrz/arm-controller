import {ReceiveMeter} from './receive.ts'
// 端口对象不持久化。授权选择与开始观察分开，传输层没有写入路径。
export const rates=[9600,19200,38400,57600,115200,230400,460800,921600] as const
export type PortChoice={key:string;name:string}
type ListReply={supported:boolean;ports:PortChoice[];error?:string}
type Reply={ok:boolean;error?:string;data?:string;stats?:unknown}
type Callback<T>=(reply:T)=>void
export type NativePorts={
  listPorts:(then:Callback<ListReply>)=>void
  openAt:(key:string,baud:number,session:string,then:Callback<Reply>)=>void
  readPacket:(session:string,then:Callback<Reply>)=>void
  closeSession:(session:string)=>void
}
export type BrowserPort={
  open:(options:{baudRate:number;dataBits:8;stopBits:1;parity:'none';flowControl:'none';bufferSize:number})=>Promise<void>
  close:()=>Promise<void>
  readonly readable:ReadableStream<Uint8Array>|null
}
export type WebSerial={requestPort:()=>Promise<BrowserPort>}
export type Source={type:'native',bridge:NativePorts,key:string}|{type:'web',port:BrowserPort}
type Observer={begin:(meter:ReceiveMeter)=>void,consume:(chunk:Uint8Array)=>void}
export function webSerial():WebSerial|undefined{
  try{
    const serial=(navigator as Navigator&{serial?:WebSerial}).serial
    if(typeof serial?.requestPort==='function')return serial
  }catch{ /* 受限环境不提供选择按钮 */ }
}
const errorText=(e:unknown)=>e instanceof Error?e.message:'输入设备未就绪。'
export function describePortError(e:unknown){
  switch((e as {name?:string})?.name){
    case 'NotFoundError':return '未选择端口，尚未开始接收。'
    case 'SecurityError':case 'NotAllowedError':return '当前窗口未获串口授权。可以使用离线示例或粘贴数据。'
    case 'InvalidStateError':return '端口正在使用或尚未关闭，请稍后重新选择。'
    case 'NetworkError':case 'NotReadableError':return '端口不可用，请检查连接和占用情况。'
    case 'BreakError':case 'FramingError':case 'ParityError':case 'BufferOverrunError':case 'OverrunError':
      return '串口接收发生错误，请检查速率和数据格式。'
    default:return errorText(e).slice(0,180)
  }
}
function response<T>(invoke:(cb:Callback<T>)=>void,signal:AbortSignal,ms=3500){
  return new Promise<T>((resolve,reject)=>{
    if(signal.aborted){reject(signal.reason);return}
    const release=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancel)}
    const cancel=()=>{release();reject(signal.reason)}
    const timer=setTimeout(()=>{release();reject(Error('桌面串口服务没有及时回应，请重新选择端口。'))},ms)
    signal.addEventListener('abort',cancel,{once:true})
    try{invoke(result=>{release();resolve(result)})}catch(e){release();reject(e)}
  })
}
export async function listNative(bridge:NativePorts,signal:AbortSignal){
  const result=await response<ListReply>(done=>bridge.listPorts(done),signal)
  signal.throwIfAborted()
  if(!result?.supported||result.error)throw Error(result?.error||'当前桌面版未包含串口模块，可使用示例或粘贴数据。')
  if(!Array.isArray(result.ports))throw Error('未取得可用端口列表。')
  return result.ports.filter(x=>typeof x?.key==='string'&&x.key&&typeof x.name==='string'&&x.name)
}
function delay(ms:number,signal:AbortSignal){
  return new Promise<void>((resolve,reject)=>{
    if(signal.aborted){reject(signal.reason);return}
    const cancel=()=>{clearTimeout(timer);reject(signal.reason)}
    const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve()},ms)
    signal.addEventListener('abort',cancel,{once:true})
  })
}
let sequence=0
async function nativeRead(bridge:NativePorts,key:string,baud:number,hooks:Observer,signal:AbortSignal){
  let meter:ReceiveMeter|undefined
  const session='observe-'+Date.now().toString(36)+'-'+(++sequence).toString(36)
  try{
    const result=await response<Reply>(done=>bridge.openAt(key,baud,session,done),signal)
    signal.throwIfAborted()
    if(!result?.ok)throw Error(result?.error||'端口无法打开。')
    meter=new ReceiveMeter('native')
    hooks.begin(meter)
    while(!signal.aborted){
      const packet=await response<Reply>(done=>bridge.readPacket(session,done),signal)
      signal.throwIfAborted()
      if(!packet?.ok)throw Error(packet?.error||'设备已断开。')
      if(typeof packet.data!=='string'||packet.data.length>21848)throw Error('串口返回的数据长度无效。')
      const raw=atob(packet.data)
      if(raw.length>16384)throw Error('单次数据量超过桌面观察上限。')
      meter.note(raw.length,packet.stats)
      if(raw.length)hooks.consume(Uint8Array.from(raw,c=>c.charCodeAt(0)))
      if(!signal.aborted)await delay(raw.length>8192?4:32,signal)
    }
  }finally{
    meter?.finish()
    bridge.closeSession(session)
  }
}
async function webRead(port:BrowserPort,baud:number,hooks:Observer,signal:AbortSignal){
  // 系统打开窗口可能比面板停留得更久。打开完成后先检查本次会话是否仍有效。
  await port.open({baudRate:baud,dataBits:8,stopBits:1,parity:'none',flowControl:'none',bufferSize:65536})
  try{
    if(signal.aborted)return
    const input=port.readable
    if(!input)throw Error('该端口没有可用的读取通道。')
    const reader=input.getReader()
    const meter=new ReceiveMeter('web')
    let cancelling:Promise<void>|undefined
    const cancel=()=>{cancelling??=reader.cancel().catch(()=>{})}
    try{
      signal.addEventListener('abort',cancel,{once:true})
      hooks.begin(meter)
      let consecutive=0
      while(!signal.aborted){
        const part=await reader.read()
        if(signal.aborted)break
        if(part.done)throw Error('读取已结束，请重新选择设备。')
        if(!(part.value instanceof Uint8Array)||part.value.byteLength>65536)throw Error('单次接收超过 64 KiB，已停止。')
        meter.note(part.value.length)
        if(part.value.length)hooks.consume(part.value)
        // 连续可读时给界面取消和失焦事件留出执行机会。
        if(++consecutive>=8){consecutive=0;await delay(0,signal)}
      }
    }finally{
      meter.finish()
      signal.removeEventListener('abort',cancel)
      cancel()
      try{await cancelling}finally{reader.releaseLock()}
    }
  }finally{
    try{await port.close()}catch{throw Error('未能确认端口已关闭，请检查设备连接和占用情况。')}
  }
}
export async function observePort(source:Source,baud:number,hooks:Observer,signal:AbortSignal){
  if(signal.aborted)return
  if(!rates.some(r=>r===baud))throw Error('不支持此波特率。')
  try{
    if(source.type==='native')await nativeRead(source.bridge,source.key,baud,hooks,signal)
    else await webRead(source.port,baud,hooks,signal)
  }catch(e){
    if(!signal.aborted||e!==signal.reason)throw e
  }
}
