import type {SourceChannel,SourceSnapshot} from '../io/sourceData.ts'
import {sourceFileLimits} from '../io/sourceFile.ts'
import {parseMs} from '../io/comparison.ts'
import {indexTrack,quantityForUnit,type Track} from './clock.ts'
import type {Selection} from './handoff.ts'

export const quantities={temperature:'温度',humidity:'湿度',illuminance:'光照'} as const
export const slots='ABCD'
const defaultGap=1500
export type Draft=Readonly<{
  source:SourceSnapshot;label:string;channel:number;quantity:Selection['quantity']|'';gap:string
}>
export const gapValue=(text:string)=>parseMs(text,false)||null

// 已有快照来自本页内存。文件还要先经过 .relayio v1 的完整解码器。
export function sourceProblem(source:SourceSnapshot){
  if(!['snapshot','demo'].includes(source.origin)||!['log','text','serial'].includes(source.kind))
    return '只支持已停止的环境日志、文本或串口快照。'
  if(!source.channels.length||source.channels.length>sourceFileLimits.channels)return '快照的通道数量无效。'
  let total=0,available=false
  for(const channel of source.channels){
    if(channel.current!==null||!channel.points.length)return '请先停止采集并保留有读数的快照。'
    if((total+=channel.points.length)>sourceFileLimits.points)return '单份快照最多 300,000 条读数。'
    if(quantityForUnit(channel.unit))available=true
    let previous=0
    for(const p of channel.points){
      if(!Number.isInteger(p.line)||p.line<=previous||p.line>0x7fffffff||
         !Number.isFinite(p.time)||Math.abs(p.time)>Number.MAX_SAFE_INTEGER||!Number.isFinite(p.value)||
         (p.cut!==undefined&&typeof p.cut!=='boolean')||
         (p.sequence!==undefined&&(source.kind==='log'||!Number.isInteger(p.sequence)||p.sequence<0||p.sequence>0xffffffff)))
        return '存在无效读数或时间，原行号必须严格递增。'
      previous=p.line
    }
  }
  return available?'':'没有可用的环境通道。温度支持 °C、C、°F 或 K，湿度用 %，光照用 lx。'
}

function firstPoint(source:SourceSnapshot){
  return source.channels.map(c=>c.points[0]).reduce((a,b)=>b.line<a.line?b:a)
}

function earliest(channels:readonly SourceChannel[]){
  let t=Infinity
  for(const c of channels)for(const p of c.points)t=Math.min(t,p.time)
  return t
}
function equalReadings(a:SourceChannel,b:SourceChannel,ta:number,tb:number){
  if(a.unit!==b.unit||a.points.length!==b.points.length)return false
  return a.points.every((p,i)=>{
    const q=b.points[i]
    return p.line===q.line&&p.time-ta===q.time-tb&&p.value===q.value&&
      !!p.cut===!!q.cut&&p.sequence===q.sequence
  })
}

// 重命名或从本页重新导出的快照不能占两个位置。不通过读数猜测跨来源的时钟关系。
export function sameSnapshot(a:SourceSnapshot,b:SourceSnapshot){
  if(a===b)return true
  if(a.kind!==b.kind||a.origin!==b.origin||a.channels.length!==b.channels.length)return false
  if(a.channels.some((c,i)=>c.unit!==b.channels[i].unit||c.points.length!==b.channels[i].points.length))return false
  const ta=earliest(a.channels),tb=earliest(b.channels)
  return a.channels.every((c,i)=>equalReadings(c,b.channels[i],ta,tb))
}

// 两份快照可以有不同的背景通道。交接层只会看到各自归零后的选中通道。
export function duplicateSelection(channels:readonly SourceChannel[]){
  for(let i=1;i<channels.length;i++)for(let j=0;j<i;j++){
    const a=channels[i],b=channels[j]
    if(a&&b&&a.unit===b.unit&&a.points.length===b.points.length&&
       equalReadings(a,b,earliest([a]),earliest([b])))
      return '来源 '+slots[i]+' 的读数与 '+slots[j]+' 重复，请更换通道或来源。'
  }
  return ''
}

export function hasMarkingRoom(track:Track){
  let count=0
  for(let i=0;i<track.points.length;i++){
    if(i&&track.segmentAt(i)!==track.segmentAt(i-1))count=0
    if(!track.duplicateAt(i)&&++count>=3)return true
  }
  return false
}

// 按原通道顺序优先预览同段内能放两对锚点和一次复核的通道。物理量仍由用户确认。
function initialChannel(source:SourceSnapshot){
  let first=-1,three=-1
  for(const [i,ch] of source.channels.entries()){
    if(!quantityForUnit(ch.unit))continue
    if(first<0)first=i
    if(ch.points.length<3)continue
    if(three<0)three=i
    try{if(hasMarkingRoom(trackPreview(source,i).track))return i}
    catch{continue}
  }
  return three<0?first:three
}

