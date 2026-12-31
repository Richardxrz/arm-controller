import {test} from 'node:test'
import assert from 'node:assert/strict'
import {actuated,hintRoute,inputInfo,pressedJoint,validJoint} from '../src/inspector.ts'
import {preset} from '../src/bindings.ts'
import {blankInput,initialDevices,defaults} from '../src/signal.ts'

test('关节检查器只接收六轴内的整数索引，默认模拟来源不显示固定键位',()=>{
  for(const n of [0,1,2,3,4,5])assert.equal(validJoint(n),true)
  for(const value of [null,undefined,false,NaN,Infinity,-1,6,1.5,'4',[]])assert.equal(validJoint(value),false)
  const devices=initialDevices(),routes=defaults(),input=blankInput()
  assert.equal(hintRoute(routes,devices,input,2),-1)
  assert.equal(inputInfo(routes[4],devices).name,'轴 4')
  input.keys.add('W')
  assert.equal(pressedJoint(routes,input,devices),-1)
  assert.equal(hintRoute(routes,devices,input,-1),-1)
})

test('提示跟随实际设置，优先显示正在按下的键位，双键共享时保持明确选择',()=>{
  const devices=initialDevices(),routes=preset(false),input=blankInput()
  routes[3].pair=['Numpad1','Digit2']
  assert.equal(inputInfo(routes[3],devices).name,'小键盘 1 / 2')
  assert.equal(hintRoute(routes,devices,input,2),2)
  input.keys.add('Numpad1')
  assert.equal(hintRoute(routes,devices,input,2),3)
  assert.equal(pressedJoint(routes,input,devices),3)
  routes[4].pair=['','Numpad1']
  assert.equal(hintRoute(routes,devices,input,4),4)
  assert.equal(pressedJoint(routes,input,devices,[null,null,null,0,null,null]),4)
  devices.find(d=>d.id==='keys')!.active=false
  assert.equal(pressedJoint(routes,input,devices),-1)
  assert.equal(inputInfo(routes[4],devices).enabled,false)
})

test('鼠标移动不会抢焦点，支持中键、侧键、滚轮和手动接管',()=>{
  const devices=initialDevices(),routes=preset(true),input=blankInput()
  input.x=1;input.y=1
  assert.equal(pressedJoint(routes,input,devices),-1)
  input.wheel=-1
  assert.equal(pressedJoint(routes,input,devices),5)
  assert.equal(pressedJoint(routes,input,devices,[null,null,null,null,null,0]),-1)
  input.wheel=0
  for(const [channel,mask] of [[2,1],[3,2],[4,4],[6,1],[6,2],[7,8],[7,16]]){
    input.buttons=mask
    assert.equal(actuated({...routes[1],source:'mouse.'+channel},input),true)
  }
  assert.equal(inputInfo({...routes[0],source:'node120.0'},devices).enabled,false)
})
