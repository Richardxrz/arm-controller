import {createRoot} from 'react-dom/client'
import {useLayoutEffect,useEffect,useMemo,useState,useRef} from 'react'
import {Boxes,ChevronDown,Download,Focus,Grid2x2,Info,Layers,Minus,Pause,Play,Plus,RotateCcw,Scan,Upload,X,Crosshair,PanelRight,ArrowUpRight,Repeat2} from 'lucide-react'
import {Brand,IconBtn} from '../src/ui.tsx'
import {clipDemo,findFrame,fmt,joints,parseCSV,type Frame} from '../src/signal.ts'
import {mounts,catalogue,properties,im6014} from '../src/motors.ts'
import {offsets} from '../src/model.ts'
import {evaluate,exportMass,withShoulder,standard} from './physical.ts'
import {createAssembly} from './scene.ts'
import './han.css'
import '../src/style.css'
import './sheet.css'

const demo=clipDemo()
const asMM=(meters:number)=>{
  const x=Math.round(1e4*meters)/10
  return x.toFixed(1)
}
const viewNames=['斜视','正视','侧视','俯视']
function download(data:string,four:boolean){
  const uri=URL.createObjectURL(new Blob([data],{type:'text/csv;charset=utf-8'}))
  const a=document.createElement('a')
  a.href=uri;a.download=four?'Relay-mass-4.csv':'Relay-mass-5.csv'
  document.body.append(a);a.click();a.remove()
  setTimeout(()=>URL.revokeObjectURL(uri),5000)
}

function Notes({close}:{close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{const e=ref.current!;e.showModal();return ()=>e.close()},[])
  return <dialog aria-label="估算说明" ref={ref} className="a-dialog" onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===ref.current)close()}}>
    <section><header><h2>估算说明</h2><IconBtn label="关闭说明" icon={X} onClick={close}/></header>
    <h3>选哪些电机</h3><p>四台组合含底部 J0 和 J3、J4、J5。五台组合按交接记录另加肩部 J1。两种组合都保留 J2 模型，不计入它的质量。</p>
    <h3>如何阅读质心</h3><p>橙色十字只表示所选电机的合成质心。数值使用原模型基坐标，Z 向上。连杆、末端工装、线束及负载未计入，不能用于判断整臂平衡。分解视图固定底座，只挪动部分壳体用于查看，计算始终按装配位置。</p>
    <h3>如何阅读惯量</h3><p>每台电机按均匀实心圆柱近似，质心在轴线中点。按位姿旋转各惯量张量，再用平行轴定理平移到合成质心。导出单位为米、千克、千克平方米，交叉项沿用惯量张量符号。没有推算转子惯量或转矩限值。</p>
    <h3>型号与来源</h3><p>尺寸和性能取达妙 -2EC 说明书 V1.0 第 8 页的 24 V 数据。后缀与安装偏移待核，形状仅供离线参照。手册链接需要联网，应用不会自动访问。</p>
    <div className="source-row">{Object.values(catalogue).map(s=><a href={s.manual} key={s.model} target="_blank" rel="noreferrer">{s.model}<ArrowUpRight size={14}/></a>)}</div>
    </section>
  </dialog>
}

