import test from 'node:test'
import assert from 'node:assert/strict'
import {ReceiveMeter} from '../src/controller/receive.ts'
import {observePort,type NativePorts} from '../src/controller/ports.ts'

const blank={elapsedMs:4,firstMs:null,idleMs:null,bytes:0,packets:0,buffered:0,highWater:0,limit:65536}
const first={...blank,elapsedMs:7,firstMs:7,idleMs:0,bytes:6,packets:1,buffered:5,highWater:11}

test('浏览器空读、空闲、关闭、迟到响应与新会话独立计量',()=>{
  let now=30
  const meter=new ReceiveMeter('web',()=>now)
  meter.note(0)
  now=43
  assert.equal(meter.read().idleMs,null)
  meter.note(1)
  now=48
  meter.note(12)
  now=60
  meter.note(0)
  const expected={clock:'browser',elapsedMs:30,bytes:13,packets:2,firstMs:13,idleMs:12,buffered:null,highWater:null,limit:null}
  assert.deepEqual(meter.read(),expected)
  now=59
  meter.finish()
  now=1500
  meter.note(52)
  assert.deepEqual(meter.read(),expected)
  assert.equal(new ReceiveMeter('web',()=>now).read().bytes,0)
})

test('Qt 计数只采用一致的本机会话，不混加 WebChannel 往返时间',()=>{
  const meter=new ReceiveMeter('native',()=>1000)
  meter.note(0,blank)
  assert.deepEqual(meter.read(),{clock:'native',...blank})
  meter.note(6,{...first,other:'不应出现在结果里'})
  assert.deepEqual(meter.read(),{clock:'native',...first})
  meter.note(0,{...first,elapsedMs:12,idleMs:5})
  meter.finish()
  assert.equal(meter.read().idleMs,5)
  assert.equal(meter.read().elapsedMs,12)
  assert.equal(meter.read().highWater,11)
})

test('缺失或回退的宿主计量只保留本页读数，无效元数据不能阻止读取',()=>{
  for(const invalid of [null,NaN,'a',false,{}, {...first,limit:0},{...first,buffered:12},{...first,bytes:7},
    {...first,firstMs:8},{...first,idleMs:1},{...first,packets:2},{...first,highWater:65537},
    {...first,elapsedMs:2,firstMs:1},{...first,elapsedMs:NaN}]){
    let now=1000
    const meter=new ReceiveMeter('native',()=>now)
    meter.note(0,blank)
    now=1015
    meter.note(6,invalid)
    now=1020
    meter.note(0,{...first,elapsedMs:10,idleMs:3})
    assert.deepEqual(meter.read(),{clock:'bridge',elapsedMs:20,bytes:6,packets:1,
      firstMs:15,idleMs:5,buffered:null,highWater:null,limit:null})
  }
})

test('Qt 模拟分两块传同一条记录，计量结束后拒绝迟到的数值',async()=>{
  let reads=0,closes=0
  const controller=new AbortController(),captures:ReceiveMeter[]=[]
  const bridge:NativePorts={
    listPorts(){assert.fail()},openAt(_k,_b,_s,done){done({ok:true})},
    readPacket(_s,done){
      if(!reads++)done({ok:true,data:btoa('time_m'),stats:first})
      else done({ok:true,data:btoa('s,a\n'),stats:{...first,packets:2,bytes:10,elapsedMs:35,buffered:0}})
    },
    closeSession(){closes++}
  }
  let line=''
  await observePort({type:'native',key:'n',bridge},115200,{
    begin(meter){captures.push(meter)},
    consume(chunk){line+=new TextDecoder().decode(chunk);if(reads===2)controller.abort()}
  },controller.signal)
  assert.equal(line,'time_ms,a\n')
  assert.equal(closes,1)
  const meter=captures[0]
  assert.equal(meter.read().clock,'native')
  meter.note(3)
  assert.equal(meter.read().packets,2)
  assert.equal(meter.read().bytes,10)
})

test('非法的分块长度不会计入统计',()=>{
  const meter=new ReceiveMeter('web',()=>0)
  for(const size of [-1,65537,.5,Number.NaN])assert.throws(()=>meter.note(size))
  assert.equal(meter.read().bytes,0)
})
