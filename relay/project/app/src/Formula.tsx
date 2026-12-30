import {useState} from 'react'
import {breakdown} from './breakdown.ts'
import {type Settings} from './loadRig.ts'
import {type LoadRow,percentages} from './loads.ts'
import {imEquivalent,motorNames} from './motors.ts'
import type {Frame} from './signal.ts'
import {joints} from './signal.ts'

function fmt(n:number){
  return Math.abs(n)<1e-10?'0':Math.abs(n)<.0001?n.toExponential(2):n.toFixed(5)
}

export function Formula({s,frame,row,i,select}:{s:Settings;frame:Frame;row:LoadRow;i:number;select:(i:number)=>void}){
  const [expanded,set]=useState(false)
  const [components,show]=useState(false)
  const x=breakdown(s,frame,row,i)
  const dynamic=row.mode===1
  const p=percentages(row,i)
  const val=(v:number)=>dynamic?fmt(v):'—'
  const groupMode=components&&x.groups.length>0
  const tool=x.groups.reduce((v,g)=>v+g.total,0)
  const parts=(groupMode?x.groups:x.parts).slice().sort((a,b)=>Math.abs(b.total)-Math.abs(a.total))
  const lines=expanded?parts:parts.slice(0,5)
  const terms=[['重力',fmt(x.hold)],['平动',val(x.linear)],['角加速',val(x.angular)],['陀螺',val(x.gyro)],['电机惯量',val(x.rotor)],['合计',fmt(x.total)]]
  return <div className="proof">
    <div className="mass-links" role="group" aria-label="核算关节">{motorNames.map((_,j)=>
      <button key={j} aria-pressed={i===j} onClick={()=>select(j)}>J{j} {joints[j]}</button>)}</div>
    <div className="term-grid" data-residual={x.residual}>{terms.map(([key,value])=>
      <div key={key}><small>{key}</small><b>{value}</b></div>)}</div>
    <p>J{i} · {motorNames[i]}，单位 N·m。{dynamic?'按这一帧的速度和加速度计算。':'本帧只计算重力，破折号表示未计入。'}逐组投影与连杆算法的差值 {x.residual<1e-10?'小于 10⁻¹⁰':x.residual.toExponential(3)} N·m。</p>
    <section className="load-sheet equation-card">
      <h3>J{i} 的关节扭矩</h3>
      <code>τ = Σ u · [ d × m(a − g) + Iα + ω × (Iω) ] / n + Jₑq q̈</code>
      <p>世界轴 u = ({x.axis.map(n=>+n.toFixed(5)).join(', ')})，受力质量 {x.kg.toFixed(4)} kg，外部传动比 n = {x.scale}。d 从关节轴心指向各组质心，g 沿世界 −Z，大小 9.80665 m/s²。</p>
      <details>
        <summary>展开质量、力臂和各项公式</summary>
        <p>质量 m = ρV，合成质心 C = Σmᵢcᵢ / Σmᵢ。相对 C 的偏移为 e 时，I = Σ [ R Iᵢ Rᵀ + mᵢ((e·e)E − eeᵀ) ]。E 为单位矩阵。</p>
        <p>重力项 τg = Σ u · [d × (−mg)] / n。带符号等效力臂 ℓ = u · [d × (0,0,1)]，重力项也等于 Σ mg₀ℓ / n。</p>
        <p>平动项 τa = Σ u · (d × ma) / n。a = a轴 + α × c + ω × (ω × c)，c 从所在线段原点指向质心。运动量在世界坐标下计算。</p>
        <p>角加速项 τα = Σ u · Iα / n。陀螺项 τω = Σ u · [ω × (Iω)] / n。二者取各组质心的世界惯量张量。</p>
        <p>{i===2?'J2 的电机附加项为 '+imEquivalent[s.imMode].toPrecision(8)+' kg·m² × '+(dynamic?fmt(row.acc[i])+' rad/s²':'关节角加速度')+'。截图输出惯量与转子折算值只选一项。':'本轴未单列内部转子附加项。外壳及随动零件按刚体计算。'}</p>
        <p>峰值占比 = |τ| / {p.peak} × 100%。{p.rated?'额定占比 = |τ| / '+p.rated+' × 100%。'+(i===2?'额定值来自自填。':''):'持续额定值待标定，额定占比暂不计算。'}外载贡献 = 同一帧含载扭矩 − 同一帧空载扭矩。</p>
      </details>
    </section>
    {x.groups.length>0&&<div className="load-chips proof-choice">
      <button aria-pressed={!groupMode} onClick={()=>show(false)}>全臂随动分组</button>
      <button aria-pressed={groupMode} onClick={()=>show(true)}>展开末端 {x.groups.length} 组</button>
      <small>外载贡献 {fmt(tool)} N·m</small>
    </div>}
    <div className="proof-title"><h3>{groupMode?'发射机构 5.0':'随动分组'} · {parts.length} 组</h3>
      {parts.length>5&&<button onClick={()=>set(!expanded)}>{expanded?'收起':'显示全部 '+parts.length+' 组'}</button>}</div>
    <div className="proof-rows"><table>
      <thead><tr><th>质量来源</th><th>质量 g</th><th>力臂 mm</th><th>重力</th><th>运动</th><th>合计 N·m</th></tr></thead>
      <tbody>{lines.map(t=><tr key={t.id}><th>{t.name}</th><td>{(t.kg*1e3).toFixed(1)}</td><td>{t.lever.toFixed(2)}</td>
        <td>{fmt(t.hold)}</td><td>{val(t.total-t.hold)}</td><td>{fmt(t.total)}</td></tr>)}</tbody>
    </table></div>
    <p>按合计绝对值排序。{groupMode?'各行相加得到外载贡献，已含在整臂合计中。':'表中每组已计入上方合计，J2 电机附加项单列。'}力臂正负按轴的右手方向。</p>
  </div>
}
