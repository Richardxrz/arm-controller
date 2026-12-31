import assert from 'node:assert/strict'
import test from 'node:test'
import {selectGesture,wheelIntent,zoomFactor,viewerWheel,isViewerWheel} from '../src/gestures.ts'

const wheel=(deltaX=0,deltaY=100,deltaMode=0)=>({
  deltaX,deltaY,deltaMode,altKey:false,metaKey:false,ctrlKey:false,
})

test('自动识别横向、精细像素滚动与连续快速滑动，保留鼠标滚轮',()=>{
  assert.equal(wheelIntent(wheel(),'自动',false),'zoom')
  assert.equal(wheelIntent(wheel(0,3,1),'自动',false),'zoom')
  assert.equal(wheelIntent(wheel(0,-1,2),'自动',false),'zoom')
  assert.equal(wheelIntent(wheel(16,-70),'自动',false),'pan')
  assert.equal(wheelIntent(wheel(0,-22),'自动',true),'pan')
  assert.equal(wheelIntent(wheel(0,66.5),'自动',false),'pan')
  assert.equal(wheelIntent(wheel(0,66),'自动',false,true),'pan')
  assert.equal(wheelIntent(wheel(0,0),'自动',false),'none')
  assert.equal(wheelIntent(wheel(0,NaN),'自动',false),'none')
})

test('滚轮映射和设备偏好不影响修饰键缩放，触控板捏合优先',()=>{
  assert.equal(wheelIntent(wheel(),'自动',true),'input')
  assert.equal(wheelIntent(wheel(0,3,1),'自动',true),'input')
  assert.equal(wheelIntent(wheel(0,12),'鼠标',true),'input')
  assert.equal(wheelIntent(wheel(0,-110),'触控板',true),'pan')
  for(const style of ['自动','鼠标','触控板'] as const){
    assert.equal(wheelIntent({...wheel(),altKey:true},style,true),'zoom')
    assert.equal(wheelIntent({...wheel(0,-20),ctrlKey:true},style,true),'pinch')
    assert.equal(wheelIntent({...wheel(),metaKey:true},style,true),'pinch')
  }
  for(const deltaMode of [0,1,2]){
    for(const pinch of [true,false]){
      const inside=zoomFactor(-120,deltaMode,pinch)
      const outside=zoomFactor(120,deltaMode,pinch)
      assert.ok(inside>1&&inside<2&&outside>0&&outside<1)
      assert.ok(Math.abs(outside*inside-1)<1e-10)
    }
  }
})

test('全局和局部判定一致，不拦截镜头以外的滚动或混合不同视口',()=>{
  const root=(workspace=true)=>({closest:()=>workspace})
  const first=root(),second=root(),replay=root(false)
  const make=(view:typeof first|null,y:number,t:number)=>({
    ...wheel(0,y),target:{closest:()=>view},timeStamp:t
  }) as unknown as WheelEvent
  assert.equal(isViewerWheel(make(null,10,5),false),false)
  const input=make(first,120,1)
  assert.equal(isViewerWheel(input,true),false)
  assert.equal(viewerWheel(input,false),'input')
  assert.equal(viewerWheel(make(first,13,24),false),'pan')
  assert.equal(viewerWheel(make(first,80,80),false),'pan')
  assert.equal(viewerWheel(make(second,80,90),false),'zoom')
  assert.equal(viewerWheel(make(first,80,260),false),'zoom')
  assert.equal(viewerWheel(make(replay,100,260),true),'zoom')
})

test('拖拽后回到原点、多指或取消均不误触关节选择',()=>{
  const tap=selectGesture()
  const sample=(pointerId:number,x=0,button=0)=>({pointerId,clientX:x,clientY:0,button,isPrimary:pointerId===1})
  tap.down(sample(1))
  assert.equal(tap.up(sample(1)),true)
  tap.down(sample(1))
  tap.move(sample(1,18));tap.move(sample(1))
  assert.equal(tap.up(sample(1)),false)
  tap.down(sample(1));tap.down(sample(2))
  assert.equal(tap.active(),2)
  assert.equal(tap.up(sample(2)),false)
  assert.equal(tap.up(sample(1)),false)
  tap.down(sample(1));tap.cancel(1)
  assert.equal(tap.up(sample(1)),false)
  tap.down(sample(1,0,2))
  assert.equal(tap.up(sample(1,0,2)),false)
  tap.down(sample(1));tap.reset()
  assert.equal(tap.up(sample(1)),false)
  tap.down(sample(1));assert.equal(tap.up(sample(1,4)),true)
})
