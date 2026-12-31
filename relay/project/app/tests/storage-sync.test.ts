import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'

const pref='relay.projects.auto.v1',sync='relay.projects.catalog.v1'
const recent='relay.workspace.v1',kept='relay.keep.v1'
const settle=()=>new Promise<void>(resolve=>setImmediate(resolve))

// Each fixture has its own timers and in-memory catalog. It never touches
// browser storage, a native bridge or a network service.
type RecordSet={serial:number;catalog:Map<number,unknown>;bodies:Map<number,unknown>}
type Callback={oncomplete?:()=>void;onsuccess?:()=>void;onerror?:()=>void}
function fixture(t:TestContext){
  const local=new Map<string,string>(),writes:string[]=[],sent:string[]=[]
  const switches={restricted:false,blocked:false,denyDB:false,hold:false}
  const storage={
    getItem:(key:string)=>local.get(key)??null,
    setItem:(key:string,value:string)=>{
      if(switches.restricted)throw Error('quota')
      local.set(key,value);writes.push(key)
    }
  }
  const tasks=new Map<number,{delay:number;run:()=>void}>()
  let serial=500000,reads=0
  const later=(run:()=>void,delay:number)=>{
    const id=++serial
    tasks.set(id,{delay,run})
    return id
  }
  const clear=(id:number)=>tasks.delete(id)
  const count=(delay:number)=>[...tasks.values()].filter(job=>job.delay===delay).length
  const fire=(delay:number)=>{
    for(const [id,item] of [...tasks])if(item.delay===delay){clear(id);item.run()}
  }
  const channels:LocalChannel[]=[]
  class LocalChannel{
    closed=false
    onmessage?: (e:{data:string})=>void
    constructor(name:string){
      assert.equal(name,sync)
      if(switches.blocked)throw Error('blocked')
      channels.push(this)
    }
    postMessage(data:string){assert.equal(this.closed,false);sent.push(data)}
    close(){this.closed=true}
  }
  const win=Object.assign(new EventTarget(),{
    setTimeout:later,clearTimeout:clear,setInterval:later,clearInterval:clear,
    BroadcastChannel:LocalChannel,location:{protocol:'https:'}
  })
  const doc=Object.assign(new EventTarget(),{hidden:false,documentElement:new EventTarget()})
  const stores=new Map<string,RecordSet>()
  function records(name:string):RecordSet{
    if(!stores.has(name))stores.set(name,{serial:0,catalog:new Map(),bodies:new Map()})
    return stores.get(name)!
  }
  let release=()=>{}
  const indexedDB={
    open:(name:string)=>{
      const state=records(name)
      const db={close(){},transaction:(_stores:string[],mode:string)=>{
        if(mode==='readonly')reads++
        let pending=0,complete=false
        const tx:Callback&{objectStore:(name:string)=>unknown}={
          objectStore:(label:string)=>{
            const table=label==='catalog'?state.catalog:state.bodies
            return {
              getAll:()=>query(()=>structuredClone([...table.values()])),
              getAllKeys:()=>query(()=>[...table.keys()]),
              get:(id:number)=>query(()=>structuredClone(table.get(id))),
              delete:(id:number)=>query(()=>table.delete(id)),
              add:(entry:Record<string,unknown>,provided?:number)=>query(()=>{
                const id=provided??++state.serial
                table.set(id,structuredClone(label==='catalog'?{...entry,id}:entry))
                return id
              })
            }
          }
        }
        function finish(){
          if(complete||pending)return
          complete=true
          if(switches.hold&&name===recent&&mode==='readonly'){
            switches.hold=false;release=()=>tx.oncomplete?.()
          }else tx.oncomplete?.()
        }
        function query(run:()=>unknown){
          pending++
          const r:{result?:unknown}&Callback={}
          queueMicrotask(()=>{r.result=run();r.onsuccess?.();pending--;finish()})
          return r
        }
        queueMicrotask(finish)
        return tx
      }}
      const r:{result:typeof db}&Callback={result:db}
      queueMicrotask(()=>switches.denyDB?r.onerror?.():r.onsuccess?.())
      return r
    }
  }
  const originalClear=globalThis.clearInterval
  const clearInterval=(id:number)=>tasks.has(id)?clear(id):originalClear(id)
  for(const [key,value] of Object.entries({window:win,document:doc,localStorage:storage,indexedDB,clearInterval})){
    const old=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
    t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else Reflect.deleteProperty(globalThis,key)})
  }
  const remote=(key:string|null,newValue:string|null)=>win.dispatchEvent(Object.assign(new Event('storage'),{key,newValue,storageArea:storage}))
  const prefer=(value:string)=>{local.set(pref,value);remote(pref,value)}
  const notify=(data='refresh')=>channels.at(-1)?.onmessage?.({data})
  const focus=()=>win.dispatchEvent(new Event('focus'))
  const show=()=>win.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}))
  const visibility=(hidden:boolean)=>{doc.hidden=hidden;doc.dispatchEvent(new Event('visibilitychange'))}
  return {switches,local,writes,sent,channels,win,count,fire,records,reads:()=>reads,release:()=>release(),notify,remote,prefer,focus,show,visibility}
}

