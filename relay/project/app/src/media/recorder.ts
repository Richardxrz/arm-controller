export type RecordingOptions=Readonly<{
  maxMs?:number
  maxBytes?:number
  onProgress?:(elapsedMs:number,bytes:number)=>void
}>
export type RecordingResult=
  | {status:'ok';blob:Blob;elapsedMs:number;mime:string;extension:'webm'|'mp4'}
  | {status:'cancelled'|'error';message:string}
export type RecordingSession=Readonly<{stop:()=>void;cancel:()=>void;done:Promise<RecordingResult>}>
export type RecordingSupport=Readonly<{available:boolean;mimeTypes:readonly string[];message:string}>

export const recordingLimits=Object.freeze({
  maxMs:60_000,maxBytes:32*1024*1024,chunkMs:250,finalizeMs:2500
})
const preferred=[
  'video/webm;codecs=vp8','video/webm;codecs=vp9',
  'video/mp4;codecs=avc1.4D401F','video/mp4;codecs=avc1.42E01E',
  'video/mp4;codecs=avc1','video/mp4','video/webm'
]
const unavailable='当前环境不支持本机短片录制，仍可使用预览。'
const badFormat='浏览器没有提供可识别的无音轨 WebM 或 MP4 片段。'
const interrupted='录制意外中断，未保留片段。'
const failed=(message:string):RecordingResult=>({status:'error',message})
const safely=(action:()=>void)=>{try{action()}catch{/* 清理和进度通知互不阻断。 */}}

function encoder(){
  try{return typeof globalThis.MediaRecorder==='function'?globalThis.MediaRecorder:null}
  catch{return null}
}
function declared(ctor:typeof MediaRecorder){
  return preferred.filter(mime=>{
    try{return ctor.isTypeSupported(mime)}
    catch{return false}
  })
}

// 声明支持只能用来排列候选项，实际编码格式须由浏览器返回。
export function recordingSupport():RecordingSupport{
  const ctor=encoder()
  const mimeTypes=ctor?declared(ctor):[]
  return {available:!!ctor,mimeTypes,message:!ctor?unavailable:mimeTypes.length?
    '可尝试录制无音轨短片，实际格式以浏览器输出为准。':'未声明可用格式，将尝试浏览器默认编码。'}
}

function videoOf(stream:MediaStream):MediaStreamTrack|string{
  try{
    const tracks=stream.getTracks()
    if(tracks.some(t=>t.kind==='audio'))return '短片只允许视频，不能包含音轨。'
    if(tracks.length!==1||tracks[0].kind!=='video')return '请提供且仅提供一条视频轨。'
    if(!stream.active||tracks[0].readyState!=='live'||!tracks[0].enabled)return '视频轨尚未就绪或已结束。'
    return tracks[0]
  }catch{return '无法读取预览视频轨。'}
}

export function recordingProblem(stream:MediaStream):string{
  const video=videoOf(stream)
  return typeof video==='string'?video:''
}

function format(raw:string){
  if(typeof raw!=='string'||raw.length>160)return null
  const mime=raw.trim().toLowerCase()
  const match=/^video\/(webm|mp4)(?: *; *codecs *= *(?:"([a-z0-9._-]+)"|([a-z0-9._-]+)))?$/.exec(mime)
  if(!match)return null
  const codec=match[2]||match[3]||''
  if(codec&&!/^(?:vp0?[89]|avc[13]|h264|av0?1|hvc1|hev1)(?:[._-]|$)/.test(codec))return null
  return {mime,codec,extension:match[1] as 'webm'|'mp4'}
}

