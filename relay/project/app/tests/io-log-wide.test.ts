import {test} from 'node:test'
import assert from 'node:assert/strict'
import {importLogs, logHeader, previewLogs, readLogFiles} from '../src/io/logCsv.ts'
import {channelsOf, headerTimeUnit, matchIssue, nanoseconds, relativeMs, suggestMatch, weatherExample} from '../src/io/logWide.ts'
import {inspectSeries} from '../src/io/logSeries.ts'

const file = (text:string, name='气象站.csv') => new File([text],name)
async function prepare(text:string,name?:string) {
  const tables = await previewLogs([file(text,name)])
  return {tables, match:suggestMatch(tables[0])}
}

test('匹配环境示例时识别单位、站点和三路环境通道，预览限三行',async()=>{
  const tables=await previewLogs([weatherExample()])
  const t=tables[0], m=suggestMatch(t)
  assert.equal(t.standard,false)
  assert.equal(t.samples.length,3)
  assert.deepEqual([m.time,m.scale,m.source,m.clock],[0,'us',1,-1])
  assert.deepEqual(channelsOf(m).map(c=>[c.name,c.unit]),[['温度','°C'],['相对湿度','%'],['光照','lx']])
  m.columns[3].selected=false
  m.columns[4].name='室内光照'
  const b=await importLogs(tables,[m])
  assert.equal(b.rows,16)
  assert.deepEqual(b.sources[0].tracks.map(c=>c.name),['温度','室内光照'])
  assert.equal(b.sources[0].tracks[0].points.at(-1)?.time,3500)
})

test('大于 2^53 的相邻微秒按整数做差，保留原始字段、原始行号与倒序',async()=>{
  const {tables,match}=await prepare('\ufeff\n\n时间戳[μs],CO2[ppm]\r\n9007199254740992,428\n\n9007199254740993,429\n9007199254740991,425')
  const b=await importLogs(tables,[match])
  const src=b.sources[0], p=src.tracks[0].points
  assert.deepEqual(src.origin,{raw:'9007199254740992',unit:'us'})
  assert.deepEqual(p.map(r=>r.time),[0,.001,-.001])
  assert.deepEqual(p.map(r=>r.line),[4,6,7])
  assert.equal(p[1].rawTime,'9007199254740993')
  assert.equal(inspectSeries(p).duplicates,0)
  assert.equal(inspectSeries(p).reversals,1)
})

test('小数与科学计数法支持秒、毫秒和微秒，精度不足和负数明确报错',()=>{
  assert.deepEqual(['timE_S','time (μs)','采样时间（毫秒）','timestamp [µs]','时间戳','T','t[分钟]'].map(headerTimeUnit),['s','us','ms','us','','',''])
  assert.equal(nanoseconds('1.000000001','s'),1000000001n)
  assert.equal(nanoseconds('1000.000001','ms'),1000000001n)
  assert.equal(nanoseconds('1.000000001e6','us'),1000000001n)
  assert.equal(nanoseconds('.001','us'),1n)
  assert.equal(relativeMs(1n,0n),.000001)
  assert.throws(()=>nanoseconds('-.25','ms'),/非负/)
  assert.throws(()=>nanoseconds('1e500','ms'),/范围/)
  assert.throws(()=>nanoseconds('1.0001','us'),/纳秒/)
  assert.throws(()=>relativeMs(10n**28n+1n,0n),/跨度/)
})

test('TSV、自定义表头与固定来源，带逗号与内嵌引号的 CSV 表头保持列边界',async()=>{
  const {tables,match}=await prepare('Tick\t室温[°C]\t标记\n2.125\t23.1\t好\n2.126\t23.7\t好\n','env.TSV')
  assert.equal(tables[0].separator,'\t')
  assert.equal(match.time,-1)
  assert.match(matchIssue(match,3),/时间列/)
  match.time=0
  assert.match(matchIssue(match,3),/时间单位/)
  match.scale='s'
  match.fixed='大棚,北侧'
  const b=await importLogs(tables,[match])
  assert.equal(b.sources[0].name,'大棚,北侧')
  assert.equal(b.channels,1)
  assert.equal(b.sources[0].tracks[0].points[1].time,1)
  const quoted=await prepare('time_ms,"测点, ""甲""[ppm]"\n20,100.2')
  assert.equal(quoted.match.columns[1].name,'测点, "甲"')
})

