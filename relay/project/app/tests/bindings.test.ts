import test from 'node:test'
import assert from 'node:assert/strict'
import {
  drive, isLocal, keyName, label, normalKey, overlaps, pairOf, preset, validSaved
} from '../src/bindings.ts'
import {
  Hz, blankInput, channels, defaults, home, initialDevices, mapped, sensorFrame, sourceValues,
  type Input, type Route
} from '../src/signal.ts'

function read(input:Input,devices=initialDevices()){
  return sourceValues(0,sensorFrame(0),devices,input)
}

function press(...codes:string[]){
  const input=blankInput()
  for(const code of codes){
    const key=normalKey(code)
    assert.ok(key,'不认识的按键 '+code)
    input.keys.add(key)
  }
  return read(input)
}

const route=(source:string):Route=>({source,flip:false,gain:1})
const custom=(negative:string,positive:string):Route=>({...route('keys.4'),pair:[negative,positive]})
const near=(actual:number,expected:number)=>assert.ok(Math.abs(actual-expected)<1e-9,actual+' ≠ '+expected)

test('六组按键在同一时刻分别给出有符号输入，反向和增益仅作用于本轴',()=>{
  const rows=preset(false)
  assert.deepEqual(rows.map(label),['A / D','S / W','Q / E','J / L','K / I','U / O'])
  assert.deepEqual(overlaps(rows),[])
  assert.ok(rows.every(r=>r.rate&&isLocal(r)))
  const input=press('KeyA','KeyW','KeyQ','KeyL','KeyK','KeyO')
  assert.deepEqual(mapped(rows,input,[]),[-32,32,-32,32,-32,32])
  rows[0].flip=true
  rows[1].gain=1.5
  assert.deepEqual(mapped(rows,input,[]),[32,48,-32,32,-32,32])
  rows[0].pair![0]='B'
  assert.deepEqual(pairOf(preset(false)[0]),['A','D'])
})

test('速率模式按采样时间累计，松开保持当前位置，同时按下正负键相互抵消',()=>{
  const row=preset(false)[0]
  let position=7
  const run=(seconds:number,...keys:string[])=>{
    const velocity=mapped([row],press(...keys),[])[0]
    for(let i=0;i<seconds*Hz;i++)position=drive(row,velocity,position,1/Hz)
  }
  run(1,'KeyD')
  near(position,39)
  run(.5)
  near(position,39)
  run(.5,'KeyA','KeyD')
  near(position,39)
  run(.25,'KeyA')
  near(position,31)
  row.flip=true
  row.gain=2
  run(.5,'KeyD')
  near(position,-1)
})

test('速率积分限制每次最多 50 ms 和正负 90°，反向后可以立即离开限位',()=>{
  for(const row of [preset(false)[0],preset(true)[5]]){
    near(drive(row,32,1,10),2.6)
    near(drive(row,32,1,0),1)
    near(drive(row,-32,1,-.1),1)
    for(const sign of [1,-1]){
      const stop=drive(row,64*sign,89.9*sign,.01)
      assert.equal(stop,90*sign)
      near(drive(row,-64*sign,stop,.01),89.36*sign)
    }
  }
  for(const row of [route('keys.0'),route('mouse.1'),{...route('stm.0'),rate:true}]){
    assert.equal(drive(row,-24,40,.02),-24)
    assert.equal(drive(row,0,40,.02),0)
  }
})

test('键盘预置、键码归一化与单侧自定义键保持一致',()=>{
  const d=initialDevices().find(d=>d.id==='keys')!
  assert.equal(channels(d).length,11)
  assert.deepEqual([normalKey('ShiftLeft'),normalKey('ShiftRight')],['Shift','Shift'])
  for(const k of ['Space','Digit6','Numpad6','NumpadAdd','F12','ArrowRight','Semicolon']){
    assert.equal(normalKey(k),k)
  }
  for(const k of ['ControlLeft','Escape','MetaRight','AltLeft','F13','constructor','']){
    assert.equal(normalKey(k),'')
  }
  assert.notEqual(keyName('Digit6'),keyName('Numpad6'))
  const values=press('KeyD','KeyS','Space','ShiftRight','KeyQ','KeyL','KeyK','KeyO','ArrowLeft','ArrowUp')
  assert.deepEqual(channels(d).map((_,i)=>values['keys.'+i]),[32,-32,32,32,0,-32,32,-32,32,-32,32])
  const rows=[custom('','Space'),custom('Shift',''),custom('Digit6','Numpad6')]
  assert.deepEqual(mapped(rows,press('Space','ShiftLeft','Digit6'),[]),[32,-32,-32])
  assert.deepEqual(mapped(rows,press('Numpad6'),[]),[0,0,32])
})

test('跨轴重复按键只提示一次，预设和自定义键均参与，空键和鼠标不占键位',()=>{
  const rows=[route('keys.0'),custom('D','A'),custom('D',''),route('keys.2'),custom('','Space'),route('mouse.2')]
  assert.deepEqual(overlaps(rows).sort(),['A','D','空格'].sort())
  assert.deepEqual(overlaps([route('keys.2'),route('keys.3'),custom('','W')]),[])
})

