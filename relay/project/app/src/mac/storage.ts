import {hasDrafts,orphanCount,recoveryJournal} from './recovery.ts'
import {useSyncExternalStore} from 'react'
import {keepLimit,nameTaken,saveName} from './savePoints.ts'
import {bus} from '../engine.ts'
import {skies} from '../appearance.ts'
import {describe,decodeProject,encodeProject,maxClips,projectLimit,type Project} from '../project.ts'

export type Snapshot=ReturnType<typeof describe>&{id:number}
export type SavedPoint=Snapshot & {name:string}
type Mode='idle'|'queued'|'saving'|'saved'|'unavailable'
type Status={enabled:boolean;mode:Mode;time?:string;revision:number;damagedSnapshots?:number;damagedPoints?:number}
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
// 目录和正文始终在同一事务内核对、写入和轮换。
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
function validEntry(row:unknown,kept:boolean):row is Snapshot|SavedPoint{
  if(!row||typeof row!=='object'||Array.isArray(row))return false
  const r=row as SavedPoint
  if(!Number.isSafeInteger(r.id)||r.id<1||typeof r.created!=='string'||r.created.length!==24||
     !Number.isFinite(Date.parse(r.created))||new Date(r.created).toISOString()!==r.created||
     !Number.isInteger(r.clips)||r.clips<0||r.clips>maxClips||!Number.isSafeInteger(r.samples)||r.samples<0||
     !Number.isSafeInteger(r.devices)||r.devices<1||!skies.includes(r.wall))return false
  if(!kept)return !Object.hasOwn(row,'name')
  try{return typeof r.name==='string'&&saveName(r.name)===r.name}catch{return false}
}
const sameSummary=(a:Snapshot,b:ReturnType<typeof describe>)=>
  a.created===b.created&&a.clips===b.clips&&a.samples===b.samples&&a.devices===b.devices&&a.wall===b.wall
