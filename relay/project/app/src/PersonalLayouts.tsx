import {useEffect,useLayoutEffect,useRef,useState,type FormEvent} from 'react'
import {Check,ChevronRight,FolderPlus,Pencil,RefreshCw,Replace,Trash2} from 'lucide-react'
import {IconBtn} from './ui.tsx'
import {panelNames,sameLayout,type WorkbenchLayout} from './layout.ts'
import {planLayout,gridAreas} from './layoutGrid.ts'
import {openLayouts,saveLayouts} from './layoutRepository.ts'
import {personalLimit,type LocalLayouts,type Change} from './layoutCollection.ts'
import './personalLayouts.css'

type Action=Change['type']
type Editing={type:Action;index:number}
const actions={add:'保存为个人布局',rename:'重命名个人布局',replace:'用预览更新布局',remove:'移除个人布局'}
const verbs={add:'新增',rename:'改名',replace:'更新',remove:'移除'}

// 缩略图复用桌面排布方案，不使用实时画面、工程名称或模型图。
const sampleSize={width:1440,height:820,viewportWidth:1440,viewportHeight:928,padding:16,gap:12}
function Tile({layout}:{layout:WorkbenchLayout}){
  const plan=planLayout(layout,sampleSize)
  const cells=Array.from(new Set(plan.areas.flat()))
  const x=plan.columns.replace(/([\d.]+)px/g,(_,n)=>Number(n)/14.08+'%')
  const y=plan.rows.replace(/([\d.]+)px/g,(_,n)=>Number(n)/8.2+'%')
  return <span aria-hidden="true" className="personal-tile"
    style={{gridTemplateColumns:x,gridTemplateRows:y,gridTemplateAreas:gridAreas(plan)}}>
    {cells.map(cell=><i key={cell} data-area={cell} style={{gridArea:cell}}/>)}
    {!plan.docked&&layout.visible.some(p=>p==='devices'||p==='monitor')&&<b/>}
  </span>
}
function detail(layout:WorkbenchLayout){
  const parts=[layout.visible.length+' 个面板']
  if(layout.visible.includes('joints'))parts.push('参数栏'+(layout.side==='left'?'靠左':'靠右'))
  if(layout.visible.some(p=>p==='chart'||p==='events'||p==='monitor'))parts.push('辅助区'+(layout.secondary==='top'?'在上':'在下'))
  if(parts.length===1)parts.push(layout.visible.map(p=>panelNames[p]).join('、'))
  return parts.join(' · ')
}
function inputSummary(layout:WorkbenchLayout){
  if(!layout.visible.some(p=>p==='devices'||p==='monitor'))return '输入已隐藏'
  return layout.inputs==='docked'||!layout.visible.includes('scene')?'输入固定':'输入悬浮'
}

