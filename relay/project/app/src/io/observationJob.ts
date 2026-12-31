import workerCode from 'virtual:relay-observation-source'
import {checkObservationSize,processObservation,type ObservationRequest,type ObservationReply} from './observation.worker.ts'
import type {SourceSnapshot} from './sourceData.ts'
import {sourceFileLimits} from './sourceFile.ts'

const cancelled=()=>new DOMException('已取消快照处理。','AbortError')
const failed=()=>new Error('无法处理快照，请重新选择后再试。')

// 一次操作一个临时 Worker。成功、失败、取消均先撤掉监听并终止它。
// 只发送原始字节，不将文件对象、文件名或路径交给 Worker。保留本地字节以便 Worker 启动失败时降级。
function run(request:ObservationRequest,signal:AbortSignal):Promise<ObservationReply>{
  return new Promise((resolve,reject)=>{
    let worker:Worker|undefined,timer:ReturnType<typeof setTimeout>|undefined,done=false
    let address=''
    function release(){
      if(address){URL.revokeObjectURL(address);address=''}
      if(!worker)return
      worker.removeEventListener('message',receive)
      worker.removeEventListener('error',blocked)
      worker.removeEventListener('messageerror',unreadable)
      worker.terminate()
      worker=undefined
    }
    function finish(reply?:ObservationReply){
      if(done)return
      done=true
      release()
      clearTimeout(timer)
      signal.removeEventListener('abort',abort)
      if(signal.aborted)reject(cancelled())
      else if(reply?.kind==='error')reject(new Error(reply.message))
      else if(reply?.kind!==request.kind)reject(failed())
      else resolve(reply)
    }
    function abort(){finish()}
    function receive(event:MessageEvent<ObservationReply>){if(worker)finish(event.data)}
    function unreadable(){if(worker)finish()}
    function blocked(event:Event){
      event.preventDefault()
      if(worker)fallback()
    }
    function fallback(){
      release()
      // 策略禁用 Worker 时，在本地使用同一校验器。计算前后各让出一次事件循环，
      // 使排队的取消或关闭事件可以先于结果生效。
      timer=setTimeout(async()=>{
        const reply=await processObservation(request,signal)
        if(!done)timer=setTimeout(()=>finish(reply),0)
      },0)
    }
    if(signal.aborted)return abort()
    signal.addEventListener('abort',abort,{once:true})
    try{
      const script=new Blob([workerCode],{type:'text/javascript;charset=utf-8'})
      address=URL.createObjectURL(script)
      worker=new Worker(address,{name:'relayio'})
    }
    catch{fallback();return}
    worker.addEventListener('message',receive)
    worker.addEventListener('error',blocked)
    worker.addEventListener('messageerror',unreadable)
    try{worker.postMessage(request)}
    catch{finish()}
  })
}

// WebKit 的 file: 页面中，Worker 可能无法读取跨上下文的 Blob。
// 在选择文件的页面异步读取，再把 ArrayBuffer 交给 Worker 校验与解码。
function readBytes(file:File,signal:AbortSignal):Promise<ArrayBuffer>{
  return new Promise((resolve,reject)=>{
    let finished=false
    function done(bytes?:ArrayBuffer){
      if(finished)return
      finished=true
      signal.removeEventListener('abort',abort)
      if(signal.aborted)reject(cancelled())
      else if(!bytes)reject(new Error('读取快照失败，请重新选择文件。'))
      else if(bytes.byteLength!==file.size)reject(new Error('快照读取不完整，请重新选择文件。'))
      else resolve(bytes)
    }
    const abort=()=>done()
    if(signal.aborted)return abort()
    signal.addEventListener('abort',abort,{once:true})
    try{file.slice().arrayBuffer().then(done,()=>done())}
    catch{done()}
  })
}

export async function prepareImport(file:File,signal:AbortSignal):Promise<SourceSnapshot>{
  if(signal.aborted)throw cancelled()
  checkObservationSize(file.size)
  if(!/\.relayio$/i.test(file.name))throw new Error('请选择 .relayio 快照文件。')
  const bytes=await readBytes(file,signal)
  if(signal.aborted)throw cancelled()
  const reply=await run({kind:'import',bytes},signal)
  if(signal.aborted)throw cancelled()
  if(reply.kind!=='import')throw failed()
  return reply.source
}

export async function prepareExport(source:SourceSnapshot,signal:AbortSignal):Promise<string>{
  if(signal.aborted)throw cancelled()
  if(source.origin==='live'||source.kind==='window'||source.kind==='simulation')
    throw new Error('实时来源无法导出，请先选择离线快照。')
  if(source.channels.length>sourceFileLimits.channels||
     source.channels.reduce((n,ch)=>n+ch.points.length,0)>sourceFileLimits.points)
    throw new Error('快照最多包含 256 个通道，合计最多 300,000 个样本。')
  const reply=await run({kind:'export',source},signal)
  if(signal.aborted)throw cancelled()
  if(reply.kind!=='export')throw failed()
  return reply.text
}
