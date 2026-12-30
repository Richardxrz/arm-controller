import {catalogue,im6014,mounts,properties,type RotorMode} from './motors.ts'
import {partData} from './partData.ts'
import {axisVectors,offsets,toolPort} from './geometry.ts'
import {attachment,parseAttachment,payloadOf,toolSignature,type Attachment} from './tool.ts'

// 输入单位 g、mm、g/cm³。刚体一律在 URDF 的局部坐标系内合并。
export const materials={
  plate:'玻纤板',al:'铝合金',print:'打印件',steel:'金属小件',
  bearing:'轴承',belt:'传动带',im:'IM6014',m2006:'M2006'
} as const
export type Material=keyof typeof materials
export type Group=typeof partData[number]
export type Settings={
  tool:Attachment; imRated:number; imMode:RotorMode
  payload:number; centre:number[]; radius:number; ratio:number; dynamic:boolean
  plate:number; glass:number; aluminium:number; polymer:number; fill:number
  grams:Record<number,number>; kind:Record<number,Material>
}
export const keys=Object.keys(materials) as Material[]
export const schema={
  imRated:[0,31.7],trim:[-500,500],yaw:[-180,180],fraction:[0,100],
  payload:[0,50000], coordinate:[-2000,2000],radius:[0,1000], ratio:[.01,1000],
  plate:[.1,40],glass:[.1,12],aluminium:[.1,12],polymer:[.1,12],fill:[1,100],mass:[0,20000]
} as const
export function defaults():Settings{
  return {tool:attachment(),imRated:0,imMode:'table',payload:0,centre:[0,0,-60],radius:0,ratio:1,dynamic:true,plate:4,glass:1.85,aluminium:2.70,polymer:1.24,fill:50,grams:{},kind:{}}
}
export const initialSetup=():Settings=>({...defaults(),tool:attachment(true)})
export const valid=(x:unknown,key:keyof typeof schema):x is number=>
  typeof x==='number'&&Number.isFinite(x)&&x>=schema[key][0]&&x<=schema[key][1]
export function readModel(json:string):Settings{
  const s=JSON.parse(json)
  const reject=()=>{throw Error('请检查负载参数的数值、单位和范围')}
  if(!s||typeof s.dynamic!=='boolean'||!Array.isArray(s.centre)||s.centre.length!==3||
    !s.centre.every((x:number)=>valid(x,'coordinate')))reject()
  const out=defaults()
  for(const k of ['payload','radius','ratio','plate','glass','aluminium','polymer','fill'] as const){
    if(!valid(s[k],k))reject()
    out[k]=s[k]
  }
  out.dynamic=s.dynamic;out.centre=s.centre
  if(s.tool!==undefined)out.tool=parseAttachment(s.tool)
  if(s.imRated!==undefined){if(!valid(s.imRated,'imRated'))reject();out.imRated=s.imRated}
  if(s.imMode!==undefined){if(!['table','reflected','off'].includes(s.imMode))reject();out.imMode=s.imMode}
  for(const key of ['grams','kind'] as const){
    if(!s[key]||Array.isArray(s[key])||typeof s[key]!=='object'||Array.isArray(s[key]))reject()
    for(const [id,val] of Object.entries(s[key])){
      const g=partData[+id]
      if(!g||String(+id)!==id)reject()
      if(key==='grams'){
        if(!valid(val,'mass'))reject()
        out.grams[+id]=val as number
      }else{
        if(g.kind==='im'||g.kind==='m2006'||val==='im'||val==='m2006'||!keys.includes(val as Material))reject()
        out.kind[+id]=val as Material
      }
    }
  }
  if(out.tool.enabled&&!(payloadOf(out).grams>0&&payloadOf(out).grams<=50000))throw Error('末端组件的合计质量须大于 0 且不超过 50 kg')
  return out
}
export function exportProfile(s:Settings){
  return JSON.stringify({model:'relay-arm2-load-v2',step:toolSignature,settings:readModel(JSON.stringify(s))},null,2)+'\n'
}
export function importProfile(text:string){
  if(text.length>16000)throw Error('参数文件过大')
  let data
  try{data=JSON.parse(text.replace(/^\uFEFF/,''))}catch{throw Error('请选择 Relay 导出的负载参数 JSON')}
  if(data?.model==='relay-arm2-load-v2'&&data.step===toolSignature&&data.settings?.tool)
    return readModel(JSON.stringify(data.settings))
  if(data?.model!=='relay-arm2-load-v1'||!data.settings||data.settings.tool!==undefined)throw Error('此参数文件与当前 arm2 装配不匹配')
  // v1 的重心从原末端盘量起。拆成两个随动组的指定质量按原 CAD 体积分摊。
  const old=readModel(JSON.stringify(data.settings))
  old.centre=old.centre.map((v,i)=>v+toolPort[i])
  for(const [from,to] of [[18,38],[19,39],[22,40]]){
    const g=old.grams[from],kind=old.kind[from]
    if(kind!==undefined)old.kind[to]=kind
    if(g!==undefined){
      const f=partData[from].volume/(partData[from].volume+partData[to].volume)
      old.grams[from]=g*f;old.grams[to]=g*(1-f)
    }
  }
  return readModel(JSON.stringify(old))
}
export const modelKey='relay.load.arm2.v2'
export function restore(){
  try{return readModel(localStorage.getItem(modelKey)??'')}catch{return initialSetup()}
}
export function massOf(i:number,s:Settings){
  const g=partData[i],kind=s.kind[i]??g.kind
  if(s.grams[i]!=null)return s.grams[i]
  if(kind==='im')return im6014.g
  if(kind==='m2006')return 90
  const rho={plate:s.glass,al:s.aluminium,print:s.polymer*s.fill/100,steel:7.85,bearing:5.5,belt:1.2}
  // Flat panels use measured thickness. Internal holes are part of the source volume.
  const correction=kind==='plate'&&g.thickness?s.plate/g.thickness:1
  return g.volume*.001*rho[kind]*correction
}
type Body={link:number;kg:number;pos:number[];tensor:number[]}
const ij=[[0,0],[0,1],[0,2],[1,1],[1,2],[2,2]]
const length=(x:readonly number[])=>x.map(t=>t/1000)
const plus=(a:readonly number[],b:readonly number[])=>a.map((v,j)=>v+b[j])

