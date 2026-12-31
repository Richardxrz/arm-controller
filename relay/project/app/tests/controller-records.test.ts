import {test} from 'node:test'
import assert from 'node:assert/strict'
import {WireTrace,parsePaste,demoTrace,parseHeader,wireLimits} from '../src/controller/records.ts'
import {readLogFiles} from '../src/io/logCsv.ts'
const enc=new TextEncoder()
const lines='time_us,seq,t1[C],humidity[%]\r\n1001,6,-0.01230,50\r\n1201,7,3e-5,51.220\r\n'
test('不依赖 read() 边界，含 BOM、CR、LF、半帧和拆分的数字',()=>{
  const bytes=enc.encode('\uFEFF'+lines)
  const expected=parsePaste(lines).csv().replaceAll('controller-text','controller-port')
  for(let n=0;n<=bytes.length;n++){
    const session=new WireTrace('port')
    session.append(bytes.slice(0,n),0);session.append(bytes.slice(n),1);session.finish()
    assert.equal(session.csv(),expected)
    assert.equal(session.stats.invalid,0)
  }
})
test('时间统一到毫秒，原始测量值不重写，能直接导入日志视图',async()=>{
  const t=parsePaste(lines)
  assert.equal(t.latest?.micros,1201)
  assert.equal(t.csv(),'time_ms,source,channel,value,unit\r\n1.001,controller-text,seq,6,count\r\n1.001,controller-text,t1,-0.01230,C\r\n1.001,controller-text,humidity,50,%\r\n1.201,controller-text,seq,7,count\r\n1.201,controller-text,t1,3e-5,C\r\n1.201,controller-text,humidity,51.220,%\r\n')
  const log=await readLogFiles([new File([t.csv()],'1.csv')])
  assert.equal(log.rows,6)
  assert.equal(log.sources[0].tracks[1].points[0].time,1.001)
  assert.equal(log.sources[0].tracks[1].points[0].value,-.0123)
  assert.equal(parsePaste('time_s,sample\n0.000001,1').latest?.micros,1)
  assert.equal(parsePaste('time_ms,sample\n1700000000000.125,1').latest?.micros,1700000000000125)
})
test('停收丢弃半行，封存后没有新输入',()=>{
  const t=new WireTrace('port')
  t.append(enc.encode(lines+'999,2,3,4'),1)
  t.finish();t.finish();t.append(enc.encode('1\n'),4)
  assert.equal(t.size,2)
  assert.equal(t.stats.partial,1)
  assert.equal(t.stats.invalid,1)
  assert.equal(t.incidents[0].line,4)
})
test('手写列定义和时间单位可供无表头设备，拒绝列结构变化',()=>{
  const t=new WireTrace('port','time_ms,t1')
  t.append(enc.encode('0,4\n1,5\n'),0)
  assert.equal(t.size,2)
  assert.throws(()=>t.append(enc.encode('time_ms,t2\n2,6\n'),20),/表头/)
  assert.ok(t.closed)
  assert.equal(t.size,2)
  assert.throws(()=>parsePaste('time_ms,t1\n1,2\n','time_us,t1'))
  assert.throws(()=>parsePaste('time_ms,t1\n1,2\ntime_ms,t1\n2,3'))
  assert.equal(parsePaste('time_ms,t1\n1,2\n','time_ms,t1').size,1)
})
test('时间、通道、单位、值均按数字日志格式校验',()=>{
  for(const h of ['time_ms','x,a','time_ms,seq','time_ms,t,T','time_ms,seq,seq','time_ms,=x','time_ms,t[@bad]','time_ms,t[=foo]','time_ms,t[+bad]','time_ms,t[3333333333333]','time_ms,'+'a'.repeat(25),'time_ms,'+Array.from({length:17},(_,i)=>'v'+i)]){
    assert.throws(()=>parseHeader(h),h)
  }
  for(const row of ['NaN,1','1,0x00','-1,0','1,+7','1,=1+1','1,1\n2,3\ntime_ms,t','1,1e309','1e3,1','9223372036854775807,1','1,2,3','1,2\r3','1,1\t','0.0001,2','9,','1,1'.padEnd(517,'0')]){
    assert.throws(()=>parsePaste('time_ms,t\n'+row),row)
  }
})
test('长行或坏行整条跳过，不粘连、只保留最近 32 条诊断',()=>{
  const t=new WireTrace('port')
  t.append(enc.encode('time_ms,t\n0,23\n'+'1,5\n'.repeat(40)+'abcdef'.repeat(120)),3)
  t.append(enc.encode('2,5\n3,N/A\n4,5\n'),10)
  assert.equal(t.stats.invalid,2)
  assert.equal(t.size,42)
  assert.equal(t.latest?.micros,4000)
  assert.equal(t.latest?.cut,true)
  assert.equal(t.incidents.length,32)
  assert.equal(t.incidents[0].line,44)
})
test('uint32 自然回绕相邻，倒退和重复不会误报大段跳号',()=>{
  const t=parsePaste('time_ms,seq,t\n0,4294967295,22\n1,0,22\n2,1,21\n3,1,20\n4,7,19\n5,1,30\n1,100,20')
  assert.equal(t.stats.seqBreaks,4)
  assert.equal(t.stats.skipped,5)
  assert.equal(t.stats.backward,1)
  assert.ok(!t.rows()[1].cut)
})
test('缺少序号时，长间隔和重复时刻不推算跳号数量',()=>{
  const t=parsePaste('time_ms,t\n0,1\n10,1\n20,3\n30,1\n40,1\n50,1\n95,2\n95,3')
  assert.equal(t.stats.duplicates,1)
  assert.equal(t.stats.long,1)
  assert.equal(t.stats.skipped,0)
  assert.equal(t.typicalMs,10)
})
test('限制同时考虑最近 30 秒与帧数上限，旧帧不会导出',()=>{
  const t=new WireTrace('port','time_ms,t')
  for(let i=0;i<=10100;i++)t.append(enc.encode(i+','+i+'\n'),i)
  assert.equal(t.size,4096);assert.equal(t.rows(2)[1].micros,10100000)
  assert.equal(t.rows()[0].micros,6005000)
  t.append(enc.encode('10101,1\n'),40100)
  assert.equal(t.size,2)
  assert.equal(t.spanMs,30000)
  t.append(enc.encode('10102,2\n'),71100)
  assert.equal(t.size,1)
  assert.throws(()=>t.append(enc.encode('10103,3\n'),111))
  assert.throws(()=>parsePaste('1,0\n'.repeat(4097),'time_ms,t'),/4096/)
  assert.throws(()=>parsePaste(' '.repeat(wireLimits.pasteBytes+1)),/256/)
})
test('演示数据带有独立来源，故意加入的异常可复查',()=>{
  const t=demoTrace()
  assert.equal(t.kind,'demo')
  assert.equal(t.stats.received,120)
  assert.equal(t.stats.invalid,1)
  assert.equal(t.stats.skipped,6)
  assert.equal(t.stats.long,1)
  assert.equal(t.stats.duplicates,1)
  assert.ok(t.csv().includes(',controller-demo,'))
})