test('多窗口存档偏好和目录状态按事件同步，不读写真实数据',async t=>{
  const env=fixture(t)
  const {bus}=await import('../src/engine.ts')
  const {monitorProjects,readHistory,setAutosave,checkpoint,removeSnapshot,keepSnapshot}=await import('../src/mac/storage.ts')
  const recentRows=env.records(recent)
  monitorProjects();monitorProjects()
  await settle()
  assert.equal(env.channels.length,1)

  await t.test('关闭自动存档能取消待写入任务，不回写偏好；新值优先于乱序事件',async()=>{
    assert.equal(readHistory().enabled,true)
    bus.projectChanged()
    assert.equal(env.count(650),1)
    env.prefer('off')
    assert.equal(env.count(650),0)
    assert.equal(readHistory().enabled,false)
    env.remote(pref,'on')
    assert.equal(readHistory().enabled,false)
    env.local.delete(pref)
    env.remote(pref,null);env.focus()
    assert.equal(readHistory().enabled,false)
    env.fire(40);env.fire(650)
    await settle()
    assert.equal(recentRows.catalog.size,0)
    assert.deepEqual(env.writes,[])
    env.prefer('on');env.prefer('on')
    assert.equal(env.count(650),1)
    env.fire(650)
    await settle()
    assert.equal(recentRows.catalog.size,1)
    assert.equal(readHistory().mode,'saved')
    assert.deepEqual(env.writes,[])
    assert.deepEqual(env.sent,['refresh'])
  })

  await t.test('已排队的任务在偏好事件到达前先检查最新开关，避免在远程停用后写入',async()=>{
    bus.projectChanged()
    env.local.set(pref,'off')
    env.fire(650);await settle()
    assert.equal(readHistory().enabled,false)
    assert.equal(recentRows.catalog.size,1)
    env.prefer('on')
    env.fire(650);await settle()
    assert.equal(recentRows.catalog.size,2)
    assert.equal(readHistory().mode,'saved')
    assert.deepEqual(env.sent,['refresh','refresh'])
    env.sent.length=0
  })

  await t.test('已存档和保存点在远程变更后只刷新目录，未被轮换时保留标志',async()=>{
    const before=readHistory().revision,reads=env.reads()
    for(let i=0;i<1000;i++){bus.signal();bus.update()}
    assert.equal(env.reads(),reads)
    env.notify('unknown')
    assert.equal(env.count(40),0)
    env.notify();env.notify();env.focus()
    assert.equal(env.count(40),1)
    env.fire(40);await settle()
    assert.equal(readHistory().revision,before+1)
    assert.equal(readHistory().mode,'saved')
    assert.deepEqual(env.sent,[])
    await keepSnapshot('测试',bus.snapshot())
    assert.equal(env.records(kept).catalog.size,1)
    await removeSnapshot(1,true)
    assert.equal(readHistory().mode,'saved')
    assert.deepEqual(env.sent,['refresh','refresh'])
  })

  await t.test('其他窗口移除最后一条时撤回存档标志，不重新写入；隐藏中不唤醒界面',async()=>{
    const before=readHistory().revision
    env.visibility(true)
    recentRows.catalog.clear();recentRows.bodies.clear()
    env.notify()
    assert.equal(env.count(40),0)
    env.visibility(false);env.focus()
    env.fire(40);await settle()
    assert.equal(readHistory().revision,before+1)
    assert.equal(readHistory().mode,'idle')
    assert.equal(readHistory().time,undefined)
    assert.equal(env.count(650),0)
    assert.equal(recentRows.catalog.size,0)
  })

  await t.test('旧目录的异步检查不能覆盖后完成的新存档；目录核验失败不虚报成功',async()=>{
    assert.ok(await checkpoint())
    recentRows.catalog.clear()
    env.switches.hold=true;env.notify();env.fire(40)
    await settle()
    assert.equal(env.switches.hold,false)
    assert.ok(await checkpoint())
    env.release();await settle()
    assert.equal(readHistory().mode,'saved')
    env.switches.denyDB=true;env.notify();env.fire(40)
    await settle()
    assert.equal(readHistory().mode,'unavailable')
    assert.equal(readHistory().time,undefined)
    env.switches.denyDB=false
  })

  await t.test('录制中的偏好变更会停止或恢复临时计时器，存储失败时保留本窗口设置',()=>{
    bus.record=[{t:0,v:[0,0,0,0,0,0]}];bus.update()
    assert.equal(env.count(2000),1)
    env.prefer('off')
    assert.equal(env.count(2000),0)
    env.prefer('on')
    assert.equal(env.count(2000),1)
    bus.record=null;bus.update()
    assert.equal(env.count(2000),0)
    env.switches.restricted=true
    setAutosave(false);env.focus();env.fire(40)
    assert.equal(readHistory().enabled,false)
    assert.equal(env.local.get(pref),'on')
    env.switches.restricted=false
    setAutosave(false);setAutosave(false)
    assert.equal(env.local.get(pref),'off')
    assert.deepEqual(env.writes,[pref])
  })

  await t.test('页面缓存恢复重连一次，通道受限时通知只含失效标识',async()=>{
    env.win.dispatchEvent(new Event('pagehide'))
    assert.equal(env.channels[0].closed,true)
    env.show();env.show()
    assert.equal(env.channels.length,2)
    env.win.dispatchEvent(new Event('pagehide'))
    env.switches.blocked=true
    env.show();env.fire(40)
    assert.equal(readHistory().enabled,false)
    assert.ok(await checkpoint())
    await settle()
    assert.deepEqual(env.writes,[pref,sync])
    assert.match(env.local.get(sync)!,/^[a-z0-9]+-[a-z0-9]+$/)
    const before=readHistory().revision
    env.remote(sync,'refresh');env.fire(40)
    await settle()
    assert.equal(readHistory().revision,before+1)
    assert.deepEqual(env.writes,[pref,sync])
  })
})
