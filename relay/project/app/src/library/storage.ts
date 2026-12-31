import type {LibraryModel} from './types.ts'
import {attachPreview,maxPreviewBytes,previewFor,type StepPreview} from './stepCache.ts'

export type Entry={id:string;name:string;format:LibraryModel['format'];files:File[]}
type EncodedPreview=Omit<StepPreview,'body'>&{body:Blob|ArrayBuffer}
type Stored=Omit<Entry,'files'>&{files:{name:string;content:ArrayBuffer}[];preview?:EncodedPreview}
const persisted=new WeakMap<File,StepPreview>()
// Private WebKit contexts may reject Blob writes while supporting ordinary
// ArrayBuffers. Keep the exact same mesh and validation rules in either case.
let preferBuffers=false
async function writePreview<T>(preview:StepPreview,write:(value:EncodedPreview)=>Promise<T>){
  if(!preferBuffers){
    try{return await write(preview)}
    catch(error){
      if(!(error instanceof DOMException)||!['UnknownError','DataCloneError','NotSupportedError'].includes(error.name))throw error
    }
  }
  const result=await write({...preview,body:await preview.body.arrayBuffer()})
  preferBuffers=true
  return result
}
function restorePreview(row:EncodedPreview):StepPreview|undefined{
  const data=row.body
  if(data instanceof Blob)return {...row,body:data}
  if(data instanceof ArrayBuffer&&data.byteLength>0&&data.byteLength<=maxPreviewBytes){
    return {...row,body:new Blob([data])}
  }
}
function query<T>(mode:IDBTransactionMode,action:(s:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('relay-models',1)
    let blocked=false
    req.onupgradeneeded=()=>{
      if(blocked)req.transaction?.abort()
      else req.result.createObjectStore('assets',{keyPath:'id'})
    }
    req.onerror=()=>reject(req.error)
    req.onblocked=()=>{blocked=true;reject(Error('本机模型库被占用'))}
    req.onsuccess=()=>{
      const db=req.result
      if(blocked){db.close();return}
      try{
        const tx=db.transaction('assets',mode)
        const io=action(tx.objectStore('assets'))
        tx.oncomplete=()=>resolve(io.result)
        tx.onabort=()=>reject(tx.error)
      }catch(e){reject(e)}finally{db.close()}
    }
  })
}
export async function listEntries():Promise<Entry[]>{
  const items:Stored[]=await query('readonly',s=>s.getAll())
  return items.map(({id,name,format,files:assets,preview})=>{
    const files=assets.map(f=>new File([f.content],f.name))
    if(format==='STEP'&&files.length===1&&preview){
      const restored=restorePreview(preview)
      if(restored){
        attachPreview(files[0],restored)
        persisted.set(files[0],restored)
      }
    }
    return {id,name,format,files}
  })
}
export async function storeEntry(entry:Entry):Promise<void>{
  const files=await Promise.all(entry.files.map(async f=>({name:f.name,content:await f.arrayBuffer()})))
  const source:Stored={id:entry.id,name:entry.name,format:entry.format,files}
  const original=entry.files[0],preview=previewFor(original)
  if(preview){
    try{
      await writePreview(preview,value=>query('readwrite',s=>s.put({...source,preview:value})))
      persisted.set(original,preview)
      return
    }catch{/* A cache that exceeds the quota must not prevent a normal import. */}
  }
  await query('readwrite',s=>s.put(source))
}
export function cachedLocally(file:File){
  return persisted.has(file)&&persisted.get(file)===previewFor(file)
}
export async function refreshPreview(entry:Entry){
  const original=entry.files[0],preview=previewFor(original)
  if(!preview||cachedLocally(original))return
  // Upgrade older records lazily. Never recreate a model deleted in another tab.
  const row=await writePreview(preview,value=>query<Stored|undefined>('readwrite',s=>{
    const get=s.get(entry.id)
    get.onsuccess=()=>{
      if(get.result?.format!=='STEP')return
      try{s.put({...get.result,preview:value})}
      catch{s.transaction.abort()}
    }
    return get
  }))
  if(row?.format==='STEP')persisted.set(original,preview)
}
export async function removeEntry(id:string):Promise<void>{
  await query('readwrite',s=>s.delete(id))
}
