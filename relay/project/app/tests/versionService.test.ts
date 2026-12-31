import {test} from 'node:test'
import assert from 'node:assert/strict'
import {versionService,type VersionQuery} from '../src/versionService.ts'
import type {RelayVersions} from '../src/updates.ts'
const value={format:'relay-versions',schema:1,web:'1.2.3',stable:'1.2.0'} as const
function memory(){
  const data=new Map<string,string>()
  return ()=>({getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>data.set(k,v),removeItem:(k:string)=>data.delete(k)}) as unknown as Storage
}
test('首次匿名访问静默，选择启用后下次访问只查一次，关闭后不查', async ()=>{
  const store=memory()
  let count=0
  const create=()=>versionService(true,async()=>{count++;return value},store)
  const first=create()
  first.start()
  assert.equal(count,0)
  assert.equal(first.setAuto(true),true)
  const next=create()
  next.start()
  next.start()
  await next.check()
  assert.equal(count,1)
  assert.deepEqual(next.snapshot().result,value)
  assert.ok(next.snapshot().checkedAt)
  assert.equal(next.setAuto(false),true)
  create().start()
  assert.equal(count,1)
})
test('非官网环境不读取偏好、不联网，存储不可用时保留手动检查',async()=>{
  let touched=false
  const query=async()=>{touched=true;return value}
  const locked=()=>{touched=true;throw Error()}
  const offline=versionService(false,query,locked)
  assert.equal(offline.setAuto(true),false)
  offline.start()
  await offline.check()
  assert.equal(touched,false)
  const privateMode=versionService(true,query,locked)
  assert.equal(privateMode.snapshot().auto,false)
  assert.equal(privateMode.setAuto(true),false)
  await privateMode.check()
  assert.deepEqual(privateMode.snapshot().result,value)
})
test('取消慢请求后立即重试，过期回调与失败均不覆盖上次有效清单',async()=>{
  let release!:(x:RelayVersions)=>void
  let calls=0,aborted=false
  const query:VersionQuery=signal=>{
    calls++
    if(calls===1)return new Promise(done=>{
      release=done
      signal.addEventListener('abort',()=>{aborted=true})
    })
    if(calls===2)return Promise.resolve(value)
    throw Error('网络暂不可用')
  }
  const service=versionService(true,query,memory())
  const old=service.check()
  await service.check()
  assert.equal(calls,1)
  service.cancel()
  assert.equal(aborted,true)
  await service.check()
  release({...value,web:'9.9.9'})
  await old
  assert.equal(service.snapshot().result?.web,'1.2.3')
  await service.check()
  assert.equal(service.snapshot().problem,'网络暂不可用')
  assert.equal(service.snapshot().result?.web,'1.2.3')
  assert.equal(service.snapshot().busy,false)
})
