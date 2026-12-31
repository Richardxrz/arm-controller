// A small depth-buffered, orthographic fallback for computers without WebGL 2.
// Both renderers share the same geometry, camera, picking and input state.
import * as T from 'three'
import type {Arm} from './model.ts'
import {floorZ} from './motors.ts'
import {clamp} from './signal.ts'
import {edgeWidth,outlinePixels,plainStage,type VisualMode} from './visualMode.ts'
import {cueColor,cuePixel,partOfJoint} from './inspector.ts'
import {renderRatio} from './renderPacing.ts'

export function software(canvas:HTMLCanvasElement,camera:T.OrthographicCamera,arm:Arm){
  // Flatten once for this CPU-only path. Keep the indexed buffers on WebGL.
  for(const part of arm.parts)if(part.geometry.index){
    const indexed=part.geometry
    part.geometry=indexed.toNonIndexed()
    indexed.dispose()
    // 原 CAD 法线以归一化 int16 压缩，CPU 光照读取浮点法线，避免把亮度放大 32767 倍。
    part.geometry.deleteAttribute('normal')
    part.geometry.computeVertexNormals()
  }
  const ctx=canvas.getContext('2d',{alpha:true})!
  let w=0,h=0,pixels:ImageData,color:Uint32Array,zbuf:Float32Array
  const surface=document.createElement('canvas'),layer=surface.getContext('2d')!
  const matrix=new T.Matrix4(),normalMatrix=new T.Matrix3()
  const light=new T.Vector3(.35,.88,.54).normalize()
  const spec=new T.Vector3(.28,.55,1).normalize()
  const point=new T.Vector3(),normal=new T.Vector3()
  const rgb=arm.materials.map(()=>[0,0,0])
  const linear=Array.from({length:256},(_,k)=>255*(k/255)**(1/2.2))
  const resize=(width:number,height:number,s=renderRatio('cpu',width,height,1,false))=>{
    const nextW=Math.max(1,Math.round(width*s)),nextH=Math.max(1,Math.round(height*s))
    if(w===nextW&&h===nextH)return
    w=canvas.width=surface.width=nextW
    h=canvas.height=surface.height=nextH
    pixels=layer.createImageData(w,h);color=new Uint32Array(pixels.data.buffer)
    zbuf=new Float32Array(w*h)
  }
  const clipBox=new T.Box3()
  function mesh(part:T.Mesh,transparent:boolean,input:number,ink:number,materials:Arm['materials'],mode:VisualMode){
    const wire=mode==='wireframe',flat=plainStage(mode)
    const lit=ink>=0&&partOfJoint(part,input)
    matrix.multiplyMatrices(camera.matrixWorldInverse,part.matrixWorld)
    normalMatrix.getNormalMatrix(matrix)
    matrix.premultiply(camera.projectionMatrix)
    // 软件路径保留原深度规则。只剔除完全落在屏幕 X/Y 范围外的零件。
    if(!part.geometry.boundingBox)part.geometry.computeBoundingBox()
    clipBox.copy(part.geometry.boundingBox!).applyMatrix4(matrix)
    if(clipBox.max.x< -1||clipBox.min.x>1||clipBox.max.y< -1||clipBox.min.y>1)return
    const a=matrix.elements
    const pos=part.geometry.attributes.position.array,nrm=part.geometry.attributes.normal.array
    const lightness=part.geometry.attributes.color.array
    const sx=w*.5,sy=h*.5
    for(const grp of part.geometry.groups){
      const k=grp.materialIndex??0,base=rgb[k]
      const mat=materials[k]
      if(mat.transparent!==transparent)continue
      for(let i=grp.start*3,end=(grp.start+grp.count)*3;i<end;i+=9){
        const xa=pos[i],ya=pos[i+1],za=pos[i+2],xb=pos[i+3],yb=pos[i+4],zb=pos[i+5],xc=pos[i+6],yc=pos[i+7],zc=pos[i+8]
        const x0=(1+a[0]*xa+a[4]*ya+a[8]*za+a[12])*sx
        const y0=(1-a[1]*xa-a[5]*ya-a[9]*za-a[13])*sy
        const x1=(1+a[0]*xb+a[4]*yb+a[8]*zb+a[12])*sx
        const y1=(1-a[1]*xb-a[5]*yb-a[9]*zb-a[13])*sy
        const x2=(1+a[0]*xc+a[4]*yc+a[8]*zc+a[12])*sx
        const y2=(1-a[1]*xc-a[5]*yc-a[9]*zc-a[13])*sy
        const det=(y1-y2)*(x0-x2)+(x2-x1)*(y0-y2)
        if(Math.abs(det)<.04)continue
        const left=Math.max(0,Math.ceil(Math.min(x0,x1,x2))),right=Math.min(w-1,Math.floor(Math.max(x0,x1,x2)))
        const top=Math.max(0,Math.ceil(Math.min(y0,y1,y2))),bottom=Math.min(h-1,Math.floor(Math.max(y0,y1,y2)))
        if(top>bottom||left>right)continue
        const z0=a[2]*xa+a[6]*ya+a[10]*za+a[14],z1=a[2]*xb+a[6]*yb+a[10]*zb+a[14],z2=a[2]*xc+a[6]*yc+a[10]*zc+a[14]
        normal.fromArray(nrm,i).applyMatrix3(normalMatrix)
        if(normal.z<0)normal.negate()
        const lum=(.5+Math.max(0,normal.dot(light))*.64+Math.max(0,-normal.x)*.13)*(k>=4||!mat.vertexColors?1:.42+.58*(lightness[i]+lightness[i+3]+lightness[i+6])/765)
        if(k>=4&&mat.vertexColors){base[0]=linear[lightness[i]];base[1]=linear[lightness[i+1]];base[2]=linear[lightness[i+2]]}
        const glint=flat?0:Math.pow(Math.max(0,normal.dot(spec)),24)*76+Math.pow(1-normal.z,4)*21
        const glass=transparent?Math.pow(Math.max(0,1-normal.z),1.9):0
        const alpha=!transparent?255:mode==='xray'?Math.round((mat.opacity+.07+glass*.21)*255):
          Math.min(247,Math.round((mat.opacity+.18+glass*.48)*255))
        const pixel=(alpha<<24)|(Math.min(255,base[0]*lum+glint)|0)|(Math.min(255,base[1]*lum+glint)<<8)|(Math.min(255,base[2]*lum+glint+3)<<16)
        const c=lit?cuePixel(pixel,ink):pixel
        const dx0=(y1-y2)/det,dx1=(y2-y0)/det,dy0=(x2-x1)/det,dy1=(x0-x2)/det
        const e0=wire?edgeWidth(dx0,dy0):0,e1=wire?edgeWidth(dx1,dy1):0,e2=wire?edgeWidth(dx0+dx1,dy0+dy1):0
        for(let y=top;y<=bottom;y++){
          let a0=(left-x2)*dx0+(y-y2)*dy0,a1=(left-x2)*dx1+(y-y2)*dy1
          for(let p=y*w+left,r=y*w+right;p<=r;p++,a0+=dx0,a1+=dx1){
            const a2=1-a0-a1
            if(a0<-.00001||a1<-.00001||a2<-.00001)continue
            if(wire&&a0>e0&&a1>e1&&a2>e2)continue
            const z=a0*z0+a1*z1+a2*z2
            if(z<zbuf[p]){zbuf[p]=z;color[p]=c}
          }
        }
      }
    }
  }
  const draw=(grid:boolean,base:boolean,_shadows=false,mode:VisualMode='realistic',input=-1,dark=false,materials=arm.materials)=>{
    const ink=cueColor(input,dark)
    materials.forEach((m,i)=>{const c=m.color.getHex();rgb[i][0]=c>>16;rgb[i][1]=(c>>8)&255;rgb[i][2]=c&255})
    const level=base?floorZ:-65
    camera.updateMatrixWorld()
    ctx.clearRect(0,0,w,h)
    point.set(0,level,-39.7).project(camera)
    const x=(1+point.x)*w/2,y=(1-point.y)*h/2
    const scale=w/(camera.right-camera.left)*camera.zoom
    if(grid&&!plainStage(mode)) {
      const grad=ctx.createRadialGradient(x,y,0,x,y,scale*605)
      grad.addColorStop(0,'rgba(140,157,173,.27)');grad.addColorStop(1,'rgba(140,157,173,0)')
      ctx.strokeStyle=grad;ctx.lineWidth=1
      ctx.beginPath()
      const vert=(a:number,b:number,first:boolean)=>{
        point.set(a,level-.3,b-39.7).project(camera)
        const px=(1+point.x)*w/2,py=(1-point.y)*h/2
        if(first)ctx.moveTo(px,py)
        else ctx.lineTo(px,py)
      }
      for(let i=-600;i<=600;i+=40){
        vert(i,-600,true);vert(i,600,false)
        vert(-600,i,true);vert(600,i,false)
      }
      ctx.stroke()
    }
    if(!plainStage(mode)){
      ctx.save();ctx.translate(x,y);ctx.scale(scale,scale*clamp(Math.abs(camera.matrixWorld.elements[9]),.2,1))
      const s=ctx.createRadialGradient(0,0,5,0,0,108)
      s.addColorStop(0,'rgba(0,0,0,.8)');s.addColorStop(1,'rgba(0,0,0,0)')
      ctx.fillStyle=s;ctx.fillRect(-110,-110,220,220);ctx.restore()
    }
    zbuf.fill(2);color.fill(0)
    for(const part of arm.parts)if(part.visible)mesh(part,false,input,ink,materials,mode)
    if(mode==='engineering')outlinePixels(color,w,h,dark)
    layer.putImageData(pixels,0,0);ctx.drawImage(surface,0,0)
    // Preserve the solid depth buffer. Composite the nearest front plate over
    // the visible motors, including in the software rasterizer.
    if(materials[0].transparent){
      color.fill(0)
      for(const part of arm.parts)if(part.visible)mesh(part,true,input,ink,materials,mode)
      layer.putImageData(pixels,0,0);ctx.drawImage(surface,0,0)
    }
  }
  return {resize,draw,dispose:()=>{surface.width=1}}
}
