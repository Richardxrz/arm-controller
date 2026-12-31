import {copyRows,profileKey,readLibrary,type Library,type MappingRow,type Profile} from './MappingStore.ts'
import {beginEditing,board,boundPoint,channelId,historyLimit,patchNodes,revise,type Action,type Layout} from './RouteEdit.ts'

export const positionKey='relay.route-positions.1'
export const positionLimit=24
const maxBytes=16*1024
type Store=Pick<Storage,'getItem'|'setItem'>
type History=ReturnType<typeof beginEditing>
type Frame=History['now']
type Stored={key:string;shape:number[];points:number[]}
type Owner={name:string;key:string|null;record?:Stored;stale?:boolean}
type Notice='draft'|'detached'|'linked'|'restored'|'saved'|'reset'|'draft-reset'|'invalid'|
  'temporary'|'temporary-reset'|'conflict'|'conflict-reset'|'deleted'
type View={history:History;selected:string;notice:Notice}

// 方案库没有固定 ID。只对其规范名称取本机索引，不把映射行、按键或来源标识作为输入。
export async function positionIndex(name:string):Promise<string|null>{
  try{
    const value=name.trim().normalize('NFKC').toLowerCase()
    const bytes=new TextEncoder().encode('relay.route-positions.1\n'+value)
    const digest=await globalThis.crypto.subtle.digest('SHA-256',bytes)
    return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
  }catch{return null}
}

// channelId 含输入内容，只在内存比较。持久化只用通道首次出现的行号描述共用关系。
function shape(rows:MappingRow[]){
  const channels=rows.map(channelId)
  return [board.width,board.height,board.w,board.h,...channels.map(id=>channels.indexOf(id))]
}
function pack(key:string,{rows,layout}:Frame):Stored{
  const points=patchNodes(rows).flatMap(({id})=>[layout[id].x,layout[id].y])
  return {key,shape:shape(rows),points}
}
function unpack(entry:Stored,rows:MappingRow[]):Layout|null{
  if(entry.shape.join()!==shape(rows).join())return null
  const nodes=patchNodes(rows)
  if(entry.points.length!==nodes.length*2)return null
  const layout:Layout={}
  for(const [i,{id}] of nodes.entries()){
    const x=entry.points[2*i],y=entry.points[2*i+1]
    const p=boundPoint({x,y})
    // 沿用 RouteEdit 的画布边界和节点间隙，整组失效时不做局部拼接。
    if(p.x!==x||p.y!==y||Object.values(layout).some(q=>
      Math.abs(q.x-x)<board.w+12&&Math.abs(q.y-y)<board.h+5))return null
    layout[id]=p
  }
  return layout
}
const validKey=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
function records(raw:string|null){
  const entries:Stored[]=[]
  const invalid=new Set<string>()
  if(raw===null)return {entries,invalid,bad:false}
  try{
    if(raw.length>maxBytes)throw Error()
    const rows=JSON.parse(raw)
    if(!Array.isArray(rows)||rows.length>positionLimit||JSON.stringify(rows)!==raw)throw Error()
    for(const row of rows){
      if(!validKey(row?.key))continue
      const {key,shape,points}=row
      if(entries.some(e=>e.key===key)||!Array.isArray(shape)||shape.length!==10||!shape.every(Number.isSafeInteger)||
        !Array.isArray(points)||points.length>36||!points.every(Number.isSafeInteger)||
        JSON.stringify(row)!==JSON.stringify({key,shape,points}))invalid.add(key)
      else entries.push({key,shape,points})
    }
    // 同名的重复项一起拒绝。其余独立方案仍然可读，修复时也保留。
    return {entries:entries.filter(row=>!invalid.has(row.key)),invalid,bad:false}
  }catch{return {entries:[] as Stored[],invalid,bad:true}}
}
function write(store:Store,rows:Stored[],remove:string[],entry?:Stored){
  const next=rows.filter(row=>!remove.includes(row.key))
  if(entry)next.unshift(entry)
  const text=JSON.stringify(next.slice(0,positionLimit))
  if(text.length>maxBytes)throw Error()
  store.setItem(positionKey,text)
}
function local():Store|null{
  try{return window.localStorage}catch{return null}
}
// 只在方案库发生变化时比较库已校验的行。名称、虚拟来源等字段仅在内存中比较。
function unchanged(before:Library,after:Library,name:string){
  const from=before.items.find(p=>p.name===name)
  const to=after.items.find(p=>p.name===name)
  return after.mode==='local'&&!!from&&!!to&&JSON.stringify(from.rows)===JSON.stringify(to.rows)
}

