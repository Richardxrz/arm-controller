import test from 'node:test'
import assert from 'node:assert/strict'
import {Worker} from 'node:worker_threads'
import {once} from 'node:events'
import {decodeSourceFile,encodeSourceFile} from '../src/io/sourceFile.ts'
import {createStudy,decodeStudy,encodeStudy,PairEditor,limits,withCursor,hasHandoffDigest,examine,type Study} from '../src/coop/handoff.ts'
import {timeline} from '../src/coop/timeline.ts'
import {environment,selections,rules,sampleStudy,marks} from '../src/coop/sample.ts'

const text=new TextDecoder(),utf8=new TextEncoder()
function view(study:Study){
  const t=timeline(study)
  return {sources:t.sources,reports:t.reports,cursor:t.cursor,initial:t.initial,
    frames:Array.from({length:t.count},(_,i)=>t.frame(i))}
}
// 给故意构造的错误样例计算正确摘要，确认格式校验不会被摘要检查替代。
async function pack(body:string|Uint8Array){
  const bytes=typeof body==='string'?utf8.encode(body):new Uint8Array(body)
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  const head=utf8.encode('RELAYCOOP1 '+Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('')+'\n')
  const result=new Uint8Array(head.length+bytes.length)
  result.set(head);result.set(bytes,head.length)
  return result
}
const assemble=(s:Study,header:string,records:readonly string[]=s.records)=>pack([header,...records].join('\n'))

test('真实 .relayio v1 编解码链路仅保留选中环境通道，不泄露未选内容、名字、路径或绝对时间',async()=>{
  const selected=selections()
  const original=createStudy(selected.map((x,i)=>{
    const s=environment(i)
    const channels=s.channels.map((ch,j)=>({...ch,id:'fixture-channel',name:'用户自定义名称',
      points:ch.points.map((p,n)=>({...p,time:p.time+1_893_456_000_000,value:j?p.value:987654321,
        rawValue:'fixture-reading',rawTime:'fixture-time',receivedMs:i===1?n*10:undefined}))}))
    return {...x,source:{...s,name:'fixture-device',identity:'fixture-source',status:'fixture-status',
      clock:'fixture-clock',note:'/fixtures/synthetic/temperature.csv',events:[{message:'fixture-event',alert:false}],channels}}
  }),rules,8)
  const study=sampleStudy(),bytes=await encodeStudy(study)
  assert.deepEqual(await encodeStudy(original),bytes)
  const body=text.decode(bytes)
  assert.doesNotMatch(body,/fixture|synthetic|\.csv|1893456|未选通道|用户自定义|987654321|receivedMs|rawTime|rawValue/)
  const rows=body.split('\n')
  assert.equal(rows.length,6)
  assert.deepEqual(rows.slice(2),study.records)
  for(const record of study.records){
    const source=decodeSourceFile(record)
    assert.equal(source.channels.length,1)
    assert.equal(source.origin,'demo')
    assert.ok(source.channels[0].points.every(p=>p.receivedMs===undefined))
    assert.equal(encodeSourceFile(source),record)
  }
  assert.equal(decodeSourceFile(study.records[1]).channels[0].points[0].sequence,100)
})

