import test from 'node:test'
import assert from 'node:assert/strict'
import {addSource,duplicateSelection,gapValue,hasMarkingRoom,prepareChoices,readBatch,sameSnapshot,setReference,sourceProblem,
  trackPreview,type Draft} from '../src/coop/selection.ts'
import {createStudy,encodeStudy} from '../src/coop/handoff.ts'
import {decodeSourceFile,encodeSourceFile,sourceFileLimits} from '../src/io/sourceFile.ts'
import {processObservation} from '../src/io/observation.worker.ts'
import type {SourcePoint,SourceSnapshot} from '../src/io/sourceData.ts'

const policy={minSpanMs:1,maxDriftPpm:100,maxResidualMs:1,wanderMs:0,maxSeparationMs:2}
const points=(n:number,offset=0):SourcePoint[]=>Array.from({length:n},(_,i)=>({
  line:i+3,time:offset+i*100,value:20+i/10
}))
function snapshot(unit='°C',data:readonly SourcePoint[]=points(5)):SourceSnapshot{
  return {
    kind:'text',origin:'snapshot',name:'私人传感器',clock:'私人时钟',note:'私人备注',status:'离线',
    events:[{message:'私人事件',alert:false}],identity:'private-path',
    channels:[{name:'私人读数',unit,id:'private-id',points:data,current:null}]
  }
}
function chosen(unit='°C',data:readonly SourcePoint[]=points(5)):Draft{
  const row=addSource([],snapshot(unit,data),'私人文件.relayio')[0]
  return {...row,quantity:unit==='lx'?'illuminance':unit==='%'?'humidity':'temperature'}
}
const toFile=(s:SourceSnapshot,name='本地.relayio')=>new File([encodeSourceFile(s)],name)
const read=async(file:File,signal:AbortSignal)=>{
  const reply=await processObservation({kind:'import',bytes:await file.slice().arrayBuffer()},signal)
  if(reply.kind!=='import')throw Error(reply.kind==='error'?reply.message:'无法导入')
  return reply.source
}

test('未确认物理量、未知单位、空读数和实时来源均不能创建',()=>{
  const s=snapshot(),c=s.channels[0]
  for(const source of [{...s,origin:'live' as const},{...s,kind:'pad' as const},{...s,channels:[]},
    {...s,channels:[{...c,current:0}]},snapshot('V'),snapshot(''),snapshot('℃'),snapshot(' C '),snapshot('lx',[])])
    assert.ok(sourceProblem(source))
  for(const data of [[{line:0,time:0,value:1}], [...points(3),...points(1)],
    [{line:1,time:NaN,value:1}],[{line:1,time:0,value:Infinity}],[{line:1,time:0,value:1,sequence:-1}]]){
    assert.throws(()=>addSource([],snapshot('°C',data),'a'),/无效/)
  }
  const pending=addSource([],s,'A')[0]
  assert.equal(pending.quantity,'')
  assert.throws(()=>prepareChoices([pending,chosen('%')]),/物理量/)
  assert.throws(()=>prepareChoices([{...pending,quantity:'humidity'},chosen('%')]),/物理量/)
  assert.throws(()=>prepareChoices([{...chosen(),channel:4},chosen('%')]),/物理量/)
})

test('2 至 4 份明确通道，单位原样保留，不生成对时标记',()=>{
  for(const unit of ['C','°C','°F','K','%','lx']){
    const rows=[chosen(unit),chosen(unit==='%'?'lx':'%')]
    const choices=prepareChoices(rows)
    assert.equal(choices[0].source,rows[0].source)
    assert.equal(choices[0].source.channels[0].unit,unit)
    assert.deepEqual(Object.keys(choices[0]).sort(),['channel','maxGapMs','quantity','source'])
    assert.ok(createStudy(choices,policy).plan.lanes.every(lane=>lane.groups.length===0))
  }
  const rows=['C','°C','lx','%'].map(u=>chosen(u))
  assert.equal(prepareChoices(rows).length,4)
  assert.throws(()=>addSource(rows,snapshot('°F'),'第五份'),/4/)
  assert.throws(()=>prepareChoices(rows.slice(0,1)),/2 至 4/)
  assert.throws(()=>prepareChoices([...rows,chosen('K')]),/2 至 4/)
})

