import type {Frame} from './signal.ts'
import {axes,im6014,imEquivalent} from './motors.ts'
import {compileRig,type Settings} from './loadRig.ts'
import {wasmBytes} from './loadModule.ts'

export const reasons=['仅重力','动态','样本不足','采样中断','角度跳变','轨迹不稳']
export type LoadRow=Frame & {mode:number;hold:number[];extra:number[];speed:number[];acc:number[];imRated?:number;imTorque?:number}
type Kernel={
  memory:WebAssembly.Memory; rig:()=>number; samples:()=>number; rows:()=>number
  run:(first:number,count:number,dynamic:number,imOutputInertia:number)=>number
}
let wasm:Kernel|undefined
function kernel(){
  if(!wasm){
    const bytes=Uint8Array.from(atob(wasmBytes),c=>c.charCodeAt(0))
    const module=new WebAssembly.Module(bytes)
    wasm=new WebAssembly.Instance(module,{env:{sin:Math.sin,cos:Math.cos}}).exports as unknown as Kernel
  }
  return wasm
}
export function supported(){
  try{kernel();return true}catch{return false}
}
const size=12001
export class LoadStudy{
  settings:Settings
  rig:ReturnType<typeof compileRig>
  private cache=new WeakMap<Frame,LoadRow>()
  constructor(s:Settings){
    this.settings=s
    this.rig=compileRig(s)
  }
  private calculate(frames:Frame[],start:number,end:number){
    const engine=kernel()
    const prior=Math.max(0,start-64)
    const n=end-prior, count=end-start
    if(n>size||count<1||start<0||end>frames.length)throw RangeError('计算窗口超出范围')
    const mem=engine.memory.buffer
    new Float64Array(mem,engine.rig(),78).set(this.rig.buffer)
    const input=new Float64Array(mem,engine.samples(),n*8)
    for(let i=prior,k=0;i<end;i++,k+=8){
      const f=frames[i]
      input[k]=f.t
      for(let j=0;j<6;j++)input[k+1+j]=f.v[j]
      input[k+7]=f.cut?1:0
    }
    if(engine.run(start-prior,n,Number(this.settings.dynamic),imEquivalent[this.settings.imMode])!==count)throw Error('负载计算未完成')
    const result=new Float64Array(mem,engine.rows(),count*25)
    const ratio=this.settings.ratio
    // 输出轴需求以电机自带减速器的输出端为准，J5 可另设外部传动比。
    const six=(k:number,r:number)=>[result[k],result[k+1],result[k+2],result[k+3],result[k+4],result[k+5]*r]
    for(let i=start,k=0;i<end;i++,k+=25){
      const hold=six(k+1,1/ratio),extra=six(k+7,1/ratio)
      this.cache.set(frames[i],{t:frames[i].t,v:hold.map((t,j)=>t+extra[j]),mode:result[k],
        hold,extra,speed:six(k+13,ratio),acc:six(k+19,ratio),imRated:this.settings.imRated,
        imTorque:result[k+21]*imEquivalent[this.settings.imMode]})
    }
  }
  row(frames:Frame[],i:number):LoadRow{
    const f=frames[i]
    if(!this.cache.has(f))this.calculate(frames,i,i+1)
    return this.cache.get(f)!
  }
  series(frames:Frame[]):LoadRow[]{
    if(frames.length>size)throw RangeError('最多 12001 帧')
    const rows:LoadRow[]=[]
    for(let i=0;i<frames.length;){
      if(this.cache.has(frames[i])){rows.push(this.cache.get(frames[i++])!);continue}
      let end=i+1
      while(end<frames.length&&!this.cache.has(frames[end]))end++
      this.calculate(frames,i,end)
      while(i<end)rows.push(this.cache.get(frames[i++])!)
    }
    return rows
  }
}
export function peakReference(row:LoadRow,i:number){
  const velocity=row.speed[i],t=row.v[i]
  return i===2 && row.mode===1 && Math.abs(velocity)>.001 && t*velocity<0 ? im6014.opposite:axes[i].peak
}
export function percentages(row:LoadRow,i:number){
  const peak=peakReference(row,i), rated=i===2?(row.imRated||null):axes[i].rated
  const t=Math.abs(row.v[i])
  return {peak,rated,peakPct:100*t/peak,ratedPct:rated?100*t/rated:null}
}
export function summary(rows:LoadRow[]){
  if(!rows.length)return null
  const dynamic=rows.reduce((a,r)=>a+Number(r.mode===1),0)
  const peaks=axes.map((_,i)=>{
    let max=rows[0],highest=rows[0],energy=0
    for(let k=0;k<rows.length;k++){
      const r=rows[k]
      if(Math.abs(r.v[i])>Math.abs(max.v[i]))max=r
      if(Math.abs(r.v[i])/peakReference(r,i)>Math.abs(highest.v[i])/peakReference(highest,i))highest=r
      if(k)energy+=.5*(r.v[i]**2+rows[k-1].v[i]**2)*(r.t-rows[k-1].t)
    }
    const duration=rows[rows.length-1].t-rows[0].t
    return {max,highest,rms:duration?Math.sqrt(energy/duration):Math.abs(max.v[i])}
  })
  return {peaks,dynamic}
}
export const loadHeader=['time_s','mode','payload_g','j5_external_ratio','modeled_mass_kg',
  ...axes.flatMap((_,i)=>['deg','rad_s','rad_s2','gravity_Nm','motion_Nm','output_Nm','rated_pct','peak_ref_Nm','peak_pct'].map(k=>'J'+i+'_'+k))].join(',')
export function loadCSV(frames:Frame[],study:LoadStudy){
  const rows=study.series(frames)
  const f=(v:number)=>v.toFixed(6)
  return [loadHeader,...rows.map((row,k)=>{
    const out=[row.t.toFixed(3),String(row.mode),f(study.rig.tool.grams),f(study.settings.ratio),f(study.rig.total)]
    for(let j=0;j<6;j++){
      const pct=percentages(row,j)
      out.push(f(frames[k].v[j]),row.mode===1?f(row.speed[j]):'',row.mode===1?f(row.acc[j]):'',
         f(row.hold[j]),row.mode===1?f(row.extra[j]):'',f(row.v[j]),
         pct.ratedPct===null?'':f(pct.ratedPct),f(pct.peak),f(pct.peakPct))
    }
    return out.join(',')
  })].join('\r\n')+'\r\n'
}