test('物理首行在未分享通道时仍保留首条偏移、负值、复位和各自的时基',async()=>{
  const t=timeline(await decodeStudy(await encodeStudy(sampleStudy())))
  assert.deepEqual(t.sources.map(s=>s.firstMs),[137.25,-190,1250.5,500.75])
  assert.deepEqual(t.sources.map(s=>s.quantity),['temperature','temperature','humidity','illuminance'])
  const selected=selections()
  for(const [j,s] of t.sources.entries()){
    const channels=selected[j].source.channels
    for(const [i,p] of channels[1].points.entries()){
      const local=t.sample(s.slot,i)
      assert.equal(local.localMs,p.time-channels[0].points[0].time)
      assert.equal(local.line,p.line)
      assert.equal(local.value,p.value)
    }
  }
  assert.equal(t.initial.reference.line,8)
  assert.equal(t.initial.reference.localMs,4137.25)
  assert.equal(t.sample('B',4).localMs,3810.5)
  assert.equal(t.sample('C',6).cutBefore,true)
  assert.equal(t.sample('D',6).cutBefore,true)
  assert.equal(t.sample('D',6).localMs,500.75)
  assert.ok(t.initial.jointWithinBudget)
  const [b,c,d]=t.initial.peers
  assert.ok(b.ok&&c.ok&&d.ok)
  assert.equal(b.valueDelta,.25)
  assert.equal(c.valueDelta,null)
  assert.equal(d.valueDelta,null)
  assert.ok(t.frame(6).peers.every((p,i)=>p.ok&&p.group===(i?1:0)))
})

test('独立接收端仅凭交接字节还原所有帧、游标、时钟报告并逐字节重编码',async()=>{
  const study=withCursor(sampleStudy(),12),wire=await encodeStudy(study)
  const worker=new Worker(new URL('./coopFixtures/receiver.ts',import.meta.url),{workerData:wire})
  const exit=once(worker,'exit')
  const [actual]=await once(worker,'message')
  assert.deepEqual(actual,{wire,...view(study)})
  assert.deepEqual(await exit,[0])
  assert.equal(actual.initial.reference.line,12)
  assert.throws(()=>withCursor(study,2),/不存在/)
})

test('连续 1000 次读写后字节、首点、游标、锚点、结果和各自误差界均恒定',async()=>{
  const original=sampleStudy(),baseline=await encodeStudy(original),expected=view(original)
  let bytes=baseline
  for(let round=1;round<=1000;round++){
    const copy=await decodeStudy(bytes)
    assert.deepEqual(view(copy),expected,'时间线变化，轮次 '+round)
    bytes=await encodeStudy(copy)
    assert.deepEqual(bytes,baseline,'编码变化，轮次 '+round)
  }
})

test('不自动搜索未知记录，零或单锚点以及未独立复核时明确提示并停止该列配对',async()=>{
  const [a,b,c]=selections()
  for(const groups of [[],[marks(1,[8],[])],[marks(1,[4,15],[])]]){
    const study=createStudy([a,{...b,groups},c],rules,8)
    const t=timeline(await decodeStudy(await encodeStudy(study)))
    const unchecked=groups[0]?.anchors.length===2
    assert.match(t.reports[0].notices[0],unchecked?/独立事件复核/:/锚点不足/)
    assert.ok(t.reports[0].groups.every(m=>m.fit===null))
    assert.deepEqual(t.initial.peers[0],{ok:false,reason:unchecked?'unchecked':'insufficient'})
    assert.ok(t.initial.peers[1].ok)
    assert.equal(t.initial.jointBoundMs,null)
    assert.equal(t.initial.jointWithinBudget,false)
    assert.equal(t.sample('B',0).localMs,-190)
  }
})

test('系统性错一行时由独立事件检出，改标失败不覆盖，撤销后恢复原始字节',async()=>{
  const sample=sampleStudy(),before=await encodeStudy(sample)
  const editor=new PairEditor(sample)
  const bad={anchors:[5,10,15].map(referenceLine=>({referenceLine,localLine:referenceLine+9,uncertaintyMs:.1})),
    checks:marks(1,[],[6,12]).checks}
  const wrong=editor.replace('B',[bad]),t=timeline(wrong)
  const report=t.reports[0].groups[0]
  assert.equal(report.status,'rejected')
  assert.ok(report.fit!.failures.includes('holdout'))
  assert.ok(Math.abs(report.fit!.holdouts[0].residualMs)>999)
  assert.deepEqual(t.initial.peers[0],{ok:false,reason:'calibration'})
  assert.throws(()=>editor.replace('B',[marks(1,[4,500],[5])]))
  assert.equal(editor.current,wrong)
  assert.equal(editor.canUndo,true)
  assert.deepEqual(await encodeStudy(editor.undo()),before)
  assert.equal(editor.canUndo,false)
  assert.equal(editor.undo(),sample)
})

