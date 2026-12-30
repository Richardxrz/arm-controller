// 生成可复算的离线报告。所有参考轨迹仅用于软件对照。
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {initialSetup,compileRig,bodies} from '../app/src/loadRig.ts'
import {datum,stepProperties,withoutPayload,toolSignature,toolMaterials,mountChoices} from '../app/src/tool.ts'
import {im6014,imEquivalent,axes,motorNames} from '../app/src/motors.ts'
import {axisVectors,offsets} from '../app/src/geometry.ts'
import {toolData} from '../app/src/toolParts.ts'
import {partData} from '../app/src/partData.ts'
import {LoadStudy,percentages} from '../app/src/loads.ts'
import {breakdown} from '../app/src/breakdown.ts'
import {parseCSV,clipDemo,joints} from '../app/src/signal.ts'

if(!process.argv[2])throw Error('需指定报告目录')
const path=resolve(process.argv[2])
mkdirSync(path,{recursive:true})
const save=(name,x)=>writeFileSync(join(path,name),x)
const csv=(name,rows)=>save(name,'\uFEFF'+rows.map(r=>r.map(x=>'"'+String(x??'').replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n')
const v6=['Ixx','Ixy','Ixz','Iyy','Iyz','Izz'].map(n=>n+'_kg_m2')
const ij=[[0,0],[0,1],[0,2],[1,1],[1,2],[2,2]]
function combine(bodies){
  const kg=bodies.reduce((x,t)=>x+t.kg,0)
  const com=[0,1,2].map(k=>bodies.reduce((x,t)=>x+t.kg*t.pos[k],0)/kg)
  const I=ij.map(([i,j],k)=>bodies.reduce((x,t)=>{
    const a=t.pos.map((v,l)=>v-com[l])
    return x+t.tensor[k]+t.kg*((i===j?a.reduce((w,c)=>w+c*c,0):0)-a[i]*a[j])
  },0))
  return {kg,com,I}
}
const s=initialSetup(),raw=stepProperties(s),calc=new LoadStudy(s),bare=new LoadStudy(withoutPayload(s))
const rig=calc.rig,inventory=bodies(s)
const rows=raw.rows.map(({group,volume,kind,grams,density,items})=>{
  const members=items.map(p=>({id:p.id,kg:p.grams*.001,pos:p.xyz.map(v=>v/1000),tensor:p.unit.map(v=>v*p.grams*1e-9)}))
  const amount=combine(members)
  return {id:group.id,name:group.name,instances:group.indices,material:toolMaterials[kind],
    density_g_cc:density??(['bare','bearing','mixedElectronic'].includes(kind)?group.param:null),volume_cc:volume||null,
    grams,...amount,note:group.note,members}
})
const round=(n,k=6)=>Number(n.toFixed(k))
const mm=v=>v.map(x=>round(x*1000))
const compact=v=>v.map(x=>Number(x.toPrecision(12)))
const reconstructed=combine(rows.flatMap(g=>g.members))
if(Math.abs(raw.grams-reconstructed.kg*1000)>1e-7||raw.tensor.some((v,k)=>Math.abs(v-reconstructed.I[k])>1e-10))throw Error('逐件合并与负载参数不一致')
const bodyRig=[-1,0,1,2,3,4,5].map(link=>({name:link===-1?'base':'J'+link,...combine(inventory.slice(0,partData.length).filter(b=>b.link===link))}))
const comparisonCases=[
  {name:'六轴零位',frames:[{t:0,v:[0,0,0,0,0,0]}],i:0},
  {name:'姿态示例',frames:[{t:0,v:[-12,22,14,-24,-10,15]}],i:0},
  {name:'内置回放 1.500 s',frames:clipDemo(),i:150},
  {name:'示例轨迹 5.000 s',frames:parseCSV(readFileSync(new URL('../../负载示例/01-姿态与转速.csv',import.meta.url),'utf8')),i:500}]
const snapshots=comparisonCases.map(({name,frames,i})=>{
  const row=calc.row(frames,i),empty=bare.row(frames,i),f=frames[i]
  const jointsNm=axes.map((a,j)=>{
    const x=breakdown(s,f,row,j)
    if(x.residual>1e-8||x.toolResidual>1e-8)throw Error('分项复算不一致')
    return {joint:'J'+j,name:joints[j],motor:motorNames[j],mode:row.mode,t:row.t,deg:f.v[j],
      speed:row.mode===1?row.speed[j]:null,acc:row.mode===1?row.acc[j]:null,axis:x.axis,scale:x.scale,
      bare:empty.v[j],payload:row.v[j]-empty.v[j],hold:x.hold,linear:x.linear,angular:x.angular,gyro:x.gyro,
      motorTerm:x.rotor,extra:row.extra[j],total:row.v[j],...percentages(row,j),residual:x.residual,groupResidual:x.toolResidual,
      parts:x.parts,groups:x.groups}
  })
  return {name,angles:f.v,jointsNm}
})
const json={
 schema:'relay-load-audit/2',version:'0.18.0',units:{kg:'kg',com:'m',pos:'m',I:'kg m²',tensor_order:['xx','xy','xz','yy','yz','zz'],hold:'N m',speed:'rad/s',acc:'rad/s²',lever:'mm'},
 assumptions:'固定末端载荷。仅描述离线刚体预览，未知持续扭矩留空。角度和质量均未做实物标定。',
 sha256:toolSignature,interface:toolData.interface,datum_mm:datum,rotation:raw.rotation,translation_mm:raw.translate,
 settings:s,IM6014:im6014,alternative_inertias:imEquivalent,axes,localAxes:axisVectors,offsets_mm:offsets,
 empty_kg:bare.rig.total,loaded_kg:rig.total,fixed_kg:rig.fixed,moving_kg:rig.moving,armOriginalLinks:bodyRig,links:rig.links,
 payload:reconstructed,groups:rows,rotorEstimates:raw.rotor,excluded:[{index:34,name:'空间占位球'}],
 variations:mountChoices.map(t=>({...t,...compileRig({...s,tool:{...s.tool,yaw:t.yaw}}).tool})),snapshots
}
if(bodyRig.some(t=>!(t.kg>0)||t.I.some(n=>!Number.isFinite(n))))throw Error('原始刚体参数不完整')
save('装配与动力学.json',JSON.stringify(json,null,2)+'\n')
csv('末端分组.csv',[['组名','装配实例','数量','材质或质量来源','等效密度_g_cm3','等效体积_cm3','质量_g','J5质心X_mm','J5质心Y_mm','J5质心Z_mm',...v6,'计量依据'],
 ...rows.map(g=>[g.name,g.instances.join(' / '),g.instances.length,g.material,g.density_g_cc,g.volume_cc?round(g.volume_cc):'',round(g.grams),...mm(g.com),...compact(g.I),g.note])])
const rawNames=JSON.parse(readFileSync(new URL('../assets/tool-audit.json',import.meta.url),'utf8')).occurrences
csv('末端实例.csv',[['编号','STEP 名称','分组','属性','质量_g','J5质心X_mm','J5质心Y_mm','J5质心Z_mm',...v6],
 ...rawNames.map(p=>{
  if(!p.included)return [p.instance,p.part,'不计入','占位体',0,...Array(9).fill('')]
  const g=rows.find(g=>g.id===p.group),m=g.members.find(m=>m.id===p.instance)
  return [m.id,p.part,g.name,g.material,round(m.kg*1000),...mm(m.pos),...compact(m.tensor)]
 })])
csv('关节扭矩分项.csv',[['快照','关节','功能','电机','角度_deg','空载_Nm','外载贡献_Nm','重力_Nm','平动_Nm','角加速_Nm','陀螺_Nm','电机等效惯量项_Nm','总扭矩_Nm','持续额定_Nm','额定占比_pct','峰值参考_Nm','峰值占比_pct','重算误差_Nm'],
 ...snapshots.flatMap(s=>s.jointsNm.map(t=>[s.name,t.joint,t.name,t.motor,round(t.deg),round(t.bare,9),round(t.payload,9),round(t.hold,9),
 ...[t.linear,t.angular,t.gyro,t.motorTerm].map(v=>t.mode===1?round(v,9):null),round(t.total,9),t.rated,t.ratedPct==null?null:round(t.ratedPct),t.peak,round(t.peakPct),t.residual]))])
csv('零件力矩明细.csv',[['快照','关节','统计层级','组名','质量_g','等效力臂_mm','重力_Nm','运动_Nm','合计_Nm'],
 ...snapshots.flatMap(s=>s.jointsNm.flatMap(t=>[...t.parts,...t.groups].map((p,i)=>[s.name,t.joint,i<t.parts.length?'整臂':'末端外载子项（不重复相加）',p.name,round(p.kg*1000),round(p.lever),round(p.hold,9),t.mode===1?round(p.total-p.hold,9):null,round(p.total,9)])))])
const head=['关节','功能','电机','持续额定_Nm','同向峰值_Nm','反向峰值_Nm','参考质量_g','说明']
csv('电机参数与口径.csv',[head,...axes.map((motor,i)=>['J'+i,joints[i],motor.model,motor.rated,motor.peak,i===2?im6014.opposite:motor.peak,motor.g,
 i===2?'厂家截图未提供持续额定值，待标定。':'达妙 2EC 手册参考，实物后缀待核。'])])
console.log(JSON.stringify({mass_kg:reconstructed.kg,com_m:reconstructed.com,parts:rows.length,poses:snapshots.length,zero:snapshots[0].jointsNm.map(t=>round(t.total))}))
