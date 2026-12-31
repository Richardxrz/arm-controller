import {WireTrace,wireExample} from '../controller/records.ts'
import {wireSource,type SourceSnapshot,type SourcePoint} from './sourceData.ts'
import {analyzeQuality} from './quality.ts'

// 只用内存构造设备和到达两个时钟，按与实际缓存相同的 CSV 解析流程进入分析。
export function diagnosticSample():SourceSnapshot{
  const trace=new WireTrace('port')
  const encoder=new TextEncoder()
  const row=(line:string,at:number)=>trace.append(encoder.encode(line+'\r\n'),at)
  row(wireExample,0)
  let time=0
  for(let i=0;i<196;i++){
    if(i)time+=i===78?0:i===112?720:i===146?-35:100+[0,2,-2,1,-1][i%5]
    const seq=i>=43?i+3:i
    const temp=23.4+1.7*Math.sin(i/26)+.28*Math.cos(i/7)+.09*Math.sin(i/.9)
    const humid=57-2.6*Math.cos(i/22)+.38*Math.sin(i/4)
    const light=358+71*Math.sin(i/15)+26*Math.cos(i/6)
    const arrival=i%17===1?(i-1)*100:i*100+(i%17===0?0:i%5*3)
    row([time,seq,i===170?'N/A':temp.toFixed(2),humid.toFixed(1),Math.round(light)].join(','),arrival)
  }
  trace.finish()
  const source=wireSource(trace)
  return {...source,origin:'demo',name:'环境监测 · 异常定位',status:'内置示例',
    clock:'合成采样与到达时钟',note:'全部读数均为模拟值，未连接设备。第 172 行的无效读数已跳过。',
    channels:source.channels.map((c,i)=>({...c,name:['温度','相对湿度','光照'][i],unit:i===0?'°C':c.unit}))}
}

// 横坐标按原记录次序。重复、倒序和时钟复位的记录也各自占一格。
// 横跨多个记录的密集列只画极值范围，不对缺失数据做线性插补。
export function diagnosticSeries(points:readonly SourcePoint[]){
  if(!points.length)throw Error('所选通道没有记录。')
  const starts=new Uint8Array(points.length)
  const quality=analyzeQuality(points,i=>{starts[i]=1})
  const {low,high}=quality
  const x=(i:number)=>points.length===1?.5:i/(points.length-1)
  const y=(v:number)=>{
    if(high===null||low===null||high===low)return .5
    if(!Number.isFinite(high-low))return (high/2-v/2)/(high/2-low/2)
    return (high-v)/(high-low)
  }
  const nearest=(fraction:number)=>Math.round(Math.max(0,Math.min(1,fraction))*(points.length-1))
  const width=760,height=132,path:string[]=[]
  const dense=points.length>2*width
  const valid=(p:SourcePoint)=>Number.isFinite(p.value)&&Number.isFinite(p.time)
  if(dense){
    const min=new Float64Array(width+1).fill(Infinity),max=new Float64Array(width+1).fill(-Infinity)
    points.forEach((p,i)=>{
      if(!valid(p))return
      const k=Math.round(x(i)*width)
      const v=y(p.value)*height
      min[k]=Math.min(min[k],v)
      max[k]=Math.max(max[k],v)
    })
    for(let i=0;i<=width;i++)if(Number.isFinite(min[i]))
      path.push('M'+i+' '+min[i].toFixed(2)+'V'+max[i].toFixed(2))
  }else{
    points.forEach((p,i)=>{
      if(!valid(p))return
      const xy=(x(i)*width).toFixed(2)+' '+(y(p.value)*height).toFixed(2)
      path.push(starts[i]?'M'+xy+'h0':'L'+xy)
    })
  }
  return {quality,path:path.join(''),dense,x,y,nearest,width,height}
}

export function nextIssue(rows:readonly {index:number}[],position:number,direction:-1|1){
  if(!rows.length)return position
  if(direction===1)return (rows.find(row=>row.index>position)??rows[0]).index
  for(let i=rows.length-1;i>=0;i--)if(rows[i].index<position)return rows[i].index
  return rows[rows.length-1].index
}
