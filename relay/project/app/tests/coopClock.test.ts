import test from 'node:test'
import assert from 'node:assert/strict'
import type {SourcePoint,SourceSnapshot} from '../src/io/sourceData.ts'
import {encodeSourceFile,decodeSourceFile} from '../src/io/sourceFile.ts'
import {inspectSeries} from '../src/io/logSeries.ts'
import {candidates,compareAt,makeTrack} from '../src/io/comparison.ts'
import {breakReasons,quantityForUnit,type Policy,type Group} from '../src/coop/clock.ts'
import {createStudy,PairEditor,type Selection} from '../src/coop/handoff.ts'
import {timeline} from '../src/coop/timeline.ts'
import {sampleStudy} from '../src/coop/sample.ts'

const base:Policy={minSpanMs:1,maxDriftPpm:300000,maxResidualMs:2,wanderMs:0,maxSeparationMs:5}
const close=(a:number,b:number)=>assert.ok(Math.abs(a-b)<=1e-8,a+' ≠ '+b)
const mark=(referenceLine:number,localLine=referenceLine,uncertaintyMs=0)=>({referenceLine,localLine,uncertaintyMs})
function source(times:number[],groups:Group[]=[],bias=0):Selection{
  return {source:snapshot(times.map((time,i)=>({line:i+1,time,value:10+i+bias}))),
    channel:0,quantity:'temperature',maxGapMs:5000,groups}
}
const edges=(end:number,check=2):Group=>({anchors:[mark(1),mark(end)],checks:[mark(check)]})

test('按来源行精确查找，段跨度不把复位前后误接，可信度采用当前参考行',()=>{
  const t=timeline(sampleStudy())
  assert.deepEqual(t.atLine('D',40),t.sample('D',6))
  assert.equal(t.atLine('D',2),null)
  assert.equal(t.atLine('A',4.2),null)
  assert.deepEqual(t.frameAtLine(8),t.initial)
  assert.equal(t.frameAtLine(3),null)
  assert.deepEqual(t.span('D',1),{slot:'D',firstIndex:6,lastIndex:11,firstLine:40,lastLine:45,
    firstMs:500.75,lastMs:5502,startMs:500.75,endMs:5502,durationMs:5001.25,count:6,segments:1})
  assert.equal(t.span('D')?.segments,2)
  assert.equal(t.span('D',2),null)
  assert.equal(t.span('C',-1),null)
  assert.equal(t.confidence('A',8)?.status,'reference')
  assert.equal(t.confidence('B',0),null)
  assert.equal(t.confidence('D',9)?.group,0)
  assert.equal(t.confidence('D',10)?.group,1)
  assert.equal(t.confidence('D',10)?.segment,1)
  assert.equal(t.confidence('D',10)?.trusted,true)
  assert.deepEqual(t.atLine('C',30)?.reasons,['cut'])
  assert.deepEqual(t.atLine('D',40)?.reasons,['reversal'])
})

test('明确量纲和断点类型，序号回绕保留，重复、缺失与跳变截断',()=>{
  for(const unit of ['C','°C','°F','K'])assert.equal(quantityForUnit(unit),'temperature')
  assert.equal(quantityForUnit('%'),'humidity')
  assert.equal(quantityForUnit('lx'),'illuminance')
  for(const unit of ['','A','rad','c',' LX','ratio'])assert.equal(quantityForUnit(unit),null)
  const a={line:1,time:1,value:20},b={line:2,time:2,value:20}
  assert.deepEqual(breakReasons({...a,sequence:0xffffffff},{...b,sequence:0},1,false),[])
  for(const seq of [undefined,0,2,4])assert.deepEqual(breakReasons({...a,sequence:2},{...b,sequence:seq},1,false),['sequence'])
  assert.deepEqual(breakReasons(a,{...b,time:1},1,false),['duplicate'])
  assert.deepEqual(breakReasons(a,{...b,time:0,cut:true,sequence:2},1,false),['cut','reversal','sequence'])
  assert.deepEqual(breakReasons(a,b,1,true),['gap'])
  assert.deepEqual(breakReasons(a,b,.99,false),['gap'])
})

