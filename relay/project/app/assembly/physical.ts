import {kinematics} from '../src/geometry.ts'
import {mounts,properties} from '../src/motors.ts'
import type {Frame} from '../src/signal.ts'

export const withShoulder=mounts.reduce<number>((a,m)=>a|(1<<m.joint),0)
export const standard=withShoulder & ~(1<<1)
type Triple=[number,number,number]


// All calculations use SI units. The result excludes original links and payload.
export function evaluate(degrees:number[],mask:number,origins:number[][]){
  if(degrees.length!==6||degrees.some(x=>!Number.isFinite(x)||Math.abs(x)>90))throw Error('角度超出预览范围')
  if(!mask||(mask&~withShoulder))throw Error('电机组合无效')
  let kg=0
  const center:Triple=[0,0,0]
  const terms:{mass:number;r:number[];axis:number[];axial:number;transverse:number}[]=[]
  const kin=kinematics(degrees,origins)
  for(const drive of mounts){
    if(!(mask&(1<<drive.joint)))continue
    const {p,axis}=kin[drive.joint]
    const r=p.map((v,j)=>(v+axis[j]*drive.offset)/1000)
    const {kg:mass,axial,transverse}=properties(drive)
    kg+=mass
    for(let j=0;j<3;j++)center[j]+=r[j]*mass
    terms.push({mass,r,axis,axial,transverse})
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
