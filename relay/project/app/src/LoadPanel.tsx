import {useLayoutEffect,useMemo,useRef,useState,type CSSProperties} from 'react'
import {ArrowUpRight,ChartNoAxesCombined,Check,Calculator,Download,Gauge,Layers3,RotateCcw,Scale,SlidersHorizontal,Weight,X} from 'lucide-react'
import {bus} from './engine.ts'
import {saveCSV,saveProfile} from './bridge.ts'
import {IconBtn,tint} from './ui.tsx'
import {joints,palette,type Frame} from './signal.ts'
import {partData} from './partData.ts'
import {axes,im6014,motorNames} from './motors.ts'
import {importProfile,exportProfile,categorySums,initialSetup,keys,massOf,materials,type Material,type Settings} from './loadRig.ts'
import {type LoadRow,LoadStudy,loadCSV,percentages,reasons,summary,supported} from './loads.ts'
import plates from './plates.webp?inline'
import {withoutPayload} from './tool.ts'
import {Field,ToolPane,IMSettings} from './ToolPane.tsx'
import {Formula} from './Formula.tsx'
import './tool.css'

export type View='compare'|'detail'|'moments'|'model'|'mass'|'formula'
const tabs=[['detail','扭矩分解',Gauge],['formula','计算公式',Calculator],['compare','姿态对比',SlidersHorizontal],['moments','动作峰值',ChartNoAxesCombined],['model','末端载荷',Weight],['mass','零件质量',Layers3]] as const
const seconds=(t:number)=>t.toFixed(3)+' s'
function fmt(x:number,n=3){
  if(Math.abs(x)<.0000005)return '0'
  return Math.abs(x)<.001?x.toFixed(6):Math.abs(x)<.01?x.toFixed(4):x.toFixed(n)
}
function concise(x:number){
  const a=Math.abs(x)
  return a<.0000005?'0':a<.001?x.toExponential(1):a<.1?x.toFixed(3):a<1000?x.toFixed(2):x.toExponential(1)
}
const pct=(p:number)=>p<=1e-7?'0%':p<.01?'<0.01%':p>999?'>999%':+p.toFixed(p<1?2:1)+'%'
function status(row:LoadRow){return row.mode>1?reasons[row.mode]+' · 仅重力':reasons[row.mode]}
const title=(i:number)=>'J'+i+' '+motorNames[i]

export function LoadTabs({loads,set}:{loads:boolean;set:(v:boolean)=>void}){
  return <span className="joint-tabs" role="group" aria-label="关节数据">
    <button aria-pressed={!loads} onClick={()=>set(false)}>关节监视</button>
    <button aria-label="电机负载" aria-pressed={loads} onClick={()=>{
      if(!supported()){bus.toast('当前浏览器无法加载离线计算模块',true);return}
      set(true)
    }}><Gauge size={14}/>负载</button>
  </span>
}
export function LoadValue({row,i,onClick}:{row:LoadRow;i:number;onClick:()=>void}){
  const {peakPct,peak}=percentages(row,i)
  const total=row.v[i]
  const small=Math.abs(total)<.001&&Math.abs(total)>=.0000005
  return <button className={'load-value'+(peakPct>=100?' above':'')} onClick={onClick}
    aria-label={'分析 J'+i+' 电机负载'} data-nm={total} data-peak={peak} data-mode={row.mode}
    title={title(i)+' · '+status(row)+'\n重力 '+fmt(row.hold[i])+' N·m'+(row.mode===1?' · 运动 '+fmt(row.extra[i])+' N·m':'')+'\n输出 '+fmt(total)+' N·m · 峰值参考 '+peak+' N·m'}>
      <span className="load-sku">{motorNames[i]}</span>
      <strong data-tiny={small}>{small?'≈0':concise(total)}<small>N·m</small></strong>
      <span className="load-pct">{pct(peakPct)}<i><b style={{width:Math.min(100,peakPct)+'%'}}/></i></span>
  </button>
}
export function LoadFoot({row,grams,open}:{row:LoadRow;grams:number;open:(v:View)=>void}){
  return <div className="load-foot">
    <button onClick={()=>open('detail')} title={status(row)+'。百分比为参考峰值占比，非持续能力。'}>
      <i className={'dot '+(row.mode===1?'live':'')}/>{row.mode>1?'仅重力':reasons[row.mode]}估算 · 峰值占比</button>
    <button onClick={()=>open('model')} aria-label="设置末端载荷"><Weight size={12}/>{+grams.toFixed(1)} g</button>
  </div>
}

