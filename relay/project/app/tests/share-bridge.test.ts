import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'

const sample='{"label":"合成 𠮷"}\n'
type Reply=(result:unknown)=>void
type Save=(text:string,reply:Reply)=>void
const noop=()=>{}
let id=0

function mockGlobal(t:TestContext,key:string,value:unknown){
  const old=Object.getOwnPropertyDescriptor(globalThis,key)
  Object.defineProperty(globalThis,key,{value,configurable:true})
  t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else Reflect.deleteProperty(globalThis,key)})
}

async function load(t:TestContext,host:object,doc:object){
  mockGlobal(t,'window',host)
  mockGlobal(t,'document',doc)
  return await import('../src/bridge.ts?share-test-'+(++id)) as typeof import('../src/bridge.ts')
}

async function desktop(t:TestContext,save?:Save){
  const ordinary:string[]=[],notices:[string,boolean?][]=[]
  let notify:(msg:string)=>void=noop
  const relay={
    stream:{connect:noop},saved:{connect(cb:typeof notify){notify=cb}},begin:noop,
    saveSharedProject:save,
    saveProject(text:string){ordinary.push(text);notify('项目已导出')}
  }
  const host={
    location:{protocol:'qrc:'},qt:{webChannelTransport:{}},
    QWebChannel:class {
      constructor(_transport:unknown,connect:(channel:object)=>void){connect({objects:{relay}})}
    }
  }
  const bridge=await load(t,host,{
    createElement(tag:string){assert.equal(tag,'script');return {}},
    head:{appendChild(script:{onload:()=>void}){script.onload()}}
  })
  const start=()=>bridge.startBridge(()=>false,noop,(msg,error)=>notices.push([msg,error]),noop,noop,noop,
    {recording:()=>false,paused:noop,resumed:noop})
  return {bridge,relay,start,notices,ordinary}
}

test('分享与普通项目导出互不代发通知，保留原文',async t=>{
  const input:string[]=[]
  const {bridge,start,notices,ordinary}=await desktop(t,(text,reply)=>{
    input.push(text)
    reply({status:input.length===1?'cancelled':'saved'})
  })
  start()
  assert.equal(await bridge.saveSharedProject(sample),'cancelled')
  assert.equal(await bridge.saveSharedProject(sample),'saved')
  assert.deepEqual(input,[sample,sample])
  assert.deepEqual(notices,[])
  assert.deepEqual(ordinary,[])
  bridge.saveProject('ordinary')
  assert.deepEqual(ordinary,['ordinary'])
  assert.deepEqual(notices,[['项目已导出',false]])
})

test('慢速选择保持等待，已完成的旧回调不能影响下一次请求',async t=>{
  const callbacks:Reply[]=[]
  const {bridge,start,notices}=await desktop(t,(_text,reply)=>callbacks.push(reply))
  start()
  t.mock.timers.enable({apis:['setTimeout']})
  const first=bridge.saveSharedProject(sample)
  t.mock.timers.tick(120_000)
  await assert.rejects(bridge.saveSharedProject(sample),/另一个保存窗口/)
  assert.equal(callbacks.length,1)
  callbacks[0]({status:'cancelled'})
  assert.equal(await first,'cancelled')
  const second=bridge.saveSharedProject(sample)
  callbacks[0]({status:'error',code:'suffix'})
  await assert.rejects(bridge.saveSharedProject(sample),/另一个保存窗口/)
  callbacks[1]({status:'saved'})
  assert.equal(await second,'saved')
  assert.deepEqual(notices,[])
})

test('桌面初始化前和缺少新槽时拒绝，不能调用普通项目接口',async t=>{
  const {bridge,start,notices,ordinary}=await desktop(t)
  await assert.rejects(bridge.saveSharedProject(sample),/桌面端未就绪/)
  start()
  await assert.rejects(bridge.saveSharedProject(sample),/桌面端未就绪/)
  assert.deepEqual(notices,[])
  assert.deepEqual(ordinary,[])
})

test('qrc 页面缺少传输对象时不回退网页下载',async t=>{
  let attempts=0
  const bridge=await load(t,{location:{protocol:'qrc:'}},{createElement(){attempts++}})
  await assert.rejects(bridge.saveSharedProject(sample),/桌面端未就绪/)
  assert.equal(attempts,0)
})