test('删除错误标记使该组旧复核失效，撤销栈不进入文件，最多保留 32 次',async()=>{
  const editor=new PairEditor(sampleStudy())
  const changed=editor.remove('B',0,'anchors',1)
  assert.deepEqual(changed.plan.lanes[1].groups[0].checks,[])
  assert.equal(timeline(changed).reports[0].groups[0].status,'unchecked')
  const wire=await encodeStudy(changed)
  const next=new PairEditor(await decodeStudy(wire))
  assert.equal(next.canUndo,false)
  assert.deepEqual(await encodeStudy(next.undo()),wire)
  next.remove('B',0,'anchors',0)
  assert.equal(timeline(next.current).reports[0].groups[0].status,'insufficient')
  next.remove('B',0,'anchors',0)
  assert.deepEqual(next.current.plan.lanes[1].groups,[])
  assert.throws(()=>next.remove('B',0,'anchors',0))
  editor.undo()
  editor.remove('B',0,'checks',0)
  assert.ok(timeline(editor.current).initial.peers[0].ok)
  editor.remove('B',0,'checks',0)
  assert.equal(timeline(editor.current).reports[0].groups[0].status,'unchecked')
  for(let i=0;i<36;i++)editor.replace('B',[marks(1,[4,15],i%2?[5]:[])])
  let n=0
  while(editor.canUndo){editor.undo();n++}
  assert.equal(n,limits.history)
})

test('文件头、摘要、UTF-8、长度和行数逐一校验，读取中修改原数组不能改变结果',async()=>{
  const s=sampleStudy(),bytes=await encodeStudy(s),header=JSON.stringify(s.plan)
  const changed=bytes.slice()
  changed[changed.length-3]^=1
  await assert.rejects(decodeStudy(changed),/摘要/)
  await assert.rejects(decodeStudy(bytes.slice(0,-1)),/摘要/)
  await assert.rejects(decodeStudy(new Uint8Array(limits.bytes+1)),/12 MiB/)
  await assert.rejects(decodeStudy(await pack(new Uint8Array([255,10,0]))),/UTF-8/)
  await assert.rejects(decodeStudy(await assemble(s,' '.repeat(limits.headerBytes+1))),/128 KiB/)
  for(const records of [s.records.slice(1),[...s.records,''],['',...s.records.slice(1)]])
    await assert.rejects(decodeStudy(await assemble(s,header,records)))
  const pending=decodeStudy(bytes)
  bytes.fill(0)
  assert.deepEqual(await pending,s)
})

test('即使摘要对应内容，也拒绝未知算法、重复字段、隐藏备注、错位来源和非规范数字',async()=>{
  const s=sampleStudy(),header=JSON.stringify(s.plan)
  const malformed=[
    header.replace('affine-ms-1','affine-ms-2'),header.replace('"version":1','"version":2'),
    header.replace('"version":1','"version":1,"version":1'),header.replace('"version":1','"version":1.0'),
    header.replace('"cursorLine":8','"cursorLine":8.0000000000000001'),
    header.replace('"cursorLine":8','"cursorLine":1'),header.replace('"slot":"B"','"slot":"C"'),
    header.replace('"maxGapMs":1500','"maxGapMs":-1'),header.replace('"firstMs":137.25','"firstMs":1e400'),
    header.replace('"uncertaintyMs":0.1','"uncertaintyMs":1e-999'),header.replace('"count":12','"count":13'),
    header.replace('"referenceLine"','"memo":"fixture","referenceLine"'),
    header.replace('"model"','"username":"fixture","model"'),
    header+'\r',header.replace('temperature','temperature\\u0000'),
    header.replace('"format"','"__proto__":{},"format"')
  ]
  for(const bad of malformed)await assert.rejects(decodeStudy(await assemble(s,bad)))
  const swapped=[s.records[1],s.records[0],...s.records.slice(2)]
  await assert.rejects(decodeStudy(await assemble(s,header,swapped)))
})