test('轻量断段索引与来源图的长间隔判定在边界、回退、少量记录时一致',()=>{
  for(const times of [[0,1,2,3,4,5,8],[0,.1,.2,.3,.4,.5,.8000000000000002],
    [0,1,2,3,4,5,12],[0,1,80],[30,40,10,20,30,40,51,83]]){
    const a=source(times),b=source(times,[],.25)
    const t=timeline(createStudy([a,b],base))
    const report=inspectSeries(a.source.channels[0].points)
    for(let i=0;i<times.length;i++)
      assert.equal(t.sample('A',i).reasons.includes('gap'),report.flags.get(i)?.includes('长间隔')??false)
  }
})

test('物理首行原点与双源对照一致，单通道重编码后仍保留偏移',()=>{
  const a=source([0,10,20])
  const ch=a.source.channels[0]
  const s=decodeSourceFile(encodeSourceFile({...a.source,channels:[
    {...ch,points:ch.points.map(p=>({...p,line:p.line+8}))},
    {...ch,points:[{line:1,time:7,value:42}]}
  ]}))
  const b=source([0,10,20],[{anchors:[mark(9,1),mark(11,3)],checks:[mark(10,2)]}])
  const t=timeline(createStudy([{...a,source:s},b],base))
  const [a0,b0]=candidates([],[s,b.source])
  const x=makeTrack(a0,a0.channels[0]),y=makeTrack(b0,b0.channels[0])
  close(t.reports[0].groups[0].fit!.interceptMs,-7)
  for(let i=0;i<3;i++){
    const f=t.frame(i),m=f.peers[0],prior=compareAt(x,y,i,-7,5)
    assert.ok(m.ok&&prior.ok)
    assert.equal(f.reference.localMs,x.at(i))
    assert.equal(m.line,y.points[prior.index].line)
    assert.equal(m.valueDelta,prior.valueDelta)
  }
})

test('明确锚点恢复偏移和漂移，锚点覆盖范围外不外推',()=>{
  const a=source([0,10,1011,2012,3013,4014,5000])
  const b=source([0,1000,2000,3000,4000],[{
    anchors:[mark(2,1),mark(4,3),mark(6,5)],checks:[mark(3,2),mark(5,4)]
  }])
  const t=timeline(createStudy([a,b],base))
  const fit=t.reports[0].groups[0].fit!
  close(fit.driftPpm,1000)
  close(fit.interceptMs,10)
  close(fit.rmsMs,0)
  assert.ok(fit.redundant)
  assert.deepEqual(t.frame(0).peers[0],{ok:false,reason:'uncovered'})
  assert.equal(t.confidence('B',7)?.trusted,false)
  assert.equal(t.confidence('B',7)?.status,'uncovered')
  const m=t.frame(2).peers[0]
  assert.ok(m.ok)
  assert.equal(m.line,2)
  assert.equal(m.valueDelta,1)
  close(m.timeDeltaMs,0)
})

test('跨度过短或漂移可行区间超限时拒绝整组，不把零残差当作精度保证',()=>{
  const group={anchors:[mark(1,1,2),mark(6,6,2)],checks:[mark(3)]}
  const a=source([0,10,20,30,40,50]),b=source([0,10,20,30,40,50],[group],.5)
  const t=timeline(createStudy([a,b],{...base,minSpanMs:100,maxDriftPpm:50000}))
  const report=t.reports[0].groups[0].fit!
  close(report.maxResidualMs,0)
  assert.equal(report.redundant,false)
  assert.deepEqual(report.failures,['span','drift'])
  assert.equal(t.confidence('B',3)?.status,'rejected')
  assert.equal(t.initial.jointBoundMs,null)
})

test('不一致的多锚点保留残差和冲突证据，不自动丢弃异常事件',()=>{
  const group={anchors:[mark(1,1,.05),mark(3,3,.05),mark(4,4,.05)],checks:[mark(2)]}
  const t=timeline(createStudy([source([0,5,10,20]),source([0,5,12,20],[group])],{...base,maxResidualMs:.5}))
  const m=t.reports[0].groups[0].fit!
  assert.equal(m.anchors.length,3)
  assert.ok(m.maxResidualMs>1)
  assert.ok(m.failures.includes('inconsistent')&&m.failures.includes('residual'))
  assert.deepEqual(t.frame(1).peers[0],{ok:false,reason:'calibration'})
})

