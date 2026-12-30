// 从工作台默认配置派生原生命令行工具使用的刚体表。
import {writeFileSync,readFileSync} from 'node:fs'
import {compileRig,defaults} from '../app/src/loadRig.ts'
import {axes,im6014} from '../app/src/motors.ts'
import {loadHeader} from '../app/src/loads.ts'
const model=compileRig(defaults())
const lines=model.links.map(x=>'    {{'+x.offset.join(',')+'},'+x.kg+',{'+x.com.join(',')+'},'+x.I.join(',')+'},')
const code=[
  '// 由 tools/generate_rig.mjs 生成，与工作台默认配置一致。',
  '#pragma once','#include "loads.hpp"','namespace relay::load {',
  'inline constexpr Link defaults[6]={',...lines,'};',
  'inline constexpr double totalKg='+model.total+';',
  'inline constexpr double rated[6]={'+axes.map(a=>a.rated??0).join(',')+'};',
  'inline constexpr double peak[6]={'+axes.map(a=>a.peak).join(',')+'};',
  'inline constexpr double reversePeak='+im6014.opposite+';',
  'inline constexpr auto csvHeader="'+loadHeader+'";','}',''
].join('\n')
const dst=new URL('../native/rig.hpp',import.meta.url)
if(process.argv.includes('--check')){
  if(readFileSync(dst,'utf8').replaceAll('\r\n','\n')!==code)throw Error('刚体表发生变化，需重新生成。')
}else writeFileSync(dst,code)
