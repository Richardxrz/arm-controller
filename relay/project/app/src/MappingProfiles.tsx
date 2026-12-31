import {useEffect,useReducer,useState} from 'react'
import {ArrowRight,Bookmark,ChevronRight,CircleAlert,FolderOpen,Info,Keyboard,Mouse,Pencil,Redo2,RotateCcw,FileJson,Undo2,Trash2,TriangleAlert,X} from 'lucide-react'
import {beginEditing,revise,type Edit} from './RouteEdit.ts'
import {RouteFiles} from './RouteFiles.tsx'
import {isLocal,preset} from './bindings.ts'
import {bus} from './engine.ts'
import {Sheet} from './mac/Sheet.tsx'
import {joints,palette,type Device,type Route} from './signal.ts'
import {IconBtn,tint} from './ui.tsx'
import {copyRows,describeRow,deviceFor,duplicate,fromApplied,mappingIssues,plainRoute,readLibrary,sameMapping,uniqueName,withDevice,writeLibrary,
  type Issue,type Library,type MappingRow,type Profile} from './MappingStore.ts'

export function useMapping(devices:Device[]){
  const [history,dispatch]=useReducer(revise,devices,items=>beginEditing(fromApplied(bus.routes,items)))
  const {rows:draft,layout}=history.now
  const edit=(next:Edit)=>dispatch({type:'rows',next})
  const canUndo=!!history.past.length,canRedo=!!history.future.length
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
  return {draft,edit,current,issues,missing,changed,options,replace,update,apply,devices,layout,dispatch,canUndo,canRedo}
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
type ProfileActions={create:(next:Profile[])=>void;preview:(p:Profile)=>void;show:(panel:Panel|null)=>void}

function ProfileSheet({panel,library,rows,base,actions}:{panel:Panel;library:Library;rows:MappingRow[];base:string;actions:ProfileActions}){
  const {mode}=panel
  const {items,mode:storage}=library
  const editing='item' in panel?panel.item:null
  const [name,setName]=useState(()=>editing?.name??uniqueName(items,base))
  const [query,search]=useState('')
  const [failure,warn]=useState('')
  const duplicateName=duplicate(items,name,editing??undefined)
  const valid=!!name.trim()&&!duplicateName&&storage!=='protected'
  const set=(items:Profile[])=>{
    try{actions.create(items);return true}
    catch(e){warn(e instanceof Error?e.message:'未能保存，原方案仍保留。');return false}
  }
  const close=()=>actions.show(editing?{mode:'list'}:null)
  const save=()=>{
    if(!valid)return
    const item={name:name.trim(),rows:copyRows(editing?.rows??rows)}
    if(set(editing?items.map(p=>p===editing?item:p):[item,...items]))close()
  }
  const remove=()=>{if(set(items.filter(p=>p!==editing)))close()}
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
            <button className="pick-profile" data-first={i===0?'':undefined} aria-label={'预览方案 '+p.name}
              title={[p.name,...p.rows.map((r,j)=>'J'+j+'　'+rowDescription(r))].join('\n')} onClick={()=>actions.preview(p)}>
              <span><strong>{p.name}</strong><small>{note&&<em>{note}</em>}{text}</small></span>
              <b>预览<ChevronRight size={13}/></b>
            </button>
            <IconBtn label={'重命名方案 '+p.name} icon={Pencil} size={15} onClick={()=>actions.show({mode:'rename',item:p})}/>
            <IconBtn label={'删除方案 '+p.name} icon={Trash2} size={15} onClick={()=>actions.show({mode:'delete',item:p})}/>
          </div>
        })}</div>}
      </>:mode==='delete'?<>
        <p className="delete-title">确定删除「{editing?.name}」？</p>
        <p className="sheet-caption">只移除这份本机方案。当前预览和已应用的映射都会保留。</p>
      </>:<>
        <form id="save-profile" onSubmit={e=>{e.preventDefault();save()}}>
          <label>方案名称
            <input data-first="" value={name} placeholder="输入方案名称" onFocus={e=>e.currentTarget.select()}
              onChange={e=>{setName(e.target.value);warn('')}} aria-invalid={!name.trim()||duplicateName} required/>
          </label>
          {duplicateName&&<p role="alert" className="mac-error">已有同名方案，请换个名称。</p>}
        </form>
        <RowSummary rows={editing?.rows??rows}/>
        {(editing?.rows??rows).some(r=>r.node)&&<p className="sheet-caption">虚拟节点只在本次会话有效。下次打开时，请重新选择对应的输入设备。</p>}
      </>}
      {failure&&<p role="alert" className="mac-error">{failure}</p>}
    </div>
    <footer className="sheet-tools">
      {mode==='list'||blocked?<>{!blocked&&(items.length?<p className="sheet-caption">预览会替换草稿，点击「应用映射」后生效。</p>:
        <button className="mac-plain" onClick={()=>actions.show({mode:'save'})}>保存当前预览</button>)}
        <button className="mac-primary" onClick={close}>完成</button></>:
      <><button className="mac-plain" onClick={close} data-first={mode==='delete'?'':undefined}>取消</button>
        {mode==='delete'?<button className="mac-primary remove-profile" onClick={remove}>确认删除</button>:
        <button className="mac-primary" form="save-profile" type="submit" disabled={!valid}>{editing?'完成':'保存'}</button>}
      </>}
    </footer>
  </Sheet>
}

export function Profiles({editor}:{editor:Editor}){
  const {draft,edit,current,changed}=editor
  const [library,sync]=useState(()=>readLibrary())
  const [panel,show]=useState<Panel|null>(null)
  const [fileOpen,files]=useState(false)
  const [preferred,choose]=useState('')
  const count=changed.filter(Boolean).length
  useEffect(()=>{
    if(panel)return
    const refresh=()=>sync(readLibrary())
    refresh()
    window.addEventListener('storage',refresh)
    return ()=>window.removeEventListener('storage',refresh)
  },[panel])
  const matches=(rows:MappingRow[])=>rows.every((r,i)=>sameMapping(r,draft[i]))
  const keyboard=matches(preset(false)),mixed=matches(preset(true))
  const matched=library.items.find(p=>p.name===preferred&&matches(p.rows))??library.items.find(p=>matches(p.rows))
  const base=matched?.name??(keyboard?'六轴键盘':mixed?'键鼠联控':'我的方案')
  const create=(items:Profile[])=>{
    const next=writeLibrary(library,items)
    sync(next)
    if(panel?.mode==='save')choose(items[0].name)
    if(panel?.mode==='rename'&&preferred===panel.item.name)choose(items[library.items.indexOf(panel.item)].name)
    if(panel?.mode==='delete'&&preferred===panel.item.name)choose('')
    if(panel?.mode==='save')bus.toast(next.mode==='temporary'?'已保存到本次窗口':'方案已保存到本机')
  }
  const preview=(p:Profile)=>{edit(copyRows(p.rows));choose(p.name);show(null)}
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
