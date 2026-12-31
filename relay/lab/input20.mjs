// 本机专项复测，用合成数据，不开设备。运行 node --experimental-strip-types lab/input20.mjs 输出目录
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {mkdirSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
import {PadTrace} from '../project/app/src/input/pad.ts'
import {readLogFiles} from '../project/app/src/io/logCsv.ts'
import {inspectSeries} from '../project/app/src/io/logSeries.ts'
import {ingestPacket} from '../project/app/src/measure.ts'
import {encodeProject,decodeProject} from '../project/app/src/project.ts'
if(!process.argv[2])throw Error('请指定测试输出目录')
const out=resolve(process.argv[2])
mkdirSync(out,{recursive:true})
const app=fileURLToPath(new URL('../project/app/',import.meta.url))
const require=createRequire(join(app,'package.json'))
const bundle=join(out,'engine-test.cjs')
await require('esbuild').build({platform:'node',format:'cjs',bundle:true,target:'node22',write:true,outfile:bundle,
  stdin:{contents:'export {bus} from "./engine.ts";export {sensorFrame} from "./signal.ts"',resolveDir:join(app,'src'),loader:'ts'},loader:{'.bin':'dataurl'}})
globalThis.window=globalThis
globalThis.localStorage={getItem:()=>null,setItem:()=>{}}
const {bus,sensorFrame}=require(bundle)
const batch=x=>ingestPacket(x,bus.ingest,bus.reception.badFrame,bus.reception.badPacket)
const frame=n=>[n/100,...sensorFrame(n/100)]
const report={}
assert.ok(batch([frame(1)]))
bus.rate=100;bus.beginCapture()
assert.ok(batch([frame(2),frame(2),frame(1),[.03,NaN,...sensorFrame(.03).slice(1)],null,frame(6),frame(7)]))
assert.equal(batch(new Array(201).fill(frame(8))),false)
assert.ok(batch([frame(8)]))
bus.stopCapture()
const state=decodeProject(encodeProject(bus.snapshot()))
assert.equal(state.clips.length,1)
const record=state.clips[0]
assert.deepEqual(record.frames.map(f=>Math.round(f.t*1000)),[0,10,50,60,70])
assert.deepEqual(record.frames.map(f=>!!f.cut),[false,false,true,false,false])
assert.deepEqual(bus.reception.count,{samples:5,missing:3,repeat:2,invalid:2,broken:1,badBatch:1})
report.interruption={counts:{...bus.reception.count},accepted:record.frames.length,afterGapMs:Math.round(record.frames[2].t*1000)}
assert.ok(bus.ingest(3600,sensorFrame(3600)));assert.equal(bus.last.cut,true)
assert.ok(bus.ingest(3600.01,sensorFrame(3600.01)));assert.equal(!!bus.last.cut,false)
assert.equal(bus.reception.count.broken,2)
report.resumed={counts:{...bus.reception.count},nextCut:!!bus.last.cut}
clearTimeout(bus.timeout)
const trace=new PadTrace(7)
for(let i=0;i<15000;i++)trace.add([null,null,null,null,null,null,null,{index:7,connected:true,timestamp:i*16,axes:Array(16).fill(Math.sin(i*.03)),mapping:'',buttons:Array.from({length:32},(_,k)=>({value:k/31,pressed:k>=16}))}],i*32)
assert.equal(trace.size,938)
const file=new File([trace.export()],'bounded.csv')
const {sources,channels,rows}=await readLogFiles([file])
assert.equal(sources.length,1);assert.equal(channels,48);assert.equal(rows,trace.size*48)
for(const track of sources[0].tracks){
  const summary=inspectSeries(track.points)
  assert.equal(summary.warnings.length,0)
  assert.equal(track.points.length,trace.size)
}
report.largePad={generated:trace.total,cache:trace.size,elapsedMs:trace.span,channels,rows,bytes:file.size}
writeFileSync(join(out,'max-input.csv'),trace.export())
writeFileSync(join(out,'ingest.json'),JSON.stringify(report,null,2)+'\n')
console.log(JSON.stringify(report))
