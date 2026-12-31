import test from 'node:test'
import assert from 'node:assert/strict'
import {demoSources,diagnose,logSource,padSource,wireSource,wireStops} from '../src/io/sourceData.ts'
import {SourceShelf,maxSources} from '../src/io/sourceShelf.ts'
import {PadTrace} from '../src/input/pad.ts'
import {WireTrace,parsePaste} from '../src/controller/records.ts'
import {readLogFiles} from '../src/io/logCsv.ts'

test('同一诊断界面可读取四组内置示例，时钟、单位、原值和异常相互独立',()=>{
  const [sensor,pad,a,b]=demoSources()
  assert.deepEqual([sensor,pad,a,b].map(s=>s.origin),['demo','demo','demo','demo'])
  assert.deepEqual(sensor.channels.map(c=>c.unit),['C','%','lx'])
  assert.equal(sensor.channels[0].points.length,120)
  assert.ok(sensor.events.some(row=>row.message.includes('数字')))
  const report=diagnose(sensor.channels[0].points)!
  assert.equal(report.rate,10)
  assert.deepEqual(report.sequence,{skipped:6,ratio:6/126})
  assert.equal(report.plot.duplicates,1)
  assert.ok(report.plot.longGaps>=1)
  assert.equal(pad.kind,'pad')
  assert.equal(pad.channels.length,3)
  assert.equal(diagnose(pad.channels[0].points)?.rate,25)
  assert.match(a.clock,/时钟 A/);assert.match(b.clock,/时钟 B/)
  assert.equal(diagnose(a.channels[0].points)?.rate,null)
  assert.equal(diagnose(a.channels[1].points)?.rate,50)
  assert.equal(diagnose(b.channels[0].points)?.rate,5)
  assert.equal(diagnose(b.channels[0].points)?.sequence,null)
})

test('手柄只允许手动复制停止后的数值，保留原始精度和断开原因',()=>{
  const pad=new PadTrace(2)
  const first={index:2,connected:true,timestamp:100,mapping:'standard' as const,
    axes:[.0623456789],buttons:[{value:.55,pressed:false}],id:'private-id'}
  pad.add([first],1000)
  assert.throws(()=>padSource(pad),/先停止/)
  pad.add([{...first,timestamp:201,axes:[-.04]}],1050)
  pad.add([],1090)
  const source=padSource(pad)
  assert.equal(source.origin,'snapshot')
  assert.equal(source.name,'手柄 3')
  assert.match(source.status,/断开/)
  assert.ok(source.events[0].alert)
  assert.equal(source.channels[0].current,null)
  assert.deepEqual(source.channels[0].points.map(p=>p.value),[.0623456789,-.04])
  assert.equal(source.channels[1].points[1].time,50)
  first.axes[0]=1
  assert.equal(source.channels[0].points[0].value,.0623456789)
  assert.ok(!JSON.stringify(source).includes('private-id'))
})

test('串口只使用内存注入，接收与来源时钟分开，序号回绕、跳号及重置区分',()=>{
  const trace=new WireTrace('port')
  const encoder=new TextEncoder()
  trace.append(encoder.encode('time_us,seq,temp[C]\n2000000,4294967295,22.5000\n'),7123)
  assert.throws(()=>wireSource(trace),/先停止/)
  trace.append(encoder.encode('2001000,0,23.12\n2003000,2,22.9\n'),7164)
  trace.finish()
  wireStops.set(trace,'failed')
  const source=wireSource(trace),points=source.channels[0].points
  assert.match(source.status,/异常/)
  assert.equal(points[0].time,2000)
  assert.equal(points[0].rawValue,'22.5000')
  assert.equal(points[1].receivedMs,41)
  assert.deepEqual(diagnose(points)?.sequence,{skipped:1,ratio:.25})
  assert.equal(diagnose([{...points[0],sequence:5},points[1]])?.sequence,null)
  assert.equal(diagnose([{...points[0],sequence:0},points[1]])?.sequence,null)
  assert.equal(diagnose([points[2],points[1]])?.sequence,null)
  assert.equal(diagnose([points[2]])?.rate,null)
  assert.equal(diagnose([]),null)
})

test('粘贴记录无接收时刻，坏行前后不补点、不连线',()=>{
  const s=wireSource(parsePaste('time_s,v\n0,1\n0.01,invalid\n0.02,2\n0.03,3\n'))
  const track=s.channels[0]
  assert.equal(s.kind,'text')
  assert.deepEqual(track.points.map(p=>p.time),[0,20,30])
  assert.equal(track.points[0].receivedMs,undefined)
  assert.ok(track.points[1].cut)
  assert.equal(diagnose(track.points)?.plot.path.match(/M/g)?.length,2)
  assert.equal(s.events[0].line,3)
})

test('同名日志按文件、来源及独立时钟分组，不复制文件名和其他分组',async()=>{
  const file=(name:string)=>{
    const raw='time_ms,source,channel,value,unit,clock_id\n0,温度,环境,21,C,A\n15,温度,环境,22,C,B\n'
    const bytes=new TextEncoder().encode(raw)
    return {name,size:bytes.length,arrayBuffer:async()=>bytes.buffer}
  }
  const book=await readLogFiles([file('private-name-a.csv'),file('private-name-b.csv')])
  const sources=book.sources.map(row=>logSource(row))
  assert.equal(new Set(sources.map(s=>s.identity)).size,4)
  assert.equal(sources[0].channels[0].points.length,1)
  assert.equal(sources[1].channels[0].points[0].value,22)
  assert.notEqual(sources[0].channels[0].points[0],book.sources[0].tracks[0].points[0])
  assert.doesNotMatch(JSON.stringify(sources),/private-name/)
})

test('只读快照不自动替换，容量耗尽或非法来源不会覆盖已有副本',()=>{
  const shelf=new SourceShelf()
  let events=0
  const off=shelf.subscribe(()=>events++)
  const example=demoSources()[0]
  assert.throws(()=>shelf.add({...example,origin:'live'}))
  assert.throws(()=>shelf.add({...example,channels:[]}))
  assert.equal(events,0)
  for(let i=0;i<maxSources;i++)shelf.add(example)
  const head=shelf.read()
  assert.equal(head.length,maxSources)
  assert.throws(()=>shelf.add(example),/空间/)
  assert.equal(shelf.read(),head)
  shelf.remove(head.at(-1)!.id)
  assert.equal(shelf.read().length,maxSources-1)
  assert.equal(head.length,maxSources)
  shelf.clear()
  assert.equal(shelf.read().length,0)
  assert.equal(events,maxSources+2)
  off()
  const again=shelf.add(example)
  assert.ok(again>head[0].id)
  assert.equal(events,maxSources+2)
})
