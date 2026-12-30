import * as T from 'three'
import {bounds,type Arm} from './model.ts'
import {home} from './signal.ts'
export const oblique=[.325,.475,1]
export function projection(camera:T.OrthographicCamera,aspect:number,size:T.Vector3,pixels=540,topTools=false){
  const scale=topTools?.70:Math.min(.774,Math.max(.65,.916-75/pixels))
  const center=topTools?.542:.479
  const h=Math.max(size.y/scale,size.x/Math.max(.01,aspect*.705),220)
  camera.left=-h*aspect/2;camera.right=-camera.left
  camera.top=h*center;camera.bottom=-h*(1-center)
  camera.updateProjectionMatrix()
}
export function fitDefault(rig:Arm,camera:T.OrthographicCamera,aspect:number){
  const dir=new T.Vector3().fromArray(oblique).normalize()
  camera.position.copy(dir).multiplyScalar(1300);camera.lookAt(0,0,0);camera.updateMatrixWorld()
  rig.pose(home)
  const box=bounds(rig,camera),s=box.getSize(new T.Vector3()),c=box.getCenter(new T.Vector3()).applyMatrix4(camera.matrixWorld)
  camera.position.copy(c).addScaledVector(dir,1300);camera.lookAt(c)
  projection(camera,aspect,s)
  camera.updateMatrixWorld()
}
