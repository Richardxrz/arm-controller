import {useState,useLayoutEffect,useRef} from 'react'
import {ArrowDown,ArrowUp,CornerDownLeft,Search,X} from 'lucide-react'
import {bus} from '../engine.ts'
import {actions,matching,entry,type RunCommand,type Action} from './commands.ts'
import {Sheet} from './Sheet.tsx'

const historyKey='relay.search.recent.v1'
function recent(){
  try{
    const ids=JSON.parse(localStorage.getItem(historyKey)||'[]')
    if(Array.isArray(ids)&&ids.every(v=>typeof v==='string'))return [...new Set(ids as string[])].slice(0,4)
  }catch{ /* 搜索不依赖本机历史 */ }
  return [] as string[]
}
export function Spotlight({close,run}:{close:()=>void;run:RunCommand}){
  const [ids]=useState(recent)
  const [commands]=useState(()=>{
    const all=actions(bus.prefs.dark)
    const history=all.find(x=>x.id==='playback')!
    const device=all.find(x=>x.id==='devices')!
    return [...all,...bus.captures.map(c=>entry('clip:'+c.id,c.name,'录制片段','录制 回放 '+c.date,history.icon)),
      ...bus.devices.map(d=>entry('device:'+d.id,d.name,'输入设备',d.info,device.icon))]
  })
  const [query,search]=useState('')
  const [current,select]=useState(0)
  const results=matching(commands,query,ids)
  const chosen=results[current]
  const list=useRef<HTMLDivElement>(null)
  const input=useRef<HTMLInputElement>(null)
  function execute(x:Action){
    if(!/^(clip|device):/.test(x.id))try{
      localStorage.setItem(historyKey,JSON.stringify([x.id,...ids.filter(k=>k!==x.id)].slice(0,4)))
    }catch{ /* 不保存输入文本 */ }
    run(x.id)
  }
  useLayoutEffect(()=>{
    list.current?.querySelector<HTMLElement>('[aria-selected=true]')?.scrollIntoView({block:'nearest'})
  },[current,query])
  return <Sheet title="全局搜索" close={close} kind="spotlight">
    <div className="spot-entry">
      <Search size={23}/>
      <input ref={input} data-first="" role="combobox" aria-label="搜索命令" autoComplete="off" spellCheck={false}
        aria-controls="relay-results" aria-expanded={true} aria-autocomplete="list"
        aria-activedescendant={chosen?'spot-'+current:undefined}
        placeholder="搜索功能、关节、模型或录制…" value={query}
        onChange={e=>{search(e.target.value);select(0)}}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing||e.keyCode===229)return
          const offset=e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0
          if(offset&&results.length){e.preventDefault();select((current+offset+results.length)%results.length)}
          if(e.key==='Enter'&&chosen){e.preventDefault();execute(chosen)}
        }}/>
      {query?<button className="ib" aria-label="清空搜索" onClick={()=>{search('');select(0);input.current?.focus()}}><X size={15}/></button>:
        <button className="spot-esc" aria-label="关闭搜索" onClick={close}>esc</button>}
    </div>
    <div className="spot-result" role="listbox" aria-label="搜索结果" ref={list} id="relay-results">
      {!results.length?<p className="spot-empty">没有匹配项，试试「主题」或「J4」</p>:
        results.map((x,i)=>{
          const Icon=x.icon
          return <button role="option" aria-selected={current===i} tabIndex={-1} id={'spot-'+i} key={x.id}
            onMouseDown={e=>e.preventDefault()} onPointerMove={e=>{if(e.pointerType==='mouse'&&(e.movementX||e.movementY))select(i)}} onClick={()=>execute(x)}>
            <i><Icon size={17}/></i><strong>{x.name}</strong>
            <small>{!query&&ids.includes(x.id)?'最近使用':x.group}</small>
            {current===i&&<CornerDownLeft size={14}/>}
          </button>
        })}
    </div>
    <footer className="spot-foot"><span>{results.length} 项</span>
      <span><ArrowUp size={13}/><ArrowDown size={13}/>选择</span>
      <span><CornerDownLeft size={13}/>打开</span><span>Esc 关闭</span>
    </footer>
  </Sheet>
}
