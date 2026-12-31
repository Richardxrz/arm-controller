import * as T from 'three'
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js'
import {useGPU} from './studio.ts'
import {displayPerf} from './displayPerf.ts'
import {frameRate,MotionBudget,RenderPacer,renderRatio} from './renderPacing.ts'
import {finishes,sheetOpacity} from './finish.ts'
import {bounds,model} from './model.ts'
import {expandFrame,orbitPath,progress} from './orbit.ts'
import {bindGestures} from './gestures.ts'
import {oblique,projection} from './framing.ts'
import {bus} from './engine.ts'
import {home} from './signal.ts'
import {JointCue} from './inspector.ts'
import {showCoords,VisualPass,type VisualMode} from './visualMode.ts'
import {attachDisplay} from './toolMesh.ts'
import {software} from './software.ts'

export type CameraView='斜视'|'正视'|'侧视'|'俯视'
export type CameraState={
  position:T.Vector3;target:T.Vector3;extent:T.Vector3;zoom:number;adaptive:boolean
}
export type StageParams={
  cameraChanged?:()=>void; visual?:()=>VisualMode;
  saved:CameraState|null;
  payload:SVGSVGElement; showPayload:()=>boolean;
  root:HTMLDivElement; overlay:HTMLElement; gizmo:SVGSVGElement; position:HTMLDivElement;
  pose:(now:number)=>number[]; live:()=>boolean; selected:()=>number; activity?:()=>number; onPick:(i:number)=>void; onCenter:()=>void
}
const cameraDirections:Record<CameraView,number[]>={
  斜视:oblique,正视:[0,.045,1],侧视:[1,.08,.001],俯视:[0,1,.0001]
}

// Keep one renderer across the mutually exclusive workbench and playback views.
// A short stay in Devices need not rebuild the PMREM, buffers and shader programs.
function prepare(root:HTMLDivElement){
  const canvas=document.createElement('canvas')
  canvas.setAttribute('aria-label','可交互的六轴机械臂')
  root.appendChild(canvas)
  const scene=new T.Scene(),arm=model()
  scene.add(arm.frame)
  const camera=new T.OrthographicCamera(-300,300,240,-240,1,5000)
  const context=canvas.getContext('webgl2',{alpha:true,antialias:false,depth:false,powerPreference:'high-performance'})
  // 软件光栅器需要提前展开所有索引，WebGL 则按需生成外壳。
  if(context&&bus.finish!=='樱铠')arm.reserveShell()
  else arm.ensureShell()
  const syncTool=attachDisplay(arm,!context)
  syncTool(bus.loadStudy.settings.tool)
  const engine=context?useGPU(canvas,context,scene,camera):software(canvas,camera,arm)
  return {canvas,arm,camera,context,engine,syncTool}
}