type SettingsPane={s:Settings;update:(v:Partial<Settings>)=>void}
function Payload({s,update,valid}:SettingsPane & {valid:boolean}){
  const file=useRef<HTMLInputElement>(null)
  const [message,report]=useState('')
  const load=async(f:File)=>{
    try{
      if(f.size>16000)throw Error('参数文件过大')
      update(importProfile(await f.text()))
      report('已读入参数，点击「应用参数」后生效。')
    }catch(e){report(e instanceof Error?e.message:'读取失败，原参数已保留。')}
  }
  const manual=(v:Partial<Settings>)=>update({...v,tool:{...s.tool,enabled:false}})
  return <>
    <div className="load-chips tool-modes">
      <button aria-pressed={s.tool.enabled} onClick={()=>update({tool:{...s.tool,enabled:true}})}>发射机构 5.0</button>
      <button aria-pressed={!s.tool.enabled} onClick={()=>manual({})}>自定义外载</button>
      <button onClick={()=>manual({payload:0,radius:0,centre:[0,0,-60]})}>清空外载</button>
      <button onClick={()=>manual({payload:250,centre:[40,0,-80],radius:25})}>试算 250 g 偏心件</button>
      <small>{s.tool.enabled?'STEP · 刚性随动':s.payload?'手动质量与重心':'空载'}</small>
    </div>
    {s.tool.enabled?<ToolPane s={s} update={update}/>:<>
    <section className="load-sheet">
      <h3>外载与重心</h3>
      <p>用 J5 轴心作原点，填写工具和物体的合并质量及重心。坐标随末端一起旋转。</p>
      <div className="mass-pair">
        <Field label="末端外载" prop="payload" value={s.payload} change={payload=>update({payload})} unit="g"/>
        <Field label="等效球半径" prop="radius" value={s.radius} change={radius=>update({radius})} unit="mm"/>
      </div>
      <div className="mass-trio">{['X','Y','Z'].map((axis,i)=><Field key={axis} label={'重心 '+axis} prop="coordinate" unit="mm"
        value={s.centre[i]} change={n=>update({centre:s.centre.map((v,j)=>i===j?n:v)})}/>)}</div>
      <p>半径为 0 时按质点计算。偏心件有助于观察 J5 随角度改变的重力矩。</p>
    </section>
    </>}
    <div className="load-layout tool-options">
    <IMSettings s={s} update={update}/>
    <section className="load-sheet">
      <h3>计算方式</h3>
      <div className="load-chips">{[true,false].map(v=><button key={String(v)} aria-pressed={s.dynamic===v} onClick={()=>update({dynamic:v})}>{v?'重力 + 运动':'只看重力'}</button>)}</div>
      <p>按原始时间拟合速度和加速度，回放倍速不改变扭矩。遇到跳变或采样不足，暂时只显示重力项。</p>
      <Field label="J5 外部传动比" value={s.ratio} prop="ratio" change={ratio=>update({ratio})} unit="∶ 1"/>
      <p>填电机输出转速与关节转速之比。暂按理想传动，不含摩擦与传动损耗。电机内置减速比已体现在输出端参数中。</p>
      <p>J4 绕前臂纵轴转动，J5 横向俯仰。M2006 随 J5 计重。</p>
    </section>
  </div>
    <div className="compare-tools profile-actions">
      <span role="status">{message||'保存一份参数，可在 Windows 和 Mac 之间复用。'}</span>
      <input ref={file} type="file" aria-label="选择负载参数文件" accept=".json,application/json" hidden
        onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)void load(f)}}/>
      <button onClick={()=>file.current?.click()}>导入参数</button>
      <button disabled={!valid} onClick={()=>saveProfile(exportProfile(s))}>导出参数</button>
    </div>
  </>
}

