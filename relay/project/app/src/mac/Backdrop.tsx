import {useLayoutEffect,useRef} from 'react'
import {collection,mix,washLayers,type Look} from '../appearance.ts'

// 大面积柔光不需要按屏幕的每一个物理像素重绘。只在配色改变时合成静态底图。
export function Backdrop({look,dark}:{look:Look;dark:boolean}){
  const canvas=useRef<HTMLCanvasElement>(null)
  const {wall,wash,sky}=look
  useLayoutEffect(()=>{
    const el=canvas.current!
    const ctx=el.getContext('2d',{alpha:false})
    if(!ctx)return
    const {width:w,height:h}=el
    // 与 CSS 的 161 度色带方向一致，柔光位置和强度复用主题库定义。
    const angle=161*Math.PI/180
    const dx=Math.sin(angle),dy=-Math.cos(angle)
    const half=(w*Math.abs(dx)+h*Math.abs(dy))/2
    const base=ctx.createLinearGradient(w/2-half*dx,h/2-half*dy,w/2+half*dx,h/2+half*dy)
    const [a,b,c]=collection[wall].dark
    const layers=washLayers(wall,sky?wash:0)
    const colors=dark?[b,mix(a,b,.48),a,mix(a,c,.2)]:layers.base
    colors.forEach((color,i)=>base.addColorStop([0,.43,.86,1][i],color))
    ctx.fillStyle=base
    ctx.fillRect(0,0,w,h)
    if(dark)return
    for(const [rx,ry,x,y,color,from,to] of layers.lights.reverse()){
      ctx.save()
      ctx.translate(w*x/100,h*y/100)
      ctx.scale(w*rx/100,h*ry/100)
      const g=ctx.createRadialGradient(0,0,0,0,0,1)
      g.addColorStop(from/100,color)
      g.addColorStop(to/100,color.slice(0,7)+'00')
      ctx.fillStyle=g
      ctx.fillRect(-1,-1,2,2)
      ctx.restore()
    }
  },[wall,sky,wash,dark])
  return <canvas className="fast-wash" ref={canvas} width={480} height={300} aria-hidden="true"/>
}
