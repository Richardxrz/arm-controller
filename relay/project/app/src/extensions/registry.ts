import {decodeExtension,encodeExtension,type ExtensionSpec} from './manifest.ts'

export type Entry=Readonly<{id:number;spec:ExtensionSpec;enabled:boolean}>
export type State=Readonly<{entries:readonly Entry[];revision:number;canUndo:boolean;canRedo:boolean}>
export const registryLimit=8
const historyLimit=20
type Entries=State['entries']
const empty:Entries=Object.freeze([])
const nameKey=(name:string)=>name.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ')

export function matchingEntry(entries:readonly Entry[],name:string):Entry|undefined{
  const key=nameKey(name)
  return entries.find(entry=>nameKey(entry.spec.name)===key)
}

export class ExtensionRegistry{
  #state:State=Object.freeze({entries:empty,revision:0,canUndo:false,canRedo:false})
  #past:Entries[]=[]
  #future:Entries[]=[]
  #lastId=0
  #listeners=new Set<()=>void>()
  #pending=new Set<()=>void>()
  #notifying=false

  read=()=>this.#state
  subscribe=(listener:()=>void)=>{
    const notify=()=>listener()
    this.#listeners.add(notify)
    return ()=>{this.#listeners.delete(notify);this.#pending.delete(notify)}
  }

  #check(revision:number){
    if(revision!==this.#state.revision)throw Error('扩展列表已变化，请重新预览后再操作。')
  }

  #entry(id:number){
    const row=this.#state.entries.find(item=>item.id===id)
    if(!row)throw Error('未找到该扩展，请重新选择。')
    return row
  }

  #prepare(spec:ExtensionSpec,revision:number,current?:Entry){
    let next:ExtensionSpec
    // 沿用清单的字段白名单和深冻结。调用方的对象、文件和观测数据均不进入历史。
    try{next=decodeExtension(encodeExtension(spec))}
    catch{
      this.#check(revision)
      throw Error('扩展模板无效，请检查后重新预览。')
    }
    this.#check(revision)
    const match=matchingEntry(this.#state.entries,next.name)
    if(match&&match!==current)throw Error('已有同名扩展，请选择替换或更改名称。')
    return next
  }

  #publish(entries:Entries){
    this.#state=Object.freeze({
      entries:Object.freeze(entries),revision:this.#state.revision+1,
      canUndo:this.#past.length>0,canRedo:this.#future.length>0
    })
    // 先提交完整状态。订阅者同步写入时合并尚未发送的通知，避免递归和重复推送。
    for(const listener of this.#listeners)this.#pending.add(listener)
    if(this.#notifying)return
    this.#notifying=true
    try{
      while(this.#pending.size){
        const listener=this.#pending.values().next().value!
        this.#pending.delete(listener)
        try{listener()}catch{/* 单个订阅者失败不影响已提交的操作与其他订阅者。 */}
      }
    }finally{this.#notifying=false}
  }

  #commit(entries:Entries){
    this.#past.push(this.#state.entries)
    if(this.#past.length>historyLimit)this.#past.shift()
    this.#future.length=0
    this.#publish(entries)
  }

  install(spec:ExtensionSpec,revision:number):number{
    this.#check(revision)
    const next=this.#prepare(spec,revision)
    const {entries}=this.#state
    if(entries.length>=registryLimit)throw Error('最多保留 '+registryLimit+' 个扩展，请先移除不需要的扩展。')
    const id=++this.#lastId
    this.#commit([...entries,Object.freeze({id,spec:next,enabled:true})])
    return id
  }

  replace(id:number,spec:ExtensionSpec,revision:number):void{
    this.#check(revision)
    const row=this.#entry(id),next=this.#prepare(spec,revision,row)
    if(JSON.stringify(row.spec)===JSON.stringify(next))return
    this.#commit(this.#state.entries.map(item=>item===row?Object.freeze({...row,spec:next}):item))
  }

  setEnabled(id:number,enabled:boolean,revision:number):void{
    this.#check(revision)
    const row=this.#entry(id)
    if(typeof enabled!=='boolean')throw Error('扩展开关状态无效。')
    if(enabled===row.enabled)return
    this.#commit(this.#state.entries.map(item=>item===row?Object.freeze({...row,enabled}):item))
  }

  remove(id:number,revision:number):void{
    this.#check(revision)
    const row=this.#entry(id)
    this.#commit(this.#state.entries.filter(item=>item!==row))
  }

  undo(revision:number):void{
    this.#check(revision)
    const previous=this.#past.pop()
    if(!previous)return
    this.#future.push(this.#state.entries)
    this.#publish(previous)
  }

  redo(revision:number):void{
    this.#check(revision)
    const next=this.#future.pop()
    if(!next)return
    this.#past.push(this.#state.entries)
    this.#publish(next)
  }

  clear():void{
    // 整页清空后，空列表上的旧预览同样失效。编号不回退。
    this.#past.length=this.#future.length=0
    this.#publish(empty)
  }
}

export const registry=new ExtensionRegistry()