test('鼠标八个通道覆盖双轴、三键、滚轮和两组互斥键，全部 32 种按键组合均可区分',()=>{
  const d=initialDevices().find(d=>d.id==='mouse')!
  const rows=Array.from({length:8},(_,i)=>route('mouse.'+i))
  assert.deepEqual(rows.map(label),channels(d))
  assert.deepEqual(mapped(rows,read(blankInput()),[]),Array(8).fill(0))
  for(let mask=0;mask<32;mask++){
    const [left,right,middle,back,forward]=[1,2,4,8,16].map(flag=>(mask&flag)?32:0)
    for(const wheel of [-1,0,1]){
      const input={...blankInput(),buttons:mask,x:-.5,y:.75,wheel}
      assert.deepEqual(mapped(rows,read(input),[]),[-18,27,left,right,middle,wheel*32,right-left,forward-back])
    }
  }
  const mixed=preset(true)
  assert.deepEqual(mixed.map(r=>r.source),['keys.4','keys.4','keys.4','mouse.0','mouse.1','mouse.5'])
  assert.deepEqual(mixed.map(r=>r.rate),[true,true,true,false,false,true])
  const input={...blankInput(),x:1,y:-1,wheel:-1}
  assert.deepEqual(mapped(mixed,read(input),[]).slice(3),[36,-36,-32])
})

test('禁用键鼠后不再暴露通道和按键，失去来源的轴回到基准角，手动值优先',()=>{
  const devices=initialDevices()
  const input={keys:new Set(['D','W','E']),buttons:31,x:1,y:-1,wheel:1}
  const mixed=preset(true)
  assert.deepEqual(mapped(mixed,read(input,devices),[]),[32,32,32,36,-36,32])
  devices.find(d=>d.id==='keys')!.active=false
  const mouseOnly=read(input,devices)
  assert.equal(Object.keys(mouseOnly).some(k=>/^keys\.|^key:/.test(k)),false)
  assert.deepEqual(mapped(mixed,mouseOnly,[]),[...home.slice(0,3),36,-36,32])
  devices.find(d=>d.id==='mouse')!.active=false
  const neither=read(input,devices)
  assert.equal(Object.keys(neither).some(k=>k.startsWith('mouse.')),false)
  assert.deepEqual(mapped(mixed,neither,[]),home)
  assert.deepEqual(mapped(mixed,neither,[0,null,null,-7,95,-102]),[0,home[1],home[2],-7,90,-90])
})

test('存档往返接受六轴配置、单侧按键、内置设备和允许的增益',()=>{
  const extra=[custom('','Space'),custom('Shift',''),custom('F12','Digit0'),route('keys.10'),route('mouse.7'),route('stm.1')]
  for(const rows of [defaults(),preset(true),preset(false),extra]){
    assert.equal(validSaved(JSON.parse(JSON.stringify(rows))),true)
  }
  for(const gain of [.25,.5,.75,1,1.25,1.5,2]){
    assert.equal(validSaved([{...route('esp.1'),gain},...extra.slice(1)]),true)
  }
})

test('存档拒绝越界通道、无效增益、错误开关和残缺或冲突的按键对',()=>{
  const good=preset(false)
  for(const bad of [null,undefined,{},[],good.slice(0,5),[...good,good[0]],[null,...good.slice(1)]]){
    assert.equal(validSaved(bad),false)
  }
  for(const source of ['pad.6','keys.11','mouse.8','stm.2','esp.2','node1.0','keys.-1','keys.04','pad.2.extra','']){
    assert.equal(validSaved([route(source),...good.slice(1)]),false,source)
  }
  const invalid=[
    {gain:0},{gain:1.2},{gain:NaN},{gain:'1'},{flip:1},{flip:'false'},{rate:'true'},{rate:null},
    {pair:undefined},{pair:[]},{pair:['A']},{pair:['A','B','C']},{pair:['A','A']},{pair:['','']},
    {pair:['A',3]},{pair:['A','KeyD']},{pair:['a','D']},{pair:['A','Escape']},{pair:['F13','B']}
  ]
  for(const patch of invalid){
    assert.equal(validSaved([{...good[0],...patch},...good.slice(1)]),false,JSON.stringify(patch))
  }
})

test('存档不能以数组冒充通道字符串，避免应用映射时调用不存在的 split 方法',()=>{
  for(const source of [['pad.0'],['keys.4'],{toString:null},null,7]){
    const bad=[{...route('pad.0'),source},...defaults().slice(1)]
    assert.equal(validSaved(JSON.parse(JSON.stringify(bad))),false,JSON.stringify(source))
  }
})

test('校验时不能跳过稀疏数组中缺失的轴',()=>{
  assert.equal(validSaved(new Array(6)),false)
})
