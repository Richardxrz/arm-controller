import {listDrafts,recoveryJournal} from './recovery.ts'
import {useSyncExternalStore} from 'react'
import {keepLimit,nameTaken,saveName} from './savePoints.ts'
import {bus} from '../engine.ts'
import {describe,decodeProject,encodeProject,type Project} from '../project.ts'

export type Snapshot=ReturnType<typeof describe>&{id:number}
export type SavedPoint=Snapshot & {name:string}
type Mode='idle'|'queued'|'saving'|'saved'|'unavailable'
type Status={enabled:boolean;mode:Mode;time?:string;revision:number}
const pref='relay.projects.auto.v1'
const updates='relay.projects.catalog.v1'
const stores=['catalog','bodies']
const maximum=3
const unavailable='本地存档不可用。请导出项目文件，或检查本地存储权限和剩余空间。'

// 独立保存点与旧版共用的三个轮换位置完全分离，旧版也不能将其轮换掉。
function database(keep:boolean){
  return new Promise<IDBDatabase>((ok,fail)=>{
    let blocked=false
    const request=indexedDB.open(keep?'relay.keep.v1':'relay.workspace.v1',1)
    request.onupgradeneeded=()=>{
      request.result.createObjectStore(stores[0],{keyPath:'id',autoIncrement:true})
      request.result.createObjectStore(stores[1])
    }
    request.onerror=()=>fail(Error(unavailable))
    request.onblocked=()=>{blocked=true;fail(Error(unavailable))}
    request.onsuccess=()=>{
      const db=request.result
      if(blocked){db.close();return}
      db.onversionchange=()=>db.close()
      ok(db)
    }
  })
}
// 目录和正文在同一事务中写入、轮换。浏览目录时无需反序列化所有历史片段。
async function transact<T>(mode:IDBTransactionMode,run:(catalog:IDBObjectStore,bodies:IDBObjectStore,set:(v:T)=>void)=>void,keep=false){
  const db=await database(keep)
  try{
    return await new Promise<T>((ok,fail)=>{
      const tx=db.transaction(stores,mode)
      let value:T
      tx.oncomplete=()=>ok(value)
      tx.onabort=()=>fail(Error(tx.error?.name==='QuotaExceededError'?'本机空间不足。旧存档仍保留，请导出项目文件。':unavailable))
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
export function listKept(){
  return transact<SavedPoint[]>('readonly',(catalog,_,set)=>{
    const q=catalog.getAll()
    q.onsuccess=()=>set(q.result.reverse())
  },true)
}
export async function keepSnapshot(name:string,project:Project){
  const label=saveName(name)
  const text=encodeProject(project)
  const issue=await transact<string>('readwrite',(catalog,bodies,set)=>{
    const all=catalog.getAll()
    all.onsuccess=()=>{
      const items=all.result as SavedPoint[]
      if(items.length>=keepLimit){set('保存点已满，请先导出或删除不再需要的保存点');return}
      if(items.some(x=>nameTaken(x.name,label))){set('已有同名保存点，请换个名称');return}
      const added=catalog.add({...describe(project),name:label})
      added.onsuccess=()=>{bodies.add(text,added.result);set('')}
    }
  },true)
  if(issue)throw Error(issue)
  patch({revision:status.revision+1})
  announce()
}
export async function readSnapshot(id:number,kept=false){
  const text=await transact<unknown>('readonly',(_,bodies,set)=>{
    const q=bodies.get(id)
    q.onsuccess=()=>set(q.result)
  },kept)
  if(typeof text!=='string')throw Error('此存档已被更新，请重新打开项目面板')
  return decodeProject(text)
}
let lastSaved:number|undefined
export async function removeSnapshot(id:number,kept=false){
  await transact<void>('readwrite',(catalog,bodies)=>{catalog.delete(id);bodies.delete(id)},kept)
  const removed=!kept&&id===lastSaved
  if(removed)lastSaved=undefined
  patch({revision:status.revision+1,...(removed?{time:undefined,...(status.mode==='saved'?{mode:'idle'}:{})}:{})})
  announce()
}
function store(project:Project,text:string){
  return transact<number>('readwrite',(catalog,bodies,set)=>{
    const row=catalog.add(describe(project))
    row.onsuccess=()=>{
      bodies.add(text,row.result)
      set(Number(row.result))
      const keys=catalog.getAllKeys()
      keys.onsuccess=()=>{
        for(const key of keys.result.slice(0,-maximum)){catalog.delete(key);bodies.delete(key)}
      }
    }
  })
}

function preference(){
  try{
    const value=localStorage.getItem(pref)
    return value==='off'?false:value==='on'?true:null
  }catch{return null}
}
let status:Status={enabled:preference()??true,mode:'idle',revision:0}
const listeners=new Set<()=>void>()
function patch(message:Partial<Status>){
  status={...status,...message}
  listeners.forEach(notify=>notify())
}
const subscribe=(notify:()=>void)=>{listeners.add(notify);return ()=>{listeners.delete(notify)}}
export const readHistory=():Readonly<Status>=>status
export function useHistory(){return useSyncExternalStore(subscribe,readHistory)}
let timer:number|undefined
let version=0,done=0
let writing=false
export const journal=recoveryJournal(bus.inProgress,msg=>bus.toast(msg,true))
let localOnly=false
function applyPreference(on:boolean){
  if(status.enabled===on)return
  window.clearTimeout(timer);timer=undefined
  patch({enabled:on,mode:writing?'saving':'idle'})
  journal.observe(bus.record,on)
  if(on&&version>done)queue()
}
export function setAutosave(on:boolean){
  if(status.enabled===on&&!localOnly)return
  applyPreference(on)
  try{localStorage.setItem(pref,on?'on':'off');localOnly=false}
  catch{localOnly=true;bus.toast('自动存档偏好仅在本次打开时生效',true)}
}
// Another tab can change this switch while a save timer is armed. Only adopt
// an explicit persisted choice. Never echo remote events or a missing key.
function syncPreference(external=false){
  if(localOnly&&!external)return
  const on=preference()
  if(on===null)return
  localOnly=false
  applyPreference(on)
}

// Only an invalidation signal crosses windows. No project or recording data
// travels through storage events. Older versions are reconciled on focus.
let channel:BroadcastChannel|undefined
function connect(){
  if(channel)return
  try{
    if(!window.BroadcastChannel)return
    channel=new window.BroadcastChannel(updates)
    channel.onmessage=e=>{if(e.data==='refresh')scheduleRefresh()}
  }catch{channel=undefined}
}
function announce(){
  if(channel)try{channel.postMessage('refresh');return}catch{/* storage fallback */}
  try{localStorage.setItem(updates,Date.now().toString(36)+'-'+Math.random().toString(36).slice(2))}
  catch{/* Local storage may be blocked independently of IndexedDB. */}
}
let refreshTimer:number|undefined
let checking=false,again=false
function scheduleRefresh(){
  if(document.hidden||refreshTimer!==undefined)return
  if(checking){again=true;return}
  refreshTimer=window.setTimeout(()=>{
    refreshTimer=undefined
    if(!document.hidden)void refreshCatalog()
  },40)
}
async function refreshCatalog(){
  checking=true
  const id=lastSaved,stamp=status.time
  let missing=false,unreadable=false
  try{
    if(id!==undefined&&status.mode==='saved'){
      try{missing=!(await listSnapshots()).some(row=>row.id===id&&row.created===stamp)}
      catch{unreadable=true}
    }
    // A checkpoint may have completed while the previous catalog was read.
    // Do not clear its badge, resurrect a rotated snapshot or enqueue a save.
    const stale=(missing||unreadable)&&lastSaved===id&&status.mode==='saved'&&status.time===stamp
    if(stale)lastSaved=undefined
    patch({revision:status.revision+1,...(stale?{mode:unreadable?'unavailable':'idle',time:undefined}:{})})
  }finally{
    checking=false
    if(again){again=false;scheduleRefresh()}
  }
}
export async function checkpoint(manual=true){
  // A suspended tab can wake its timer before the corresponding storage event.
  if(!manual)syncPreference()
  if(writing||bus.record||(!manual&&(!status.enabled||version<=done)))return false
  writing=true
  window.clearTimeout(timer);timer=undefined
  const saving=version
  patch({mode:'saving'})
  try{
    const project=bus.snapshot()
    lastSaved=await store(project,encodeProject(project))
    journal.archived(project)
    done=saving
    patch({mode:'saved',revision:status.revision+1,time:project.created})
    void journal.pending().then(announce)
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
  window.clearTimeout(timer)
  patch({mode:'queued'})
  timer=window.setTimeout(()=>void checkpoint(false),650)
}
let monitoring=false
export function monitorProjects(){
  if(monitoring)return
  monitoring=true
  // 启动只挂接通知。不会把内置演示、尚未应用的外观或输入事件写成用户存档。
  version=done=bus.projectRevision
  let recording=!!bus.record
  journal.observe(bus.record,status.enabled)
  void listDrafts().then(items=>{
    if(items.length&&!bus.record)bus.toast('本机有临时录制，可在「项目与存档」中查看')
  }).catch(()=>{})
  bus.subscribe(()=>{
    const end=recording&&!bus.record
    recording=!!bus.record
    journal.observe(bus.record,status.enabled,end?bus.captures[0]:undefined)
    if(bus.projectRevision===version&&!end)return
    version=bus.projectRevision
    queue()
  })
  const flush=()=>{syncPreference();journal.flush();if(timer!==undefined&&!bus.record)void checkpoint(false)}
  const resume=()=>{syncPreference();scheduleRefresh()}
  connect()
  window.addEventListener('storage',e=>{
    try{if(e.storageArea&&e.storageArea!==localStorage)return}catch{return}
    if(e.key===pref&&(e.newValue==='off'||e.newValue==='on'))syncPreference(true)
    if(e.key===updates||e.key===null)scheduleRefresh()
  })
  syncPreference()
  window.addEventListener('focus',resume)
  window.addEventListener('pagehide',()=>{
    flush()
    channel?.close();channel=undefined
    window.clearTimeout(refreshTimer);refreshTimer=undefined
  })
  window.addEventListener('pageshow',e=>{if(e.persisted){connect();resume()}})
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flush();else resume()})
}
