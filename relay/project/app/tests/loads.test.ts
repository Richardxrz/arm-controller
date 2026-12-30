import test from 'node:test'
import assert from 'node:assert/strict'
import {LoadStudy,loadCSV,loadHeader,percentages,peakReference,summary,supported} from '../src/loads.ts'
import {bodies,categorySums,compileRig,defaults,exportProfile,importProfile,massOf,readModel} from '../src/loadRig.ts'
import {clipDemo,parseCSV,asCSV} from '../src/signal.ts'
import {partData} from '../src/partData.ts'
import {bracket,im6014} from '../src/motors.ts'

const near=(x:number,y:number,e=1e-8)=>assert.ok(Math.abs(x-y)<e, x+' vs '+y)
const zero=()=>[0,0,0,0,0,0]
const pose=(v=zero())=>[{t:0,v}]
test('材料表覆盖全部 117 个实体，独立计算固定质量和随动质量',()=>{
  const s=defaults(),r=compileRig(s), totals=categorySums(s)
  const ids=partData.flatMap(g=>[...g.ids]).sort((a,b)=>a-b)
  assert.deepEqual(ids,Array.from({length:117},(_,i)=>i))
  near(totals.drive,2*896+3*362+535+90)
  near(r.total,Object.values(totals).reduce((a,b)=>a+b,0)*.001)
  near(r.fixed,.896+15069*2.7e-6)
  near(r.moving+r.fixed,r.total)
  near(r.total,4.828595253333334)
  const items=bodies(s)
  assert.equal(items.at(-2)!.link,4)
  assert.equal(items.at(-3)!.link,3)
  items.at(-2)!.pos.forEach((n,i)=>near(n*1000+bracket.center[i],[133.9,5,-66][i]))
  items.at(-3)!.pos.forEach((n,i)=>near(n,bracket.center[i]/1000))
  const im=items[partData.findIndex(g=>g.kind==='im')]
  assert.equal(im.link,1)
  near(im.kg,.535)
  const small=items[partData.findIndex(g=>g.kind==='m2006')]
  near(small.kg,.09);assert.equal(small.link,5)
})
test('3 mm 图纸按 4 mm 实物修正，改重覆盖密度',()=>{
  const s=defaults(), i=partData.findIndex(g=>g.thickness===3)
  near(massOf(i,s),partData[i].volume*.001*4/3*1.85)
  near(categorySums({...s,plate:2}).plate,categorySums(s).plate*.5)
  near(categorySums({...s,fill:100}).print,categorySums(s).print*2)
  s.grams[i]=32
  near(massOf(i,s),32)
  s.kind[i]='al'
  near(massOf(i,s),32)
  delete s.grams[i];near(massOf(i,s),partData[i].volume*2.7*.001)
})
test('按势能力臂核对竖直底座、肩肘和外载影响',()=>{
  const q=pose(),s=defaults(),r=new LoadStudy(s).row(q,0)
  const p=new LoadStudy({...s,payload:1000,centre:[100,0,-80]}).row(q,0)
  near(r.hold[0],0)
  near(p.hold[0],0)
  near(p.hold[1]-r.hold[1],-(.11715-.09565+.1339+.100)*9.80665)
  near(p.hold[2]-r.hold[2],-(.11715+.1339+.100)*9.80665)
  near(p.hold[5]-r.hold[5],-.980665)
  assert.ok(r.extra.every(x=>x===0))
  const a=pose([0,90,0,0,0,0])
  const tilted=new LoadStudy({...s,payload:1000,centre:[0,0,-100]}).row(a,0)
  near(Math.abs(tilted.hold[5]-new LoadStudy(s).row(a,0).hold[5]),.980665)
})
test('J2 方向峰值不冒充额定。外部传动比只作用于 J5 输出',()=>{
  const f=clipDemo(), s={...defaults(),payload:250,centre:[40,0,-80]}
  const a=new LoadStudy(s).row(f,120),b=new LoadStudy({...s,ratio:2}).row(f,120)
  assert.equal(percentages(a,2).ratedPct,null)
  assert.equal(im6014.ratio,38/3)
  for(const [v,w,expected] of [[3,1,31.7],[-1,-1,31.7],[-3,1,34.4],[3,-1,34.4],[-5,0,31.7]]){
    const v6=zero(),speed=zero();v6[2]=v;speed[2]=w
    near(peakReference({...a,v:v6,speed},2),expected)
  }
  near(b.v[5]*2,a.v[5]);near(b.speed[5],a.speed[5]*2)
  near(b.v[5]*b.speed[5],a.v[5]*a.speed[5])
  near(b.v[4],a.v[4])
})
test('非均匀时间戳的三次轨迹可恢复速度与加速度',()=>{
  const f=[0,.013,.021,.037,.056,.073,.081,.095,.11,.124,.137,.151].map(t=>
    ({t,v:zero().map((_,j)=>j+4*t+10*t*t-40*t*t*t)}))
  const r=new LoadStudy(defaults()).row(f,f.length-1)
  assert.equal(r.mode,1)
  const t=f.at(-1)!.t
  near(r.speed[2],(4+20*t-120*t*t)*Math.PI/180)
  near(r.acc[2],(20-240*t)*Math.PI/180)
})
test('不连续帧只保留静态重力，恢复后正常估算',()=>{
  const x=clipDemo();x[40].cut=true
  x[100].v[3]+=45
  const r=new LoadStudy(defaults()).series(x)
  for(const i of [0,1,40,41,100,101]){
    assert.notEqual(r[i].mode,1)
    assert.deepEqual(r[i].v,r[i].hold)
  }
  for(const i of [30,70,123])assert.equal(r[i].mode,1)
  const z=clipDemo().slice(0,30);z.at(-1)!.t+=.4
  assert.equal(new LoadStudy(defaults()).row(z,29).mode,3)
  const s=new LoadStudy({...defaults(),dynamic:false}).series(x)
  assert.ok(s.every(q=>q.mode===0))
})
test('原始回放与按需读帧一致，完整片段可导出 59 列',()=>{
  assert.ok(supported())
  const frames=clipDemo(), s=defaults(), x=new LoadStudy(s)
  const single=x.row(frames,75)
  assert.deepEqual(single,new LoadStudy(s).series(frames)[75])
  const data=summary(x.series(frames))!
  near(data.peaks[1].max.t,1.5)
  assert.equal(data.dynamic,1195)
  const out=loadCSV(frames,x).trim().split('\r\n')
  assert.equal(out.length,1202);assert.equal(out[0],loadHeader)
  assert.ok(out.every(l=>l.split(',').length===59))
  const j2=loadHeader.split(',').indexOf('J2_rated_pct')
  assert.ok(out.slice(1).every(l=>l.split(',')[j2]===''))
  const f=parseCSV(asCSV(frames))
  assert.deepEqual(clipDemo(),frames)
  assert.throws(()=>parseCSV(out.join('\r\n')))
  assert.ok(summary(new LoadStudy(s).series(f))!.dynamic>=1190)
})
test('最长轨迹和窄采样间隔不会越界',()=>{
  const s=defaults(),load=new LoadStudy(s)
  const f=Array.from({length:12001},(_,i)=>({t:i*.001,v:[i*.0001,0,0,0,0,0]}))
  const r=load.series(f)
  assert.equal(r.length,12001)
  near(r.at(-1)!.speed[0],.1*Math.PI/180)
  assert.throws(()=>load.series([...f,f[0]]))
  assert.ok(loadCSV(f,load).length<16000000)
})
test('参数按白名单往返，未知参数和非数值输入不改变模型',()=>{
  const base={...defaults(),payload:240,kind:{3:'al' as const},grams:{5:25},centre:[9,0,-65]}
  assert.deepEqual(importProfile(exportProfile(base)),base)
  for(const bad of [{ratio:0},{centre:[null,1,2]},{plate:0},{fill:200},{dynamic:1},{grams:{'100':22}},{kind:{3:'im'}},{kind:{2:'broken'}},{payload:'4'}])
    assert.throws(()=>readModel(JSON.stringify({...base,...bad})))
  assert.throws(()=>importProfile('{}'))
  assert.throws(()=>importProfile(' '.repeat(16001)))
  assert.equal(importProfile(exportProfile(base)).payload,240)
})
