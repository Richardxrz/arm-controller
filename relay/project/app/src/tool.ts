import {applyRotation,mountingFace,rotateFrames,turn} from './geometry.ts'
import {toolData} from './toolParts.ts'

export const groupList=toolData.groups
export const toolSignature=toolData.sha256
export const mountChoices=[{yaw:30,name:'前侧'},{yaw:-90,name:'侧向'},{yaw:150,name:'后侧'}] as const
export const interfaceId=toolData.interface
export const datum=toolData.datum
// STEP 顶部为 −Y，前端为 +Z。将上接口的外法线转到 J5 的 +Z，保持右手系。
const topFrame=[[0,0,1],[-1,0,0],[0,-1,0]]
export function toolPlacement(t:Attachment){
  const rotation=rotateFrames(turn([0,0,1],t.yaw*Math.PI/180),topFrame)
  const translate=mountingFace.map((v,i)=>v+t.shift[i])
  return {rotation,translate}
}
export const verifiedPose=(t:Attachment)=>t.shift.every(v=>v===0)&&mountChoices.some(c=>c.yaw===t.yaw)
export const toolMaterials={al:'铝合金',glass:'玻纤板',print:'打印件',steel:'钢',rubber:'弹性体',bare:'裸电机等效',reference:'厂家质量',bearing:'包胶轴承',mixed:'多材质',mixedElectronic:'复合件'} as const
export type Stock='al'|'glass'|'print'|'steel'|'rubber'
export const substitutions:Stock[]=['al','glass','print','steel','rubber']
export type Attachment={
  enabled:boolean; shift:number[]; yaw:number
  mass:Record<string,number>; stock:Record<string,Stock>
  weighed:number; rotorFraction:number
}
type Inputs={
  tool:Attachment;payload:number;centre:number[];radius:number
  glass:number;aluminium:number;polymer:number;fill:number;plate:number
}
export function attachment(enabled=false):Attachment{
  return {enabled,shift:[0,0,0],yaw:mountChoices[0].yaw,mass:{},stock:{},weighed:0,rotorFraction:35}
}
export function parseAttachment(x:unknown):Attachment{
  const o=x as Attachment
  const safe=(v:unknown,low:number,high:number)=>typeof v==='number'&&Number.isFinite(v)&&v>=low&&v<=high
  const plain=(obj:unknown)=>!!obj&&typeof obj==='object'&&!Array.isArray(obj)
  const invalid=()=>{throw Error('请检查末端组件的分组、质量和位姿')}
  if(!plain(o)||typeof o.enabled!=='boolean'||!Array.isArray(o.shift)||o.shift.length!==3||
    !o.shift.every(x=>safe(x,-500,500))||!safe(o.yaw,-180,180)||!safe(o.weighed,0,50000)||
    !safe(o.rotorFraction,0,100)||!plain(o.mass)||!plain(o.stock))invalid()
  for(const [key,g] of Object.entries(o.mass)){
    if(!groupList.some(x=>x.id===key)||!safe(g,0,20000))invalid()
  }
  for(const [key,mat] of Object.entries(o.stock)){
    if(!groupList.some(x=>x.id===key&&x.kind!=='reference')||!substitutions.includes(mat))invalid()
  }
  return {enabled:o.enabled,shift:[...o.shift],yaw:o.yaw,weighed:o.weighed,rotorFraction:o.rotorFraction,
      mass:{...o.mass},stock:{...o.stock}}
}
const pairs=[[0,0],[0,1],[0,2],[1,1],[1,2],[2,2]]
export function expandTensor(v:readonly number[]){
  return [[v[0],v[1],v[2]],[v[1],v[3],v[4]],[v[2],v[4],v[5]]]
}
const transpose=(m:number[][])=>m.map((r,i)=>r.map((_,j)=>m[j][i]))
const plus=(a:readonly number[],b:readonly number[])=>a.map((v,i)=>v+b[i])
const minus=(a:readonly number[],b:readonly number[])=>a.map((v,i)=>v-b[i])
function rotated(unit:readonly number[],rotation:number[][]){
  const world=rotateFrames(rotateFrames(rotation,expandTensor(unit)),transpose(rotation))
  return pairs.map(([a,b])=>world[a][b])
}
// 全部形心和张量按 STEP 装配实例计算。只将锁止状态的部件合并到腕部。
export function stepProperties(s:Inputs){
  const tool=s.tool
  const {rotation,translate}=toolPlacement(tool)
  const rho={al:s.aluminium,glass:s.glass,print:s.polymer*s.fill/100,steel:7.85,rubber:1.15}
  const rows=groupList.map(group=>{
    const id=group.id
    const kind=Object.hasOwn(tool.stock,id)?tool.stock[id]:group.kind
    const parts=toolData.parts.filter(p=>p.group===id)
    const density:number|undefined=Object.hasOwn(rho,kind)?rho[kind as Stock]:undefined
    const raw=parts.map(p=>{
      const isGlass=kind==='glass'&&id==='plates'
      const section=id==='plates'?(isGlass?s.plate:3):4
      const volume=p.cc*section/4
      // 两块平板的厚度沿 Y，中心面不变。导入时保留 4 mm 的惯量基准。
      const unit=p.I.map((v,i)=>v+((i===0||i===5)?(section**2-16)/12:0))
      const g=density==null?p.g:volume*density
      return {id:p.id,volume,g,xyz:plus(translate,applyRotation(rotation,minus(p.c,toolData.datum))),unit:rotated(unit,rotation)}
    })
    const predicted=raw.reduce((a,p)=>a+p.g,0)
    const grams=tool.mass[id]??predicted
    const items=raw.map(p=>({...p,grams:p.g*(grams/predicted)}))
    return {group,kind,density,predicted,grams,items,volume:raw.reduce((a,p)=>a+p.volume,0)}
  })
  const nominal=rows.reduce((a,r)=>a+r.grams,0)
  const scale=tool.weighed>0&&nominal>0?tool.weighed/nominal:1
  const grams=nominal*scale
  const entries=rows.flatMap(r=>r.items)
  const centre=grams?[0,1,2].map(i=>entries.reduce((a,p)=>a+p.grams*p.xyz[i],0)/nominal):[...translate]
  const tensor=pairs.map(([i,j],k)=>entries.reduce((a,p)=>{
    const d=minus(p.xyz,centre)
    const parallel=(i===j?d.reduce((t,v)=>t+v*v,0):0)-d[i]*d[j]
    return a+p.grams*scale*(p.unit[k]+parallel)*1e-9
  },0))
  // 裸电机 CAD 未拆转子。R=21 mm，按外侧 80%~100% 的圆环等效。
  // 此值是锁止整机惯量的子集，绝不再加一次，也不模拟内部运转。
  const motor=rows.find(r=>r.group.id==='motors')!
  const rotor=motor.items.map(p=>{
    const g=p.grams*scale
    const spin=g*tool.rotorFraction/100*1e-3*(.0168**2+.021**2)/2
    const body=g*1e-9*toolData.parts.find(k=>k.id===p.id)!.I[3]
    return {id:p.id,g,spin,body}
  })
  return {grams,centre,tensor,rows,scale,nominal,rotor,rotation,translate}
}
export function payloadOf(s:Inputs){
  if(s.tool.enabled){
    const {grams,centre,tensor}=stepProperties(s)
    return {grams,centre,tensor,radius:0}
  }
  const g=s.payload,I=.4*g*1e-3*(s.radius/1000)**2
  return {grams:g,centre:s.centre,tensor:[I,0,0,I,0,I],radius:s.radius}
}
export function withoutPayload<T extends Inputs>(s:T):T{
  return {...s,payload:0,tool:{...s.tool,enabled:false}}
}
