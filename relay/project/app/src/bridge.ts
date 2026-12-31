import type {NativePorts} from './controller/ports.ts'
import {ingestPacket} from './measure.ts'
import {previewLoop,type PreviewPolicy} from './previewLoop.ts'
type Native = {
  stream: {connect:(cb:(batch:number[][])=>void)=>void}
  begin:()=>void
  saveProject:(text:string)=>void
  saveRecording:(text:string)=>void
  saveObservation?:(text:string)=>void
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

export function startBridge(ingest:(t:number,raw:number[])=>boolean, state:(s:string)=>void, result:(msg:string,error?:boolean)=>void, receive:()=>void, invalid:()=>void, malformed:()=>void, preview:PreviewPolicy) {
  if(isDesktop) {
    const script=document.createElement('script')
    script.src='qrc:///qtwebchannel/qwebchannel.js'
    script.onerror=()=>state('桌面桥接加载失败')
    script.onload=()=>{
      if(!host.QWebChannel)return state('桌面桥接不可用')
      new host.QWebChannel(host.qt!.webChannelTransport,channel=>{
        native=channel.objects.relay
        observer=channel.objects.inputPorts
        native.stream.connect(batch=>{
          if(ingestPacket(batch,ingest,invalid,malformed))receive()
        })
        native.saved.connect(msg=>result(msg,!['CSV 已导出','负载参数已导出','项目已导出','片段已导出','映射已导出','诊断快照已导出'].includes(msg)))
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
export function saveRecording(text:string){
  if(isDesktop){
    if(!native?.saveRecording)throw Error('桌面端尚未就绪，无法导出片段')
    native.saveRecording(text)
    return
  }
  download(text,'Relay-Clip-','relayclip')
}
function download(text:string,prefix:string,ext:'csv'|'json'|'relay'|'relayclip'|'relayio'){
  const url=URL.createObjectURL(new Blob([text],{type:ext==='csv'?'text/csv;charset=utf-8;':'application/json'}))
  const link=document.createElement('a')
  link.href=url; link.download=prefix+new Date().toISOString().replace(/[:.]/g,'-')+'.'+ext
  document.body.appendChild(link);link.click();link.remove()
  setTimeout(()=>URL.revokeObjectURL(url),5000)
}
