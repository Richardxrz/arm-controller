import {keyChannels,mouseChannels,keyboardValues,type Pair} from './bindings.ts'
// Angles are degrees in the preview model. These limits are UI limits only.
export const joints = ['肩部旋转','肩部俯仰','肘部俯仰','前臂俯仰','腕部滚转','末端俯仰']
export const lightInk = ['#1b61be','#087f72','#c26122','#744db0','#a13363','#617083']
export const darkInk = ['#91b7ff','#60dec0','#efbb80','#c7acff','#ff95ad','#8ed8ed']
export const palette = lightInk.map((_,i)=>'var(--channel-'+i+')')
export const home = [-14, 25, 14, -23, -9, 7]
export const Hz = 100
export const durationLimit = 120
export type Frame = { t:number; v:number[]; cut?:boolean }
export type Route = { source:string; gain:number; flip:boolean; pair?:Pair; rate?:boolean }
export type Sensor = 'pad'|'stm'|'esp'|'keys'|'mouse'|'node'
export type Device = {id:string; type:Sensor; name:string; info:string; active:boolean}
export type Input = { keys:Set<string>; buttons:number; x:number; y:number; wheel?:number }
export const blankInput = ():Input => ({keys:new Set(),buttons:0,x:0,y:0})
export const clockText = (stamp:Date) => [stamp.getHours(),stamp.getMinutes(),stamp.getSeconds()].map(n=>('0'+n).slice(-2)).join(':')
export const fmt = (seconds:number) => ('0'+ Math.floor(seconds/60)).slice(-2)+':'+('0'+Math.floor(seconds%60)).slice(-2)+'.'+Math.floor(seconds*10)%10
export const clamp = (v:number,m:number,M:number) => Math.min(M,Math.max(v,m))
export const rad = Math.PI/180
export const initialDevices = (): Device[] => [
  {id:'pad',type:'pad',name:'六轴控制器',info:'USB HID · 6 AXIS',active:true},
  {id:'stm',type:'stm',name:'STM32F103',info:'UART · 921600',active:true},
  {id:'esp',type:'esp',name:'ESP32-S3',info:'Wi-Fi · UDP',active:true},
  {id:'keys',type:'keys',name:'本机键盘',info:'Keyboard',active:true},
  {id:'mouse',type:'mouse',name:'本机鼠标',info:'Mouse',active:true}
]
export const defaults = (): Route[] => joints.map((_,i)=>({source:'pad.'+i,gain:1,flip:false}))
// sensorFrame is mirrored by the C++ generator. Time is in seconds.
export function sensorFrame(t:number): number[] {
  const a = Math.sin
  return [
    -14+8*a(1.11*t+.38)+3*a(2.2*t+.3),
    25+4.6*a(.84*t+.9)+2.3*a(1.84*t-1.3),
    14+6.2*a(.93*t+2.3)+3.5*a(1.42*t+.1),
    -23+10*a(1.53*t+1.9)+4*a(.93*t+1.1),
    -9+12*a(1.28*t+2.3)+3*a(2.45*t),
    7+14*a(1.36*t-.86)+6*a(2.1*t+.3),
    29*a(1.8*t), 22*a(.77*t+1.4), 35*a(.95*t+.5), 24*a(1.55*t+1.8)
  ]
}
export const channels = (d:Device) => d.type==='pad'?joints.map((_,i)=>'轴 '+i)
  :d.type==='stm'?['ADC 0','ADC 1']:d.type==='esp'?['IMU X','IMU Y']
  :d.type==='keys'?keyChannels
  :d.type==='mouse'?mouseChannels:['模拟量 A','模拟量 B']

export function sourceValues(t:number,raw:number[],devices:Device[],input:Input) {
  const values:Record<string,number>={}
  for (const d of devices) {
    if(!d.active) continue
    let v:number[]
    switch(d.type) {
      case 'pad':v=raw.slice(0,6); break
      case 'stm':v=raw.slice(6,8); break
      case 'esp':v=raw.slice(8,10); break
      case 'keys':
        v=keyboardValues(input.keys)
        input.keys.forEach(k=>values['key:'+k]=32)
        break
      case 'mouse':{
        const button=(mask:number)=>input.buttons&mask?32:0
        v=[input.x*36,input.y*36,button(1),button(2),button(4),(input.wheel||0)*32,button(2)-button(1),button(16)-button(8)]
        break
      }
      default:{const n=Number(d.id.substring(4))||1;v=[40*Math.sin(t*(n*.15+.7)+n),28*Math.cos(t*.8+.4*n)]}
    }
    v.forEach((value,i)=>{values[d.id+'.'+i]=value})
  }
  return values
}
export function mapped(routes:Route[],values:Record<string,number>,manual:(number|null)[]){
  return routes.map((r,i)=>{
    let v=values[r.source]
    if(v!==undefined&&r.source==='keys.4'&&r.pair){
      const [negative,positive]=r.pair
      v=(values['key:'+positive]??0)-(values['key:'+negative]??0)
    }
    const result=manual[i]??(v===undefined?home[i]:v*r.gain*(r.flip?-1:1))
    return clamp(result,-90,90)
  })
}
export const clipDemo = () => Array.from({length:Hz*12+1},(_,i)=>({t:i/Hz,v:sensorFrame(i/Hz).slice(0,6)}))
export function findFrame(list:Frame[],t:number){
  let lo=0,hi=list.length-1
  while(lo<hi){
    const mid=(lo+hi+1)>>1
    if(list[mid].t<=t)lo=mid
    else hi=mid-1
  }
  return lo
}
const heading='time_s,J0_deg,J1_deg,J2_deg,J3_deg,J4_deg,J5_deg'
export function asCSV(list:Frame[]){
  return [heading,...list.map(s=>[s.t.toFixed(3),...s.v.map(v=>v.toFixed(3))].join(','))].join('\r\n')+'\r\n'
}

// Import only the local seven-column numeric format. Imported data is for replay exclusively.
export function parseCSV(text:string):Frame[]{
  if(text.length>2000000)throw Error('片段文件过大')
  const lines=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').trimEnd().split('\n')
  if(lines.shift()!==heading)throw Error('请选择由 Relay 导出的六轴 CSV')
  if(lines.length<2||lines.length>durationLimit*Hz+1)throw Error('片段帧数不在 2 至 12001 之间')
  let prev=-1
  return lines.map((s,i)=>{
    const cols=s.split(',')
    if(cols.length!==7||cols.some(x=>!(/^-?\d{1,3}(\.\d{1,3})?$/).test(x)))throw Error('第 '+(i+2)+' 行格式无效')
    const [t,...v]=cols.map(Number)
    if((i===0&&t!==0)||t<=prev||t>durationLimit)throw Error('时间需从 0 秒开始递增，最长 120 秒')
    if(v.some(j=>Math.abs(j)>90))throw Error('预览关节角度超出 ±90°')
    prev=t
    return {t,v}
  })
}
