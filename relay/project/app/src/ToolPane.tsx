import {useLayoutEffect,useRef,useState} from 'react'
import {RotateCcw} from 'lucide-react'
import {schema,valid,type Settings} from './loadRig.ts'
import {MountPreview} from './MountPreview.tsx'
import {stepProperties,mountChoices,substitutions,toolMaterials,type Attachment,type Stock} from './tool.ts'
import {im6014,imEquivalent,type RotorMode} from './motors.ts'

interface FieldProps{
  label:string; value:number; unit:string; prop:keyof typeof schema; change:(v:number)=>void
}
export function Field({label,value,unit,prop,change}:FieldProps){
  const ref=useRef<HTMLInputElement>(null)
  useLayoutEffect(()=>{
    const el=ref.current!
    if(document.activeElement!==el || el.valueAsNumber!==value)el.value=String(value)
  },[value])
  return <label className="mass-input">{label}<span><input ref={ref} aria-label={label} type="number" inputMode="decimal" required
    min={schema[prop][0]} max={schema[prop][1]} step="any" defaultValue={value}
    onChange={e=>{const x=e.target.valueAsNumber;if(valid(x,prop))change(x)}}
    onBlur={e=>{if(!valid(e.target.valueAsNumber,prop))e.target.value=String(value)}}
    onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/><small>{unit}</small></span></label>
}


