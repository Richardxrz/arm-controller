import test from 'node:test'
import assert from 'node:assert/strict'
import {Box3,OrthographicCamera,Vector3} from 'three'
import {expandFrame,orbitPath,progress} from '../src/orbit.ts'

test('四个视角的 12 条路径保持单位半径，俯视终点的方位角没有突跳',()=>{
  const dirs=[[.325,.475,1],[0,.045,1],[1,.08,.001],[0,1,.0001]].map(q=>new Vector3().fromArray(q).normalize())
  for(const a of dirs)for(const b of dirs)if(a!==b){
    const p=orbitPath(a,b)
    let last=Math.atan2(a.x,a.z)
    assert.ok(p.at(0).distanceTo(a)<1e-8)
    for(let i=1;i<=120;i++){
      const q=p.at(i/120),yaw=Math.atan2(q.x,q.z)
      assert.ok(Math.abs(yaw-last)<.014)
      assert.ok(Math.abs(q.length()-1)<1e-10)
      last=yaw
    }
    assert.ok(p.at(1).distanceTo(b)<1e-8)
  }
})
test('各类刷新率按实际时钟停止，丢帧后不会累积数秒延迟',()=>{
  for(const hz of [7,10,15,30,60,90,120,144]){
    const step=1000/hz
    for(const span of [196,368,552,623]){
      const f=progress(span,100)
      let k=0,end=0,changed=0
      for(let j=0;j<=Math.ceil(span/step)+1;j++){
        const now=100+j*step
        const next=f(now,false)
        assert.ok(next>=k&&next<=1)
        if(next>k)changed++
        k=next
        if(k===1){end=now-100;break}
      }
      assert.ok(changed>=2 && k===1)
      assert.ok(end>=span-.001&&end<=span+step+.001)
    }
  }
  const delayed=progress(500,0)
  delayed(8,false)
  assert.equal(delayed(900,false),.5)
  assert.equal(delayed(912,false),1)
  const stalled=progress(500,0)
  assert.equal(stalled(2400,false),.5)
  assert.equal(stalled(2416,false),1)
  assert.equal(progress(500,0)(0,true),1)
})
test('中途反向起点连续，转动走短弧',()=>{
  const a=new Vector3(.1,0,-1).normalize(),b=new Vector3(-.1,0,-1).normalize()
  const path=orbitPath(a,b)
  const mid=path.at(.5).clone()
  assert.ok(mid.z<-.9999)
  assert.ok(orbitPath(mid,a).at(0).distanceTo(mid)<1e-9)
})

test('预设构图只在接近边缘时扩展，手臂收回后不反复推拉镜头',()=>{
  const c=new OrthographicCamera(-450,450,240,-260),size=new Vector3(570,375,145)
  const inside=new Box3(new Vector3(-298,-207,-1300),new Vector3(350,190,-1100))
  assert.equal(expandFrame(c,size,inside,false),null)
  assert.ok(expandFrame(c,size,inside,true))
  const raised=new Box3(new Vector3(-259,-181,-1420),new Vector3(480,330,-1160))
  const next=expandFrame(c,size,raised,false)!
  assert.deepEqual(next.offset.toArray(),[97.5,71.25,0])
  assert.deepEqual(next.size.toArray(),[765,517.5,145])
  const centered=raised.clone().translate(next.offset.clone().negate())
  c.top=320;c.bottom=-360
  assert.equal(expandFrame(c,next.size,centered,false),null)
  assert.equal(expandFrame(c,next.size,inside,false),null)
  assert.deepEqual(size.toArray(),[570,375,145])
})
