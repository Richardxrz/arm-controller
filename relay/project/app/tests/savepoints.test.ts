import {test} from 'node:test'
import assert from 'node:assert/strict'
import {differences,nameTaken,saveName} from '../src/mac/savePoints.ts'
import {original} from '../src/appearance.ts'
import {initialSetup} from '../src/loadRig.ts'
import {initialDevices,defaults} from '../src/signal.ts'
import {decodeProject,encodeProject,type Project} from '../src/project.ts'

function create():Project{
  return {look:original(),profile:initialSetup(),created:new Date().toISOString(),devices:initialDevices(),routes:defaults(),
    clips:[{name:'校对',date:'本机',frames:[{t:0,v:[1,2,3,4,5,6]},{t:.02,v:[6,5,4,3,2,1],cut:true}]}]}
}
test('保存点名称保留原文，按大小写、全角、空白判断重名',()=>{
  assert.equal(saveName(' 周六的设置 '),'周六的设置')
  assert.ok(nameTaken('Ａ　B 组','a b   组'))
  assert.ok(!nameTaken('原版 1','原版 2'))
  assert.equal(saveName('👋'.repeat(32)),'👋'.repeat(32))
  for(const x of ['\t','a\u0000b','a\u202eb','a\u2068b','字'.repeat(33)])assert.throws(()=>saveName(x))
})
test('已应用配置、细微角度变化、原始时间与连续性标记独立对比',()=>{
  const now=create(),next=decodeProject(encodeProject(now))
  next.created='2026-01-02T00:00:00.000Z'
  next.look=Object.fromEntries(Object.entries(next.look).reverse()) as typeof next.look
  assert.deepEqual(differences(now,next),{axes:[],sources:0,look:false,profile:false,clips:0})
  const row=next.clips[0].frames[1]
  row.v[5]+=.000001
  assert.equal(differences(now,next).clips,1)
  row.v[5]=1;row.cut=false
  assert.equal(differences(now,next).clips,1)
  row.cut=true;row.t=.020001
  assert.equal(differences(now,next).clips,1)
  row.t=.02
  next.devices[1].active=false
  next.routes[2].flip=!now.routes[2].flip
  next.routes[4].gain=1.7
  next.profile.plate=3.91
  next.look.scheme='dark'
  assert.deepEqual(differences(now,next),{axes:['J2','J4'],sources:1,look:true,profile:true,clips:0})
})
test('预览删除与增加的片段，不触碰当前项目或原始数据',()=>{
  const a=create(),b=create(),copy=structuredClone(a)
  b.clips=[]
  assert.equal(differences(a,b).clips,1)
  assert.equal(differences(b,a).clips,1)
  assert.deepEqual(a,copy)
})