export function beginRecording(stream:MediaStream,options:RecordingOptions={}):RecordingSession{
  let resolve!:(result:RecordingResult)=>void
  const done=new Promise<RecordingResult>(yes=>{resolve=yes})
  const session:RecordingSession={stop,cancel:()=>finish({status:'cancelled',message:'已取消录制，未保留片段。'}),done}
  const chunks:Blob[]=[]
  const release:(()=>void)[]=[]
  let item:MediaRecorder|null=null
  let partFormat:ReturnType<typeof format>=null
  let deadline:ReturnType<typeof setTimeout>|undefined,watchdog:ReturnType<typeof setTimeout>|undefined
  let ticker:ReturnType<typeof setInterval>|undefined
  let closed=false,started=false,notifying=false
  let startMs=0,bytes=0,stoppedAt:number|null=null
  let maxMs:number,maxBytes:number,progress:RecordingOptions['onProgress']

  // 使已失效候选项的迟到事件无法影响下一个候选项。只停编码器，不停止预览轨。
  function detach(){
    const previous=item
    item=null
    if(!previous)return
    safely(()=>{previous.ondataavailable=null})
    safely(()=>{previous.onerror=null})
    safely(()=>{previous.onstop=null})
    safely(()=>{if(previous.state!=='inactive')previous.stop()})
  }
  function clearClock(){
    clearTimeout(deadline)
    clearInterval(ticker)
  }
  function finish(result:RecordingResult){
    if(closed)return
    closed=true
    clearClock()
    clearTimeout(watchdog)
    detach()
    for(const action of release)safely(action)
    release.length=0
    chunks.length=0
    progress=undefined
    resolve(result)
  }
  function error(message:string){finish(failed(message));return session}
  function elapsed(){
    return stoppedAt??Math.max(0,Math.min(maxMs,Math.round(performance.now()-startMs)))
  }
  function report(){
    if(!started||closed||notifying||!progress)return
    notifying=true
    // 通知只用于展示，抛错或返回拒绝的 Promise 均不改变录制结果。
    safely(()=>{void Promise.resolve(progress?.(elapsed(),bytes)).catch(()=>{})})
    notifying=false
  }
  function stop(){
    if(closed||stoppedAt!==null||!item)return
    try{
      stoppedAt=elapsed()
      clearClock()
      // 先装收尾时限，再调用 stop，兼容浏览器同步派发最后数据的情况。
      watchdog=setTimeout(()=>error('短片收尾超时，已丢弃未完成的片段。'),recordingLimits.finalizeMs)
      item.stop()
    }catch{error('未能正常停止录制，已丢弃片段。')}
  }
  function receive(blob:Blob){
    if(!(blob instanceof Blob))return error(interrupted)
    // 沿用原生 Blob 的字节计数，避免被实例上覆盖的 size 隐藏超限数据。
    const size=Reflect.get(Blob.prototype,'size',blob)
    if(!Number.isSafeInteger(size)||size<0||size!==blob.size)return error(interrupted)
    if(!size)return
    if(size>maxBytes-bytes)return error('短片超过容量上限，已整段丢弃。请缩短录制时间。')
    if(blob.type){
      const actual=format(blob.type)
      if(!actual||(partFormat&&partFormat.extension!==actual.extension)||
          (partFormat?.codec&&actual.codec&&partFormat.codec!==actual.codec))return error(badFormat)
      if(!partFormat?.codec)partFormat=actual
    }
    chunks.push(blob)
    bytes+=size
    report()
  }
  function complete(recorder:MediaRecorder){
    if(stoppedAt===null)return error(interrupted)
    if(!bytes)return error('没有收到视频数据，请稍后重试。')
    const actual=partFormat??format(recorder.mimeType)
    if(!actual)return error(badFormat)
    const blob=new Blob(chunks,{type:actual.mime})
    if(blob.size!==bytes||blob.size>maxBytes)return error(interrupted)
    finish({status:'ok',blob,elapsedMs:stoppedAt,mime:actual.mime,extension:actual.extension})
  }
  function watch(target:EventTarget,type:string){
    const changed=()=>{if(stoppedAt===null)error('预览来源已改变或结束，录制已取消。')}
    target.addEventListener(type,changed)
    release.push(()=>target.removeEventListener(type,changed))
  }

  try{
    maxMs=options.maxMs===undefined?recordingLimits.maxMs:options.maxMs
    maxBytes=options.maxBytes===undefined?recordingLimits.maxBytes:options.maxBytes
    progress=options.onProgress
    if(!Number.isSafeInteger(maxMs)||maxMs<1||maxMs>recordingLimits.maxMs||
       !Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>recordingLimits.maxBytes||
       (progress!==undefined&&typeof progress!=='function'))
      return error('时长和容量须为正整数，最多 60 秒、32 MiB。请检查录制选项。')
    const video=videoOf(stream)
    if(typeof video==='string')return error(video)
    const ctor=encoder()
    if(!ctor)return error(unavailable)
    // 只借用原视频轨。独立的轨道列表避免录制中途混入新增音轨。
    const input=new MediaStream([video])
    release.push(()=>input.removeTrack(video))
    watch(video,'ended')
    watch(stream,'inactive')
    watch(stream,'addtrack')
    watch(stream,'removetrack')
    for(const mimeType of [...declared(ctor),undefined]){
      if(closed)return session
      try{
        const candidate=mimeType?new ctor(input,{mimeType}):new ctor(input)
        item=candidate
        candidate.ondataavailable=e=>{
          if(closed||item!==candidate)return
          try{receive(e.data)}catch{error(interrupted)}
        }
        candidate.onerror=()=>{if(!closed&&item===candidate)error(interrupted)}
        candidate.onstop=()=>{
          if(closed||item!==candidate)return
          try{complete(candidate)}catch{error(badFormat)}
        }
        startMs=performance.now()
        candidate.start(recordingLimits.chunkMs)
      }catch{
        detach()
        if(bytes)return error(interrupted)
        continue
      }
      if(closed)return session
      started=true
      deadline=setTimeout(stop,Math.max(0,maxMs-elapsed()))
      if(progress)ticker=setInterval(report,recordingLimits.chunkMs)
      return session
    }
    return error('浏览器未能启动任何可用的录制格式。请检查本机编码支持。')
  }catch{return error('无法准备当前视频源，未启动录制。')}
}
