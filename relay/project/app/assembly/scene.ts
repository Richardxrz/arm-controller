import * as T from 'three'
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js'
import {orbitPath,progress} from '../src/orbit.ts'
import {model,bounds} from '../src/model.ts'
import {mounts} from '../src/motors.ts'
import {useGPU} from '../src/studio.ts'
import {software} from '../src/software.ts'
import {bus} from '../src/engine.ts'

type State={
  angles:number[];mask:number;selected:number;closeup:boolean;explode:boolean;showCenter:boolean;
  center:number[];direction:number;revision:number;grid:boolean
}
const directions=[[.40,.485,1],[0,.035,1],[1,.075,.001],[0,1,.0001]]
export function createAssembly(root:HTMLElement,select:(i:number)=>void){
  bus.prefs.dark=false
  const canvas=document.createElement('canvas')
  canvas.setAttribute('aria-label','可旋转的装配模型')
  root.appendChild(canvas)
  const arm=model(),scene=new T.Scene()
  scene.add(arm.frame)
  const camera=new T.OrthographicCamera(-350,350,320,-320,1,6500)
  const gl=canvas.getContext('webgl2',{alpha:true,antialias:false,depth:false})
  const renderer=gl?useGPU(canvas,gl,scene,camera):software(canvas,camera,arm)
  const align=new OrbitControls(camera,canvas)
  align.minZoom=.38;align.maxZoom=7.75
  align.maxPolarAngle=Math.PI/2+.13
  align.enableDamping=true;align.dampingFactor=.18;align.rotateSpeed=.75
  align.panSpeed=.81;align.zoomSpeed=.87
  const mountInfo=mounts.map((m,i)=>{
    const body=arm.parts.find(x=>x.name.startsWith('J'+m.joint+'-')&&x.name.endsWith('-case'))!
    const flange=arm.parts.find(x=>x.name.startsWith('J'+m.joint+'-')&&x.name.endsWith('-flange'))!
    const shift=m.joint===4?new T.Vector3(0,117,0):
      new T.Vector3(0,m.axis==='Y'?1:0,m.axis==='Z'?1:0).multiplyScalar(-m.face*[0,151,117,109,83][i])
    const guide=root.parentElement!.querySelector<SVGLineElement>('[data-guide="'+m.joint+'"]')!
    return {m,body,flange,ref:body.position.clone(),shift,guide}
  })
  const tag=root.parentElement!.querySelector<HTMLElement>('.part-target')!
  const marker=root.parentElement!.querySelector<HTMLElement>('.mass-target')!
  const bar=root.parentElement!.querySelector<HTMLElement>('.true-scale')!
  const pt=new T.Vector3(),origin=new T.Vector3(),aim=new T.Vector3(),temp=new T.Vector3()
  let width=0,height=0,frame=0,alive=true,reset=true,lastDraw=-100,force=true
  let split=0,from=0,start=0,goal=0,changing=false,previous=-1
  let current:State
  const schedule=()=>{if(alive&&!document.hidden&&!frame)frame=requestAnimationFrame(draw)}
  const invalidate=()=>{force=true;schedule()}
  const tagPos=new T.Vector2()
  const place=(target:HTMLElement,p:T.Vector3)=>{
    p.project(camera)
    const x=(.5+p.x*.5)*width,y=(.5-p.y*.5)*height
    target.style.transform='translate3d('+x+'px,'+y+'px,0)'
    const isTag=target===tag,dx=isTag?46:38,dy=isTag?43:38,labelWidth=isTag?85:71
    target.hidden=p.z< -1||p.z>1||Math.abs(p.x)>1||Math.abs(p.y)>1||!Number.isFinite(x)
    if(target.hidden)return
    // Choose among four leader directions from projected coordinates only.
    // Avoid layout reads or overlapping the other label at smaller sizes.
    let best=Infinity,left=false,bottom=false
    for(const a of [-1,1])for(const b of [-1,1]){
      const u=x+a*(dx+labelWidth/2),v=y+b*dy
      const edge=Math.max(0,8+labelWidth/2-u,u+labelWidth/2-width+8,19-v,v+19-height)
      const hitsPanel=(v<71&&u<350)||(Math.abs(v-height*.5)<77&&u>width-98)
      const collides=!isTag&&!tag.hidden&&Math.abs(tagPos.x-u)<92&&Math.abs(tagPos.y-v)<36
      const score=edge*100+(hitsPanel?60:0)+(collides?400:0)
        +(isTag&&x<width*.5&&a===1?3:0)+(isTag&&x>=width*.5&&a===-1?3:0)
        +(!isTag&&a===-1?1:0)
      const total=score+((isTag?b===1:b===-1)?2:0)
      if(total<best){
        best=total;left=a===-1;bottom=b===1
        if(isTag)tagPos.set(u,v)
      }
    }
    target.classList.toggle('flip',left)
    target.classList.toggle('low',bottom)
  }
  const updatePieces=()=>{
    for(const {m,body,flange,ref,shift} of mountInfo){
      const visible=Boolean(current.mask&(1<<m.joint))
      body.visible=flange.visible=visible
      body.position.copy(ref).addScaledVector(shift,split)
    }
    arm.pose(current.angles)
  }
  const active=()=>mountInfo.find(k=>k.m.joint===current.selected&&k.body.visible)?.body||arm.pivots[current.selected]
  let flight:((time:number)=>boolean)|null=null,framed=false
  let manualDirection=false
  const interrupt=()=>{
    if(current?.closeup&&flight)manualDirection=true
    else flight=null
  }
  align.addEventListener('start',interrupt)
  const aimCamera=()=>{
    const direction=new T.Vector3().fromArray(directions[current.direction]).normalize()
    const look=camera.clone()
    look.position.copy(direction).multiplyScalar(1700)
    look.lookAt(0,0,0);look.updateMatrixWorld()
    let extent=0
    if(current.closeup){
      active().getWorldPosition(aim)
      const mm=current.selected<2?235:180
      extent=mm/Math.min(1,width/height)
    }else{
      // Frame both the assembled and separated positions before moving.
      const prior=split
      split=0;updatePieces()
      const box=bounds(arm,look)
      if(goal>0||prior>0){
        split=1;updatePieces()
        box.union(bounds(arm,look))
      }
      split=prior;updatePieces()
      const size=box.getSize(temp)
      extent=Math.max(size.y/.746,size.x/(width/height*.72),310)
      aim.copy(box.getCenter(pt).applyMatrix4(look.matrixWorld))
    }
    const path=orbitPath(camera.position.clone().sub(align.target).normalize(),direction)
    const clock=progress(path.span)
    const pivot=align.target.clone(),goalPoint=aim.clone()
    const before=(camera.top-camera.bottom)/camera.zoom
    const instant=!framed||bus.reduced
    framed=true;manualDirection=false
    align.enablePan=!current.closeup
    align.enableDamping=false;align.update()
    flight=(time:number)=>{
      const k=clock(time,instant||bus.reduced)
      const size=before*Math.pow(extent/before,k)
      if(current.closeup)active().getWorldPosition(goalPoint)
      // Keep following the motor if a drag takes control during a close-up.
      if(manualDirection)camera.position.sub(align.target)
      align.target.lerpVectors(pivot,goalPoint,k)
      if(manualDirection)camera.position.add(align.target)
      else camera.position.copy(align.target).addScaledVector(path.at(k),1700)
      camera.top=size*.54;camera.bottom=-size*.46
      camera.left=-size*width/height/2;camera.right=-camera.left
      if(!manualDirection)camera.zoom=1
      camera.updateProjectionMatrix();align.update()
      return k<1
    }
  }
  function draw(t:number){
    frame=0
    if(!current||!alive||document.hidden)return
    if(!gl&&t-lastDraw<31){schedule();return}
    lastDraw=t
    const w=root.clientWidth,h=root.clientHeight
    if(!(w>2&&h>2))return
    if(w!==width||h!==height){
      width=w;height=h;renderer.resize(w,h);reset=true
    }
    if(changing){
      const p=bus.reduced?1:Math.min(1,Math.max(0,(t-start)/355))
      split=from+(goal-from)*p*p*(3-2*p)
      changing=p<1
      force=true
      if(changing)schedule()
    }
    align.enableDamping=!bus.reduced
    const moved=align.update()
    if(!force&&!reset&&!moved&&!flight)return
    updatePieces()
    if(reset){aimCamera();reset=false}
    if(flight){
      if(flight(t))schedule()
      else flight=null
    }else if(current.closeup){
      active().getWorldPosition(aim)
      camera.position.add(temp.copy(aim).sub(align.target))
      align.target.copy(aim)
    }
    camera.updateMatrixWorld()
    renderer.draw(current.grid,true)
    const px=height*camera.zoom/(camera.top-camera.bottom)
    const mm=[1,2,5,10,20,50,100,200,500].filter(k=>k*px<=Math.min(90,width*.18)).at(-1)??1
    bar.style.width=String(px*mm)+'px'
    if(previous!==mm){bar.textContent=mm+' mm';previous=mm}
    active().getWorldPosition(pt)
    place(tag,pt)
    if(current.showCenter){
      pt.fromArray(current.center).multiplyScalar(1000).applyMatrix4(arm.frame.matrixWorld)
      place(marker,pt)
    }else marker.hidden=true
    for(const {body,flange,guide,shift} of mountInfo){
      if(!body.visible||split<.002||!shift.lengthSq()){
        guide.style.visibility='hidden'
        continue
      }
      guide.style.visibility='visible'
      body.getWorldPosition(pt).project(camera)
      flange.getWorldPosition(origin).project(camera)
      guide.setAttribute('x1',String(width*(1+origin.x)/2))
      guide.setAttribute('y1',String(height*(1-origin.y)/2))
      guide.setAttribute('x2',String(width*(1+pt.x)/2))
      guide.setAttribute('y2',String(height*(1-pt.y)/2))
    }
    force=false
  }
  const resize=new ResizeObserver(invalidate)
  resize.observe(root)
  const pointer=new T.Vector2()
  const ray=new T.Raycaster()
  const down=(ev:PointerEvent)=>pointer.set(ev.clientX,ev.clientY)
  const up=(ev:PointerEvent)=>{
    if(ev.button!==0||!width||Math.hypot(pointer.x-ev.clientX,pointer.y-ev.clientY)>5)return
    const rect=canvas.getBoundingClientRect()
    ray.setFromCamera(new T.Vector2((ev.clientX-rect.left)/width*2-1,1-(ev.clientY-rect.top)/height*2),camera)
    const hit=ray.intersectObjects(arm.parts,false).find(x=>x.object.visible)
    if(hit)select(hit.object.userData.drive??Math.max(0,arm.parts.indexOf(hit.object as T.Mesh)-1))
  }
  canvas.addEventListener('pointerdown',down)
  canvas.addEventListener('pointerup',up)
  align.addEventListener('change',invalidate)
  document.addEventListener('visibilitychange',invalidate)
  canvas.addEventListener('webglcontextrestored',invalidate)
  return {
    mode:gl?'webgl':'cpu',
    set(s:State){
      if(!current||s.revision!==current.revision||s.direction!==current.direction||s.closeup!==current.closeup||
        (s.closeup&&s.selected!==current.selected)||s.mask!==current.mask) reset=true
      if(goal!==Number(s.explode)){
        goal=Number(s.explode);from=split
        changing=true;start=performance.now()
        if(!s.closeup)reset=true
      }
      current=s
      invalidate()
    },
    zoom(factor:number){
      interrupt()
      camera.zoom=T.MathUtils.clamp(camera.zoom*factor,.38,7.75)
      camera.updateProjectionMatrix()
      invalidate()
    },
    dispose(){
      alive=false
      resize.disconnect();cancelAnimationFrame(frame)
      align.removeEventListener('start',interrupt);align.removeEventListener('change',invalidate);align.dispose()
      document.removeEventListener('visibilitychange',invalidate)
      canvas.removeEventListener('webglcontextrestored',invalidate)
      canvas.removeEventListener('pointerdown',down);canvas.removeEventListener('pointerup',up)
      canvas.remove()
      arm.parts.forEach(p=>p.geometry.dispose());arm.materials.forEach(m=>m.dispose())
      renderer.dispose()
    }
  }
}