const sprites=[...new Set<number>(partData.map(g=>g.thumb))]
function Thumb({id}:{id:number}){
  const idx=sprites.indexOf(id)
  const style:CSSProperties={backgroundImage:'url("'+plates+'")',backgroundPosition:(idx%6*20)+'% '+Math.floor(idx/6)*20+'%'}
  return <i className="part-thumb" style={style} aria-hidden="true"/>
}
function Mass({s,update}:SettingsPane){
  const [link,choose]=useState(3)
  const [selected,pick]=useState(()=>partData.findIndex(g=>g.thumb===51))
  const selectedGroup=partData[selected],kind=s.kind[selected]??selectedGroup.kind
  const grams=s.grams[selected]
  const totals=categorySums(s)
  const ids=partData.map((_,i)=>i).filter(i=>partData[i].link===link)
  const reset=()=>{
    const grams={...s.grams},kind={...s.kind}
    delete grams[selected];delete kind[selected];update({grams,kind})
  }
  return <>
    <div className="mass-totals">
      {['驱动与 M2006','玻纤板','铝合金','打印件','其余件'].map((label,i)=>
        <div key={label}><small>{label}</small><strong>{Math.round(Object.values(totals)[i])} g</strong></div>)}
    </div>
    <div className="mass-props">
      <Field label="玻纤板厚" prop="plate" unit="mm" value={s.plate} change={plate=>update({plate})}/>
      <Field label="玻纤密度" prop="glass" unit="g/cm³" value={s.glass} change={glass=>update({glass})}/>
      <Field label="铝合金密度" prop="aluminium" unit="g/cm³" value={s.aluminium} change={aluminium=>update({aluminium})}/>
      <Field label="打印线材密度" prop="polymer" unit="g/cm³" value={s.polymer} change={polymer=>update({polymer})}/>
      <Field label="等效实心率" prop="fill" unit="%" value={s.fill} change={fill=>update({fill})}/>
    </div>
    <div className="mass-links" role="group" aria-label="随动部位">
    {[-1,0,1,2,3,4,5].map(i=><button key={i} aria-pressed={link===i} onClick={()=>{choose(i);pick(partData.findIndex(x=>x.link===i))}}>{i<0?'固定座':'随 J'+i}</button>)}
    </div>
    <div className="mass-body">
      <div className="mass-list" key={link}>{ids.map(i=>{
        const g=partData[i]
        return <button aria-pressed={selected===i} key={i} onClick={()=>pick(i)}>
          <Thumb id={g.thumb}/><span>{g.name}<small>{s.grams[i]!=null?'指定质量':materials[s.kind[i]??g.kind]}</small></span>
          <b>{massOf(i,s).toFixed(1)} g</b></button>
      })}</div>
      <section className="load-sheet part-sheet" key={selected}>
        <div className="part-heading"><Thumb id={selectedGroup.thumb}/><div><h3>{selectedGroup.name}</h3>
         <small>实体 {selectedGroup.ids.join('、')}</small></div></div>
        <p>{selectedGroup.note}{selectedGroup.thickness>0&&kind==='plate'?' CAD '+selectedGroup.thickness+' mm，估算按 '+s.plate+' mm。':''}</p>
        <div className="mass-pair">
          <label className="mass-input">估算材质
            <select aria-label="估算材质" value={kind} disabled={kind==='im'||kind==='m2006'}
              onChange={e=>{const grams={...s.grams};delete grams[selected];update({kind:{...s.kind,[selected]:e.target.value as Material},grams})}}>
              {keys.filter(k=>k===kind||!['im','m2006'].includes(k)).map(k=><option value={k} key={k}>{materials[k]}</option>)}
            </select>
          </label>
          <Field label="整组质量" prop="mass" unit="g" value={grams??+massOf(selected,s).toFixed(2)}
            change={g=>update({grams:{...s.grams,[selected]:g}})}/>
        </div>
        <div className="mass-reset"><small>{grams!=null?'已指定质量，密度不再影响此组':'按'+(kind==='im'||kind==='m2006'?'厂家参数':'体积与材料')+'估算'}</small>
          <button onClick={reset}><RotateCcw size={12}/>恢复此组</button></div>
      </section>
    </div>
    <p>等效实心率包含外壳、顶底层和内部填充。分组按随动关系划分，另计两台 8009、三台 4340。隐藏电机外形不改变质量。</p>
  </>
}
function Detail({row,axis,select,baseline,open}:{open:(view:View)=>void;row:LoadRow;axis:number;select:(k:number)=>void;baseline:LoadRow}){
  const i=axis,ref=percentages(row,i)
  return <>
    <div className="load-table" aria-label="六轴扭矩分解">
      <div className="load-hd"><span>输出端</span><span>重力</span><span>运动</span><span>合计 N·m</span><span>额定占比</span><span>峰值占比</span></div>
      {axes.map((_,j)=>{
        const p=percentages(row,j)
        return <button key={j} aria-pressed={i===j} onClick={()=>select(j)} style={tint(palette[j])} data-axis={j}>
          <span><i/>{title(j)}</span>
          <span>{fmt(row.hold[j])}</span>
          <span>{row.mode===1?fmt(row.extra[j]):'—'}</span>
          <strong>{fmt(row.v[j])}</strong>
          <span className={(p.ratedPct??0)>=100?'above':''}>{p.ratedPct==null?'待标定':(j===2?'自填 ':'')+pct(p.ratedPct)}</span>
          <span className={p.peakPct>=100?'above':''}>{pct(p.peakPct)}</span>
        </button>
      })}
    </div>
    <div className="axis-details" style={tint(palette[i])}>
      <div><h3>J{i} · {joints[i]}</h3><small>{axes[i].model}</small></div>
      <div><small>外载贡献</small><strong>{fmt(row.v[i]-baseline.v[i])} N·m</strong></div>
      <div><small>输出转速</small><strong>{row.mode===1?(row.speed[i]*30/Math.PI).toFixed(2)+' rpm':'—'}</strong></div>
      <div><small>峰值参考</small><strong>{ref.peak} N·m</strong></div>
    </div>
    <p>{i===2?
      (ref.rated?'J2 使用自填额定扭矩 '+ref.rated+' N·m。':'宇树 IM6014 官方表未列持续额定扭矩。')+'同向峰值 31.7、反向 34.4 N·m。'+(ref.peak===im6014.opposite?'本帧反向。':Math.abs(row.speed[i])<=.001?'近静止或方向未知，用较小值参考。':'本帧同向。'):
      i===4?'J4 是双板之间的纵向 4340，驱动腕座和整个 J5 组件滚转。':
      i===5?'J5 是靠近 M2006 的横向 4340，负载按外部传动比折算。M2006 只计随动质量与惯量。':
      i===0?'底座旋转轴与重力平行，静止时重力矩为 0。加速或制动时仍会产生扭矩。':
      '达妙系列采用 2EC 手册值，实际版本待核。额定 '+ref.rated+' N·m。'}
      正负号按预览轴向。外载贡献已包含在合计中。</p>
    <div className="load-chips">
      <button onClick={()=>open('formula')}>查看 J{i} 公式与代入值</button>
      <button onClick={()=>{open('model');if(i===2)requestAnimationFrame(()=>document.querySelector('.im-settings')?.scrollIntoView({block:'center'}))}}>{i===2?'设置 J2 额定值与惯量':'查看载荷与惯量'}</button>
    </div>
  </>
}
// A reference stores only angles. Re-evaluate both poses against identical mass assumptions.
let reference:number[]|undefined
function Compare({frame,settings,select,axis}:{frame:Frame;settings:Settings;select:(i:number)=>void;axis:number}){
  const [ref,set]=useState(reference)
  const baseline=ref??[0,0,0,0,0,0]
  const stat=new LoadStudy({...settings,dynamic:false})
  const before=stat.row([{t:0,v:baseline}],0)
  const now=stat.row([frame],0)
  return <>
    <div className="compare-tools">
      <strong>{ref?'已记录姿态':'零位'}　与　当前姿态</strong>
      <button onClick={()=>{reference=[...frame.v];set(reference)}}>记下当前姿态</button>
      <button onClick={()=>{reference=undefined;set(undefined)}} disabled={!ref}>改用零位</button>
    </div>
    <div className="load-table compare-table">
      <div className="load-hd"><span>输出端</span><span>参考角度</span><span>当前角度</span><span>参考 N·m</span><span>当前 N·m</span><span>幅值变化</span></div>
      {axes.map((_,i)=>{
        const change=Math.abs(now.v[i])-Math.abs(before.v[i])
        return <button key={i} style={tint(palette[i])} onClick={()=>select(i)} aria-pressed={axis===i}>
          <span><i/>{title(i)}</span><span>{baseline[i].toFixed(1)}°</span><span>{frame.v[i].toFixed(1)}°</span>
          <span>{fmt(before.v[i])}</span><strong>{fmt(now.v[i])}</strong><span>{change>.0000005?'+':''}{fmt(change)}</span>
        </button>
      })}
    </div>
    <p>两种姿态均使用当前质量和外载，表中只比较静止时的重力矩。幅值变化为当前绝对值减去参考绝对值，正值表示需要更大的保持扭矩。</p>
    <p>点击「记下当前姿态」，关闭面板后移动关节或切换回放帧，再回到这里比较。参考姿态在本次会话内保留。</p>
  </>
}

