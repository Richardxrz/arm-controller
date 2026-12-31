import {useEffect} from 'react'

// Only the control under the pointer needs a light source. No canvas, idle
// loop or React state update in this path, including while rotating a model.
const group='.topbar nav,.topbar .pinned,.scene .tools,.workspace .devices,.island.expanded,.mac-segment,.cc-tools,.cc-shortcuts'
const targets=group.split(',').map(s=>s.includes('pinned')?s:s+' button').join(',')
export function useGlass(enabled:boolean){
  useEffect(()=>{
    if(!enabled)return
    const quiet=matchMedia('(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (forced-colors: active)')
    let hot:HTMLElement|null=null, pending:HTMLElement|null=null
    let tick=0,x=0,y=0
    function clear(){
      if(tick)cancelAnimationFrame(tick)
      tick=0
      if(hot){
        hot.removeAttribute('data-shine')
        hot.style.removeProperty('--lx')
        hot.style.removeProperty('--ly')
      }
      hot=pending=null
    }
    const paint=()=>{
      tick=0
      const node=pending
      if(!node?.isConnected||quiet.matches){clear();return}
      if(hot!==node){clear();hot=node}
      const rect=node.getBoundingClientRect()
      hot.style.setProperty('--lx',Math.round(x-rect.x)+'px')
      hot.style.setProperty('--ly',Math.round(y-rect.y)+'px')
      if(!hot.hasAttribute('data-shine'))hot.setAttribute('data-shine','')
    }
    const point=(event:PointerEvent)=>{
      if(!event.isPrimary||quiet.matches)return
      const item=event.target instanceof Element?event.target.closest<HTMLElement>(targets):null
      if(!item||item.matches(':disabled')||item.closest('[inert]')){if(hot||tick)clear();return}
      x=event.clientX;y=event.clientY;pending=item
      if(!tick)tick=requestAnimationFrame(paint)
    }
    const leave=(e:PointerEvent)=>{
      if(e.relatedTarget===null||e.pointerType==='touch')clear()
    }
    const touchEnd=(e:PointerEvent)=>{if(e.pointerType!=='mouse')clear()}
    const hooks=new AbortController()
    const opt={capture:true,passive:true,signal:hooks.signal}
    document.addEventListener('pointermove',point,opt)
    document.addEventListener('pointerdown',point,opt)
    document.addEventListener('pointerout',leave,opt)
    document.addEventListener('pointerup',touchEnd,opt)
    document.addEventListener('pointercancel',clear,opt)
    document.addEventListener('keydown',clear,opt)
    document.addEventListener('visibilitychange',clear,opt)
    window.addEventListener('blur',clear,opt)
    window.addEventListener('resize',clear,opt)
    quiet.addEventListener('change',clear,opt)
    return ()=>{hooks.abort();clear()}
  },[enabled])
}