let unused:ReturnType<typeof prepare>|null=null
let expiry=0
function release(){
  clearTimeout(expiry)
  if(!unused)return
  const {arm,engine}=unused
  unused=null
  arm.parts.forEach(p=>p.geometry.dispose())
  arm.materials.forEach(m=>m.dispose())
  engine.dispose()
}
window.addEventListener('pagehide',release)
export function createViewer(params:StageParams){
  const {root,gizmo,overlay}=params
  clearTimeout(expiry)
  if(unused?.context?.isContextLost())release()
  const stage=unused??prepare(root)
  unused=null
  const {canvas,camera,context,engine,arm}=stage
  if(canvas.parentElement!==root)root.appendChild(canvas)
  const path=context?'webgl':'cpu'
  root.dataset.mode=path
  const reports=params.live()
  const cue=reports&&context?new JointCue():null
  const pass=reports?new VisualPass():null
  let lastVisual:VisualMode='realistic'
  let lastInput=-1
  const pacer=new RenderPacer(),budget=new MotionBudget()
  let onScreen=true,lost=false,blurred=!document.hasFocus(),modal=false,checkAfter=0
  let paused:boolean|undefined
  const covered=()=>blurred||modal
  const blocked=()=>lost||!onScreen||document.hidden
  const syncPause=()=>{
    const next=blocked()||covered()
    if(reports&&paused!==next){paused=next;displayPerf.pause(next)}
  }
  const controls=new OrbitControls(camera,canvas)
  controls.enableDamping=true;controls.dampingFactor=.17
  controls.minZoom=.33;controls.maxZoom=5.5;controls.panSpeed=.86
  controls.maxPolarAngle=Math.PI/2+.12;controls.rotateSpeed=.71
  controls.zoomSpeed=.8
  let w=0,h=0,size=new T.Vector3(),req=0,alive=true
  let resizePending=true,ratio=0,light=false,drew=false,sceneDirty=true
  let grid:boolean|undefined,dark:boolean|undefined
  let force=true,cameraChanged=true
  let adaptive=params.saved?.adaptive??true,dragging=false
  let scale=0,rulerRoom=104,topTools=false
  const toolbar=root.parentElement?.querySelector<HTMLElement>('.scene-head .tools')
  const layout=()=>{
    const top=(toolbar?.parentElement?.offsetTop??0)<h/2
    const room=top?104:Math.max(0,(w-(toolbar?.offsetWidth??370))/2-105)
    if(top!==topTools||room!==rulerRoom)scale=0
    topTools=top;rulerRoom=room
  }
  const schedule=()=>{if(alive&&!req&&!blocked())req=requestAnimationFrame(tick)}
  const invalidate=()=>{force=true;schedule()}
  const wake=()=>{
    if(!alive)return
    syncPause()
    pacer.reset()
    if(blocked()){cancelAnimationFrame(req);req=0;return}
    invalidate()
  }
  const checkModal=()=>{
    const next=!!document.querySelector('dialog[open]:not(.gesture-panel)')
    checkAfter=performance.now()+150
    if(next!==modal){modal=next;wake()}
  }
  const focus=()=>{blurred=false;checkModal();wake()}
  const blur=()=>{blurred=true;wake()}
  const visibility=()=>{checkModal();wake()}
  const contextLost=()=>{lost=true;wake()}
  const restored=()=>{lost=false;sceneDirty=resizePending=true;wake()}
  const modeChanged=()=>{budget.reset();wake()}
  // 数据到达再唤醒静止的工作台，并给 50 ms 的显示插值留出收尾时间。
  let interpolateUntil=0
  const sample=()=>{
    if(!alive||blocked()||bus.manual.every(v=>v!==null))return
    interpolateUntil=performance.now()+85
    schedule()
  }
  const changed=()=>{if(dragging)adaptive=false;cameraChanged=true;schedule()}
  controls.addEventListener('change',changed)
  const frame=(measure=true)=>{
    if(measure||!w||!h){
      const width=root.clientWidth,heightPx=root.clientHeight
      if(width<2||heightPx<2)return
      if(w!==width||h!==heightPx){
        w=width;h=heightPx;scale=0;layout()
        resizePending=true
      }
    }
    const aspect=w/h
    projection(camera,aspect,size,h,topTools)
    controls.update()
    changed()
  }
  const scaleBar=()=>{
    const height=camera.top-camera.bottom
    if(scale===h*camera.zoom/height)return
    scale=h*camera.zoom/height
    const gauge=root.parentElement?.querySelector<HTMLElement>('.measure')
    if(gauge){
      gauge.style.visibility=rulerRoom<42?'hidden':''
      const unit=h*camera.zoom/height
      const mm=[1,2,5,10,20,50,100,200,500,1000].filter(n=>n*unit<=Math.min(104,w*.2,rulerRoom)).at(-1)??1
      gauge.style.width=String(unit*mm)+'px'
      gauge.querySelector('span')!.textContent=mm+' mm'
    }
  }
  type Tween={path:ReturnType<typeof orbitPath>,clock:ReturnType<typeof progress>,center:T.Vector3,target:T.Vector3,
    fromSize:T.Vector3,toSize:T.Vector3,startZoom:number,finalZoom:number,zoomClock?:ReturnType<typeof progress>}
  let transition:Tween|null=null
  const stopMove=()=>{if(transition)adaptive=false;transition=null}
  let pendingDamping=false
  const dragStart=()=>{dragging=pendingDamping=true;stopMove()}
  const dragEnd=()=>{dragging=false;params.cameraChanged?.()}
  // Discard any remaining drag momentum before a preset or direct manipulation.
  // Do not let a previous orbit continue underneath the user's next gesture.
  const steady=()=>{
    // 同一次滚动序列只需清理一次先前拖拽的惯性。
    if(!pendingDamping&&!dragging){camera.updateMatrixWorld();return}
    pendingDamping=false
    const held=camera.position.clone(),pivot=controls.target.clone()
    controls.enableDamping=false;controls.update()
    controls.target.copy(pivot);camera.position.copy(held);controls.update()
    controls.enableDamping=!bus.reduced
    camera.updateMatrixWorld()
  }
  controls.addEventListener('start',dragStart)
  controls.addEventListener('end',dragEnd)
  const moveTo=(destination:T.Vector3,direction:T.Vector3,extent:T.Vector3,zoom:number,duration:number)=>{
    params.cameraChanged?.()
    const from=camera.position.clone().sub(controls.target).normalize()
    const center=controls.target.clone()
    if(bus.reduced||!duration){
      transition=null
      controls.target.copy(destination)
      camera.position.copy(destination).addScaledVector(direction,1300)
      camera.zoom=zoom;size=extent;frame()
    }else{
      const path=orbitPath(from,direction)
      transition={path,clock:progress(duration<0?path.span:duration),center,target:destination,
        fromSize:size.clone(),toSize:extent,startZoom:camera.zoom,finalZoom:zoom}
    }
    invalidate()
  }
  const advance=(now:number)=>{
    const m=transition!
    const k=m.clock(now,bus.reduced)
    const dir=m.path.at(k)
    controls.target.lerpVectors(m.center,m.target,k)
    camera.position.copy(controls.target).addScaledVector(dir,1300)
    const z=m.zoomClock?m.zoomClock(now,bus.reduced):k
    camera.zoom=T.MathUtils.lerp(m.startZoom,m.finalZoom,z)
    size.lerpVectors(m.fromSize,m.toSize,k)
    if(k>=1&&z>=1)transition=null
    frame(false)
  }
  let lastMask=-1,finish='',skin=''
  const surface=()=>{
    if(finish===bus.finish)return
    const f=finishes[bus.finish]
    arm.materials.forEach((m,k)=>{
      if(k>=4)return
      m.opacity=sheetOpacity(bus.finish,k)
      const glass=m.opacity<1
      if(m.transparent!==glass){
        m.transparent=glass
        m.depthWrite=!glass
        m.needsUpdate=true
      }
      m.color.setHex(f.color[k]);m.metalness=f.metal[k];m.roughness=f.rough[k]
    })
    finish=bus.finish
  }
  const fixedBoxes=new Map<CameraView,T.Box3>()
  let lastStudy:typeof bus.loadStudy|undefined
  const layers=()=>{
    if(lastMask===bus.hiddenMotors&&skin===bus.finish&&lastStudy===bus.loadStudy)return
    lastStudy=bus.loadStudy
    sceneDirty=true
    fixedBoxes.clear()
    stage.syncTool(lastStudy.settings.tool)
    root.dataset.payload=lastStudy.settings.tool.enabled?'step':'manual'
    root.dataset.grams=String(lastStudy.rig.tool.grams)
    lastMask=bus.hiddenMotors
    skin=bus.finish
    const cosmetic=skin==='樱铠'
    if(cosmetic)arm.ensureShell()
    for(const part of arm.parts){
      const {drive,shell}=part.userData
      if(part.userData.attachment)continue
      if(shell!==undefined)part.visible=cosmetic
      else if(drive!==undefined)part.visible=!(lastMask&(1<<drive))&&(!cosmetic||drive===4)
      else part.visible=!cosmetic||['J3','J4','J5'].includes(part.name)
    }
  }
  const view=(mode:CameraView,useCurrent=false,animate=true)=>{
    const direction=new T.Vector3().fromArray(cameraDirections[mode]).normalize()
    steady()
    adaptive=true
    const aim=camera.clone()
    aim.position.copy(direction).multiplyScalar(1300)
    aim.lookAt(0,0,0);aim.updateMatrixWorld()
    layers()
    // 固定姿态的精确投影按视角缓存，显隐、换肤及附件变化会清空缓存。
    let fixed: T.Box3|undefined
    if(!useCurrent){
      fixed=fixedBoxes.get(mode)
      if(!fixed){
        arm.pose(home)
        fixed=bounds(arm,aim)
        arm.pose([0,0,0,0,0,0])
        fixed.union(bounds(arm,aim))
        fixedBoxes.set(mode,fixed)
      }
    }
    arm.pose(params.pose(performance.now()))
    const box=bounds(arm,aim)
    if(fixed)box.union(fixed)
    const center=box.getCenter(new T.Vector3()).applyMatrix4(aim.matrixWorld)
    moveTo(center,direction,box.getSize(new T.Vector3()),1,animate?-1:0)
  }
  // Project the eight cached corners of each part instead of scanning the
  // complete mesh on every pose change. Manual navigation always takes priority.
  const visible=new T.Box3(),partBox=new T.Box3(),local=new T.Matrix4()
  const keepInFrame=()=>{
    if(!adaptive||dragging||transition||camera.zoom!==1)return
    visible.makeEmpty()
    camera.updateMatrixWorld()
    for(const part of arm.parts)if(part.visible){
      if(!part.geometry.boundingBox)part.geometry.computeBoundingBox()
      local.multiplyMatrices(camera.matrixWorldInverse,part.matrixWorld)
      visible.union(partBox.copy(part.geometry.boundingBox!).applyMatrix4(local))
    }
    const fit=expandFrame(camera,size,visible,topTools)
    if(!fit)return
    moveTo(controls.target.clone().add(fit.offset),
      camera.position.clone().sub(controls.target).normalize(),fit.size,1,220)
  }
  const point=new T.Vector3(),quat=new T.Quaternion()
  const unit=[new T.Vector3(1,0,0),new T.Vector3(0,0,-1),new T.Vector3(0,1,0)]
  const axes=Array.from(gizmo.children)
  const labels=params.position.querySelectorAll('b')
  const mark=params.payload
  const leader=mark.querySelectorAll('line'),anchor=mark.querySelector('g')!
  const radius=anchor.querySelector('circle')!,caption=anchor.querySelector('g')!
  const drawMass=()=>{
    const {grams:payload,centre,radius:mm}=bus.loadStudy.rig.tool
    if(!params.showPayload()||!payload||!bus.prefs.marks){
      if(mark.style.display!=='none')mark.style.display='none'
      return
    }
    mark.style.display='block'
    arm.pivots[5].getWorldPosition(point).project(camera)
    const x0=(point.x*.5+.5)*w, y0=(.5-point.y*.5)*h
    arm.pivots[5].localToWorld(point.fromArray(centre)).project(camera)
    const x=(point.x*.5+.5)*w, y=(.5-point.y*.5)*h
    for(const line of leader){
      line.setAttribute('x1',String(x0));line.setAttribute('y1',String(y0))
      line.setAttribute('x2',String(x));line.setAttribute('y2',String(y))
    }
    anchor.setAttribute('transform','translate('+x+','+y+')')
    const r=mm*h*camera.zoom/(camera.top-camera.bottom)
    radius.setAttribute('r',String(r))
    const dx=x>w-122?-69:69
    const dy=y>h-90?-22:22
    caption.setAttribute('transform','translate('+dx+','+dy+')')
  }
  let lastPosition=-100
  let prevPose:number[]=[]
  function tick(now:number){
    req=0
    if(!alive||blocked())return
    if(now>=checkAfter)checkModal()
    if(w===0||h===0)frame()
    if(w===0||h===0)return
    const dim=covered()
    const interactive=!!transition||dragging||cameraChanged
    if(!pacer.ready(now,frameRate(path,interactive,dim))){schedule();return}
    if(reports&&now<interpolateUntil)schedule()
    const started=performance.now()
    controls.enableDamping=!bus.reduced
    if(transition){advance(now);if(transition)schedule()}
    else controls.update()
    const pose=params.pose(now)
    const moved=pose.some((v,i)=>v!==prevPose[i])
    const low=budget.light(now,displayPerf.mode,path,drew&&(cameraChanged||moved),dim)
    if(low)schedule() // 静止后仍需一次完整清晰度绘制，包括暂停回放的视口。
    const input=reports?(params.activity?.()??-1):-1
    const inputChanged=input!==lastInput
    const visual=reports?(params.visual?.()??'realistic'):'realistic'
    const visualChanged=visual!==lastVisual
    if(!force&&!inputChanged&&!visualChanged&&!cameraChanged&&!moved&&low===light){
      if(reports&&!req)displayPerf.idle()
      return
    }
    if(moved||force)arm.pose(pose)
    prevPose=pose
    layers()
    surface()
    if(moved||sceneDirty||cameraChanged)keepInFrame()
    const shadowChanged=sceneDirty||moved||visualChanged
    const nextRatio=renderRatio(path,w,h,window.devicePixelRatio,low)
    const resizeNeeded=resizePending||ratio!==nextRatio
    if(inputChanged||shadowChanged||cameraChanged||resizeNeeded||grid!==bus.prefs.grid||dark!==bus.prefs.dark){
      if(resizeNeeded){
        engine.resize(w,h,nextRatio)
        ratio=nextRatio;resizePending=false
      }
      if('ready' in engine&&!engine.ready(now)){
        if(!root.dataset.preparing)root.dataset.preparing='yes'
        force=true;schedule();return
      }
      if(root.dataset.preparing)delete root.dataset.preparing
      light=low
      const refresh=visualChanged||sceneDirty||dark!==bus.prefs.dark
      grid=bus.prefs.grid;dark=bus.prefs.dark
      const base=skin==='樱铠'||!(lastMask&1)
      if(pass&&refresh&&(visualChanged||visual!=='realistic')){
        pass.prepare(arm.parts,arm.materials,visual,dark,skin==='樱铠',lastMask)
      }
      const paint=(materials=arm.materials)=>{
        if(cue&&(inputChanged||refresh))cue.select(arm.parts,input,bus.prefs.dark)
        if(cue&&input>=0)cue.draw(()=>engine.draw(grid!,base,shadowChanged,visual))
        else engine.draw(grid!,base,shadowChanged,visual,input,dark,materials)
      }
      // Keep inspection materials local to this draw, including nested key cues.
      if(pass&&visual!=='realistic')pass.draw(paint)
      else paint()
      lastInput=input;lastVisual=visual
      sceneDirty=false;drew=true
      const elapsed=performance.now()-started
      budget.submitted(now,elapsed,dim)
      if(reports)displayPerf.frame(now,elapsed,canvas.width/w,path,light)
    }
    if(showCoords(visual,bus.prefs.coords) && (force||bus.manual.every(v=>v!==null)||now-lastPosition>126||lastPosition<0)){
      // J5 origin in the URDF base frame, in millimetres, not a calibrated TCP.
      arm.pivots[5].getWorldPosition(point)
      const values=[point.x,-point.z,point.y]
      labels.forEach((label,i)=>{const text=values[i].toFixed(1);if(label.firstChild?.nodeValue!==text)label.textContent=text})
      lastPosition=now
    }
    drawMass()
    const active=params.selected()
    const hidden=!bus.prefs.marks||active<0
    if(overlay.hidden!==hidden)overlay.hidden=hidden
    if(!overlay.hidden){
      arm.pivots[active].getWorldPosition(point).project(camera)
      const x=(point.x*.5+.5)*w, y=(.5-point.y*.5)*h
      overlay.style.transform='translate('+x+'px,'+y+'px)'
      overlay.classList.toggle('left',x>w-130)
      overlay.classList.toggle('down',y<114)
    }
    if(cameraChanged){
      scaleBar()
      quat.copy(camera.quaternion).invert()
      axes.forEach((g,i)=>{
        point.copy(unit[i]).applyQuaternion(quat)
        const x=point.x*22,y=-point.y*22
        g.children[0].setAttribute('x2',String(x));g.children[0].setAttribute('y2',String(y))
        g.children[1].setAttribute('transform','translate('+x+','+y+')')
      })
    }
    force=cameraChanged=false
  }
  const visibilityObserver=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{
    if(!alive||!entries.length)return
    const visible=entries[entries.length-1].isIntersecting
    if(visible!==onScreen){onScreen=visible;wake()}
  })
  visibilityObserver?.observe(root)
  const unsubscribe=displayPerf.subscribe(modeChanged)
  const stopSamples=reports?bus.sampleSubscribe(sample):null
  const stopManual=reports?bus.liveSubscribe(schedule):null
  document.addEventListener('visibilitychange',visibility)
  document.addEventListener('focusin',checkModal,true)
  window.addEventListener('resize',invalidate)
  window.addEventListener('focus',focus)
  window.addEventListener('blur',blur)
  canvas.addEventListener('webglcontextlost',contextLost)
  canvas.addEventListener('webglcontextrestored',restored)
  checkModal();syncPause()
  if(params.saved){
    const s=params.saved
    controls.target.copy(s.target)
    camera.position.copy(s.position)
    camera.zoom=s.zoom;size.copy(s.extent)
    frame()
  }else view('斜视',false,false)
  const resize=new ResizeObserver(()=>{layout();frame()})
  resize.observe(root)
  if(toolbar)resize.observe(toolbar)
  const ray=new T.Raycaster()
  const screenPoint=(clientX?:number,clientY?:number)=>{
    const rect=canvas.getBoundingClientRect()
    const x=((clientX??(rect.left+rect.width/2))-rect.left)/Math.max(1,rect.width)
    const y=((clientY??(rect.top+rect.height/2))-rect.top)/Math.max(1,rect.height)
    return new T.Vector2(2*T.MathUtils.clamp(x,0,1)-1,1-2*T.MathUtils.clamp(y,0,1))
  }
  const hitAt=(x:number,y:number)=>{
    camera.updateMatrixWorld()
    ray.setFromCamera(screenPoint(x,y),camera)
    return ray.intersectObjects(arm.parts.filter(p=>p.visible),false)[0]?.object as T.Mesh|undefined
  }
  const shift=(offset:T.Vector3)=>{
    params.cameraChanged?.()
    camera.position.add(offset)
    controls.target.add(offset)
    controls.update()
    camera.updateMatrixWorld()
    changed()
  }
  const unbind=bindGestures(root,canvas,{
    mapped:()=>bus.connected('mouse')&&bus.routes.some(r=>r.source==='mouse.5'),
    interrupt:stopMove,
    select:(x,y)=>{
      const hit=hitAt(x,y)
      const index=hit?(hit.userData.attachment?5:hit.userData.drive??hit.userData.shell??Math.max(0,arm.parts.indexOf(hit)-1)):-1
      params.onPick(index>=0&&index<6?index:-1)
    },
    focus:(x,y)=>{
      const hit=hitAt(x,y)
      if(!hit){params.onCenter();return}
      adaptive=false;steady()
      const box=new T.Box3().setFromObject(hit)
      if(box.isEmpty())return
      const center=box.getCenter(new T.Vector3())
      const diameter=box.getSize(new T.Vector3()).length()
      const zoom=.62*Math.min(camera.right-camera.left,camera.top-camera.bottom)/Math.max(1,diameter)
      const dir=camera.position.clone().sub(controls.target).normalize()
      moveTo(center,dir,size.clone(),T.MathUtils.clamp(zoom,1,controls.maxZoom),330)
    },
    pan:(dx,dy)=>{
      adaptive=false;stopMove();steady()
      const rect=canvas.getBoundingClientRect()
      // Match native scroll direction and translate exactly in CSS pixels at any zoom.
      shift(new T.Vector3(dx*(camera.right-camera.left)/Math.max(1,rect.width),
        -dy*(camera.top-camera.bottom)/Math.max(1,rect.height),0)
        .multiplyScalar(1/camera.zoom).applyQuaternion(camera.quaternion))
    },
    zoomAt:(ratio,turn,x,y)=>{
      adaptive=false;stopMove();steady()
      const ndc=screenPoint(x,y)
      // Anchor the point under the user's fingers on the camera target plane.
      const depth=controls.target.clone().project(camera).z
      const point=new T.Vector3(ndc.x,ndc.y,depth)
      const before=point.clone().unproject(camera)
      camera.zoom=T.MathUtils.clamp(camera.zoom*ratio,controls.minZoom,controls.maxZoom)
      camera.updateProjectionMatrix()
      if(turn){
        const dir=camera.position.clone().sub(controls.target)
        dir.applyAxisAngle(camera.up,-turn)
        camera.position.copy(controls.target).add(dir)
        controls.update();camera.updateMatrixWorld()
      }
      shift(before.sub(point.unproject(camera)))
    }
  })
  return {
    view,invalidate,
    snapshot:():CameraState=>{
      // Each workspace owns its viewpoint, even though they share a renderer.
      // A preset chosen just before navigating resolves to its destination.
      if(transition)return {adaptive,position:transition.target.clone().addScaledVector(transition.path.at(1),1300),
        target:transition.target.clone(),zoom:transition.finalZoom,extent:transition.toSize.clone()}
      return {adaptive,position:camera.position.clone(),target:controls.target.clone(),zoom:camera.zoom,extent:size.clone()}
    },
    zoom:(k:number)=>{
      params.cameraChanged?.()
      adaptive=false
      // A button zoom takes over the visible scale while a preset finishes its orbit.
      // Additional clicks accumulate against the button target only.
      const m=transition
      const next=T.MathUtils.clamp((m?.zoomClock?m.finalZoom:camera.zoom)*k,.33,5.5)
      if(!m){
        const dir=camera.position.clone().sub(controls.target).normalize()
        moveTo(controls.target.clone(),dir,size.clone(),next,196)
      }
      if(transition){
        transition.startZoom=camera.zoom
        transition.finalZoom=next
        transition.zoomClock=progress(196)
        invalidate()
      }
    },
    dispose:()=>{
      alive=false;cancelAnimationFrame(req)
      cue?.dispose();pass?.dispose()
      resize.disconnect()
      controls.removeEventListener('start',dragStart)
      controls.removeEventListener('end',dragEnd)
      controls.removeEventListener('change',changed);controls.dispose()
      unbind()
      visibilityObserver?.disconnect()
      stopSamples?.();stopManual?.()
      unsubscribe()
      canvas.removeEventListener('webglcontextlost',contextLost)
      canvas.removeEventListener('webglcontextrestored',restored)
      document.removeEventListener('visibilitychange',visibility)
      document.removeEventListener('focusin',checkModal,true)
      window.removeEventListener('resize',invalidate)
      window.removeEventListener('focus',focus)
      window.removeEventListener('blur',blur)
      if(reports)displayPerf.pause(true)
      delete root.dataset.preparing
      canvas.remove()
      release();unused=stage
      expiry=window.setTimeout(release,30000)
    }
  }
}
