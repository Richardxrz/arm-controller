import {useLayoutEffect,useRef,useState} from 'react'
import {Download, LoaderCircle, Pause, Play, RotateCcw, Trash2, VideoOff, X} from 'lucide-react'
import {clipClock,clipSize,type Clip} from './clip.ts'

type Props={clip:Clip;asking:boolean;discard:()=>void}
type Mode='loading'|'ready'|'starting'|'playing'|'paused'|'ended'|'unsupported'
const formatIssue='当前环境不能解码这段视频，或文件不完整。'
const origins={file:'本地文件',camera:'摄像头',pattern:'合成画面'}

export function Player({clip,asking,discard}:Props){
  const player=useRef<HTMLVideoElement>(null)
  const link=useRef<HTMLAnchorElement>(null)
  const [mode,setMode]=useState<Mode>('loading')
  const [problem,showProblem]=useState('')
  const [stamp,showStamp]=useState(0)
  const [range,setRange]=useState(0)
  const [details,dimensions]=useState('')
  const [download,setDownload]=useState('')
  const [issued,requested]=useState(false)
  const [reload,retry]=useState(0)
  const stop=useRef<()=>void>(()=>{})
  const start=useRef<()=>void>(()=>{})
  const created=clip.origin!=='file'
  const playing=mode==='playing'||mode==='starting'
  const pending=mode==='loading'
  const ended=mode==='ended'
  const time=range>0?clipClock(range):clip.elapsedMs===null?'—':'约 '+clipClock(clip.elapsedMs/1000)

  useLayoutEffect(()=>{
    const el=player.current!
    let url='',closed=false,broken=false,serial=0,watch:ReturnType<typeof setTimeout>|undefined
    const active=()=>!closed&&!broken
    const halt=()=>{clearTimeout(watch);serial++;el.pause()}
    const releaseUrl=()=>{
      if(!url)return
      URL.revokeObjectURL(url)
      url=''
    }
    const detach=()=>{
      if(!el.hasAttribute('src'))return
      el.removeAttribute('src')
      el.load()
    }
    const fail=(message:string)=>{
      if(!active())return
      broken=true
      halt()
      // 本地文件可以从原 Blob 再试。录制的原件即使无法解码，也留给用户下载。
      detach()
      if(clip.origin==='file')releaseUrl()
      showProblem(message)
      setMode('unsupported')
    }
    const progress=()=>{
      if(!active())return
      if(Number.isFinite(el.currentTime))showStamp(el.currentTime)
      const duration=el.duration
      // 浏览器封装的 WebM 可能要播放到底才报告有限时长。不可定位时仍能顺序播放。
      const n=el.seekable.length
      if(n&&el.seekable.start(0)<=.1&&Number.isFinite(duration)&&duration>0&&el.seekable.end(n-1)>=duration-.25)
        setRange(duration)
    }
    const metadata=()=>{
      if(!active())return
      if(!el.videoWidth||!el.videoHeight){fail('文件没有可显示的视频画面。');return}
      dimensions(el.videoWidth+' × '+el.videoHeight)
      progress()
      clearTimeout(watch)
      setMode(old=>old==='loading'?'ready':old)
    }
    const onError=()=>fail(formatIssue)
    const onPlaying=()=>{
      if(!active()||el.paused)return
      clearTimeout(watch)
      setMode('playing')
    }
    const onPause=()=>{
      if(!active()||!el.paused||el.ended)return
      clearTimeout(watch)
      setMode(old=>old==='playing'||old==='starting'?'paused':old)
    }
    const onEnd=()=>{if(active()){progress();clearTimeout(watch);setMode('ended')}}
    const onVisibility=()=>{if(document.hidden)stop.current()}
    const listeners:[string,()=>void][]=[
      ['loadedmetadata',metadata],['timeupdate',progress],['durationchange',progress],
      ['error',onError],['playing',onPlaying],['pause',onPause],['ended',onEnd]
    ]
    stop.current=()=>{if(active()&&!el.ended){halt();onPause()}}
    start.current=()=>{
      if(!active()||document.hidden)return
      const attempt=++serial
      clearTimeout(watch)
      showProblem('')
      setMode('starting')
      watch=setTimeout(()=>fail('视频没有开始播放。可以重试，或换用支持该格式的浏览器。'),7500)
      try{
        if(el.ended)el.currentTime=0
        el.muted=true
        const promise=el.play()
        void promise.catch(()=>{
          if(!active()||serial!==attempt)return
          fail(formatIssue)
        })
      }catch{fail(formatIssue)}
    }
    setMode('loading');showProblem('');setRange(0);showStamp(0);dimensions('');setDownload('')
    document.addEventListener('visibilitychange',onVisibility)
    for(const [event,callback] of listeners)el.addEventListener(event,callback)
    try{
      url=URL.createObjectURL(clip.blob)
      if(clip.origin!=='file')setDownload(url)
      el.muted=true
      el.src=url
      watch=setTimeout(()=>fail('未能及时读取视频。请检查格式或重试。'),8000)
      el.load()
    }catch{fail('此环境无法打开本地视频。')}
    return ()=>{
      closed=true
      document.removeEventListener('visibilitychange',onVisibility)
      for(const [event,callback] of listeners)el.removeEventListener(event,callback)
      halt()
      detach()
      releaseUrl()
    }
  },[clip,reload])
  useLayoutEffect(()=>{if(asking)stop.current()},[asking])

  function seek(at:number){
    const el=player.current
    if(!el||!range||!Number.isFinite(at))return
    try{
      el.currentTime=Math.max(0,Math.min(at,range))
      if(ended)setMode('paused')
    }catch{setRange(0)}
  }
  return <>
    <div className="vd-stage vd-local" data-playback={mode}>
      <video ref={player} muted playsInline disablePictureInPicture disableRemotePlayback preload="auto"
        aria-label="本地视频回看" onVolumeChange={e=>{if(!e.currentTarget.muted)e.currentTarget.muted=true}} hidden={!!problem}/>
      {(pending||!!problem)&&<div className="vd-overlay" role={problem?'alert':'status'}>
        {pending?<LoaderCircle size={26} className="vd-wait"/>:<VideoOff size={28}/>}
        <strong>{problem||'正在读取本地视频…'}</strong>
        {!!problem&&created&&<span>仍可下载录制的原始短片。</span>}
        {!!problem&&<button type="button" className="vd-retry" data-cmd="video-retry" onClick={()=>retry(reload+1)}>
          <RotateCcw size={14}/>重新读取</button>}
      </div>}
    </div>
    <div className="vd-meta">
      <span>{origins[clip.origin]} · {clip.extension.toUpperCase()} · {clipSize(clip.blob.size)}</span>
      <span>{details}</span>
    </div>
    {!problem&&<div className="vd-timeline">
      <button type="button" className="mac-primary vd-play" data-cmd="video-play" disabled={pending||asking}
        aria-label={playing?'暂停回看':ended?'重新播放':'播放短片'}
        onClick={()=>playing?stop.current():start.current()}>
        {playing?<Pause size={16}/>:ended?<RotateCcw size={16}/>:<Play size={16}/>}
      </button>
      <output>{clipClock(stamp)}</output>
      <input type="range" min={0} max={range||1} step={.01} value={range?Math.min(stamp,range):0}
        aria-label="视频回看进度" aria-valuetext={clipClock(stamp)} disabled={!range||asking}
        onChange={e=>seek(e.target.valueAsNumber)}/>
      <output>{time}</output>
    </div>}
    {!asking&&<>
      <div className="vd-actions">
        {created&&<>
          <button type="button" className="mac-primary" data-cmd="video-download" disabled={!download}
            onClick={()=>{if(download&&link.current){link.current.click();requested(true)}}}>
            <Download size={15}/>下载短片
          </button>
          <a ref={link} hidden href={download||undefined} download={'Relay-Video.'+clip.extension}/>
        </>}
        <button type="button" className="mac-plain" data-cmd="video-discard" onClick={discard}>
          {created?<Trash2 size={14}/>:<X size={14}/>}{created?'丢弃短片':'关闭回看'}
        </button>
      </div>
      <p role="status" className="vd-tip">{created?(issued?'已请求下载。请在下载列表确认保存后再关闭。':
        '录制来源已关闭。短片只在这个窗口中，关闭前请先下载。'):'只在本机静音回看，原始文件保持不变。'}
        {!range&&!problem&&!pending&&' 此文件暂不支持拖动定位。'}</p>
    </>}
  </>
}
