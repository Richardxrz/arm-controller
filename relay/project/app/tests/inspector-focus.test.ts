import {test} from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,Mesh,MeshStandardMaterial} from 'three'
import {JointCue,cueColor,cuePixel,hintRoute,inspectionFocus,opposed,partOfJoint,pressedJoint} from '../src/inspector.ts'
import {preset} from '../src/bindings.ts'
import {blankInput,initialDevices} from '../src/signal.ts'

test('键鼠只临时接管单个高亮，松开恢复选中或悬停，固定时保留检查对象',()=>{
  assert.deepEqual(inspectionFocus(2,false,3,4),{focus:3,activity:3})
  assert.deepEqual(inspectionFocus(2,false,-1,4),{focus:2,activity:-1})
  assert.deepEqual(inspectionFocus(2,true,3,4),{focus:2,activity:-1})
  assert.deepEqual(inspectionFocus(2,true,2,4),{focus:2,activity:2})
  assert.deepEqual(inspectionFocus(-1,false,0,4),{focus:0,activity:0})
  assert.deepEqual(inspectionFocus(-1,false,-1,4),{focus:4,activity:-1})
  assert.deepEqual(inspectionFocus(-1,true,0,-1),{focus:0,activity:0})
  assert.deepEqual(inspectionFocus(7,false,-2,9),{focus:-1,activity:-1})
})

test('共享映射优先已选的有效关节，手动或停用不误点亮；无其它有效输入时仍解释手动状态',()=>{
  const devices=initialDevices(),routes=preset(false),input=blankInput()
  const manual:(number|null)[]=Array(6).fill(null)
  routes[4].pair=['','J']
  input.keys.add('J')
  const current=()=>pressedJoint(routes,input,devices,manual,4)
  const hint=()=>hintRoute(routes,devices,input,4,manual)
  assert.equal(current(),4)
  assert.equal(hint(),4)
  manual[4]=0
  assert.equal(current(),3)
  assert.equal(hint(),3)
  manual[3]=-12
  assert.equal(current(),-1)
  assert.equal(hint(),4)
  input.keys.add('A')
  assert.equal(current(),0)
  assert.equal(hint(),0)
  devices.find(d=>d.id==='keys')!.active=false
  assert.equal(current(),-1)
  assert.deepEqual([...input.keys],['J','A'])
  assert.deepEqual(manual,[null,null,null,-12,0,null])
})

test('相反方向同时按下只显示按键提示，余下按键可自然恢复联动',()=>{
  const devices=initialDevices(),routes=preset(true),input=blankInput()
  const current=()=>pressedJoint(routes,input,devices)
  input.x=1;input.y=-1
  assert.equal(current(),-1)
  input.keys.add('A');input.keys.add('D')
  assert.equal(opposed(routes[0],input),true)
  assert.equal(current(),-1)
  assert.equal(hintRoute(routes,devices,input,2),0)
  input.keys.delete('D')
  assert.equal(current(),0)
  input.keys.clear()
  for(const [source,a,b] of [['mouse.6',1,2],['mouse.7',8,16]] as const){
    routes[4].source=source
    input.buttons=a
    assert.equal(current(),4)
    input.buttons=a|b
    assert.equal(current(),-1)
    assert.equal(hintRoute(routes,devices,input,2),4)
    input.buttons=b
    assert.equal(current(),4)
  }
  input.buttons=0;input.wheel=-1
  assert.equal(current(),5)
  input.wheel=0
  assert.equal(current(),-1)
})

test('仅匹配当前可见关节、外壳和电机，排除静止底座、隐藏网格与附件，J0 保留零值',()=>{
  const part=new Mesh()
  part.name='J0'
  assert.equal(partOfJoint(part,0),true)
  part.name='base'
  assert.equal(partOfJoint(part,0),false)
  part.name='Sakura_Base';part.userData.shell=0
  assert.equal(partOfJoint(part,0),false)
  part.name='Sakura_J0'
  assert.equal(partOfJoint(part,0),true)
  delete part.userData.shell
  part.name='motor';part.userData.drive=0
  assert.equal(partOfJoint(part,0),true)
  assert.equal(partOfJoint(part,1),false)
  part.visible=false
  assert.equal(partOfJoint(part,0),false)
  part.visible=true;part.userData.attachment=true
  assert.equal(partOfJoint(part,0),false)
  part.geometry.dispose();part.material.dispose()
})

test('临时材质只在绘制期间生效，跨主题复用，异常后释放，原网格与共享材质可直接交还回放',()=>{
  const cue=new JointCue(),geometry=new BufferGeometry()
  const original=new MeshStandardMaterial({color:0x665544,roughness:.3})
  original.customProgramCacheKey=()=> 'existing finish'
  original.onBeforeCompile=()=>{}
  const shared=[original]
  const a=new Mesh(geometry,shared),b=new Mesh(geometry,shared),c=new Mesh(geometry,shared)
  a.name='J2';b.name='J3';c.userData.drive=2
  c.visible=false
  const parts=[a,b,c]
  cue.select(parts,2,false)
  let variant:MeshStandardMaterial|undefined
  let released=0,sourceReleased=0
  original.addEventListener('dispose',()=>sourceReleased++)
  cue.draw(()=>{
    assert.equal(a.geometry,geometry)
    assert.notEqual(a.material,shared)
    assert.equal(b.material,shared)
    assert.equal(c.material,shared)
    variant=a.material[0]
    assert.notEqual(variant,original)
    assert.equal(variant.onBeforeCompile,original.onBeforeCompile)
    assert.equal(variant.customProgramCacheKey,original.customProgramCacheKey)
    assert.equal(variant.emissive.getHex(),cueColor(2,false))
    assert.notEqual(variant.color.getHex(),original.color.getHex())
    variant.addEventListener('dispose',()=>released++)
  })
  assert.equal(a.material,shared)
  assert.equal(original.color.getHex(),0x665544)
  assert.equal(original.emissive.getHex(),0)
  original.transparent=true;original.depthWrite=false;original.opacity=.44
  c.visible=true
  cue.select(parts,2,true)
  assert.throws(()=>cue.draw(()=>{
    const lit=a.material[0]
    assert.equal(lit,variant)
    assert.equal(lit.emissive.getHex(),cueColor(2,true))
    assert.equal(lit.transparent,true)
    assert.equal(lit.depthWrite,false)
    assert.equal(lit.opacity,.44)
    assert.equal(a.material,c.material)
    throw Error('draw error')
  }),/draw error/)
  for(const part of parts)assert.equal(part.material,shared)
  cue.select(parts,-1,false)
  cue.draw(()=>{for(const part of parts)assert.equal(part.material,shared)})
  cue.dispose();cue.dispose()
  assert.equal(released,1)
  assert.equal(sourceReleased,0)
  original.dispose();geometry.dispose()
})

test('软件视口按 RGBA 字节着色，保留透明度，明暗主题取同一套通道色',()=>{
  assert.equal(cuePixel(0x44000000,0xff0000)>>>0,0x44000060)
  assert.equal(cuePixel(0xff000000,0x0000ff)>>>0,0xff600000)
  assert.equal(cueColor(-1,false),-1)
  assert.equal(cueColor(6,true),-1)
  for(let i=0;i<6;i++){
    assert.notEqual(cueColor(i,false),cueColor(i,true))
    assert.equal(cuePixel(0x7f664422,cueColor(i,false))>>>24,0x7f)
  }
})
