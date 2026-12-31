import {useSyncExternalStore} from 'react'
import {bus} from '../engine.ts'
import {describe,decodeProject,encodeProject,type Project} from '../project.ts'

export type Snapshot=ReturnType<typeof describe>&{id:number}
type Mode='idle'|'queued'|'saving'|'saved'|'unavailable'
type Status={enabled:boolean;mode:Mode;time?:string;revision:number}
const pref='relay.projects.auto.v1'
const stores=['catalog','bodies']
const maximum=3
const unavailable='本地存档不可用。请导出项目文件，或检查本地存储权限和剩余空间。'

function database(){
  return new Promise<IDBDatabase>((ok,fail)=>{
    const request=indexedDB.open('relay.workspace.v1',1)
    request.onupgradeneeded=()=>{
      request.result.createObjectStore(stores[0],{keyPath:'id',autoIncrement:true})
      request.result.createObjectStore(stores[1])
    }
    request.onerror=()=>fail(Error(unavailable))
    request.onblocked=()=>fail(Error(unavailable))
    request.onsuccess=()=>{
      const db=request.result
      db.onversionchange=()=>db.close()
      ok(db)
    }
  })
}
// 目录和正文在同一事务中写入、轮换。浏览目录时无需反序列化所有历史片段。
async function transact<T>(mode:IDBTransactionMode,run:(catalog:IDBObjectStore,bodies:IDBObjectStore,set:(v:T)=>void)=>void){
  const db=await database()
  try{
    return await new Promise<T>((ok,fail)=>{
      const tx=db.transaction(stores,mode)
      let value:T
      tx.oncomplete=()=>ok(value)
      tx.onabort=()=>fail(Error(unavailable))
      run(tx.objectStore(stores[0]),tx.objectStore(stores[1]),v=>{value=v})
    })
  }finally{db.close()}
}
export function listSnapshots(){
  return transact<Snapshot[]>('readonly',(catalog,_,set)=>{
    const q=catalog.getAll()
    q.onsuccess=()=>set(q.result.reverse())
  })
}
export async function readSnapshot(id:number){
  const text=await transact<unknown>('readonly',(_,bodies,set)=>{
    const q=bodies.get(id)
    q.onsuccess=()=>set(q.result)
  })
  if(typeof text!=='string')throw Error('此存档已被更新，请重新打开项目面板')
  return decodeProject(text)
}
export async function removeSnapshot(id:number){
  await transact<void>('readwrite',(catalog,bodies)=>{catalog.delete(id);bodies.delete(id)})
  patch({revision:status.revision+1,...(status.mode==='saved'?{mode:'idle',time:undefined}:{})})
}
function store(project:Project,text:string){
  return transact<void>('readwrite',(catalog,bodies)=>{
    const row=catalog.add(describe(project))
    row.onsuccess=()=>{
      bodies.add(text,row.result)
      const keys=catalog.getAllKeys()
      keys.onsuccess=()=>{
        for(const key of keys.result.slice(0,-maximum)){catalog.delete(key);bodies.delete(key)}
      }
    }
  })
}

let enabled=true
try{enabled=localStorage.getItem(pref)!=='off'}catch{ /* 导出独立于存储权限 */ }
let status:Status={enabled,mode:'idle',revision:0}
const listeners=new Set<()=>void>()
function patch(message:Partial<Status>){
  status={...status,...message}
  listeners.forEach(notify=>notify())
}
const subscribe=(notify:()=>void)=>{listeners.add(notify);return ()=>{listeners.delete(notify)}}
export function useHistory(){return useSyncExternalStore(subscribe,()=>status)}
let timer:number|undefined
let version=0,done=0
let writing=false
export function setAutosave(on:boolean){
  clearTimeout(timer);timer=undefined
  patch({enabled:on,mode:'idle'})
  try{localStorage.setItem(pref,on?'on':'off')}catch{bus.toast('自动存档偏好仅在本次打开时生效',true)}
  if(on&&version>done)queue()
}
export async function checkpoint(manual=true){
  if(writing||bus.record||(!manual&&(!status.enabled||version<=done)))return false
  writing=true
  clearTimeout(timer);timer=undefined
  const saving=version
  patch({mode:'saving'})
  try{
    const project=bus.snapshot()
    await store(project,encodeProject(project))
    done=saving
    patch({mode:'saved',revision:status.revision+1,time:project.created})
    return true
  }catch{
    if(status.mode!=='unavailable')bus.toast(unavailable,true)
    patch({mode:'unavailable'})
    return false
  }finally{
    writing=false
    if(status.enabled&&version!==saving&&!bus.record)queue()
  }
}
function queue(){
  if(writing||!status.enabled||bus.record||version<=done)return
  clearTimeout(timer)
  patch({mode:'queued'})
  timer=window.setTimeout(()=>void checkpoint(false),650)
}
export function monitorProjects(){
  // 启动只挂接通知。不会把内置演示、尚未应用的外观或输入事件写成用户存档。
  version=done=bus.projectRevision
  let recording=!!bus.record
  bus.subscribe(()=>{
    const end=recording&&!bus.record
    recording=!!bus.record
    if(bus.projectRevision===version&&!end)return
    version=bus.projectRevision
    queue()
  })
  const flush=()=>{if(timer!==undefined&&!bus.record)void checkpoint(false)}
  window.addEventListener('pagehide',flush)
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flush()})
}