export function usePersonalLayouts(draft:WorkbenchLayout,preview:(layout:WorkbenchLayout)=>void){
  const [library,setLibrary]=useState<LocalLayouts>()
  const [loading,setLoading]=useState(true)
  const [edit,select]=useState<Editing|null>(null)
  const [name,setName]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,warn]=useState('')
  const [note,tell]=useState('')
  const active=useRef(true),serial=useRef(0),writing=useRef(false)
  const nextFocus=useRef<number|null>(null)
  const root=useRef<HTMLElement>(null)
  const input=useRef<HTMLInputElement>(null)
  const cancelButton=useRef<HTMLButtonElement>(null)
  const items=library?.value.items??[]
  const target=edit&&edit.index>=0?items[edit.index]:undefined
  const refresh=async()=>{
    const ticket=++serial.current
    setLoading(true)
    warn('');tell('')
    const value=await openLayouts()
    if(!active.current||ticket!==serial.current)return
    setLibrary(value);setLoading(false)
  }
  useEffect(()=>{
    active.current=true
    void refresh()
    return ()=>{active.current=false;++serial.current}
  },[])
  useLayoutEffect(()=>{
    if(edit){
      if(input.current){input.current.focus();input.current.select()}
      else cancelButton.current?.focus()
    }else if(nextFocus.current!==null){
      const index=nextFocus.current
      nextFocus.current=null
      const row=root.current?.querySelector<HTMLButtonElement>('[data-layout-preview="'+index+'"]')
      const add=root.current?.querySelector<HTMLButtonElement>('[data-cmd="personal-add"]:enabled')
      ;(row??add??root.current?.querySelector<HTMLButtonElement>('[data-cmd="personal-refresh"]'))?.focus()
    }
  },[edit])
  const start=(type:Action,index=-1)=>{
    if(loading||writing.current||!library||library.mode==='protected')return
    warn('');tell('')
    setName(index>=0?items[index].name:'')
    select({type,index})
  }
  const back=()=>{
    if(writing.current||!edit)return
    nextFocus.current=edit.index
    select(null);warn('');tell('');setName('')
  }
  const commit=async(e:FormEvent)=>{
    e.preventDefault()
    if(!edit||writing.current||!library)return
    const {type,index}=edit
    const command:Change=type==='add'?{type,name,layout:draft}:type==='rename'?{type,name,index}:
      type==='replace'?{type,index,layout:draft}:{type,index}
    writing.current=true
    setBusy(true);warn('')
    try{
      const value=await saveLayouts(library,command)
      if(!active.current)return
      setLibrary(value)
      nextFocus.current=type==='add'?value.value.items.length-1:Math.min(index,value.value.items.length-1)
      tell('已'+verbs[type]+' · '+(value.mode==='temporary'?'仅本页可用':'已保存到本机，取消只撤回预览'))
      select(null);setName('')
    }catch(reason){
      if(active.current)warn(reason instanceof Error?reason.message:'操作未完成，请重试。')
    }finally{
      writing.current=false
      if(active.current)setBusy(false)
    }
  }
  const confirm=edit&&<form className="personal-form" data-personal-mode={edit.type} onSubmit={commit}>
    <h3>{actions[edit.type]}</h3>
    {target&&<div className="personal-sample"><Tile layout={target.layout}/><div><strong><bdi>{target.name}</bdi></strong>
      <p>{detail(target.layout)}</p></div></div>}
    {(edit.type==='add'||edit.type==='replace')&&<div className="personal-sample is-new">
      <Tile layout={draft}/><div><strong>{edit.type==='add'?'当前预览':'更新后'}</strong>
      <p>{draft.visible.map(p=>panelNames[p]).join('、')}</p></div></div>}
    {(edit.type==='add'||edit.type==='rename')?<label>布局名称
      <input ref={input} type="text" value={name} onChange={e=>{setName(e.target.value);warn('')}} maxLength={64}
        disabled={busy} placeholder="例如 数据复核" autoComplete="off"/>
    </label>:null}
    <p>{edit.type==='remove'?'只移除这条个人布局。已应用的布局和工程文件不受影响。':
      edit.type==='replace'?'确认后替换上方个人布局，名称保持不变。':
      '仅保存名称、面板和排列比例。重用时先预览，点「应用布局」后更新工作台。'}</p>
    {library?.mode==='temporary'&&<p>本机存储不可用，离开页面后个人布局会丢失。</p>}
    {error&&<p role="alert" className="mac-error">{error}</p>}
    <div className="personal-submit">
      <button ref={cancelButton} type="button" className="mac-plain" disabled={busy} onClick={back}>返回</button>
      <button type="submit" className="mac-primary" data-cmd="personal-save" disabled={busy}>
        {busy?'处理中…':edit.type==='add'?'保存布局':edit.type==='rename'?'保存名称':edit.type==='remove'?'确认移除':'确认更新'}</button>
    </div>
  </form>
  const list=<section ref={root} className="personal-layouts" data-mode={library?.mode??'loading'}>
    <div className="personal-title">
      <h3>个人布局 <small>{items.length} / {personalLimit}</small></h3>
      <IconBtn label="重新读取个人布局" data-cmd="personal-refresh" icon={RefreshCw} size={14} disabled={loading} onClick={()=>void refresh()}/>
      <button type="button" className="link-action" data-cmd="personal-add" disabled={loading||library?.mode==='protected'||items.length>=personalLimit}
        onClick={()=>start('add')}><FolderPlus size={14}/>保存预览</button>
    </div>
    {library?.mode==='protected'?<p className="mac-error" role="alert">个人布局读取失败，原数据已保留。仍可选择工作空间。</p>:
      <p className="personal-description">{loading?'正在读取个人布局…':library?.mode==='temporary'?'存储不可用，个人布局仅本页有效。':
        items.length>=personalLimit?'已存满 8 套，可用预览更新已有布局或移除一套。':'个人布局仅存本机，工程只携带已应用的排列。'}</p>}
    {items.length>0&&<div className="personal-list">
      {items.map(({name,layout},i)=>{
        const same=sameLayout(layout,draft)
        return <div key={i} className="personal-row" data-active={same}>
          <button className="personal-preview" data-layout-preview={i} aria-pressed={same} disabled={loading}
            aria-label={'预览个人布局 '+name} onClick={()=>{tell('正在预览，点「应用布局」后生效。');preview(layout)}}>
            <Tile layout={layout}/><span><bdi>{name}</bdi><small>{layout.visible.length} 个面板 · {inputSummary(layout)}</small></span>
            {same?<Check size={14}/>:<ChevronRight size={14}/>}
          </button>
          <IconBtn icon={Pencil} label={'重命名布局 '+name} size={14} onClick={()=>start('rename',i)} disabled={loading}/>
          <IconBtn icon={Replace} label={'用当前预览更新 '+name} size={14} onClick={()=>start('replace',i)} disabled={loading||same}/>
          <IconBtn icon={Trash2} label={'移除布局 '+name} size={14} onClick={()=>start('remove',i)} disabled={loading}/>
        </div>
      })}
    </div>}
    {note&&<p className="personal-state" role="status">{note}</p>}
  </section>
  return {list,confirm,back,busy}
}