function Peaks({rows,pick,clip}:{rows:LoadRow[];pick:(k:number,t:number)=>void;clip:boolean}){
  const data=summary(rows)
  if(!data)return <p>还没有可分析的样本。</p>
  return <>
    <p>{clip?'整段回放':'最近采样'} · {seconds(rows[0].t)} 至 {seconds(rows.at(-1)!.t)} · {rows.length} 帧，{data.dynamic} 帧包含运动项。</p>
    <div className="load-table peak-table">
      <div className="load-hd"><span>输出端</span><span>峰值 N·m</span><span>均方根</span><span>最高占比</span><span>峰值时刻</span></div>
      {data.peaks.map(({max,highest,rms},i)=>
        <button key={i} style={tint(palette[i])} onClick={()=>pick(i,max.t)}
          title={clip?'暂停并跳到此轴最大绝对扭矩帧':'查看这一帧的六轴分解'} aria-label={'查看 J'+i+' 峰值时刻'}>
          <span><i/>{title(i)}</span><strong>{fmt(max.v[i])}</strong><span>{fmt(rms)}</span>
          <span>{pct(percentages(highest,i).peakPct)}</span>
          <span>{seconds(max.t)}<ArrowUpRight size={13}/></span>
        </button>)}
    </div>
    <p>按最大绝对扭矩选帧，符号表示方向。均方根按时间加权。最高占比按各帧的参考峰值计算。{clip?'点击行可跳转回放。':'点击行可查看对应时刻的快照。'}</p>
    {data.dynamic<rows.length&&<p>有 {rows.length-data.dynamic} 帧只计算重力。这里的峰值只代表可估算的帧。</p>}
  </>
}
export function LoadDialog({start,axis,row,study,clip,close,select,seek}:{
  start:View;axis:number;row:LoadRow;study:LoadStudy;clip?:Frame[];close:()=>void;select:(k:number)=>void;seek?:(t:number)=>void
}){
  const ref=useRef<HTMLDialogElement>(null)
  const [view,open]=useState(start)
  const [draft,edit]=useState(study.settings)
  const [restore,confirm]=useState(false)
  const [frames]=useState(()=>{
    if(clip)return clip
    const frames=bus.samples.filter(f=>f.t>=0).slice(-3000)
    if(bus.last!==frames.at(-1)){
      if(frames.at(-1)?.t===bus.last.t)frames.pop()
      frames.push(bus.last)
    }
    return frames
  })
  const [index,set]=useState(()=>{
    const chosen=frames.findIndex(f=>f.t===row.t)
    return chosen===-1?frames.length-1:chosen
  })
  const [pending,queue]=useState<number|null>(null)
  const update=(change:Partial<Settings>)=>{confirm(false);edit(old=>({...old,...change}))}
  const preview=useMemo(()=>new LoadStudy(draft),[draft])
  const sample=preview.row(frames,index)
  const base=useMemo(()=>preview.rig.tool.grams?new LoadStudy(withoutPayload(draft)):preview,[draft,preview])
  const dirty=study.settings!==draft
  const total=preview.rig.total
  const grams=preview.rig.tool.grams
  const valid=!draft.tool.enabled||(grams>0&&grams<=50000)
  const save=()=>{
    if(dirty&&!bus.configureLoad(draft))bus.toast('已在本次会话应用，当前环境不支持保存设置',true)
    if(pending!==null)seek?.(pending)
    close()
  }
  const pick=(k:number,t:number)=>{
    select(k)
    if(clip&&!dirty){seek?.(t);close();return}
    if(clip)queue(t)
    set(frames.findIndex(f=>f.t===t))
    open('detail')
  }
  useLayoutEffect(()=>{
    const dialog=ref.current!
    dialog.showModal()
    if(clip)seek?.(frames[index].t)
    return ()=>dialog.close()
  },[])
  useLayoutEffect(()=>{ref.current?.querySelector('.load-content')?.scrollTo(0,0)},[view])
  return <dialog className="modal load-dialog" ref={ref} aria-labelledby="load-title"
    onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===ref.current)close()}}>
    <div className="load-inside">
      <header>
        <div><h2 id="load-title"><Scale size={20}/>电机负载分析</h2>
          <small>{clip?'回放':'工作台'}快照　{seconds(sample.t)}　{status(sample)}</small></div>
        <IconBtn label="关闭负载分析" icon={X} onClick={close}/>
      </header>
      <div className="load-views" role="group" aria-label="负载分析视图">
        {tabs.map(([key,label,Icon])=><button key={key} data-view={key} aria-pressed={view===key}
          onClick={()=>{open(key);confirm(false)}}><Icon size={15}/>{label}</button>)}
      </div>
      <div className="load-content">
        <div className="load-stats">
          <div><small>总质量估算</small><strong>{total.toFixed(3)} kg</strong></div>
          <div><small>随动质量</small><strong>{preview.rig.moving.toFixed(3)} kg</strong></div>
          <button onClick={()=>open('model')}><small>{draft.tool.enabled?"发射机构 5.0":"已含外载"}</small><strong>{+grams.toFixed(1)} g</strong></button>
          <div><small>J{axis} {view==='compare'?'重力矩':'输出扭矩'}</small><strong>{fmt(view==='compare'?sample.hold[axis]:sample.v[axis])} N·m</strong></div>
        </div>
        {!valid&&<p role="alert" className="tool-invalid">装配总质量需大于 0 且不超过 50 kg。请修正参数或清空外载。</p>}
        {view==='formula'&&<Formula s={draft} frame={frames[index]} row={sample} i={axis} select={select}/>}
        {view==='detail'&&<Detail row={sample} open={open} axis={axis} select={select} baseline={base.row(frames,index)}/>}
        {view==='compare'&&<Compare frame={frames[index]} settings={draft} axis={axis} select={select}/>}
        {view==='moments'&&<Peaks rows={preview.series(frames)} clip={!!clip} pick={pick}/>}
        {view==='model'&&<Payload s={draft} update={update} valid={valid}/>}
        {view==='mass'&&<Mass s={draft} update={update}/>}
        <p className="load-warning">离线估算 · {draft.dynamic&&draft.imMode!=='off'?'仅 J2 单列电机惯量。 ':'未加电机转子项。 '}未计线缆、摩擦、接触力与传动间隙。不可作为实机承载限值。</p>
      </div>
      <footer>
        <button className="load-reset" onClick={()=>{if(!restore){confirm(true);return}edit(initialSetup());confirm(false)}}><RotateCcw size={14}/>{restore?'确认重置全部参数':'重置参数'}</button>
        <button className="secondary" disabled={!valid} title={dirty?'按当前试算参数导出':'导出当前片段的扭矩估算'}
          onClick={()=>saveCSV(loadCSV(frames,preview),true)}><Download size={14}/>导出负载 CSV</button>
        <button className="primary" disabled={!valid} onClick={save}><Check size={15}/>{dirty?(pending==null?'应用参数':'应用并跳转'):'完成'}</button>
      </footer>
    </div>
  </dialog>
}
