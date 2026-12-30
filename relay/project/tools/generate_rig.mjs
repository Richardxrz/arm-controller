// 角轴、默认空载和带 STEP 装配的载荷表均由 UI 使用的相同数据派生。
import {writeFileSync,readFileSync} from 'node:fs'
import {compileRig,defaults,initialSetup} from '../app/src/loadRig.ts'
import {axes,im6014,imEquivalent} from '../app/src/motors.ts'
import {axisVectors} from '../app/src/geometry.ts'
import {toolSignature} from '../app/src/tool.ts'
import {loadHeader} from '../app/src/loads.ts'
const model=compileRig(defaults()),assembled=compileRig(initialSetup())
function write(name,lines){
  const code=lines.join('\n')+'\n',dst=new URL('../native/'+name,import.meta.url)
  if(process.argv.includes('--check')){
    if(readFileSync(dst,'utf8').replaceAll('\r\n','\n')!==code)throw Error('请重新生成 '+name)
  }else writeFileSync(dst,code)
}
const header='// 由 tools/generate_rig.mjs 生成。'
write('axis_data.hpp',[header,'#pragma once','namespace relay {',
  'inline constexpr double jointAxis[6][3]={',...axisVectors.map(a=>'    {'+a.join(',')+'},'),'};','}'])
const links=rig=>rig.links.map(x=>'    {{'+x.offset.join(',')+'},'+x.kg+',{'+x.com.join(',')+'},'+x.I.join(',')+'},')
write('rig.hpp',[
  header,'#pragma once','#include "loads.hpp"','namespace relay::load {',
  'inline constexpr Link defaults[6]={',...links(model),'};',
  'inline constexpr Link stepRig[6]={',...links(assembled),'};',
  'inline constexpr auto stepSignature="'+toolSignature+'";',
  'inline constexpr double stepGrams='+assembled.tool.grams+';',
  'inline constexpr double tableInertia='+imEquivalent.table+';',
  'inline constexpr double reflectedInertia='+imEquivalent.reflected+';',
  'inline constexpr double totalKg='+model.total+';',
  'inline constexpr double rated[6]={'+axes.map(a=>a.rated??0).join(',')+'};',
  'inline constexpr double peak[6]={'+axes.map(a=>a.peak).join(',')+'};',
  'inline constexpr double reversePeak='+im6014.opposite+';',
  'inline constexpr auto csvHeader="'+loadHeader+'";','}'])
