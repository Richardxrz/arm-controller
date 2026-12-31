// 从合成环境读数产生分片，核对缓存、长表 CSV 及跨语言读取结果。无需打开设备。
import {performance} from 'node:perf_hooks'
import {writeFileSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {WireTrace,wireLimits,parsePaste} from '../project/app/src/controller/records.ts'
import {readLogFiles} from '../project/app/src/io/logCsv.ts'
const dest=resolve(process.argv[2]??'qa-controller')
const cpp=process.argv[3]?resolve(process.argv[3]):null
mkdirSync(dest,{recursive:true})
const encoder=new TextEncoder()
const fixtures=[]
const cppScan=(name,expected)=>{
  if(cpp){
    const process=spawnSync(cpp,[name],{encoding:'utf8'})
    assert.equal(process.status,expected?0:3,process.stderr||name)
  }
}
const result={native:!!cpp,trials:[],invalidCsv:0}
for(const spec of [
  {rows:14000,step:10,channels:4,wire:'time_ms',width:6},
  {rows:18000,step:4,channels:16,wire:'time_us',width:11},
  {rows:2048,step:20,channels:2,wire:'time_s',width:2},
]){
  const {rows,step,channels,wire,width}=spec
  const keys=Array.from({length:channels},(_,i)=>'ch'+String(i).padStart(width,'0'))
  const time=i=>wire==='time_ms'?i*step:wire==='time_us'?i*step*1000:(i*step/1000).toFixed(6)
  const sample=(i,j)=>((i*439+j*617)%200000-100000)/100
  const lines=Array.from({length:rows},(_,i)=>[time(i),i,...keys.map((_,j)=>sample(i,j).toFixed(2))].join(','))
  const header=[wire,'seq',...keys.map(key=>key+'[uV]')].join(',')
  const bytes=encoder.encode([header,...lines,''].join('\r\n'))
  const ref=new WireTrace('port')
  const t=performance.now()
  let size=1,start=0,pieces=0
  while(start<bytes.length){
    const chunk=bytes.subarray(start,start+size)
    ref.append(chunk,0)
    start+=chunk.length;pieces++
    size=(size*31+229)%14305+1
  }
  ref.finish()
  const decodeMs=performance.now()-t
  assert.equal(ref.stats.invalid,0)
  assert.equal(ref.stats.received,rows)
  assert.equal(ref.stats.skipped,0)
  assert.equal(ref.size,Math.min(4096,rows))
  for(const row of ref.rows()){
    const i=row.row-2
    assert.equal(row.micros,i*step*1000)
    assert.equal(row.seq,i)
    assert.deepEqual(row.values,keys.map((_,j)=>sample(i,j).toFixed(2)))
  }
  const rt=new WireTrace('port',header)
  for(const [i,line] of lines.entries())rt.append(encoder.encode(line+'\n'),i*step)
  rt.finish()
  assert.equal(rt.size,Math.min(4096,Math.floor(30000/step)+1,rows))
  assert.equal(rt.latest.received,(rows-1)*step)
  assert.ok(rt.spanMs<=30000)
  const exportAt=performance.now()
  const csv=rt.csv()
  const exportMs=performance.now()-exportAt
  assert.ok(csv.length<=wireLimits.maxRecordBytes)
  const logFile=new File([csv],'sensor.csv')
  const readAt=performance.now(),book=await readLogFiles([logFile]),readMs=performance.now()-readAt
  assert.equal(book.sources.length,1)
  assert.equal(book.channels,channels+1)
  assert.equal(book.rows,rt.size*(channels+1))
  for(const [j,chan] of book.sources[0].tracks.entries()){
    assert.equal(chan.name,j?keys[j-1]:'seq')
    assert.equal(chan.unit,j?'uV':'count')
    for(const [idx,point] of chan.points.entries()){
      const i=rows-rt.size+idx
      assert.equal(point.time,i*step)
      assert.equal(point.value,j?sample(i,j-1):i)
    }
  }
  const f=resolve(dest,wire+'-case.csv')
  writeFileSync(f,csv);cppScan(f,true)
  fixtures.push(f)
  const trial={...spec,bytes:bytes.length,chunkCount:pieces,frames:rt.size,spanMs:rt.spanMs,verifiedFields:book.rows,decodeMs,exportMs,readMs,sha256:createHash('sha256').update(csv).digest('hex')}
  result.trials.push(trial)
  console.log(JSON.stringify(trial))
}
const cases=[
  '0.000,controller-port,=name,1,V','0.000,controller-port,test,+2,V','0.000,controller-port,x,-1+2,V',
  '0.000,controller-port,x,1,=A8','0.000,controller-port,x,NaN,%','0.000,controller-text,x,Infinity,%',
  '0.000,controller-text,seq,270,A','0.000,controller-port,a,1,C,invalid','0.000,controller-demo,@name,1,C',
  '1.1,controller-port,v,1,A','0.001,device,v,1,A','0.001,controller-port,v,1,../file'
]
if(cpp)for(const [i,content] of cases.entries()){
  const f=resolve(dest,'negative-'+i+'.txt')
  writeFileSync(f,'time_ms,source,channel,value,unit\r\n'+content+'\r\n')
  cppScan(f,false)
  result.invalidCsv++
}
for(const t of [0,1,1001,987654321,1700000000123456,Number.MAX_SAFE_INTEGER-1]){
  try{
    const trace=parsePaste('time_us,t\n'+t+',1')
    const book=await readLogFiles([new File([trace.csv()],'t.csv')])
    assert.equal(Math.round(book.sources[0].tracks[0].points[0].time*1000),t)
  }catch(e){
    if(e.code==='ERR_ASSERTION')throw e
    assert.equal(Math.round(t/1000*1000)!==t,true)
  }
}
writeFileSync(resolve(dest,'diagnostics.json'),JSON.stringify(result,null,2))
