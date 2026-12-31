// 在 relay 目录运行 node --experimental-strip-types lab/scale25.mjs。
// 只有显式指定 --out <已存在的空目录> 才会写入六个合成文件，不覆盖已有文件。
import assert from 'node:assert/strict'
import {lstat,readdir,realpath,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createStudy,decodeStudy,encodeStudy,examine,limits,PairEditor} from '../project/app/src/coop/handoff.ts'
import {addSource,prepareChoices} from '../project/app/src/coop/selection.ts'
import {environment,rules,sampleStudy,selections} from '../project/app/src/coop/sample.ts'
import {timeline} from '../project/app/src/coop/timeline.ts'
import {decodeSourceFile,encodeSourceFile} from '../project/app/src/io/sourceFile.ts'

const first=1_000_000,seq=2_000_000_000
const elapsed=start=>Number((performance.now()-start).toFixed(2))

function data(n,value){
  const mark=i=>({referenceLine:first+i,localLine:first+i,uncertaintyMs:.1})
  return Array.from({length:4},(_,slot)=>({
    quantity:'temperature',channel:0,maxGapMs:250,
    groups:slot?[{anchors:[mark(0),mark(n-1)],checks:[mark(n>>>1)],maxSeparationMs:4}]:[],
    source:{kind:'serial',origin:'demo',name:'合成温度',identity:'示例',clock:'独立',status:'离线',note:'',events:[],
      channels:[{id:'t',name:'温度',unit:'°C',current:null,points:Array.from({length:n},(_,i)=>({
        time:i*100,line:first+i,sequence:seq+i,value:value(slot*n+i)
      }))}]}
  }))
}

// 三行规范小样给出固定开销，每增加一行只增加一个逗号和一个元组。
// 行号和序号的十进制宽度固定，调整合成温度的小数位，让总计精确等于字节上限。
export async function capacityInput({wideEnd=false}={}){
  const n=limits.points/4
  const small=await encodeStudy(createStudy(data(3,i=>Math.floor(i/3)),rules))
  let projected=small.length+4*(String(n).length-1)
  for(let i=3;i<n;i++)projected+=4*(1+JSON.stringify([i*100,0,first+i,0,seq+i]).length)
  // 宽行号反例会把 A 的末行和另三组标记各增长一字节。
  const extra=limits.bytes-projected-(wideEnd?4:0)
  const short=1+Math.floor(extra/limits.points),add=extra%limits.points
  const temperature=len=>{
    const v=Number('20.'+'1'.repeat(len-3))
    assert.equal(String(v).length,len)
    return v
  }
  const x=temperature(short),y=temperature(short+1)
  const input=data(n,i=>(i<add?y:x)+Math.floor(i/n))
  if(wideEnd){
    input[0].source.channels[0].points[n-1].line=10_000_000
    for(const s of input.slice(1))s.groups[0].anchors[1].referenceLine=10_000_000
  }
  return input
}

async function capacity(){
  const input=await capacityInput()
  const start=performance.now()
  const study=createStudy(input,rules),index=examine(study)
  const createMs=elapsed(start)
  const bytes=await encodeStudy(study)
  assert.equal(bytes.length,limits.bytes)
  const total=index.tracks.reduce((n,t)=>n+t.points.length,0)
  assert.equal(total,limits.points)
  const editor=new PairEditor(study),t=timeline(study)
  assert.throws(()=>editor.setBudget('B',0,40),/容量不足/)
  const b=structuredClone(study.plan.lanes[1].groups[0])
  b.checks.push({referenceLine:first+60_000,localLine:first+60_000,uncertaintyMs:.1})
  assert.throws(()=>editor.replace('B',[b]),/容量不足/)
  assert.equal(editor.current,study)
  assert.equal(editor.canUndo,false)
  const cursorStart=performance.now()
  for(let i=0;i<1000;i++){
    const at=i===999?t.count-1:(i*7919)%t.count
    const moved=editor.setCursor(first+at),view=timeline(moved)
    assert.equal(view.reports,t.reports)
    assert.equal(view.initial.reference.index,at)
    assert.equal(moved.records,study.records)
    assert.equal(examine(moved).tracks,index.tracks)
  }
  const cursorMs=elapsed(cursorStart)
  const editStart=performance.now()
  for(let i=0;i<32;i++)editor.setBudget('B',0,i%2?4:3)
  for(let i=0;i<32;i++)assert.ok(timeline(editor.undo()).initial.jointWithinBudget)
  for(let i=0;i<32;i++)assert.ok(timeline(editor.redo()).initial.jointWithinBudget)
  assert.equal(editor.current.records,study.records)
  assert.equal(examine(editor.current).tracks[0],index.tracks[0])
  const editMs=elapsed(editStart)
  const scanStart=performance.now()
  let complete=0
  for(let i=0;i<t.count;i++)complete+=Number(t.frame(i).jointWithinBudget)
  const scanMs=elapsed(scanStart)
  assert.equal(complete,75_000)
  const reloaded=await decodeStudy(bytes)
  assert.deepEqual(await encodeStudy(reloaded),bytes)
  assert.deepEqual(timeline(reloaded).frame(t.count-1),t.frame(t.count-1))
  return {bytes,report:{total,bytes:bytes.length,complete,createMs,cursor1000Ms:cursorMs,
    editUndoRedo32Ms:editMs,scanMs,roundTrip:true,extraByteRejected:true,extraMarkRejected:true}}
}

