/** C++ WebAssembly 负载内核增量与整段处理的离线测量。 */
import {writeFileSync,readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {sensorFrame} from '../project/app/src/signal.ts'
import {LoadStudy,loadCSV} from '../project/app/src/loads.ts'
import {initialSetup} from '../project/app/src/loadRig.ts'
const s=initialSetup()
const frames=Array.from({length:12001},(_,i)=>({t:i/100,v:sensorFrame(i/100).slice(0,6)}))
const q=(samples,p)=>samples.slice().sort((a,b)=>a-b)[Math.ceil(p*samples.length)-1]
const measure=(n,f)=>{
  const times=[]
  for(let i=0;i<n;i++){
    const t=performance.now()
    f(i)
    times.push(performance.now()-t)
  }
  return {n,median:q(times,.5),p95:q(times,.95),max:Math.max(...times)}
}
const once=new LoadStudy(s)
once.series(frames.slice(0,1000))
const inc=measure(11000,i=>once.row(frames,i+1000))
const seen=frames.slice(-3000)
const chart=measure(1200,()=>once.series(seen))
let bytes=0
const batch=measure(50,()=>{
  const rows=new LoadStudy(s).series(frames)
  if(rows.length!==12001||rows.at(-1).mode!==1)throw Error('轨迹异常')
})
const csv=measure(10,()=>{
  bytes=loadCSV(frames,new LoadStudy(s)).length
})
const limits={inc:.25,chart:1,batch:200,csv:700}
const digest=createHash('sha256').update(readFileSync(new URL('../project/app/src/loadModule.ts',import.meta.url))).digest('hex')
const result={inc,chart,batch,csv,bytes,limits,load_g:once.rig.tool.grams,frameCount:frames.length,module:digest,timing:'ms',node:process.version}
result.ok=Object.keys(limits).every(k=>result[k].p95<=limits[k])
writeFileSync(process.argv[2],JSON.stringify(result,null,2))
console.log(result)
if(!result.ok)process.exitCode=1