test('内层文件实际交给产品解析器，额外通道、实时模式、接收时差和非环境单位不能绕过交接限制',async()=>{
  const s=sampleStudy(),head=JSON.stringify(s.plan),a=s.records[0]
  for(const record of [encodeSourceFile(environment(0)),a+' ',a.replace('demo','live'),a.replace('log','pad'),
    a.replace('°C','V'),a.replace('"version":1','"version":2'),a.replace('"unit"','"name":"fixture","unit"'),
    a.replace('"kind"','"kind":"log","kind"')]){
    await assert.rejects(decodeStudy(await assemble(s,head,[record,...s.records.slice(1)])))
  }
  const serial=JSON.parse(s.records[1])
  serial.channels[0].points[0].push(0)
  const modified=JSON.stringify(serial)
  assert.equal(decodeSourceFile(modified).channels[0].points[0].receivedMs,0)
  await assert.rejects(decodeStudy(await assemble(s,head,[a,modified,...s.records.slice(2)])))
})

test('只接受 2 至 4 个不同的本地快照，明确输入通道、量纲和时间预算',()=>{
  const [a,b,c,d]=selections()
  assert.throws(()=>createStudy([a],rules))
  assert.throws(()=>createStudy([a,b,c,d,b],rules))
  assert.throws(()=>createStudy([a,a],rules),/同一快照/)
  assert.throws(()=>createStudy([a,{...b,channel:-1}],rules))
  assert.throws(()=>createStudy([a,{...b,quantity:'humidity'}],rules),/单位/)
  assert.throws(()=>createStudy([a,{...b,source:{...b.source,origin:'live'}}],rules))
  assert.throws(()=>createStudy([a,b],{...rules,wanderMs:NaN}))
  assert.throws(()=>createStudy([a,b],{...rules,minSpanMs:0}))
  assert.throws(()=>createStudy([a,b],{...rules,maxResidualMs:-1}))
  assert.throws(()=>createStudy([a,b],{...rules,maxSeparationMs:Infinity}))
  const pending=createStudy([a,{...b,groups:[]}],rules)
  assert.equal(Reflect.set(pending.plan.lanes[0],'firstMs',123),false)
  assert.equal(Reflect.set(pending.records,0,'fixture'),false)
})

test('读数、组数、单组标记及总标记数在计算前限量',()=>{
  const [a,b]=selections()
  const points=new Array(limits.points)
  points[0]=b.source.channels[1].points[0]
  const extra={...b,channel:0,source:{...b.source,channels:[{...b.source.channels[1],points}]}}
  assert.throws(()=>createStudy([a,extra],rules),/300,000/)
  assert.throws(()=>createStudy([a,{...b,groups:Array(65).fill(marks(1,[4],[]))}],rules))
  assert.throws(()=>createStudy([a,{...b,groups:[marks(1,Array(33).fill(4),[])]}],rules),/超限/)
  assert.throws(()=>createStudy([a,{...b,groups:Array(33).fill(marks(1,Array(32).fill(4),[]))}],rules),/超限/)
})

test('两份单独可用的快照合计超过 12 MiB 时不允许交接',()=>{
  const [a,b]=selections()
  const points=Array.from({length:100000},(_,i)=>({
    line:1_000_000+i,time:i?1.2345678912345678e-70:0,value:Number.MAX_VALUE,sequence:0xffffffff
  }))
  const channel={...a.source.channels[1],points}
  const source={...a.source,kind:'serial' as const,channels:[channel]}
  const one=encodeSourceFile(source)
  assert.ok(one.length>limits.bytes/2&&one.length<limits.bytes)
  assert.throws(()=>createStudy([{...a,channel:0,source},{...b,channel:0,source:{...source},groups:[]}],rules),/12 MiB/)
})

