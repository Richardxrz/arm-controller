import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {addDrives} from '../src/drives.ts'
import {bracket,floorZ,catalogue,mounts,properties} from '../src/motors.ts'

const near=(a:number,b:number,tol=1e-6)=>assert.ok(Math.abs(a-b)<=tol,a+' vs '+b)

test('两个 8009、三个 4340，J2 沿用预览原件，不叠加电机',()=>{
  assert.deepEqual(mounts.map(m=>[m.joint,m.sku]),[[0,'8009'],[1,'8009'],[3,'4340'],[4,'4340'],[5,'4340']])
  near(mounts.reduce((n,m)=>n+properties(m).kg,0),2.878)
  near(mounts.filter(m=>m.joint!==1).reduce((n,m)=>n+properties(m).kg,0),1.982)
  near(floorZ,-126.7)
})

test('整机外形质心的轴向和横向惯量为正，按 SI 单位复算',()=>{
  for(const m of mounts){
    const s=catalogue[m.sku],q=properties(m)
    near(q.axial,s.g*s.mm**2/8e9,1e-12)
    near(q.transverse,s.g*(3*s.mm**2+4*s.depth**2)/48e9,1e-12)
    assert.ok(q.transverse>q.axial/2&&q.axial>0)
    assert.ok(s.free>s.rpm&&s.peak>s.rated)
  }
})

test('直驱和双板间的传动电机都遵从各自安装坐标和圆柱包络',()=>{
  const parents=Array.from({length:6},()=>new T.Group())
  const pivots=parents.map((p,i)=>{
    const joint=new T.Group()
    joint.position.set(i+1,2*i-10,18-i);p.add(joint)
    return joint
  })
  const pieces:T.Mesh[]=[]
  addDrives(pivots,pieces,[])
  assert.equal(pieces.length,10)
  for(const m of mounts){
    const s=catalogue[m.sku],pivot=pivots[m.joint],parent=parents[m.joint]
    const [body,flange]=pieces.filter(p=>p.userData.drive===m.joint)
    const remote=m.joint===5
    assert.equal(body.parent,remote?pivots[3]:parent)
    assert.equal(flange.parent,remote?pivots[3]:pivot)
    const u=remote?new T.Vector3().fromArray(bracket.direction):m.axis==='Z'?new T.Vector3(0,0,1):new T.Vector3(0,1,0)
    if(remote){pivots[3].rotation.set(0,0,0);parents[3].updateMatrixWorld(true)}
    const center=remote?pivots[3].position.clone().add(new T.Vector3().fromArray(bracket.center)):
      pivot.position.clone().addScaledVector(u,m.offset)
    const v=new T.Vector3()
    for(const angle of [-1.57,-.15,0,.3,1.57]){
      pivot.setRotationFromAxisAngle(u,angle)
      parent.updateMatrixWorld(true)
      let radius=0,min=Infinity,max=-Infinity
      for(const part of [body,flange]){
        near(part.getWorldPosition(v).distanceTo(center),0)
        const att=part.geometry.getAttribute('position')
        for(let i=0;i<att.count;i++){
          v.fromBufferAttribute(att,i).applyMatrix4(part.matrixWorld).sub(center)
          const depth=v.dot(u)
          min=Math.min(min,depth);max=Math.max(max,depth)
          radius=Math.max(radius,v.addScaledVector(u,-depth).length())
        }
      }
      near(2*radius,s.mm,.00002);near(max-min,s.depth,.00002)
      near(max+min,0,.00002)
    }
  }
})
