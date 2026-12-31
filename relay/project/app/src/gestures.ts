// The web platform has no reliable mouse/trackpad flag for wheel events.
// Keep the decision in one place so both the input bridge and the view agree.
export const inputStyles = ['自动', '触控板', '鼠标'] as const
export type InputStyle = (typeof inputStyles)[number]
export type WheelIntent = 'pan' | 'zoom' | 'pinch' | 'input' | 'none'
type WheelSample = Pick<WheelEvent, 'deltaX'|'deltaY'|'deltaMode'|'altKey'|'metaKey'|'ctrlKey'>

const preference = 'relay.viewer.pointer.v1'
const readStyle = ():InputStyle=>{
  try {
    const saved = localStorage.getItem(preference)
    if(saved==='触控板'||saved==='鼠标')return saved
  } catch { /* Storage can be disabled for local files. */ }
  return '自动'
}
let style = readStyle()
export const gestureStyle = ()=>style
export function chooseGestureStyle(next:InputStyle){
  style=next
  try { localStorage.setItem(preference,next) } catch { /* Use the in-memory choice. */ }
}

// Keep a fast swipe in pan mode after the first fine-grained scroll event.
// At ambiguous vertical wheel steps a mapped wheel keeps its original role.
export function wheelIntent(e:WheelSample,mode:InputStyle,mapped:boolean,continuing=false):WheelIntent{
  const {deltaMode,deltaX:x,deltaY:y}=e
  if(!Number.isFinite(x)||!Number.isFinite(y)||(!x&&!y))return 'none'
  if(e.ctrlKey||e.metaKey)return y?'pinch':'none'
  if(e.altKey)return y?'zoom':'pan'
  if(deltaMode===0&&mode!=='鼠标'){
    const fine=!Number.isInteger(y)||Math.abs(y)<44
    if(mode==='触控板'||x||continuing||fine)return 'pan'
  }
  return !y?'none':mapped?'input':'zoom'
}

const classified=new WeakMap<WheelEvent,WheelIntent>()
const recent=new WeakMap<Element,number>()
export function viewerWheel(e:WheelEvent,assigned:boolean){
  const prior=classified.get(e)
  if(prior)return prior
  const viewport=(e.target as Element|null)?.closest?.('.scene .viewport')
  if(!viewport)return 'none'
  const age=e.timeStamp-(recent.get(viewport)??-Infinity)
  const intent=wheelIntent(e,style,assigned&&!!viewport.closest('.workspace'),age>=0&&age<140)
  classified.set(e,intent)
  if(intent==='pan')recent.set(viewport,e.timeStamp)
  else recent.delete(viewport)
  return intent
}
export function isViewerWheel(e:WheelEvent,assigned:boolean){
  const intent=viewerWheel(e,assigned)
  return intent==='pinch'||intent==='pan'||intent==='zoom'
}

export function zoomFactor(y:number,deltaMode:number,pinch:boolean){
  const px=y*(deltaMode===1?32:deltaMode===2?120:1)
  const delta=px*(pinch ? .01 : .00165)
  return Math.exp(-Math.min(.65,Math.max(-.65,delta)))
}

export function selectGesture(){
  type Pointer=Pick<PointerEvent,'pointerId'|'clientX'|'clientY'|'button'|'isPrimary'>
  const pointers=new Set<number>()
  let candidate:Pointer|null=null
  const move=(event:Pointer)=>{
    if(candidate&&candidate.pointerId===event.pointerId&&
      Math.hypot(event.clientX-candidate.clientX,event.clientY-candidate.clientY)>5)candidate=null
  }
  return {
    down(event:Pointer){
      pointers.add(event.pointerId)
      candidate=pointers.size===1&&event.button===0&&event.isPrimary?event:null
    },
    move,
    up(event:Pointer){
      move(event)
      pointers.delete(event.pointerId)
      const clicked=candidate?.pointerId===event.pointerId&&event.button===0
      candidate=null
      return clicked
    },
    cancel(id:number){pointers.delete(id);candidate=null},
    reset(){pointers.clear();candidate=null},
    active:()=>pointers.size
  }
}

