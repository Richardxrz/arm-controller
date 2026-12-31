import {isLocal,keyName,label,pairOf,validSaved} from './bindings.ts'
import {channels,type Device,type Route} from './signal.ts'

// A node ID can be reused after a reload. Its name and two-channel shape
// are not evidence that this is the node the user originally selected.
type NodeRef={name:string;instance:string}
export type MappingRow=Route&{node?:NodeRef}
export type Profile={name:string;rows:MappingRow[]}
const instances=new WeakMap<Device,string>()
function reference(d:Device):NodeRef{
  if(!instances.has(d))instances.set(d,Date.now().toString(36)+'-'+Math.random().toString(36).slice(2))
  return {name:d.name,instance:instances.get(d)!}
}

// Only the existing route fields can cross the draft/engine boundary.
export function plainRoute(r:Route):Route{
  const out:Route={source:r.source,gain:r.gain,flip:r.flip}
  if(isLocal(r)&&r.rate!==undefined)out.rate=r.rate
  if(r.source==='keys.4'&&r.pair)out.pair=[...r.pair]
  return out
}
export function withDevice(route:Route,d?:Device):MappingRow{
  const row:MappingRow=plainRoute(route)
  if(d?.type==='node')row.node=reference(d)
  return row
}
export const fromApplied=(routes:Route[],devices:Device[])=>routes.map(r=>withDevice(r,devices.find(d=>d.id===r.source.split('.')[0])))
export function deviceFor(row:MappingRow,devices:Device[]){
  const d=devices.find(v=>v.id===row.source.split('.')[0])
  if(!d||d.type!=='node')return d
  return row.node?.instance===reference(d).instance&&row.node.name===d.name?d:undefined
}
export function sameMapping(a:MappingRow,b:MappingRow){
  return a.source===b.source&&a.flip===b.flip&&a.gain===b.gain&&(!isLocal(a)||!!a.rate===!!b.rate)
    &&a.node?.instance===b.node?.instance&&(a.source!=='keys.4'||!!a.pair?.every((k,i)=>k===b.pair?.[i]))
}
export const copyRows=(rows:MappingRow[]):MappingRow[]=>rows.map(row=>row.node?{...plainRoute(row),node:{name:row.node.name,instance:row.node.instance}}:plainRoute(row))

export type Issue={kind:'missing'|'off'|'shared';axes:number[];text:string}
const axesText=(indexes:number[])=>indexes.map(i=>'J'+i).join('、')
export function mappingIssues(rows:MappingRow[],devices:Device[]){
  const issues:Issue[]=[]
  const lines=new Map<string,number[]>()
  const off=new Map<string,number[]>()
  const missing=new Map<string,number[]>()
  const names=new Map<string,string>()
  function record(table:Map<string,number[]>,key:string,i:number){
    if(!table.has(key))table.set(key,[])
    table.get(key)!.push(i)
  }
  rows.forEach((row,i)=>{
    const d=deviceFor(row,devices)
    if(!d){record(missing,row.node?.name||'虚拟节点',i);return}
    if(!d.active)record(off,d.name,i)
    if(d.type==='keys'){
      for(const key of pairOf(row))if(key){
        record(lines,'key:'+key,i);names.set('key:'+key,keyName(key))
      }
    }else{
      const ch=channels(d)
      const ids=row.source==='mouse.6'?['mouse.2','mouse.3']:[row.source]
      for(const key of ids){
        record(lines,key,i)
        const channel=ch[Number(key.split('.')[1])]
        names.set(key,d.type==='mouse'?'鼠标'+channel:d.name+' '+channel)
      }
    }
  })
  for(const [name,axes] of missing)issues.push({axes,kind:'missing',text:axesText(axes)+' 的「'+name+'」已失效。请重新选择输入设备后再应用。'})
  for(const [name,axes] of off)issues.push({axes,kind:'off',text:axesText(axes)+' 的「'+name+'」已停用。请在设备中心启用，或改用其他设备。'})
  const groups=new Map<string,{axes:number[];inputs:string[]}>()
  for(const [key,axes] of lines)if(axes.length>1){
    const id=axesText(axes)
    if(!groups.has(id))groups.set(id,{axes,inputs:[]})
    groups.get(id)!.inputs.push(names.get(key)!)
  }
  for(const [id,{axes,inputs}] of groups){
    issues.push({axes,kind:'shared',text:id+' 共用 '+inputs.join('、')+'，启用后会一起响应。可更换通道或保留联动。'})
  }
  return issues
}
export function describeRow(r:MappingRow,devices:Device[]){
  const d=deviceFor(r,devices)
  if(!d)return (r.node?.name||'虚拟节点')+' · 需重选'
  return label(r)||(d.type==='pad'?'控制器':d.name)+' · '+channels(d)[Number(r.source.split('.')[1])]
}