test('同名文件、同名站点以及时钟域各自使用独立起点，标准长表不平移',async()=>{
  const text='源,clock_id,温度,time_ms\n甲,C,25,190\n乙,C,26,490\n甲,D,27,1210\n甲,C,23,192'
  const tables=await previewLogs([file(text),file(text),file(logHeader+'\n123,甲,温度,28,°C')])
  const b=await importLogs(tables,tables.map(t=>t.standard?undefined:suggestMatch(t)))
  assert.deepEqual(b.sources.map(s=>s.fileNumber),[1,1,1,2,2,2,3])
  assert.deepEqual(b.sources.map(s=>s.tracks[0].points[0].time),[0,0,0,0,0,0,123])
  assert.equal(b.sources[0].tracks[0].points[1].time,2)
  assert.deepEqual(b.sources.map(s=>s.origin?.raw),['190','490','1210','190','490','1210',undefined])
})

test('单位与重复列名不可静默混合，角色冲突和未选通道均有提示',async()=>{
  const {tables,match:m}=await prepare('time(ms),室温[°C],室温[K]\n0,23,296')
  assert.match(matchIssue(m,3),/重复/)
  await assert.rejects(importLogs(tables,[m]),/重复/)
  m.columns[2].name='室温 2'
  assert.equal(matchIssue(m,3),'')
  m.columns[1].selected=m.columns[2].selected=false
  assert.match(matchIssue(m,3),/至少/)
  m.source=m.time
  assert.match(matchIssue(m,3),/独立/)
  m.source=-1
  m.fixed='   '
  assert.match(matchIssue(m,3),/来源/)
})

test('预览后的文件尾部依然校验，错误显示原文件、物理行和具体通道',async()=>{
  const {tables,match}=await prepare('time_ms,t[°C],风力\n0,22,21\n1,25,19\n2,26,24\n\n3,bad,23')
  await assert.rejects(importLogs(tables,[match]),/气象站.csv · 第 6 行 · 「t」/)
  match.columns[1].selected=false
  assert.equal((await importLogs(tables,[match])).rows,4)
  await assert.rejects(previewLogs([file('time_ms,x\n0,1,2')]),/列数/)
  await assert.rejects(previewLogs([file('time_ms,,x\n0,1,2')]),/非空/)
  await assert.rejects(readLogFiles([file('time_ms,x\n0,1')]),/匹配列/)
})

test('展开后的 150000 条上限和异步取消同样适用于宽表',async()=>{
  const {tables,match}=await prepare('time_ms,气压,湿度\n'+'0,1003,51\n'.repeat(75001))
  await assert.rejects(importLogs(tables,[match]),/150,000/)
  const stop=new AbortController()
  const read=importLogs(tables,[match],stop.signal)
  stop.abort()
  await assert.rejects(read,{name:'AbortError'})
})

test('有明确单位的时间列优先于温度缩写，兼容 CR 行尾和秒级大整数后的纳秒',async()=>{
  const {tables,match}=await prepare('T[°C],timestamp_s\r20,1893456000.000000001\r21,1893456000.000000002\r')
  assert.equal(match.time,1)
  assert.equal(match.scale,'s')
  const book=await importLogs(tables,[match])
  const p=book.sources[0].tracks[0].points
  assert.equal(p[1].time,.000001)
  assert.equal(p[1].line,3)
  assert.equal(inspectSeries(p).duplicates,0)
})

test('同时刻的多列不相互影响，空值或单位过长必须在确认时给出错误',async()=>{
  const {tables,match}=await prepare('时间戳(ms),气压,湿度\n0,1013,22\n1,1012,\n2,1008,20')
  assert.equal(match.columns[2].selected,false)
  match.columns[2].selected=true
  await assert.rejects(importLogs(tables,[match]),/第 3 行.*湿度/)
  match.columns[1].unit='x'.repeat(25)
  assert.match(matchIssue(match,3),/24/)
  match.columns[1].unit='hPa'
  match.columns[2].selected=false
  assert.equal((await importLogs(tables,[match])).channels,1)
})
