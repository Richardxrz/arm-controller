import test from 'node:test'
import assert from 'node:assert/strict'
import {getEventListeners} from 'node:events'
import {clipClock,clipError,clipSize,inspectLocalClip} from '../src/media/clip.ts'

// 小型的容器头由字段合成，仅检验初筛。没有编码帧或用户素材。
type Part=number|string|Uint8Array
function bytes(...parts:Part[]){
  const out:number[]=[]
  for(const part of parts){
    if(typeof part==='number')out.push(part)
    else if(typeof part==='string')for(const ch of part)out.push(ch.charCodeAt(0))
    else out.push(...part)
  }
  return Uint8Array.from(out)
}
const word=(n:number)=>bytes(n>>>24,n>>>16,n>>>8,n)
const atom=(name:string,payload=bytes())=>bytes(word(payload.length+8),name,payload)
const extended=(name:string,payload=bytes())=>bytes(word(1),name,word(0),word(payload.length+16),payload)
const brand=bytes('isom',word(0x200),'isomiso6iso2avc1mp41')
const ftyp=atom('ftyp',brand)
const media=atom('mdat',bytes(0,1,2,3))
const mp4=bytes(ftyp,media)
const ebml=bytes(0x1a,0x45,0xdf,0xa3)
const segment=bytes(0x18,0x53,0x80,0x67)
const doc=bytes(0x42,0x82,0x84,'webm')
const info=bytes(0x15,0x49,0xa9,0x66,0x80)
const head=(fields=doc)=>bytes(ebml,0x80+fields.length,fields)
const webm=bytes(head(),segment,0x80+info.length,info)
const file=(name:string,data:BlobPart,type='application/octet-stream')=>new File([data],name,{type})
const inspect=(value:File)=>inspectLocalClip(value,new AbortController().signal)
const fail=(value:File,pattern:RegExp)=>assert.rejects(inspect(value),(e:unknown)=>{
  assert.ok(e instanceof Error)
  assert.match(e.message,pattern)
  assert.equal(clipError(e),e.message)
  assert.doesNotMatch(e.message,/secret|fixture|\.invalid/i)
  return true
})

test('本地文件只交付强制容器类型的 Blob，保留字节，不保留源文件名及系统 MIME',async()=>{
  for(const [name,data,extension] of [
    ['示例.a.WeBm',webm,'webm'],['示例.MP4',mp4,'mp4']
  ] as const){
    const source=file(name,data,'text/plain')
    const clip=await inspect(source)
    assert.equal(clip.origin,'file')
    assert.equal(clip.elapsedMs,null)
    assert.equal(clip.extension,extension)
    assert.equal(clip.blob.type,'video/'+extension)
    assert.ok(clip.blob instanceof Blob&&!(clip.blob instanceof File))
    assert.ok(!('name' in clip.blob)&&!('lastModified' in clip.blob)&&!('webkitRelativePath' in clip.blob))
    assert.ok(Object.isFrozen(clip))
    assert.deepEqual(new Uint8Array(await clip.blob.arrayBuffer()),data)
    assert.equal(source.type,'text/plain')
  }
})

test('WebM 要求唯一的 DocType 和 Segment，兼容多字节长度和未声明段长',async()=>{
  const fields=bytes(0x42,0x86,0x81,1,doc,0x42,0x85,0x81,2)
  for(const size of [bytes(0xff),bytes(1,255,255,255,255,255,255,255),bytes(0x40,info.length)]){
    const data=bytes(ebml,0x40,fields.length,fields,segment,size,info)
    assert.equal((await inspect(file('sample.webm',data))).extension,'webm')
  }
  for(const data of [
    bytes(ebml,0,doc,segment,0xff,info),
    bytes(ebml,0xff,doc,segment,0xff,info),
    bytes(head(bytes(0x42,0x82,0x88,'matroska')),segment,0xff,info),
    bytes(head(bytes(0x42,0x81,0x84,'webm')),segment,0xff,info),
    bytes(head(bytes(0x42,0x82,0xff,'webm')),segment,0xff,info),
    bytes(head(bytes(doc,doc)),segment,0xff,info),
    bytes(head(bytes(doc,0,0)),segment,0xff,info),
    bytes(head(),word(0x18538068),0xff,info),
    bytes(head(),segment,0x80,info),bytes(head(),segment,0xfe,info),
    bytes(head(),segment,0xff),bytes(head(),segment,0x01,255,255,255,255,255,255,254,info),
    bytes(head(),segment,0,info)
  ])await fail(file('fixture.webm',data),/头部/)
})

