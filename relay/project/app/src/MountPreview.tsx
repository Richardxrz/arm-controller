import {useLayoutEffect,useRef,useState} from 'react'
import * as T from 'three'
import {model} from './model.ts'
import {software} from './software.ts'
import {attachDisplay} from './toolMesh.ts'
import {mountingFace} from './geometry.ts'
import {attachment,interfaceId,mountChoices,verifiedPose,type Attachment} from './tool.ts'

// 单次离屏绘制，使用工作台相同的几何和安装变换。不会更新真实关节状态。
function prepare(canvas:HTMLCanvasElement){
  const arm=model()
  arm.materials.forEach((mat,i)=>mat.color.setHex([0x936f82,0x5b6273,0x996078,0x6c7280][i]))
  const attach=attachDisplay(arm,false)
  arm.pose([0,0,0,0,0,0])
  const camera=new T.OrthographicCamera(-245,245,150,-150,1,3500)
  const shown=arm.parts.filter(p=>p.userData.attachment||p.name.startsWith('J4')||p.name.startsWith('J5')||p.name==='J3'||p.userData.drive===3)
  const renderer=software(canvas,camera,{...arm,parts:shown})
  renderer.resize(720,440)
  const origin=arm.pivots[5].getWorldPosition(new T.Vector3())
  function draw(t:Attachment,mode:number){
    const photograph=mode===2,above=mode===1
    for(const p of shown)p.visible=Boolean(p.userData.attachment)||!photograph
    const face=photograph?{...attachment(true),yaw:0}:t
    attach(face)
    const center=origin.clone().add(new T.Vector3(0,mountingFace[2],-mountingFace[1]))
    const extent=photograph?70:above?130:127
    if(!photograph){
      center.add(new T.Vector3(t.shift[0],t.shift[2],-t.shift[1]).multiplyScalar(.5))
      center.y-=above?0:9
    }
    camera.up.set(0,1,0)
    if(photograph)camera.up.set(1,0,0)
    if(above)camera.up.set(0,0,-1)
    camera.position.copy(center).add(photograph||above?new T.Vector3(0,1400,0):new T.Vector3(420,360,1180))
    camera.zoom=150/(extent+(photograph?0:Math.hypot(...t.shift)*.5))
    camera.lookAt(center)
    camera.updateProjectionMatrix()
    renderer.draw(false,false)
  }
  return {draw,dispose:()=>{
    renderer.dispose()
    arm.parts.forEach(p=>p.geometry.dispose())
    arm.materials.forEach(m=>m.dispose())
  }}
}

export function MountPreview({t,change}:{t:Attachment;change:(v:Partial<Attachment>)=>void}){
  const [mode,set]=useState(0)
  const canvas=useRef<HTMLCanvasElement>(null)
  const display=useRef<ReturnType<typeof prepare>|null>(null)
  useLayoutEffect(()=>{
    const scene=prepare(canvas.current!)
    display.current=scene
    return ()=>{scene.dispose();display.current=null}
  },[])
  useLayoutEffect(()=>{
    const f=requestAnimationFrame(()=>display.current?.draw(t,mode))
    return ()=>cancelAnimationFrame(f)
  },[mode,t.yaw,...t.shift])
  return <div className="load-layout mount-layout">
    <div className="mount-visual">
      <canvas width="720" height="440" ref={canvas} aria-label="静态装配预览" data-yaw={t.yaw}/>
      <nav aria-label="装配观察方向">
        {['轴侧','俯视','对照照片'].map((v,k)=><button key={v} onClick={()=>set(k)} aria-pressed={mode===k}>{v}</button>)}
      </nav>
    </div>
    <section className="load-sheet">
      <h3>上方打印接口 · 实例 {interfaceId}</h3>
      <p>两轮上方的对接锁紧母与 J5 端盘同轴。{mode===2?'这里单独显示顶部开口，按实物照片方向观察。':'预览使用六轴零位，顶部扭矩按当前快照计算。'}</p>
      <div className="load-chips mount-choices" role="group" aria-label="选择组件朝向">
        {mountChoices.map(c=><button key={c.yaw} aria-pressed={t.yaw===c.yaw} onClick={()=>{
          change({yaw:c.yaw,shift:[0,0,0]});if(mode===2)set(0)
        }}>{c.name} {c.yaw}°</button>)}
      </div>
      <p>{verifiedPose(t)?'预设方向已检查接口网格，实物角度待确认。':'当前使用自定义位置，接口可能重叠或悬空。'}切换预设会复原平移。点击「应用参数」同步到工作台。</p>
    </section>
  </div>
}
