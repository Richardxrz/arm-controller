import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {breakdown} from '../src/breakdown.ts'
import {initialSetup,defaults,compileRig,readModel,exportProfile,importProfile} from '../src/loadRig.ts'
import {LoadStudy,percentages,loadCSV} from '../src/loads.ts'
import {im6014,imEquivalent} from '../src/motors.ts'
import {stepProperties,toolPlacement,withoutPayload,payloadOf,mountChoices,groupList,interfaceId,datum,toolSignature,verifiedPose} from '../src/tool.ts'
import {bracket,applyRotation as R,axisVectors,kinematics,mountingFace,toolPort} from '../src/geometry.ts'
import {clipDemo} from '../src/signal.ts'
const near=(v:number,w:number,eps=1e-10)=>assert.ok(Number.isFinite(v)&&Math.abs(v-w)<eps,v+' vs '+w)
const match=(x:readonly number[],y:readonly number[],eps=1e-10)=>{assert.equal(x.length,y.length);x.forEach((v,i)=>near(v,y[i],eps))}
const cross=(a:number[],b:number[])=>a.map((_,j)=>a[(j+1)%3]*b[(j+2)%3]-a[(j+2)%3]*b[(j+1)%3])
const p=(x:number)=>[x,0,0,0,0,0]
test('STEP 清单去掉占位球，双电机、双轮及模块分别计重，顶部打印接口与审计源一致',()=>{
  const s=initialSetup(),x=stepProperties(s)
  const file=JSON.parse(readFileSync(new URL('../../assets/tool-audit.json',import.meta.url),'utf8'))
  assert.equal(file.sha256,toolSignature);assert.equal(file.interface,interfaceId)
  assert.equal(interfaceId,35)
  assert.equal(groupList.length,18)
  const ids=groupList.flatMap(g=>g.indices).sort((a,b)=>a-b)
  assert.deepEqual(ids,Array.from({length:36},(_,i)=>i).filter(i=>i!==34))
  assert.deepEqual(file.occurrences.filter((x:any)=>x.included).map((x:any)=>x.instance),ids)
  const tab=Object.fromEntries(x.rows.map(row=>[row.group.id,row]))
  assert.equal(tab.nut.kind,'print');assert.equal(tab.socket.kind,'al')
  assert.equal(tab.motors.items.length,2);assert.equal(tab.rollers.items.length,2)
  near(tab.sensor.grams,383);near(tab.esc.grams,70)
  near(x.grams,1230.910119977,1e-6)
  near(compileRig(s).total-compileRig(defaults()).total,x.grams/1000)
  match(x.centre,[-.021812544,2.523148162,-116.943133842],1e-6)
  assert.equal(x.rotor.length,2)
  for(const m of x.rotor){near(m.g,161.98555,1e-5);near(m.body,.00003391426577);near(m.spin,.00002050202511)}
})
test('三个方向共享上方母座中心与法线，姿态为右手正交系，质心与惯量主不变量一致',()=>{
  const s=initialSetup(),base=stepProperties(s)
  assert.deepEqual(datum,[0,-89,3.5]);assert.deepEqual(mountingFace,[0,2.5,-60.96])
  for(const {yaw} of mountChoices){
    const tool={...s.tool,yaw};assert.equal(verifiedPose(tool),true)
    const {rotation:r,translate}=toolPlacement(tool)
    const right=R(r,[1,0,0]),down=R(r,[0,1,0]),front=R(r,[0,0,1])
    match(translate,mountingFace)
    match(down,[0,0,-1]);match(front,[Math.cos(yaw*Math.PI/180),Math.sin(yaw*Math.PI/180),0])
    match(cross(right,down),front)
    const changed=stepProperties({...s,tool})
    const tr=(m:number[])=>m[0]+m[3]+m[5]
    const det=([a,b,c,d,e,f]:number[])=>a*d*f+2*b*c*e-a*e*e-d*c*c-f*b*b
    near(changed.grams,base.grams);near(tr(changed.tensor),tr(base.tensor));near(det(changed.tensor),det(base.tensor),1e-15)
    const [a,b,,d]=changed.tensor
    assert.ok(a>0&&a*d-b*b>0&&det(changed.tensor)>0)
  }
})
test('J4 经过梁内电机，J5 经过横放电机。滚转改变 J5 轴向，俯仰保持两轴心不动',()=>{
  const q=p(0),base=kinematics(q)
  match(axisVectors[4],bracket.direction)
  match(base[4].p.map((v,k)=>v-base[3].p[k]),bracket.center)
  match(base[5].p,[155.4,35,387.2])
  const roll=kinematics([0,0,0,0,90,0]),tilt=kinematics([0,0,0,0,90,-61])
  match(roll[5].p,base[5].p);match(roll[5].axis,cross(bracket.direction,[0,1,0]))
  match(roll[5].axis,tilt[5].axis);match(roll[5].p,tilt[5].p)
  assert.notDeepEqual(R(roll[5].r,mountingFace),R(tilt[5].r,mountingFace))
})
test('实称修正不改质心，平移不改质心惯量。转子占比只影响单独估值',()=>{
  const s=initialSetup(),x=stepProperties(s)
  const delta=[11,4,-5]
  const b=stepProperties({...s,tool:{...s.tool,weighed:2*x.grams,shift:delta,rotorFraction:0}})
  near(b.grams,2*x.grams)
  match(b.tensor,x.tensor.map(v=>v*2));match(b.centre,x.centre.map((v,i)=>v+delta[i]))
  near(b.rotor[0].spin,0);near(b.rotor[0].body,x.rotor[0].body*2)
  s.tool.rotorFraction=88;match(stepProperties(s).tensor,x.tensor)
  s.tool.mass.motors=0
  near(stepProperties(s).grams,x.grams-x.rotor[0].g*2)
  assert.equal(payloadOf(withoutPayload({...s,payload:250})).grams,0)
  const m={...defaults(),payload:1000,radius:50}
  near(payloadOf(m).tensor[0],.001)
})
test('J2 在持续额定值未知时保持空值，电机惯量只有一个来源且不重复计入',()=>{
  const f=clipDemo(),s=initialSetup()
  const compare=(imMode:'off'|'table'|'reflected')=>new LoadStudy({...s,imMode}).row(f,177)
  const empty=compare('off')
  assert.equal(percentages(empty,2).ratedPct,null)
  assert.equal(im6014.rated,null)
  near(imEquivalent.reflected,.000024796937*38*38/9)
  assert.ok(Math.abs(empty.acc[2])>.0001)
  for(const method of ['table','reflected'] as const){
    const r=compare(method)
    near(r.extra[2]-empty.extra[2],r.acc[2]*imEquivalent[method])
    near(r.imTorque!,r.acc[2]*imEquivalent[method])
    for(const i of [0,1,3,4,5])near(r.v[i],empty.v[i])
  }
  const m=new LoadStudy({...s,imRated:9.87})
  near(percentages(m.row(f,177),2).ratedPct!,Math.abs(m.row(f,177).v[2])*100/9.87)
  const lines=loadCSV(f.slice(0,40),m).trim().split('\r\n')
  const header=lines[0].split(','),data=lines[3].split(',')
  assert.equal(data[header.indexOf('payload_g')],'1230.910120')
  assert.notEqual(data[header.indexOf('J2_rated_pct')],'')
})
test('公式面板按组投影与 WebAssembly 六轴合计一致，外载差恰好等于独立外载项',()=>{
  const samples=clipDemo()
  for(const [k,{yaw}] of mountChoices.entries()){
    const s=initialSetup()
    s.tool.yaw=yaw;s.ratio=[1,.6,2][k]
    s.imMode=(['off','table','reflected'] as const)[k]
    if(k===1){s.tool.weighed=1543;s.tool.shift=[5,-2,36]}
    const loaded=new LoadStudy(s),bare=new LoadStudy(withoutPayload(s))
    for(let t=0;t<samples.length;t+=37){
      const row=loaded.row(samples,t),baseline=bare.row(samples,t)
      for(let axis=0;axis<6;axis++){
        const x=breakdown(s,samples[t],row,axis)
        near(x.total,row.v[axis]);near(x.hold,row.hold[axis])
        near(x.parts.at(-1)!.total,row.v[axis]-baseline.v[axis])
        assert.equal(x.groups.length,18)
        near(x.toolResidual,0)
        for(const key of ['kg','hold','linear','angular','gyro','total'] as const)
          near(x.groups.reduce((acc,g)=>acc+g[key],0),x.parts.at(-1)![key])
      }
    }
  }
})
test('参数文件校验装配来源，旧版末端中心和拆组质量可迁移',()=>{
  const s=initialSetup()
  s.tool.mass.esc=88;s.tool.stock.support='print';s.tool.weighed=1240;s.imRated=11.5
  assert.deepEqual(importProfile(exportProfile(s)),s)
  const v1:any={...defaults(),grams:{18:12,19:46,22:70},payload:400,centre:[8,5,-9]}
  delete v1.tool;delete v1.imMode;delete v1.imRated
  const m=importProfile(JSON.stringify({model:'relay-arm2-load-v1',settings:v1}))
  match(m.centre,toolPort.map((v,i)=>v+v1.centre[i]))
  near(m.grams[18]+m.grams[38],12);near(m.grams[19]+m.grams[39],46);near(m.grams[22]+m.grams[40],70)
  assert.equal(m.tool.enabled,false)
  assert.throws(()=>importProfile(exportProfile(s).replace(toolSignature,'wrong')))
  for(const bad of [{imMode:'both'},{imRated:-2},{imRated:35},{tool:null},...[{mass:{extra:2}},{mass:{motors:-4}},{stock:{esc:'al'}},{yaw:190},{shift:[0,1]},{weighed:'2'}].map(v=>({tool:{...s.tool,...v}}))])
    assert.throws(()=>readModel(JSON.stringify({...s,...bad})))
})
