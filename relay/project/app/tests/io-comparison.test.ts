import test from 'node:test'
import assert from 'node:assert/strict'
import {candidates,compareAt,makeTrack,parseMs,sharedScale} from '../src/io/comparison.ts'
import {demoSources,type SourceChannel,type SourceSnapshot} from '../src/io/sourceData.ts'

const channel=(times:number[],unit='ratio',id='x',start=1,cut=-1):SourceChannel=>({
  name:id,id,unit,current:null,
  points:times.map((time,i)=>({time,value:(i+1)*2,line:i+start,cut:i===cut}))
})
const snapshot=(channels:SourceChannel[],origin:SourceSnapshot['origin']='snapshot'):SourceSnapshot=>({
  kind:'log',origin,name:'合成记录',identity:'测试',status:'记录',note:'',clock:'独立',events:[],channels
})
function track(times:number[],unit='ratio',cut=-1){
  const ch=channel(times,unit,'x',1,cut)
  const [candidate]=candidates([], [snapshot([ch],'demo')])
  return makeTrack(candidate,ch)
}
function missing(result:ReturnType<typeof compareAt>,why:RegExp){
  assert.equal(result.ok,false)
  assert.match(result.reason,why)
}

test('仅允许含记录的离线快照与示例，保留同名来源的独立编号',()=>{
  const s=snapshot([channel([]),channel([4,9])])
  const snapshots=[s,snapshot([]),s,snapshot([channel([9])],'live')].map((source,id)=>({id,source,addedAt:1}))
  const result=candidates(snapshots,[snapshot([channel([5])],'demo')])
  assert.deepEqual(result.map(c=>c.id),['saved-0','saved-2','demo-0'])
  assert.equal(result[0].channels.length,1)
  assert.equal(result[0].source,s)
  assert.equal(s.channels.length,2)
})

test('首帧按来源原始行序确定，切换稀疏通道不会移动时间原点，回退可显示为负值',()=>{
  const later=channel([120,140,150],'ratio','a',4)
  const first=channel([100,95,110],'ratio','b',1)
  const [candidate]=candidates([], [snapshot([later,first],'demo')])
  const a=makeTrack(candidate,later),b=makeTrack(candidate,first)
  assert.equal(candidate.origin.time,100)
  assert.equal(a.at(0),20)
  assert.equal(b.at(1),-5)
  const scale=sharedScale(a,b,10)
  assert.equal(scale.start,0)
  assert.equal(scale.end,50)
  assert.equal(scale.nearestA(1),2)
  assert.equal(scale.nearestA(0),0)
  assert.equal(scale.project(a,0).x,.4)
  assert.equal(scale.project(b,10).x,.1)
})

test('仅手动平移 B，计算相对时差及同单位的 A − B，不改原始记录',()=>{
  const a=track([1010,1020,1030,1040]),b=track([6000,6020,6040])
  const before=JSON.stringify([a.points,b.points])
  assert.deepEqual(compareAt(a,b,2,0,0),{ok:true,index:1,timeDelta:0,tie:false,valueDelta:2,reason:''})
  assert.deepEqual(compareAt(a,b,2,5,5),{ok:true,index:1,timeDelta:-5,tie:false,valueDelta:2,reason:''})
  assert.deepEqual(compareAt(a,b,2,-5,5),{ok:true,index:1,timeDelta:5,tie:false,valueDelta:2,reason:''})
  assert.equal(compareAt(a,b,1,0,10).ok,true)
  assert.deepEqual(compareAt(a,b,1,0,10),{ok:true,index:0,timeDelta:10,tie:true,valueDelta:2,reason:''})
  missing(compareAt(a,b,1,0,9.9),/容差/)
  assert.equal(JSON.stringify([a.points,b.points]),before)
})

test('量纲缺失、单位不同、大小写不同或数值差溢出时不给数值差',()=>{
  for(const [a,b,why] of [['C','°C','单位不同'],['mV','V','单位不同'],['V','v','单位不同'],['','ratio','单位缺失'],['','','单位缺失']]){
    const result=compareAt(track([0],a),track([0],b),0,0,0)
    assert.ok(result.ok)
    assert.equal(result.valueDelta,null)
    assert.equal(result.reason,why)
    assert.equal(result.timeDelta,0)
  }
  const extreme=(value:number)=>{
    const ch={...channel([0]),points:[{value,time:0,line:1}]}
    return makeTrack(candidates([], [snapshot([ch])])[0],ch)
  }
  const output=compareAt(extreme(1e308),extreme(-1e308),0,0,0)
  assert.ok(output.ok)
  assert.equal(output.valueDelta,null)
  assert.match(output.reason,/范围/)
})

