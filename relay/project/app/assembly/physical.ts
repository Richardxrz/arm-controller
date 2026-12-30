import {bracket,mounts,properties} from '../src/motors.ts'
import type {Frame} from '../src/signal.ts'

export const withShoulder=mounts.reduce<number>((a,m)=>a|(1<<m.joint),0)
export const standard=withShoulder & ~(1<<1)
type Triple=[number,number,number]
const rad=Math.PI/180

// With the preview URDF, the first axis is Z, the middle four are Y
// and the last is Z. Local Y rotations can be added before the base yaw.
// All calculations use SI units. The result excludes original links and payload.
export function evaluate(degrees:number[],mask:number,origins:number[][]){
  if(degrees.length!==6||degrees.some(x=>!Number.isFinite(x)||Math.abs(x)>90))throw Error('角度超出预览范围')
  if(!mask||(mask&~withShoulder))throw Error('电机组合无效')
  let psi=0,beta=0,kg=0
  const point:Triple=[0,0,0],center:Triple=[0,0,0]
  const terms:{mass:number;r:number[];axis:Triple;axial:number;transverse:number}[]=[]
  for(let i=0;i<6;i++){
    const c=Math.cos(psi),s=Math.sin(psi),u=Math.cos(beta),v=Math.sin(beta)
    // Station and orientation measured in the J3 frame before J4. Neither
    // rotation of the wrist is applied to the remote motor.
    if(i===4&&(mask&(1<<5))){
      const rotate=(q:readonly number[]):Triple=>{
        const along=u*q[0]+v*q[2]
        return [along*c-s*q[1],along*s+c*q[1],u*q[2]-v*q[0]]
      }
      const axis=rotate(bracket.direction)
      const r=rotate(bracket.center).map((w,j)=>point[j]+w*.001)
      const p=properties(mounts[4])
      kg+=p.kg
      for(let j=0;j<3;j++)center[j]+=r[j]*p.kg
      terms.push({mass:p.kg,r,axis,axial:p.axial,transverse:p.transverse})
    }
    const [x,y,z]=origins[i]
    const radial=u*x+v*z
    point[0]+=(radial*c-s*y)/1000
    point[1]+=(radial*s+c*y)/1000
    point[2]+=(u*z-v*x)/1000
    const drive=mounts.find(d=>d.joint===i)
    if(i!==5&&drive&&(mask&(1<<i))){
      const axis:Triple=drive.axis==='Y'?[-s,c,0]:[v*c,v*s,u]
      const r=point.map((w,j)=>w+axis[j]*drive.offset/1000)
      const p=properties(drive)
      kg+=p.kg
      for(let j=0;j<3;j++)center[j]+=r[j]*p.kg
      terms.push({mass:p.kg,r,axis,axial:p.axial,transverse:p.transverse})
    }
    if(i===0)psi=degrees[i]*rad
    else beta+=degrees[i]*rad
  }
  for(let j=0;j<3;j++)center[j]/=kg
  // Symmetric tensor in base coordinates at the aggregate centre of mass.
  const tensor=new Array<number>(6).fill(0)
  for(const {r,axis,mass,axial,transverse} of terms){
    const d=r.map((x,j)=>x-center[j])
    const r2=d[0]**2+d[1]**2+d[2]**2
    for(let j=0;j<6;j++){
      const a=[0,1,2,0,0,1][j],b=[0,1,2,1,2,2][j]
      tensor[j]+=(a===b?transverse+mass*r2:0)+(axial-transverse)*axis[a]*axis[b]-mass*d[a]*d[b]
    }
  }
  return {kg,center,tensor}
}
export const columns='time_s,drive_mass_kg,com_x_m,com_y_m,com_z_m,Ixx_kg_m2,Iyy_kg_m2,Izz_kg_m2,Ixy_kg_m2,Ixz_kg_m2,Iyz_kg_m2'
export function exportMass(frames:Frame[],mask:number,origins:number[][]){
  const rows=[columns]
  for(const frame of frames){
    const {kg,center,tensor}=evaluate(frame.v,mask,origins)
    rows.push([frame.t,kg,...center,...tensor].map(x=>Number(x.toPrecision(14))).join(','))
  }
  return rows.join('\r\n')+'\r\n'
}
