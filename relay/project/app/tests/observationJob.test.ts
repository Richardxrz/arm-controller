import test from 'node:test'
import assert from 'node:assert/strict'
import {getEventListeners} from 'node:events'
import {setImmediate as tick} from 'node:timers/promises'
import {registerHooks} from 'node:module'
import {processObservation,type ObservationRequest,type ObservationReply} from '../src/io/observation.worker.ts'
import {decodeSourceFile,sourceFileLimits} from '../src/io/sourceFile.ts'

// Node 不处理 Vite 查询参数。仅替换内联构造器，消息处理仍走产品中的校验器。
const hook=registerHooks({
  resolve(specifier,context,next){
    if(specifier==='./observation.worker.ts?worker&inline')return {url:'relay:observation-test',shortCircuit:true}
    return next(specifier,context)
  },
  load(url,context,next){
    if(url==='relay:observation-test')return {shortCircuit:true,format:'module',
      source:'export default class { constructor(){return new globalThis.Worker()} }'}
    return next(url,context)
  }
})
const {prepareExport,prepareImport}=await import('../src/io/observationJob.ts').finally(()=>hook.deregister())

const text='{"format":"relayio","version":1,"kind":"log","origin":"demo","channels":[{"unit":"°C","points":[[0,21.25,2]]}]}'
const snapshot=decodeSourceFile(text)
const file=(body:BlobPart=text,name='private.relayio')=>new File([body],name)
const workers:LocalWorker[]=[]
let mode:'manual'|'blocked'|'throw'='manual'
class LocalWorker extends EventTarget{
  request?:ObservationRequest
  stopped=0
  constructor(){
    super()
    if(mode==='blocked')throw new DOMException('Worker unavailable','SecurityError')
    workers.push(this)
  }
  postMessage(request:ObservationRequest){
    if(mode==='throw')throw new DOMException('Invalid input','DataCloneError')
    this.request=structuredClone(request)
  }
  terminate(){this.stopped++}
  send(reply:ObservationReply){this.dispatchEvent(new MessageEvent('message',{data:reply}))}
  async process(){this.send(await processObservation(this.request!))}
}
const original=Object.getOwnPropertyDescriptor(globalThis,'Worker')
test.beforeEach(()=>{
  mode='manual'
  workers.length=0
  Object.defineProperty(globalThis,'Worker',{value:LocalWorker,configurable:true})
})
test.afterEach(()=>{
  if(original)Object.defineProperty(globalThis,'Worker',original)
  else Reflect.deleteProperty(globalThis,'Worker')
})
function released(worker:LocalWorker,signal:AbortSignal){
  assert.equal(worker.stopped,1)
  for(const name of ['message','messageerror','error'])assert.equal(getEventListeners(worker,name).length,0)
  assert.equal(getEventListeners(signal,'abort').length,0)
}

test('单份预览不发送文件名，完成后释放 Worker，导出只返回文本',async()=>{
  const {signal}=new AbortController()
  const pending=prepareImport(file('\uFEFF'+text,'private.RELAYIO'),signal)
  await tick()
  assert.equal(workers.length,1)
  const worker=workers[0]
  assert.equal(worker.request?.kind,'import')
  assert.ok(worker.request?.kind==='import'&&worker.request.bytes instanceof ArrayBuffer)
  assert.deepEqual(Object.keys(worker.request).sort(),['bytes','kind'])
  await worker.process()
  const result=await pending
  assert.deepEqual(result,snapshot)
  released(worker,signal)
  const exported=prepareExport(result,signal)
  assert.equal(workers.length,2)
  assert.equal(workers[1].request?.kind,'export')
  await workers[1].process()
  assert.equal(await exported,text)
  released(workers[1],signal)
})

test('先检查大小、后缀、实时来源和取消状态，不启动 Worker 或读取越界文件',async()=>{
  const controller=new AbortController()
  const {signal}=controller
  let opened=false
  const large={size:sourceFileLimits.bytes+1,name:'private.relayio',slice(){opened=true}} as unknown as File
  await assert.rejects(prepareImport(large,signal),/12 MiB/)
  await assert.rejects(prepareImport(file(''),signal),/非空/)
  await assert.rejects(prepareImport(file(text,'ok.relayio.html'),signal),/\.relayio/)
  await assert.rejects(prepareExport({...snapshot,origin:'live'},signal),/实时/)
  controller.abort()
  await assert.rejects(prepareImport(file(),signal),{name:'AbortError'})
  await assert.rejects(prepareExport(snapshot,signal),{name:'AbortError'})
  assert.equal(opened,false)
  assert.equal(workers.length,0)
  assert.equal(getEventListeners(signal,'abort').length,0)
})

