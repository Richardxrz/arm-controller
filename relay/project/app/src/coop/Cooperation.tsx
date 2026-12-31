import {useCallback,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react'
import {CheckCircle2,FileDown,FolderOpen,Plus,Redo2,RotateCcw,Trash2,Undo2,X} from 'lucide-react'
import {sessionChange} from '../sessionStatus.ts'
import {Sheet} from '../mac/Sheet.tsx'
import {IconBtn} from '../ui.tsx'
import {isDesktop,saveCooperation} from '../bridge.ts'
import {sourceShelf} from '../io/sourceShelf.ts'
import {createStudy,decodeStudy,encodeStudy,hasHandoffDigest,limits,PairEditor,type Selection,type Study} from './handoff.ts'
import {environment,rules,sampleStudy} from './sample.ts'
import {timeline} from './timeline.ts'
import {SourcePicker} from './SourcePicker.tsx'
import {Playback} from './Playback.tsx'
import {AlignmentEditor,LimitsEditor,type Change} from './AlignmentEditor.tsx'
import {markCount,type Peer} from './review.ts'
import {quantities} from './selection.ts'
import './cooperation.css'

type Work={editor:PairEditor;origin:'example'|'local'|'import'}
type Page='playback'|'events'|'limits'
type Preview={action:'import'|'export';study:Study;data:Uint8Array<ArrayBuffer>}
type State={mode:'inspect'|'create'|'clear'|'sample'|'busy'}|{mode:'preview';result:Preview}
// 只在本页保留最后一个会话。原始快照和对时记录永不写入工程、最近文件或自动保存。
let memory:Work|null|undefined
const demo=():Work=>({editor:new PairEditor(sampleStudy()),origin:'example'})
const reset=()=>{memory=undefined;sessionChange({lanes:0,changed:false})}
window.addEventListener('relay:project-change',reset)
window.addEventListener('pagehide',reset)
const origins={example:'四路合成示例',local:'本页记录',import:'已导入的交接包'}
const errorText=(err:unknown)=>err instanceof Error?err.message:'未能完成操作，请检查文件后再试。'
const tabs={playback:'回放',events:'对时标记',limits:'判断条件'}
function download(data:Uint8Array<ArrayBuffer>){
  if(isDesktop){saveCooperation(new TextDecoder('utf-8',{fatal:true}).decode(data));return}
  const a=document.createElement('a'),url=URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}))
  try{
    a.href=url;a.download='Relay-联合回放.relaycoop'
    document.body.appendChild(a);a.click()
  }finally{a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),60000)}
}

function Transfer({result}:{result:Preview}){
  const {study,data,action}=result
  const plan=study.plan
  return <div className="co-transfer">
    <CheckCircle2 size={28}/>
    <h3>{action==='export'?'检查将要分享的内容':'检查要打开的联合回放'}</h3>
    <p>{plan.lanes.length} 路 · {plan.lanes.reduce((n,l)=>n+l.count,0).toLocaleString('zh-CN')} 条 · {markCount(study)} 对标记 · {(data.byteLength/1024).toFixed(1)} KiB</p>
    <div>{plan.lanes.map(l=><div key={l.slot} data-source={l.slot}>
      <strong className="co-letter">{l.slot}</strong><b>{quantities[l.quantity]}</b>
      <span>{l.count.toLocaleString('zh-CN')} 条</span><span>{l.slot==='A'?'参考行 '+plan.cursorLine:l.groups.length+' 组标记'}</span>
    </div>)}</div>
    <p>{action==='export'?'交接包含选中通道的数值、单位、原行号、相对时序、序号、断点、标记、判断条件和游标。已移除原名、备注、设备身份、到达时刻和未选通道。':
      '文件结构和 SHA-256 已核对，无法据此确认作者或对时依据。确认后在本地重新计算，替换当前会话。原文件和工程保持原样。'}</p>
    <p className="co-caution">读数仍可能包含可识别信息。请只与可信合作者交换文件，勿将私人记录上传到公开仓库。</p>
    <details className="co-help"><summary>查看正文 SHA-256</summary>
      <code>{new TextDecoder().decode(data.subarray(11,75))}</code>
    </details>
  </div>
}