test('参考行处于锚点行号区间内，仍禁止在拟合时间之外取值',()=>{
  const g={anchors:[mark(1,1,1.5),mark(3,3,1.5),mark(4,4,1.5)],checks:[mark(2)]}
  const t=timeline(createStudy([source([0,5,10,20]),source([0,5,9,20],[g])],{...base,maxSeparationMs:500}))
  assert.equal(t.reports[0].groups[0].status,'checked')
  assert.deepEqual(t.frame(0).peers[0],{ok:false,reason:'outside-fit'})
  assert.equal(t.confidence('B',1)?.trusted,false)
})

test('重复时刻两侧均不可标记，时钟复位须使用新锚点组，绝不重新排序',()=>{
  const a=source([0,10,20,30,30,40,50,60])
  const b=source([0,10,20,30,40,50,60,70],[edges(3),{anchors:[mark(6),mark(8)],checks:[mark(7)]}])
  const t=timeline(createStudy([a,b],base))
  for(const i of [3,4]){
    assert.equal(t.confidence('A',i+1)?.trusted,false)
    assert.deepEqual(t.frame(i).peers[0],{ok:false,reason:'reference-duplicate'})
    assert.throws(()=>createStudy([a,{...b,groups:[edges(i+1)]}],base),/重复时刻/)
  }
  assert.equal(t.sample('A',5).line,6)
  assert.equal(t.confidence('B',6)?.group,1)
})

test('并列、时钟误差导致的歧义、总预算不足时均无最近值，调宽单组预算只影响该来源',()=>{
  const check=(mid:number,u:number,maxSeparationMs:number)=>{
    const g={anchors:[mark(1,1,u),mark(4,3,u)],checks:[mark(3,2)]}
    return createStudy([source([0,mid,10,20]),source([0,10,20],[g])],{...base,maxSeparationMs},2)
  }
  assert.deepEqual(timeline(check(5,0,99)).initial.peers[0],{ok:false,reason:'ambiguous'})
  assert.deepEqual(timeline(check(4,1.1,99)).initial.peers[0],{ok:false,reason:'ambiguous'})
  const e=new PairEditor(check(4,.1,4))
  assert.deepEqual(timeline(e.current).initial.peers[0],{ok:false,reason:'budget'})
  const f=timeline(e.setBudget('B',0,4.2)).initial
  const m=f.peers[0]
  assert.ok(m.ok)
  close(m.separationBoundMs,4.1)
  assert.equal(m.line,1)
  assert.equal(f.jointWithinBudget,false)
})

test('对参考各自 2 ms 的两份记录可能相差 4 ms，全组单独判断',()=>{
  const a=source([0,5,10,20]),b=source([0,5,8,20],[edges(4)]),c=source([0,5,12,20],[edges(4)])
  const t=timeline(createStudy([a,b,c],{...base,maxSeparationMs:3}))
  const f=t.frame(2)
  assert.ok(f.peers.every(p=>p.ok))
  close(f.jointBoundMs!,4)
  assert.equal(f.jointWithinBudget,false)
  assert.equal(t.frame(0).jointWithinBudget,true)
})

test('温标不同或差值溢出时仅显示原值，不补造差值',()=>{
  const temp=(value:number,unit='°C'):Selection=>({...source([0]),source:snapshot(
    [0,10,20].map((time,i)=>({line:i+1,time,value})),unit)})
  const a=temp(Number.MAX_VALUE)
  for(const [unit,reason] of [['K','unit'],['C','unit'],['°C','overflow']]){
    const b={...temp(-Number.MAX_VALUE,unit),groups:[edges(3)]}
    const m=timeline(createStudy([a,b],base)).initial.peers[0]
    assert.ok(m.ok)
    assert.equal(m.differenceIssue,reason)
    assert.equal(m.valueDelta,null)
  }
})

// 复现早期四源反例，增加显式留出的事件。物理真值只供事后逐帧验证。
function snapshot(points:readonly SourcePoint[],unit='°C'):SourceSnapshot{
  const source:SourceSnapshot={kind:'log',origin:'demo',name:'合成环境读数',status:'离线',identity:'示例',
    clock:'独立示例时钟',note:'',events:[],channels:[{id:'test',name:'环境',unit,current:null,points}]}
  return decodeSourceFile(encodeSourceFile(source))
}
const policy:Policy={
  minSpanMs:10_000,maxDriftPpm:500,maxResidualMs:1,wanderMs:.05,maxSeparationMs:20
}

