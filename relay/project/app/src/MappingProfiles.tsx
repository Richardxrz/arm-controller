import {useEffect,useRef,useState,useSyncExternalStore} from 'react'
import {ArrowRight,Bookmark,ChevronRight,CircleAlert,FolderOpen,Info,Keyboard,Mouse,Pencil,Redo2,RotateCcw,FileJson,Undo2,Trash2,TriangleAlert,X} from 'lucide-react'
import type {Edit} from './RouteEdit.ts'
import {RouteLayoutSession,positionIndex,positionKey} from './routeLayout.ts'
import {RouteFiles} from './RouteFiles.tsx'
import {isLocal,preset} from './bindings.ts'
import {bus} from './engine.ts'
import {Sheet} from './mac/Sheet.tsx'
import {joints,palette,type Device,type Route} from './signal.ts'
import {IconBtn,tint} from './ui.tsx'
import {copyRows,describeRow,deviceFor,duplicate,fromApplied,mappingIssues,plainRoute,profileKey,readLibrary,sameMapping,uniqueName,withDevice,writeLibrary,
  type Issue,type Library,type MappingRow,type Profile} from './MappingStore.ts'

export function useMapping(devices:Device[]){
  const [positions]=useState(()=>new RouteLayoutSession(fromApplied(bus.routes,devices)))
  const {history,notice,selected}=useSyncExternalStore(positions.subscribe,positions.read)
  const {dispatch}=positions
  const {rows:draft,layout}=history.now
  const edit=(next:Edit)=>dispatch({type:'rows',next})
  const canUndo=!!history.past.length,canRedo=!!history.future.length
  useEffect(()=>{
    const sync=(e:StorageEvent)=>{
      if(e.key===null||e.key===positionKey||e.key===profileKey)positions.external()
    }
    window.addEventListener('storage',sync)
    return ()=>window.removeEventListener('storage',sync)
  },[positions])
  useEffect(()=>{
    const shortcut=(e:KeyboardEvent)=>{
      if(e.defaultPrevented||e.isComposing||e.altKey||!(e.ctrlKey||e.metaKey)||
        document.querySelector('dialog[open],.island.expanded,[role=dialog]'))return
      const target=e.target
      if(target instanceof Element&&(target.closest('input,textarea,select,[contenteditable=true]')||
        (target!==document.body&&!target.closest('.mapping'))))return
      if(e.code!=='KeyZ'&&!(e.code==='KeyY'&&!e.shiftKey))return
      e.preventDefault()
      dispatch({type:e.shiftKey||e.code==='KeyY'?'redo':'undo'})
    }
    window.addEventListener('keydown',shortcut)
    return ()=>window.removeEventListener('keydown',shortcut)
  },[])
  const current=fromApplied(bus.routes,devices)
  const issues=mappingIssues(draft,devices)
  const missing=issues.some(x=>x.kind==='missing')
  const changed=draft.map((r,i)=>!sameMapping(r,current[i]))
  const options:[string,string][]=devices.map(d=>[d.id,d.name+(d.active?'':'（停用）')])
  const update=(i:number,p:Partial<Route>)=>edit(rows=>rows.map((r,k)=>i===k?{...r,...p}:r))
  const replace=(i:number,id:string)=>{
    const d=devices.find(x=>x.id===id)
    if(!d)return
    edit(rows=>rows.map((r,k)=>{
      if(i!==k)return r
      const ch=d.type==='node'&&r.node&&!deviceFor(r,devices)?r.source.split('.')[1]:'0'
      const row=withDevice({...r,source:id+'.'+ch,rate:false},d)
      if(r.pair)row.pair=[...r.pair]
      return row
    }))
  }
  const apply=()=>{
    if(draft.some(r=>!deviceFor(r,bus.devices)))return false
    bus.apply(draft.map(plainRoute))
    return true
  }
  return {draft,edit,current,issues,missing,changed,options,replace,update,apply,devices,layout,dispatch,canUndo,canRedo,
    positions,notice,selected}
}
export type Editor=ReturnType<typeof useMapping>

export function focusSource(i:number,channel=false){
  const label='J'+i+' 输入'+(channel?'通道':'设备')
  requestAnimationFrame(()=>{
    const el=document.querySelector<HTMLSelectElement>('.mapping select[aria-label="'+label+'"]')
    el?.focus({preventScroll:true})
    el?.scrollIntoView({block:'nearest',inline:'nearest'})
  })
}

