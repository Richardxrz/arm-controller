import {applyRotation as rot,kinematics} from './geometry.ts'
import {bodies,type Settings} from './loadRig.ts'
import type {Frame} from './signal.ts'
import type {LoadRow} from './loads.ts'
import {expandTensor,stepProperties} from './tool.ts'
import {imEquivalent} from './motors.ts'
import {partData} from './partData.ts'

const add=(a:number[],b:number[])=>a.map((v,i)=>v+b[i])
const sub=(a:number[],b:number[])=>a.map((v,i)=>v-b[i])
const mul=(v:number[],s:number)=>v.map(n=>n*s)
const dot=(a:number[],b:number[])=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const cross=(a:number[],b:number[])=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const zero=()=>[0,0,0]
const g=9.80665
const force=[0,0,g]
const names=[...partData.map(group=>group.name),'J0 定子','J1 定子','J3 定子','J4 定子','J5 定子','末端外载']

// 单帧按原始零件直接投影，与 C++ 按连杆聚合的逆动力学独立核对。
export function breakdown(s:Settings,frame:Frame,row:LoadRow,axis:number){
  const kin=kinematics(frame.v)
  const scale=axis===5?s.ratio:1
  const joint=kin[axis],unit=joint.axis
  const moment=(r:number[],f:number[])=>dot(unit,cross(r,f))/scale
  let w=zero(),alpha=zero(),acc=zero(),prev=zero()
  const segments=kin.map(({p,r,axis:u},j)=>{
    const origin=mul(p,.001),d=sub(origin,prev)
    prev=origin
    acc=add(acc,add(cross(alpha,d),cross(w,cross(w,d))))
    const inv=row.mode===1?1/(j===5?s.ratio:1):0
    const spin=mul(u,row.speed[j]*inv)
    alpha=add(alpha,add(mul(u,row.acc[j]*inv),cross(w,spin)))
    w=add(w,spin)
    const inverse=r.map((v,i)=>v.map((_,k)=>r[k][i]))
    return {origin,r,w,alpha,acc,inverse}
  })
  function project({kg,link,pos,tensor}:ReturnType<typeof bodies>[number],id:number,name:string){
    const {origin,w,alpha,r,acc,inverse}=segments[link]
    const c=rot(r,pos)
    const delta=sub(add(origin,c),segments[axis].origin)
    const I=expandTensor(tensor)
    const inertia=(v:number[])=>rot(r,rot(I,rot(inverse,v)))
    const a=add(acc,add(cross(alpha,c),cross(w,cross(w,c))))
    const hold=moment(delta,mul(force,kg))
    const linear=moment(delta,mul(a,kg))
    const angular=dot(unit,inertia(alpha))/scale
    const gyro=dot(unit,cross(w,inertia(w)))/scale
    return {id,name,link,kg,lever:kg?hold*scale*1000/(kg*g):0,hold,linear,angular,gyro,total:hold+linear+angular+gyro}
  }
  const parts=bodies(s).flatMap((b,id)=>b.link<axis||!b.kg?[]:[project(b,id,names[id])])
  const x=s.tool.enabled?stepProperties(s):null
  const groups=x?x.rows.map((group,id)=>{
    const total={id,name:group.group.name,link:5,kg:0,lever:0,hold:0,linear:0,angular:0,gyro:0,total:0}
    for(const part of group.items){
      const kg=part.grams*x.scale*.001
      const term=project({kg,link:5,pos:mul(part.xyz,.001),tensor:mul(part.unit,kg*1e-6)},id,total.name)
      for(const key of ['kg','hold','linear','angular','gyro','total'] as const)total[key]+=term[key]
    }
    if(total.kg)total.lever=total.hold*scale*1000/(total.kg*g)
    return total
  }):[]
  // 拆分后的平动和绕各自质心的转动会重新分配。用同一实例粒度显示，
  // 另保留合并刚体的答案来验证重力与总运动项均不变。
  let toolResidual=0
  if(x&&x.grams>0){
    const tool=parts.at(-1)!
    const sumGroup=(key:'hold'|'total'|'linear'|'angular'|'gyro')=>groups.reduce((v,g)=>v+g[key],0)
    toolResidual=Math.max(Math.abs(tool.hold-sumGroup('hold')),Math.abs(tool.total-sumGroup('total')))
    for(const key of ['linear','angular','gyro'] as const)tool[key]=sumGroup(key)
  }
  const sum=(key:'hold'|'linear'|'angular'|'gyro'|'kg')=>parts.reduce((a,b)=>a+b[key],0)
  const rotor=axis===2&&row.mode===1?imEquivalent[s.imMode]*row.acc[2]:0
  const hold=sum('hold'),linear=sum('linear'),angular=sum('angular'),gyro=sum('gyro')
  const total=hold+linear+angular+gyro+rotor
  return {parts,groups,toolResidual,kg:sum('kg'),hold,linear,angular,gyro,rotor,total,axis:unit,scale,residual:Math.abs(total-row.v[axis])}
}
