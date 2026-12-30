/** 通过标准输入接收本地核对数据，输出工作台实际使用的计算结果。 */
import {readFileSync} from 'node:fs'
import {defaults,compileRig,readModel} from '../project/app/src/loadRig.ts'
import {LoadStudy,loadCSV,summary} from '../project/app/src/loads.ts'
import {parseCSV,clipDemo} from '../project/app/src/signal.ts'
const jobs=JSON.parse(readFileSync(0,'utf8'))
const result=jobs.map(job=>{
  const s=readModel(JSON.stringify({...defaults(),...job.settings}))
  const study=new LoadStudy(s)
  if(job.csv)return loadCSV(parseCSV(job.csv),study)
  if(job.demo){
    const f=clipDemo(),rows=study.series(f),data=summary(rows)
    return {dynamic:data.dynamic,peaks:data.peaks.map(({max,rms},i)=>({t:max.t,nm:max.v[i],rms})),csv:loadCSV(f,study)}
  }
  return {rig:compileRig(s).links,samples:job.series.map(f=>study.row(f,f.length-1))}
})
process.stdout.write(JSON.stringify(result))
