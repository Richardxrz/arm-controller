import test from 'node:test'
import assert from 'node:assert/strict'
import {decodeSourceFile as read,encodeSourceFile as write,sourceFileLimits as limits} from '../src/io/sourceFile.ts'
import type {SourceChannel,SourcePoint,SourceSnapshot} from '../src/io/sourceData.ts'
import {inspectSeries} from '../src/io/logSeries.ts'

const point:SourcePoint={line:2,time:10,value:22.5}
const channel=(points:readonly SourcePoint[]=[point],unit='°C'):SourceChannel=>({
  id:'private-id',name:'private-channel',unit,current:null,points
})
const snapshot=(channels:readonly SourceChannel[]=[channel()]):SourceSnapshot=>({
  name:'private-device',identity:'private-serial',status:'private-status',kind:'serial',origin:'snapshot',
  clock:'private-clock',note:'C:\\private-user\\log.csv',events:[{alert:true,message:'private-event'}],channels
})
const file=(points:unknown=[[0,22.5,2]],unit:unknown='°C')=>({
  format:'relayio',version:1,kind:'serial',origin:'snapshot',channels:[{unit,points}]
})
const decode=(input:unknown)=>read(JSON.stringify(input))
const expectInvalid=(...items:unknown[])=>{
  for(const item of items)assert.throws(()=>decode(item),Error)
}

test('只导出一个来源的数值，不带设备、文件、时钟、通道名、事件或原文',()=>{
  const start=1_893_456_123_456
  const src=snapshot([
    channel([{time:start+1.25,line:2,value:22.500000001,rawValue:'private-value',rawTime:String(start)},
      {time:start+.125,line:5,value:22.6,cut:true},{time:start+.125,line:6,value:0}]),
    channel([{time:start,line:3,value:-1.2}],'private-person'),
    channel([{time:start+2,line:2,value:98}],'mV')
  ])
  const text=write(src)
  assert.deepEqual(JSON.parse(text),{
    format:'relayio',version:1,kind:'serial',origin:'snapshot',channels:[
      {unit:'°C',points:[[1.25,22.500000001,2],[.125,22.6,5,1],[.125,0,6]]},
      {unit:'',points:[[0,-1.2,3]]},{unit:'mV',points:[[2,98,2]]}
    ]
  })
  assert.doesNotMatch(text,/private|1893456123456|\.csv/i)
  const imported=read(text)
  assert.match(imported.identity,/\.relayio v1/)
  assert.match(imported.status,/离线/)
  assert.deepEqual(imported.events,[])
  assert.deepEqual(imported.channels.map(ch=>ch.name),['通道 1','通道 2','通道 3'])
  assert.equal(new Set(imported.channels.map(ch=>ch.id)).size,3)
  assert.ok(imported.channels.every(ch=>ch.current===null))
  assert.doesNotMatch(JSON.stringify(imported),/private|rawTime|rawValue/)
  const plot=inspectSeries(imported.channels[0].points)
  assert.equal(plot.duplicates,1)
  assert.equal(plot.reversals,1)
  assert.equal(write(imported),text)
  assert.equal(src.channels[0].points[0].time,start+1.25)
})

test('所有离线类型保留示例标记，负的原时差和任意通道顺序使用共同零点',()=>{
  for(const kind of ['pad','serial','text','log'] as const){
    for(const origin of ['demo','snapshot'] as const){
      const source={...snapshot([channel(),channel([{...point,time:-.5}],'ratio')]),kind,origin}
      const imported=read(write(source))
      assert.equal(imported.kind,kind)
      assert.equal(imported.origin,origin)
      assert.equal(imported.name.includes('示例'),origin==='demo')
      assert.deepEqual(imported.channels.map(ch=>ch.points[0].time),[10.5,0])
      assert.deepEqual(read(write(imported)),imported)
    }
  }
})

test('序号回绕、跳号和断点原样保留，接收时差有单独零点，缺失值不补零',()=>{
  const src=snapshot([channel([
    {time:10,value:1,line:2,sequence:0xffffffff,receivedMs:401.25},
    {time:12,value:2,line:3,sequence:0,receivedMs:401.25},
    {time:13,value:3,line:6,sequence:4,receivedMs:418.875,cut:true},
    {time:15,value:4,line:7,receivedMs:420},
    {time:19,value:5,line:8,sequence:7},
    {time:20,value:6,line:12,cut:true}
  ],'%')])
  const text=write(src)
  assert.deepEqual(JSON.parse(text),file([
    [0,1,2,0,0xffffffff,0],[2,2,3,0,0,0],[3,3,6,1,4,17.625],
    [5,4,7,0,null,18.75],[9,5,8,0,7],[10,6,12,1]
  ],'%'))
  const ch=read(text).channels[0]
  assert.deepEqual(ch.points.map(p=>p.sequence),[0xffffffff,0,4,undefined,7,undefined])
  assert.deepEqual(ch.points.map(p=>p.receivedMs),[0,0,17.625,18.75,undefined,undefined])
  assert.equal(inspectSeries(ch.points).path.match(/M/g)?.length,3)
  assert.equal(write(read(text)),text)
  const pasted=decode({...file([[0,1,1,0,0],[1,0,3,1,2]]),kind:'text'})
  assert.equal(pasted.channels[0].points[1].sequence,2)
  assert.ok(pasted.channels[0].points[1].cut)
})