test('范围外、断点与长间隔内不外推，恰好落在端点时仍可读取',()=>{
  const a=track([0,5,10,15,50,100,200])
  const b=track([0,10,20],'ratio',1)
  missing(compareAt(a,b,0,1,99999),/范围/)
  missing(compareAt(a,b,1,0,50),/断点/)
  assert.equal(compareAt(a,b,2,0,0).ok,true)
  missing(compareAt(a,b,4,0,99999),/范围/)
  const gap=track([0,10,20,30,40,100])
  missing(compareAt(a,gap,4,0,500),/长间隔/)
  assert.equal(compareAt(a,gap,5,0,0).ok,true)
  assert.equal(compareAt(a,b,3,0,5).ok,true)
})

test('B 时间重复时不任选一条，倒序段内拒绝含糊配对，精确的唯一记录仍可定位',()=>{
  const a=track([0,5,10,15,20])
  const duplicate=track([0,10,10,20])
  missing(compareAt(a,duplicate,2,0,1),/同刻/)
  missing(compareAt(a,duplicate,3,0,6),/同刻/)
  const reversed=track([0,20,10,30])
  missing(compareAt(a,reversed,3,0,9),/回退/)
  const unique=compareAt(a,reversed,2,0,0)
  assert.ok(unique.ok)
  assert.equal(unique.index,2)
  assert.equal(reversed.points[unique.index].line,3)
})

test('单点、零跨度和小数时刻可稳定查找，偏移范围可为负',()=>{
  const a=track([0,.1,.2,.3]),b=track([0,.1+.2])
  assert.equal(compareAt(a,b,3,0,0).ok,true)
  const lone=track([200])
  const scale=sharedScale(lone,lone,0)
  assert.equal(scale.fraction(0),.5)
  assert.equal(scale.nearestA(.9),0)
  assert.deepEqual(scale.project(lone,0),{x:0,w:1})
  const moved=sharedScale(a,b,-500)
  assert.equal(moved.start,-500)
  assert.ok(moved.fraction(0)>.99)
  assert.ok(moved.project(lone,-500).w>0)
  missing(compareAt(a,lone,1,0,1),/范围/)
  assert.equal(compareAt(a,lone,1,.1,0).ok,true)
})

test('拒绝空白、非法偏移、超出安全数值及负容差，输入过程中不沿用旧结果',()=>{
  for(const s of ['',' ','-','+','NaN','Infinity','0x40','12ms','1e4','9007199254740992'])assert.equal(parseMs(s),null)
  assert.equal(parseMs('-1',false),null)
  assert.equal(parseMs('-1'),-1)
  assert.equal(parseMs('.0125',false),.0125)
  assert.equal(parseMs('+25.5'),25.5)
  assert.equal(parseMs('0',false),0)
  const a=track([0])
  missing(compareAt(a,a,1,0,1),/设置/)
  missing(compareAt(a,a,0,NaN,1),/设置/)
  missing(compareAt(a,a,0,0,-1),/设置/)
})

test('内置两路 ratio 样例可对照，串口样例只给相对时差，批量曲线总量有界',()=>{
  const options=candidates([],demoSources())
  const read=(i:number)=>makeTrack(options[i],options[i].channels[0])
  const a=read(1),b=read(2)
  const pair=compareAt(a,b,0,0,0)
  assert.ok(pair.ok)
  assert.equal(pair.valueDelta,0)
  const mixed=compareAt(a,read(0),0,0,0)
  assert.ok(mixed.ok)
  assert.equal(mixed.valueDelta,null)
  const dense=track(Array.from({length:150000},(_,i)=>i/4))
  assert.equal(dense.plot.dense,true)
  assert.ok(dense.plot.path.length<32000)
  assert.ok(compareAt(a,dense,45,0,0).ok)
})
