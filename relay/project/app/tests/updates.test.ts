import test from 'node:test'
import assert from 'node:assert/strict'
import {getEventListeners} from 'node:events'
import {setImmediate as tick} from 'node:timers/promises'
import {canCheckVersions,checkVersionsOnline,compareVersions,parseVersions,readVersionsFile,
  versionLimits,type RelayVersions,type VersionChannel} from '../src/updates.ts'

const valid:RelayVersions={format:'relay-versions',schema:1,web:'0.24.0',stable:'0.21.0'}
const json=JSON.stringify(valid)
const origin='https://richardxrz.github.io'
const root='/arm-controller/relay/'
const url=origin+'/arm-controller/relay-versions.json'
const originalLocation=Object.getOwnPropertyDescriptor(globalThis,'location')
const originalFetch=Object.getOwnPropertyDescriptor(globalThis,'fetch')
const encoder=new TextEncoder()
function page(site=origin,pathname=root){
  Object.defineProperty(globalThis,'location',{configurable:true,value:{origin:site,pathname}})
}
function restore(key:string,previous:PropertyDescriptor|undefined){
  if(previous)Object.defineProperty(globalThis,key,previous)
  else Reflect.deleteProperty(globalThis,key)
}
test.beforeEach(()=>{
  page()
  Object.defineProperty(globalThis,'fetch',{configurable:true,value:()=>assert.fail('测试不允许真实网络请求')})
})
test.afterEach(()=>{
  restore('location',originalLocation)
  restore('fetch',originalFetch)
})
const fake=(body:BodyInit=json):typeof fetch=>async()=>new Response(body)
const file=(body:BlobPart=json)=>new File([body],'private.json')
const timeout={name:'TimeoutError'},aborted={name:'AbortError'}
const checkClean=(s:AbortSignal)=>assert.equal(getEventListeners(s,'abort').length,0)

test('完整清单允许普通空白及字段调序，结果只有不可改写的四项',()=>{
  const reordered=' \n{ "stable" : "0.21.0", "web":"0.24.0",\t"schema" : 1,\r\n"format":"relay-versions"}\n'
  const parsed=parseVersions(reordered)
  assert.deepEqual(parsed,valid)
  assert.ok(Object.isFrozen(parsed))
  assert.deepEqual(Object.keys(parsed),['format','schema','web','stable'])
  const status=(channel:VersionChannel)=>compareVersions(parsed[channel],'0.23.0')
  assert.equal(status('web'),1)
  assert.equal(status('stable'),-1)
  assert.equal(compareVersions('0.9.99','0.10.0'),-1)
  assert.equal(compareVersions('10.0.0','9.999999.999999'),1)
  assert.equal(compareVersions('0.24.11','0.24.2'),1)
  assert.equal(compareVersions('999999.999999.999999','999999.999999.999999'),0)
  assert.equal(compareVersions('0.0.0','0.0.0'),0)
})

test('三段数字拒绝冗余零、符号、前后缀、异常字符、过长字段及类型混用',()=>{
  for(const v of ['','1','1.2','1.2.3.4','.1.2','1..2','01.2.3','1.02.3','1.2.00','1.2.000001',
    '1.2.1000000','1000000.0.0','v1.2.3','1.2.3-beta','1.2.3+build','1.2.3 ','1.2.3\n',
    ' 1.2.3','１.２.３','-1.2.3','+1.2.3','1e2.0.0','1.2.\u202e3','1.2.3\0','1.2.3/url']){
    assert.throws(()=>compareVersions(v,'0.0.0'))
    assert.throws(()=>compareVersions('0.0.0',v))
    assert.throws(()=>parseVersions(JSON.stringify({...valid,web:v})))
    assert.throws(()=>parseVersions(JSON.stringify({...valid,stable:v})))
  }
  for(const v of [null,false,42,{},['0.24.0']])assert.throws(()=>parseVersions(JSON.stringify({...valid,web:v})))
})

test('严格版本 1 格式，拒绝额外字段、链接、原型属性、重复键、转义和特殊字符',()=>{
  for(const bad of ['','null','{}','[]',json.slice(1),json+'{}',json+'/*...*/','\uFEFF'+json,json+'\u00a0',
    json.replace('relay-versions','relay-version'),json.replace('schema','other'),
    json.replace('"schema":1','"schema":1.0'),json.replace('"schema":1','"schema":"1"'),
    json.replace('"schema":1','"schema":1.00000000000000001'),json.replace('"schema":1','"schema":2'),
    json.replace('"web"','"web":"1.0.0","web"'),json.replace('"stable"','"web"'),
    json.replace('"web"','"w\\u0065b"'),json.replace('0.24.0','0.\\u00324.0'),
    json.replace('"web"','"w\\u0065b":"1.0.0","web"'),
    json.replace('"web"','"__proto__":{},"web"'),json.replace('"web"','"url":"other","web"'),
    JSON.stringify({...valid,link:'https://example.invalid/download'}),
    JSON.stringify({...valid,stable:'https://example.invalid/download'})])
    assert.throws(()=>parseVersions(bad),error=>error instanceof Error&&!error.message.includes('example.invalid'))
})

