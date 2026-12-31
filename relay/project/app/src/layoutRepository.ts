import {editLayouts,emptyLayouts,readLayouts,sameCollection,type Change,type Collection,type LocalLayouts} from './layoutCollection.ts'

const databaseName='relay.personal-layouts.v1'
const storeName='collections'
const key='layouts'
const conflict='另一个窗口已更新个人布局，请重新读取列表后再操作。'
const noSpace='本机未能保存。原列表已保留，请检查浏览器存储权限和剩余空间。'
let temporary:Collection|undefined
function open(){
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open(databaseName,1)
    let retired=false
    request.onupgradeneeded=()=>{
      if(retired){request.transaction?.abort();return}
      request.result.createObjectStore(storeName)
    }
    request.onerror=()=>reject(Error(noSpace))
    request.onblocked=()=>{retired=true;reject(Error(noSpace))}
    request.onsuccess=()=>{
      const db=request.result
      if(retired){db.close();return}
      db.onversionchange=()=>db.close()
      resolve(db)
    }
  })
}

function nextValue(latest:Collection,base:Collection,change:Change){
  if(!sameCollection(latest,base))throw Error(conflict)
  return editLayouts(latest,change)
}

// 在同一笔读写事务中核对打开时的版本和完整内容，再提交变更。预览从不调用写入路径。
async function transaction(db:IDBDatabase,update?:{base:Collection;change:Change}){
  try{
    return await new Promise<Collection>((resolve,reject)=>{
      const tx=db.transaction(storeName,update?'readwrite':'readonly')
      const store=tx.objectStore(storeName)
      const req=store.openCursor(key)
      let value:Collection|undefined
      let failure:Error|undefined
      tx.oncomplete=()=>value?resolve(value):reject(Error(noSpace))
      tx.onabort=()=>reject(failure??Error(noSpace))
      req.onsuccess=()=>{
        try{
          const latest=req.result===null?emptyLayouts():readLayouts(req.result.value)
          value=update?nextValue(latest,update.base,update.change):latest
          if(update)store.put(value,key)
        }catch(e){
          failure=e instanceof Error&&e.name==='Error'?e:Error(noSpace)
          tx.abort()
        }
      }
    })
  }finally{db.close()}
}
export async function openLayouts():Promise<LocalLayouts>{
  if(temporary)return {mode:'temporary',value:temporary}
  let db:IDBDatabase
  try{db=await open()}
  catch{
    temporary??=emptyLayouts()
    return {mode:'temporary',value:temporary}
  }
  try{return {mode:'saved',value:await transaction(db)}}
  catch{return {mode:'protected',value:emptyLayouts()}}
}
export async function saveLayouts(state:LocalLayouts,change:Change):Promise<LocalLayouts>{
  if(state.mode==='protected')throw Error('原列表无法核对，已暂停写入。')
  if(state.mode==='temporary'){
    temporary=nextValue(temporary??emptyLayouts(),state.value,change)
    return {mode:'temporary',value:temporary}
  }
  // 先检查名称和内容。持久化失败时不把结果冒充为已经保存。
  editLayouts(state.value,change)
  try{return {mode:'saved',value:await transaction(await open(),{base:state.value,change})}}
  catch(e){throw Error(e instanceof Error&&e.message===conflict?conflict:noSpace)}
}
