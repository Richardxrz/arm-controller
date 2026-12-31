import type {SourceSnapshot} from './sourceData.ts'
import {decodeSourceFile,encodeSourceFile,sourceFileLimits} from './sourceFile.ts'

export type ObservationRequest=
  |{kind:'import';bytes:ArrayBuffer}
  |{kind:'export';source:SourceSnapshot}
export type ObservationReply=
  |{kind:'import';source:SourceSnapshot}
  |{kind:'export';text:string}
  |{kind:'error';message:string}

export function checkObservationSize(size:number){
  if(!Number.isSafeInteger(size)||size<1)throw new Error('请选择一份非空的 .relayio 快照。')
  if(size>sourceFileLimits.bytes)throw new Error('单份 .relayio 快照不能超过 12 MiB。')
}

// 后台与主线程回退共用此入口。只读取字节，内容仅交给快照格式校验器。
export async function processObservation(request:ObservationRequest,signal?:AbortSignal):Promise<ObservationReply>{
  try{
    signal?.throwIfAborted()
    if(request.kind==='export')return {kind:'export',text:encodeSourceFile(request.source)}
    const {bytes}=request
    if(!(bytes instanceof ArrayBuffer))throw new Error('没有可读的快照数据。')
    checkObservationSize(bytes.byteLength)
    let text:string
    try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
    catch{throw new Error('快照必须采用有效的 UTF-8 编码。')}
    return {kind:'import',source:decodeSourceFile(text)}
  }catch(error){
    return {kind:'error',message:error instanceof Error?error.message:'无法处理这份快照。'}
  }
}

// 同一模块也供主线程在 Worker 不可用时调用。页面不注册消息监听器。
if(typeof self!=='undefined'&&typeof document==='undefined'&&'importScripts' in self){
  self.addEventListener('message',async (event:MessageEvent<ObservationRequest>)=>{
    self.postMessage(await processObservation(event.data))
  },{once:true})
}
