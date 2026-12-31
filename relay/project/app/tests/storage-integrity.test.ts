import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import type {Recording} from '../src/project.ts'

type Key=string|number
type Table=Map<Key,unknown>
type Database={catalog:Table;bodies:Table;serial:number;rejectBody?:boolean}
const stamp='2026-01-01T00:00:00.000Z'
const clip=():Recording=>({name:'合成片段',date:'示例',frames:[0,0.01].map(t=>({t,v:[0,0,0,0,0,0]}))})

// 每次事务使用独立 Map 副本。请求按顺序执行，重复 add 和主动 abort 都回滚整笔事务。
function fixture(t:TestContext){
  const databases=new Map<string,Database>()
  const database=(name:string)=>{
    if(!databases.has(name))databases.set(name,{catalog:new Map(),bodies:new Map(),serial:0})
    return databases.get(name)!
  }
  const indexedDB={open(name:string){
    const db=database(name)
    const connection={close(){},transaction(_:string[],mode:string){
      let pending=0,finished=false
      const draft=structuredClone(db)
      const tx={oncomplete:()=>{},onabort:()=>{},
        abort(){if(finished)return;finished=true;queueMicrotask(()=>tx.onabort())},
        objectStore(label:string){
          const table=label==='catalog'?draft.catalog:draft.bodies
          function request(fn:()=>unknown){
            const q:{result?:unknown;onsuccess?:()=>void}={}
            pending++
            queueMicrotask(()=>{
              if(finished)return
              q.result=structuredClone(fn())
              if(!finished)q.onsuccess?.()
              pending--;finish()
            })
            return q
          }
          const write=(insert:boolean,value:any,key?:Key)=>request(()=>{
            const id:Key=key??value.id??++draft.serial
            if((insert&&table.has(id))||(label==='bodies'&&draft.rejectBody)){tx.abort();return}
            table.set(id,structuredClone(label==='catalog'?{...value,id}:value))
            return id
          })
          return {
            get:(k:Key)=>request(()=>table.get(k)),
            getAll:()=>request(()=>[...table.values()]),
            getAllKeys:(key?:Key,max?:number)=>request(()=>[...table.keys()].filter(k=>key===undefined||key===k).slice(0,max)),
            add:(value:unknown,id?:Key)=>write(true,value,id),
            put:(value:unknown,id?:Key)=>write(false,value,id),
            delete:(k:Key)=>request(()=>table.delete(k))
          }
        }}
      const finish=()=>{
        if(pending||finished)return
        finished=true
        if(mode==='readwrite')Object.assign(db,draft)
        tx.oncomplete()
      }
      queueMicrotask(finish)
      return tx
    }}
    const req:{result:typeof connection;onsuccess?:()=>void}={result:connection}
    queueMicrotask(()=>req.onsuccess?.())
    return req
  }}
  const window=Object.assign(new EventTarget(),{setTimeout,clearTimeout,setInterval,clearInterval,location:{protocol:'file:'}})
  const document=Object.assign(new EventTarget(),{hidden:false,documentElement:new EventTarget()})
  const localStorage={getItem:()=>null,setItem(){}}
  for(const [key,value] of Object.entries({window,document,localStorage,indexedDB})){
    const before=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
    t.after(()=>{if(before)Object.defineProperty(globalThis,key,before);else Reflect.deleteProperty(globalThis,key)})
  }
  return {recent:database('relay.workspace.v1'),kept:database('relay.keep.v1'),drafts:database('relay.recovery.v1')}
}

