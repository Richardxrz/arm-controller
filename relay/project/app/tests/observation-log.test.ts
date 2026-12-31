import test from 'node:test'
import assert from 'node:assert/strict'
import {demoTrace,parsePaste,WireTrace} from '../src/controller/records.ts'
import {PadTrace} from '../src/input/pad.ts'
import {logSource,padLog,padSource,wireLog,wireSource,wireStops} from '../src/io/sourceData.ts'
import {readLogFiles} from '../src/io/logCsv.ts'
import {inspectSeries} from '../src/io/logSeries.ts'
import {analyzeQuality} from '../src/io/quality.ts'
import {encodeSourceFile} from '../src/io/sourceFile.ts'
import {createStudy} from '../src/coop/handoff.ts'

const broken='time_ms,seq,temp[C]\n0,1,20\n10,2,x\n20,3,22'

test('纯内存手柄观察转日志保留原值和断开原因，CSV 外部格式保持六位小数',()=>{
  const trace=new PadTrace(0)
  const synthetic={index:0,connected:true,timestamp:50,mapping:'standard' as const,id:'not-for-sharing',
    axes:[0.0623456789],buttons:[{value:0.12345678,pressed:false}]}
  trace.add([synthetic],100)
  assert.throws(()=>padLog(trace),/先停止/)
  trace.add([{...synthetic,timestamp:55}],150)
  trace.add([],200)
  const {book,snapshot}=padLog(trace)
  assert.equal(book.sources[0].name,'gamepad-1')
  assert.deepEqual(book.sources[0].tracks.map(t=>t.name),['axis-0','button-0'])
  assert.deepEqual(book.sources[0].tracks.map(t=>t.points[0].value),[0.0623456789,0.12345678])
  assert.deepEqual(book.sources[0].tracks[1].points.map(p=>p.line),[1,2])
  assert.equal(snapshot.kind,'pad')
  assert.equal(snapshot.origin,'snapshot')
  assert.equal(snapshot.status,'手柄断开')
  assert.equal(snapshot.events[0].alert,true)
  assert.deepEqual(snapshot,padSource(trace))
  assert.equal(padLog(trace,true).snapshot.origin,'demo')
  assert.ok(!JSON.stringify({book,snapshot}).includes(synthetic.id))
  assert.ok(trace.export().includes('gamepad-1,axis-0,0.062346,ratio'))
})

test('在日志中查看保留物理行、异常和序号，测量通道不重复计入序号',()=>{
  const trace=parsePaste(broken)
  const direct=wireSource(trace)
  const {book,snapshot}=wireLog(trace)
  assert.deepEqual(snapshot,direct)
  assert.equal(snapshot.kind,'text')
  assert.equal(snapshot.channels.length,1)
  assert.deepEqual(snapshot.events.map(e=>e.line),[4,3])
  assert.equal(encodeSourceFile(snapshot),encodeSourceFile(direct))
  assert.equal(book.files,0)
  const log=book.sources[0]
  assert.equal(log.name,'controller-text')
  assert.deepEqual(log.tracks.map(t=>t.name),['seq','temp'])
  assert.deepEqual(log.tracks[0].points.map(p=>p.value),[1,3])
  assert.equal(log.tracks[1].points,snapshot.channels[0].points)
  for(const track of log.tracks){
    assert.deepEqual(track.points.map(p=>p.line),[2,4])
    const plot=inspectSeries(track.points)
    assert.equal(plot.path.match(/M/g)?.length,2)
    assert.deepEqual(plot.flags.get(1),['来源切点'])
    assert.equal(plot.median,null)
  }
  const quality=analyzeQuality(snapshot.channels[0].points)
  assert.equal(quality.segments,2)
  assert.equal(quality.sequence?.skipped,1)
})

test('无序号的坏行仍保留切点，联合回放不会跨断段接受锚点',()=>{
  const {book,snapshot}=wireLog(parsePaste('time_ms,temp[C]\n0,1\n5,bad\n10,3\n15,4'))
  assert.equal(book.channels,1)
  assert.equal(inspectSeries(book.sources[0].tracks[0].points).median,5)
  const peer=wireSource(parsePaste('time_ms,temp[C]\n0,16\n5,17\n10,18'))
  const lane={quantity:'temperature',channel:0,maxGapMs:100} as const
  const anchors=[2,4].map(line=>({referenceLine:line,localLine:line,uncertaintyMs:0}))
  assert.throws(()=>createStudy([{...lane,source:snapshot},{...lane,source:peer,groups:[{anchors,checks:[]}]}],
    {minSpanMs:1,maxDriftPpm:1,maxResidualMs:0,wanderMs:0,maxSeparationMs:0}),/不能跨越/)
})

test('只接受已结束的内存观察，保留到达批次、回绕、数值精度和结束状态',()=>{
  const trace=new WireTrace('port'),text=new TextEncoder()
  trace.append(text.encode('time_us,seq,v[C]\n10,4294967295,-0\n11,0,1.2500\n'),300)
  assert.throws(()=>wireLog(trace),/先停止/)
  trace.append(text.encode('12,1,2.25\n'),321)
  trace.finish()
  wireStops.set(trace,'timeout')
  const {book,snapshot}=wireLog(trace)
  assert.equal(book.sources[0].name,'controller-port')
  assert.equal(snapshot.kind,'serial')
  assert.match(snapshot.status,/超时/)
  const points=snapshot.channels[0].points
  assert.deepEqual(points.map(p=>p.receivedMs),[0,0,21])
  assert.deepEqual(points.map(p=>p.sequence),[4294967295,0,1])
  assert.equal(points[1].rawValue,'1.2500')
  assert.ok(Object.is(points[0].value,-0))
  assert.equal(analyzeQuality(points).sequence?.wraps,1)
  assert.equal(encodeSourceFile(snapshot),encodeSourceFile(wireSource(trace)))
})

test('示例在应用内保留 demo 标志，外部 CSV 不凭名称获得示例身份或原始元数据',async()=>{
  const trace=demoTrace(),csv=trace.csv()
  const {book,snapshot}=wireLog(trace)
  assert.equal(snapshot.origin,'demo')
  assert.equal(book.sources[0].name,'controller-demo')
  assert.equal(snapshot.channels.length,3)
  assert.equal(trace.csv(),csv)
  const bytes=new TextEncoder().encode(csv)
  const outside=await readLogFiles([{name:'控制器-demo.csv',size:bytes.length,arrayBuffer:async()=>bytes.buffer}])
  const imported=logSource(outside.sources[0])
  assert.equal(imported.kind,'log')
  assert.equal(imported.origin,'snapshot')
  assert.deepEqual(imported.channels.map(c=>c.name),['seq','temperature','humidity','light'])
  assert.equal(imported.channels[1].points[0].sequence,undefined)
})
