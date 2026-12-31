import * as T from 'three'
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js'
import {orbitPath,progress} from '../orbit.ts'
import {studio} from '../studio.ts'
import {bus} from '../engine.ts'
import type {LibraryModel} from './types.ts'

export function describe(model:LibraryModel){
  const box=new T.Box3().setFromObject(model.root,true)
  const size=box.getSize(new T.Vector3())
  const center=box.getCenter(new T.Vector3())
  let triangles=0
  model.root.traverse(o=>{
    if(o instanceof T.Mesh&&!o.userData.skeleton){
      const g=o.geometry
      triangles+=Math.floor((g.index?.count??g.attributes.position?.count??0)/3)
    }
  })
  return {size,center,triangles}
}

type Shot={cam:T.Vector3;target:T.Vector3;zoom:number}
const memory=new WeakMap<LibraryModel,Shot>()
const directions=[[.62,.52,1],[0,.001,1],[1,0,.001],[0,1,.0001]]
// WebKit limits simultaneous contexts. Recycle the library and Quick Look
// canvases during navigation instead of allocating a context per selected row.
// Release the idle backing stores after a short grace period.
const idle=new Map<T.WebGLRenderer,number>()
function acquire(){
  for(const [renderer,timer] of idle){
    window.clearTimeout(timer)
    idle.delete(renderer)
    if(!renderer.getContext().isContextLost())return renderer
    renderer.dispose()
  }
  const canvas=document.createElement('canvas')
  const gl=canvas.getContext('webgl2',{alpha:true,antialias:true})
  if(!gl)return null
  const renderer=new T.WebGLRenderer({canvas,context:gl,alpha:true,antialias:true})
  canvas.setAttribute('aria-label','可旋转的模型预览')
  renderer.toneMapping=T.NeutralToneMapping
  renderer.toneMappingExposure=.96
  return renderer
}
function release(renderer:T.WebGLRenderer){
  renderer.domElement.remove()
  renderer.renderLists.dispose()
  const discard=()=>{
    idle.delete(renderer)
    renderer.dispose()
    if(!renderer.getContext().isContextLost())renderer.forceContextLoss()
  }
  if(idle.size>=2||renderer.getContext().isContextLost())return discard()
  renderer.clear()
  idle.set(renderer,window.setTimeout(discard,45_000))
}

