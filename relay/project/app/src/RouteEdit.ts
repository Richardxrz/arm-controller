import {isLocal,pairOf,validSaved} from './bindings.ts'
import {plainRoute,sameMapping,type MappingRow} from './MappingStore.ts'
import {clamp,mapped,type Route} from './signal.ts'

// A file contains one draft in J0–J5 order. Never serialize local device names,
// node instances, samples, active keys or any part of the project or library.
export const mappingLimit=16*1024
const format='relay.input-mapping'
const portableNode=/^node([1-6])\.([01])$/
const containsOnly=(item:object,keys:string[])=>Object.keys(item).every(k=>keys.includes(k))

export function decodeMapping(text:string):MappingRow[]{
  if(text.length>mappingLimit||new TextEncoder().encode(text).byteLength>mappingLimit)throw Error('映射文件不能超过 16 KiB。')
  let data
  try{data=JSON.parse(text.replace(/^\uFEFF/,''))}
  catch{throw Error('文件内容不是有效的 JSON。')}
  if(data?.format!==format||!containsOnly(data,['format','version','routes']))throw Error('请选择 Relay 导出的输入映射文件。')
  if(data.version!==1)throw Error('暂不支持这个映射文件版本。')
  if(!Array.isArray(data.routes)||data.routes.length!==6)throw Error('映射应依次包含 J0 到 J5 共六行。')
  const rows:MappingRow[]=data.routes.map((row:Route,i:number)=>{
    if(!row||typeof row.source!=='string'||!containsOnly(row,['source','gain','flip','pair','rate'])||
      row.pair!==undefined&&row.source!=='keys.4'||row.rate!==undefined&&!isLocal(row))
      throw Error('J'+i+' 的字段不符合映射格式。')
    const node=portableNode.exec(row.source)
    // The existing validator accepts the built-in two-channel STM simulation.
    // Check each row against the same source, gain, direction and key rules.
    const check=node?{...row,source:'stm.'+node[2]}:row
    if(!validSaved(Array(6).fill(check)))throw Error('J'+i+' 的来源、按键、增益或响应方式无效。')
    const next:MappingRow=plainRoute(row)
    if(node)next.node={instance:'import:'+node[1],name:'文件节点 '+node[1]}
    return next
  })
  return rows
}

export function encodeMapping(rows:MappingRow[]){
  const nodes=new Map<string,number>()
  const routes=rows.map(row=>{
    const route=plainRoute(row)
    const node=/^node[0-9]+\.([01])$/.exec(row.source)
    if(node){
      if(!row.node?.instance)throw Error('虚拟节点缺少标识，请重新选择输入设备。')
      const id=row.node.instance
      if(!nodes.has(id))nodes.set(id,nodes.size+1)
      route.source='node'+nodes.get(id)+'.'+node[1]
    }
    return route
  })
  const text=JSON.stringify({format,version:1,routes},null,2)+'\n'
  decodeMapping(text)
  return text
}

export type Point={x:number;y:number}
export type Layout=Record<string,Point>
export const board={width:840,height:396,w:166,h:48}
export type PatchNode={id:string;i:number;kind:'channel'|'math'|'joint'}
export const channelId=(row:MappingRow)=>JSON.stringify([row.source,row.node?.instance,row.source==='keys.4'?pairOf(row):null])
const mathId=(i:number)=>'math'+i
const jointId=(i:number)=>'joint'+i
export function patchNodes(rows:MappingRow[]){
  const nodes:PatchNode[]=[]
  const seen=new Set<string>()
  rows.forEach((r,i)=>{
    const id=channelId(r)
    if(!seen.has(id)){
      nodes.push({id,kind:'channel',i})
      seen.add(id)
    }
    nodes.push({id:mathId(i),kind:'math',i},{id:jointId(i),kind:'joint',i})
  })
  return nodes
}
export const boundPoint=({x,y}:Point)=>({
  x:clamp(Math.round(x),18,board.width-board.w-18),
  y:clamp(Math.round(y),6,board.height-board.h-6)
})
const overlaps=(a:Point,b:Point)=>Math.abs(a.x-b.x)<board.w+12&&Math.abs(a.y-b.y)<board.h+5
const slot=(i:number,x=20)=>({x,y:9+66*i})
function defaultPoint(n:PatchNode){
  return slot(n.i,n.kind==='math'?(board.width-board.w)/2:n.kind==='joint'?board.width-board.w-20:20)
}

// Keep shared channels in place when a wire changes destinations. Conversely,
// an input which no longer feeds any axis disappears. New channels get a free slot.
function arrange(rows:MappingRow[],before:Layout={}):Layout{
  const nodes=patchNodes(rows)
  const layout:Layout={}
  for(const {id} of nodes)if(before[id])layout[id]=before[id]
  for(const n of nodes)if(!layout[n.id]){
    const free=(point:Point)=>!Object.values(layout).some(other=>overlaps(other,point))
    const target=defaultPoint(n)
    const next=free(target)?target:rows.map((_,i)=>slot(i)).find(free)
    if(!next)return Object.fromEntries(nodes.map(item=>[item.id,defaultPoint(item)]))
    layout[n.id]=next
  }
  return layout
}

