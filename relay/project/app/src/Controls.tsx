import {useEffect,useRef,useState} from 'react'
import {Check,X,Keyboard,Mouse,Settings2,Bookmark,FolderOpen} from 'lucide-react'
import {Picker,IconBtn} from './ui.tsx'
import {useLive,bus} from './engine.ts'
import {channels,joints,type Device,type Route,mapped} from './signal.ts'
import {pairOf,pairText,normalKey,keyName,preset,pairs,overlaps,label,isLocal,validSaved,type Pair} from './bindings.ts'

type Edit=(r:Partial<Route>)=>void
function Configure({i,r,save,close}:{i:number;r:Route;save:Edit;close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null)
  const keys=r.source.startsWith('keys.')
  const [rate,setRate]=useState(!!r.rate)
  const [pair,assign]=useState<Pair>(pairOf(r))
  const [listening,listen]=useState<number|null>(null)
  const [error,warn]=useState('')
  useEffect(()=>{
    const el=ref.current!
    bus.clearInput()
    el.showModal()
    return ()=>el.close()
  },[])
  useEffect(()=>{
    if(listening===null)return
    const record=(e:KeyboardEvent)=>{
      if(e.code==='Tab')return
      e.preventDefault();e.stopImmediatePropagation()
      if(e.code==='Escape'){listen(null);return}
      if(e.repeat||e.isComposing)return
      const key=normalKey(e.code)
      if(e.ctrlKey||e.altKey||e.metaKey||!key){warn('请按单个字母、数字、方向键、空格或 Shift');return}
      if(pair[1-listening]===key){warn('正反两个方向请使用不同按键');return}
      const next:Pair=[...pair];next[listening]=key
      assign(next);listen(null);warn('')
    }
    window.addEventListener('keydown',record,true)
    return ()=>window.removeEventListener('keydown',record,true)
  },[listening,pair])
  return <dialog ref={ref} className="bind-dialog" aria-label={'配置 J'+i} onCancel={e=>{e.preventDefault();close()}}>
    <header><h2>J{i}　{joints[i]}</h2><IconBtn label="关闭" icon={X} onClick={close}/></header>
    {keys?<><p>点下方按钮，再按想用的键。按 Esc 取消录入。</p>
      <div className="bind-pair">{pair.map((v,n)=><div key={n}>
        <span>{n===0?'负向 −':'正向 ＋'}</span>
        <button aria-label={n===0?'录入负向键':'录入正向键'} aria-pressed={listening===n} onClick={()=>{listen(n);warn('')}}>{listening===n?'请按键…':keyName(v)||'未绑定'}</button>
        <button onClick={()=>{assign(n?[pair[0],'']:['',pair[1]]);listen(null);warn('')}}>清除</button>
      </div>)}</div></>:<p>当前使用鼠标{label(r)}。映射滚轮后，按住 Alt 滚动可调整工作台镜头。</p>}
    {error&&<p role="alert">{error}</p>}
    <h3>响应方式</h3>
    <div className="response">
    <button aria-pressed={rate} onClick={()=>{setRate(true);listen(null)}}><b>连续调节</b><span>按住改变角度，松开停在当前位置。满量约 {(r.source==='mouse.0'||r.source==='mouse.1'?36:32)*r.gain}°/秒。</span></button>
    <button aria-pressed={!rate} onClick={()=>{setRate(false);listen(null)}}><b>直接映射</b><span>角度跟随输入，松开按键回到 0°。鼠标位置以窗口中心为零。</span></button>
    </div>
    <footer><span>{r.flip?'已反向 · ':''}仅控制模拟关节</span><button className="primary" disabled={keys&&!pair.some(Boolean)||listening!==null} onClick={()=>{save(keys?{source:'keys.4',pair,rate}:{rate});close()}}><Check size={15}/>确定</button></footer>
  </dialog>
}
export function SourceControl({i,r,d,change}:{i:number;r:Route;d:Device;change:Edit}){
  const [open,show]=useState(false)
  const idx=r.source.split('.')[1]
  const options:[string,string][]=channels(d).map((v,k)=>[String(k),k===4&&d.id==='keys'&&idx==='4'?pairText(pairOf(r)):v])
  return <div className="source-line">
    <Picker label={'J'+i+' 输入通道'} values={options} value={idx} change={v=>{
      change({source:d.id+'.'+v,...(d.id==='keys'&&v==='4'?{pair:r.pair??pairs[i]}:{})})
      if(d.id==='keys'&&v==='4')show(true)
    }}/>
    {isLocal(r)&&<button className="binding" title="自定义按键与响应方式" aria-label={'配置 J'+i+' 键鼠'} onClick={()=>show(true)}><Settings2 size={15}/></button>}
    {open&&<Configure i={i} r={r} save={change} close={()=>show(false)}/>}
  </div>
}
const slot='relay.keymap.1'
export function Profiles({routes,edit}:{routes:Route[];edit:(a:Route[])=>void}){
  const save=()=>{
    try{
      if(!validSaved(routes)){bus.toast('临时节点无法跨会话保存，请换成常驻设备',true);return}
      localStorage.setItem(slot,JSON.stringify(routes));bus.toast('方案已保存在本机，载入后可重新应用')
    }catch{bus.toast('当前窗口无法使用本机存储',true)}
  }
  const load=()=>{
    try{
      const rows=JSON.parse(localStorage.getItem(slot)??'null')
      if(!validSaved(rows))throw Error()
      edit(rows)
    }catch{bus.toast('本机还没有有效的保存方案',true)}
  }
  return <div className="profiles">
    <button onClick={()=>edit(preset(false))}><Keyboard size={16}/>六轴键盘</button>
    <button onClick={()=>edit(preset(true))}><Mouse size={15}/>键鼠联控</button>
    <span>修改后点「应用映射」</span>
    <button onClick={save}><Bookmark size={15}/>保存方案</button>
    <button onClick={load}><FolderOpen size={15}/>载入方案</button>
  </div>
}
export function HelpLine({routes}:{routes:Route[]}){
  const shared=overlaps(routes)
  const off=routes.map((r,i)=>!bus.connected(r.source.split('.')[0])?'J'+i:'').filter(Boolean)
  return <div className="notice-line" role="status">
    {off.length?off.join('、')+' 的输入设备已停用，请在设备中心启用。':
    shared.length?'多个关节共用 '+shared.join('、')+'，按下会一起响应。':
    routes.some(isLocal)?'点通道旁的调节图标换键或切换响应方式。°/s 表示连续调节，° 表示直接映射。仅限模拟。':
    '选择键盘或鼠标可配置按键和响应方式。应用后解除手动接管。'}
  </div>
}
export function SourceBadge({i}:{i:number}){
  const {routes,sources,connected}=useLive()
  const r=routes[i],text=label(r)
  if(!text)return null
  const active=connected(r.source.split('.')[0])
  const v=active?mapped(routes,sources,[])[i]:0
  return <span className="source-badge" data-on={!!v} title={text+' · '+(r.rate?'连续调节':'直接映射')+(r.flip?' · 已反向':'')}>
    {active?(v?(v>0?'＋':'−'):'')+text:'已停用'}</span>
}