test('拒绝实时来源、伪造实时种类和当前值；无有效通道时不能导出',()=>{
  for(const kind of ['window','simulation'] as const){
    assert.throws(()=>write({...snapshot(),kind}),/实时/)
    expectInvalid({...file(),kind})
  }
  assert.throws(()=>write({...snapshot(),origin:'live'}),/实时/)
  assert.throws(()=>write(snapshot([{...channel(),current:0}])))
  assert.throws(()=>write(snapshot([])))
  assert.throws(()=>write(snapshot([channel([])])))
  expectInvalid({...file(),origin:'live'},{...file(),origin:'example'},{...file(),kind:'constructor'},
    {...file(),channels:[]},file([]),file(null),file([[0,1,1]],{}))
})

test('格式和字段集合严格固定，拒绝未知版本、额外对象、指令、原文和重复键',()=>{
  const body=file(),ch=body.channels[0]
  expectInvalid(null,[],[body],{...body,version:2},{...body,version:'1'},{...body,format:'relay'},
    {...body,command:'start'},{...body,origin:undefined,name:'demo'},
    {...body,channels:[{...ch,name:'user'}]},{...body,channels:[{...ch,unit:undefined,clock:'ms'}]},
    {...body,channels:[null]},file([{time:0,value:1,line:2}]),file([[0,1,2,0,0,0,'execute']]))
  const text=JSON.stringify(body)
  for(const bad of ['',text.slice(0,-1),text+text,'[]',text+';alert(1)',text+'/*注释*/',
    text.replace('"version":1','"version":2,"version":1'),
    text.replace('"version":1','"version":1.00000000000000001'),
    text.replace('22.5,2','22.5,2.00000000000000001'),
    text.replace('"origin"','"ori\\u0067in":"live","origin"'),
    text.replace('"unit"','"unit":"private","unit"'),
    text.replace('"unit"','"__proto__":{"command":true},"unit"'),
    '['.repeat(100_000)+']'.repeat(100_000)])
    assert.throws(()=>read(bad),Error)
  assert.deepEqual(read(text.replace('°C','\\u00b0C')),read(JSON.stringify(body,null,2)))
})

test('仅接受规范单位，导出未知单位时留空，拒绝导入自定义文本、路径和控制符',()=>{
  for(const unit of ['','°C','C','ratio','%','lx','mV','µs','N·m','rpm','m/s²','m/s^2','°/s','kΩ']){
    assert.equal(read(write(snapshot([channel([point],unit)]))).channels[0].unit,unit)
  }
  for(const unit of ['V ','°c','\u202eV','V\0','V\n','C:\\private.csv','<script>','name@example.com','Q'.repeat(512)]){
    assert.equal(read(write(snapshot([channel([point],unit)]))).channels[0].unit,'')
    assert.throws(()=>decode(file([[0,22.5,2]],unit)),error=>error instanceof Error&&!error.message.includes(unit))
  }
})

test('同一通道行号必须严格递增，允许通道间复用行号和时间回退',()=>{
  for(const line of [0,-1,1.5,2,1,0x80000000]){
    assert.throws(()=>write(snapshot([channel([point,{...point,line}])])),/行号/)
    assert.throws(()=>decode(file([[0,3,2],[1,4,line]])),/行号/)
  }
  const input=file([[3,8,1],[0,4,0x7fffffff]])
  const pair=decode({...input,channels:[...input.channels,...input.channels]})
  assert.deepEqual(pair.channels.map(ch=>ch.points.map(p=>p.line)),[[1,0x7fffffff],[1,0x7fffffff]])
  assert.equal(write(read(write(pair))),write(pair))
})

