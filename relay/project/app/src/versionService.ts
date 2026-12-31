import {useSyncExternalStore} from 'react'
import {canCheckVersions,checkVersionsOnline,compareVersions,type RelayVersions} from './updates.ts'
import {version} from './version.ts'

const key='relay.version.startup.v1'
export type VersionQuery=(stop:AbortSignal)=>Promise<RelayVersions>
type CheckState=Readonly<{
  enabled:boolean
  auto:boolean
  busy:boolean
  problem:string
  result?:RelayVersions
  checkedAt?:number
}>

// 每次打开页面至多自动查询一次。线上结果留在本页内存，本地文件不会进入这里。
export function versionService(enabled:boolean,query:VersionQuery,preferences:()=>Storage){
  const listeners=new Set<()=>void>()
  const read=()=>{
    try{return enabled&&preferences().getItem(key)==='on'}catch{return false}
  }
  let state:CheckState={enabled,auto:read(),busy:false,problem:''}
  let pending:AbortController|undefined
  let startup=false
  const publish=(patch:Partial<CheckState>)=>{
    state=Object.freeze({...state,...patch})
    listeners.forEach(fn=>fn())
  }
  function cancel(){
    const old=pending
    if(!old)return
    pending=undefined
    old.abort()
    publish({busy:false})
  }
  async function check(){
    if(!enabled||pending)return
    const current=new AbortController()
    pending=current
    publish({busy:true,problem:''})
    try{
      const data=await query(current.signal)
      if(current===pending)publish({result:data,checkedAt:Date.now()})
    }catch(e){
      if(current===pending)publish({problem:e instanceof Error?e.message:'本次检查未完成，请稍后重试。'})
    }finally{
      if(current===pending){pending=undefined;publish({busy:false})}
    }
  }
  function setAuto(value:boolean){
    if(!enabled)return false
    try{
      const store=preferences()
      if(value)store.setItem(key,'on')
      else store.removeItem(key)
      if(read()!==value)return false
    }catch{return false}
    if(!value)cancel()
    publish({auto:value})
    return true
  }
  function start(){
    if(startup||!enabled)return
    startup=true
    if(state.auto)void check()
  }
  return {
    check,start,cancel,setAuto,
    snapshot:()=>state,
    subscribe:(notify:()=>void)=>{listeners.add(notify);return ()=>{listeners.delete(notify)}}
  }
}
export const versionChecks=versionService(canCheckVersions(),signal=>checkVersionsOnline(signal),()=>localStorage)
export function useVersions(){
  return useSyncExternalStore(versionChecks.subscribe,versionChecks.snapshot)
}
export const hasWebUpdate=(data?:RelayVersions)=>!!data&&compareVersions(data.web,version)>0
