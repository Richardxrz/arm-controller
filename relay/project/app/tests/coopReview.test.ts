import test from 'node:test'
import assert from 'node:assert/strict'
import {sampleStudy,selections,rules} from '../src/coop/sample.ts'
import {PairEditor,createStudy} from '../src/coop/handoff.ts'
import {timeline} from '../src/coop/timeline.ts'
import {advance,addEvent,fractionOf,locate,markCount,numeric,traces,upper,windowOf} from '../src/coop/review.ts'

test('共同横轴按参考行索引，切点和时间重置处不跨段连线',()=>{
  const study=sampleStudy(),t=timeline(study)
  const rows=traces(t,0,t.count)
  assert.equal(markCount(study),25)
  assert.deepEqual(rows.map(r=>r.runs.map(v=>v.length)),[[12],[12],[6,6],[6,6]])
  assert.equal(rows[3].runs[1][0].index,6)
  assert.equal(rows[0].runs[0][4].x,4/11)
  assert.ok(rows.every(r=>r.runs.flat().every(p=>Number.isFinite(p.y)&&p.y>=0&&p.y<=1)))
  const e=new PairEditor(study)
  e.replace('B',[])
  e.remove('C',0,'anchors',1)
  const withGaps=traces(timeline(e.current),0,t.count)
  assert.equal(withGaps[1].runs.length,0)
  assert.equal(withGaps[1].min,null)
  assert.deepEqual(withGaps[2].runs.map(x=>x[0].index),[6])
})

test('读数极值和常数通道不产生无穷坐标，无配对时保持空白',()=>{
  const picks=selections().slice(0,2).map((s,slot)=>{
    const {source}=s,ch=source.channels[1]
    const points=ch.points.map((p,i)=>({...p,value:slot?42:(i%2?1:-1)*Number.MAX_VALUE}))
    return {...s,source:{...source,channels:[source.channels[0],{...ch,points}]}}
  })
  const t=timeline(createStudy(picks,rules))
  const rows=traces(t,0,12)
  assert.deepEqual(rows[0].runs[0].map(p=>p.y),[1,0,1,0,1,0,1,0,1,0,1,0])
  assert.ok(rows[1].runs[0].every(p=>p.y===.5))
  assert.equal(fractionOf(0,1),.5)
  assert.equal(traces(t,5,1)[0].runs[0][0].x,.5)
  assert.throws(()=>traces(t,0,97))
})

test('播放按段内实际时差二分推进，即使挂起很久也停在断点前',()=>{
  const [a,b]=selections()
  const points=a.source.channels[1].points.map((p,i)=>({...p,cut:i===5}))
  const altered={...a,source:{...a.source,channels:[a.source.channels[0],{...a.source.channels[1],points}]}}
  const view=timeline(createStudy([altered,{...b,groups:[]}],rules))
  assert.deepEqual(advance(view,0,2999),{index:2,stop:null})
  assert.deepEqual(advance(view,0,3000),{index:3,stop:null})
  assert.deepEqual(advance(view,0,500000),{index:4,stop:'break'})
  assert.deepEqual(advance(view,4,0),{index:4,stop:'break'})
  assert.deepEqual(advance(view,5,1),{index:5,stop:null})
  assert.deepEqual(advance(view,5,6000),{index:11,stop:'end'})
  assert.deepEqual(traces(view,0,12)[0].runs.map(r=>r.length),[5,7])
})

test('修改锚点时移除旧复核，误操作可还原，复核不得早于第二对锚点',()=>{
  const e=new PairEditor(sampleStudy()),before=e.current
  const b=before.plan.lanes[1].groups
  const item={referenceLine:6,localLine:16,uncertaintyMs:.1}
  const next=addEvent(b,0,'anchors',item)
  assert.equal(next[0].checks.length,0)
  assert.equal(b[0].checks.length,2)
  e.replace('B',next)
  assert.equal(timeline(e.current).reports[0].groups[0].status,'unchecked')
  assert.equal(e.undo(),before)
  assert.throws(()=>addEvent([],0,'checks',item))
  assert.throws(()=>addEvent(b,3,'anchors',item))
})

test('游标窗口定位首尾与边缘，预算上界不因显示精度下降',()=>{
  assert.deepEqual(windowOf(0,300000),{from:0,to:95,length:96})
  assert.deepEqual(windowOf(299999,300000),{from:299904,to:299999,length:96})
  for(let i=0;i<96;i++)assert.equal(locate(fractionOf(i,96),10,96),10+i)
  for(const x of [0,.0000005,.200000001,3.1415927,1e6,1e12,1e-23])assert.ok(Number(upper(x))>=x)
  for(const input of ['.','0x05','2ms','-1','9E900','2e-400',' ','1,000'])assert.throws(()=>numeric(input))
  assert.equal(numeric('1e-5'),.00001)
  assert.equal(numeric('.5'),.5)
  assert.throws(()=>numeric('0',true))
  assert.throws(()=>numeric('1.2',true,true))
})