test('合成存档的目录和正文一致性与恢复名额',async t=>{
  const {recent,kept,drafts}=fixture(t)
  const {bus}=await import('../src/engine.ts')
  const {describe,encodeProject,encodeRecording}=await import('../src/project.ts')
  const {readSnapshot,listSnapshots,removeSnapshot,listKept,keepSnapshot,readHistory,checkpoint}=await import('../src/mac/storage.ts')
  const {draftInventory,hasDrafts,listDrafts,readDraft,removeDraft,recoveryJournal,draftLimit}=await import('../src/mac/recovery.ts')
  const state={...bus.snapshot(),created:stamp,clips:[clip()]}
  const sample=encodeProject(state),empty=encodeProject({...state,clips:[]})
  const meta={id:1,...describe(state)}

  await t.test('目录帧数与正文不一致时拒绝读取和删除，空正文、坏目录与孤立正文不误读',async()=>{
    recent.serial=3
    recent.catalog.set(1,meta);recent.bodies.set(1,empty)
    recent.catalog.set(2,{...meta,id:2})
    recent.catalog.set(3,{...meta,id:3,samples:null});recent.bodies.set(3,sample)
    recent.bodies.set(4,sample)
    await assert.rejects(readSnapshot(1),/目录不一致/)
    await assert.rejects(readSnapshot(2),/正文缺失/)
    await assert.rejects(readSnapshot(3),/目录损坏/)
    await assert.rejects(readSnapshot(4),/目录损坏/)
    await assert.rejects(removeSnapshot(1,false,meta),/未删除/)
    assert.deepEqual(await listSnapshots(),[])
    assert.equal(readHistory().damagedSnapshots,4)
    assert.equal(recent.bodies.get(1),empty)
  })

  await t.test('近期轮换只计算可读工程，损坏项原样保留',async()=>{
    for(let i=0;i<5;i++)assert.ok(await checkpoint())
    const rows=await listSnapshots()
    assert.deepEqual(rows.map(row=>row.id),[9,8,7])
    assert.deepEqual(recent.catalog.get(1),meta)
    assert.equal(recent.bodies.get(1),empty)
    assert.ok(recent.catalog.has(2)&&recent.catalog.has(3))
    assert.equal(recent.bodies.get(4),sample)
    assert.ok(!recent.catalog.has(4))
    assert.equal((await readSnapshot(rows[0].id,false,rows[0])).created,rows[0].created)
  })

  await t.test('正文写入失败会回滚整笔事务，已有存档及孤立正文均保留',async()=>{
    recent.rejectBody=true
    const before=structuredClone(recent)
    assert.equal(await checkpoint(),false)
    assert.deepEqual(recent,before)
    delete recent.rejectBody
  })

  await t.test('同编号换成另一份有效工程时，旧列表操作失效',async()=>{
    const [row]=await listSnapshots()
    recent.catalog.set(row.id,{...meta,id:row.id});recent.bodies.set(row.id,sample)
    await assert.rejects(readSnapshot(row.id,false,row),/已更新/)
    await assert.rejects(removeSnapshot(row.id,false,row),/未删除/)
    assert.equal((await readSnapshot(row.id)).clips.length,1)
  })

  await t.test('缓存后的大正文在末字节或目录变化时必须重验，损坏内容不会参与轮换',async()=>{
    const large=clip()
    large.frames=Array.from({length:6001},(_,i)=>({t:i/100,v:[0,0,0,0,0,0]}))
    const project={...state,clips:[large]}
    const id=++recent.serial
    const metadata={...describe(project),id}
    const text=encodeProject(project)
    assert.ok(text.length>128*1024)
    recent.catalog.set(id,metadata);recent.bodies.set(id,text)
    assert.ok((await listSnapshots()).some(row=>row.id===id))
    recent.catalog.set(id,{...metadata,samples:1})
    assert.ok(!(await listSnapshots()).some(row=>row.id===id))
    recent.catalog.set(id,metadata)
    assert.ok((await listSnapshots()).some(row=>row.id===id))
    const damaged=text.slice(0,-1)+'!'
    recent.bodies.set(id,damaged)
    assert.ok(!(await listSnapshots()).some(row=>row.id===id))
    for(let i=0;i<4;i++)assert.ok(await checkpoint())
    assert.equal(recent.bodies.get(id),damaged)
    assert.equal((await listSnapshots()).length,3)
  })

  await t.test('连续孤立正文不阻塞保存点，等待事务时的改动不影响同一份目录和正文',async()=>{
    kept.bodies.set(1,sample);kept.bodies.set(2,undefined)
    const changing={...state}
    const pending=keepSnapshot('同步副本',changing)
    changing.clips=[]
    await pending
    const [entry]=await listKept()
    assert.equal(entry.id,3)
    assert.equal(entry.clips,1)
    assert.equal(readHistory().damagedPoints,2)
    assert.equal((await readSnapshot(3,true,entry)).clips.length,1)
    assert.equal(kept.catalog.size,1)
    assert.equal(kept.bodies.get(1),sample)
    assert.ok(kept.bodies.has(2)&&kept.bodies.get(2)===undefined)
    await removeSnapshot(entry.id,true,entry)
    kept.bodies.clear()
  })

  await t.test('损坏保存点不占五个有效名额，改名后旧确认无法删除',async()=>{
    kept.serial=1
    kept.catalog.set(1,{...meta,name:'损坏点'});kept.bodies.set(1,'{')
    for(let i=1;i<=5;i++)await keepSnapshot('副本'+i,state)
    await assert.rejects(keepSnapshot('额外副本',state),/已满/)
    const rows=await listKept()
    assert.equal(rows.length,5)
    assert.equal(readHistory().damagedPoints,1)
    assert.equal(kept.bodies.get(1),'{')
    const [row]=rows
    kept.catalog.set(row.id,{...row,name:'新副本'})
    await assert.rejects(readSnapshot(row.id,true,row),/已更新/)
    await assert.rejects(removeSnapshot(row.id,true,row),/未删除/)
    assert.equal((await readSnapshot(row.id,true)).clips.length,1)
  })

  const active=()=>{
    const temp=clip(),messages:string[]=[]
    const journal=recoveryJournal(()=>temp,msg=>messages.push(msg))
    journal.observe(temp.frames,true)
    journal.flush()
    const id=journal.activeId()!
    journal.observe(null,false)
    return {temp,journal,messages,id}
  }
  const draft={id:'ok',updated:stamp,count:2,seconds:0.01}
  const raw=encodeRecording(clip())
  await t.test('仅有孤立录制正文时仍显示损坏提示，不加载或清除原文',async()=>{
    drafts.bodies.set('orphan',raw)
    assert.equal(await hasDrafts(),true)
    assert.deepEqual(await draftInventory(),{rows:[],damaged:1})
    assert.equal(drafts.bodies.get('orphan'),raw)
    drafts.bodies.clear()
  })
  await t.test('一条正常和五条受损的临时目录可以继续保留六份正常录制',async()=>{
    drafts.catalog.set(draft.id,draft);drafts.bodies.set(draft.id,raw)
    for(let i=0;i<5;i++){
      const id='bad'+i
      drafts.catalog.set(id,{...draft,id,count:0});drafts.bodies.set(id,raw)
    }
    assert.deepEqual(await draftInventory(),{rows:[draft],damaged:5})
    assert.equal((await readDraft(draft)).frames.length,2)
    for(let i=1;i<draftLimit;i++){
      const {journal,messages}=active()
      await journal.pending()
      assert.deepEqual(messages,[])
    }
    const extra=active()
    await extra.journal.pending()
    assert.match(extra.messages[0],/6 份/)
    assert.equal((await listDrafts()).length,6)
    assert.equal(drafts.catalog.size,11)
    for(let i=0;i<5;i++)assert.equal(drafts.bodies.get('bad'+i),raw)
  })

  await t.test('目录全部合法但正文全部缺失、损坏或不符时仍能建立新临时副本',async()=>{
    drafts.catalog.clear();drafts.bodies.clear()
    for(let i=0;i<6;i++){
      const id='damaged'+i
      drafts.catalog.set(id,{...draft,id,count:3})
      if(i%3)drafts.bodies.set(id,i%3===1?'not valid':raw)
    }
    assert.deepEqual(await draftInventory(),{rows:[],damaged:6})
    await assert.rejects(removeDraft({...draft,id:'damaged2',count:3}),/不符/)
    const {journal,messages,id}=active()
    await journal.pending()
    assert.deepEqual(messages,[])
    assert.equal((await listDrafts())[0].id,id)
    assert.equal(drafts.catalog.size,7)
    assert.equal(drafts.bodies.get('damaged2'),raw)
  })

  await t.test('临时副本正常续写后可清理，外部变更后拒绝覆盖或自动删除',async()=>{
    drafts.catalog.clear();drafts.bodies.clear()
    for(const altered of [false,true]){
      const {temp,journal,messages,id}=active()
      await journal.pending()
      const before=(await listDrafts()).find(r=>r.id===id)!
      if(altered)drafts.bodies.set(id,'damaged')
      temp.frames.push({t:0.02,v:[0,0,0,0,0,0]})
      journal.observe(temp.frames,true);journal.flush();journal.observe(null,false)
      await journal.pending()
      if(!altered){
        assert.equal((await listDrafts()).find(r=>r.id===id)?.count,3)
        await assert.rejects(removeDraft(before),/已更新/)
      }
      journal.archived({...state,clips:[temp]})
      await journal.pending()
      if(altered){
        assert.equal(drafts.bodies.get(id),'damaged')
        assert.ok(messages.length)
      }else{
        assert.ok(!drafts.bodies.has(id)&&!drafts.catalog.has(id))
        assert.deepEqual(messages,[])
      }
    }
  })

  await t.test('同键孤立正文会阻止新增，失败后的归档也不会清掉旧数据',async()=>{
    const {temp,journal,messages,id}=active()
    drafts.bodies.set(id,'prior')
    await journal.pending()
    assert.ok(messages.length)
    journal.archived({...state,clips:[temp]})
    await journal.pending()
    assert.equal(drafts.bodies.get(id),'prior')
    assert.ok(!drafts.catalog.has(id))
  })
})