function budgets(){
  const mark=line=>({referenceLine:line,localLine:line,uncertaintyMs:0})
  const lanes=[10,8,12].map((mid,j)=>{
    const points=[0,5,mid,20].map((time,i)=>({time,line:i+1,value:20+j+i/8}))
    const channel={id:'t',name:'温度',unit:'°C',current:null,points}
    return {source:{...environment(0),channels:[channel]},channel:0,quantity:'temperature',maxGapMs:30,
      groups:j?[{anchors:[mark(1),mark(4)],checks:[mark(2)]}]:[]}
  })
  const editor=new PairEditor(createStudy(lanes,{...rules,minSpanMs:1,wanderMs:0,maxSeparationMs:3},3))
  const frame=()=>timeline(editor.current).initial
  const f=frame()
  assert.ok(f.peers.every(p=>p.ok))
  assert.ok(Math.abs(f.jointBoundMs-4)<1e-8)
  assert.equal(f.jointWithinBudget,false)
  editor.setPolicy({maxSeparationMs:5})
  assert.equal(frame().jointWithinBudget,true)
  editor.setBudget('B',0,1)
  assert.deepEqual(frame().peers.map(p=>p.ok),[false,true])
  editor.undo()
  assert.equal(frame().jointWithinBudget,true)
  return {jointBoundMs:Number(f.jointBoundMs.toFixed(6)),global3:false,global5:true,groupB1:false}
}

async function ordinary(){
  const files=new Map(),chosen=selections()
  let rows=[]
  for(const [i,s] of chosen.entries()){
    const name='environment'+'ABCD'[i]+'.relayio'
    const data=encodeSourceFile(s.source)
    files.set(name,data)
    rows=addSource(rows,decodeSourceFile(data),name)
    assert.equal(rows[i].channel,s.channel)
  }
  const selected=prepareChoices(rows.map((r,i)=>({...r,quantity:chosen[i].quantity})))
  assert.throws(()=>addSource([rows[0]],structuredClone(rows[0].source),'重复'),/相同/)
  const blank=createStudy(selected,rules)
  assert.ok(timeline(blank).initial.peers.every(p=>!p.ok&&p.reason==='insufficient'))
  const study=createStudy(selected.map((s,i)=>({...s,groups:chosen[i].groups})),rules,8)
  const bytes=await encodeStudy(study)
  assert.deepEqual(bytes,await encodeStudy(sampleStudy()))
  assert.deepEqual(await encodeStudy(await decodeStudy(bytes)),bytes)
  const damaged=bytes.slice()
  damaged[damaged.length-2]^=1
  await assert.rejects(decodeStudy(damaged),/摘要/)
  const reverted=structuredClone(chosen)
  reverted[1].groups[0].anchors.reverse()
  assert.throws(()=>createStudy(reverted,rules))
  files.set('environment.relaycoop',bytes)
  return files
}

async function destination(args){
  if(!args.length)return null
  if(args.length!==2||args[0]!=='--out'||!args[1].trim())
    throw Error('用法为 node --experimental-strip-types lab/scale25.mjs [--out <已存在的空目录>]')
  const path=resolve(args[1]),stat=await lstat(path)
  if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('请选择已有的普通空目录。')
  const out=await realpath(path)
  if((await readdir(out)).length)throw Error('输出目录已有内容，请选择新的空目录。')
  return out
}

async function main(){
  const out=await destination(process.argv.slice(2))
  const files=await ordinary()
  const checks=budgets()
  const {bytes,report}=await capacity()
  files.set('capacity.relaycoop',bytes)
  if(out)for(const [name,value] of files)await writeFile(join(out,name),value,{flag:'wx'})
  console.log(JSON.stringify({capacity:report,budgets:checks,environmentSources:4,
    filesWritten:out?[...files.keys()]:[]}))
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  main().catch(error=>{console.error(error.message);process.exitCode=1})
}