test('MP4 兼容扩展长度、普通元数据及延伸至末尾的媒体块，拒绝图片和音频变体',async()=>{
  for(const data of [
    bytes(extended('ftyp',brand),extended('moov',bytes('meta'))),
    bytes(atom('ftyp',bytes('mp42',word(0))),atom('free'),atom('moof',bytes('meta'))),
    bytes(ftyp,atom('skip'),word(0),'mdat',0,1)
  ])assert.equal((await inspect(file('sample.mp4',data))).extension,'mp4')
  for(const data of [
    bytes(word(4),'ftyp',brand,media),bytes(word(0),'ftyp',brand,media),
    bytes(word(1),'ftyp',word(1),word(0),brand,media),
    bytes(atom('ftyp',bytes('isom')),media),
    bytes(atom('ftyp',bytes('isom',word(0),'!')),media),
    bytes(ftyp,atom('free')),bytes(ftyp,atom('mdat')),
    bytes(ftyp,word(2),'mdat',0),bytes(ftyp,word(999),'moov',1),
    bytes(ftyp,word(1),'moof',0),bytes(ftyp,atom('text',bytes('#EXTM3U'))),
    ...['avif','heic','mif1','M4A ','qt  ','xxxx'].map(tag=>
      bytes(atom('ftyp',bytes(tag,word(0),'isom')),media))
  ])await fail(file('fixture.mp4',data),/头部/)
})

test('声明了长度的容器从任意位置截断都拒绝，扩展名和实际头部必须相符',async()=>{
  for(const [name,data] of [['fixture.webm',webm],['fixture.mp4',mp4]] as const){
    for(let i=0;i<data.length;i++)await fail(file(name,data.slice(0,i)),/头部|非空/)
  }
  await fail(file('fixture.mp4',webm,'video/mp4'),/扩展名/)
  await fail(file('fixture.webm',mp4,'video/webm'),/扩展名/)
})

test('不接受 URL、路径、普通 Blob 或播放列表，伪造名称与 MIME 不能绕过头部验证',async()=>{
  for(const name of ['https://example.invalid/fixture.mp4','blob:fixture.mp4','a\\fixture.mp4',
    'fixture.m3u8','fixture.mpd','fixture.webm.txt','fixture.mp4 ','fixture.mp4\n','.mp4'])
    await fail(file(name,mp4),/本地短片/)
  for(const item of ['https://example.invalid/fixture.mp4','data:video/mp4;base64,AAAA',
    new Blob([mp4],{type:'video/mp4'}),{name:'fixture.mp4',size:64},null])
    await fail(item as unknown as File,/本机/)
  for(const playlist of ['#EXTM3U\n#EXTINF:0,fixture','\ufeff#EXTM3U\n#EXT-X-STREAM-INF',
    '<?xml version="1.0"?><MPD></MPD>','[playlist]\nNumberOfEntries=1','<html>fixture</html>']){
    for(const ext of ['webm','mp4'])await fail(file('fixture.'+ext,playlist,'video/'+ext),/播放列表/)
  }
})

test('上限含 32 MiB，只读取最前 4096 字节。多一字节、空文件和假大小均不读头部',async t=>{
  const mib=new Blob([new Uint8Array(1024*1024)])
  const exact=file('fixture.webm',new Blob([webm,...Array(31).fill(mib),mib.slice(webm.length)]))
  assert.equal(exact.size,32*1024*1024)
  const reads:number[]=[]
  const read=Blob.prototype.arrayBuffer
  t.mock.method(Blob.prototype,'arrayBuffer',function(this:Blob){reads.push(this.size);return read.call(this)})
  assert.equal((await inspect(exact)).blob.size,exact.size)
  await fail(file('fixture.webm',new Blob([exact,'!'])),/32 MiB/)
  await fail(file('fixture.mp4',''),/非空/)
  const spoof=file('fixture.webm',webm)
  Object.defineProperty(spoof,'size',{value:1})
  await fail(spoof,/无法打开/)
  assert.deepEqual(reads,[4096])
})

function isCancelled(e:unknown){
  assert.ok(e instanceof DOMException)
  assert.equal(e.name,'AbortError')
  assert.equal(e.message,clipError(e))
  assert.match(e.message,/已取消/)
  assert.doesNotMatch(e.message,/secret|fixture/)
  return true
}