test('本地文件只读内容，先检查实际大小和严格 UTF-8，精确到第 1024 字节',async()=>{
  const exact=json.padEnd(versionLimits.bytes,' ')
  const {signal}=new AbortController()
  assert.deepEqual(await readVersionsFile(file(exact),signal),valid)
  assert.deepEqual(await readVersionsFile(new File([json],'任意本地文件')),valid)
  assert.throws(()=>parseVersions(exact+' '),/1 KiB/)
  await assert.rejects(readVersionsFile(file('')))
  await assert.rejects(readVersionsFile(file(exact+' ')),/1 KiB/)
  await assert.rejects(readVersionsFile(file(new Uint8Array([0xc3,0x28]))),/UTF-8/)
  await assert.rejects(readVersionsFile(file('\uFEFF'+json)))
  let reads=0
  const huge={size:versionLimits.bytes+1,stream(){reads++}} as unknown as File
  await assert.rejects(readVersionsFile(huge),/1 KiB/)
  assert.equal(reads,0)
  const short={size:json.length+1,stream:()=>file().stream()} as File
  await assert.rejects(readVersionsFile(short))
  checkClean(signal)
})

test('只有指定网页路径可请求，来源相似、非 HTTPS、本地文件和越界路径均不触发 fetch',async()=>{
  let calls=0
  const forbidden:typeof fetch=async()=>{calls++;return new Response(json)}
  for(const site of ['null','file://','http://richardxrz.github.io','https://richardxrz.github.io.example.invalid',
    'https://other.github.io','https://richardxrz.github.io:8443','http://localhost:5173']){
    page(site)
    assert.equal(canCheckVersions(),false)
    await assert.rejects(checkVersionsOnline(undefined,forbidden),/官网/)
  }
  for(const path of ['/','/arm-controller/','/arm-controller/relay','/arm-controller/relay-extra/',
    root+'../outside',root+'%2e%2e/other',root+'nested/..',root+'\\x',root+'/other',root+'%2F']){
    page(origin,path)
    assert.equal(canCheckVersions(),false)
    await assert.rejects(checkVersionsOnline(undefined,forbidden),/官网/)
  }
  Reflect.deleteProperty(globalThis,'location')
  assert.equal(canCheckVersions(),false)
  await assert.rejects(checkVersionsOnline(undefined,forbidden),/官网/)
  assert.deepEqual(await readVersionsFile(file()),valid)
  assert.equal(calls,0)
})

test('每次主动检查只请求固定 URL，不附加请求参数、凭据、来源或跳转',async()=>{
  const {signal}=new AbortController()
  let calls=0
  const fetcher:typeof fetch=async(input,init)=>{
    calls++
    assert.equal(input,url)
    assert.deepEqual(init,{method:'GET',mode:'same-origin',credentials:'omit',redirect:'error',
      cache:'no-store',referrer:'',referrerPolicy:'no-referrer',signal:init?.signal})
    assert.ok(init?.signal instanceof AbortSignal)
    const response=new Response(json,{headers:{'Content-Type':'application/json','Content-Length':String(json.length)}})
    return Object.defineProperties(response,{url:{value:url},type:{value:'basic'}})
  }
  for(const suffix of ['','index.html','preview/','x/v2.html']){
    page(origin,root+suffix)
    assert.ok(canCheckVersions())
    assert.deepEqual(await checkVersionsOnline(signal,fetcher),valid)
    checkClean(signal)
  }
  assert.equal(calls,4)
})

test('响应跳转、异常状态和地址偏移一律失败，不采用导入内容中的链接',async()=>{
  for(const bad of [
    new Response(null,{status:204}),new Response(json,{status:302,headers:{location:'https://example.invalid'}}),
    new Response(json,{status:404}),Object.defineProperty(new Response(json),'redirected',{value:true}),
    Object.defineProperty(new Response(json),'url',{value:url+'?other'}),
    Object.defineProperty(new Response(json),'type',{value:'opaqueredirect'}),
    new Response(JSON.stringify({...valid,download:'https://example.invalid'})),
    new Response(new Uint8Array([255,254,253]))
  ]){
    let calls=0
    await assert.rejects(checkVersionsOnline(undefined,async()=>{calls++;return bad}))
    assert.equal(calls,1)
  }
  await assert.rejects(checkVersionsOnline(undefined,async()=>{throw Error('private-address')}),
    error=>error instanceof Error&&!error.message.includes('private-address'))
})