export function MissingInput({i,row}:{i:number;row:MappingRow}){
  return <button className="missing-input" onClick={()=>focusSource(i)} aria-label={'为 J'+i+' 重选输入设备'}
    title={row.node?.name+' · '+(row.source.endsWith('.1')?'模拟量 B':'模拟量 A')+' 已失效，点击重选输入设备'}>
    <CircleAlert size={14}/>重选设备<ChevronRight size={13}/>
  </button>
}

const rowDescription=(r:MappingRow)=>[describeRow(r,bus.devices),r.flip?'反向':'',r.gain!==1?'×'+r.gain:'',
  isLocal(r)?r.rate?'连续调节':'直接映射':''].filter(Boolean).join(' · ')
function RowSummary({rows}:{rows:MappingRow[]}){
  return <div className="mapping-summary">{rows.map((r,i)=><div style={tint(palette[i])} key={i} title={rowDescription(r)}>
    <b>J{i}</b><span>{describeRow(r,bus.devices)}</span>
    {(r.flip||r.gain!==1)&&<small>{r.flip?'反向 ':''}{r.gain!==1?'×'+r.gain:''}</small>}</div>)}</div>
}
function summary(rows:MappingRow[]){
  const types=new Map<string,number>()
  const counts={missing:0,off:0}
  for(const row of rows){
    const device=deviceFor(row,bus.devices)
    if(!device)counts.missing++
    else{
      if(!device.active)counts.off++
      const name=device.type==='keys'?'键盘':device.type==='mouse'?'鼠标':device.name
      types.set(name,(types.get(name)||0)+1)
    }
  }
  return {text:Array.from(types,([name,n])=>name+' × '+n).join(' · '),
    note:counts.missing?counts.missing+' 轴需重选':counts.off?counts.off+' 轴停用':''}
}

type Panel={mode:'save'|'list'}|{mode:'rename'|'delete';item:Profile}
type ProfileActions={
  create:(next:Profile[],key:string|null,prior:string|null)=>void
  preview:(p:Profile,key:string|null)=>void
  show:(panel:Panel|null)=>void
}

