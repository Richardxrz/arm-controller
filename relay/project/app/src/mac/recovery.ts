import {decodeRecording,encodeRecording,type Recording,type Project} from '../project.ts'

export type DraftInfo={id:string;updated:string;count:number;seconds:number}
const full='本机已保留 6 份临时录制。请在项目面板备份、清理后重试。'
const failed='录制临时副本未能保存，停止后请导出完整片段。'
const changed='临时录制已更新或已移除。请刷新列表后重试。'
const storeName='catalog',bodies='clips'
export const draftLimit=6
function open(){
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const r=indexedDB.open('relay.recovery.v1',1)
    let abandoned=false
    r.onupgradeneeded=()=>{
      r.result.createObjectStore(storeName,{keyPath:'id'})
      r.result.createObjectStore(bodies)
    }
    r.onerror=()=>reject(Error('无法读取临时录制'))
    r.onblocked=()=>{abandoned=true;reject(Error('请关闭旧窗口后重试'))}
    r.onsuccess=()=>{
      const db=r.result
      if(abandoned){db.close();return}
      db.onversionchange=()=>db.close()
      resolve(db)
    }
  })
}
async function transaction<T>(mode:IDBTransactionMode,action:(catalog:IDBObjectStore,clips:IDBObjectStore,set:(v:T)=>void,fail:(msg:string)=>void)=>void){
  const db=await open()
  try{
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction([storeName,bodies],mode)
      let result:T,issue=''
      tx.onabort=()=>reject(Error(issue||failed))
      tx.oncomplete=()=>resolve(result)
      action(tx.objectStore(storeName),tx.objectStore(bodies),v=>{result=v},msg=>{issue=msg;tx.abort()})
    })
  }finally{db.close()}
}
export function validDraft(v:unknown):v is DraftInfo{
  const row=v as DraftInfo
  return !!row&&typeof row==='object'&&!Array.isArray(row)&&typeof row.id==='string'&&row.id.length>0&&row.id.length<=100&&
    typeof row.updated==='string'&&row.updated.length===24&&Number.isFinite(Date.parse(row.updated))&&
    new Date(row.updated).toISOString()===row.updated&&
    Number.isInteger(row.count)&&row.count>=2&&row.count<=12001&&
    Number.isFinite(row.seconds)&&row.seconds>0&&row.seconds<=120.00000001
}
export const draftKey=(row:DraftInfo)=>JSON.stringify([row.id,row.updated,row.count,row.seconds])
// 目录缺失的正文仍占用空间，只读键即可发现，不加载其内容。
export function orphanCount(entries:unknown[],bodyKeys:IDBValidKey[]){
  const ids=new Set(entries.map(row=>(row as {id?:unknown}|null)?.id))
  return bodyKeys.reduce<number>((n,id)=>n+Number(!ids.has(id)),0)
}
// 启动只检查键。打开恢复面板时才逐份核对正文。
export const hasDrafts=()=>transaction<boolean>('readonly',(catalog,clips,set)=>{
  const first=catalog.getAllKeys(undefined,1),body=clips.getAllKeys(undefined,1)
  body.onsuccess=()=>set(first.result.length+body.result.length>0)
})
function decodeDraft(row:DraftInfo,text:unknown){
  if(typeof text!=='string')throw Error('录制内容不完整')
  const clip=decodeRecording(text)
  if(clip.frames.length!==row.count||clip.frames.at(-1)!.t!==row.seconds)
    throw Error('临时录制的帧数或时间与目录不符，未恢复')
  return clip
}
type Inventory={rows:DraftInfo[];damaged:number}
function verifyDrafts(entries:unknown[],clips:IDBObjectStore,done:(result:Inventory)=>void){
  const candidates=entries.filter(validDraft),rows:DraftInfo[]=[]
  let index=0
  const next=()=>{
    if(index===candidates.length){
      done({rows:rows.sort((a,b)=>b.updated.localeCompare(a.updated)),damaged:entries.length-rows.length})
      return
    }
    const row=candidates[index++],body=clips.get(row.id)
    body.onsuccess=()=>{
      try{decodeDraft(row,body.result);rows.push(row)}catch{/* 保留原目录和正文，损坏项不计入恢复名额。 */}
      next()
    }
  }
  next()
}
export const draftInventory=()=>transaction<Inventory>('readonly',(catalog,clips,set)=>{
  const keys=clips.getAllKeys(),q=catalog.getAll()
  q.onsuccess=()=>verifyDrafts(q.result,clips,({rows,damaged})=>{
    set({rows,damaged:damaged+orphanCount(q.result,keys.result)})
  })
})
export async function listDrafts(){return (await draftInventory()).rows}
function check(row:DraftInfo,current?:DraftInfo){
  return validDraft(current)&&draftKey(row)===draftKey(current)
}
export async function readDraft(row:DraftInfo){
  const text=await transaction<string>('readonly',(catalog,clips,set,fail)=>{
    const q=catalog.get(row.id)
    q.onsuccess=()=>{
      if(!check(row,q.result)){fail(changed);return}
      const payload=clips.get(row.id)
      payload.onsuccess=()=>set(payload.result)
    }
  })
  return decodeDraft(row,text)
}
export function removeDraft(row:DraftInfo){
  return transaction<void>('readwrite',(catalog,clips,_,fail)=>{
    const q=catalog.get(row.id)
    q.onsuccess=()=>{
      if(!check(row,q.result)){fail(changed);return}
      const body=clips.get(row.id)
      body.onsuccess=()=>{
        try{decodeDraft(row,body.result)}catch{fail('临时录制与目录不符，已保留原始记录。');return}
        catalog.delete(row.id);clips.delete(row.id)
      }
    }
  })
}
type Session={id:string;previous?:{row:DraftInfo;text:string}}
// 只允许本窗口替换自己上次实际提交的同一份内容。登记失败、同键冲突和外部变更均不能覆盖或清理。
function withPrevious(session:Session,catalog:IDBObjectStore,clips:IDBObjectStore,
                      accept:()=>void,fail:(reason:string)=>void){
  const {id,previous}=session
  if(!previous){fail(changed);return}
  const q=catalog.get(id)
  q.onsuccess=()=>{
    if(!check(previous.row,q.result)){fail(changed);return}
    const body=clips.get(id)
    body.onsuccess=()=>{if(previous.text===body.result)accept();else fail(changed)}
  }
}
async function writeDraft(session:Session,clip:Recording){
  const {id}=session
  const text=encodeRecording(clip)
  const row:DraftInfo={id,updated:new Date().toISOString(),count:clip.frames.length,seconds:clip.frames.at(-1)!.t}
  await transaction<void>('readwrite',(catalog,clips,_,fail)=>{
    if(session.previous){
      withPrevious(session,catalog,clips,()=>{catalog.put(row);clips.put(text,id)},fail)
      return
    }
    // 首次写入使用 add，避免覆盖同键的损坏目录或孤立正文。只在接近容量时核对全部正文。
    const q=catalog.getAll()
    q.onsuccess=()=>{
      const insert=()=>{catalog.add(row);clips.add(text,id)}
      if(q.result.filter(validDraft).length<draftLimit)insert()
      else verifyDrafts(q.result,clips,({rows})=>{if(rows.length>=draftLimit)fail(full);else insert()})
    }
  })
  session.previous={row,text}
}

