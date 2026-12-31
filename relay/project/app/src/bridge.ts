import type {NativePorts} from './controller/ports.ts'
import {ingestPacket} from './measure.ts'
import {previewLoop,type PreviewPolicy} from './previewLoop.ts'
export type PlatformInfo=Readonly<{
  appVersion:string
  qtVersion:string
  architecture:'x86_64'|'arm64'|'x86'|'arm'|'other'
  platform:'windows'|'macos'|'linux'|'other'
  serialPort:boolean
}>
type Native = {
  readonly platformInfo?:unknown
  stream: {connect:(cb:(batch:number[][])=>void)=>void}
  begin:()=>void
  saveProject:(text:string)=>void
  saveSharedProject?:(text:string,reply:(result:unknown)=>void)=>void
  saveRecording:(text:string)=>void
  saveObservation?:(text:string)=>void
  saveExtension?:(text:string)=>void
  saveCooperation?:(text:string)=>void
  saveMapping:(text:string)=>void
  saveCsv:(csv:string)=>void
  saveInputCsv:(csv:string)=>void
  saveControllerCsv:(csv:string)=>void
  saveLoads:(csv:string)=>void
  saveLoadProfile:(profile:string)=>void
  saved:{connect:(cb:(ok:string)=>void)=>void}
}
type WebChannel = new (transport:unknown,cb:(channel:{objects:{relay:Native;inputPorts?:NativePorts}})=>void)=>unknown
type Host = Window & {qt?:{webChannelTransport?:unknown};QWebChannel?:WebChannel}
const host = window as Host
export const isDesktop=Boolean(host.qt?.webChannelTransport)
let native:Native|undefined
let observer:NativePorts|undefined
export const nativePorts=()=>observer

// 面板可能先于 WebChannel 初始化。所有早到请求共用一次有时限的等待。
let pendingPlatform:Promise<void>|undefined
let notifyPlatform:(()=>void)|undefined
function finishBridge(){
  notifyPlatform?.()
  notifyPlatform=undefined
  pendingPlatform=Promise.resolve()
}
const versionNumber=(value:unknown):value is string=>
  typeof value==='string'&&/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(value)

export async function getPlatformInfo():Promise<PlatformInfo|null>{
  if(!isDesktop)return null
  if(!native)await (pendingPlatform??=new Promise<void>(resolve=>{
    const timer=setTimeout(resolve,2500)
    notifyPlatform=()=>{clearTimeout(timer);resolve()}
  }))
  // 只使用桌面程序注入的常量，不从浏览器指纹或设备列表推断平台。
  try{
    const info=native?.platformInfo
    if(!info||typeof info!=='object'||Array.isArray(info))return null
    const {appVersion,qtVersion,architecture,platform,serialPort}=info as Record<string,unknown>
    if(!versionNumber(appVersion)||!versionNumber(qtVersion)||typeof serialPort!=='boolean'||
      (architecture!=='x86_64'&&architecture!=='arm64'&&architecture!=='x86'&&architecture!=='arm'&&architecture!=='other')||
      (platform!=='windows'&&platform!=='macos'&&platform!=='linux'&&platform!=='other'))return null
    return Object.freeze({appVersion,qtVersion,architecture,platform,serialPort})
  }catch{return null}
}

export function startBridge(ingest:(t:number,raw:number[])=>boolean, state:(s:string)=>void, result:(msg:string,error?:boolean)=>void, receive:()=>void, invalid:()=>void, malformed:()=>void, preview:PreviewPolicy) {
  if(isDesktop) {
    const script=document.createElement('script')
    script.src='qrc:///qtwebchannel/qwebchannel.js'
    script.onerror=()=>{finishBridge();state('桌面桥接加载失败')}
    script.onload=()=>{
      if(!host.QWebChannel){finishBridge();return state('桌面桥接不可用')}
      new host.QWebChannel(host.qt!.webChannelTransport,channel=>{
        native=channel.objects.relay
        finishBridge()
        observer=channel.objects.inputPorts
        native.stream.connect(batch=>{
          if(ingestPacket(batch,ingest,invalid,malformed))receive()
        })
        native.saved.connect(msg=>result(msg,!['CSV 已导出','负载参数已导出','项目已导出','片段已导出','映射已导出','诊断快照已导出','联合回放已导出','卡片模板已导出'].includes(msg)))
        native.begin()
        state('Qt 6 · C++')
      })
    }
    document.head.appendChild(script)
    return
  }
  const protocol=window.location.protocol
  state(protocol==='https:'||protocol==='http:'?'在线预览':'离线预览')
  return previewLoop(ingest,receive,preview)
}
export function saveCSV(csv:string,loads=false){
  if(native){if(loads)native.saveLoads(csv);else native.saveCsv(csv);return}
  download(csv,loads?'Relay-Loads-':'Relay-','csv')
}
export function saveInputCsv(csv:string){
  if(isDesktop){
    if(!native?.saveInputCsv)throw Error('桌面端未就绪，请使用配套桌面程序')
    native.saveInputCsv(csv)
    return
  }
  download(csv,'Relay-Input-','csv')
}
export function saveControllerCsv(csv:string){
  if(isDesktop){
    if(!native?.saveControllerCsv)throw Error('桌面端未就绪，无法导出控制器日志。')
    native.saveControllerCsv(csv)
    return
  }
  download(csv,'Relay-Controller-','csv')
}
export function saveProfile(text:string){
  if(native){native.saveLoadProfile(text);return}
  download(text,'Relay-Load-Settings-','json')
}
export function saveProject(text:string){
  if(isDesktop){
    if(!native?.saveProject)throw Error('当前桌面端未就绪或版本过早，请使用配套桌面程序')
    native.saveProject(text)
    return
  }
  download(text,'Relay-Project-','relay')
}

