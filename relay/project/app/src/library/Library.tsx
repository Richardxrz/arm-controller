import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {Box,Search,Star,FolderOpen,Upload,Trash2,Grid2x2,Scan,RotateCcw,TriangleAlert,Cuboid,SlidersHorizontal,X} from 'lucide-react'
import {IconBtn,PanelTitle} from '../ui.tsx'
import {bus} from '../engine.ts'
import {stepProperties} from '../tool.ts'
import {componentModel,builtin,parseEntry,listEntries,storeEntry,removeEntry,cachedLocally,refreshPreview,type Entry} from './catalog.ts'
import {filterModels,readStars,writeStars,type Dependency} from './manage.ts'
import {phaseLabels,type StepPhase} from './stepCache.ts'
import {describe,preview} from './preview.ts'
import type {LibraryModel,LibraryJoint} from './types.ts'
import './library.css'
import {QuickLook,useQuickLook} from '../QuickLook.tsx'
import {presets,ModelLook} from './ModelLook.tsx'

type Item=Entry & {temporary?:boolean}
const zero=(joint:LibraryJoint)=>Math.min(joint.max,Math.max(0,joint.min))
const fmt=(n:number)=>n.toLocaleString('zh-CN',{maximumFractionDigits:3,useGrouping:false})
function prepare(model:LibraryModel,id:string){
  const axes=model.joints.filter(j=>j.max>j.min)
  const values=axes.map(zero)
  axes.forEach((j,i)=>j.set(values[i]))
  return {model,id,axes,values,info:describe(model)}
}
const example=()=>prepare(builtin(),'builtin')
const explain=(reason:unknown)=>reason instanceof Error?reason.message:'无法解析，请核对文件格式和内容'
const formats=['斜视','正视','侧视','俯视']
const depLabels={ready:'已匹配',missing:'待补齐',ambiguous:'同名冲突',blocked:'外部引用',unsupported:'格式不支持',unused:'未使用'}
function DependencyList({rows}:{rows:Dependency[]}){
  const needed=rows.filter(row=>row.status!=='unused')
  const matched=needed.filter(row=>row.status==='ready').length
  return <details className="lib-dependencies" open={matched!==needed.length}>
    <summary>文件依赖 · {needed.length?'匹配 '+matched+' / '+needed.length:'无外部网格'}</summary>
    <p>只匹配本次预览引用的本地 STL。{matched!==needed.length?'请补齐或区分同名文件后，连同 URDF 重新导入。':''}</p>
    {rows.map((row,i)=><div key={i} data-status={row.status}>
      <b>{depLabels[row.status]}</b>
      <span>{row.reference}{row.count>1?' × '+row.count:''}
        {row.matches&&row.matches!==row.reference&&<small> → {row.matches}</small>}</span>
    </div>)}
  </details>
}