export function preview(el:HTMLDivElement,model:LibraryModel,info:ReturnType<typeof describe>,shared=false){
  const handle=acquire()
  if(!handle)return null
  const renderer=handle
  const canvas=renderer.domElement
  const scene=new T.Scene()
  const light=studio()
  scene.environment=light;scene.environmentIntensity=.79
  const key=new T.DirectionalLight(0xfff9f1,1.7)
  const rim=new T.DirectionalLight(0xf0f6ff,1.95)
  key.position.set(-2,5,3);rim.position.set(4,3,-4)
  scene.add(key,rim,new T.HemisphereLight(0xfff9fb,0xd7bfdb,.48))

  // Keep the original Z-up millimetre transforms untouched under a display-only parent.
  const aspectGroup=new T.Group(),shift=new T.Group()
  const scale=2/Math.max(info.size.x,info.size.y,info.size.z,1e-6)
  aspectGroup.rotation.x=-Math.PI/2
  aspectGroup.scale.setScalar(scale)
  shift.position.copy(info.center).negate()
  shift.add(model.root);aspectGroup.add(shift);scene.add(aspectGroup)
  const grid=new T.GridHelper(6,30,0xb48596,0xa68a9b)
  grid.position.y=-info.size.z*scale*.5-.003
  grid.material.transparent=true;grid.material.opacity=.32;grid.material.depthWrite=false
  scene.add(grid)
  const materials=new Set<T.MeshStandardMaterial|T.MeshBasicMaterial>()
  const geometries=new Set<T.BufferGeometry>()
  const resources=new Set<T.Material>()
  model.root.traverse(o=>{
    if(o instanceof T.Mesh||o instanceof T.Line||o instanceof T.Points){
      geometries.add(o.geometry)
      for(const m of Array.isArray(o.material)?o.material:[o.material]){
        resources.add(m)
        if(!o.userData.skeleton&&(m instanceof T.MeshStandardMaterial||m instanceof T.MeshBasicMaterial))materials.add(m)
      }
    }
  })
  const camera=new T.OrthographicCamera(-2,2,2,-2,.01,200)
  const prior=memory.get(model)
  camera.position.copy(prior?.cam??new T.Vector3(...directions[0]).normalize().multiplyScalar(30))
  const controls=new OrbitControls(camera,canvas)
  controls.minZoom=.02;controls.maxZoom=50
  controls.zoomSpeed=.86;controls.rotateSpeed=.73
  controls.screenSpacePanning=true
  if(prior){
    controls.target.copy(prior.target)
    camera.zoom=prior.zoom
  }
  controls.update()
  let frame=0,alive=true,w=0,h=0,first=!prior
  let move:((time:number)=>boolean)|null=null
  function invalidate(){
    if(!frame&&alive&&!document.hidden)frame=requestAnimationFrame(draw)
  }
  const interrupt=()=>{move=null}
  const fit=(index?:number,instant=false)=>{
    const target=controls.target.clone()
    const dir=camera.position.clone().sub(target).normalize()
    const end=index===undefined?dir:new T.Vector3(...directions[index]).normalize()
    const orientation=camera.clone()
    orientation.position.copy(end).multiplyScalar(30)
    orientation.lookAt(0,0,0)
    orientation.updateMatrixWorld()
    // Tight projected bounds also work for very thin parts at oblique angles.
    aspectGroup.updateMatrixWorld(true)
    const box=new T.Box3(),p=new T.Vector3(),m=new T.Matrix4()
    aspectGroup.traverseVisible(o=>{
      if(o instanceof T.Mesh||o instanceof T.Line||o instanceof T.Points){
        const position=o.geometry.attributes.position
        if(!position)return
        m.multiplyMatrices(orientation.matrixWorldInverse,o.matrixWorld)
        for(let i=0;i<position.count;i++)box.expandByPoint(p.fromBufferAttribute(position,i).applyMatrix4(m))
      }
    })
    if(box.isEmpty())return
    const size=box.getSize(new T.Vector3())
    const center=box.getCenter(new T.Vector3()).applyMatrix4(orientation.matrixWorld)
    const path=orbitPath(dir,end),clock=progress(index===undefined?340:path.span)
    const startZoom=camera.zoom
    const goal=T.MathUtils.clamp(Math.min((camera.right-camera.left)*.86/Math.max(size.x,.01),
      (camera.top-camera.bottom)*.81/Math.max(size.y,.01)),controls.minZoom,controls.maxZoom)
    move=(time:number)=>{
      const k=clock(time,instant||bus.reduced)
      controls.target.lerpVectors(target,center,k)
      camera.position.copy(controls.target).addScaledVector(path.at(k),30)
      camera.zoom=startZoom*Math.pow(goal/startZoom,k)
      camera.updateProjectionMatrix()
      controls.update()
      return k<1
    }
    invalidate()
  }
  function draw(time:number){
    frame=0
    if(!alive||document.hidden||!el.clientWidth||!el.clientHeight)return
    if(w!==el.clientWidth||h!==el.clientHeight){
      w=el.clientWidth;h=el.clientHeight
      renderer.setPixelRatio(Math.min(devicePixelRatio,1.65,Math.sqrt(2100000/(w*h))))
      renderer.setSize(w,h,false)
      camera.top=1.5*Math.max(1,h/w);camera.bottom=-camera.top
      camera.right=camera.top*w/h;camera.left=-camera.right
      camera.updateProjectionMatrix()
      if(first){first=false;fit(undefined,true)}
    }
    if(move){if(move(time))invalidate();else move=null}
    renderer.render(scene,camera)
  }
  const resize=new ResizeObserver(invalidate)
  resize.observe(el)
  controls.addEventListener('change',invalidate)
  controls.addEventListener('start',interrupt)
  document.addEventListener('visibilitychange',invalidate)
  const restore=()=>{light.needsUpdate=true;invalidate()}
  canvas.addEventListener('webglcontextrestored',restore)
  el.appendChild(canvas)
  invalidate()
  return {
    fit,invalidate,
    style:(lines:boolean,mesh:boolean)=>{
      grid.visible=lines
      if(!shared)for(const m of materials)m.wireframe=mesh
      invalidate()
    },
    dispose:()=>{
      if(!alive)return
      alive=false
      memory.set(model,{cam:camera.position.clone(),target:controls.target.clone(),zoom:camera.zoom})
      cancelAnimationFrame(frame);resize.disconnect()
      document.removeEventListener('visibilitychange',invalidate)
      canvas.removeEventListener('webglcontextrestored',restore)
      controls.removeEventListener('change',invalidate)
      controls.removeEventListener('start',interrupt);controls.dispose()
      model.root.removeFromParent()
      grid.geometry.dispose();grid.material.dispose()
      // Quick Look may borrow the active model’s materials and geometry.
      if(!shared){
        for(const g of geometries)g.dispose()
        for(const m of resources)m.dispose()
      }
      light.dispose();release(renderer)
    }
  }
}
