import {useRef,useState,useLayoutEffect,type CSSProperties} from 'react'
import {ArrowLeftRight,Check,ChevronLeft,ChevronRight,Contrast,Eye,SlidersHorizontal,Monitor,Plus,RotateCcw,Sun,Moon,Trash2,X} from 'lucide-react'
import {bus,useStateBus} from '../engine.ts'
import {finishes,type Finish} from '../finish.ts'
import {IconBtn,Switch} from '../ui.tsx'
import {collection,skies,legacyLook,accents,personalKey,type Look,type Personal,type Glass,type Scheme,readPersonal,sameLook,darkFor} from '../appearance.ts'
import {Sheet} from './Sheet.tsx'
import {Scenery} from './Scenery.tsx'

const surfaceLabels:Record<Glass,string>={glass:'液态玻璃',mist:'柔雾玻璃',solid:'实色面板'}
const modeList=[['light','浅色',Sun],['dark','深色',Moon],['auto','系统',Monitor]] as const
const rgb=(n:number)=>'#'+n.toString(16).padStart(6,'0')
function Wallpaper({style,name,selected,set}:{style:Look;name:string;selected:boolean;set:()=>void}){
  const dark=darkFor(style,window.matchMedia('(prefers-color-scheme:dark)').matches)
  const tones=collection[style.wall][dark?'dark':'light']
  return <button className="look-card" aria-label={name} aria-pressed={selected} onClick={set} title={name+' · '+surfaceLabels[style.material]}>
    <span className="look-scene" style={{background:'linear-gradient(160deg,'+tones[0]+','+tones[1]+')'}}>
      <Scenery look={style} dark={dark} card/>
      <i className="look-palette"><i style={{background:style.accent}}/><i style={{background:rgb(finishes[style.finish].color[0])}}/><i style={{background:rgb(finishes[style.finish].color[1])}}/></i>
      {selected&&<span className="look-selected"><Check size={11} strokeWidth={3}/></span>}
    </span><span className="look-name">{name}</span>
  </button>
}

