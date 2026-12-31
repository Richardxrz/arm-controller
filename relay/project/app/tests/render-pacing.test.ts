import {test} from 'node:test'
import assert from 'node:assert/strict'
import {frameRate,MotionBudget,RenderPacer,renderRatio,settleMs} from '../src/renderPacing.ts'

for(const hz of [60,75,90,120,144,165]){
  test(hz+' Hz 保留帧间余量，鼠标操作不受固定 13.6 ms 阈值影响',()=>{
    for(const active of [false,true]){
      const rate=frameRate('webgl',active,false)
      const scheduler=new RenderPacer()
      const stamps:number[]=[]
      for(let i=0;i<hz*5;i++){
        const now=i*1000/hz
        if(scheduler.ready(now,rate))stamps.push(now)
      }
      assert.ok(Math.abs(stamps.length-Math.min(hz,rate)*5)<=1)
      const longest=Math.max(...stamps.slice(1).map((t,i)=>t-stamps[i]))
      assert.ok(longest<=Math.ceil(hz/rate)*1000/hz+.01)
    }
  })
}
test('慢帧不补绘，转入遮挡、恢复和切换帧率时立即允许一次绘制',()=>{
  const p=new RenderPacer()
  assert.ok(p.ready(100,60))
  assert.equal(p.ready(108,60),false)
  assert.ok(p.ready(9000,60))
  assert.equal(p.ready(9001,60),false)
  assert.ok(p.ready(9002,12))
  assert.equal(p.ready(9005,12),false)
  p.reset()
  assert.ok(p.ready(9006,12))
  assert.equal(p.ready(NaN,12),false)
  assert.equal(frameRate('webgl',true,true),12)
  assert.equal(frameRate('cpu',true,true),8)
  assert.equal(frameRate('cpu',false,false),30)
})
test('自动档忽略单次慢帧，识别连续延迟，稳定后恢复，精细档始终保持原画质',()=>{
  for(const [step,cost] of [[40,1],[17,14]]){
    const b=new MotionBudget()
    b.submitted(0,55,false)
    for(let i=1;i<=3;i++){
      assert.equal(b.light(step*i,'auto','webgl',true,false),false)
      b.submitted(step*i,cost,false)
    }
    const now=step*4
    assert.equal(b.light(now,'auto','webgl',true,false),true)
    assert.equal(b.light(now,'detail','webgl',true,false),false)
    assert.equal(b.light(now+settleMs-1,'auto','webgl',false,false),true)
    assert.equal(b.light(now+settleMs,'auto','webgl',false,false),false)
    assert.equal(b.light(now+settleMs+1,'auto','webgl',true,false),false)
  }
})
test('流畅档、CPU 和失焦只在运动中降载，遮挡限速不记作掉帧',()=>{
  const b=new MotionBudget()
  assert.equal(b.light(0,'smooth','webgl',false,false),false)
  assert.ok(b.light(1,'smooth','webgl',true,false))
  assert.ok(b.light(2,'auto','cpu',true,false))
  assert.ok(b.light(3,'auto','webgl',true,true))
  for(let i=1;i<=8;i++)b.submitted(i*90,87,true)
  assert.equal(b.light(740,'auto','webgl',true,false),false)
  assert.equal(b.light(750,'detail','cpu',true,true),false)
  assert.equal(b.light(1000,'smooth','cpu',false,false),false)
})
test('保持原有像素上限，运动时降低分辨率且保持 CSS 投影比例',()=>{
  for(const [w,h,dpr] of [[380,420,3],[960,600,1],[1540,840,1.25],[3840,2160,2]]){
    const full=renderRatio('webgl',w,h,dpr,false)
    const cpu=renderRatio('cpu',w,h,dpr,false)
    assert.equal(full,Math.min(1.5,Math.max(1.16,dpr),Math.sqrt(1920*1200/(w*h))))
    assert.equal(cpu,Math.min(1.45,Math.sqrt(850000/(w*h))))
    for(const kind of ['webgl','cpu'] as const){
      const reduced=renderRatio(kind,w,h,dpr,true)
      assert.ok(reduced>0&&reduced<renderRatio(kind,w,h,dpr,false))
      assert.ok(w*h*reduced*reduced<=(kind==='cpu'?380000:1280*810)+1)
    }
  }
})
test('软件 WebGL 即使掉到每帧 230 ms 仍可触发降载，后台时长不计为慢帧',()=>{
  const b=new MotionBudget()
  for(let i=0;i<4;i++){
    const now=i*230
    assert.equal(b.light(now,'auto','webgl',true,false),false)
    b.submitted(now,1,false)
  }
  assert.equal(b.light(920,'auto','webgl',true,false),true)
  b.reset()
  for(let i=0;i<6;i++){
    b.light(i*2500,'auto','webgl',true,false)
    b.submitted(i*2500,1,false)
  }
  assert.equal(b.light(15000,'auto','webgl',true,false),false)
})
test('慢速输入之间的空闲刷新不应被判作连续掉帧',()=>{
  const b=new MotionBudget()
  for(let i=0;i<10;i++){
    const now=i*100
    assert.equal(b.light(now,'auto','webgl',true,false),false)
    b.submitted(now,2,false)
    for(let k=1;k<=4;k++)assert.equal(b.light(now+k*17,'auto','webgl',false,false),false)
  }
})

test('持续输入时启动抖动不会永久锁住低分辨率，反复降载则延长下一次恢复的等待',()=>{
  const b=new MotionBudget()
  let t=0
  function step(dt:number){
    t+=dt
    const light=b.light(t,'auto','webgl',true,false)
    b.submitted(t,3,false)
    return light
  }
  for(let i=0;i<4;i++)step(55)
  assert.equal(step(16),true)
  for(let i=0;i<132;i++)step(16)
  assert.equal(step(16),false)
  for(let i=0;i<4;i++)step(55)
  for(let i=0;i<170;i++)assert.equal(step(16),true)
  for(let i=0;i<220;i++)step(16)
  assert.equal(step(16),false)
})
