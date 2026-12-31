/** 只在用户点击后启动。相机没有报告的尺寸或帧率为 0，合成画布可在无媒体轨道时独立预览。 */
export type PreviewSource=Readonly<{
  kind:'camera'|'pattern'
  stream:MediaStream|null
  width:number
  height:number
  fps:number
  signal:AbortSignal
  close:()=>void
}>

const width=960,height=540,fps=24
class PreviewError extends Error{}
const canceled=()=>new DOMException('已取消视频预览。','AbortError')

// 只显示本地文案，保留浏览器错误类别的区别，避免把设备名称等原始信息送入界面。
export function sourceError(error:unknown):string{
  try{if(error instanceof PreviewError)return error.message}catch{/* 异常对象也使用本地提示。 */}
  return errorMessage(errorCategory(error))
}
function errorCategory(error:unknown){
  try{
    const name=error&&typeof error==='object'&&'name' in error?error.name:''
    return typeof name==='string'?name:''
  }catch{return ''}
}
function errorMessage(category:string){
  switch(category){
    case 'AbortError':return '已取消视频预览。'
    case 'NotAllowedError':case 'PermissionDeniedError':case 'SecurityError':
      return '未获得摄像头权限。请检查浏览器和系统的相机权限，或选择合成画面。'
    case 'NotFoundError':case 'DevicesNotFoundError':
      return '未找到可用的摄像头。可改用合成画面。'
    case 'NotReadableError':case 'TrackStartError':
      return '摄像头可能被占用或暂时无法读取。请关闭其他使用相机的应用后重试。'
    case 'OverconstrainedError':case 'ConstraintNotSatisfiedError':
      return '摄像头不支持当前预览尺寸或帧率。可改用合成画面。'
    default:return '视频预览启动失败，请重试或选择合成画面。'
  }
}

function release(stream:MediaStream|null,original?:MediaStreamTrack){
  const tracks=new Set<MediaStreamTrack>()
  if(original)tracks.add(original)
  if(stream)for(const track of stream.getTracks())tracks.add(track)
  for(const track of tracks)try{track.stop()}catch{/* 单轨异常不影响其余轨道的释放。 */}
}

function videoTrack(stream:MediaStream){
  const tracks=stream.getTracks()
  if(tracks.some(t=>t.kind==='audio'))throw new PreviewError('视频源附带音轨，已拒绝并关闭。')
  if(tracks.length!==1||tracks[0].kind!=='video'||tracks[0].readyState!=='live'||stream.active===false)
    throw new PreviewError('需要一条可用的视频轨道。请重新打开预览。')
  return tracks[0]
}

function settings(track:MediaStreamTrack){
  const s=track.getSettings?.()??{}
  const w=s.width,h=s.height,f=s.frameRate
  if((w!==undefined&&(!Number.isInteger(w)||w<=0||w>1280))||
     (h!==undefined&&(!Number.isInteger(h)||h<=0||h>720))||
     (f!==undefined&&(!Number.isFinite(f)||f<=0||f>30)))
    throw new PreviewError('视频源的尺寸或帧率异常。预览上限为 1280 × 720、每秒 30 帧。')
  return {width:w??0,height:h??0,fps:f??0}
}

function lifetime(signal:AbortSignal,stream:MediaStream|null,track?:MediaStreamTrack,dispose?:()=>void){
  const life=new AbortController()
  let closed=false
  const finish=(reason:Error)=>{
    if(closed)return
    closed=true
    signal.removeEventListener('abort',close)
    if(typeof window!=='undefined')window.removeEventListener('pagehide',close)
    track?.removeEventListener('ended',ended)
    stream?.removeEventListener('inactive',ended)
    stream?.removeEventListener('removetrack',ended)
    stream?.removeEventListener('addtrack',changed)
    dispose?.()
    release(stream,track)
    life.abort(reason)
  }
  const close=()=>finish(canceled())
  const ended=()=>finish(new PreviewError('视频源已断开，请重新打开预览。'))
  const changed=()=>finish(new PreviewError('视频轨道发生变化，已关闭预览。'))
  if(signal.aborted)throw canceled()
  signal.addEventListener('abort',close,{once:true})
  if(typeof window!=='undefined')window.addEventListener('pagehide',close)
  track?.addEventListener('ended',ended)
  stream?.addEventListener('inactive',ended)
  stream?.addEventListener('removetrack',ended)
  stream?.addEventListener('addtrack',changed)
  return {signal:life.signal,close,finish}
}