test('声明大小和逐块实际字节均有上限，超限立即取消后续读取',async()=>{
  for(const header of [undefined,'1','1025','0','bad']){
    let cancelled=0
    const stream=new ReadableStream<Uint8Array>({
      start(c){c.enqueue(encoder.encode(json));c.enqueue(new Uint8Array(1025-json.length))},
      cancel(){cancelled++}
    })
    await assert.rejects(checkVersionsOnline(undefined,async()=>new Response(stream,
      {headers:header===undefined?{}:{'Content-Length':header}})))
    assert.equal(cancelled,1)
    assert.equal(stream.locked,false)
  }
  const chunks=new ReadableStream<Uint8Array>({start(c){
    for(const char of json.padEnd(versionLimits.bytes,' '))c.enqueue(encoder.encode(char))
    c.close()
  }})
  assert.deepEqual(await checkVersionsOnline(undefined,fake(chunks)),valid)
  assert.equal(chunks.locked,false)
})

test('预先取消不会发请求，底层忽略取消时立即拒绝并丢弃迟到的响应',async()=>{
  const ac=new AbortController(),response=Promise.withResolvers<Response>()
  let calls=0,cancelled=0,inner:AbortSignal|undefined
  const delayed:typeof fetch=async(_,init)=>{calls++;inner=init?.signal??undefined;return response.promise}
  const pending=checkVersionsOnline(ac.signal,delayed)
  ac.abort()
  await assert.rejects(pending,aborted)
  assert.equal(inner?.aborted,true)
  checkClean(ac.signal)
  response.resolve(new Response(new ReadableStream({cancel(){cancelled++}})))
  await tick()
  assert.equal(cancelled,1)
  await assert.rejects(checkVersionsOnline(ac.signal,delayed),aborted)
  await assert.rejects(readVersionsFile(file(),ac.signal),aborted)
  assert.equal(calls,1)
})

test('在线或本地读取半途取消会释放流和外部监听',async()=>{
  for(const online of [true,false]){
    let cancelled=0
    const ac=new AbortController()
    const stream=new ReadableStream<Uint8Array>({
      start(c){c.enqueue(encoder.encode('{'))},cancel(){cancelled++}
    })
    const pending=online?checkVersionsOnline(ac.signal,fake(stream)):
      readVersionsFile({size:json.length,stream:()=>stream} as File,ac.signal)
    await tick()
    assert.equal(stream.locked,true)
    ac.abort()
    await assert.rejects(pending,aborted)
    await tick()
    assert.equal(stream.locked,false)
    assert.equal(cancelled,1)
    checkClean(ac.signal)
  }
})

test('超时覆盖响应头与整个慢速响应体，成功后移除计时器',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const {signal}=new AbortController()
  let inner:AbortSignal|undefined
  const hanging=checkVersionsOnline(signal,async(_,init)=>{
    inner=init?.signal??undefined
    return new Promise<Response>(()=>{})
  })
  t.mock.timers.tick(versionLimits.timeoutMs-1)
  assert.equal(inner?.aborted,false)
  t.mock.timers.tick(1)
  await assert.rejects(hanging,timeout)
  assert.equal(inner?.aborted,true)
  checkClean(signal)
  let cancelled=0
  const stream=new ReadableStream<Uint8Array>({cancel(){cancelled++}})
  const delayed=Promise.withResolvers<Response>()
  const slow=checkVersionsOnline(signal,async()=>delayed.promise)
  t.mock.timers.tick(5500)
  delayed.resolve(new Response(stream))
  await tick()
  assert.equal(stream.locked,true)
  t.mock.timers.tick(500)
  await assert.rejects(slow,timeout)
  await tick()
  assert.equal(cancelled,1)
  assert.equal(stream.locked,false)
  checkClean(signal)
  assert.deepEqual(await checkVersionsOnline(signal,async(_,init)=>{
    inner=init?.signal??undefined
    return new Response(json)
  }),valid)
  t.mock.timers.tick(versionLimits.timeoutMs*2)
  assert.equal(inner?.aborted,false)
  checkClean(signal)
})