export const profileKey='relay.keymaps.2'
const legacyKey='relay.keymap.1'
type Store=Pick<Storage,'getItem'|'setItem'>
export type Library={items:Profile[];raw:string|null;mode:'local'|'temporary'|'protected'}
const folded=(s:string)=>s.trim().normalize('NFKC').toLowerCase()
export const duplicate=(items:Profile[],s:string,except?:Profile)=>items.some(p=>p!==except&&folded(p.name)===folded(s))
export function uniqueName(items:Profile[],base:string){
  if(!duplicate(items,base))return base
  let i=2
  while(duplicate(items,base+' '+i))i++
  return base+' '+i
}
const nodePattern=/^node[0-9]+\.[01]$/
function validRows(rows:unknown):rows is MappingRow[]{
  if(!Array.isArray(rows)||rows.length!==6)return false
  const regular=Array.from(rows,(row:MappingRow)=>{
    if(!row||typeof row.source!=='string')return null
    if(!nodePattern.test(row.source))return row.node===undefined?row:null
    const ref=row.node
    if(typeof ref?.instance!=='string'||!ref.instance||typeof ref.name!=='string'||!ref.name.trim())return null
    // Both temporary and built-in two-channel sources use the same gain and flip constraints.
    return {...row,source:'stm.0'}
  })
  return validSaved(regular)
}
function decode(text:string):Profile[]{
  const stored=JSON.parse(text)
  if(!Array.isArray(stored))throw Error('无法识别方案库格式。')
  const seen=new Set<string>()
  return stored.map(p=>{
    if(typeof p?.name!=='string'||!p.name.trim()||seen.has(folded(p.name))||!validRows(p.rows))throw Error('方案名称或输入配置无效。')
    seen.add(folded(p.name))
    return {name:p.name.trim(),rows:copyRows(p.rows)}
  })
}
let temporary:string|null=null
function storage(){
  try{return window.localStorage}catch{return null}
}
export function readLibrary(store:Store|null=storage()):Library{
  let raw:string|null=null,old:string|null=null
  try{
    if(!store)throw Error()
    raw=store.getItem(profileKey)
    if(raw===null)old=store.getItem(legacyKey)
  }catch{
    return {items:temporary?decode(temporary):[],raw:temporary,mode:'temporary'}
  }
  if(raw!==null){
    try{return {items:decode(raw),raw,mode:'local'}}
    catch{return {items:[],raw,mode:'protected'}}
  }
  if(old!==null){
    try{
      const rows=JSON.parse(old)
      if(validSaved(rows))return {items:[{name:'旧版方案',rows:copyRows(rows)}],raw,mode:'local'}
    }catch{/* Never overwrite or remove the original single slot. */}
  }
  return {items:[],raw,mode:'local'}
}
export function writeLibrary(library:Library,items:Profile[],store:Store|null=storage()):Library{
  if(library.mode==='protected')throw Error('本机方案库无法读取，原数据已保留。')
  const raw=JSON.stringify(items)
  const next={...library,items:decode(raw),raw}
  if(library.mode==='temporary'){
    temporary=raw
    return next
  }
  if(!store)throw Error('当前窗口无法访问本机存储。')
  let stored:string|null
  try{stored=store.getItem(profileKey)}
  catch{throw Error('无法读取本机方案库，请检查存储权限。')}
  if(stored!==library.raw)throw Error('方案库已更改，请关闭方案窗口后重新打开。')
  try{store.setItem(profileKey,raw)}
  catch{throw Error('无法保存。请检查本机存储空间或使用权限，原数据已保留。')}
  return next
}
