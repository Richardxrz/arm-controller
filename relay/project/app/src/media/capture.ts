import {openCamera, openPattern, sourceError, type PreviewSource} from './source.ts'
import {beginRecording, recordingProblem, recordingSupport, type RecordingSession} from './recorder.ts'
import {inspectLocalClip, clipError, type Clip} from './clip.ts'

export type VideoPhase='idle'|'requesting'|'preview'|'recording'|'finishing'|'reading'|'review'
type Kind=PreviewSource['kind']
type Snapshot=Readonly<{
  phase:VideoPhase
  kind:Kind|null
  details:string
  notice:string
  problem:string
  blocked:string
  bytes:number
  elapsedMs:number
  clip:Clip|null
}>
const empty:Snapshot={phase:'idle',kind:null,details:'',notice:'',problem:'',blocked:'',bytes:0,elapsedMs:0,clip:null}
type Implementations={
  camera:typeof openCamera
  pattern:typeof openPattern
  record:typeof beginRecording
  problem:typeof recordingProblem
  support:typeof recordingSupport
  file:typeof inspectLocalClip
}
const implementations:Implementations={
  camera:openCamera,pattern:openPattern,record:beginRecording,
  problem:recordingProblem,support:recordingSupport,file:inspectLocalClip
}

// 每个窗口持有一份临时视频。异步申请、媒体播放与最后一块编码数据都有独立的失效时机。
export class CaptureSession {
  private state=empty
  private listeners=new Set<()=>void>()
  private request:AbortController|null=null
  private source:PreviewSource|null=null
  private recording:RecordingSession|null=null
  private detach:(()=>void)|null=null
  private implementation:Implementations
  readonly desktop:boolean

