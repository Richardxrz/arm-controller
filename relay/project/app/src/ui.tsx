import type {ReactNode,ButtonHTMLAttributes,CSSProperties} from 'react'
import {ChevronDown, Gamepad2, Cpu, CircuitBoard, Keyboard, Mouse, Unplug, type LucideIcon} from 'lucide-react'
import type {Sensor} from './signal.ts'

export const tint=(s:string)=>({'--tint':s} as CSSProperties)
export function Brand(){
  return <div className="wordmark" aria-label="Relay"><svg width="36" height="34" viewBox="0 0 40 36" fill="currentColor" aria-hidden="true">
    <path d="M1 31 15.2 5h8.1L9.1 31Z"/>
    <path d="M13 31 27.2 5h8.1L21.1 31Z"/>
    <path d="m25 31 6.8-12.5 6.7 12.5Z"/>
  </svg><b>Relay</b></div>
}

type IBProps=ButtonHTMLAttributes<HTMLButtonElement>&{label:string;icon:LucideIcon;size?:number;active?:boolean}
export function IconBtn({label,icon:Icon,size=16,active,className='',...props}:IBProps){
  return <button type="button" aria-label={label} title={label} aria-pressed={active} className={'ib '+(active?'on ':'')+className} {...props}><Icon size={size}/></button>
}

export function PanelTitle({icon:Icon,children,extra,count}:{icon:LucideIcon;children:ReactNode;extra?:ReactNode;count?:number}){
  return <header className="panel-head">
    <h2><Icon size={17}/>{children}{count!=null&&<span className="count">{count}</span>}</h2>
    <div className="panel-options">{extra}</div>
  </header>
}

export function Switch({checked,label,change,disabled}:{checked:boolean;label:string;change:()=>void;disabled?:boolean}){
  return <button className="toggle" role="switch" aria-label={label} aria-checked={checked} onClick={change} disabled={disabled}><span/></button>
}

export function Picker({value,label,values,change}:{value:string;label:string;values:(string|[string,string])[];change:(s:string)=>void}){
  return <div className="picker">
    <select aria-label={label} value={value} onChange={e=>change(e.target.value)}>
      {values.map(x=>Array.isArray(x)?<option key={x[0]} value={x[0]}>{x[1]}</option>:<option key={x}>{x}</option>)}
    </select>
    <ChevronDown size={14}/>
  </div>
}

const deviceIcons:Record<Sensor,LucideIcon>={pad:Gamepad2,stm:Cpu,esp:CircuitBoard,keys:Keyboard,mouse:Mouse,node:Unplug}

export function Glyph({type}:{type:Sensor}){
  const Symbol=deviceIcons[type]
  return <span className={'glyph '+type} aria-hidden="true"><Symbol size={21} strokeWidth={1.6}/></span>
}
