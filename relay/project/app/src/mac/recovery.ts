import {decodeRecording,encodeRecording,type Recording,type Project} from '../project.ts'

export type DraftInfo={id:string;updated:string;count:number;seconds:number}
const full='本机已保留 6 份临时录制。请在项目面板备份、清理后重试。'
const failed='录制临时副本未能保存，停止后请导出完整片段。'
const changed='临时录制已更新或已移除。请刷新列表后重试。'
const storeName='catalog',bodies='clips'
const limit=6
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
  return !!row&&typeof row.id==='string'&&row.id.length>0&&row.id.length<=100&&
    typeof row.updated==='string'&&row.updated.length===24&&Number.isFinite(Date.parse(row.updated))&&
    Number.isInteger(row.count)&&row.count>=2&&row.count<=12001&&
    Number.isFinite(row.seconds)&&row.seconds>0&&row.seconds<=120.00000001
}
export const draftKey=(row:DraftInfo)=>JSON.stringify([row.id,row.updated,row.count,row.seconds])
export const listDrafts=()=>transaction<DraftInfo[]>('readonly',(catalog,_,set,fail)=>{
  const q=catalog.getAll()
  q.onsuccess=()=>{
    const good=q.result.filter(validDraft)
    if(q.result.length&&!good.length){fail('本机临时录制目录损坏');return}
    set(good.sort((a,b)=>b.updated.localeCompare(a.updated)))
  }
})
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
  if(typeof text!=='string')throw Error('录制内容不完整')
  const clip=decodeRecording(text)
  if(clip.frames.length!==row.count||clip.frames.at(-1)!.t!==row.seconds)
    throw Error('临时录制的帧数或时间与目录不符，未恢复')
  return clip
}
export function removeDraft(row:DraftInfo){
  return transaction<void>('readwrite',(catalog,clips,_,fail)=>{
    const q=catalog.get(row.id)
    q.onsuccess=()=>{
      if(!check(row,q.result)){fail(changed);return}
      catalog.delete(row.id);clips.delete(row.id)
    }
  })
}
function writeDraft(id:string,clip:Recording){
  const text=encodeRecording(clip)
  const row:DraftInfo={id,updated:new Date().toISOString(),count:clip.frames.length,seconds:clip.frames.at(-1)!.t}
  return transaction<void>('readwrite',(catalog,clips,_,fail)=>{
    const q=catalog.getAllKeys()
    q.onsuccess=()=>{
      if(q.result.length>=limit&&!q.result.includes(id)){fail(full);return}
      catalog.put(row);clips.put(text,id)
    }
  })
}

// 同一窗口按次序提交。每段录制一个独立键，绝不跨窗口轮换或替换其他未完成的副本。
type Frames=Recording['frames']
export function recoveryJournal(current:()=>Recording|null,report:(msg:string)=>void){
  let live:Frames|null=null,enabled=false,timer:number|undefined,queue=Promise.resolve()
  let last=0,notified=false
  const sessions=new WeakMap<Frames,string>()
  const issue=(err:unknown)=>{
    if(!notified)report(err instanceof Error&&err.message===full?full:failed)
    notified=true
  }
  const write=(frames:Frames,clip:Recording)=>{
    if(!sessions.has(frames))sessions.set(frames,globalThis.crypto?.randomUUID?.()??(Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)))
    const id=sessions.get(frames)!
    queue=queue.then(()=>writeDraft(id,clip)).catch(issue)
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
    const ids=project.clips.flatMap(c=>{const id=sessions.get(c.frames);return id?[id]:[]})
    if(!ids.length)return
    queue=queue.then(()=>transaction<void>('readwrite',(catalog,clips)=>{
      ids.forEach(id=>{catalog.delete(id);clips.delete(id)})
    })).then(()=>{for(const c of project.clips)sessions.delete(c.frames)}).catch(()=>report('已存档，临时录制仍保留在本机。'))
  }
  return {observe,archived,flush,pending:()=>queue,activeId:()=>live?sessions.get(live):undefined}
}
