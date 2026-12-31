import type {Settings} from './loadRig.ts'
import {hasVisibleText} from './fileValidation.ts'
// 工程只引用工作台的内置模型。不会根据文件里提供的路径加载外部资源。
export const views=['斜视','正视','侧视','俯视'] as const
export type PresetView=typeof views[number]
export type Viewpoint={
  view:PresetView;position:number[];target:number[];extent:number[];zoom:number;adaptive:boolean
}
export const categories={body:'材料与零件质量',payload:'附加负载',motors:'电机与传动',geometry:'几何与惯量'} as const
export const grades={pending:'待核对',estimate:'估算',document:'资料值',measured:'实测'} as const
export type Category=keyof typeof categories
export type Grade=keyof typeof grades
export type Attribution={grade:Grade;note:string}
export type EvidenceMap=Partial<Record<Category,Attribution>>
export const defaultGrade:Record<Category,Grade>={body:'estimate',payload:'estimate',motors:'pending',geometry:'estimate'}
export function parseEvidence(input:unknown):EvidenceMap{
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('参数来源记录无效')
  const out:EvidenceMap={}
  for(const [key,row] of Object.entries(input)){
    if(!Object.hasOwn(categories,key)||!row||typeof row!=='object'||Array.isArray(row)||
      Object.keys(row).length!==2||typeof row.grade!=='string'||!Object.hasOwn(grades,row.grade)||
      typeof row.note!=='string'||row.note.length>96||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(row.note))
      throw Error('参数来源类型、说明或长度不正确')
    const note=hasVisibleText(row.note)?row.note.trim():''
    if((row.grade==='measured'||row.grade==='document')&&!note)throw Error('资料值与实测值需要注明依据')
    out[key as Category]={grade:row.grade,note}
  }
  return out
}
export function parseViewpoint(raw:unknown):Viewpoint|null{
  if(raw===null)return null
  const fail=():never=>{throw Error('工作台相机参数不完整或超出显示范围')}
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return fail()
  const v=raw as Viewpoint
  const vector=(values:unknown,min:number)=>{
    if(!Array.isArray(values)||values.length!==3||values.some(n=>!Number.isFinite(n)||n<min||n>1000000))return fail()
    return values.slice() as number[]
  }
  if(!views.includes(v.view)||typeof v.adaptive!=='boolean'||!Number.isFinite(v.zoom)||v.zoom<.32||v.zoom>5.51)return fail()
  const position=vector(v.position,-1000000),target=vector(v.target,-1000000)
  const distance=Math.hypot(...position.map((n,i)=>n-target[i]))
  if(distance<1||distance>4900)return fail()
  const extent=vector(v.extent,0)
  if(extent[0]<.001||extent[1]<.001)return fail()
  return {view:v.view,position,target,extent,zoom:v.zoom,adaptive:v.adaptive}
}

// 标注属于当时的数值。编辑一个分组后不沿用旧的“实测”或“资料值”结论。
export function invalidateEvidence(notes:EvidenceMap,old:Settings,next:Settings){
  const out={...notes}
  const groups:Record<Category,(keyof Settings)[]>={
    body:['plate','glass','aluminium','polymer','fill','grams','kind'],
    payload:['payload','centre','radius','tool'],motors:['imRated','imMode','ratio'],
    geometry:['plate','centre','radius','tool','kind','grams','imMode']
  }
  for(const field of Object.keys(groups) as Category[]){
    if(groups[field].some(k=>JSON.stringify(old[k])!==JSON.stringify(next[k])))delete out[field]
  }
  return out
}