export function Library(){
  const [current,select]=useState(example)
  const {model,axes,values,info,id}=current
  const [entries,setEntries]=useState<Item[]>([])
  const [query,search]=useState('')
  const [stars,setStars]=useState(readStars)
  const [onlyStars,filterStars]=useState(false)
  const [volatileStars,warnStars]=useState(false)
  const matches=useMemo(()=>filterModels([...presets,...entries],query,onlyStars,stars),[entries,query,onlyStars,stars])
  const look=useQuickLook(matches)
  const [busy,working]=useState('')
  const [phase,progress]=useState<StepPhase|null>(null)
  const loader=useRef<AbortController|null>(null)
  const [message,notify]=useState('')
  const [deleting,confirm]=useState<Item|null>(null)
  const [drag,setDrag]=useState(false)
  const [grid,setGrid]=useState(true)
  const [wire,setWire]=useState(false)
  const [gpu,setGpu]=useState(true)
  const stage=useRef<HTMLDivElement>(null)
  const file=useRef<HTMLInputElement>(null)
  const inspector=useRef<HTMLElement>(null)
  const api=useRef<ReturnType<typeof preview>>(null)
  const loaded=useRef(false)
  const locked=useRef(false)
  const config=bus.loadStudy.settings
  const attributes=useMemo(()=>(id==='assembly'||id==='payload')?stepProperties(config):null,[config,id])
  const input=entries.find(e=>e.id===id)
  useLayoutEffect(()=>()=>{loader.current?.abort()},[])
  useEffect(()=>{
    if(loaded.current)return
    loaded.current=true
    listEntries().then(items=>{
      setEntries(now=>[...now,...items.filter(x=>!now.some(n=>n.id===x.id))])
    }).catch(()=>notify('无法读取本地模型库，仍可在本次会话中导入。'))
  },[])
  useLayoutEffect(()=>{
    try{
      api.current=preview(stage.current!,model,info)
    }catch{api.current=null}
    setGpu(!!api.current)
    return ()=>{api.current?.dispose();api.current=null}
  },[model,info])
  useLayoutEffect(()=>{api.current?.style(grid,wire)},[model,grid,wire])
  useEffect(()=>{if(inspector.current)inspector.current.scrollTop=0},[model])

  function toggleStar(key:string){
    const next=new Set(stars)
    if(stars.has(key))next.delete(key)
    else next.add(key)
    setStars(next)
    warnStars(!writeStars(next,new Set(entries.filter(item=>item.temporary).map(item=>item.id))))
  }
  function star(item:{id:string;name:string}){
    return <IconBtn icon={Star} className="lib-star" active={stars.has(item.id)} size={16}
      label={'收藏 '+item.name} disabled={!!busy} onClick={()=>{confirm(null);toggleStar(item.id)}}/>
  }
  function clearFilters(){search('');filterStars(false);confirm(null)}

  async function load(files:File[],prior?:Item){
    if(locked.current||!files.length)return
    locked.current=true;working(prior?'载入模型…':'解析模型…');notify('');confirm(null)
    const task=loader.current=new AbortController()
    try{
      const alternatives=prior?undefined:entries.filter(e=>e.format==='STEP').map(e=>e.files[0])
      const result=await parseEntry(files,task.signal,progress,alternatives)
      task.signal.throwIfAborted()
      const item:Item=prior??result.entry
      const next=prepare(result.model,item.id)
      loader.current=null;progress(null)
      if(!prior){
        working('保存本机副本…')
        try{await storeEntry(item)}
        catch{item.temporary=true;notify('本地存储不可用或空间不足。该模型仅保留到本次会话结束。')}
        setEntries(rows=>[item,...rows.filter(e=>e.id!==item.id)])
        clearFilters()
      }else if(!item.temporary&&item.format==='STEP'){
        working('准备本机预览…')
        try{await refreshPreview(item)}catch{/* Session reuse remains available. */}
      }
      select(next)
    }catch(err){if(!task.signal.aborted)notify(explain(err))}
    finally{loader.current=null;locked.current=false;working('');progress(null)}
  }
  async function erase(item:Item){
    if(locked.current)return
    locked.current=true;working('正在移除…');notify('')
    try{
      if(!item.temporary)await removeEntry(item.id)
      if(id===item.id)select(example())
      if(stars.has(item.id))toggleStar(item.id)
      setEntries(rows=>rows.filter(e=>e.id!==item.id))
      confirm(null)
    }catch{notify('未能移除本地副本，请重试。')}
    finally{locked.current=false;working('')}
  }
  const actuate=(i:number,v:number)=>{
    const next=values.slice()
    next[i]=v
    axes[i].set(v);api.current?.invalidate()
    select({...current,values:next})
  }
  const reset=()=>{
    const next=axes.map(zero)
    axes.forEach((j,i)=>j.set(next[i]))
    select({...current,values:next})
    api.current?.fit()
  }
  const sizes=info.size.toArray().map(fmt)
  const choose=()=>{
    if(!locked.current&&!document.querySelector('dialog[open]')&&file.current?.isConnected)file.current.click()
  }
  useLayoutEffect(()=>{
    window.addEventListener('relay:pick-model',choose)
    return ()=>window.removeEventListener('relay:pick-model',choose)
  },[])
  return <div className="lib-layout" aria-label="模型库"
    onDragOver={e=>{e.preventDefault();if(!busy&&!look.active&&e.dataTransfer.types.includes('Files'))setDrag(true)}}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setDrag(false)}}
    onDrop={e=>{e.preventDefault();setDrag(false);if(!look.active)void load([...e.dataTransfer.files])}}>
    <section className="panel lib-list">
      <PanelTitle icon={FolderOpen} count={matches.length}>模型库</PanelTitle>
      <input type="file" multiple ref={file} hidden accept=".urdf,.step,.stp,.stl" aria-label="选择模型文件"
        onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value='';void load(files)}}/>
      <button className="primary lib-add" disabled={!!busy} onClick={choose}><Upload size={15}/>导入模型</button>
      <div className="lib-filter" data-capture-keys="">
        <label><Search size={14}/><input type="search" aria-label="搜索模型" placeholder="名称、格式或文件" value={query}
          maxLength={128} onChange={e=>{search(e.target.value);confirm(null)}}/></label>
        <IconBtn icon={Star} label="只看收藏" active={onlyStars} onClick={()=>{filterStars(!onlyStars);confirm(null)}}/>
      </div>
      {volatileStars&&<p className="lib-temporary" role="status">收藏仅保留在本次会话。</p>}
      <div className="lib-rows" data-ql-list="">
        {!matches.length&&<div className="lib-empty"><span>{onlyStars&&!query?'暂无收藏':'没有匹配的模型'}</span>
          <button onClick={clearFilters}>显示全部</button></div>}
        {presets.map((item,k)=>matches.includes(item)&&<div key={item.id} className="lib-item ql-row">
          <button {...look.keys(item)} className="lib-row" data-id={item.id} aria-pressed={id===item.id} disabled={!!busy}
            onClick={()=>{
              confirm(null);notify('')
              if(id!==item.id)select(item.id==='builtin'?example():prepare(
                item.id==='assembly'?builtin(config.tool):componentModel(),item.id))
            }}>
            <span><strong>{item.name}</strong><small>{['内置原臂 · URDF','六轴机械臂 · 上部接口','内置 STEP · 静态组件'][k]}</small></span>
          </button>
          {star(item)}
          {look.eye(item,!!busy)}
        </div>)}
        {entries.filter(item=>matches.includes(item)).map(item=><div key={item.id} className="lib-item ql-row ql-custom">
          <button {...look.keys(item)} className="lib-row" data-id={item.id} title={item.name} aria-pressed={item.id===id} disabled={!!busy}
            onClick={()=>{confirm(null);notify('');if(id!==item.id)void load(item.files,item)}}>
            <span><strong>{item.name}</strong><small>{item.format} · {item.temporary?'仅本次':'本地副本'}</small></span>
          </button>
          {star(item)}
          {look.eye(item,!!busy)}
          <IconBtn icon={Trash2} size={15} label={'移除 '+item.name} disabled={!!busy} onClick={()=>confirm(item)}/>
        </div>)}
      </div>
      {deleting&&<div className="lib-confirm">
        <p>移除「{deleting.name}」及其本地预览缓存？原文件会保留。</p>
        <div><button className="secondary" disabled={!!busy} onClick={()=>confirm(null)}>取消</button>
        <button className="danger" disabled={!!busy} onClick={()=>void erase(deleting)}>确认移除</button></div>
      </div>}
      <div className="lib-note">
        <strong>拖放文件到这里</strong>
        <span>URDF · STEP / STP · STL</span>
        <p>导入 URDF 时，请一并选中它引用的 STL 文件。模型和缓存仅保存在本机。</p>
      </div>
    </section>
    <section className="lib-stage" aria-label="模型预览">
      <header><span>{model.format}</span><h2 className="lib-name" title={model.name}>{model.name}</h2></header>
      <div className="lib-canvas" ref={stage} onDoubleClick={()=>api.current?.fit()}/>
      {!gpu&&<p className="lib-fallback">当前环境不支持 WebGL 2。可查看模型参数与导入提示。</p>}
      {gpu&&<div className="lib-toolbox">
        {formats.map((name,i)=><button key={name} onClick={()=>api.current?.fit(i)}>{name}</button>)}
        <i/>
        <IconBtn icon={Grid2x2} label="网格" active={grid} onClick={()=>setGrid(!grid)}/>
        <IconBtn icon={Cuboid} label="线框" active={wire} onClick={()=>setWire(!wire)}/>
        <IconBtn icon={Scan} label="适配视图" onClick={()=>api.current?.fit()}/>
      </div>}
      {busy&&<div className={'lib-busy'+(phase?' lib-progress':'')} role="status">
        {phase?<><span>{phaseLabels[phase-1]} · {phase} / {phaseLabels.length}</span>
          <progress aria-label="STEP 解析阶段" max={phaseLabels.length} value={phase}/>
          <button className="secondary" onClick={()=>loader.current?.abort()}>取消解析</button></>:busy}
      </div>}
      {message&&<div className="lib-alert" role="alert"><TriangleAlert size={17}/><span>{message}</span>
        <IconBtn icon={X} label="关闭提示" onClick={()=>notify('')}/></div>}
    </section>
    <aside ref={inspector} className="panel lib-inspector">
      <PanelTitle icon={Box}>模型信息</PanelTitle>
      <div className="lib-metrics">
        <div><span>零件</span><b className="lib-parts">{model.parts}</b></div>
        <div><span>三角面</span><b className="lib-triangles">{info.triangles.toLocaleString('zh-CN')}</b></div>
        <div><span>关节</span><b>{model.joints.length}</b></div>
      </div>
      <div className="lib-facts">
        <small>初始包围盒 · X / Y / Z</small>
        <div className="lib-size">{sizes.join(' × ')} mm</div>
        {attributes&&<>
          <small>组件估算 · {fmt(attributes.grams)} g</small>
          <small>装配质心 · J5 局部坐标</small>
          <div>{attributes.centre.map(fmt).join(' / ')} mm</div>
          <small>{id==='assembly'?'沿用负载页的装配朝向，关节调整仅用于预览。':'切换俯视，可查看两轮上方的打印接口。'}</small>
        </>}
        {input&&<small title={input.name}>{input.name}</small>}
        {input&&model.stepPreview&&<small className="lib-cache" data-result={model.stepPreview}>
          {model.stepPreview==='uncached'?'重新解析 · 未缓存':
            (model.stepPreview==='reused'?'已复用显示网格':'已生成显示网格')+(cachedLocally(input.files[0])?' · 本机缓存':' · 仅本次')}
        </small>}
      </div>
      {model.dependencies&&<DependencyList rows={model.dependencies} key={id}/>}
      {model.warnings.length>0&&<details className="lib-warnings" open>
        <summary>导入提示 · {model.warnings.length}</summary>
        {model.warnings.map((m,i)=><p key={i}>{m}</p>)}
      </details>}
      {axes.length>0?<div className="lib-joints">
        <h2><SlidersHorizontal size={16}/>关节预览<IconBtn icon={RotateCcw} label="恢复姿态" onClick={reset}/></h2>
        {axes.map((j,i)=>{
          const unit=j.type==='prismatic'?' mm':'°'
          return <label key={i}><span title={j.name}>{j.name}</span><output>{fmt(values[i])}{unit}</output>
            <input type="range" aria-label={j.name} aria-valuetext={fmt(values[i])+unit} min={j.min} max={j.max}
              step={Math.min(.1,(j.max-j.min)/100)} value={values[i]} disabled={!gpu}
              onChange={e=>actuate(i,e.target.valueAsNumber)}/>
          </label>
        })}
      </div>:<p className="lib-static">静态模型，可旋转、平移和缩放查看。</p>}
      <p className="lib-help">拖动旋转，右键平移，滚轮缩放。<br/>仅本地预览，不改变工作台映射。</p>
    </aside>
    {look.active&&<QuickLook {...look.controls} name={look.active.name} info={look.active.format}>
      <ModelLook item={look.active} current={current} tool={config.tool}/>
    </QuickLook>}
    {drag&&<div className="lib-drop"><Upload size={25}/>松开导入模型</div>}
  </div>
}