function Caption({id,mask}:{id:number;mask:number}){
  const drive=mounts.find(x=>x.joint===id)
  if(!drive)return <div className="part-spec"><h3>J2 · 宇树 IM6014</h3><p>{im6014.model}　Ø65 × 60 mm　535 g</p><p>空载 54.2 rad/s（60 V）。同向 / 反向峰值分别为 31.7 / 34.4 N·m。官网未列持续额定值。</p><p>沿用原预览件。装配检视只统计新增包络，工作台负载已另计 J2。</p></div>
  const s=catalogue[drive.sku]
  const axial=properties(drive).axial
  return <div className="part-spec">
    <div className="row"><h3>J{id} · {s.model}</h3><span className="part-note">{mask&(1<<id)?'24 V 参考':'未计入'}</span></div>
    <dl>
      <div><dt>外径 × 轴长</dt><dd>{s.mm} × {s.depth} mm</dd></div>
      <div><dt>额定 / 峰值转矩</dt><dd>{s.rated} / {s.peak} N·m</dd></div>
      <div><dt>{id===4?'沿梁距 J3 轴心':'沿 '+drive.axis+' 轴偏移'}</dt><dd>{id===4?'79.65':drive.offset>0?'+'+drive.offset:drive.offset} mm</dd></div>
      <div><dt>轴向惯量估计</dt><dd>{axial.toFixed(7)} kg·m²</dd></div>
    </dl>
    <p>{drive.note}</p>
  </div>
}
function Trail({frames,mask}:{frames:Frame[];mask:number}){
  const paths=useMemo(()=>{
    const step=Math.max(1,Math.floor(frames.length/500))
    const points=frames.filter((_,i)=>i%step===0||i===frames.length-1)
    const series=points.map(f=>evaluate(f.v,mask,offsets).center)
    const duration=frames.at(-1)!.t
    return [0,1,2].map(k=>{
      let lo=Infinity,hi=-Infinity
      for(const r of series){lo=Math.min(lo,r[k]);hi=Math.max(hi,r[k])}
      const span=Math.max(.015,hi-lo)
      return series.map((r,i)=>(i?'L':'M')+(points[i].t*1000/duration).toFixed(2)+' '+(19+29*k-(r[k]-(lo+hi)*.5)/span*21).toFixed(2)).join(' ')
    })
  },[frames,mask])
  return <svg aria-hidden="true" className="trace-lines" viewBox="0 0 1000 96" preserveAspectRatio="none">
    {[0,1,2].map(k=><g key={k}><path d={'M0 '+(19+29*k)+'H1000'} stroke="#dce3ea"/><path d={paths[k]} stroke={['#9d5436','#198065','#24649f'][k]} strokeWidth="1.45"/></g>)}
  </svg>
}
function Assembly(){
  const [id,select]=useState(0),[mask,setMask]=useState(withShoulder)
  const [frames,load]=useState(demo),[name,title]=useState('六轴联动演示')
  const [play,run]=useState(false),[time,seek]=useState(0)
  const [direction,orient]=useState(0),[revision,renew]=useState(0)
  const [showCenter,show]=useState(true),[closeup,detail]=useState(false),[explode,separate]=useState(false)
  const [grid,toggleGrid]=useState(true),[notes,explain]=useState(false)
  const [notice,inform]=useState(''),[error,fail]=useState('')
  const view=useRef<HTMLDivElement>(null),file=useRef<HTMLInputElement>(null)
  const api=useRef<ReturnType<typeof createAssembly>|null>(null)
  const position=useRef(0)
  const duration=frames.at(-1)!.t,index=findFrame(frames,time),pose=frames[index]
  const mass=useMemo(()=>evaluate(pose.v,mask,offsets),[pose,mask])
  const update=(t:number)=>{position.current=t;seek(t)}
  const rewind=()=>{orient(0);detail(false);renew(n=>n+1)}
  const restore=()=>{run(false);load(demo);title('六轴联动演示');update(0);select(0);show(true);separate(false);toggleGrid(true);setMask(withShoulder);rewind();inform('')}
  const choose=(i:number)=>{
    if(i===1&&mask===standard)detail(false)
    select(i)
  }
  useLayoutEffect(()=>{
    try{
      api.current=createAssembly(view.current!,select)
      view.current!.dataset.mode=api.current.mode
    }catch{fail('当前环境无法绘制模型，仍可查看参数与导出。')}
    return ()=>api.current?.dispose()
  },[])
  useLayoutEffect(()=>api.current?.set({angles:pose.v,mask,selected:id,closeup,explode,showCenter,center:mass.center,direction,revision,grid}),
    [pose,id,mask,closeup,explode,showCenter,mass,direction,revision,grid])
  useEffect(()=>{
    if(!play)return
    let frame=0,last=performance.now()
    const advance=(n:number)=>{
      const dt=Math.min(.25,Math.max(0,(n-last)*.001))
      last=n
      const next=Math.min(duration,position.current+dt)
      if(!document.hidden)update(next)
      if(next>=duration)run(false)
      else frame=requestAnimationFrame(advance)
    }
    const pause=()=>{if(document.hidden)run(false)}
    document.addEventListener('visibilitychange',pause)
    frame=requestAnimationFrame(advance)
    return ()=>{cancelAnimationFrame(frame);document.removeEventListener('visibilitychange',pause)}
  },[play,duration])
  useEffect(()=>{
    if(!notice)return
    const token=setTimeout(()=>inform(''),4500)
    return ()=>clearTimeout(token)
  },[notice])
  const read=async(input:File)=>{
    run(false)
    try{
      if(input.size>2000000)throw Error('请选择小于 2 MB 的 Relay 轨迹')
      const clip=parseCSV(await input.text())
      load(clip);title(input.name);update(0);rewind();inform('已载入 '+clip.length+' 帧')
    }catch(e){inform(e instanceof Error?e.message:'无法打开文件')}
  }
  const m=mounts.find(m=>m.joint===id),included=Boolean(mask&(1<<id))
  const composition=mask===withShoulder
  return <main className="review">
    <header className="review-head">
      <div className="row"><Brand/><i/><h1>电机装配检视</h1><span className="offline">离线估算</span></div>
      <div className="head-tools">
        <button title="导入 Relay 六轴 CSV" onClick={()=>file.current?.click()}><Upload size={16}/>导入<span>轨迹</span></button>
        <input ref={file} type="file" hidden accept=".csv,text/csv" onChange={e=>{const a=e.target.files?.[0];e.target.value='';if(a)void read(a)}}/>
        <button className="export-btn" onClick={()=>{download(exportMass(frames,mask,offsets),!composition);inform('已生成 '+frames.length+' 行电机质量属性')}}><Download size={16}/>导出<span>估算</span></button>
        <IconBtn label="估算说明" icon={Info} size={18} onClick={()=>{run(false);explain(true)}}/>
      </div>
    </header>
    <section className="review-left">
      <article className="sheet-view">
        <div className="mount-point" ref={view} onDoubleClick={()=>detail(v=>!v)}/>
        <svg className="dash-lines" aria-hidden="true">{mounts.map(m=><line key={m.joint} data-guide={m.joint}/>)}</svg>
        <div className="part-target" hidden><span>J{id}　{m?.sku??'IM6014'}</span></div>
        <div className="mass-target" hidden><span>电机质心</span></div>
        <div className="cam-tools">
          <div className="cam-set">
            <div className="cam-select"><select value={direction} aria-label="观察方向" onChange={e=>{orient(Number(e.target.value));renew(x=>x+1)}}>{viewNames.map((s,k)=><option key={s} value={k}>{s}</option>)}</select><ChevronDown size={14}/></div>
            <IconBtn label="网格" icon={Grid2x2} active={grid} onClick={()=>toggleGrid(!grid)}/>
            <IconBtn label="重置视角" icon={RotateCcw} onClick={rewind}/>
          </div>
          <div className="cam-set">
            <button aria-pressed={explode} onClick={()=>separate(!explode)}><Layers size={16}/>{explode?'合拢':'分解'}</button>
            <button aria-pressed={showCenter} onClick={()=>show(!showCenter)}><Crosshair size={16}/>质心</button>
          </div>
        </div>
        <div className="scale-tools">
          <IconBtn label="放大" icon={Plus} onClick={()=>api.current?.zoom(1.23)}/>
          <IconBtn label={closeup?'查看全臂':'查看局部'} icon={closeup?Scan:Focus} active={closeup} onClick={()=>detail(!closeup)}/>
          <IconBtn label="缩小" icon={Minus} onClick={()=>api.current?.zoom(1/1.23)}/>
        </div>
        <div className="true-scale"/>
        <span className="guide-hint">{explode?'分解仅用于观察，按原位估算':'拖动旋转　·　滚轮缩放　·　双击查看局部'}</span>
        {error&&<div className="no-model">{error}</div>}
      </article>
      <article className="trajectory">
        <div className="timeline-head">
          <button className="runner" title={play?'暂停':'播放'} aria-label={play?'暂停':'播放'} onClick={()=>{if(!play&&time>=duration)update(0);run(!play)}}>{play?<Pause size={16} fill="currentColor"/>:<Play size={16} fill="currentColor"/>}</button>
          <strong title={name}>{name}</strong><span className="title-caption">电机质心分量 · 各轴独立缩放</span>
          <span className="readout">{fmt(time)} <i>/ {fmt(duration)}</i></span>
          <IconBtn label="恢复演示" icon={Repeat2} onClick={restore}/>
        </div>
        <div className="trace-row">
          <div className="trace-axes"><span>X</span><span>Y</span><span>Z</span></div>
          <div className="trace-area">
            <Trail frames={frames} mask={mask}/>
            <div className="time-hand" style={{left:(100*time/duration)+'%'}}/>
            <input type="range" title="拖动查看轨迹" aria-label="轨迹进度" min="0" max={duration} value={time} step=".001"
              onPointerDown={()=>run(false)} onChange={e=>{run(false);update(Number(e.target.value))}}/>
          </div>
        </div>
      </article>
    </section>
    <aside className="parts-side">
      <div className="parts-head row"><h2><Boxes size={18}/>电机清单</h2>
        <div className="option-switch" role="group" aria-label="电机组合">
          <button aria-pressed={!composition} onClick={()=>setMask(standard)}>四台</button>
          <button aria-pressed={composition} onClick={()=>setMask(withShoulder)}>五台含 J1</button>
        </div>
      </div>
      <div className="part-table">
        <div className="part-row part-label"><span>关节</span><span>型号</span><span>质量</span><span>转角</span></div>
        {joints.map((title,i)=>{
          const m=mounts.find(d=>d.joint===i)
          return <button key={i} className="part-row" aria-label={'检视 J'+i+' '+title} aria-pressed={id===i} onClick={()=>choose(i)}>
            <span><b>J{i}</b>{title}</span><span>{m?m.sku:'IM6014'}</span><span>{m&&(mask&(1<<i))?catalogue[m.sku].g+' g':'—'}</span><span>{pose.v[i].toFixed(1)}°</span>
          </button>
        })}
      </div>
      <Caption id={id} mask={mask}/>
      <button className="see-detail" onClick={()=>detail(!closeup)}>{closeup?<Scan size={15}/>:<Focus size={15}/>}{closeup?'查看全臂':'定位 J'+id+' '+(included?'电机':'安装位')}</button>
      <section className="mass-block">
        <div className="row"><h2><Crosshair size={17}/>电机合成质心</h2><b>{mass.kg.toFixed(3)} kg</b></div>
        <div className="center-values">{['X','Y','Z'].map((l,i)=><div key={l}><span>{l} / mm</span><strong>{asMM(mass.center[i])}</strong></div>)}</div>
        <p>只计所选{composition?'五':'四'}台电机，不含连杆、J2 和负载。模型后缀、安装位置待核。请勿用于控制或加工。</p>
        <button className="assumptions" onClick={()=>{run(false);explain(true)}}><PanelRight size={14}/>计算说明与手册</button>
      </section>
    </aside>
    {notice&&<div role="status" className="review-toast">{notice}</div>}
    {notes&&<Notes close={()=>explain(false)}/>}
  </main>
}
createRoot(document.getElementById('root')!).render(<Assembly/>)