test('相同读数的改名副本、导出后重新归零的文件和重复引用均会拒绝',()=>{
  const a=chosen('C',points(6,123456))
  const copy=decodeSourceFile(encodeSourceFile(a.source))
  assert.equal(sameSnapshot(a.source,copy),true)
  assert.throws(()=>addSource([a],copy,'另一个名字'),/来源 A/)
  assert.throws(()=>addSource([a],a.source,'同名'),/来源 A/)
  assert.throws(()=>prepareChoices([a,{...a,label:'改名'}]),/重复/)
  const b=chosen('C',points(5))
  const original=Object.freeze([a,b])
  const next=setReference(original,1)
  assert.deepEqual(next,[b,a])
  assert.deepEqual(original,[a,b])
  assert.throws(()=>addSource(original,b.source,'替换',0),/来源 B/)
  assert.equal(addSource(original,snapshot('lx'),'替换',0)[1],b)
})

test('通道范围使用同一来源的物理首行，分享包不包含原名称、备注、到达时间及其他通道',async()=>{
  const original=snapshot('lx',[{time:200,line:2,value:9999999}])
  const other=snapshot('°C',points(4,10).map((p,i)=>({...p,receivedMs:300+i,rawTime:'private-time'})))
  const source:SourceSnapshot={...other,kind:'serial',channels:[...original.channels,...other.channels]}
  const next={...chosen(),source,channel:1}
  const {track,originLine}=trackPreview(source,1)
  assert.equal(originLine,2)
  assert.equal(track.summary.startMs,-190)
  assert.equal(track.summary.endMs,110)
  const study=createStudy(prepareChoices([next,chosen('%')]),policy)
  assert.equal(study.plan.lanes[0].firstMs,-190)
  assert.equal(study.plan.cursorLine,3)
  assert.doesNotMatch(new TextDecoder().decode(await encodeStudy(study)),/私人|private|9999999|receivedMs/)
  assert.equal(source.channels.length,2)
  assert.equal(source.channels[1].points[0].receivedMs,300)
})

test('原始切点与序号异常同一行只断一次，回绕、重复、倒序、长间隔与可改阈值与回放一致',()=>{
  const data=[0,100,200,200,100,200,300,400,1500].map((time,i)=>({
    time,line:i+10,value:12,cut:i===2,sequence:[0xffffffff,0,3,4,5,6,7,8,9][i]
  }))
  const {track}=trackPreview(snapshot('C',data),0)
  assert.equal(track.segmentAt(1),0)
  assert.equal(track.segmentAt(2),1)
  assert.deepEqual(track.summary.reasons,{cut:1,reversal:1,duplicate:1,gap:1,sequence:1})
  assert.equal(track.summary.segments,5)
  assert.equal(track.withGap(90).summary.segments,9)
  assert.equal(track.summary.segments,5)
  for(const text of ['','0','-1','1e3','NaN','2ms','Infinity','9007199254740992'])assert.equal(gapValue(text),null)
  assert.equal(gapValue(' 0.125 '),.125)
  assert.throws(()=>prepareChoices([{...chosen(),gap:'0'},chosen('%')]),/间隔/)
})

test('选择总量按选中的通道累计，超 30 万条不提交',()=>{
  const rows=[chosen('C',points(150000)),chosen('%',points(150000))]
  assert.equal(prepareChoices(rows).length,2)
  assert.throws(()=>prepareChoices([...rows,chosen('lx')]),/300,000/)
})