export function Themes({close,preview}:{close:()=>void;preview?:Look['wall']}){
  const [start]=useState(()=>bus.look)
  const [draft,show]=useState(start)
  const [keep,pin]=useState(false)
  const [saved,setSaved]=useState(readPersonal)
  const [label,type]=useState('')
  const [naming,ask]=useState(false)
  const [deleting,remove]=useState('')
  const [error,report]=useState('')
  const [comparing,compare]=useState(false)
  const [side,move]=useState(false)
  const [folded,fold]=useState(false)
  const active=useRef(false)
  const finished=useRef(false)
  const {prefs,reduced}=useStateBus()
  const put=(look:Look)=>{
    active.current=false;compare(false);show(look);bus.setLook(look,false)
  }
  useLayoutEffect(()=>{if(preview)put(collection[preview].look)},[preview])
  const change=(value:Partial<Look>)=>put({...draft,...value})
  const pick=(look:Look)=>put(keep?{...look,finish:draft.finish}:look)
  const saveList=(list:Personal[])=>{
    try{
      localStorage.setItem(personalKey,JSON.stringify(list))
      setSaved(list);report('');remove('');ask(false);type('')
    }catch{report('无法保存到本机，请检查本地存储空间。')}
  }
  const submit=()=>{
    const name=label.trim()
    if(!name){report('请填写名称');return}
    if(saved.length>=16){report('已保存 16 套，请先移除一套。');return}
    if(saved.some(v=>v.name===name)||skies.some(s=>collection[s].name===name)){report('这个名称已在使用，请换一个。');return}
    saveList([{name,look:draft},...saved])
  }
  const exit=()=>{
    if(finished.current)return
    finished.current=true
    bus.setLook(start,false);close()
  }
  const accept=()=>{
    if(finished.current)return
    finished.current=true
    if(bus.setLook(draft))bus.toast('外观已应用 · '+collection[draft.wall].name)
    close()
  }
  const before=()=>{
    if(active.current)return
    active.current=true;compare(true);bus.setLook(start,false)
  }
  const after=()=>{
    if(!active.current||finished.current)return
    active.current=false;compare(false);bus.setLook(draft,false)
  }
  const stop=()=>{if(naming||deleting){ask(false);remove('');report('')}else exit()}
  return <Sheet title="主题库" close={stop} kind={'look-panel'+(side?' left-sheet':'')+(folded?' folded':'')}>
    <header className="sheet-head">
      <div><h2>主题库</h2><small aria-live="polite">{comparing?'切换前的外观':sameLook(draft,start)?'当前外观':'正在预览 · 尚未应用'}</small></div>
      <div>
        <IconBtn label={folded?'继续调整主题':'收起面板预览全图'} icon={folded?SlidersHorizontal:Eye} onClick={()=>fold(!folded)}/>
        <IconBtn label={side?'面板移至右侧':'面板移至左侧'} className="dock-side" icon={side?ChevronRight:ChevronLeft} onClick={()=>move(!side)}/>
        <IconBtn label="关闭主题库" icon={X} onClick={exit}/>
      </div>
    </header>
    <div className="sheet-scroll look-body" hidden={folded}>
      <div className="look-group-head"><strong>精选主题</strong>
        <button className="link-action" title="恢复原版樱霞与粉晶材质" onClick={()=>put(legacyLook())}><RotateCcw size={13}/>恢复原版</button>
      </div>
      <div className="look-grid">
        {skies.map(k=><Wallpaper name={collection[k].name} key={k} style={collection[k].look}
          selected={draft.wall===k} set={()=>pick(collection[k].look)}/>)}
      </div>
      <div className="look-rule"/>
      <div className="look-row">
        <strong>外观</strong><div className="mac-segment">
          {modeList.map(([id,label,Icon])=><button key={id} aria-pressed={draft.scheme===id} onClick={()=>change({scheme:id as Scheme})}>
            <Icon size={14}/>{label}</button>)}
        </div>
      </div>
      <div className="look-row"><strong>强调色</strong>
        <label className="look-color" title="选择自定义颜色">
          <span className="color-wheel"/><span>{draft.accent.toUpperCase()}</span>
          <input aria-label="自定义强调色" type="color" value={draft.accent} onChange={e=>change({accent:e.target.value})}/>
        </label>
      </div>
      <div className="tint-list">{accents.map(c=><button key={c} aria-label={'强调色 '+c} aria-pressed={draft.accent===c}
        style={{'--dot':c} as CSSProperties} onClick={()=>change({accent:c})}><span>{draft.accent===c&&<Check size={13}/>}</span></button>)}</div>
      <div className="look-row"><strong>面板</strong><div className="mac-segment">
        {(Object.keys(surfaceLabels) as Glass[]).map(k=><button key={k} aria-pressed={draft.material===k}
          onClick={()=>change({material:k,opacity:draft.material==='solid'&&k!=='solid'?76:draft.opacity})}>{surfaceLabels[k]}</button>)}
      </div></div>
      <label className="look-range"><Contrast size={15}/>不透明度
        <input type="range" min={50} max={100} aria-label="面板不透明度" disabled={draft.material==='solid'} value={draft.material==='solid'?100:draft.opacity} onChange={e=>change({opacity:e.target.valueAsNumber})}/>
        <output>{draft.material==='solid'?100:draft.opacity}%</output></label>
      {draft.material==='glass'&&draft.opacity<100&&<div className="look-row look-glints">
        <strong>交互高光 <small>{reduced?'减少动效已生效':'跟随指针和按压'}</small></strong>
        <Switch label="交互高光" checked={draft.glints!==false} change={()=>change({glints:draft.glints===false})}/>
      </div>}
      <div className="look-row"><strong>背景</strong>{prefs.dark?
        <Switch label="显示主题背景" checked={draft.sky} change={()=>change({sky:!draft.sky})}/>:
        <div className="mac-segment" aria-label="背景风格" role="group">
          <button aria-pressed={!draft.sky} onClick={()=>change({sky:false})}>素灰</button>
          <button aria-pressed={draft.sky&&!draft.art} onClick={()=>change({sky:true,art:false})}>柔光</button>
          <button aria-pressed={draft.sky&&!!draft.art} onClick={()=>change({sky:true,art:true})}>风景</button>
        </div>}</div>
      {!prefs.dark&&draft.sky&&!draft.art&&<label className="look-range"><Sun size={15}/>底色浓度
        <input type="range" min={0} max={100} aria-label="底色浓度" value={draft.wash??70} onChange={e=>change({wash:e.target.valueAsNumber})}/>
        <output>{draft.wash??70}%</output></label>}
      <div className="look-rule"/>
      <div className="look-row"><strong>机械臂材质 <small>{draft.finish}</small></strong>
        <label className="keep-finish"><input type="checkbox" checked={keep} onChange={()=>pin(!keep)}/>换主题时保留材质</label>
      </div>
      <div className="finish-strip">
        {(Object.keys(finishes) as Finish[]).map(k=><button key={k} aria-label={'材质 '+k} aria-pressed={draft.finish===k}
          onClick={()=>change({finish:k})}><i style={{backgroundColor:rgb(finishes[k].color[k==='樱铠'?2:0])}}/>{k}</button>)}
      </div>
      <div className="look-rule"/>
      <div className="look-group-head"><strong>我的主题 <small>{saved.length} / 16</small></strong>
        <button className="link-action" onClick={()=>{ask(true);remove('');report('')}}><Plus size={14}/>存为新主题</button>
      </div>
      {naming&&<form className="name-chip" onSubmit={e=>{e.preventDefault();submit()}}>
        <input autoFocus aria-label="主题名称" placeholder="例如，夜间调试" value={label} maxLength={20} onChange={e=>type(e.target.value)}/>
        <button type="button" className="mac-plain" onClick={()=>{ask(false);report('')}}>取消</button>
        <button className="mac-primary" type="submit">保存</button>
      </form>}
      {error&&<p className="mac-error" role="alert">{error}</p>}
      {saved.length>0?<div className="look-grid mine">
        {saved.map(({name,look})=><div className="mine-entry" key={name}>
          <Wallpaper name={name} style={look} selected={sameLook(look,draft)} set={()=>pick(look)}/>
          {deleting!==name?<IconBtn icon={Trash2} size={12} label={'删除 '+name} onClick={()=>{remove(name);ask(false)}}/>:
            <div className="mine-ask"><button onClick={()=>remove('')}>取消</button>
              <button onClick={()=>saveList(saved.filter(s=>s.name!==name))}>删除</button></div>}
        </div>)}
      </div>:<p className="sheet-caption">把当前搭配保存到本机，下次可以直接选用。</p>}
    </div>
    <footer className="sheet-tools">
      <button className="compare-hold" disabled={sameLook(start,draft)}
        onPointerDown={e=>{if(e.button===0){e.currentTarget.setPointerCapture(e.pointerId);before()}}}
        onPointerUp={after} onLostPointerCapture={after} onPointerCancel={after} onBlur={after}
        onKeyDown={e=>{if(e.code==='Space'||e.code==='Enter'){e.preventDefault();before()}}}
        onKeyUp={e=>{if(e.code==='Space'||e.code==='Enter')after()}}><ArrowLeftRight size={14}/>按住对比</button>
      <button className="mac-plain" onClick={exit}>取消</button>
      <button className="mac-primary" onClick={accept}>应用主题</button>
    </footer>
  </Sheet>
}