test('标记不可跨越缺失、回退或复核行，组间不重叠，也不允许越过已标记区间外推',()=>{
  const [a,b,c,d]=selections()
  for(const [s,k] of [[c,2],[d,3]] as const)
    assert.throws(()=>createStudy([a,{...s,groups:[marks(k,[4,15],[6])]}],rules),/跨越/)
  const selected=b.source.channels[1]
  const gap={...selected,points:selected.points.map((p,i)=>i===4?{...p,sequence:999}:p)}
  assert.throws(()=>createStudy([a,{...b,source:{...b.source,channels:[b.source.channels[0],gap]}}],rules),/跨越/)
  assert.throws(()=>createStudy([a,{...b,groups:[marks(1,[4,10],[6]),marks(1,[9,15],[11])]}],rules),/重叠/)
  assert.throws(()=>createStudy([a,{...b,groups:[marks(1,[4,15],[4])]}],rules),/独立复核/)
  const narrowed=timeline(createStudy([a,{...b,groups:[marks(1,[5,14],[8])]}],rules))
  assert.deepEqual(narrowed.frame(0).peers[0],{ok:false,reason:'uncovered'})
  assert.deepEqual(narrowed.frame(11).peers[0],{ok:false,reason:'uncovered'})
  assert.ok(narrowed.frame(5).peers[0].ok)
  assert.throws(()=>narrowed.sample('C',0),RangeError)
})

test('保留负零读数和合成标记，读回后不混用单位或真值来源',async()=>{
  const [a,b]=selections()
  const ch=a.source.channels[1]
  const updated={...ch,points:ch.points.map((p,i)=>i===2?{...p,value:-0}:p)}
  const study=createStudy([{...a,source:{...a.source,channels:[a.source.channels[0],updated]}},b],rules)
  const copy=await decodeStudy(await encodeStudy(study))
  const frame=timeline(copy).frame(2)
  assert.ok(Object.is(frame.reference.value,-0))
  assert.ok(timeline(copy).sources.every(l=>l.origin==='demo'))
})

test('不设单组预算时兼容原型规范字节，重建时不需要原始日志',async()=>{
  const original=selections().map((s,slot)=>{
    const source=s.source,channel=source.channels[1]
    const points=channel.points.map((p,i)=>({...p,value:[20.5+i/16,20.25+i/16,44+i/4,400+2*i][slot]}))
    return {...s,source:{...source,channels:[source.channels[0],{...channel,points}]}}
  })
  const bytes=await encodeStudy(createStudy(original,rules,8))
  assert.equal(bytes.length,3458)
  assert.equal(text.decode(bytes.subarray(0,75)),'RELAYCOOP1 8562243e3eff620e626ac63f6f96e13fabf82b9069db473398608e6256c7a9fa')
  const t=timeline(await decodeStudy(bytes))
  assert.equal(t.count,12)
  assert.equal(t.reports.flatMap(r=>r.groups).length,5)
  for(let i=0;i<t.count;i++)assert.ok(t.frame(i).jointWithinBudget)
})