function matchesEntry(id:number,kept:boolean,current:unknown,expected?:Snapshot):current is Snapshot{
  if(!validEntry(current,kept)||current.id!==id)return false
  return !expected||validEntry(expected,kept)&&expected.id===id&&sameSummary(current,expected)&&
    (!kept||(expected as SavedPoint).name===(current as SavedPoint).name)
}
function checkedProject(row:Snapshot,text:unknown){
  if(typeof text!=='string')throw Error('存档正文缺失，已保留原目录。')
  const project=decodeProject(text)
  if(!sameSummary(row,describe(project)))throw Error('存档正文与目录不一致，已保留原始记录。')
  return project
}
// 本页最多保留八份已核过的大正文，按 UTF-8 原字节比较，不落盘。目录任一项变化都要重验。
const cacheLimit=64*1024*1024
const utf8=new TextEncoder()
const verified=new Map<string,Uint8Array>()
let cacheBytes=0
let cacheEnabled=true
const entryKey=(row:Snapshot)=>JSON.stringify([
  row.id,row.created,row.clips,row.samples,row.devices,row.wall,(row as SavedPoint).name
])
function forget(key:string){
  const prior=verified.get(key)
  if(prior!==undefined){cacheBytes-=2*key.length+prior.buffer.byteLength;verified.delete(key)}
}
function identical(a:Uint8Array,b:Uint8Array){
  if(a.length!==b.length)return false
  // 两侧均来自 TextEncoder.encode，按完整的 32 位块逐字节核对，最后最多剩 3 字节。
  const words=a.length>>>2
  const left=new Uint32Array(a.buffer,0,words),right=new Uint32Array(b.buffer,0,words)
  for(let i=0;i<words;i++)if(left[i]!==right[i])return false
  for(let i=words*4;i<a.length;i++)if(a[i]!==b[i])return false
  return true
}
function verifyEntry(row:Snapshot,text:unknown,written=false){
  // UTF-8 编码会把孤立代理项换成 U+FFFD，因此这类字符串不能参与缓存比较。
  if(!cacheEnabled||typeof text!=='string'||text.length<128*1024||text.length>projectLimit||
    (/[\ud800-\udfff]/.test(text)&&/[\ud800-\udfff]/u.test(text))){
    if(!written)checkedProject(row,text)
    return
  }
  const key=entryKey(row),prior=verified.get(key),data=utf8.encode(text)
  if(prior&&identical(prior,data))return
  forget(key)
  if(!written)checkedProject(row,text)
  const bytes=2*key.length+data.buffer.byteLength
  if(bytes>cacheLimit)return
  while(verified.size>=keepLimit+maximum||cacheBytes+bytes>cacheLimit){
    if(!written)return // 读取大目录时避免逐项挤掉本轮尚未核对的正文。
    forget(verified.keys().next().value!)
  }
  verified.set(key,data)
  cacheBytes+=bytes
}
// 同一时刻只取一份正文。只有通过检查的行才可预览、占用名额或参加最近存档轮换。
function verifyEntries(entries:unknown[],bodies:IDBObjectStore,kept:boolean,done:(rows:Snapshot[])=>void){
  const candidates=entries.filter((entry):entry is Snapshot=>validEntry(entry,kept))
  const good:Snapshot[]=[]
  let i=0
  const next=()=>{
    if(i===candidates.length){done(good);return}
    const row=candidates[i++],body=bodies.get(row.id)
    body.onsuccess=()=>{
      try{verifyEntry(row,body.result);good.push(row)}catch{/* 不自动删除损坏记录。 */}
      next()
    }
  }
  next()
}
async function listEntries(kept:boolean){
  const result=await transact<{rows:Snapshot[];damaged:number}>('readonly',(catalog,bodies,set)=>{
    const keys=bodies.getAllKeys(),q=catalog.getAll()
    q.onsuccess=()=>verifyEntries(q.result,bodies,kept,rows=>set({
      rows:rows.reverse(),damaged:q.result.length-rows.length+orphanCount(q.result,keys.result)
    }))
  },kept)
  const field=kept?'damagedPoints':'damagedSnapshots'
  if((status[field]??0)!==result.damaged)patch({[field]:result.damaged})
  return result.rows
}
export const listSnapshots=()=>listEntries(false)
export const listKept=()=>listEntries(true) as Promise<SavedPoint[]>
function insertSnapshot(catalog:IDBObjectStore,bodies:IDBObjectStore,metadata:ReturnType<typeof describe>&{name?:string},
                        text:string,done:(id:number)=>void){
  const insert=()=>{
    const added=catalog.add(metadata)
    added.onsuccess=()=>{
      const id=Number(added.result)
      if(!Number.isSafeInteger(id)){catalog.transaction.abort();return}
      // 正文可能失去了同号目录。仅撤销刚插入的目录并继续取号，避免反复回滚自增值。
      const occupied=bodies.getAllKeys(id,1)
      occupied.onsuccess=()=>{
        if(occupied.result.includes(id)){catalog.delete(id);insert();return}
        const saved=bodies.add(text,id)
        saved.onsuccess=()=>{verifyEntry({...metadata,id},text,true);done(id)}
      }
    }
  }
  insert()
}
export async function keepSnapshot(name:string,project:Project){
  const label=saveName(name)
  const text=encodeProject(project)
  const metadata={...describe(project),name:label}
  const issue=await transact<string>('readwrite',(catalog,bodies,set)=>{
    const all=catalog.getAll()
    all.onsuccess=()=>{
      verifyEntries(all.result,bodies,true,items=>{
        if(items.length>=keepLimit){set('保存点已满，请先导出或删除不再需要的保存点');return}
        if(items.some(x=>nameTaken((x as SavedPoint).name,label))){set('已有同名保存点，请换个名称');return}
        insertSnapshot(catalog,bodies,metadata,text,()=>set(''))
      })
    }
  },true)
  if(issue)throw Error(issue)
  patch({revision:status.revision+1})
  announce()
}
function readEntry(id:number,kept:boolean){
  return transact<{row:unknown;text:unknown}>('readonly',(catalog,bodies,set)=>{
    const entry=catalog.get(id),body=bodies.get(id)
    body.onsuccess=()=>set({row:entry.result,text:body.result})
  },kept)
}
export async function readSnapshot(id:number,kept=false,expected?:Snapshot){
  const {row,text}=await readEntry(id,kept)
  if(!matchesEntry(id,kept,row,expected))throw Error('此存档已更新、移除或目录损坏，请重新打开项目面板。')
  return checkedProject(row,text)
}
let lastSaved:number|undefined
export async function removeSnapshot(id:number,kept=false,expected?:Snapshot){
  const ok=await transact<boolean>('readwrite',(catalog,bodies,set)=>{
    const entry=catalog.get(id),body=bodies.get(id)
    body.onsuccess=()=>{
      if(!matchesEntry(id,kept,entry.result,expected)){set(false);return}
      try{checkedProject(entry.result,body.result)}catch{set(false);return}
      forget(entryKey(entry.result))
      catalog.delete(id);bodies.delete(id);set(true)
    }
  },kept)
  if(!ok)throw Error('存档已更新或无法核对，未删除。请刷新后重试。')
  const removed=!kept&&id===lastSaved
  if(removed)lastSaved=undefined
  patch({revision:status.revision+1,...(removed?{time:undefined,...(status.mode==='saved'?{mode:'idle'}:{})}:{})})
  announce()
}
function store(project:Project,text:string){
  const metadata=describe(project)
  return transact<number>('readwrite',(catalog,bodies,set)=>{
    const q=catalog.getAll()
    q.onsuccess=()=>{
      const add=(rows:Snapshot[])=>insertSnapshot(catalog,bodies,metadata,text,id=>{
        set(id)
        for(const item of rows.slice(0,1-maximum)){
          forget(entryKey(item));catalog.delete(item.id);bodies.delete(item.id)
        }
      })
      if(q.result.length<maximum)add([])
      else verifyEntries(q.result,bodies,false,add)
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
      try{
        const {row,text}=await readEntry(id,false)
        if(!matchesEntry(id,false,row)||row.created!==stamp)missing=true
        else verifyEntry(row,text)
      }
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
  void hasDrafts().then(found=>{
    if(found&&!bus.record)bus.toast('本机有临时录制记录，可在「项目与存档」中核对')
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
    cacheEnabled=false;verified.clear();cacheBytes=0
    flush()
    channel?.close();channel=undefined
    window.clearTimeout(refreshTimer);refreshTimer=undefined
  })
  window.addEventListener('pageshow',e=>{cacheEnabled=true;if(e.persisted){connect();resume()}})
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flush();else resume()})
}
