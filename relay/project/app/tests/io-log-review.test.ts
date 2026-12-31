import {test} from 'node:test'
import assert from 'node:assert/strict'
import {demoCsv,demoLog,logHeader,logLimits,readLogFiles} from '../src/io/logCsv.ts'
import {inspectSeries} from '../src/io/logSeries.ts'

const csv=(body:string, name='synthetic.csv')=>new File([body],name)
const rows=(lines:string, header=logHeader)=>csv(header+'\n'+lines)
const series=(values:number[])=>inspectSeries(values.map((time,i)=>({time,value:i,line:i+2})))

test('内置样例可整表复导，时间异常只计算本通道',async()=>{
  const book=await readLogFiles([csv('\ufeff'+demoCsv(),'Relay-示例.csv')])
  assert.deepEqual(book,demoLog())
  assert.deepEqual([book.rows,book.sources.length,book.channels],[360,2,3])
  const [x,y]=book.sources[0].tracks
  const q=inspectSeries(x.points)
  assert.deepEqual([q.duplicates,q.reversals,q.longGaps,q.median,q.threshold],[1,1,1,20,60])
  assert.deepEqual(q.warnings,[38,72,105])
  assert.deepEqual(inspectSeries(y.points).warnings,[])
})

test('相同来源分别按文件与时钟隔离，多通道同一时刻合法',async()=>{
  const dataset=rows('0,device,a,0,N,A\n0,device,b,0,ratio,A\n0,device,a,1,N,B\n2,device,a,2,N,A\n',logHeader+',clock_id')
  const book=await readLogFiles([dataset,dataset])
  assert.equal(book.sources.length,4)
  assert.equal(book.channels,6)
  assert.deepEqual(book.sources.map(s=>s.fileNumber),[1,1,2,2])
  assert.deepEqual(book.sources.map(s=>s.clock),['A','B','A','B'])
  for(const s of book.sources) for(const channel of s.tracks) {
    assert.equal(inspectSeries(channel.points).duplicates,0)
  }
})

test('按手柄标准长表读取，有引号、UTF-8、逗号、空单位、科学计数和空行时保留行号',async()=>{
  const book=await readLogFiles([rows('0.000,gamepad-1,axis-0,-0.125000,ratio\r\n\r\n1.5,"源,甲","通道 ""B""",2e-2,\n')])
  assert.equal(book.sources[1].name,'源,甲')
  assert.equal(book.sources[1].tracks[0].name,'通道 "B"')
  assert.equal(book.sources[1].tracks[0].unit,'')
  assert.deepEqual(book.sources[1].tracks[0].points,[{time:1.5,value:.02,line:4}])
})

test('拒绝空表、错误编码、非有限数、坏引号、量纲冲突、错误表头和越界时间',async()=>{
  for(const invalid of ['','-1,d,ch,1,N','0,d,ch,NaN,N','0,d,ch,1e500,N','0,d,ch,1e-800,N',
    '0,d,ch,0xA,N','0,d,ch,,N','0,"a,b,c,1,N','0,"a"b,c,1,N','0,d,ch,2,N\n1,d,ch,4,V',
    '0,,ch,1,N','0,d,,1,N','0,d,c,1','9007199254740993,d,ch,1,N','1,d,\0,1,N']) {
    await assert.rejects(readLogFiles([rows(invalid)]),/第 \d+ 行/)
  }
  await assert.rejects(readLogFiles([csv('bad,header')]),/表头/)
  await assert.rejects(readLogFiles([new File([new Uint8Array([255,254])],'bad.csv')]),/UTF-8/)
  await assert.rejects(readLogFiles([rows('0,d,a,1,N'),rows('0,d,a,1,N\n1,d,a,bad,N')]),/第 3 行/)
})

test('异常诊断与文件顺序一致，重复和倒序可叠加，长间隔门槛严格大于三倍中位数',()=>{
  const q=series([10,20,30,40,50,80,20,120])
  assert.equal(q.median,10)
  assert.deepEqual(q.flags.get(6),['重复时刻','时间倒序'])
  assert.deepEqual(q.warnings,[6,7])
  assert.equal(q.longGaps,1)
  assert.equal(q.nearest(0),0)
  assert.equal(q.nearest(1),7)
  assert.equal(q.nearest((50-10)/110),4)
  assert.equal(series([1,4,10]).median,4.5)
  assert.equal(series([0,.1,.2,.3,.4,.5,.8]).longGaps,0)
  assert.equal(series([0,.1,.2,.3,.4,.5,.801]).longGaps,1)
  assert.equal(series([1,2,3,4,3000]).threshold,null)
  assert.match(q.path,/h0/)
})

test('单值、同时刻和极值仍生成有限的曲线与游标位置',()=>{
  const single=series([99])
  assert.equal(single.x(99),.5)
  assert.equal(single.y(0),.5)
  assert.equal(single.nearest(.5),0)
  assert.equal(single.median,null)
  const q=inspectSeries([{time:0,value:-Number.MAX_VALUE,line:2},{time:0,value:Number.MAX_VALUE,line:3}])
  assert.equal(q.y(0),.5)
  assert.doesNotMatch(q.path,/NaN|Infinity/)
  assert.equal(q.duplicates,1)
})

test('密集轨迹图保留尖峰与空白区，路径大小不随总记录数线性增长',()=>{
  const points=Array.from({length:10000},(_,i)=>({time:i<5000?i:i+10000,value:i===2178?99:0,line:i+2}))
  const q=inspectSeries(points)
  assert.ok(q.dense)
  assert.equal(q.high,99)
  assert.ok(q.path.length<17000)
  assert.match(q.path,/ 0\.00V150\.00/)
  assert.doesNotMatch(q.path,/M3\d\d /)
  assert.equal(q.longGaps,1)
})

test('字节、文件数和文件类型在读取之前预检，限制来源、通道和单行宽度',async()=>{
  let opened=false
  const huge={name:'a.csv',size:logLimits.bytes,arrayBuffer:async()=>{opened=true;return new ArrayBuffer(0)}}
  await assert.rejects(readLogFiles([huge,huge]),/12 MiB/)
  await assert.rejects(readLogFiles(Array(9).fill(huge)),/8 个/)
  await assert.rejects(readLogFiles([csv('bad','a.exe')]),/csv/)
  assert.equal(opened,false)
  await assert.rejects(readLogFiles([rows(Array.from({length:65},(_,i)=>'0,d'+i+',x,1,N').join('\n'))]),/64 个/)
  await assert.rejects(readLogFiles([rows(Array.from({length:257},(_,i)=>'0,d,x'+i+',1,N').join('\n'))]),/256 个/)
  await assert.rejects(readLogFiles([rows('0,d,'+'x'.repeat(1100)+',1,N')]),/1024/)
})

test('150000 条上限可读，跨文件累计超限拒绝且读取可取消',async()=>{
  const full=rows('0,d,x,1,N\n'.repeat(logLimits.rows))
  const book=await readLogFiles([full])
  assert.equal(book.rows,logLimits.rows)
  await assert.rejects(readLogFiles([full,rows('0,d,x,1,N')]),/150,000/)
  const c=new AbortController()
  const read=readLogFiles([full],c.signal)
  c.abort()
  await assert.rejects(read,{name:'AbortError'})
})