test('策略、单组预算、来源断段上限均可撤销重做，移动游标不打断历史',async()=>{
  const initial=sampleStudy(),e=new PairEditor(initial)
  assert.equal(e.canRedo,false)
  e.setPolicy({maxSeparationMs:2})
  const second=e.setBudget('C',1,1.25)
  assert.equal(second.plan.lanes[2].groups[1].maxSeparationMs,1.25)
  const baseline=await encodeStudy(second)
  assert.deepEqual(await decodeStudy(baseline),second)
  const copy=timeline(second)
  assert.equal(copy.confidence('C',5)?.maxSeparationMs,2)
  assert.equal(copy.confidence('C',12)?.maxSeparationMs,1.25)
  e.setGap('C',1800)
  assert.equal(e.undo(),second)
  e.undo()
  assert.equal(e.canRedo,true)
  e.setCursor(12)
  const again=e.redo()
  assert.equal(again.plan.cursorLine,12)
  assert.equal(again.plan.lanes[2].groups[1].maxSeparationMs,1.25)
  e.redo()
  assert.equal(e.current.plan.lanes[2].maxGapMs,1800)
  e.undo()
  const current=e.current
  assert.throws(()=>e.setGap('D',100),/跨越/)
  assert.throws(()=>e.setPolicy({maxDriftPpm:-1}))
  assert.throws(()=>e.setPolicy({maxSeparationMs:NaN}))
  assert.throws(()=>e.setBudget('B',0,Infinity))
  assert.throws(()=>e.setBudget('B',-1,10))
  assert.throws(()=>e.setBudget('B',0,-1))
  assert.throws(()=>e.setCursor(1234))
  assert.equal(e.canRedo,true)
  assert.equal(e.current,current)
  e.setPolicy({maxSeparationMs:2})
  assert.equal(e.canRedo,true)
  e.setBudget('C',1,null)
  assert.equal(e.canRedo,false)
  assert.equal(timeline(e.current).confidence('C',12)?.maxSeparationMs,2)
  assert.ok(!Object.hasOwn(e.current.plan.lanes[2].groups[1],'maxSeparationMs'))
})

test('每组允许零预算，撤销和重做恢复原结果，损坏的可选预算不能导入',async()=>{
  const sample=sampleStudy(),editor=new PairEditor(sample)
  const strict=editor.setBudget('B',0,0),t=timeline(strict)
  assert.equal(t.reports[0].groups[0].maxSeparationMs,0)
  assert.equal(t.initial.peers[0].ok,false)
  assert.equal(t.initial.jointBoundMs,null)
  assert.equal(editor.undo(),sample)
  assert.ok(timeline(editor.current).initial.peers[0].ok)
  assert.equal(editor.redo(),strict)
  const header=JSON.stringify(strict.plan)
  for(const value of ['null','"0"','-1','0.0','1e400'])
    await assert.rejects(decodeStudy(await assemble(strict,header.replace('"maxSeparationMs":0','"maxSeparationMs":'+value))))
  assert.deepEqual(await decodeStudy(await encodeStudy(strict)),strict)
})

test('无 Web Crypto 时明确告知，仍可按行查看和编辑，不读取任何桥接接口',async()=>{
  const study=sampleStudy(),wire=await encodeStudy(study)
  const old=Object.getOwnPropertyDescriptor(globalThis,'crypto')!
  try{
    Object.defineProperty(globalThis,'crypto',{configurable:true,value:undefined})
    assert.equal(hasHandoffDigest(),false)
    const e=new PairEditor(study)
    assert.equal(timeline(e.setCursor(7)).initial.reference.line,7)
    assert.ok(timeline(e.setBudget('B',0,3)).initial.peers[0].ok)
    await assert.rejects(encodeStudy(e.current),/SHA-256/)
    await assert.rejects(decodeStudy(wire),/SHA-256/)
  }finally{Object.defineProperty(globalThis,'crypto',old)}
})