function fixture(){
  const temperature=(t:number)=>20.5+.4*Math.sin(t/17000)+.8*t/120000
  const illumination=(t:number)=>420+22*Math.cos(t/11000)+(t>=60000?45:0)
  const reference:Selection={source:snapshot(Array.from({length:1201},(_,i)=>({
    line:i+2,time:100*i,value:temperature(100*i)
  }))),channel:0,quantity:'temperature',maxGapMs:250}
  function make(slot:'B'|'C'|'D',marks:readonly (readonly number[])[],held:readonly (readonly number[])[]){
    const start=slot==='B'?200:slot==='C'?0:400,step=slot==='C'?200:100
    const anchors=new Set(marks.flat()),truth=new Map<number,number>()
    const lineOf=(ts:number)=>2+(ts-start)/step
    const points:SourcePoint[]=[]
    for(let nominal=start;nominal<=120000;nominal+=step){
      if(slot==='C'&&nominal>=45000&&nominal<55000)continue
      const line=lineOf(nominal),restart=slot==='D'&&nominal>=70000
      const intercept=restart?70000:start
      const rate=slot==='B'?1.00012:slot==='C'?.99992:restart?.9998:1.0003
      const jitter=nominal===intercept?0:anchors.has(nominal)?.35*Math.cos(line*.031):
        17.5*Math.sin(line*.19+(slot==='B'?0:slot==='C'?1:2))
      const t=nominal+jitter
      truth.set(line,t)
      points.push({line,time:(t-intercept)/rate,cut:slot==='C'&&nominal===55000,
        value:slot==='C'?illumination(t):temperature(t)+(slot==='B'?-.12:.2)})
    }
    const pair=(t:number)=>({referenceLine:2+t/100,localLine:lineOf(t),uncertaintyMs:.5})
    const peer:Selection={source:snapshot(points,slot==='C'?'lx':'°C'),channel:0,maxGapMs:step*2.5,
      quantity:slot==='C'?'illuminance':'temperature',
      groups:marks.map((row,i)=>({anchors:row.map(pair),checks:held[i].map(pair)}))}
    return {peer,truth}
  }
  const peers=[
    make('B',[[1000,31000,61000,91000,119000]],[[24800,46300,71100,95900]]),
    make('C',[[1000,21000,44000],[56000,91000,119000]],[[18400,25000],[68000,117600]]),
    make('D',[[1000,31000,69000],[71000,91000,119000]],[[25600,47100],[71900,96700]])
  ]
  return {reference,peers:peers.map(p=>p.peer),truth:peers.map(p=>p.truth)}
}

test('四源 1201 帧逐点与合成真值对照，七档预算均不越过报告的条件界限',()=>{
  const input=fixture(),e=new PairEditor(createStudy([input.reference,...input.peers],policy))
  const expected=[[2,2,2],[5,2,2],[10,2,2],[20,520,171],[50,520,520],[90,816,601],[120,1027,1027]]
  const rates=[120,-80,-80,300,-200]
  for(const [maxSeparationMs,all,joint] of expected){
    const t=timeline(e.setPolicy({maxSeparationMs}))
    assert.equal(t.count,1201)
    t.reports.flatMap(p=>p.groups).forEach(({status,fit},i)=>{
      assert.equal(status,'checked')
      assert.ok(fit!.driftRangePpm[0]<=rates[i]&&rates[i]<=fit!.driftRangePpm[1])
    })
    let covered=0,withinBudget=0
    for(let i=0;i<t.count;i++){
      const f=t.frame(i),times=[f.reference.localMs]
      f.peers.forEach((row,j)=>{
        if(!row.ok)return
        const actual=input.truth[j].get(row.line)!
        times.push(actual)
        assert.ok(Math.abs(row.predictedMs-actual)<=row.clockBoundMs+1e-8)
        assert.ok(Math.abs(times[0]-actual)<=row.separationBoundMs+1e-8)
        assert.ok(row.separationBoundMs<=maxSeparationMs)
      })
      if(f.jointBoundMs!==null){
        assert.equal(times.length,4)
        assert.ok(Math.max(...times)-Math.min(...times)<=f.jointBoundMs+1e-8)
        covered++
      }
      if(f.jointWithinBudget)withinBudget++
    }
    assert.deepEqual([covered,withinBudget],[all,joint])
  }
})