const shareErrors={
  busy:'另一个保存窗口尚未关闭，请稍后重试。',
  size:'分享副本超过 32 MiB。',
  invalid:'分享副本的格式或编码无效。',
  suffix:'请使用 .relay 扩展名保存分享副本。',
  write:'未能保存分享副本，请检查保存位置后重试。'
}
type ShareReply='saved'|'cancelled'|keyof typeof shareErrors
let sharing=false

// 仅接受本次 WebChannel 调用的固定结果，不转述报错或路径，也不监听其他导出的 saved 信号。
function shareReply(value:unknown):ShareReply{
  try{
    if(value&&typeof value==='object'&&!Array.isArray(value)&&Object.hasOwn(value,'status')){
      const {status,code}=value as Record<string,unknown>
      if((status==='saved'||status==='cancelled')&&Object.keys(value).length===1)return status
      if(status==='error'&&typeof code==='string'&&Object.hasOwn(value,'code')&&
        Object.keys(value).length===2&&Object.hasOwn(shareErrors,code))return code as keyof typeof shareErrors
    }
  }catch{/* 不能识别的响应按保存失败处理。 */}
  return 'write'
}

export async function saveSharedProject(text:string):Promise<'saved'|'cancelled'|'requested'>{
  if(sharing)throw Error(shareErrors.busy)
  const limit=32*1024*1024
  if(typeof text!=='string'||!text.length)throw Error(shareErrors.invalid)
  if(text.length>limit||(text.length>limit/3&&new TextEncoder().encodeInto(text,new Uint8Array(limit)).read!==text.length))
    throw Error(shareErrors.size)
  if(/[\ud800-\udfff]/u.test(text))throw Error(shareErrors.invalid)
  if(!isDesktop&&host.location.protocol!=='qrc:'){
    try{download(text,'Relay-Share-','relay')}
    catch{throw Error('无法请求下载分享副本。')}
    return 'requested'
  }
  const channel=native
  let save:Native['saveSharedProject']
  try{save=channel?.saveSharedProject}catch{throw Error(shareErrors.write)}
  if(typeof save!=='function')throw Error('桌面端未就绪或不支持分享副本，请使用配套桌面程序。')
  sharing=true
  let result:ShareReply
  try{
    result=await new Promise<ShareReply>(resolve=>{
      save.call(channel,text,reply=>resolve(shareReply(reply)))
    })
  }catch{throw Error(shareErrors.write)}
  finally{sharing=false}
  if(result==='saved'||result==='cancelled')return result
  throw Error(shareErrors[result])
}
export function saveMapping(text:string){
  if(isDesktop){
    if(!native?.saveMapping)throw Error('桌面端尚未就绪，无法导出映射')
    native.saveMapping(text)
    return
  }
  download(text,'Relay-输入映射-','json')
}
export function saveObservation(text:string){
  if(isDesktop){
    if(!native?.saveObservation)throw Error('桌面端未就绪，请使用支持诊断快照的版本。')
    native.saveObservation(text)
    return
  }
  download(text,'Relay-IO-','relayio')
}
export function saveExtension(text:string){
  if(typeof text!=='string'||!text.length||text.length>16384||new TextEncoder().encode(text).length>16384)
    throw Error('卡片模板为空或超过 16 KiB。')
  if(isDesktop){
    if(typeof native?.saveExtension!=='function')throw Error('桌面端未就绪，暂时无法导出卡片模板。')
    native.saveExtension(text)
    return
  }
  download(text,'Relay-Cards-','relayext')
}
export function saveCooperation(text:string){
  if(!isDesktop||typeof native?.saveCooperation!=='function')
    throw Error('桌面端未就绪，请使用支持联合回放的版本。')
  const limit=12*1024*1024
  // UTF-8 最多占每个 UTF-16 码元 3 字节。大包在进入 WebChannel 之前再核对字节上限。
  if(typeof text!=='string'||!text.length||text.length>limit||
    (text.length>limit/3&&new TextEncoder().encodeInto(text,new Uint8Array(limit)).read!==text.length))
    throw Error('联合回放交接内容为空或超过 12 MiB。')
  native.saveCooperation(text)
}
export function saveRecording(text:string){
  if(isDesktop){
    if(!native?.saveRecording)throw Error('桌面端尚未就绪，无法导出片段')
    native.saveRecording(text)
    return
  }
  download(text,'Relay-Clip-','relayclip')
}
function download(text:string,prefix:string,ext:'csv'|'json'|'relay'|'relayclip'|'relayio'|'relayext'){
  const link=document.createElement('a')
  const url=URL.createObjectURL(new Blob([text],{type:ext==='csv'?'text/csv;charset=utf-8;':'application/json'}))
  let clicked=false
  try{
    link.href=url; link.download=prefix+new Date().toISOString().replace(/[:.]/g,'-')+'.'+ext
    document.body.appendChild(link);link.click();clicked=true
  }finally{
    link.remove()
    if(clicked)setTimeout(()=>URL.revokeObjectURL(url),5000)
    else URL.revokeObjectURL(url)
  }
}
