import {PanelsTopLeft,Gauge,ChevronDown,Activity,ArrowUpRight,Pause,Radio,Palette,Orbit,Grid2X2,Tag,Sun,Moon,SlidersHorizontal,Contrast,PanelTop,Search,X,Settings2,MousePointer2} from 'lucide-react'
import {useEffect,useRef,useState} from 'react'
import {useLive,useStatusBus} from './engine.ts'
import {bus} from './engine.ts'
import {tools,type RunCommand,type Tool} from './mac/commands.ts'
import {collection} from './appearance.ts'
import {fmt} from './signal.ts'
import {ProjectInfo} from './mac/Projects.tsx'
import {apple} from './mac/commands.ts'

function Recording(){
  const {elapsed}=useLive()
  return <span className="island-time"><Radio size={14}/>{fmt(elapsed)}</span>
}

export function Island({page,inspect,mode,run,pinned}:{page:number;inspect:()=>void;mode:()=>void;run:RunCommand;pinned:Tool[]}){
  const {record,rate,reception,active,devices,running,plotPaused,prefs,look}=useStatusBus()
  const [open,reveal]=useState(false)
  const root=useRef<HTMLDivElement>(null)
  const trigger=useRef<HTMLButtonElement>(null)
  const snap=open?reception.snapshot():null
  const paused=plotPaused&&page===0
  const live=record?'record':paused?'paused':page===3?'playback':'active'
  const launch=(id:string)=>{reveal(false);run(id)}
  const toggles=[
    ['dark',prefs.dark?'深色':'浅色',prefs.dark?Moon:Sun],
    ['grid','网格',Grid2X2],['marks','标注',Tag],['coords','坐标',Orbit],['reduce','减动效',SlidersHorizontal]
  ] as const
  useEffect(()=>{reveal(false)},[page])
  useEffect(()=>{
    const center=()=>{reveal(true);trigger.current?.focus({preventScroll:true})}
    const dismiss=()=>reveal(false)
    window.addEventListener('relay:center',center)
    window.addEventListener('relay:dismiss-center',dismiss)
    return ()=>{window.removeEventListener('relay:center',center);window.removeEventListener('relay:dismiss-center',dismiss)}
  },[])
  useEffect(()=>{
    if(!open)return
    bus.clearInput()
    const away=(e:Event)=>{if(!root.current?.contains(e.target as Node))reveal(false)}
    const exit=(e:KeyboardEvent)=>{if(e.key==='Escape'){reveal(false);trigger.current?.focus()}}
    document.addEventListener('pointerdown',away,true)
    document.addEventListener('focusin',away,true)
    document.addEventListener('keydown',exit)
    return ()=>{
      document.removeEventListener('pointerdown',away,true)
      document.removeEventListener('focusin',away,true)
      document.removeEventListener('keydown',exit)
    }
  },[open])
  return <div className="island-rail" data-capture-keys="">
    <div className={'island'+(open?' expanded':'')} data-state={live} ref={root}>
      <div className="island-line">
        <button className="environment" aria-label="模拟环境" title="查看当前环境" onClick={()=>{reveal(false);mode()}}>
          <i className="island-light" data-running={running}/><span>模拟环境</span>
        </button>
        <button className="island-toggle" ref={trigger} aria-expanded={open} aria-controls="island-details"
          aria-label={open?'收起状态岛':'展开状态岛'} title={open?'收起控制中心':'控制中心 · 显示与诊断'} onClick={()=>reveal(!open)}>
          <span key={live} className="island-focus">
            {record?<Recording/>:paused?<><Pause size={12}/>波形暂停</>:page===3?<><Activity size={13}/>回放</>:
              <><Activity size={15}/>{rate?rate+' Hz':'采样中'}</>}
          </span>
          <ChevronDown className="island-chevron" size={13}/>
        </button>
      </div>
      <div id="island-details" className="island-details" role="region" aria-label="控制中心" aria-hidden={!open} inert={!open}>
        {snap&&<>
          <div className="cc-head"><strong>控制中心</strong>
            <button aria-label="关闭控制中心" onClick={()=>{reveal(false);trigger.current?.focus()}}><X size={15}/></button>
          </div>
          <div className="cc-shortcuts">
            <button onClick={()=>launch('theme')}><i className="cc-disk"><Palette size={17}/></i><span>主题库<small>{collection[look.wall].name} · {look.finish}</small></span></button>
            <button onClick={()=>launch('spot')}><i><Search size={17}/></i><span>全局搜索<small>查找与跳转</small></span></button>
          </div>
          <div className="cc-toggles">{toggles.map(([key,label,Icon])=>
            <button key={key} aria-label={'控制中心 · '+label} aria-pressed={prefs[key]} onClick={()=>bus.setting(key)}>
              <i><Icon size={17}/></i>{label}
            </button>)}</div>
          <label className="cc-glass"><Contrast size={15}/>不透明度
            <input type="range" min={50} max={100} value={look.material==='solid'?100:look.opacity}
              aria-label="控制中心面板不透明度"
              onChange={e=>bus.setLook({...look,material:look.material==='solid'?'glass':look.material,opacity:e.target.valueAsNumber})}/>
            <output>{look.material==='solid'?100:look.opacity}%</output>
          </label>
          <div className="cc-tools">
            <button aria-label="控制中心 · 画面性能" onClick={()=>launch('performance')}><Gauge size={14}/>性能</button>
            <button onClick={()=>launch('gesture')}><MousePointer2 size={14}/>手势</button>
            <button onClick={()=>launch('edit')}><PanelTop size={14}/>工具栏</button>
            <button onClick={()=>launch('prefs')}><Settings2 size={14}/>设置</button>
          </div>
          <div className="cc-tools cc-project">
            <button className="cc-layout" aria-label="控制中心 · 工作台布局" onClick={()=>launch('layout')}><PanelsTopLeft size={14}/>工作台布局</button>
            <button aria-label="控制中心 · 项目与存档" onClick={()=>launch('project')}><ProjectInfo/><small>{apple?'⌘ S':'Ctrl S'}</small></button>
          </div>
          <div className="cc-folded">
            {pinned.map((key,i)=>{
              const tool=tools[key], Icon=tool.icon
              return <button key={key} data-order={i} onClick={()=>launch(key)}><Icon size={13}/>{tool.name}</button>
            })}
          </div>
          <div className="island-cells">
            <div><span>当前采样</span><b>{rate?rate+' Hz':'—'}</b></div>
            <div><span>启用输入</span><b>{active} / {devices.length}</b></div>
            <div><span>收样间隔 P95</span><b>{snap.p95===null?'—':snap.p95.toFixed(1)+' ms'}</b></div>
          </div>
          <button className="island-more" onClick={()=>{reveal(false);inspect()}}>
            <span>{record?'正在录制六轴数据':paused?'仅暂停波形，仍在采样':snap.missing+snap.repeat+snap.invalid+snap.badBatch?'采样时间戳有异常':running?'已接收 '+snap.samples.toLocaleString('zh-CN')+' 帧':'等待模拟数据'}</span>
            <strong>诊断<ArrowUpRight size={14}/></strong>
          </button>
        </>}
      </div>
    </div>
  </div>
}
