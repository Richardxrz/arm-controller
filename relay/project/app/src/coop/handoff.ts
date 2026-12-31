import {decodeSourceFile,encodeSourceFile,sourceFileLimits} from '../io/sourceFile.ts'
import {sameSnapshot,sourceProblem} from './selection.ts'
import {indexTrack,inspectGroup,type Anchor,type Group,type Lane,type Policy} from './clock.ts'

export type Slot='A'|'B'|'C'|'D'
export type Selection=Readonly<Pick<Lane,'source'|'quantity'|'maxGapMs'> & {channel:number;groups?:readonly Group[]}>
export type Descriptor=Readonly<Omit<Lane,'source'> & {slot:Slot;count:number;groups:readonly Group[]}>
export type Plan=Readonly<{
  format:'relay-cooperation';version:1;model:'affine-ms-1';cursorLine:number
  policy:Policy;lanes:readonly Descriptor[]
}>
export type Study=Readonly<{plan:Plan;records:readonly string[]}>
export const limits=Object.freeze({
  bytes:sourceFileLimits.bytes,points:sourceFileLimits.points,headerBytes:128*1024,
  slots:4,groups:64,perList:32,marks:1024,history:32
})
const prefix='RELAYCOOP1 '
const preamble=prefix.length+64+1
const utf8=new TextEncoder()
const invalid=()=>Error('交接格式、字段或数值无效。')
const tooBig=()=>Error('交接包容量不足。整包最多 12 MiB，配置最多 128 KiB。请减少读数或标记后再试。')
type StudyIndex=Readonly<{
  tracks:readonly ReturnType<typeof indexTrack>[]
  groups:readonly (readonly ReturnType<typeof inspectGroup>[])[]
  cursor:number;recordBytes:number;headerBytes:number
}>
// 大数组和不可变记录只属于已验证的本地对象，配置变更复用同一份索引。
const indices=new WeakMap<Study,StudyIndex>()
const slotAt=(i:number)=>'ABCD'[i] as Slot

function object(v:unknown,keys:string[]):asserts v is Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||
      !keys.every(k=>Object.hasOwn(v,k)))throw invalid()
}
function number(v:unknown,min=0,max=Number.MAX_SAFE_INTEGER){
  if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw invalid()
  return v===0?0:v
}
function integer(v:unknown,max=0x7fffffff){
  const n=number(v,1,max)
  if(!Number.isInteger(n))throw invalid()
  return n
}
function validatePolicy(raw:unknown):Policy{
  object(raw,['minSpanMs','maxDriftPpm','maxResidualMs','wanderMs','maxSeparationMs'])
  return Object.freeze({
    minSpanMs:number(raw.minSpanMs,Number.MIN_VALUE),maxDriftPpm:number(raw.maxDriftPpm,Number.MIN_VALUE),
    maxResidualMs:number(raw.maxResidualMs),wanderMs:number(raw.wanderMs),
    maxSeparationMs:number(raw.maxSeparationMs)
  })
}
function planOf(raw:unknown):Plan{
  object(raw,['format','version','model','cursorLine','policy','lanes'])
  if(raw.format!=='relay-cooperation'||raw.version!==1||raw.model!=='affine-ms-1')throw invalid()
  if(!Array.isArray(raw.lanes)||raw.lanes.length<2||raw.lanes.length>limits.slots)
    throw Error('交接需要 2 至 4 个明确来源。')
  let total=0,marks=0
  function list(v:unknown):readonly Anchor[]{
    if(!Array.isArray(v)||v.length>limits.perList||(marks+=v.length)>limits.marks)
      throw Error('锚点或复核事件超限。')
    return Object.freeze(Array.from(v,(p:unknown)=>{
      object(p,['referenceLine','localLine','uncertaintyMs'])
      return Object.freeze({referenceLine:integer(p.referenceLine),localLine:integer(p.localLine),
        uncertaintyMs:number(p.uncertaintyMs)})
    }))
  }
  const lanes=Array.from(raw.lanes,(v:unknown,i):Descriptor=>{
    object(v,['slot','quantity','firstMs','maxGapMs','count','groups'])
    const {quantity,slot}=v
    if(slot!==slotAt(i)||(quantity!=='temperature'&&quantity!=='humidity'&&quantity!=='illuminance'))
      throw invalid()
    const count=integer(v.count)
    if((total+=count)>limits.points)throw Error('交接最多包含 300,000 条读数。')
    if(!Array.isArray(v.groups)||v.groups.length>limits.groups||(!i&&v.groups.length))throw invalid()
    const groups=Array.from(v.groups,(g:unknown)=>{
      const custom=!!g&&typeof g==='object'&&Object.hasOwn(g,'maxSeparationMs')
      object(g,custom?['anchors','checks','maxSeparationMs']:['anchors','checks'])
      if(!Array.isArray(g.anchors)||!g.anchors.length)throw invalid()
      return Object.freeze({anchors:list(g.anchors),checks:list(g.checks),
        ...(custom?{maxSeparationMs:number(g.maxSeparationMs)}:{})})
    })
    return Object.freeze({slot:slotAt(i),quantity,firstMs:number(v.firstMs,-Number.MAX_SAFE_INTEGER),
      maxGapMs:number(v.maxGapMs,Number.MIN_VALUE),count,groups:Object.freeze(groups)})
  })
  return Object.freeze({format:raw.format,version:1,model:raw.model,cursorLine:integer(raw.cursorLine),
    policy:validatePolicy(raw.policy),lanes:Object.freeze(lanes)})
}