type Props={s:Settings;update:(v:Partial<Settings>)=>void}
const names=['XX','XY','XZ','YY','YZ','ZZ']
const tiny=(x:number)=>Math.abs(x)<1e-15?'0':x.toExponential(5)
export function ToolPane({s,update}:Props){
  const [chosen,choose]=useState(2)
  const [show,set]=useState<'mount'|'parts'|'position'|'tensor'>('mount')
  const t=s.tool
  const change=(v:Partial<Attachment>)=>update({tool:{...t,...v}})
  const result=stepProperties(s)
  const row=result.rows[chosen]
  const {group,kind,density}=row
  const id=group.id
  const reset=(choice?:string)=>{
    const mass={...t.mass},stock={...t.stock}
    delete mass[id]
    delete stock[id]
    if(choice&&substitutions.includes(choice as Stock)&&choice!==group.kind)stock[id]=choice as Stock
    change({mass,stock})
  }
  const {grams,centre,tensor,scale,rotor}=result
  const many=rotor[0]
  return <section className="tool-sheet" aria-label="发射机构 5.0 刚体属性">
    <div className="step-ribbon">
      <div><small>发射机构 5.0 · {t.weighed?'总重校准':'质量估计'}</small><strong data-tool-grams={grams}>{grams.toFixed(2)} g</strong></div>
      {centre.map((v,i)=><div key={i}><small>J5 质心 {'XYZ'[i]}</small><strong data-com={i}>{v.toFixed(3)} mm</strong></div>)}
    </div>
    <div className="mass-links tool-links" role="group" aria-label="组件属性">
      {([['mount','接口与朝向'],['parts','分组与材质'],['position','称重与位置'],['tensor','惯量张量']] as const).map(([key,name])=>
        <button key={key} onClick={()=>set(key)} aria-pressed={show===key}>{name}</button>)}
    </div>
    {show==='mount'&&<MountPreview t={t} change={change}/>}
    {show==='parts'&&<div className="mass-body">
      <div className="mass-list tool-list">{result.rows.map(({group:g,kind:k,grams},i)=>
        <button key={g.id} aria-pressed={chosen===i} onClick={()=>choose(i)}>
          <span>{g.name}<small>{g.indices.length} 件 · {t.mass[g.id]!=null?'指定质量':toolMaterials[k]}</small></span>
          <b>{(grams*scale).toFixed(1)} g</b></button>)}</div>
      <section className="load-sheet" key={id}>
        <h3>{group.name}　<small>实例 {group.indices.join('、')}</small></h3>
        <p>{group.note}</p>
        <div className="mass-pair">
          <label className="mass-input">组材质
            <select aria-label="组材质" value={kind} disabled={group.kind==='reference'} onChange={e=>reset(e.target.value)}>
              <option value={group.kind}>{toolMaterials[group.kind]}（原值）</option>
              {substitutions.filter(k=>k!==group.kind).map(k=><option key={k} value={k}>{toolMaterials[k]}</option>)}
            </select>
          </label>
          <Field label="组质量（称重前）" prop="mass" unit="g" value={t.mass[id]??+row.predicted.toFixed(3)}
             change={g=>change({mass:{...t.mass,[id]:g}})}/>
        </div>
        <div className="mass-reset">
          <small>{density!=null?row.volume.toFixed(2)+' cm³ × '+(+density.toFixed(4))+' g/cm³':group.kind==='reference'?'整机标称质量':kind==='mixed'?'多材料等效估计':group.param+' g/cm³ 等效'}　{t.mass[id]!=null?'已覆盖':''}</small>
          <button onClick={()=>reset()}><RotateCcw size={12}/>恢复此组</button>
        </div>
        <p>计入 {(row.grams*scale).toFixed(3)} g{t.weighed?'，整机称重系数 '+scale.toFixed(4):''}。{group.id==='motors'?'单台 '+many.g.toFixed(2)+' g，转子估计见「惯量张量」。':'改材质会清除本组指定质量。'}</p>
      </section>
    </div>}
    {show==='position'&&<div className="load-layout">
      <section className="load-sheet">
        <h3>整机称重</h3>
        <p>分组估计共 {result.nominal.toFixed(2)} g。录入实测总重后，所有组质量与惯量按同一比例调整，质心不变。</p>
        <Field label="实测总重" prop="payload" value={t.weighed} change={weighed=>change({weighed})} unit="g"/>
        <p>填 0 恢复分组估计。已知某个部件偏重时，优先在「分组与材质」修正该组。</p>
      </section>
      <section className="load-sheet">
        <h3>相对 J5 的位置修正</h3>
        <div className="mass-trio">{['X','Y','Z'].map((axis,i)=><Field key={axis} label={'平移 '+axis} prop="trim" unit="mm" value={t.shift[i]}
          change={n=>change({shift:t.shift.map((v,j)=>i===j?n:v)})}/>)}</div>
        <div className="mass-reset">
          <Field label="绕局部 Z 轴" prop="yaw" value={t.yaw} change={yaw=>change({yaw})} unit="°"/>
          <button onClick={()=>change({yaw:mountChoices[0].yaw,shift:[0,0,0]})}>复原对齐</button>
        </div>
        <p>以顶部对接锁紧母中心为原点。图形、质心与惯量同步变换。自定义偏移只用于离线估算。</p>
      </section>
    </div>}
    {show==='tensor'&&<div className="load-layout">
      <section className="load-sheet">
        <h3>绕组件质心 · kg·m²</h3>
        <p>用 J5 局部坐标轴表示。下三角与上三角对称，非对角项已含符号。</p>
        <dl className="tensor-list">{tensor.map((v,i)=><div key={i}><dt>I{names[i].toLowerCase()}</dt><dd>{tiny(v)}</dd></div>)}</dl>
      </section>
      <section className="load-sheet">
        <h3>裸电机 × {rotor.length} · 单台轴向估计</h3>
        <dl className="tensor-list">
          <div><dt>锁止整机</dt><dd>{tiny(many.body)} kg·m²</dd></div>
          <div><dt>转子部分</dt><dd>{tiny(many.spin)} kg·m²</dd></div>
        </dl>
        <Field label="假设转子质量占比" prop="fraction" unit="%" value={t.rotorFraction} change={rotorFraction=>change({rotorFraction})}/>
        <p>STEP 未单列转子，暂按圆环估算。转子已包含在整机中，不再叠加。{many.spin>many.body?'此假设超过整机估值，请复核质量占比。':''}</p>
      </section>
    </div>}
    <p>35 个实例按 18 组计重，排除 1 个占位球。组件随 J5 整体运动，内部按锁止处理。密度、板厚和打印实心率与「零件质量」联动。</p>
  </section>
}

export function IMSettings({s,update}:Props){
  return <section className="load-sheet im-settings">
    <h3>J2 · 宇树 IM6014</h3>
    <div className="mass-pair">
      <Field label="自填持续额定扭矩" prop="imRated" unit="N·m" value={s.imRated} change={imRated=>update({imRated})}/>
      <label className="mass-input">等效惯量来源
        <select aria-label="等效惯量来源" value={s.imMode} onChange={e=>update({imMode:e.target.value as RotorMode})}>
          <option value="table">截图输出惯量</option>
          <option value="reflected">转子按速比折算</option>
          <option value="off">仅刚体</option>
        </select>
      </label>
    </div>
    <p>{s.imRated>0?'额定占比使用自填的 '+s.imRated+' N·m。':'0 表示待标定。'}公开表中 {im6014.peak} 和 {im6014.opposite} N·m 都是峰值。持续额定值需厂家确认或独立标定。</p>
    <p>本次采用 {+imEquivalent[s.imMode].toFixed(10)} kg·m²。截图输出惯量与转子折算值不同，二者互斥，只影响运动项。</p>
  </section>
}