function ProfileSheet({panel,library,rows,base,actions}:{panel:Panel;library:Library;rows:MappingRow[];base:string;actions:ProfileActions}){
  const {mode}=panel
  const {items,mode:storage}=library
  const editing='item' in panel?panel.item:null
  const [name,setName]=useState(()=>editing?.name??uniqueName(items,base))
  const [query,search]=useState('')
  const [failure,warn]=useState('')
  const [busy,wait]=useState(false)
  const active=useRef(true)
  useEffect(()=>{active.current=true;return ()=>{active.current=false}},[])
  const duplicateName=duplicate(items,name,editing??undefined)
  const valid=!!name.trim()&&!duplicateName&&storage!=='protected'
  const prepare=async(next:string,commit:(key:string|null,prior:string|null)=>void)=>{
    if(busy)return
    wait(true)
    const key=(text?:string)=>text&&storage==='local'?positionIndex(text):null
    try{
      const [index,prior]=await Promise.all([key(next),key(editing?.name)])
      if(active.current)commit(index,prior)
    }catch(e){if(active.current)warn(e instanceof Error?e.message:'未能保存，原方案仍保留。')}
    finally{if(active.current)wait(false)}
  }
  const close=()=>actions.show(editing?{mode:'list'}:null)
  const save=()=>{
    if(!valid)return
    const item={name:name.trim(),rows:copyRows(editing?.rows??rows)}
    void prepare(item.name,(key,prior)=>{
      actions.create(editing?items.map(p=>p===editing?item:p):[item,...items],key,prior)
      close()
    })
  }
  const remove=()=>void prepare('',(_,prior)=>{
    actions.create(items.filter(p=>p!==editing),null,prior)
    close()
  })
  const title=mode==='save'?'另存为方案':mode==='list'?'本机方案':mode==='rename'?'重命名方案':'删除方案'
  const filtered=items.filter(p=>p.name.toLowerCase().includes(query.trim().toLowerCase()))
  const blocked=storage==='protected'
  const temporary=storage==='temporary'
  return <Sheet title={title} close={close} kind="mapping-sheet">
    <header className="sheet-head">
      <div><h2>{title}</h2><small>{temporary?'存储不可用，仅本次窗口保留。':'仅保存在本机，不随项目文件导出。'}</small></div>
      <IconBtn label="关闭方案窗口" icon={X} onClick={close}/>
    </header>
    <div className="sheet-scroll">
      {blocked?<p role="alert" className="mac-error">本机方案库无法读取。原数据已保留，可继续编辑预览。</p>:
      mode==='list'?<>
        {items.length>4&&<input type="search" aria-label="搜索本机方案" placeholder="搜索方案" data-first="" value={query} onChange={e=>search(e.target.value)}/>}
        {!filtered.length?<div className="empty-profiles">
          <FolderOpen size={25}/><strong>{items.length?'未找到匹配的方案':'还没有本机方案'}</strong>
          {!items.length&&<p>调整好六个关节后，可以在这里保存第一份方案。</p>}
        </div>:<div className="profile-list">{filtered.map((p,i)=>{
          const {text,note}=summary(p.rows)
          return <div className="profile-row" key={p.name}>
            <button className="pick-profile" disabled={busy} data-first={i===0?'':undefined} aria-label={'预览方案 '+p.name}
              title={[p.name,...p.rows.map((r,j)=>'J'+j+'　'+rowDescription(r))].join('\n')}
              onClick={()=>void prepare(p.name,key=>actions.preview(p,key))}>
              <span><strong>{p.name}</strong><small>{note&&<em>{note}</em>}{text}</small></span>
              <b>预览<ChevronRight size={13}/></b>
            </button>
            <IconBtn label={'重命名方案 '+p.name} icon={Pencil} size={15} onClick={()=>actions.show({mode:'rename',item:p})}/>
            <IconBtn label={'删除方案 '+p.name} icon={Trash2} size={15} onClick={()=>actions.show({mode:'delete',item:p})}/>
          </div>
        })}</div>}
      </>:mode==='delete'?<>
        <p className="delete-title">确定删除「{editing?.name}」？</p>
        <p className="sheet-caption">移除这份本机方案和记住的节点位置。当前预览和已应用的映射都会保留。</p>
      </>:<>
        <form id="save-profile" onSubmit={e=>{e.preventDefault();save()}}>
          <label>方案名称
            <input data-first="" value={name} placeholder="输入方案名称" onFocus={e=>e.currentTarget.select()}
              onChange={e=>{setName(e.target.value);warn('')}} aria-invalid={!name.trim()||duplicateName} required/>
          </label>
          {duplicateName&&<p role="alert" className="mac-error">已有同名方案，请换个名称。</p>}
        </form>
        <RowSummary rows={editing?.rows??rows}/>
        {!editing&&<p className="sheet-caption">一并记住当前节点位置。最近 24 份布局单独保存在本机，不随方案文件导出。</p>}
        {(editing?.rows??rows).some(r=>r.node)&&<p className="sheet-caption">虚拟节点只在本次会话有效。下次打开时，请重新选择对应的输入设备。</p>}
      </>}
      {failure&&<p role="alert" className="mac-error">{failure}</p>}
    </div>
    <footer className="sheet-tools">
      {mode==='list'||blocked?<>{!blocked&&(items.length?<p className="sheet-caption">预览会替换草稿并恢复节点位置。映射需点击「应用映射」才生效。</p>:
        <button className="mac-plain" onClick={()=>actions.show({mode:'save'})}>保存当前预览</button>)}
        <button className="mac-primary" onClick={close}>完成</button></>:
      <><button className="mac-plain" onClick={close} data-first={mode==='delete'?'':undefined}>取消</button>
        {mode==='delete'?<button className="mac-primary remove-profile" disabled={busy} onClick={remove}>确认删除</button>:
        <button className="mac-primary" form="save-profile" type="submit" disabled={!valid||busy}>{editing?'完成':'保存'}</button>}
      </>}
    </footer>
  </Sheet>
}