// 行编辑与移动、撤销、重做仍统一交给原有 revise。只给本页历史帧关联所选方案。
export class RouteLayoutSession{
  private view:View
  private owners=new WeakMap<Frame,Owner>()
  private defaults=new WeakSet<Frame>()
  private recent=new Map<string,Owner>()
  private listeners=new Set<()=>void>()
  private library:Library|null=null
  private store:Store|null
  constructor(rows:MappingRow[],store:Store|null=local()){
    this.store=store
    this.view={history:beginEditing(rows),selected:'',notice:'draft'}
  }
  read=()=>this.view
  subscribe=(fn:()=>void)=>{
    this.listeners.add(fn)
    return ()=>{this.listeners.delete(fn)}
  }
  private show(history:History,notice:Notice){
    const owner=this.owners.get(history.now)
    if(owner?.stale)notice=notice==='reset'?'conflict-reset':'conflict'
    else if(owner&&!owner.key)notice=notice==='reset'?'temporary-reset':'temporary'
    this.view={history,selected:owner&&!owner.stale?owner.name:'',notice}
    for(const fn of this.listeners)fn()
  }
  private keep(owner:Owner){
    this.recent.delete(owner.name)
    this.recent.set(owner.name,owner)
    if(this.recent.size>positionLimit){
      const first=this.recent.values().next().value!
      first.stale=true
      this.recent.delete(first.name)
    }
  }
  private accept(library:Library,handled?:string){
    const previous=this.library
    this.library=library
    if(!previous||previous.raw===library.raw&&previous.mode===library.mode)return
    for(const item of this.recent.values()){
      if(item.key&&!item.stale&&item.name!==handled&&!unchanged(previous,library,item.name))item.stale=true
    }
  }
  private open(profile:Profile,library:Library,key:string|null){
    this.accept(library)
    const previous=this.recent.get(profile.name)
    const owner:Owner={name:profile.name,key:library.mode==='local'&&this.store&&validKey(key)?key:null}
    let bad=false
    if(owner.key&&this.store){
      try{
        const table=records(this.store.getItem(positionKey))
        owner.record=table.entries.find(entry=>entry.key===owner.key)
        bad=table.bad||table.invalid.has(owner.key)
        if(this.store.getItem(profileKey)!==library.raw){
          const current=readLibrary(this.store)
          owner.stale=!unchanged(library,current,profile.name)
          this.accept(current)
        }
      }catch{owner.key=null}
    }
    if(previous){
      if(!previous.key&&!previous.stale){
        owner.record=previous.record
        owner.key=null
      }
      if(!previous.stale&&!owner.stale&&previous.key===owner.key&&
        JSON.stringify(previous.record)===JSON.stringify(owner.record))return {owner:previous,bad}
      previous.stale=true
    }
    this.keep(owner)
    return {owner,bad}
  }
  private changed(owner:Owner,table:ReturnType<typeof records>){
    const latest=table.entries.find(row=>row.key===owner.key)
    if(this.store!.getItem(profileKey)!==this.library?.raw)this.accept(readLibrary(this.store))
    return owner.stale||JSON.stringify(latest)!==JSON.stringify(owner.record)
  }
  private remember(owner:Owner,frame:Frame,reset=false){
    if(owner.stale)return
    const entry=reset?undefined:pack(owner.key??'',frame)
    if(owner.key&&this.store){
      try{
        const table=records(this.store.getItem(positionKey))
        if(this.changed(owner,table)){owner.stale=true;return}
        write(this.store,table.entries,[owner.key],entry)
      }catch{owner.key=null}
    }
    owner.record=entry
    this.keep(owner)
  }
  // 匹配相同的内容不会选中方案，只有“预览方案”或成功另存才建立关联。
  preview(profile:Profile,library:Library,key:string|null){
    const {owner,bad}=this.open(profile,library,key)
    const history=this.view.history
    const next=revise(history,{type:'rows',next:copyRows(profile.rows)})
    const rows=next.now.rows
    const layout=owner.record&&unpack(owner.record,rows)
    const now={rows,layout:layout||beginEditing(rows).now.layout}
    this.owners.set(now,owner)
    const same=next===history&&this.owners.get(history.now)===owner&&
      Object.keys(now.layout).every(id=>now.layout[id].x===history.now.layout[id]?.x&&now.layout[id].y===history.now.layout[id]?.y)
    this.show(same?history:{now,past:[...history.past,history.now].slice(-historyLimit),future:[]},
      layout?'restored':bad||owner.record?'invalid':'linked')
  }
  saved(profile:Profile,library:Library,key:string|null){
    const {owner}=this.open(profile,library,key)
    const history=this.view.history
    // 另存不会消耗一次撤销。撤销本次草稿的移动仍跟随新方案，不能越过方案切换。
    const prior=this.owners.get(history.now)
    if(!prior)for(const frame of [...history.past,...history.future])
      if(frame.rows===history.now.rows&&!this.owners.has(frame))this.owners.set(frame,owner)
    this.owners.set(history.now,owner)
    this.remember(owner,history.now)
    this.show(history,'saved')
  }
  change(library:Library,oldName:string,oldKey:string|null,name?:string,key?:string|null){
    this.accept(library,oldName)
    const owner=this.recent.get(oldName)
    const history=this.view.history
    const active=owner&&this.owners.get(history.now)===owner
    if(library.mode==='local'&&this.store&&validKey(oldKey)&&(!name||validKey(key))){
      try{
        const table=records(this.store.getItem(positionKey))
        const source=table.entries.find(row=>row.key===oldKey)
        if(this.store.getItem(profileKey)!==library.raw){if(owner)owner.stale=true}
        else{
          if(owner?.key&&this.changed(owner,table))owner.stale=true
          const target=name&&key&&source?{...source,key}:undefined
          write(this.store,table.entries,key?[oldKey,key]:[oldKey],target)
          if(owner?.key){owner.key=key??null;owner.record=target}
        }
      }catch{if(owner)owner.key=null}
    }else if(owner)owner.key=null
    if(!owner)return
    this.recent.delete(oldName)
    if(name){owner.name=name;this.keep(owner)}
    else{
      owner.stale=true
      for(const frame of [...history.past,history.now,...history.future])
        if(this.owners.get(frame)===owner)this.owners.delete(frame)
    }
    if(active)this.show(history,name?this.view.notice:'deleted')
  }
  external=()=>{
    if(!this.store)return
    const owner=this.owners.get(this.view.history.now)
    try{
      const table=records(this.store.getItem(positionKey))
      for(const item of this.recent.values())if(item.key&&this.changed(item,table))item.stale=true
    }catch{for(const item of this.recent.values())item.key=null}
    if(owner&&(owner.stale||!owner.key))this.show(this.view.history,this.view.notice)
  }
  dispatch=(action:Action)=>{
    const before=this.view.history
    const owner=this.owners.get(before.now)
    const next=revise(before,action)
    if(action.type==='rows'){
      if(next===before){
        if(owner&&Array.isArray(action.next))this.show({...before,now:{...before.now}},'detached')
        return
      }
      this.show(next,owner?'detached':'draft')
    }else if(action.type==='move'||action.type==='arrange'){
      const reset=action.type==='arrange'
      if(next===before&&!reset)return
      if(reset)this.defaults.add(next.now)
      if(owner){
        this.owners.set(next.now,owner)
        this.remember(owner,next.now,reset)
      }
      this.show(next,reset?(owner?'reset':'draft-reset'):owner?'saved':'draft')
    }else if(next!==before){
      const target=this.owners.get(next.now)
      const reset=this.defaults.has(next.now)
      if(target&&target===owner)this.remember(target,next.now,reset)
      this.show(next,target?(reset?'reset':'linked'):'draft')
    }
  }
}