function sizeOf(text:string){
  if(typeof text!=='string'||text.length>limits.bytes)throw tooBig()
  return utf8.encode(text).length
}
function checkBudget(headerBytes:number,recordBytes:number){
  if(headerBytes>limits.headerBytes||headerBytes+recordBytes+preamble>limits.bytes)throw tooBig()
}

function register(plan:Plan,records:readonly string[],index:StudyIndex):Study{
  checkBudget(index.headerBytes,index.recordBytes)
  const study=Object.freeze({plan,records})
  indices.set(study,Object.freeze(index))
  return study
}
export function examine(study:Study):StudyIndex{
  const index=indices.get(study)
  if(!index)throw invalid()
  return index
}

function link(plan:Plan,records:readonly string[],recordBytes:number,tracks:StudyIndex['tracks']):Study{
  const cursor=tracks[0].byLine.get(plan.cursorLine)
  if(cursor===undefined)throw Error('参考游标行不存在。')
  const groups=plan.lanes.map((lane,j)=>{
    const ranges=lane.groups.map(g=>{
      const range=inspectGroup(tracks[0],tracks[j],g)
      for(const row of range.knots)Object.freeze(row)
      for(const row of range.retained)Object.freeze(row)
      Object.freeze(range.knots)
      Object.freeze(range.retained)
      return Object.freeze(range)
    })
    for(let k=1;k<ranges.length;k++)if(ranges[k].ai<=ranges[k-1].aj||ranges[k].bi<=ranges[k-1].bj)
      throw Error('标记组必须在两侧都按原行序排列且互不重叠。')
    return Object.freeze(ranges)
  })
  // 配置仅含固定 ASCII 字段和数字，字节长度等于字符串长度。
  return register(plan,records,{tracks,cursor,groups:Object.freeze(groups),recordBytes,
    headerBytes:JSON.stringify(plan).length})
}

// 交接时只保留选中通道。即使副本改过文件名、来源类型或起点说明，
// 也不能靠这些元数据把完全相同的读数当作两个独立来源。
function sameReadings(a:ReturnType<typeof indexTrack>,b:ReturnType<typeof indexTrack>){
  if(a.summary.unit!==b.summary.unit||a.points.length!==b.points.length)return false
  for(let i=0;i<a.points.length;i++){
    const x=a.points[i],y=b.points[i]
    if(x.line!==y.line||x.time!==y.time||x.value!==y.value||!!x.cut!==!!y.cut||x.sequence!==y.sequence)
      return false
  }
  return true
}

// 仅在创建或导入时解码。外来文件须二次编码比对规范形式，本地编码结果已是规范形式。
function assemble(plan:Plan,records:string[],external:boolean):Study{
  if(records.length!==plan.lanes.length)throw invalid()
  const recordBytes=records.reduce((n,s)=>n+1+sizeOf(s),0)
  checkBudget(JSON.stringify(plan).length,recordBytes)
  const tracks=records.map((record,i)=>{
    const source=decodeSourceFile(record),d=plan.lanes[i]
    const points=source.channels[0].points
    if(source.channels.length!==1||points.length!==d.count||
       points.some(p=>p.receivedMs!==undefined)||(external&&encodeSourceFile(source)!==record))
      throw Error('只接受规范的单通道 .relayio v1 环境读数。')
    for(const p of points)Object.freeze(p)
    Object.freeze(points)
    return indexTrack({...d,source})
  })
  for(let i=1;i<tracks.length;i++)for(let j=0;j<i;j++)
    if(sameReadings(tracks[i],tracks[j]))
      throw Error('来源 '+slotAt(i)+' 的选中读数与 '+slotAt(j)+' 重复，请更换通道或来源。')
  return link(plan,Object.freeze(records),recordBytes,Object.freeze(tracks))
}

