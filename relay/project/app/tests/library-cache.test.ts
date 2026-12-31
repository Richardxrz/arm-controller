import {strict as assert} from 'node:assert'
import {test} from 'node:test'
import {zlibSync} from 'fflate'
import {readSTEP} from '../src/library/step.ts'
import {abortable,attachPreview,previewFor,stepParts,type Solid,type StepPreview} from '../src/library/stepCache.ts'

const file=(content='A',name='test.step')=>new File(['ISO-10303-21;\n',content],name,{lastModified:42})
function triangle():Solid{
  return {
    name:'triangle',p:new Float32Array([0,0,0,1,0,0,0,1,0]),n:new Float32Array([0,0,1,0,0,1,0,0,1]),
    i:new Uint32Array([0,1,2]),color:[.1,.2,.7]
  }
}
async function init(){
  const source=file()
  const result=await stepParts(source,await source.arrayBuffer(),async()=>[triangle()])
  assert.equal(result.state,'created')
  return {source,preview:previewFor(source)!}
}

test('STEP reopens immutable meshes across a structured clone and does not share mutable renderer buffers',async()=>{
  const {source,preview}=await init()
  const reopened=file()
  attachPreview(reopened,structuredClone(preview))
  const result=await stepParts(reopened,await reopened.arrayBuffer(),async()=>assert.fail('unexpected parser call'))
  assert.equal(result.state,'reused')
  assert.deepEqual(result.parts,[triangle()])
  result.parts[0].p.fill(0)
  result.parts[0].color![1]=123
  const another=await readSTEP(reopened)
  assert.equal(another.stepPreview,'reused')
  assert.equal(another.parts,1)
  const renamed=file('A','copy.stp')
  const duplicate=await stepParts(renamed,await renamed.arrayBuffer(),async()=>assert.fail(),undefined,[source])
  assert.equal(duplicate.state,'reused')
  assert.deepEqual(duplicate.parts,[triangle()])
})

test('same file name, date and size do not bypass changed source bytes or the STEP header check',async()=>{
  const {source,preview}=await init()
  const changed=file('B')
  assert.equal(changed.size,source.size)
  assert.equal(changed.lastModified,source.lastModified)
  attachPreview(changed,preview)
  let parses=0
  const fresh=await stepParts(changed,await changed.arrayBuffer(),async()=>{parses++;return [triangle()]})
  assert.equal(parses,1)
  assert.equal(fresh.state,'created')
  const invalid=new File(['invalid'],'test.step')
  attachPreview(invalid,preview)
  await assert.rejects(readSTEP(invalid),/无效的 STEP/)
})

test('invalid, stale, oversized or corrupt cache entries fall back to the parser',async()=>{
  const {preview}=await init()
  const badIndex=await preview.body.arrayBuffer(),badPoint=await preview.body.arrayBuffer()
  new Uint32Array(badIndex).fill(3,-1)
  new Float32Array(badPoint)[2]=NaN
  const row=preview.layout[0]
  const invalid:StepPreview[]=[
    {...preview,revision:0},
    {...preview,layout:[]},
    {...preview,layout:Array(1201).fill(row)},
    {...preview,layout:[{...row,indices:3000003}]},
    {...preview,layout:[{...row,positions:-1}]},
    {...preview,layout:[{...row,color:[NaN,1,0]}]},
    {...preview,body:preview.body.slice(1)},
    {...preview,body:new Blob([badIndex])},
    {...preview,body:new Blob([badPoint])},
  ]
  for(const bad of invalid){
    const f=file()
    attachPreview(f,bad)
    const result=await stepParts(f,await f.arrayBuffer(),async()=>[triangle()])
    assert.equal(result.state,'created')
    assert.notEqual(previewFor(f),bad)
  }
})

test('STEP cancellation before reading or during parser completion publishes no result',async()=>{
  const f=file(),controller=new AbortController()
  controller.abort()
  await assert.rejects(readSTEP(f,controller.signal),{name:'AbortError'})
  const task=new AbortController()
  await assert.rejects(stepParts(f,await f.arrayBuffer(),async()=>{
    task.abort();return [triangle()]
  },task.signal),{name:'AbortError'})
  assert.equal(previewFor(f),undefined)
  const wait=new AbortController()
  const pending=abortable(new Promise(()=>{}),wait.signal)
  wait.abort()
  await assert.rejects(pending,{name:'AbortError'})
})

test('synthetic STEP worker reports real milestones, cancels parsing and releases workers',async()=>{
  const worker=Object.getOwnPropertyDescriptor(globalThis,'Worker')
  const host=Object.getOwnPropertyDescriptor(globalThis,'window')
  let terminated=0
  class SimulatedWorker{
    onmessage!:(event:{data:unknown})=>void
    terminate(){terminated++}
    postMessage(){
      queueMicrotask(()=>{
        this.onmessage({data:{phase:3}})
        this.onmessage({data:{phase:4}})
        this.onmessage({data:{parts:[triangle()]}})
      })
    }
  }
  try{
    const wasm=Buffer.from(zlibSync(new Uint8Array(1))).toString('base64')
    Object.defineProperty(globalThis,'window',{configurable:true,value:{RelayCAD:{code:'',wasm},setTimeout,clearTimeout}})
    Object.defineProperty(globalThis,'Worker',{configurable:true,value:SimulatedWorker})
    const phases:number[]=[]
    const first=file()
    const model=await readSTEP(first,undefined,p=>phases.push(p))
    assert.deepEqual(phases,[1,2,3,4,5])
    assert.equal(terminated,1)
    assert.equal(model.stepPreview,'created')
    phases.length=0
    const cached=await readSTEP(first,undefined,p=>phases.push(p))
    assert.deepEqual(phases,[1,5])
    assert.equal(terminated,1)
    assert.equal(cached.stepPreview,'reused')
    phases.length=0
    const controller=new AbortController(),second=file('B')
    await assert.rejects(readSTEP(second,controller.signal,p=>{
      phases.push(p)
      if(p===3)controller.abort()
    }),{name:'AbortError'})
    assert.deepEqual(phases,[1,2,3])
    assert.equal(terminated,2)
    assert.equal(previewFor(second),undefined)
  }finally{
    if(worker)Object.defineProperty(globalThis,'Worker',worker)
    else Reflect.deleteProperty(globalThis,'Worker')
    if(host)Object.defineProperty(globalThis,'window',host)
    else Reflect.deleteProperty(globalThis,'window')
  }
})