test('桥接异常、非标准结果和原生错误均只显示固定文案，失败后允许重试',async t=>{
  const {bridge,relay,start,notices}=await desktop(t)
  start()
  const failed={message:'未能保存分享副本，请检查保存位置后重试。'}
  const hidden='synthetic-private-name'
  const fail=()=>{throw Error(hidden)}
  const reject=()=>assert.rejects(bridge.saveSharedProject(sample),failed)
  for(const value of [
    undefined,null,true,'saved',[],{status:'requested'},{status:'saved',path:hidden},
    {status:'error',code:hidden},{status:'error',code:'constructor'},Object.create({status:'saved'}),
    Object.defineProperty({},'status',{get:fail})
  ]){
    relay.saveSharedProject=(_text,reply)=>reply(value)
    await reject()
  }
  relay.saveSharedProject=fail
  await reject()
  Object.defineProperty(relay,'saveSharedProject',{get:fail,configurable:true})
  await reject()
  Object.defineProperty(relay,'saveSharedProject',{value:undefined,writable:true})
  for(const [code,message] of Object.entries({
    busy:'另一个保存窗口尚未关闭，请稍后重试。',size:'分享副本超过 32 MiB。',
    suffix:'请使用 .relay 扩展名保存分享副本。',invalid:'分享副本的格式或编码无效。',write:failed.message
  })){
    relay.saveSharedProject=(_text,reply)=>reply({status:'error',code})
    await assert.rejects(bridge.saveSharedProject(sample),{message})
  }
  relay.saveSharedProject=(_text,reply)=>reply({status:'saved'})
  assert.equal(await bridge.saveSharedProject(sample),'saved')
  assert.deepEqual(notices,[])
})

test('空内容、孤立代理码和按 UTF-8 计算超限的副本不会发往桌面',async t=>{
  let calls=0
  const {bridge,start}=await desktop(t,(_text,reply)=>{calls++;reply({status:'saved'})})
  start()
  for(const text of ['','\ud800','x\udfff']){
    await assert.rejects(bridge.saveSharedProject(text),/格式或编码无效/)
  }
  const limit=32*1024*1024
  await assert.rejects(bridge.saveSharedProject('x'.repeat(limit+1)),/超过 32 MiB/)
  const chinese='温'.repeat(Math.floor(limit/3))
  await assert.rejects(bridge.saveSharedProject(chinese+'温'),/超过 32 MiB/)
  assert.equal(calls,0)
  assert.equal(await bridge.saveSharedProject(chinese+'x'.repeat(limit%3)),'saved')
  assert.equal(calls,1)
})

async function web(t:TestContext,fail=false){
  const objects=new Map<string,Blob>(),names:string[]=[]
  let attached=0
  t.mock.timers.enable({apis:['setTimeout']})
  t.mock.method(URL,'createObjectURL',(blob:Blob)=>{
    const url='blob:synthetic-'+objects.size
    objects.set(url,blob)
    return url
  })
  t.mock.method(URL,'revokeObjectURL',(url:string)=>{objects.delete(url)})
  const bridge=await load(t,{location:{protocol:'file:'}},{
    createElement(tag:string){
      assert.equal(tag,'a')
      return {
        href:'',download:'',
        click(){
          assert.equal(attached,1)
          assert.ok(objects.has(this.href))
          if(fail)throw Error('synthetic-private-name')
          names.push(this.download)
        },
        remove(){attached--}
      }
    },
    body:{appendChild(){attached++}}
  })
  return {bridge,objects,names,attached:()=>attached}
}

test('网页只确认请求下载，分享和普通工程文件名各自独立，随后释放链接',async t=>{
  const {bridge,objects,names,attached}=await web(t)
  assert.equal(await bridge.saveSharedProject(sample),'requested')
  bridge.saveProject('ordinary')
  assert.equal(attached(),0)
  assert.equal(names.length,2)
  assert.match(names[0],/^Relay-Share-[0-9TZ-]+\.relay$/)
  assert.match(names[1],/^Relay-Project-[0-9TZ-]+\.relay$/)
  const blobs=[...objects.values()]
  assert.equal(blobs[0].type,'application/json')
  assert.deepEqual(await Promise.all(blobs.map(blob=>blob.text())),[sample,'ordinary'])
  t.mock.timers.tick(5000)
  assert.equal(objects.size,0)
})

test('下载点击抛错时移除临时节点，立即释放 URL 并拒绝返回成功',async t=>{
  const {bridge,objects,names,attached}=await web(t,true)
  await assert.rejects(bridge.saveSharedProject(sample),{message:'无法请求下载分享副本。'})
  assert.equal(attached(),0)
  assert.equal(objects.size,0)
  assert.deepEqual(names,[])
})