// Avoid hiding controls under dropped cards. A single overlap swaps positions,
// an ambiguous drop leaves the previous positions intact.
export function moveNode(layout:Layout,id:string,point:Point){
  if(!layout[id]||!Number.isFinite(point.x)||!Number.isFinite(point.y))return layout
  const next=boundPoint(point)
  const hits=Object.keys(layout).filter(k=>k!==id&&overlaps(layout[k],next))
  if(hits.length>1)return layout
  if(hits.length)return {...layout,[id]:layout[hits[0]],[hits[0]]:layout[id]}
  return {...layout,[id]:next}
}

export function wireEndpoints(layout:Layout,row:MappingRow,i:number){
  const start=layout[channelId(row)],mid=layout[mathId(i)],goal=layout[jointId(i)]
  const right=(p:Point)=>({x:p.x+board.w,y:p.y+board.h/2})
  const left=(p:Point)=>({x:p.x,y:p.y+board.h/2})
  return [[right(start),left(mid)],[right(mid),left(goal)]] as const
}
export function curve(a:Point,b:Point){
  const handle=clamp(Math.abs(b.x-a.x)*.48,26,90)
  return 'M'+a.x+' '+a.y+' C'+(a.x+handle)+' '+a.y+' '+(b.x-handle)+' '+b.y+' '+b.x+' '+b.y
}

// Reserve the last horizontal segment for the readout. Opposite A→B and B→A
// connections would otherwise put both labels exactly on the wire crossing.
export function wireDrawing(a:Point,b:Point,width:number){
  if(b.x-a.x>=width+55){
    const into={x:b.x-width-21,y:b.y}
    return {path:curve(a,into)+' H'+b.x,label:{x:b.x-width/2-13,y:b.y}}
  }
  if(a.x>b.x&&Math.abs(a.y-b.y)<board.h+6){
    const detour=Math.min(a.y,b.y)>39?Math.min(a.y,b.y)-32:Math.max(a.y,b.y)+32
    const path='M'+a.x+' '+a.y+' C'+(a.x+17)+' '+a.y+' '+(a.x+17)+' '+detour+' '+a.x+' '+detour+
      ' H'+b.x+' C'+(b.x-17)+' '+detour+' '+(b.x-17)+' '+b.y+' '+b.x+' '+b.y
    return {path,label:null}
  }
  return {path:curve(a,b),label:null}
}

// Inputs can feed multiple axes. The conversion remains attached to its joint.
function receive(to:MappingRow,from:MappingRow){
  const result:MappingRow={source:from.source,gain:to.gain,flip:to.flip}
  if(from.node)result.node={...from.node}
  if(isLocal(from))result.rate=!!(isLocal(to)?to.rate:from.rate)
  if(from.source==='keys.4')result.pair=[...pairOf(from)]
  else if(to.pair)result.pair=[...to.pair] // Keep a dormant custom pair for the editor only.
  return result
}
export function connectRows(rows:MappingRow[],from:number,to:number,swap=false){
  if(!rows[from]||!rows[to]||channelId(rows[from])===channelId(rows[to]))return rows
  return rows.map((r,i)=>i===to?receive(r,rows[from]):swap&&i===from?receive(r,rows[to]):r)
}

export function wireValues(row:MappingRow,values:Record<string,number>,available:boolean){
  if(!available||!Number.isFinite(values[row.source]))return null
  const raw=mapped([{...row,flip:false,gain:1}],values,[])[0]
  const result=mapped([row],values,[])[0]
  if(!Number.isFinite(raw)||!Number.isFinite(result))return null
  return {raw,result,unit:row.rate&&isLocal(row)?'°/s':'°'}
}

type Frame={rows:MappingRow[];layout:Layout}
type History={now:Frame;past:Frame[];future:Frame[]}
export type Edit=MappingRow[]|((rows:MappingRow[])=>MappingRow[])
export type Action={type:'undo'|'redo'|'arrange'}|{type:'rows';next:Edit}|{type:'move';id:string;point:Point}
const snapshot=(rows:MappingRow[])=>rows.map((r):MappingRow=>{
  const next={...r}
  if(r.node)next.node={...r.node}
  if(r.pair)next.pair=[...r.pair]
  return next
})
export function beginEditing(rows:MappingRow[]):History{
  return {now:{rows:snapshot(rows),layout:arrange(rows)},past:[],future:[]}
}
export const historyLimit=60
export function revise(history:History,action:Action):History{
  const {past,now,future}=history
  if(action.type==='undo')return past.length?{past:past.slice(0,-1),now:past[past.length-1],future:[now,...future]}:history
  if(action.type==='redo')return future.length?{past:[...past,now],now:future[0],future:future.slice(1)}:history
  let {rows,layout}=now
  if(action.type==='rows'){
    const next=typeof action.next==='function'?action.next(snapshot(rows)):action.next
    if(next.every((r,i)=>sameMapping(r,rows[i])&&r.pair?.[0]===rows[i].pair?.[0]&&r.pair?.[1]===rows[i].pair?.[1]))return history
    rows=snapshot(next)
    layout=arrange(rows,layout)
  }else{
    const next=action.type==='move'?moveNode(layout,action.id,action.point):arrange(rows)
    if(Object.keys(next).every(k=>layout[k]?.x===next[k].x&&layout[k]?.y===next[k].y))return history
    layout=next
  }
  return {now:{rows,layout},past:[...past,now].slice(-historyLimit),future:[]}
}