test('按顺序读取 ArrayBuffer，先预检整个文件列表，不在失败时保留前面的文件',async()=>{
  const signal=new AbortController().signal
  const file=toFile(snapshot('°C'),'第一份.RELAYIO'),b=toFile(snapshot('%'))
  let concurrent=0,peak=0,calls=0
  const loader=async(f:File,s:AbortSignal)=>{
    calls++;peak=Math.max(peak,++concurrent)
    try{return await read(f,s)}finally{concurrent--}
  }
  const base=Object.freeze([chosen('lx')])
  for(const bad of [new File([],'空.relayio'),new File(['{}'],'a.csv'),
    {name:'大文件.relayio',size:sourceFileLimits.bytes+1} as File]){
    await assert.rejects(readBatch(base,[file,bad],signal,loader),/relayio|12 MiB|非空/)
  }
  await assert.rejects(readBatch(base,[file,b,b,b],signal,loader),/最多/)
  assert.equal(calls,0)
  const result=await readBatch(base,[file,b],signal,loader)
  assert.equal(peak,1)
  assert.deepEqual(result.map(r=>r.source.channels[0].unit),['lx','°C','%'])
  assert.equal(result[1].quantity,'')
  await assert.rejects(readBatch(base,[file,file],signal,loader),/第 2 份.*来源 B/)
  await assert.rejects(readBatch(base,[file,new File(['invalid'],'坏.relayio')],signal,loader),/第 2 份/)
  await assert.rejects(readBatch(base,[file,b],signal,loader,0),/最多/)
  assert.equal(base.length,1)
  assert.equal((await readBatch(base,[b],signal,loader,0))[0].source.channels[0].unit,'%')
})

test('取消文件读取后丢弃迟到的结果，不读下一份，不修改原选择',async()=>{
  const job=new AbortController(),base=[chosen('%')],file=toFile(snapshot('C'))
  let calls=0
  const late=async()=>{calls++;job.abort();return snapshot('C')}
  await assert.rejects(readBatch(base,[file,file],job.signal,late),{name:'AbortError'})
  await assert.rejects(readBatch(base,[file],job.signal,late),{name:'AbortError'})
  assert.equal(calls,1)
  assert.equal(base.length,1)
})

test('首选同一段内具有三个可标记时刻的环境通道，无法复核的通道仍可预览',()=>{
  const short=snapshot('lx',points(1)).channels[0]
  const cut=snapshot('%',points(6).map((p,i)=>({...p,cut:i%2===0}))).channels[0]
  const repeated=snapshot('C',points(4).map((p,i)=>({...p,time:[0,0,100,200][i]}))).channels[0]
  const valid=snapshot('K',points(6).map((p,i)=>({...p,cut:i===2}))).channels[0]
  const source={...snapshot(),channels:[short,cut,repeated,valid]}
  assert.equal(hasMarkingRoom(trackPreview(source,1).track),false)
  assert.equal(hasMarkingRoom(trackPreview(source,2).track),false)
  assert.equal(hasMarkingRoom(trackPreview(source,3).track),true)
  const row=addSource([],source,'新来源')[0]
  assert.equal(row.channel,3)
  assert.equal(row.quantity,'')
  assert.equal(addSource([],{...source,channels:[short,cut,repeated]},'无完整段')[0].channel,1)
  assert.equal(addSource([],{...source,channels:[short]},'单点')[0].channel,0)
})

test('即使时钟起点、其他通道或来源类型不同，选中读数完全重复也不得确认',()=>{
  const original=points(6,2000)
  const first=chosen('C',original)
  const copy=snapshot('C',points(6,9000))
  const mixed:SourceSnapshot={...copy,kind:'serial',origin:'demo',channels:[
    snapshot('lx').channels[0],{...copy.channels[0],name:'其他名称'}
  ]}
  const second={...first,source:mixed,channel:1}
  assert.equal(sameSnapshot(first.source,second.source),false)
  assert.match(duplicateSelection([first.source.channels[0],mixed.channels[1]]),/来源 B.*A.*重复/)
  assert.throws(()=>prepareChoices([first,second]),/重复/)
  const changed={...second,channel:0,quantity:'illuminance' as const}
  assert.equal(prepareChoices([first,changed]).length,2)
  const rows=[...original]
  rows[2]={...rows[2],cut:true}
  assert.equal(duplicateSelection([first.source.channels[0],snapshot('C',rows).channels[0]]),'')
})