export function Cooperation({close}:{close:()=>void}){
  const [work,setWork]=useState<Work|null>(()=>memory===undefined?demo():memory)
  const [mode,setMode]=useState<State>({mode:'inspect'})
  const [page,setPage]=useState<Page>('playback')
  const [peer,choose]=useState<Peer>('B')
  const [study,update]=useState<Study|null>(()=>work?.editor.current??null)
  const [note,inform]=useState(''),[problem,warn]=useState('')
  const [epoch,bump]=useState(0)
  const el=useRef<HTMLInputElement>(null),scroll=useRef<HTMLDivElement>(null)
  const last=useRef<HTMLButtonElement|null>(null)
  const generation=useRef(0)
  const editor=work?.editor
  const view=useMemo(()=>study?timeline(study):null,[study])
  const saved=useSyncExternalStore(sourceShelf.subscribe,sourceShelf.read)
  const initial=useMemo(()=>[...saved.map(s=>s.source),...Array.from({length:4},(_,i)=>environment(i))],[saved])
  const inspecting=mode.mode==='inspect'
  const capable=hasHandoffDigest()
  const cancel=()=>{
    ++generation.current
    warn('');inform('');setMode({mode:'inspect'})
  }
  const switchPage=(p:Page)=>{
    warn('');inform('');setPage(p)
    if(scroll.current)scroll.current.scrollTop=0
  }
  const install=(w:Work|null)=>{
    if(w)timeline(w.editor.current)
    sessionChange({lanes:w&&w.origin!=='example'?w.editor.current.plan.lanes.length:0,changed:w?.origin==='local'})
    memory=w;setWork(w);update(w?.editor.current??null);choose('B')
    bump(n=>n+1);cancel();switchPage('playback')
  }
  useLayoutEffect(()=>{
    const stop=()=>{++generation.current;reset();close()}
    window.addEventListener('relay:project-change',stop)
    window.addEventListener('pagehide',stop)
    return ()=>{
      ++generation.current
      window.removeEventListener('relay:project-change',stop)
      window.removeEventListener('pagehide',stop)
    }
  },[close])
  const root=useRef<HTMLElement>(null)
  useLayoutEffect(()=>{
    const dialog=root.current?.closest('dialog')
    if(!dialog)return
    if(inspecting&&last.current?.dataset.cmd){
      const id=last.current.dataset.cmd
      const back=Array.from(dialog.querySelectorAll<HTMLButtonElement>('button[data-cmd]')).find(x=>x.dataset.cmd===id)
      if(back&&!back.disabled){back.focus({preventScroll:true});return}
    }
    dialog.querySelector<HTMLElement>('[data-first]')?.focus({preventScroll:true})
  },[mode.mode,inspecting])
  const prepare=async(file?:File)=>{
    const token=++generation.current
    warn('');inform('');setMode({mode:'busy'})
    try{
      if(!capable)throw Error('当前环境缺少 SHA-256 支持，无法校验交接包。')
      if(file&&(!/\.relaycoop$/i.test(file.name)||!file.size||file.size>limits.bytes))
        throw Error('请选择非空的 .relaycoop 文件，最大 12 MiB。')
      if(!file&&!study)throw Error('请先创建联合回放。')
      const data=file?new Uint8Array(await file.arrayBuffer()):await encodeStudy(study!)
      if(token!==generation.current)return
      const parsed=file?await decodeStudy(data):study!
      if(token===generation.current)setMode({mode:'preview',result:{study:parsed,data,action:file?'import':'export'}})
    }catch(err){
      if(token===generation.current){cancel();warn(errorText(err))}
    }
  }
  const confirm=()=>{
    try{
      if(mode.mode==='clear'){install(null);return}
      if(mode.mode==='sample'){install(demo());return}
      if(mode.mode!=='preview')return
      const {result}=mode
      if(result.action==='export'){
        download(result.data);cancel()
        inform(isDesktop?'已交给桌面保存窗口，请以保存结果为准。':'已请求浏览器下载 .relaycoop，请检查下载结果。')
      }else{
        install({editor:new PairEditor(result.study),origin:'import'})
        inform('已打开交接包并按保存的条件复算。请核实标记和误差假设。')
      }
    }catch(err){warn(errorText(err))}
  }
  const create=(choices:readonly Selection[])=>{
    try{
      install({editor:new PairEditor(createStudy(choices,rules)),origin:'local'})
      inform('已加入所选通道。请在「对时标记」中为每段选择共同事件，核实「判断条件」。')
    }catch(err){warn(errorText(err))}
  }
  const change:Change=(perform,success='')=>{
    if(!editor)return false
    try{
      const prev=editor.current
      perform(editor);update(editor.current)
      if(editor.current!==prev)sessionChange({lanes:editor.current.plan.lanes.length,changed:true})
      if(work)memory=work
      warn('');inform(success);return true
    }catch(err){inform('');warn(errorText(err));return false}
  }
  const sample=view?.sample
  const seek=useCallback((index:number)=>{
    if(!editor||!sample)return false
    try{
      const next=editor.setCursor(sample('A',index).line)
      update(next)
      if(work)memory=work
      inform('');warn('');return true
    }catch(err){warn(errorText(err));return false}
  },[editor,sample,work])
  const leave=inspecting?close:cancel
  const preview=mode.mode==='preview'?mode.result:null
  const prompt=mode.mode==='clear'?'清空联合回放':mode.mode==='sample'?'恢复合成示例':preview?.action==='export'?'确认导出':'确认打开'

  return <Sheet title="联合回放" kind="coop-sheet" panel="sync" close={leave}>
    <header className="sheet-head" ref={root}>
      <div><h2>{mode.mode==='create'?'选择环境记录':'联合回放'}</h2>
        <small>{mode.mode==='create'?'创建后替换当前会话':work?origins[work.origin]+' · 本机分析':'本机分析'}</small></div>
      <div>
        {inspecting&&<>
          <input hidden type="file" accept=".relaycoop" ref={el} data-cmd="coop-import-file" aria-label="选择联合回放文件"
            onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void prepare(file)}}/>
          <button className="mac-plain" data-cmd="coop-new" aria-label="新建联合回放" title="选择本机快照或 .relayio 文件"
            onClick={e=>{last.current=e.currentTarget;setMode({mode:'create'});warn('');inform('')}}>
            <Plus size={16}/><span>新建</span></button>
          <button className="mac-plain" data-cmd="coop-import" aria-label="打开联合回放" title="打开 .relaycoop 交接包"
            disabled={!capable} onClick={e=>{last.current=e.currentTarget;el.current?.click()}}><FolderOpen size={15}/><span>打开</span></button>
          <button className="mac-plain" data-cmd="coop-export" aria-label="导出联合回放" title="导出 .relaycoop 交接包"
            disabled={!work||!capable} onClick={e=>{last.current=e.currentTarget;void prepare()}}><FileDown size={15}/><span>导出</span></button>
        </>}
        <IconBtn label={inspecting?'关闭联合回放':'取消操作'} icon={X} data-cmd="coop-close" onClick={leave}/>
      </div>
    </header>
    {problem&&<p className="co-alert" role="alert">{problem}</p>}
    {mode.mode==='create'?<SourcePicker initial={initial} busy={false} create={create} cancel={cancel}/>:
      inspecting?<>
        {work&&editor&&study&&view?<div className="sheet-scroll co-body" ref={scroll} key={epoch}
          data-coop-viewer="" data-count={view.count} data-line={view.initial.reference.line} data-marks={markCount(study)}>
          <div className="co-tools">
            <div className="co-tabs" role="group" aria-label="联合回放内容">
              {(Object.keys(tabs) as Page[]).map(id=>
                <button key={id} data-cmd={'coop-'+id} aria-pressed={id===page} onClick={()=>switchPage(id)}>{tabs[id]}</button>)}
            </div>
            <div><span>{view.sources.length} 路 · {markCount(study)} 对标记</span>
              <IconBtn icon={Undo2} label="撤销上次编辑" data-cmd="coop-undo-edit" disabled={!editor.canUndo} onClick={()=>change(e=>e.undo(),'已撤销。')}/>
              <IconBtn icon={Redo2} label="重做上次编辑" data-cmd="coop-redo-edit" disabled={!editor.canRedo} onClick={()=>change(e=>e.redo(),'已重做。')}/>
            </div>
          </div>
          {note&&<p className="co-result" role="status">{note}</p>}
          {!capable&&<p className="co-caution">当前环境缺少 SHA-256 支持。仍可本机查看，请在安全环境中交换文件。</p>}
          {page==='playback'?<Playback view={view} budget={study.plan.policy.maxSeparationMs} seek={seek}
            edit={slot=>{choose(slot);switchPage('events')}}/>:
          page==='events'?<AlignmentEditor view={view} editor={editor} change={change} peer={peer} choose={choose}
            show={index=>{if(seek(index))switchPage('playback')}}/>:<LimitsEditor view={view} editor={editor} change={change}/>}
          <div className="co-tail">
            <span>仅保留在本页，刷新或切换工程时清空。单独导出 .relaycoop 交接。</span>
            <div>
              <button className="link-action" data-cmd="coop-reset" onClick={e=>{last.current=e.currentTarget;warn('');setMode({mode:'sample'})}}>
                <RotateCcw size={13}/>恢复示例</button>
              <button className="link-action" data-cmd="coop-clear" onClick={e=>{last.current=e.currentTarget;warn('');setMode({mode:'clear'})}}>
                <Trash2 size={13}/>清空</button>
            </div>
          </div>
        </div>:<div className="sheet-scroll co-empty">
          <h3>在同一时间轴上复核环境记录</h3>
          <p>点「新建」选择 2 至 4 份 .relayio 快照，或打开已有的 .relaycoop 文件。</p>
          <button className="mac-primary" data-first="" data-cmd="coop-sample" onClick={()=>install(demo())}>体验四路示例</button>
        </div>}
      </>:<>
        <div className="sheet-scroll" aria-busy={mode.mode==='busy'}>
          {mode.mode==='busy'?<p role="status">正在本机核对交接包…</p>:preview?<Transfer result={preview}/>:
            <div className="co-empty"><h3>{prompt}？</h3><p>当前回放和标记将被移除。原文件、设备中心快照和工程不受影响。要保留记录，请先取消并导出。</p></div>}
        </div>
        <footer className="sheet-tools">
          <span className="sheet-caption">{preview?'.relaycoop · v1':'本页会话'}</span>
          <button className="mac-plain" data-first="" data-cmd="coop-dismiss" onClick={cancel}>取消</button>
          {mode.mode!=='busy'&&<button className="mac-primary" data-cmd="coop-confirm" onClick={confirm}>{prompt}</button>}
        </footer>
      </>}
  </Sheet>
}