/** 由按钮直接调用。取消不会替用户关闭浏览器权限提示，随后到达的媒体流会立即释放。 */
export function openCamera(signal:AbortSignal):Promise<PreviewSource>{
  return new Promise((resolve,reject)=>{
    if(signal.aborted)throw canceled()
    if(typeof navigator==='undefined'||globalThis.isSecureContext===false)
      throw new PreviewError('当前页面无法申请摄像头。请使用安全页面，或选择合成画面。')
    if(navigator.userActivation?.isActive===false)
      throw new PreviewError('请手动点击打开摄像头。')
    let devices:MediaDevices
    try{devices=navigator.mediaDevices}catch(error){throw new PreviewError(sourceError(error))}
    if(!devices?.getUserMedia)throw new PreviewError('当前浏览器不支持摄像头预览。可改用合成画面。')
    if(signal.aborted)throw canceled()
    let pending=true
    const detach=()=>{
      pending=false
      signal.removeEventListener('abort',cancel)
      if(typeof window!=='undefined')window.removeEventListener('pagehide',cancel)
    }
    const cancel=()=>{detach();reject(canceled())}
    const failed=(error:unknown)=>{
      if(!pending)return
      detach()
      const category=errorCategory(error)
      reject(new PreviewError(category==='AbortError'?'摄像头启动中断，请稍后重试。':errorMessage(category)))
    }
    signal.addEventListener('abort',cancel,{once:true})
    if(typeof window!=='undefined')window.addEventListener('pagehide',cancel)
    try{
      devices.getUserMedia({
        audio:false,
        video:{width:{ideal:width,max:1280},height:{ideal:height,max:720},frameRate:{ideal:fps,max:30}}
      }).then(stream=>{
        if(!pending){release(stream);return}
        detach()
        try{
          const track=videoTrack(stream)
          const size=settings(track)
          const life=lifetime(signal,stream,track)
          resolve({kind:'camera',stream,...size,signal:life.signal,close:life.close})
        }catch(error){release(stream);reject(new PreviewError(sourceError(error)))}
      },failed)
    }catch(error){failed(error)}
  })
}

const ink='#dfeced',muted='#9bb7bf'
const bars=['#7fa5be','#82bdc6','#91cebd','#c9d9bc','#eed1a0','#e5a88d']
function draw(g:CanvasRenderingContext2D,ms:number,still:boolean){
  const second=Math.floor(ms/1000)
  const two=(n:number)=>String(n).padStart(2,'0')
  g.fillStyle='#172c38'
  g.fillRect(0,0,width,height)
  g.fillStyle=ink
  g.textAlign='left'
  g.font='500 24px system-ui, sans-serif'
  g.fillText('本地合成',60,69)
  g.fillStyle=muted
  g.font='18px system-ui, sans-serif'
  g.fillText('960 × 540',185,68)
  g.textAlign='right'
  g.fillStyle=ink
  g.font='500 32px ui-monospace, Consolas, monospace'
  g.fillText(two(Math.floor(second/60))+':'+two(second%60),900,70)

  // 色块只缓慢改变高度。减少动态效果时保持静止，只刷新整秒时间。
  for(let i=0;i<bars.length;i++){
    const x=60+142*i
    const y=218+42*Math.cos((still?0:ms*Math.PI/6000)-i*.79)
    g.fillStyle=bars[i]
    g.beginPath()
    g.arc(x+65,y,65,Math.PI,2*Math.PI)
    g.lineTo(x+130,380)
    g.lineTo(x,380)
    g.closePath()
    g.fill()
  }
  g.textAlign='center'
  g.font='17px ui-monospace, Consolas, monospace'
  for(let i=0;i<=50;i++){
    const x=60+16.8*i
    g.fillStyle=i%5?'#597584':muted
    g.fillRect(x-1,430,2,i%5?9:18)
    if(i%10===0)g.fillText(i/5+' s',x,482)
  }
  if(!still){
    g.fillStyle=ink
    g.fillRect(58+840*(ms%10000)/10000,420,4,34)
  }
}

/** 直接绘制在调用方的画布上。浏览器无法从画布创建媒体流时，仍可本地预览。 */
export function openPattern(canvas:HTMLCanvasElement,signal:AbortSignal):PreviewSource{
  if(signal.aborted)throw canceled()
  canvas.width=width
  canvas.height=height
  const g=canvas.getContext('2d',{alpha:false})
  if(!g)throw new PreviewError('无法打开合成画布，请检查浏览器图形支持。')
  const motion=typeof matchMedia==='function'?matchMedia('(prefers-reduced-motion: reduce)'):null
  const start=performance.now()
  let stream:MediaStream|null=null
  try{stream=canvas.captureStream?.(fps)??null}catch{/* 部分浏览器只支持绘制画布。 */}
  let frame:number|undefined,timer:number|undefined,last=-1
  const clear=()=>{
    if(frame!==undefined)cancelAnimationFrame(frame)
    if(timer!==undefined)window.clearTimeout(timer)
    frame=timer=undefined
  }
  const dispose=()=>{
    clear()
    motion?.removeEventListener?.('change',refresh)
  }
  let life:ReturnType<typeof lifetime>
  try{life=lifetime(signal,stream,stream?videoTrack(stream):undefined,dispose)}
  catch(error){release(stream);throw error}
  const rate=()=>motion?.matches?1:fps
  function tick(){
    if(life.signal.aborted)return
    try{
      const ms=Math.max(0,performance.now()-start)
      const current=Math.floor(ms*rate()/1000)
      if(current!==last){draw(g!,ms,!!motion?.matches);last=current}
      if(motion?.matches)timer=window.setTimeout(tick,Math.ceil(1000-ms%1000))
      else frame=requestAnimationFrame(tick)
    }catch{life.finish(new PreviewError('合成画面绘制中断，请重新打开预览。'))}
  }
  function refresh(){
    clear()
    last=-1
    tick()
  }
  motion?.addEventListener?.('change',refresh)
  tick()
  if(life.signal.aborted)throw life.signal.reason
  return {kind:'pattern',stream,width,height,get fps(){return rate()},signal:life.signal,close:life.close}
}