test('严格 UTF-8 和快照字段校验，错误结果同样立即终止 Worker',async()=>{
  const {signal}=new AbortController()
  const invalid=[file(new Uint8Array([0xc3,0x28])),file(text.replace('"kind"','"execute":true,"kind"'))]
  for(const [i,bad] of invalid.entries()){
    const pending=prepareImport(bad,signal)
    await tick()
    const worker=workers.at(-1)!
    await worker.process()
    await assert.rejects(pending,i===0?/UTF-8/:/快照/)
    released(worker,signal)
  }
})

test('导入导出在途取消立即释放资源，忽略迟到的成功、错误和重复取消',async()=>{
  for(const importing of [true,false]){
    const controller=new AbortController(),{signal}=controller
    const pending=importing?prepareImport(file(),signal):prepareExport(snapshot,signal)
    await tick()
    const worker=workers.at(-1)!
    assert.equal(getEventListeners(signal,'abort').length,1)
    controller.abort()
    released(worker,signal)
    await worker.process()
    worker.dispatchEvent(new Event('error'))
    controller.abort()
    await assert.rejects(pending,{name:'AbortError'})
    released(worker,signal)
  }
})

test('收到成功消息与调用方取结果之间取消也不得返回成功',async()=>{
  const controller=new AbortController(),{signal}=controller
  const pending=prepareExport(snapshot,signal)
  workers[0].send({kind:'export',text})
  controller.abort()
  await assert.rejects(pending,{name:'AbortError'})
  released(workers[0],signal)
})

test('发送或反序列化异常不会遗留监听、重试写入或返回成功',async()=>{
  const {signal}=new AbortController()
  mode='throw'
  await assert.rejects(prepareExport(snapshot,signal),/处理快照/)
  released(workers[0],signal)
  mode='manual'
  const pending=prepareImport(file(),signal)
  await tick()
  workers[1].dispatchEvent(new Event('messageerror'))
  await assert.rejects(pending,/处理快照/)
  released(workers[1],signal)
})

test('禁止创建 Worker 时回退，仍严格解码、验证字段并可取消',async()=>{
  mode='blocked'
  const controller=new AbortController(),{signal}=controller
  assert.deepEqual(await prepareImport(file(),signal),snapshot)
  assert.equal(await prepareExport(snapshot,signal),text)
  await assert.rejects(prepareImport(file(new Uint8Array([255])),signal),/UTF-8/)
  await assert.rejects(prepareImport(file(text.replace('"version":1','"version":2')),signal),/版本/)
  const pending=prepareExport(snapshot,signal)
  controller.abort()
  await assert.rejects(pending,{name:'AbortError'})
  assert.equal(getEventListeners(signal,'abort').length,0)
  assert.equal(workers.length,0)
})

test('异步策略错误时终止 Worker 并回退，旧消息不能覆盖回退结果',async()=>{
  const {signal}=new AbortController()
  const pending=prepareImport(file(),signal)
  await tick()
  const worker=workers[0]
  const failure=new Event('error',{cancelable:true})
  worker.dispatchEvent(failure)
  assert.ok(failure.defaultPrevented)
  assert.equal(worker.stopped,1)
  worker.send({kind:'error',message:'late'})
  assert.deepEqual(await pending,snapshot)
  released(worker,signal)
})

test('主页面异步读取中取消会立即拒绝，不等待或消费迟到的文件内容',async()=>{
  mode='blocked'
  const controller=new AbortController(),{signal}=controller
  const opened=Promise.withResolvers<void>()
  const bytes=Promise.withResolvers<ArrayBuffer>()
  const delayed={name:'test.relayio',size:1,slice:()=>({size:1,arrayBuffer(){
    opened.resolve()
    return bytes.promise
  }})} as unknown as File
  const pending=prepareImport(delayed,signal)
  await opened.promise
  controller.abort()
  await assert.rejects(pending,{name:'AbortError'})
  assert.equal(getEventListeners(signal,'abort').length,0)
  bytes.resolve(new ArrayBuffer(1))
})

test('离线文件读失败或截断时不发送任何 Worker 消息，也不会遗留取消事件',async()=>{
  const {signal}=new AbortController()
  for(const open of [()=>Promise.resolve(new ArrayBuffer(2)),()=>Promise.reject(new Error('local')),()=>{throw Error('read')}]) {
    const damaged={name:'test.relayio',size:3,slice:()=>({arrayBuffer:open})} as unknown as File
    await assert.rejects(prepareImport(damaged,signal),/读取.*快照|快照读取/)
    assert.equal(workers.length,0)
    assert.equal(getEventListeners(signal,'abort').length,0)
  }
  const result=await processObservation({kind:'import',bytes:new ArrayBuffer(0)})
  assert.equal(result.kind,'error')
})