// 同一窗口按次序提交。每段录制一个独立键，绝不跨窗口轮换或替换其他未完成的副本。
type Frames=Recording['frames']
export function recoveryJournal(current:()=>Recording|null,report:(msg:string)=>void){
  let live:Frames|null=null,enabled=false,timer:number|undefined,queue=Promise.resolve()
  let last=0,notified=false
  const sessions=new WeakMap<Frames,Session>()
  const issue=(err:unknown)=>{
    if(!notified)report(err instanceof Error&&err.message===full?full:failed)
    notified=true
  }
  const write=(frames:Frames,clip:Recording)=>{
    if(!sessions.has(frames))sessions.set(frames,{id:globalThis.crypto?.randomUUID?.()??(Date.now().toString(36)+'-'+Math.random().toString(36).slice(2))})
    const session=sessions.get(frames)!
    queue=queue.then(()=>writeDraft(session,clip)).catch(issue)
  }
  const flush=()=>{
    if(!enabled||!live||live.length<=last)return
    const clip=current()
    if(!clip||clip.frames.length!==live.length)return
    last=live.length
    write(live,clip)
  }
  const observe=(frames:Frames|null,on:boolean,completed?:Recording)=>{
    if(live===frames&&enabled===on)return
    clearInterval(timer);timer=undefined
    if(live&&enabled&&on&&completed?.frames===live)write(live,completed)
    if(live!==frames){last=0;notified=false}
    live=frames;enabled=on
    if(on&&live)timer=window.setInterval(flush,2000)
  }
  const archived=(project:Project)=>{
    // 仅清除本次成功写入工程快照的同一段录制。旧工程或新一轮录制的回调不会误删。
    const owned=project.clips.flatMap(c=>{const session=sessions.get(c.frames);return session?[{frames:c.frames,session}]:[]})
    if(!owned.length)return
    queue=queue.then(()=>transaction<void>('readwrite',(catalog,clips,_,fail)=>{
      for(const {session} of owned){
        if(session.previous)withPrevious(session,catalog,clips,()=>{
          catalog.delete(session.id);clips.delete(session.id)
        },fail)
      }
    })).catch(()=>report('已存档，临时录制仍保留在本机。')).then(()=>{
      for(const {frames,session} of owned)if(sessions.get(frames)===session)sessions.delete(frames)
    })
  }
  return {observe,archived,flush,pending:()=>queue,activeId:()=>live?sessions.get(live)?.id:undefined}
}