// 只允许修改标记和预算。必要时重算该来源的断段位置，不重新读取点或生成记录文本。
function revise(study:Study,plan:Plan):Study{
  const {tracks,recordBytes}=examine(study)
  const updated=tracks.map((t,i)=>plan.lanes[i].maxGapMs===t.summary.maxGapMs?
    t:t.withGap(plan.lanes[i].maxGapMs))
  return link(plan,study.records,recordBytes,Object.freeze(updated))
}

// 只分享选中通道。先用完整来源的物理首行确定起始偏移，随后才让 .relayio 重新归零。
export function createStudy(selected:readonly Selection[],policy:Policy,cursorLine?:number):Study{
  if(!Array.isArray(selected)||selected.length<2||selected.length>limits.slots)throw invalid()
  if(new Set(selected.map(s=>s.source)).size!==selected.length)throw Error('不能把同一快照选作多个来源。')
  const lanes=Array.from(selected,(s:Selection,i)=>{
    const ch=s.source.channels[s.channel]
    if(!Number.isInteger(s.channel)||!ch?.points.length||ch.current!==null||
       s.source.channels.length>sourceFileLimits.channels)throw invalid()
    const origin=s.source.channels.filter(c=>c.points.length).map(c=>c.points[0])
      .reduce((p,q)=>q.line<p.line?q:p).time
    return {slot:slotAt(i),quantity:s.quantity,firstMs:ch.points[0].time-origin,maxGapMs:s.maxGapMs,
      count:ch.points.length,groups:s.groups??[]}
  })
  const plan=planOf({format:'relay-cooperation',version:1,model:'affine-ms-1',
    cursorLine:cursorLine??selected[0].source.channels[selected[0].channel].points[0].line,policy,lanes})
  for(const [i,s] of selected.entries()){
    const issue=sourceProblem(s.source)
    if(issue)throw Error(issue)
    // 交接后不再存在未选通道，所以完整快照相同、所选通道不同的副本只能在这里识别。
    for(let j=0;j<i;j++)if(s.channel!==selected[j].channel&&sameSnapshot(s.source,selected[j].source))
      throw Error('不能从同一份快照的副本中选择多个通道作为不同来源。')
  }
  const records=selected.map(({source,channel}:Selection)=>{
    const ch=source.channels[channel]
    const points=ch.points.map(({line,time,value,cut,sequence})=>({line,time,value,cut,sequence}))
    return encodeSourceFile({...source,channels:[{...ch,points}]})
  })
  return assemble(plan,records,false)
}

export function hasHandoffDigest(){
  return typeof globalThis.crypto?.subtle?.digest==='function'
}
async function checksum(body:Uint8Array<ArrayBuffer>){
  if(!hasHandoffDigest())throw Error('当前环境不支持 SHA-256 文件校验。仍可在本机编辑和查看。')
  try{
    const bytes=new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',body))
    return Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('')
  }catch{throw Error('未能完成交接包的 SHA-256 校验。')}
}

export async function encodeStudy(study:Study):Promise<Uint8Array<ArrayBuffer>>{
  examine(study)
  const body=utf8.encode([JSON.stringify(study.plan),...study.records].join('\n'))
  const result=new Uint8Array(preamble+body.length)
  result.set(utf8.encode(prefix+await checksum(body)+'\n'))
  result.set(body,preamble)
  return result
}

export async function decodeStudy(input:Uint8Array):Promise<Study>{
  if(!(input instanceof Uint8Array)||input.byteLength<=preamble)throw invalid()
  if(input.byteLength>limits.bytes)throw tooBig()
  // 跨过 await 之前取得自有字节，避免调用方随后修改原数组。
  const bytes=new Uint8Array(input),body=bytes.subarray(preamble)
  const decode=(part:Uint8Array)=>{
    try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(part)}
    catch{throw Error('交接包必须是有效的 UTF-8。')}
  }
  if(decode(bytes.subarray(0,preamble))!==prefix+await checksum(body)+'\n')
    throw Error('交接包摘要不符或版本不受支持。')
  const end=body.indexOf(10)
  if(end<1||end>limits.headerBytes)throw tooBig()
  const header=decode(body.subarray(0,end))
  let raw:unknown
  try{raw=JSON.parse(header)}catch{throw invalid()}
  const plan=planOf(raw)
  // 配置为固定顺序的紧凑 JSON。重建后逐字比较，拒绝重复键、转义、非规范数字和隐藏内容。
  if(JSON.stringify(plan)!==header)throw invalid()
  const records:string[]=[]
  let start=end+1
  for(let i=0;i<plan.lanes.length;i++){
    const next=body.indexOf(10,start)
    if((next<0)!==(i===plan.lanes.length-1))throw invalid()
    records.push(decode(body.subarray(start,next<0?body.length:next)))
    start=next+1
  }
  return assemble(plan,records,true)
}

