import {test} from 'node:test'
import assert from 'node:assert/strict'
import {observePort,listNative,describePortError,type NativePorts,type BrowserPort} from '../src/controller/ports.ts'
const quiet={begin(){},consume(){assert.fail('不应读取任何数据')}}
const pending=()=>new Promise<void>(r=>setTimeout(r,5))
function web(data?:Uint8Array){
  const events:string[]=[]
  const input=new ReadableStream<Uint8Array>({start(c){if(data)c.enqueue(data)},cancel(){events.push('cancel')}})
  const port:BrowserPort={async open(opts){
    assert.deepEqual(opts,{baudRate:115200,dataBits:8,stopBits:1,parity:'none',flowControl:'none',bufferSize:65536})
    events.push('open')
  },async close(){assert.equal(input.locked,false);events.push('close')},get readable(){events.push('read');return input}}
  return {events,port}
}
function native(){
  const events:string[]=[]
  let active=''
  const bridge:NativePorts={
    listPorts(done){events.push('list');done({supported:true,ports:[{key:'a',name:'test'}]})},
    openAt(key,baud,session,done){assert.equal(key,'a');assert.equal(baud,9600);events.push('open');active=session;done({ok:true})},
    readPacket(session,done){assert.equal(active,session);events.push('receive');done({ok:true,data:'AQID'})},
    closeSession(session){assert.equal(session,active);events.push('stop')}
  }
  return {events,bridge}
}
test('取消等待时取消读取、释放锁并关闭，浏览器没有写接口',async()=>{
  const {events,port}=web()
  const job=new AbortController()
  const receive=observePort({type:'web',port},115200,quiet,job.signal)
  await pending()
  job.abort()
  await receive
  assert.deepEqual(events,['open','read','cancel','close'])
})
test('浏览器尚未完成打开就切走，迟到的结果只用于释放',async()=>{
  const {events,port}=web()
  const job=new AbortController()
  const reading=observePort({type:'web',port},115200,quiet,job.signal)
  job.abort()
  await reading
  assert.deepEqual(events,['open','close'])
})
test('无法开始时不干涉可能属于其他会话的资源',async()=>{
  const {events,port}=web()
  const job=new AbortController()
  await assert.rejects(()=>observePort({type:'web',port},700,quiet,job.signal),/波特率/)
  port.open=async()=>{throw new DOMException('in use','InvalidStateError')}
  await assert.rejects(()=>observePort({type:'web',port},115200,quiet,job.signal),/in use/)
  job.abort()
  await observePort({type:'web',port},115200,quiet,job.signal)
  assert.deepEqual(events,[])
})
test('浏览器端解析失败也能释放，超长包不截断继续',async()=>{
  for(const chunk of [new Uint8Array(65537),new Uint8Array([1,2])]){
    const {events,port}=web(chunk)
    await assert.rejects(()=>observePort({type:'web',port},115200,{begin(){},consume(){throw Error('解析错误')}},new AbortController().signal),chunk.length>65536?/64 KiB/:/解析错误/)
    assert.deepEqual(events,['open','read','cancel','close'])
  }
})
test('先请求端口列表才能选择，列出时不打开，Qt 返回的内容按会话关闭',async()=>{
  const {bridge,events}=native()
  const job=new AbortController()
  assert.deepEqual(events,[])
  assert.deepEqual(await listNative(bridge,job.signal),[{key:'a',name:'test'}])
  assert.deepEqual(events,['list'])
  await observePort({type:'native',bridge,key:'a'},9600,{begin(){events.push('ready')},consume(data){assert.deepEqual([...data],[1,2,3]);job.abort()}},job.signal)
  assert.deepEqual(events,['list','open','ready','receive','stop'])
})
test('原生轮询停用后到达的旧数据不会进入回调',async()=>{
  const {bridge,events}=native()
  const job=new AbortController()
  let answer:Parameters<NativePorts['readPacket']>[1]|null=null
  bridge.readPacket=(_,done)=>{answer=done}
  const reading=observePort({type:'native',bridge,key:'a'},9600,quiet,job.signal)
  await pending()
  assert.ok(answer)
  job.abort();await reading
  ;(answer as Parameters<NativePorts['readPacket']>[1])({ok:true,data:'AQID'})
  assert.deepEqual(events,['open','stop'])
})
test('原生设备异常、无模块及非法数据均显式报错',async()=>{
  const {bridge,events}=native()
  const job=new AbortController()
  bridge.listPorts=done=>done({supported:false,ports:[]})
  await assert.rejects(()=>listNative(bridge,job.signal),/串口模块/)
  for(const payload of [{ok:false,error:'已断开'},{ok:true,data:'AAAA'.repeat(5462)},{ok:true,data:'???'}]){
    bridge.readPacket=(_,done)=>done(payload)
    await assert.rejects(()=>observePort({type:'native',bridge,key:'a'},9600,quiet,job.signal))
  }
  assert.equal(events.filter(x=>x==='stop').length,3)
  assert.match(describePortError(new DOMException('x','NotFoundError')),/未选择/)
})