type TouchpadEvent=Event & {scale?:number;rotation?:number;clientX?:number;clientY?:number}
type Inputs={
  mapped:()=>boolean
  interrupt:()=>void
  select:(clientX:number,clientY:number)=>void
  focus:(clientX:number,clientY:number)=>void
  pan:(dx:number,dy:number)=>void
  zoomAt:(ratio:number,turn:number,clientX?:number,clientY?:number)=>void
}

// OrbitControls keeps drag and touch handling. Intercept wheel on its parent,
// before the canvas listener can also zoom. Safari emits gesture* events for
// a native trackpad pinch, Chromium normally reports Ctrl+wheel instead.
export function bindGestures(viewport:HTMLElement,canvas:HTMLCanvasElement,callbacks:Inputs){
  const tap=selectGesture()
  let gesture:{scale:number;rotation:number}|null=null
  let ignorePinchUntil=-Infinity
  let lastClick=-Infinity
  let lastNative=-Infinity
  const down=(e:PointerEvent)=>{
    tap.down(e)
    callbacks.interrupt()
  }
  const up=(e:PointerEvent)=>{
    if(!tap.up(e))return
    lastClick=e.timeStamp
    callbacks.select(e.clientX,e.clientY)
  }
  const cancel=(e:PointerEvent)=>tap.cancel(e.pointerId)
  const focus=(e:MouseEvent)=>{
    if(e.button===0&&Math.abs(e.timeStamp-lastClick)<400){
      e.preventDefault()
      callbacks.focus(e.clientX,e.clientY)
    }
  }
  const blur=()=>{
    tap.reset()
    gesture=null
    ignorePinchUntil=-Infinity
    lastClick=-Infinity
  }
  const wheel=(e:WheelEvent)=>{
    const intent=viewerWheel(e,callbacks.mapped())
    if(intent==='none'||intent==='input')return
    e.preventDefault()
    e.stopPropagation()
    // A trackpad gesture can end outside the canvas without a final event.
    if(gesture&&e.timeStamp-lastNative>400)gesture=null
    if(gesture||tap.active()>1||(intent==='pinch'&&e.timeStamp<ignorePinchUntil))return
    if(intent==='pan')callbacks.pan(e.deltaX,e.deltaY)
    else callbacks.zoomAt(zoomFactor(e.deltaY,e.deltaMode,intent==='pinch'),0,e.clientX,e.clientY)
  }
  const touchpad=(e:TouchpadEvent)=>{
    e.preventDefault()
    lastNative=e.timeStamp
    if(e.type==='gestureend'){
      gesture=null
      ignorePinchUntil=e.timeStamp+70
      return
    }
    if(tap.active()>1)return
    const scale=Number(e.scale??1),rotation=Number(e.rotation??0)
    if(!Number.isFinite(scale)||scale<=0||!Number.isFinite(rotation))return
    if(e.type==='gesturestart'){
      callbacks.interrupt()
      gesture={scale,rotation}
      return
    }
    if(!gesture)return
    callbacks.zoomAt(scale/gesture.scale,(rotation-gesture.rotation)*Math.PI/180,e.clientX,e.clientY)
    gesture={scale,rotation}
  }
  const opts={capture:true,passive:false}
  const native=['gesturestart','gesturechange','gestureend']
  viewport.addEventListener('wheel',wheel,opts)
  for(const type of native)viewport.addEventListener(type,touchpad,opts)
  canvas.addEventListener('pointerdown',down,true)
  canvas.addEventListener('pointermove',tap.move,true)
  canvas.addEventListener('pointerup',up,true)
  canvas.addEventListener('pointercancel',cancel,true)
  canvas.addEventListener('lostpointercapture',cancel,true)
  canvas.addEventListener('dblclick',focus)
  window.addEventListener('blur',blur)
  return ()=>{
    viewport.removeEventListener('wheel',wheel,true)
    for(const type of native)viewport.removeEventListener(type,touchpad,true)
    canvas.removeEventListener('pointerdown',down,true)
    canvas.removeEventListener('pointermove',tap.move,true)
    canvas.removeEventListener('pointerup',up,true)
    canvas.removeEventListener('pointercancel',cancel,true)
    canvas.removeEventListener('lostpointercapture',cancel,true)
    canvas.removeEventListener('dblclick',focus)
    window.removeEventListener('blur',blur)
  }
}