function placeCursor(study:Study,line:number,history:boolean):Study{
  const index=examine(study),cursor=index.tracks[0].byLine.get(line)
  if(cursor===undefined)throw Error('参考游标行不存在。')
  if(cursor===index.cursor)return study
  const headerBytes=index.headerBytes+String(line).length-String(study.plan.cursorLine).length
  if(headerBytes>limits.headerBytes||headerBytes+index.recordBytes+preamble>limits.bytes)
    throw Error(history?'目标版本已满，当前游标行号过长，历史仍保留。请先移到较短的行号后重试。':
      '交接包已满，新行号需要更多字节，游标仍在原处。请减少标记或读数后再试。')
  const plan=Object.freeze({...study.plan,cursorLine:line})
  return register(plan,study.records,{...index,cursor,headerBytes})
}

export function withCursor(study:Study,line:number):Study{
  return placeCursor(study,line,false)
}

// 仅在本地内存保留撤销记录。每次变更先整体验证，失败不改变当前配置。
export class PairEditor{
  #active:Study
  #past:Study[]=[]
  #future:Study[]=[]
  constructor(study:Study){
    examine(study)
    this.#active=study
  }
  get current(){return this.#active}
  get canUndo(){return this.#past.length>0}
  get canRedo(){return this.#future.length>0}

  #commit(raw:unknown){
    const plan=planOf(raw)
    if(JSON.stringify(plan)===JSON.stringify(this.#active.plan))return this.#active
    const next=revise(this.#active,plan)
    this.#past.push(this.#active)
    if(this.#past.length>limits.history)this.#past.shift()
    this.#future=[]
    return this.#active=next
  }
  #move(from:Study[],to:Study[]){
    if(!from.length)return this.#active
    // 移动查看位置本身不进入编辑历史，也不清空重做栈。
    const next=placeCursor(from[from.length-1],this.#active.plan.cursorLine,true)
    from.pop()
    to.push(this.#active)
    return this.#active=next
  }
  undo(){return this.#move(this.#past,this.#future)}
  redo(){return this.#move(this.#future,this.#past)}
  setCursor(line:number){return this.#active=withCursor(this.#active,line)}
  setPolicy(update:Partial<Policy>){
    const {plan}=this.#active
    return this.#commit({...plan,policy:{...plan.policy,...update}})
  }
  setGap(slot:Slot,maxGapMs:number){
    const {plan}=this.#active
    if(!plan.lanes.some(l=>l.slot===slot))throw invalid()
    return this.#commit({...plan,lanes:plan.lanes.map(l=>l.slot===slot?{...l,maxGapMs}:l)})
  }
  replace(slot:Exclude<Slot,'A'>,groups:readonly Group[]){
    const {plan}=this.#active
    const index=plan.lanes.findIndex(l=>l.slot===slot)
    if(index<1)throw invalid()
    return this.#commit({...plan,lanes:plan.lanes.map((l,i)=>i===index?{...l,groups}:l)})
  }
  setBudget(slot:Exclude<Slot,'A'>,index:number,maxSeparationMs:number|null){
    const groups=this.#active.plan.lanes.find(l=>l.slot===slot)?.groups
    if(!groups||!Number.isInteger(index)||!groups[index])throw invalid()
    const {anchors,checks}=groups[index]
    const next:Group=maxSeparationMs===null?{anchors,checks}:{anchors,checks,maxSeparationMs}
    return this.replace(slot,groups.map((g,i)=>i===index?next:g))
  }
  remove(slot:Exclude<Slot,'A'>,group:number,role:'anchors'|'checks',index:number){
    const lane=this.#active.plan.lanes.find(l=>l.slot===slot)
    const g=lane?.groups[group]
    if(!lane||!g||!Number.isInteger(group)||!Number.isInteger(index)||
       (role!=='anchors'&&role!=='checks')||!g[role][index])throw invalid()
    const groups=[...lane.groups]
    const kept=g[role].filter((_,i)=>index!==i)
    if(role==='checks')groups[group]={...g,checks:kept}
    else if(kept.length)groups[group]={...g,anchors:kept,checks:[]} // 标记改变后必须重新复核
    else groups.splice(group,1)
    return this.replace(slot,groups)
  }
}