  constructor(desktop=false,overrides:Partial<Implementations>={}){
    this.desktop=desktop
    this.implementation={...implementations,...overrides}
  }
  read=()=>this.state
  subscribe=(listener:()=>void)=>{
    this.listeners.add(listener)
    return ()=>{this.listeners.delete(listener)}
  }
  private update(next:Snapshot){
    this.state=next
    for(const listener of this.listeners)listener()
  }
  private releaseSource(){
    const old=this.source, request=this.request, detach=this.detach
    this.request=this.source=this.detach=null
    request?.abort()
    old?.close()
    detach?.()
  }
  private reset(problem='',notice=''){
    const recording=this.recording
    this.recording=null
    recording?.cancel()
    this.releaseSource()
    this.update({...empty,problem,notice})
  }
  dispose=()=>this.reset()
  cancel=()=>{
    const phase=this.state.phase
    if(phase==='idle'||phase==='review')return
    this.reset('',phase==='recording'||phase==='finishing'?'已取消录制，来源已关闭。':
      phase==='reading'?'已取消打开文件。':phase==='requesting'?'已取消预览。浏览器仍可能显示权限提示。':'已结束预览。')
  }
  discard=()=>{
    if(this.state.phase==='review')
      this.reset('',this.state.clip?.origin==='file'?'已关闭回看，原文件未变。':'已清除本次临时短片。')
  }
  needsBackup=()=>!!this.recording||!!this.state.clip&&this.state.clip.origin!=='file'
  hide=()=>{
    if(this.recording)this.stop()
    else if(this.request||this.source)this.reset('','页面离开前台，已停止本地读取。返回后请手动重新打开。')
  }
  openFile=async(file:File)=>{
    if(this.state.phase!=='idle')return
    const request=this.request=new AbortController()
    this.update({...empty,phase:'reading'})
    if(request.signal.aborted)return
    try{
      const clip=await this.implementation.file(file,request.signal)
      if(this.request!==request)return
      this.request=null
      this.update({...empty,phase:'review',clip})
    }catch(error){
      if(this.request===request)this.reset(clipError(error))
    }
  }
  begin=async(kind:Kind,canvas:HTMLCanvasElement,video:HTMLVideoElement)=>{
    if(this.state.phase!=='idle')return
    if(this.desktop&&kind==='camera'){
      this.reset('此桌面版本可体验合成画面。请在网页版打开摄像头。')
      return
    }
    const request=this.request=new AbortController()
    this.update({...empty,phase:'requesting',kind})
    if(request.signal.aborted)return
    try{
      const src=kind==='camera'?await this.implementation.camera(request.signal):
        this.implementation.pattern(canvas,request.signal)
      if(this.request!==request){src.close();return}
      this.source=src
      const interrupted=()=>{
        if(this.source===src)this.reset(sourceError(src.signal.reason))
      }
      if(src.signal.aborted){interrupted();return}
      src.signal.addEventListener('abort',interrupted,{once:true})
      if(kind==='camera'){
        if(!src.stream){this.reset('摄像头未返回视频。');return}
        const unreadable=()=>{if(this.source===src)this.reset('无法显示实时画面，已关闭摄像头。')}
        const timeout=setTimeout(unreadable,8000)
        const resize=()=>{
          if(video.videoWidth>1280||video.videoHeight>720)unreadable()
        }
        this.detach=()=>{
          clearTimeout(timeout)
          video.removeEventListener('error',unreadable)
          video.removeEventListener('resize',resize)
          video.pause()
          video.srcObject=null
        }
        video.addEventListener('error',unreadable)
        video.addEventListener('resize',resize)
        video.muted=true
        video.playsInline=true
        video.srcObject=src.stream
        await video.play()
        clearTimeout(timeout)
        if(this.request!==request)return
        if(!video.videoWidth||!video.videoHeight){unreadable();return}
        resize()
        if(this.request!==request)return
      }
      const w=kind==='camera'?video.videoWidth:src.width,h=kind==='camera'?video.videoHeight:src.height
      const details=w+' × '+h+(src.fps?'  ·  '+Number(src.fps.toFixed(1))+' fps':'')
      const support=this.implementation.support()
      const blocked=this.desktop?'此桌面版本可本地预览。请在网页版录制和下载短片。':
        !src.stream?'当前浏览器只能预览画布，无法录制合成画面。':
        !support.available?support.message:this.implementation.problem(src.stream)
      if(this.request!==request||this.source!==src||src.signal.aborted)return
      this.update({...empty,phase:'preview',kind,blocked,details})
    }catch(error){
      if(this.request===request)this.reset(sourceError(error))
    }
  }
  startRecording=()=>{
    const {phase,kind,blocked}=this.state
    if(phase!=='preview'||!kind||blocked||!this.source?.stream||this.recording||this.desktop)return
    const stream=this.source.stream
    let session:RecordingSession
    try{
      session=this.implementation.record(stream,{onProgress:(elapsedMs,bytes)=>{
        if(session&&this.recording===session&&this.state.phase==='recording')
          this.update({...this.state,elapsedMs,bytes})
      }})
    }catch{this.reset('无法启动本机录制。');return}
    if(this.source?.stream!==stream){session.cancel();return}
    this.recording=session
    this.update({...this.state,phase:'recording'})
    void session.done.then(result=>{
      if(this.recording!==session)return
      this.recording=null
      this.releaseSource()
      if(result.status==='ok'){
        const clip:Clip={blob:result.blob,extension:result.extension,origin:kind,elapsedMs:result.elapsedMs}
        this.update({...empty,phase:'review',clip})
      }else this.reset(result.message)
    },()=>{
      if(this.recording===session)this.reset('编码器未能完成短片。')
    })
  }
  stop=()=>{
    if(!this.recording||this.state.phase!=='recording')return
    const recording=this.recording
    this.update({...this.state,phase:'finishing'})
    if(this.recording!==recording)return
    try{recording.stop()}catch{this.reset('未能正常停止录制，已丢弃片段。');return}
    if(this.recording!==recording)return
    // 已借给编码器的轨道只在提出停止后关闭。最后的 dataavailable 仍由录制器处理。
    this.releaseSource()
  }
}
