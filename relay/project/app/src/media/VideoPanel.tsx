import {useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react'
import {CircleStop,FileVideo,Film,LoaderCircle,MicOff,MonitorPlay,ShieldCheck,Trash2,Video,X} from 'lucide-react'
import {Sheet} from '../mac/Sheet.tsx'
import {IconBtn} from '../ui.tsx'
import {isDesktop} from '../bridge.ts'
import {CaptureSession} from './capture.ts'
import {clipClock,clipSize} from './clip.ts'
import {Player} from './Player.tsx'
import './video.css'

const headings={
  idle:'选择本地来源',requesting:'等待视频权限',preview:'实时预览',recording:'正在录制',
  finishing:'正在整理短片',reading:'正在读取文件',review:'短片回看'
}

export function VideoPanel({close}:{close:()=>void}){
  const [session]=useState(()=>new CaptureSession(isDesktop))
  const {phase,kind,notice,problem,blocked,details,elapsedMs,bytes,clip}=
    useSyncExternalStore(session.subscribe,session.read)
  const [pending,setPending]=useState<''|'close'|'discard'>('')
  const pattern=useRef<HTMLCanvasElement>(null)
  const camera=useRef<HTMLVideoElement>(null)
  const picker=useRef<HTMLInputElement>(null)
  const scope=useRef<HTMLDivElement>(null)
  const button=useRef<HTMLButtonElement>(null)
  const ask=!!pending&&phase==='review'
  const active=phase==='recording'||phase==='preview'
  const waiting=phase==='requesting'||phase==='finishing'||phase==='reading'
  const finished=phase==='review'&&!!clip
  const idle=phase==='idle'

  useLayoutEffect(()=>{
    const visibility=()=>{if(document.hidden)session.hide()}
    const before=(event:BeforeUnloadEvent)=>{
      if(session.needsBackup()){event.preventDefault();event.returnValue=''}
    }
    document.addEventListener('visibilitychange',visibility)
    window.addEventListener('pagehide',session.dispose)
    window.addEventListener('beforeunload',before)
    return ()=>{
      document.removeEventListener('visibilitychange',visibility)
      window.removeEventListener('pagehide',session.dispose)
      window.removeEventListener('beforeunload',before)
      session.dispose()
    }
  },[session])
  useLayoutEffect(()=>{
    if(phase==='idle')setPending('')
    const area=scope.current
    if(!area)return
    const main=area.querySelector<HTMLButtonElement>('[data-video-focus]:not(:disabled),[data-cmd=video-download]:not(:disabled),[data-cmd=video-play]:not(:disabled),[data-cmd=video-discard]')
    if(ask)button.current?.focus({preventScroll:true})
    else if(main)main.focus({preventScroll:true})
    if(ask||phase==='review')area.scrollTop=area.scrollHeight
    else area.scrollTop=0
  },[phase,ask])

  function leave(){
    if(ask){setPending('');return}
    if(session.needsBackup()){
      setPending('close')
      session.stop()
    }else{session.dispose();close()}
  }
  function begin(source:'camera'|'pattern'){
    if(!pattern.current||!camera.current||document.hidden)return
    void session.begin(source,pattern.current,camera.current)
  }
  const label=kind==='pattern'?'合成画面':kind==='camera'?'本机摄像头':''
  return <Sheet title="视频观察" close={leave} kind="video-panel" panel="video">
    <header className="sheet-head">
      <div className="vd-title"><h2>视频观察</h2><small>{headings[phase]}</small></div>
      <div>
        <span className="vd-local-badge"><MicOff size={13}/>静音</span>
        <IconBtn label="关闭视频观察" icon={X} data-cmd="video-close" onClick={leave}/>
      </div>
    </header>
    <div ref={scope} className="sheet-scroll vd-body" data-video-state={phase} data-video-kind={kind||undefined}>
      <input type="file" ref={picker} hidden data-cmd="video-file" aria-label="选择本地视频"
        accept=".webm,.mp4,video/webm,video/mp4" onChange={e=>{
          const file=e.currentTarget.files?.[0]
          e.currentTarget.value=''
          if(file)void session.openFile(file)
        }}/>
      <div className="vd-stage" hidden={finished}>
        <canvas data-video-pattern="" ref={pattern} aria-label="合成色块与秒表" hidden={!active||kind!=='pattern'}/>
        <video muted playsInline disablePictureInPicture disableRemotePlayback aria-label="本机摄像头预览"
          ref={camera} hidden={!active||kind!=='camera'}/>
        {idle&&<div className="vd-intro">
          <div role="presentation" className="vd-film" aria-hidden="true">
            <div>{[52,76,89,74,47,32,62,86,69,40,28].map((height,i)=>
              <i key={i} style={{height:height+'%'}}/>)}</div>
            <span><Film size={17}/>本地预览</span>
          </div>
          <h3>先选一个画面</h3>
          <p>{isDesktop?'可用内置色块和本机视频。摄像头和录制请用网页版。':
            '用合成画面试录一段，无需连接摄像头。'}</p>
        </div>}
        {waiting&&<div className="vd-overlay" role="status">
          <LoaderCircle className="vd-wait" size={28}/><strong>{headings[phase]}</strong>
          {phase==='requesting'&&<span>请查看浏览器的相机提示。可以随时取消。</span>}
        </div>}
      </div>

      {idle&&<>
        <div className="vd-actions">
          <button type="button" data-first="" data-video-focus="" data-cmd="video-pattern" className="mac-primary"
            onClick={()=>begin('pattern')}><MonitorPlay size={16}/>体验合成画面</button>
          {!isDesktop&&<button type="button" className="mac-plain" data-cmd="video-camera"
            onClick={event=>{if(event.isTrusted)begin('camera')}}><Video size={16}/>打开摄像头</button>}
          <button type="button" className="mac-plain" data-cmd="video-open" onClick={()=>picker.current?.click()}>
            <FileVideo size={16}/>打开视频</button>
        </div>
        {problem&&<p className="vd-message vd-error" role="alert">{problem}</p>}
        {notice&&<p className="vd-message" role="status">{notice}</p>}
        <p className="vd-tip">本地视频支持 WebM 和 MP4 格式，最大 32 MiB。{!isDesktop&&'点击「打开摄像头」才请求权限，无需麦克风。'}</p>
      </>}
      {active&&<div className="vd-meta">
        <span className="vd-signal"><i aria-hidden="true"/>{label}</span>
        <span>{details}</span>
      </div>}
      {phase==='preview'&&<>
        <div className="vd-actions">
          <button type="button" data-cmd="video-record" data-video-focus="" className="mac-primary vd-record"
            disabled={!!blocked} onClick={session.startRecording}><i aria-hidden="true"/>录制短片</button>
          <button type="button" className="mac-plain" data-cmd="video-cancel" data-video-focus=""
            onClick={session.cancel}><X size={15}/>结束预览</button>
        </div>
        <p className="vd-tip" role="status">{blocked||'约 60 秒后自动停止 · 上限 32 MiB。结束录制后自动关闭来源，超出容量将丢弃该段。'}</p>
      </>}
      {phase==='recording'&&<>
        <div className="vd-progress">
          <span><i/>{clipClock(elapsedMs/1000)}</span>
          <progress aria-label="录制时间" value={elapsedMs} max={60000}/>
          <span>{bytes?clipSize(bytes):'等待编码'} / 32 MiB</span>
        </div>
        <div className="vd-actions">
          <button type="button" className="mac-primary" data-cmd="video-stop" data-video-focus=""
            onClick={session.stop}><CircleStop size={16}/>结束并回看</button>
          <button type="button" className="mac-plain" data-cmd="video-cancel" onClick={session.cancel}>取消录制</button>
        </div>
        <p className="vd-tip">约 60 秒后自动结束。部分浏览器会在停止后一次交付数据。</p>
      </>}
      {waiting&&<div className="vd-actions">
        <button type="button" className="mac-plain" data-video-focus="" data-cmd="video-cancel" onClick={session.cancel}>
          {phase==='finishing'?'取消并丢弃':'取消'}</button>
      </div>}
      {finished&&<Player clip={clip} asking={ask}
        discard={()=>clip.origin==='file'?session.discard():setPending('discard')}/>}
      {ask&&<div className="vd-confirm" role="group" aria-label="确认丢弃短片">
        <div><strong>丢弃这段临时录像？</strong><p>尚未下载的内容将无法找回。</p></div>
        <div className="vd-actions">
          <button type="button" className="mac-plain" ref={button} data-cmd="video-keep"
            onClick={()=>setPending('')}>返回回看</button>
          <button type="button" className="mac-plain" data-cmd="video-discard-confirm"
            onClick={()=>{session.discard();if(pending==='close')close()}}>
            <Trash2 size={14}/>{pending==='close'?'丢弃并关闭':'确认丢弃'}</button>
        </div>
      </div>}
    </div>
    <footer className="vd-footer"><ShieldCheck size={14}/><span>{active?'切换到后台会关闭来源。视频不写入工程。':'视频仅在本机处理，不上传，不写入工程。'}</span></footer>
  </Sheet>
}