export function bodies(s:Settings){
  const items:Body[]=partData.map((g,i)=>{
    const kg=massOf(i,s)/1000
    return {link:g.link,kg,pos:length(g.com),tensor:g.unitI.map(v=>v*kg*1e-6)}
  })
  // 定子随上游刚体，J4 在 J3 的双板内，J5 壳体随 J4 的输出端。
  // J2 is already represented by the CAD motor group above.
  for(const m of mounts){
    const {kg,axial,transverse}=properties(m)
    const dir=axisVectors[m.joint]
    const pos=plus(offsets[m.joint],dir.map(v=>v*m.offset))
    const tensor=ij.map(([i,j])=>(i===j?transverse:0)+(axial-transverse)*dir[i]*dir[j])
    items.push({link:m.joint-1,kg,pos:length(pos),tensor})
  }
  const t=payloadOf(s)
  items.push({link:5,kg:t.grams/1000,pos:length(t.centre),tensor:t.tensor})
  return items
}
// Parallel axis theorem. Tensor order xx, xy, xz, yy, yz, zz.
export function compileRig(s:Settings){
  const items=bodies(s)
  const links=offsets.map((offset,i)=>{
    const members=items.filter(b=>b.link===i)
    const kg=members.reduce((a,b)=>a+b.kg,0)
    const com=[0,1,2].map(k=>kg?members.reduce((a,b)=>a+b.kg*b.pos[k],0)/kg:0)
    const I=ij.map(([k,l],n)=>members.reduce((a,b)=>{
      const d=b.pos.map((v,j)=>v-com[j])
      return a+b.tensor[n]+b.kg*((k===l?d[0]**2+d[1]**2+d[2]**2:0)-d[k]*d[l])
    },0))
    return {kg,com,I,offset:length(offset)}
  })
  const buffer=new Float64Array(links.flatMap(b=>[...b.offset,b.kg,...b.com,...b.I]))
  const total=items.reduce((a,b)=>a+b.kg,0)
  const fixed=items.filter(b=>b.link<0).reduce((a,b)=>a+b.kg,0)
  return {links,buffer,total,fixed,moving:total-fixed,tool:payloadOf(s)}
}

export function categorySums(s:Settings){
  const totals:Record<string,number>={drive:mounts.reduce((sum,m)=>sum+catalogue[m.sku].g,0),plate:0,al:0,print:0,other:0}
  partData.forEach((g,i)=>{
    const kind=s.kind[i]??g.kind
    const key=kind==='im'||kind==='m2006'?'drive':['plate','al','print'].includes(kind)?kind:'other'
    totals[key]+=massOf(i,s)
  })
  return totals
}
