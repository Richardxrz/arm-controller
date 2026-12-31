import type {NativePorts} from './controller/ports.ts'
import {ingestPacket} from './measure.ts'
import {Hz, sensorFrame} from './signal.ts'
type Native = {
  stream: {connect:(cb:(batch:number[][])=>void)=>void}
  begin:()=>void
  saveProject:(text:string)=>void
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

export function startBridge(ingest:(t:number,raw:number[])=>boolean, state:(s:string)=>void, result:(msg:string,error?:boolean)=>void, receive:()=>void, invalid:()=>void, malformed:()=>void) {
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
        native.saved.connect(msg=>result(msg,!['CSV 已导出','负载参数已导出','项目已导出'].includes(msg)))
        native.begin()
        state('Qt 6 · C++')
      })
    }
    document.head.appendChild(script)
    return
  }
  const start=performance.now()
  let tick=0
  window.setInterval(()=>{
    const now=Math.floor((performance.now()-start)*Hz/1000)
    // Browsers may throttle a background page. Never build up a replay backlog.
    if(tick<now-Hz*2)tick=now-Hz*2
    if(tick>=now)return
    while(tick<now) {
      const t=++tick/Hz
      ingest(t,sensorFrame(t))
    }
    receive()
  },20)
  state('离线预览')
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
function download(text:string,prefix:string,ext:'csv'|'json'|'relay'){
  const url=URL.createObjectURL(new Blob([text],{type:ext==='csv'?'text/csv;charset=utf-8;':'application/json'}))
  const link=document.createElement('a')
  link.href=url; link.download=prefix+new Date().toISOString().replace(/[:.]/g,'-')+'.'+ext
  document.body.appendChild(link);link.click();link.remove()
  setTimeout(()=>URL.revokeObjectURL(url),5000)
}