export function Profiles({editor}:{editor:Editor}){
  const {draft,edit,current,changed,positions,selected}=editor
  const [library,sync]=useState(()=>readLibrary())
  const [panel,show]=useState<Panel|null>(null)
  const [fileOpen,files]=useState(false)
  const count=changed.filter(Boolean).length
  useEffect(()=>{
    if(panel)return
    const refresh=(e?:StorageEvent)=>{if(e?.key!==positionKey)sync(readLibrary())}
    refresh()
    window.addEventListener('storage',refresh)
    return ()=>window.removeEventListener('storage',refresh)
  },[panel])
  const matches=(rows:MappingRow[])=>rows.every((r,i)=>sameMapping(r,draft[i]))
  const keyboard=matches(preset(false)),mixed=matches(preset(true))
  const matched=library.items.find(p=>p.name===selected&&matches(p.rows))
  const base=matched?.name??library.items.find(p=>matches(p.rows))?.name??(keyboard?'六轴键盘':mixed?'键鼠联控':'我的方案')
  const create:ProfileActions['create']=(items,key,prior)=>{
    const next=writeLibrary(library,items)
    sync(next)
    if(panel?.mode==='save'){
      positions.saved(next.items[0],next,key)
      bus.toast(next.mode==='temporary'?'已保存到本次窗口':'方案已保存到本机')
    }else if(panel?.mode==='rename'){
      positions.change(next,panel.item.name,prior,next.items[library.items.indexOf(panel.item)].name,key)
    }else if(panel?.mode==='delete')positions.change(next,panel.item.name,prior)
  }
  const preview:ProfileActions['preview']=(p,key)=>{positions.preview(p,library,key);show(null)}
  return <>
    <div className="profiles">
      <div className="profile-presets">
        <button aria-pressed={keyboard} onClick={()=>edit(preset(false))}><Keyboard size={16}/>六轴键盘</button>
        <button aria-pressed={mixed} onClick={()=>edit(preset(true))}><Mouse size={15}/>键鼠联控</button>
      </div>
      <div className="profile-state" role="status" data-dirty={!!count}>
        {matched&&<strong title={matched.name}>{matched.name}</strong>}
        <span>{editor.missing?'预览 · 需重选设备':count?'预览 · '+count+' 轴待应用':'已应用'}</span>
        {count>0&&<IconBtn icon={RotateCcw} size={13} label="撤销预览" title="还原为工作台当前映射" onClick={()=>edit(current)}/>}
      </div>
      <div className="route-history" role="group" aria-label="草稿历史">
        <IconBtn icon={Undo2} label="撤销上一步" title="撤销上一步 · Ctrl / ⌘ Z" aria-keyshortcuts="Control+Z Meta+Z"
          disabled={!editor.canUndo} onClick={()=>editor.dispatch({type:'undo'})}/>
        <IconBtn icon={Redo2} label="重做上一步" title="重做 · Ctrl / ⌘ Shift Z" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
          disabled={!editor.canRedo} onClick={()=>editor.dispatch({type:'redo'})}/>
      </div>
      <div className="profile-tools">
        <button onClick={e=>{e.currentTarget.focus({preventScroll:true});show({mode:'save'})}} title="另存当前六轴映射"><Bookmark size={15}/>保存方案</button>
        <button onClick={e=>{e.currentTarget.focus({preventScroll:true});show({mode:'list'})}} aria-label="载入方案"><FolderOpen size={15}/>载入方案
          {library.items.length>0&&<small>{library.items.length}</small>}</button>
        <button aria-label="方案文件" title="导入或导出 JSON 映射" onClick={e=>{e.currentTarget.focus({preventScroll:true});files(true)}}><FileJson size={15}/>方案文件</button>
      </div>
    </div>
    {fileOpen&&<RouteFiles editor={editor} close={()=>files(false)}/>}
    {panel&&<ProfileSheet key={panel.mode} panel={panel} library={library} rows={draft} base={base} actions={{create,preview,show}}/>}
  </>
}

export function HelpLine({editor,locate=focusSource}:{editor:Editor;locate?:typeof focusSource}){
  const {issues,draft}=editor
  const [open,show]=useState(false)
  const first=issues[0]
  const jump=(issue:Issue,i:number)=>{show(false);locate(i,issue.kind==='shared')}
  const note=draft.some(isLocal)?'点通道旁的调节图标换键或切换响应方式。°/s 表示连续调节，° 表示直接映射。':'选择键盘或鼠标可配置按键和响应方式。'
  return <>
    <div className="notice-line mapping-note" role="status" data-kind={first?.kind}>
      {first?<><TriangleAlert size={15}/><span>{first.text}</span>
        <button aria-label="查看映射提示" onClick={e=>{e.currentTarget.focus({preventScroll:true});show(true)}}>{issues.length>1?issues.length+' 条提示':'定位'}<ChevronRight size={13}/></button>
      </>:<><Info size={15}/><span>{note}应用后解除手动接管。</span></>}
    </div>
    {open&&<Sheet title="映射提示" close={()=>show(false)} kind="mapping-sheet">
      <header className="sheet-head"><h2>映射提示</h2><IconBtn label="关闭提示" icon={X} onClick={()=>show(false)}/></header>
      <div className="sheet-scroll">{issues.map((issue,n)=><div className="mapping-issue" key={n} data-kind={issue.kind}>
        <strong>{issue.kind==='shared'?'输入联动':issue.kind==='missing'?'虚拟节点失效':'设备停用'}</strong>
        <p>{issue.text}</p>
        {issue.axes.map(i=><button key={i} data-first={i===issue.axes[0]?'':undefined} onClick={()=>jump(issue,i)}
          aria-label={'定位 J'+i+' '+(issue.kind==='shared'?'输入通道':'输入设备')}>J{i} {joints[i]}<ArrowRight size={12}/></button>)}
      </div>)}</div>
    </Sheet>}
  </>
}