test('元组长度、类型、序号范围、时基和接收字段都必须有效',()=>{
  for(const row of [[],[0,1],[0,1,null],['0',1,1],[0,'1',1],[0,true,1],[0,null,1],[0,1,'1'],
    [0,1,1,false],[0,1,1,2],[0,1,1,0,-1],[0,1,1,0,.5],[0,1,1,0,0x100000000],
    [0,1,1,0,null],[0,1,1,0,null,null],[0,1,1,0,0,-1],[0,1,1,0,null,'0'],
    [0,1,1,0,0,7],[0,1,1,0,0,Number.MAX_SAFE_INTEGER+1],[-1,1,1],[1,1,1]]){
    expectInvalid(file([row]))
  }
  expectInvalid(file([[0,1,1],[Number.MAX_SAFE_INTEGER+1,1,2]]),
    {...file([[0,1,1,0,2]]),kind:'pad'},{...file([[0,1,1,0,2]]),kind:'log'},
    {...file([[0,1,1,0,null,0]]),kind:'text'})
  for(const changed of [{value:NaN},{value:Infinity},{time:NaN},{receivedMs:Infinity},{sequence:-1},
    {cut:1},{sequence:null},{line:undefined},{time:Number.MAX_SAFE_INTEGER+1}]){
    assert.throws(()=>write(snapshot([channel([{...point,...changed} as SourcePoint])])))
  }
})

test('保留双精度读数的极值和亚毫秒间距，拒绝非零数下溢及归零后相邻时刻合并',()=>{
  const body=file([[0,Number.MIN_VALUE,1],[1e-6,-Number.MAX_VALUE,2],[Number.MAX_SAFE_INTEGER,Number.MAX_VALUE,3]])
  assert.deepEqual(JSON.parse(write(decode(body))),body)
  const signed=read(write(snapshot([channel([{...point,value:-0}])])))
  assert.ok(Object.is(signed.channels[0].points[0].value,-0))
  const text=JSON.stringify(file())
  for(const value of ['NaN','Infinity','-1e309','1e-999','-1E-324','0.'+'0'.repeat(324)+'1'])
    assert.throws(()=>read(text.replace('22.5',value)))
  assert.equal(read(text.replace('22.5','0e-999')).channels[0].points[0].value,0)
  assert.throws(()=>write(snapshot([channel([
    {...point,time:-1e15},{...point,time:0,line:3},{...point,time:1e-6,line:4}
  ])])),/跨度/)
})

test('通道数、样本总数和 UTF-8 字节上限按整份快照检查',()=>{
  const ch=channel(),channels=Array(limits.channels).fill(ch)
  const full=write(snapshot(channels))
  assert.equal(read(full).channels.length,limits.channels)
  assert.throws(()=>write(snapshot([...channels,ch])),/256/)
  expectInvalid({...file(),channels:Array(limits.channels+1).fill(file().channels[0])})
  assert.throws(()=>write(snapshot([channel(new Array(limits.points+1))])),/300,000/)
  const text=JSON.stringify(file())
  const exact=text+' '.repeat(limits.bytes-new TextEncoder().encode(text).length)
  assert.deepEqual(read(exact),read(text))
  assert.throws(()=>read(exact+' '),/12 MiB/)
})

test('完整 300,000 点可以往返，跨通道多一个点也要拒绝',()=>{
  const points=Array.from({length:limits.points},(_,i)=>'[0,1,'+(i+1)+']').join(',')
  const full=JSON.stringify(file()).replace('[0,22.5,2]',points)
  const decoded=read(full)
  assert.equal(decoded.channels[0].points.length,limits.points)
  assert.equal(write(decoded),full)
  assert.throws(()=>write(snapshot([...decoded.channels,channel()])),/300,000/)
  const extra=full.slice(0,-2)+',{"unit":"","points":[[0,0,1]]}]}'
  assert.throws(()=>read(extra),/300,000/)
})

test('分块导出按字节计数，等长单位改为多字节字符时不能越过 12 MiB',()=>{
  const first={line:1_000_000,time:0,value:0,receivedMs:0}
  const long={line:1_000_001,time:1.2345678912345678e-70,value:Number.MAX_VALUE,
    sequence:0xffffffff,receivedMs:1.2345678912345678e-70}
  const short={line:1_000_001,time:0,value:0}
  const encode=(rows:SourcePoint[],unit='mV')=>write(snapshot([channel(rows,unit)]))
  // 所有行号都占七位，用短行恰好填满剩余空间。
  const base=encode([first]).length
  const width=encode([first,long]).length-base
  const small=encode([first,short]).length-base
  const n=Math.floor((limits.bytes-base)/width)-1
  const rows:SourcePoint[]=[first]
  for(let i=0;i<n;i++)rows.push({...long,line:long.line+i})
  const rest=limits.bytes-base-n*width
  for(let i=0;i<Math.floor(rest/small);i++)rows.push({...short,line:first.line+rows.length})
  rows[rows.length-1]={...rows.at(-1)!,value:10**(rest%small)}
  const exact=encode(rows)
  assert.equal(exact.length,limits.bytes)
  assert.throws(()=>encode(rows,'µV'),/12 MiB/)
  const compact=exact.replace('[0,0,1000000','[0,1e20,1000000').replace(String(long.value),'1234567890123456000')
  assert.ok(compact.length<limits.bytes)
  assert.throws(()=>read(compact),/12 MiB/)
})
