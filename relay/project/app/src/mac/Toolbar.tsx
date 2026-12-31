import {useState,type DragEvent} from 'react'
import {ArrowDown,ArrowUp,GripVertical,MinusCircle,PlusCircle,RotateCcw,X} from 'lucide-react'
import {IconBtn} from '../ui.tsx'
import {Sheet} from './Sheet.tsx'
import {tools,toolKeys,defaultBar,type Tool} from './commands.ts'

export function ToolbarEditor({current,apply,close}:{current:Tool[];apply:(bar:Tool[])=>void;close:()=>void}){
  const [keys,set]=useState(current)
  const [over,hover]=useState('')
  function move(src:Tool,idx:number){
    const left=keys.filter(k=>k!==src)
    left.splice(idx,0,src)
    if(left.length<=5)set(left)
  }
  function drop(e:DragEvent,id:Tool){
    e.preventDefault();hover('')
    const token=e.dataTransfer.getData('text/x-relay-tool') as Tool
    if(keys.includes(token))move(token,keys.indexOf(id))
  }
  return <Sheet title="自定义工具栏" close={close} kind="mac-center toolbar-panel">
    <header className="sheet-head"><h2>自定义工具栏</h2><IconBtn icon={X} label="关闭工具栏设置" onClick={close}/></header>
    <div className="sheet-scroll">
      <p className="sheet-caption">拖动排序或使用上下箭头。最多固定五项，窄窗口可在控制中心找到更多工具。</p>
      <div className="bar-preview">{keys.map(k=>{const Icon=tools[k].icon;return <span key={k}><Icon size={18}/></span>})}</div>
      {keys.map((k,i)=>{
        const {name,icon:Icon}=tools[k]
        return <div className={'bar-edit-row'+(over===k?' drop':'')} key={k} draggable onDragStart={e=>e.dataTransfer.setData('text/x-relay-tool',k)}
          onDragOver={e=>{e.preventDefault();hover(k)}} onDragEnd={()=>hover('')} onDrop={e=>drop(e,k)}>
          <GripVertical size={15}/><Icon size={17}/><strong>{name}</strong>
          <IconBtn icon={ArrowUp} label={'上移'+name} disabled={!i} onClick={()=>move(k,i-1)}/>
          <IconBtn icon={ArrowDown} label={'下移'+name} disabled={i===keys.length-1} onClick={()=>move(k,i+1)}/>
          <IconBtn icon={MinusCircle} label={'移除'+name} disabled={keys.length===1} onClick={()=>set(keys.filter(t=>t!==k))}/>
        </div>
      })}
      <div className="look-rule"/>
      {toolKeys.filter(k=>!keys.includes(k)).map(k=>{
        const {name,icon:Icon}=tools[k]
        return <div key={k} className="bar-edit-row spare"><Icon size={17}/><strong>{name}</strong>
          <IconBtn icon={PlusCircle} label={'固定'+name} disabled={keys.length>=5} onClick={()=>set([...keys,k])}/></div>
      })}
    </div>
    <footer className="sheet-tools">
      <button className="link-action" onClick={()=>set(defaultBar)}><RotateCcw size={13}/>恢复默认</button>
      <button className="mac-plain" onClick={close}>取消</button>
      <button className="mac-primary" onClick={()=>apply(keys)}>完成</button>
    </footer>
  </Sheet>
}
