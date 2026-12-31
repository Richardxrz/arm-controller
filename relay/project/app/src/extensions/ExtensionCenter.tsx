import {useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react'
import {ArrowDownToLine,Blocks,Check,ChevronRight,Copy,FileUp,Layers3,PenLine,Plus,Power,Redo2,Trash2,Undo2,X} from 'lucide-react'
import {isDesktop,saveExtension} from '../bridge.ts'
import {Sheet} from '../mac/Sheet.tsx'
import {IconBtn} from '../ui.tsx'
import {sessionChange} from '../sessionStatus.ts'
import {decodeExtension,encodeExtension,extensionError,readExtension,type ExtensionSpec} from './manifest.ts'
import {matchingEntry,registry,registryLimit} from './registry.ts'
import {newTemplate,presets} from './templates.ts'
import {Board,Preview} from './Board.tsx'
import {Editor} from './Editor.tsx'
import './extensions.css'

type Draft=Readonly<{value:ExtensionSpec;original:ExtensionSpec;revision:number;id:number|null;imported:boolean;review:boolean}>

const changed=()=>sessionChange({extensions:registry.read().entries.length})
registry.subscribe(changed)

export function ExtensionCenter({close}:{close:()=>void}){
  const state=useSyncExternalStore(registry.subscribe,registry.read)
  const [key,select]=useState(-1)
  const [draft,edit]=useState<Draft|null>(null)
  const [question,ask]=useState<''|'remove'|'cancel'|'close'>('')
  const [busy,wait]=useState(false)
  const [status,tell]=useState('')
  const [problem,fail]=useState('')
  const picker=useRef<HTMLInputElement>(null)
  const pending=useRef<AbortController|null>(null)
  const content=useRef<HTMLDivElement>(null)
  const prompt=useRef<HTMLButtonElement>(null)
  const item=state.entries.find(entry=>entry.id===key)
  const preset=key<0?-key-1:0
  const value=item?.spec??presets[preset]
  const disabled=item?.enabled===false
  const activeKey=item?.id??-preset-1
  const mode=busy?'loading':draft?draft.review?'preview':'editor':'view'
  const duplicate=draft?matchingEntry(state.entries,draft.value.name):undefined
  const conflict=draft?.id!==null&&!!duplicate&&draft?.id!==duplicate.id
  const stale=draft&&draft.revision!==state.revision
  const replacing=!!draft&&!draft.id&&duplicate
  const full=state.entries.length>=registryLimit
  const limit=full&&!draft?.id&&!duplicate
  const dirty=!!draft&&JSON.stringify(draft.value)!==JSON.stringify(draft.original)
  useLayoutEffect(()=>{sessionChange({extensionDraft:dirty});return ()=>sessionChange({extensionDraft:false})},[dirty])
  useLayoutEffect(()=>()=>{pending.current?.abort();pending.current=null},[])
  useLayoutEffect(()=>{
    const el=content.current
    if(!el)return
    if(question){prompt.current?.focus();return}
    el.scrollTop=0
    el.querySelector<HTMLElement>('[data-ex-start]')?.focus({preventScroll:true})
  },[mode,question])
  function reset(){fail('');tell('');ask('')}
  function view(id:number){reset();select(id)}
  function finish(){reset();edit(null)}
  function cancelRead(){
    pending.current?.abort()
    pending.current=null
    wait(false)
    tell('已取消导入。')
  }
  function leave(whole:boolean){
    if(question){ask('');return}
    if(busy){cancelRead();return}
    if(dirty){ask(whole?'close':'cancel');return}
    if(draft&&!whole){finish();return}
    close()
  }
  function start(spec:ExtensionSpec,id:number|null=null){
    reset()
    edit({value:spec,original:spec,revision:state.revision,id,imported:false,review:false})
  }
  async function open(file:File){
    if(busy||draft)return
    const request=new AbortController()
    pending.current=request
    reset();wait(true)
    try{
      const spec=await readExtension(file,request.signal)
      if(pending.current!==request)return
      edit({value:spec,original:spec,revision:state.revision,id:null,imported:true,review:true})
    }catch(e){if(pending.current===request)fail(extensionError(e))}
    finally{if(pending.current===request){pending.current=null;wait(false)}}
  }
  function preview(){
    if(!draft)return
    reset()
    try{edit({...draft,value:decodeExtension(encodeExtension(draft.value)),review:true})}
    catch(e){fail(extensionError(e))}
  }
  function mutate(action:()=>void){
    reset()
    try{action()}
    catch{fail('模板列表已变化或操作无法完成，请返回重新选择。')}
  }
  function apply(){
    if(!draft?.review||stale||limit||conflict)return
    const {value,revision}=draft
    mutate(()=>{
      const id=draft.id??duplicate?.id
      if(id!==undefined){
        registry.replace(id,value,revision)
        select(id)
      }else select(registry.install(value,revision))
      edit(null)
      tell((id?'已更新':'已添加')+'「'+value.name+'」。若要下次使用，请单独导出模板。')
    })
  }
  function history(undo:boolean){
    mutate(()=>{
      if(undo)registry.undo(state.revision)
      else registry.redo(state.revision)
      const next=registry.read().entries
      const different=next.find(n=>!state.entries.includes(n))
      select(different?.id??(next.some(n=>n.id===activeKey)?activeKey:-1))
      tell(undo?'已撤销上一步。':'已重做上一步。')
    })
  }
  function exportSpec(){
    reset()
    try{
      saveExtension(encodeExtension(value))
      tell(isDesktop?'已交给桌面保存窗口，请确认保存结果。':'已请求下载 .relayext。请在下载列表确认保存结果。')
    }catch{fail('导出失败，请在支持扩展的网页或桌面环境重试。')}
  }
  function confirm(){
    if(question==='remove'&&item){
      mutate(()=>{
        registry.remove(item.id,state.revision)
        select(-1)
        tell('已移除模板，可撤销。原文件保持不变。')
      })
    }else if(question==='close')close()
    else finish()
  }
  function customize(){
    if(item){start(item.spec,item.id);return}
    let suffix=1,name=value.name+' 副本'
    while(matchingEntry(state.entries,name))name=value.name+' 副本 '+(++suffix)
    start({...value,name})
  }
  function beginNew(){
    const names=state.entries.map(e=>e.spec.name)
    start(newTemplate(names))
  }
  const replacement=replacing&&<div className="ex-warning" role="note">
    <strong>已有同名模板，确认后将替换它。</strong>
    当前有 {replacing.spec.cards.length} 张卡片，替换后有 {draft?.value.cards.length} 张。保留原启用状态。也可以返回编辑，换个名称。
  </div>
  return <Sheet title="扩展中心" kind="extension-sheet" panel="extensions" close={()=>leave(mode==='view')}>
    <header className="sheet-head">
      <div className="ex-heading"><Blocks size={19}/><h2>扩展中心</h2>
        <span className="ex-badge">{mode==='view'?'只读卡片':mode==='loading'?'正在检查':mode==='editor'?'编辑模板':'安装预览'}</span>
      </div>
      <div>
        {mode==='view'&&!question&&<>
          <button className="mac-plain" data-cmd="extension-new" onClick={beginNew} disabled={full}><Plus size={15}/>新建</button>
          <button className="mac-primary" data-cmd="extension-import" onClick={()=>picker.current?.click()}><FileUp size={15}/>导入模板</button>
        </>}
        <IconBtn label="关闭扩展中心" data-cmd="extension-close" icon={X} onClick={()=>leave(true)}/>
      </div>
    </header>
    <input hidden ref={picker} type="file" accept=".relayext" data-cmd="extension-file" aria-label="选择卡片模板"
      onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)void open(f)}}/>
    <div className="sheet-scroll ex-scroll" ref={content} data-extension-view={mode}
      data-extension-count={state.entries.length} data-revision={state.revision}>
      {question?<div className="ex-ask" role="alertdialog" aria-modal="true" aria-labelledby="ex-question">
        <h3 id="ex-question">{question==='remove'?'移除「'+item?.spec.name+'」？':'放弃尚未应用的修改？'}</h3>
        <p>{question==='remove'?'仅从当前页面移除，可以撤销。已导出的文件不受影响。':'修改还没有加入模板，离开后不能找回。'}</p>
        <div>
          <button ref={prompt} className="mac-plain" data-cmd="extension-stay" onClick={()=>ask('')}>返回</button>
          <button className="mac-primary ex-danger" data-cmd="extension-confirm" onClick={confirm}>
            {question==='remove'?'确认移除':question==='close'?'放弃并关闭':'放弃修改'}
          </button>
        </div>
      </div>:busy?<div className="ex-ask" role="status">
        <h3>在本机检查模板…</h3>
        <button className="mac-plain" data-ex-start="" data-cmd="extension-cancel-read" onClick={cancelRead}>取消导入</button>
      </div>:draft?<div className="ex-draft">
        {draft.review?<div className="ex-review">
          <div className="ex-row"><h3 tabIndex={-1} data-ex-start="">{draft.value.name}</h3>
            <span>{draft.value.cards.length} 张卡片</span>
          </div>
          {replacement}
          {conflict&&<p className="ex-alert" role="alert">已有同名模板，请返回编辑并更换名称。</p>}
          {limit&&<p className="ex-alert" role="alert">本页已有 {registryLimit} 个模板。请先移除一个，或返回修改名称以替换同名模板。</p>}
          {stale&&<p className="ex-alert" role="alert">模板列表已变化，请取消后重新预览。</p>}
          <Preview value={draft.value}/>
          <div className="ex-notes">
            <p>只识别显示样式与统计选项，不运行脚本，不申请设备权限。</p>
            <p>模板仅在本页生效。确认前请检查卡片和名称，刷新后需重新导入。</p>
          </div>
        </div>:<Editor value={draft.value} update={next=>{fail('');edit({...draft,value:next})}}/>}
      </div>:<div className="ex-view">
        <aside className="ex-shelf">
          <p>内置模板</p>
          <nav aria-label="内置模板">
            {presets.map((p,i)=><button key={p.name} data-first={i===0?'':undefined} data-ex-preset={i} aria-pressed={activeKey===-1-i}
              onClick={()=>view(-1-i)}><Layers3 size={15}/><span>{p.name}</span></button>)}
          </nav>
          <p>本页安装 <span>{state.entries.length} / {registryLimit}</span></p>
          {state.entries.length?<nav aria-label="我的扩展">
            {state.entries.map(row=><button key={row.id} data-ex-installed={row.id}
              aria-pressed={activeKey===row.id} onClick={()=>view(row.id)}>
              <span className="ex-enabled" data-enabled={row.enabled}/><span>{row.spec.name}</span>
              {!row.enabled&&<small>停用</small>}
            </button>)}
          </nav>:<p className="ex-empty">新建一组卡片，或导入队友的 .relayext 模板。</p>}
          <div className="ex-history">
            <button data-cmd="extension-undo" aria-label="撤销模板操作" disabled={!state.canUndo} onClick={()=>history(true)}><Undo2 size={14}/>撤销</button>
            <button data-cmd="extension-redo" aria-label="重做模板操作" disabled={!state.canRedo} onClick={()=>history(false)}><Redo2 size={14}/>重做</button>
          </div>
        </aside>
        <div className="ex-main" data-ex-active={activeKey}>
          <div className="ex-row ex-main-head">
            <h3>{value.name}</h3>
            <div>
              {item?<><button className="mac-plain" data-cmd="extension-toggle"
                onClick={()=>mutate(()=>{
                  registry.setEnabled(item.id,!item.enabled,state.revision)
                  tell(item.enabled?'模板已停用，当前读数已释放。':'已启用，从内置示例开始。')
                })}><Power size={14}/>{disabled?'启用':'停用'}</button>
                <button className="ex-icon" title="移除模板" aria-label="移除模板" data-cmd="extension-remove"
                  onClick={()=>{reset();ask('remove')}}><Trash2 size={15}/></button>
              </>:null}
              <button className="mac-plain" data-cmd="extension-edit" disabled={!item&&full} onClick={customize}>
                {item?<><PenLine size={14}/>编辑</>:<><Copy size={14}/>复制编辑</>}
              </button>
              <button className="mac-plain" data-cmd="extension-export" onClick={exportSpec}>
                <ArrowDownToLine size={15}/>导出模板
              </button>
            </div>
          </div>
          {disabled?<div className="ex-disabled"><Power size={24}/><h4>这组卡片已停用</h4>
            <p>启用后可以重新选择本地读数。</p></div>:
            <Board key={activeKey} value={value}/>}
        </div>
      </div>}
    </div>
    <footer className="sheet-tools ex-footer">
      <span role={problem?'alert':'status'} className={problem?'ex-error':''}>{problem||status||
        (mode==='view'?'模板只保留在本页。刷新前请导出，工程文件不包含模板。':mode==='editor'?'每组最多 6 张卡片。':'仅在本机处理。')}</span>
      {draft&&!question&&<div>
        <button className="mac-plain" data-cmd="extension-cancel" onClick={()=>leave(false)}>取消</button>
        {draft.review?<><button className="mac-plain" data-cmd="extension-back" onClick={()=>{reset();edit({...draft,review:false})}}>
          {draft.imported?'编辑':'返回编辑'}
        </button>
        <button className="mac-primary" data-cmd="extension-apply" onClick={apply} disabled={!!(conflict||stale||limit)}>
          <Check size={15}/>{replacing?'替换同名模板':draft.id?'应用修改':'添加到本页'}
        </button></>:
        <button className="mac-primary" data-cmd="extension-preview" onClick={preview}>预览<ChevronRight size={14}/></button>}
      </div>}
    </footer>
  </Sheet>
}
