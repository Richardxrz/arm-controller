import {strict as assert} from 'node:assert'
import {test} from 'node:test'
import {cachedLocally,listEntries,refreshPreview,removeEntry,storeEntry,type Entry} from '../src/library/storage.ts'
import {previewFor,stepParts,type StepPreview} from '../src/library/stepCache.ts'

type Raw={id:string;preview?:Omit<StepPreview,'body'>&{body:Blob|ArrayBuffer};files:{name:string;content:ArrayBuffer}[]}
type Event={onsuccess?:()=>void;onblocked?:()=>void;oncomplete?:()=>void;onabort?:()=>void}
function fakeStore(){
  const records=new Map<string,Raw>()
  const before=Object.getOwnPropertyDescriptor(globalThis,'indexedDB')
  const state={block:false,noCache:false,rejectBlob:false,puts:0}
  // A minimal asynchronous fixture for the exact transactions used here.
  // Make a structured clone at each boundary instead of returning live objects.
  const db={close(){},transaction(){
    const tx:Event&{objectStore:()=>unknown;abort:()=>void;error:Error|null}={
      error:null,abort(){tx.error=Error('quota')},
      objectStore:()=>({
        transaction:tx,
        getAll:()=>({result:structuredClone([...records.values()])}),
        get:(id:string)=>{
          const request:{result?:Raw}&Event={result:structuredClone(records.get(id))}
          queueMicrotask(()=>request.onsuccess?.())
          return request
        },
        delete:(id:string)=>{records.delete(id);return {result:undefined}},
        put:(value:Raw)=>{
          state.puts++
          if(state.rejectBlob&&value.preview?.body instanceof Blob)tx.error=new DOMException('Error preparing Blob/File data','UnknownError')
          else if(state.noCache&&value.preview)tx.abort()
          else records.set(value.id,structuredClone(value))
          return {result:value.id}
        }
      })
    }
    queueMicrotask(()=>queueMicrotask(()=>tx.error?tx.onabort?.():tx.oncomplete?.()))
    return tx
  }}
  Object.defineProperty(globalThis,'indexedDB',{configurable:true,value:{
    open:(name:string,version:number)=>{
      assert.equal(name,'relay-models')
      assert.equal(version,1)
      const request:{result:typeof db}&Event={result:db}
      queueMicrotask(()=>{
        if(state.block)request.onblocked?.()
        queueMicrotask(()=>request.onsuccess?.())
      })
      return request
    }
  }})
  return {state,records,restore(){
    if(before)Object.defineProperty(globalThis,'indexedDB',before)
    else Reflect.deleteProperty(globalThis,'indexedDB')
  }}
}
const entry=():Entry=>({id:'1-1-2-2',format:'STEP',name:'a.step',files:[new File(['ISO-10303-21;\nSAMPLE'],'a.step')]})
async function prepare(row:Entry){
  const f=row.files[0]
  const model=await stepParts(f,await f.arrayBuffer(),async()=>[{
    name:'sample',p:new Float32Array([0,0,0,0,1,0,1,0,0]),i:new Uint32Array([0,1,2])
  }])
  return model.state
}

test('stored STEP preview is lazy, reusable after reopening, and removed with its source copy',async()=>{
  const {state,records,restore}=fakeStore()
  try{
    const original=entry()
    assert.equal(await prepare(original),'created')
    await storeEntry(original)
    assert.equal(cachedLocally(original.files[0]),true)
    assert.ok(records.get(original.id)?.preview?.body instanceof Blob)
    const [reopened]=await listEntries()
    assert.equal('preview' in reopened,false)
    assert.equal(await prepare(reopened),'reused')
    await refreshPreview(reopened)
    assert.equal(state.puts,1)
    await removeEntry(original.id)
    assert.equal(records.size,0)
    assert.deepEqual(await listEntries(),[])
    assert.match(await original.files[0].text(),/SAMPLE/)
  }finally{restore()}
})

test('old records upgrade lazily without reviving a record removed between list and open',async()=>{
  const {records,restore}=fakeStore()
  try{
    const original=entry()
    await storeEntry(original)
    const [older]=await listEntries()
    assert.equal(previewFor(older.files[0]),undefined)
    assert.equal(await prepare(older),'created')
    await refreshPreview(older)
    assert.equal(await prepare((await listEntries())[0]),'reused')
    await removeEntry(original.id)
    assert.equal(await prepare(original),'created')
    await refreshPreview(original)
    assert.equal(records.size,0)
    assert.equal(cachedLocally(original.files[0]),false)
  }finally{restore()}
})

test('cache quota errors keep the source and a session preview, with a later retry',async()=>{
  const {state,records,restore}=fakeStore()
  try{
    state.noCache=true
    const original=entry()
    await prepare(original)
    await storeEntry(original)
    assert.equal(state.puts,2)
    assert.equal(records.size,1)
    assert.equal(records.get(original.id)?.preview,undefined)
    assert.equal(cachedLocally(original.files[0]),false)
    assert.equal(await prepare(original),'reused')
    await assert.rejects(refreshPreview(original),/quota/)
    state.noCache=false
    await refreshPreview(original)
    assert.equal(cachedLocally(original.files[0]),true)
  }finally{restore()}
})

test('a blocked library cannot write a temporary import after a delayed open event',async()=>{
  const {state,records,restore}=fakeStore()
  try{
    state.block=true
    const original=entry()
    await prepare(original)
    await assert.rejects(storeEntry(original),/模型库被占用/)
    await Promise.resolve()
    assert.equal(state.puts,0)
    assert.equal(records.size,0)
  }finally{restore()}
})

test('WebKit 拒绝 Blob 时保留同一份网格，刷新仍命中，损坏后可修复',async()=>{
  const {state,records,restore}=fakeStore()
  try{
    state.rejectBlob=true
    const original=entry()
    assert.equal(await prepare(original),'created')
    await storeEntry(original)
    assert.equal(state.puts,2)
    const stored=records.get(original.id)!.preview!
    assert.ok(stored.body instanceof ArrayBuffer)
    assert.deepEqual(stored.body,await previewFor(original.files[0])!.body.arrayBuffer())
    const [reopened]=await listEntries()
    assert.equal(await prepare(reopened),'reused')
    assert.equal(cachedLocally(reopened.files[0]),true)
    stored.body=new ArrayBuffer(1)
    const [damaged]=await listEntries()
    assert.equal(await prepare(damaged),'created')
    await refreshPreview(damaged)
    assert.equal(await prepare((await listEntries())[0]),'reused')
    assert.equal(records.get(original.id)?.preview?.body instanceof ArrayBuffer,true)
    await removeEntry(original.id)
    assert.equal(records.size,0)
  }finally{restore()}
})
