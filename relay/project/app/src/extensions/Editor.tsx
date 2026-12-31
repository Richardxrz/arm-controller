import {useRef,useState} from 'react'
import {ChevronDown,ChevronUp,Plus,Trash2} from 'lucide-react'
import {extensionLimits,type CardSpec,type ExtensionSpec,type Tint} from './manifest.ts'
import {displayText,nextCard,quantityText,statText,tintText} from './templates.ts'

type Props={value:ExtensionSpec;update:(next:ExtensionSpec)=>void}

export function Editor({value,update}:Props){
  const [active,select]=useState(0)
  const cards=value.cards
  const current=cards[active]
  const title=useRef<HTMLInputElement>(null)
  const jump=(n:number,focus=false)=>{
    select(n)
    if(focus)requestAnimationFrame(()=>{title.current?.focus();title.current?.select()})
  }
  function set(patch:Partial<CardSpec>){
    update({...value,cards:cards.map((c,i)=>i===active?{...c,...patch}:c)})
  }
  function move(direction:-1|1){
    const target=active+direction
    if(target<0||target>=cards.length)return
    const next=cards.slice()
    next[active]=next[target];next[target]=current
    update({...value,cards:next});jump(target)
  }
  function add(){
    if(cards.length>=extensionLimits.cards)return
    update({...value,cards:[...cards,nextCard(cards)]})
    jump(cards.length,true)
  }
  function remove(){
    if(cards.length===1)return
    update({...value,cards:cards.filter((_,i)=>i!==active)})
    jump(Math.min(active,cards.length-2),true)
  }
  return <div className="ex-edit">
    <label className="ex-input">模板名称
      <input type="text" data-ex-start="" data-cmd="extension-name" value={value.name} placeholder="给模板取个名字"
        autoComplete="off" spellCheck={false} maxLength={extensionLimits.name*2}
        onChange={e=>update({...value,name:e.target.value})}/>
      <small>{Array.from(value.name).length} / {extensionLimits.name}</small>
    </label>
    <div className="ex-count">
      <span>卡片 · {cards.length} / {extensionLimits.cards}</span>
      <button className="link-action" data-cmd="extension-add-card" disabled={cards.length>=extensionLimits.cards}
        onClick={add}><Plus size={14}/>添加卡片</button>
    </div>
    <nav className="ex-switch" aria-label="编辑卡片">
      {cards.map((card,i)=><button key={i} aria-pressed={i===active} data-ex-editor={i} data-tint={card.tint}
        onClick={()=>jump(i)}><i/><span>{i+1} · {card.title||'未命名'}</span></button>)}
    </nav>
    <div className="ex-properties">
      <div className="ex-row">
        <strong>第 {active+1} 张卡片</strong>
        <div>
          <button aria-label="卡片前移" title="前移" data-cmd="extension-up" disabled={active===0} onClick={()=>move(-1)}>
            <ChevronUp size={15}/>
          </button>
          <button aria-label="卡片后移" title="后移" data-cmd="extension-down" disabled={active===cards.length-1} onClick={()=>move(1)}>
            <ChevronDown size={15}/>
          </button>
          <button disabled={cards.length===1} data-cmd="extension-remove-card" aria-label="移除当前卡片"
            title="移除当前卡片" onClick={remove}><Trash2 size={15}/></button>
        </div>
      </div>
      <label className="ex-input">卡片标题
        <input ref={title} type="text" placeholder="这张卡片显示什么" value={current.title}
          autoComplete="off" spellCheck={false} maxLength={extensionLimits.title*2}
          data-cmd="extension-title" onChange={e=>set({title:e.target.value})}/>
        <small>{Array.from(current.title).length} / {extensionLimits.title}</small>
      </label>
      <div className="ex-fields">
        <label>观测量
          <select value={current.quantity} data-cmd="extension-quantity" onChange={e=>{
            const next=e.target.value as CardSpec['quantity']
            const auto=current.title===quantityText[current.quantity]&&!cards.some(c=>c.title===quantityText[next])
            set({quantity:next,...(auto?{title:quantityText[next]}:{})})
          }}>
            {Object.entries(quantityText).map(([id,text])=><option key={id} value={id}>{text}</option>)}
          </select>
        </label>
        <label>主数值
          <select value={current.stat} data-cmd="extension-stat" onChange={e=>set({stat:e.target.value as CardSpec['stat']})}>
            {Object.entries(statText).map(([id,text])=><option key={id} value={id}>{text}</option>)}
          </select>
        </label>
        <label>显示方式
          <select value={current.display} data-cmd="extension-display" onChange={e=>set({display:e.target.value as CardSpec['display']})}>
            {Object.entries(displayText).map(([id,text])=><option key={id} value={id}>{text}</option>)}
          </select>
        </label>
      </div>
      <div className="ex-tints" role="group" aria-label="卡片颜色">
        {Object.entries(tintText).map(([id,text])=><button key={id} data-tint={id} data-ex-color={id}
          onClick={()=>set({tint:id as Tint})} aria-pressed={id===current.tint}><i/>{text}</button>)}
      </div>
    </div>
    <p className="ex-hint">预览时使用内置示例。模板名称和卡片标题会随文件分享，请避免填写个人信息。</p>
  </div>
}