test('开始前取消不读文件，手动取消不等待头部读完，迟到的成功和失败都被忽略',async t=>{
  let finish!:(b:ArrayBuffer)=>void,failRead!:(reason:unknown)=>void
  const read=t.mock.method(Blob.prototype,'arrayBuffer',()=>new Promise<ArrayBuffer>((yes,no)=>{
    finish=yes;failRead=no
  }))
  const source=file('fixture.mp4',mp4)
  const early=new AbortController()
  early.abort('secret')
  await assert.rejects(inspectLocalClip(source,early.signal),isCancelled)
  assert.equal(read.mock.callCount(),0)
  for(const ok of [true,false]){
    const controller=new AbortController()
    const pending=inspectLocalClip(source,controller.signal)
    assert.equal(getEventListeners(controller.signal,'abort').length,1)
    controller.abort(new Error('secret'))
    await assert.rejects(pending,isCancelled)
    assert.equal(getEventListeners(controller.signal,'abort').length,0)
    if(ok)finish(mp4.slice().buffer)
    else failRead(Error('late secret'))
    await Promise.resolve()
    await assert.rejects(pending,isCancelled)
  }
  assert.equal(read.mock.callCount(),2)
})

test('头部读取完成与最终交付之间取消，仍用 AbortError 结束',async t=>{
  for(const ok of [true,false]){
    const controller=new AbortController()
    const read=t.mock.method(Blob.prototype,'arrayBuffer',()=>ok?Promise.resolve(webm.slice().buffer):
      Promise.reject(Error('secret')))
    const pending=inspectLocalClip(file('fixture.webm',webm),controller.signal)
    queueMicrotask(()=>controller.abort('secret'))
    await assert.rejects(pending,isCancelled)
    assert.equal(getEventListeners(controller.signal,'abort').length,0)
    read.mock.restore()
  }
})

test('读取失败、同步异常和短读均不泄露文件名，成功与失败均撤去监听',async t=>{
  const source=file('fixture.mp4',mp4)
  const controller=new AbortController()
  for(const read of [
    ()=>{throw Error('secret/fixture.mp4')},
    ()=>Promise.reject(new DOMException('secret/fixture.mp4','NotReadableError')),
    ()=>Promise.resolve(new ArrayBuffer(1))
  ]){
    const mock=t.mock.method(Blob.prototype,'arrayBuffer',read)
    await assert.rejects(inspectLocalClip(source,controller.signal),(e:unknown)=>{
      assert.ok(e instanceof Error)
      assert.equal(e.message,clipError(e))
      assert.match(e.message,/读取短片头部失败/)
      assert.doesNotMatch(e.message,/secret|fixture/)
      return true
    })
    mock.mock.restore()
    assert.equal(getEventListeners(controller.signal,'abort').length,0)
  }
  await inspectLocalClip(source,controller.signal)
  assert.equal(getEventListeners(controller.signal,'abort').length,0)
})

test('仅认可模块创建的错误原文，不回显外部异常、篡改后的字段或代理对象',async()=>{
  const generic=clipError(null)
  assert.match(generic,/无法打开/)
  const hostile=new Proxy({},{
    has(){throw Error('secret')},
    get(){throw Error('secret')},
    getPrototypeOf(){throw Error('secret')}
  })
  for(const reason of [undefined,false,123,'secret',Error('secret'),{message:'secret'},
    new DOMException('secret','NotAllowedError'),hostile])assert.equal(clipError(reason),generic)
  assert.equal(clipError(new DOMException('secret','AbortError')),'已取消打开本地短片。')
  await fail(hostile as File,/本机/)
  await fail(Object.create(File.prototype) as File,/无法打开/)
  await assert.rejects(inspect(file('fixture.mp4',webm)),(e:unknown)=>{
    assert.ok(e instanceof Error)
    const detail=e.message
    assert.match(detail,/头部/)
    assert.equal(clipError(new Error(detail)),generic)
    e.message='secret'
    assert.equal(clipError(e),detail)
    return true
  })
})

test('时长向下取整，越过一小时再显示小时，未知时长不产生伪零值',()=>{
  for(const [n,value] of [[0,'00:00'],[9.9,'00:09'],[60,'01:00'],[3599.999,'59:59'],
    [3600,'1:00:00'],[3661.84,'1:01:01'],[360000,'100:00:00']] as const)
    assert.equal(clipClock(n),value)
  for(const n of [-1,-.1,NaN,Infinity,-Infinity,Number.MAX_VALUE])assert.equal(clipClock(n),'—')
})

test('容量按二进制单位显示，最多保留一位小数',()=>{
  for(const [n,value] of [[0,'0 B'],[1023,'1023 B'],[1024,'1 KiB'],[1536,'1.5 KiB'],
    [1024*1024-1,'1 MiB'],[1024*1024,'1 MiB'],[1.25*1024*1024,'1.3 MiB'],
    [32*1024*1024,'32 MiB']] as const)assert.equal(clipSize(n),value)
  for(const n of [-1,.1,Infinity,NaN,Number.MAX_VALUE])assert.equal(clipSize(n),'—')
})
