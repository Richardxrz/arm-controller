import {isLocal,label} from './bindings.ts'
import {actuated} from './inspector.ts'
import {channels,type Device,type Input} from './signal.ts'
import {deviceFor,mappingIssues,sameMapping,type MappingRow} from './MappingStore.ts'

// Channel names and edges describe the existing six preview routes. Node instance
// IDs keep a missing device separate from an identically named replacement.
function describe(row:MappingRow,devices:Device[]){
  const source=deviceFor(row,devices)
  const name=source?.name??row.node?.name??'虚拟节点'
  const id=row.source.split('.')[0]+(row.node?':'+row.node.instance:'')
  const channel=label(row)||(source?channels(source)[Number(row.source.split('.')[1])]:row.source.endsWith('.1')?'模拟量 B':'模拟量 A')
  const mode=isLocal(row)?row.rate?'连续调节':'直接映射':'模拟信号'
  const detail=mode+' · '+(row.flip?'反向 ':'')+'×'+row.gain
  return {id,name,channel,detail,source,description:name+' · '+channel+' · '+detail}
}
export type SourceGroup={id:string;name:string;axes:number[];device?:Device}
export function routeMap(draft:MappingRow[],current:MappingRow[],devices:Device[],manual:(number|null)[],issues=mappingIssues(draft,devices)){
  const groups=new Map<string,SourceGroup>()
  const lanes=draft.map((row,i)=>{
    const next=describe(row,devices)
    const before=describe(current[i],devices)
    if(!groups.has(next.id))groups.set(next.id,{id:next.id,name:next.name,axes:[],device:next.source})
    groups.get(next.id)!.axes.push(i)
    const shared=issues.filter(x=>x.kind==='shared'&&x.axes.includes(i))
    const missing=!next.source
    const disabled=!missing&&!next.source?.active
    const changed=!sameMapping(row,current[i])
    return {i,row,before,next,changed,missing,disabled,shared,manual:manual[i]??null}
  })
  // Ordering inputs by the mean of their destinations reduces wire crossings.
  const center=(g:SourceGroup)=>g.axes.reduce((a,b)=>a+b,0)/g.axes.length
  const sources=Array.from(groups.values()).sort((a,b)=>center(a)-center(b))
  const missing=lanes.some(l=>l.missing)
  const overrides=lanes.filter(l=>l.manual!==null)
  const changed=lanes.filter(l=>l.changed).length
  return {lanes,sources,missing,issues,changed,overrides,confirm:issues.length>0||overrides.length>0}
}
export type RouteMap=ReturnType<typeof routeMap>
export type RouteLane=RouteMap['lanes'][number]

// Centers of the graph's source, channel and joint cards use the same fractional
// tracks as the CSS grid. No per-frame DOM measurements are needed.
export function pathFor(map:RouteMap,lane:RouteLane){
  const group=map.sources.findIndex(d=>d.id===lane.next.id)
  const from=(group+.5)*600/map.sources.length
  const to=(lane.i+.5)*100
  return 'M220 '+from+' C278 '+from+' 282 '+to+' 340 '+to+' M630 '+to+' H720'
}
export function activeRoutes(map:RouteMap,input:Input){
  if(!input.keys.size&&!input.wheel&&!input.buttons)return 0
  let mask=0
  for(const {row,i,next} of map.lanes)if(next.source?.active&&actuated(row,input))mask|=1<<i
  return mask
}
