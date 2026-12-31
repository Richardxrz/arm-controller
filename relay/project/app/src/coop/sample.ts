import type {SourceSnapshot,SourcePoint} from '../io/sourceData.ts'
import {decodeSourceFile,encodeSourceFile} from '../io/sourceFile.ts'
import type {Group,Policy} from './clock.ts'
import {createStudy,type Selection} from './handoff.ts'

export const rules:Policy={minSpanMs:2000,maxDriftPpm:500,maxResidualMs:.2,wanderMs:.025,maxSeparationMs:5}

// 合成示例。量纲和曲线形状各不相同，不能通过“找相似的峰值”认定共同时刻。
const readings=[
  [20.35,20.41,20.58,20.56,20.75,20.79,20.69,20.85,20.91,20.95,20.89,20.96],
  [20.15,20.2,20.34,20.33,20.5,20.59,20.48,20.53,20.65,20.79,20.74,20.76],
  [45.8,45.4,45.5,45.3,45,45.1,44.7,44.9,44.6,44.5,44.85,44.7],
  [386,391,389,398,408,403,439,438,421,399,405,402]
]
// 未选择的通道保有物理首行。B 的首个选中点在时间值上早于它，D 在中途时钟复位。
export function environment(slot:number):SourceSnapshot{
  if(!Number.isInteger(slot)||slot<0||slot>3)throw Error('请选择有效示例来源。')
  const epoch=10000+slot*1000
  const offset=[137.25,-190,1250.5,500.75][slot]
  const step=[1000,1000.125,999.875,1000.25][slot]
  const points=Array.from({length:12},(_,i):SourcePoint=>({
    line:i+4+slot*10,time:epoch+offset+step*(slot===3?i%6:i),
    value:readings[slot][i],cut:slot===2&&i===6,
    sequence:slot===1?100+i:undefined
  }))
  return {kind:slot===1?'serial':'log',origin:'demo',name:'环境示例 '+'ABCD'[slot],identity:'合成读数',
    status:'离线',clock:'独立时钟',note:'',events:[],channels:[
      {id:'context',name:'环境背景',unit:'lx',current:null,points:[{time:epoch,line:2,value:380}]},
      {id:'reading',name:['温度','温度','相对湿度','光照'][slot],unit:['°C','°C','%','lx'][slot],current:null,points}
    ]}
}

// 以下是人为指定的合成事件，数值相近或行号相近均不是生成标记的依据。
export function marks(slot:number,fit:number[],checks:number[]):Group{
  const pair=(line:number)=>({referenceLine:line,localLine:line+10*slot,uncertaintyMs:.1})
  return {anchors:fit.map(pair),checks:checks.map(pair)}
}

export function selections():Selection[]{
  const quantities=['temperature','temperature','humidity','illuminance'] as const
  return quantities.map((quantity,i)=>({
    source:decodeSourceFile(encodeSourceFile(environment(i))),channel:1,quantity,maxGapMs:1500,
    groups:i===0?[]:i===1?[marks(i,[4,9,15],[5,13])]:
      [marks(i,[4,6,9],[5,8]),marks(i,[10,12,15],[11,14])]
  }))
}
export const sampleStudy=()=>createStudy(selections(),rules,8)