test('同一份不可变记录仅建立一份索引，配置和光标改变不会重解析读数',()=>{
  const study=sampleStudy(),editor=new PairEditor(study)
  const old=examine(study),first=timeline(study)
  assert.equal(timeline(editor.setCursor(10)).reports,first.reports)
  const moved=editor.current
  assert.equal(old.tracks,examine(moved).tracks)
  assert.equal(old.groups,examine(moved).groups)
  assert.equal(editor.setCursor(10),moved)
  editor.remove('B',0,'anchors',1)
  editor.setPolicy({maxResidualMs:1})
  editor.setGap('B',1501)
  const updated=examine(editor.current)
  assert.equal(study.records,editor.current.records)
  assert.equal(old.tracks[0],updated.tracks[0])
  assert.notEqual(old.tracks[1],updated.tracks[1])
  assert.equal(old.tracks[1].points,updated.tracks[1].points)
  assert.equal(old.tracks[1].byLine,updated.tracks[1].byLine)
  assert.ok(Object.isFrozen(old.tracks[1].points[0]))
  assert.ok(Object.isFrozen(old.groups[1][0].knots[0]))
  assert.ok(Object.isFrozen(first.reports[0].groups[0].fit?.holdouts))
  assert.equal(Reflect.set(old.tracks[1].points[0],'value',-99),false)
})

test('复制同一多通道文件改选另一通道无法作为独立来源，改名或换原点也不允许重复读数',async()=>{
  const [a,b]=selections()
  const copy=decodeSourceFile(encodeSourceFile(a.source))
  assert.throws(()=>createStudy([a,{...a,source:copy,quantity:'illuminance',channel:0}],rules),/同一份快照/)
  const channels=copy.channels.map((ch,j)=>({...ch,points:ch.points.map(p=>({
    ...p,time:p.time+(j?50:100),value:p.value+(j?0:1)
  }))}))
  const changed={...copy,channels,name:'另一份环境示例',kind:'text' as const,origin:'snapshot' as const}
  assert.throws(()=>createStudy([a,{...a,source:changed}],rules),/读数.*重复/)
  const blank=createStudy([a,{...b,groups:[]}],rules)
  const header=JSON.stringify(blank.plan)
  const other=blank.records[0].replace('"log"','"text"').replace('"demo"','"snapshot"')
  assert.notEqual(decodeSourceFile(other).origin,a.source.origin)
  for(const record of [blank.records[0],other]){
    const bytes=await assemble(blank,header,[blank.records[0],record])
    await assert.rejects(decodeStudy(bytes),/读数.*重复/)
  }
})

test('即使文件摘要有效，原始行号重复或倒排、锚点错序、复核错序及组倒排仍拒绝',async()=>{
  const study=sampleStudy(),header=JSON.stringify(study.plan)
  for(const delta of [0,-1]){
    const source=JSON.parse(study.records[1])
    const points=source.channels[0].points
    points[3][2]=points[2][2]+delta
    const records=[...study.records]
    records[1]=JSON.stringify(source)
    await assert.rejects(decodeStudy(await assemble(study,header,records)),/严格递增/)
  }
  for(const field of ['anchors','checks','groups']){
    const plan=JSON.parse(header)
    if(field==='groups')plan.lanes[2].groups.reverse()
    else plan.lanes[1].groups[0][field].reverse()
    await assert.rejects(decodeStudy(await assemble(study,JSON.stringify(plan))),/严格递增|独立复核|按原行序/)
  }
  const reset=timeline(await decodeStudy(await encodeStudy(study)))
  assert.ok(reset.sample('D',6).reasons.includes('reversal'))
  assert.equal(reset.sample('D',6).segment,1)
})

test('SHA-256 检查交接字节是否改变，不提供数据来源的身份证明',async()=>{
  const study=sampleStudy()
  const original=await encodeStudy(study)
  const reading=JSON.parse(study.records[0])
  reading.channels[0].points[0][1]=21.5
  const changed=await assemble(study,JSON.stringify(study.plan),[JSON.stringify(reading),...study.records.slice(1)])
  const stale=changed.slice()
  stale.set(original.subarray(0,original.indexOf(10)))
  await assert.rejects(decodeStudy(stale),/摘要/)
  const received=await decodeStudy(changed)
  assert.equal(timeline(received).sample('A',0).value,21.5)
  assert.notEqual(timeline(study).sample('A',0).value,21.5)
})