export function addSource(rows:readonly Draft[],source:SourceSnapshot,label:string,replace?:number):readonly Draft[]{
  if(replace!==undefined&&!rows[replace])throw Error('要更换的来源已移除。')
  if(replace===undefined&&rows.length>=slots.length)throw Error('最多选择 4 份来源。')
  const issue=sourceProblem(source)
  if(issue)throw Error(issue)
  const used=rows.findIndex(r=>sameSnapshot(r.source,source))
  if(used>=0)throw Error('读数与来源 '+slots[used]+' 相同，请选择另一份快照。')
  const channel=initialChannel(source)
  // 固定的分段上限可编辑，不表示任何两份时钟已同步。
  const draft:Draft={source,label,channel,gap:String(defaultGap),quantity:''}
  if(replace===undefined)return [...rows,draft]
  return rows.map((r,i)=>i===replace?draft:r)
}

export function setReference(rows:readonly Draft[],index:number){
  if(!rows[index])throw Error('请选择有效的参考来源。')
  return rows.map((r,i)=>i===index?rows[0]:i===0?rows[index]:r)
}

export function prepareChoices(rows:readonly Draft[]):readonly Selection[]{
  if(rows.length<2||rows.length>slots.length)throw Error('请选择 2 至 4 份来源。')
  const duplicate=duplicateSelection(rows.map(r=>r.source.channels[r.channel]))
  if(duplicate)throw Error(duplicate)
  let count=0
  return rows.map(({source,channel,quantity,gap},i)=>{
    const ch=source.channels[channel]
    const issue=sourceProblem(source)
    if(issue)throw Error(issue)
    if(rows.slice(0,i).some(r=>sameSnapshot(r.source,source)))throw Error('请移除重复的来源。')
    if(!Number.isInteger(channel)||!ch||!quantity||quantityForUnit(ch.unit)!==quantity)
      throw Error('请确认 '+slots[i]+' 通道的物理量和单位。')
    const maxGapMs=gapValue(gap)
    if(!maxGapMs)throw Error(slots[i]+' 的最大连续间隔须为正数。')
    if((count+=ch.points.length)>sourceFileLimits.points)throw Error('选定通道合计最多 300,000 条读数。')
    // 交给本机编码器时保留完整的来源引用，按物理首行确定时钟原点。
    // 本地显示的文件名不会放入 Selection。交接编码器仅投影选中通道的必要字段。
    return {source,channel,quantity,maxGapMs}
  })
}

// 文件先全部预检，再逐份读取。只有整批成功后才返回新的选择，不改动现有草案。
export async function readBatch(rows:readonly Draft[],files:readonly File[],signal:AbortSignal,
  read:(file:File,signal:AbortSignal)=>Promise<SourceSnapshot>,replace?:number){
  signal.throwIfAborted()
  const available=replace===undefined?slots.length-rows.length:1
  if(files.length<1||files.length>available)throw Error('本次最多可选 '+available+' 份快照。')
  for(const file of files){
    if(!/\.relayio$/i.test(file.name))throw Error('请选择 .relayio v1 快照。')
    if(!Number.isSafeInteger(file.size)||file.size<1||file.size>sourceFileLimits.bytes)
      throw Error('请选择非空快照，单份文件最多 12 MiB。')
  }
  let next=rows
  for(const [i,file] of files.entries()){
    signal.throwIfAborted()
    try{
      const source=await read(file,signal)
      signal.throwIfAborted()
      next=addSource(next,source,file.name.split(/[\\/]/).at(-1)!,replace)
    }catch(e){
      signal.throwIfAborted()
      throw Error('第 '+(i+1)+' 份文件未加入。'+(e instanceof Error?e.message:'无法读取快照，请重试。'))
    }
  }
  return next
}

export const reasonNames={cut:'原始切点',reversal:'时间倒序',duplicate:'重复时刻',gap:'长间隔',sequence:'序号不连续'}

// 与回放共用相同的分段规则。物理首行可来自另一个通道，不用最小时间代替。
export function trackPreview(source:SourceSnapshot,channel:number){
  const selected=source.channels[channel]
  const quantity=quantityForUnit(selected.unit)
  if(!quantity)throw Error('此通道缺少受支持的环境单位。')
  const origin=firstPoint(source)
  const track=indexTrack({source:{...source,channels:[selected]},quantity,
    firstMs:selected.points[0].time-origin.time,maxGapMs:defaultGap})
  return {track,originLine:origin.line}
}
