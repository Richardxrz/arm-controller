// Inspect the active mapping without modifying input state or the stored map.
import {keyName,pairOf} from './bindings.ts'
import {channels,joints,type Device,type Input,type Route} from './signal.ts'

export const validJoint=(value:unknown):value is number=>
  typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<joints.length

export function inputInfo(route:Route,devices:Device[]){
  const [id,channel]=route.source.split('.')
  const device=devices.find(d=>d.id===id)
  const keys=id==='keys'?pairOf(route):null
  const name=keys?keys.map(keyName).filter(Boolean).join(' / '):device?channels(device)[+channel]:''
  return {id,device,keys,name:name||'未映射',enabled:!!device?.active}
}

// Only discrete inputs can acquire temporary focus. Ordinary pointer movement
// must not steal the highlighted curve from a hovering or selected joint.
export function actuated(route:Route,input:Input){
  if(route.source.startsWith('keys.'))return pairOf(route).some(k=>!!k&&input.keys.has(k))
  switch(route.source){
    case 'mouse.2':return !!(input.buttons&1)
    case 'mouse.3':return !!(input.buttons&2)
    case 'mouse.4':return !!(input.buttons&4)
    case 'mouse.5':return !!input.wheel
    case 'mouse.6':return !!(input.buttons&3)
    case 'mouse.7':return !!(input.buttons&24)
    default:return false
  }
}

export function pressedJoint(routes:Route[],input:Input,devices:Device[],manual?:(number|null)[]){
  if(!input.keys.size&&!input.buttons&&!input.wheel)return -1
  return routes.findIndex((r,i)=>manual?.[i]==null&&actuated(r,input)&&
    devices.some(d=>d.active&&d.id===r.source.split('.')[0]))
}

export function hintRoute(routes:Route[],devices:Device[],input:Input,focus:number){
  const local=(r:Route)=>r.source.startsWith('keys.')||r.source.startsWith('mouse.')
  if(validJoint(focus)&&routes[focus]&&actuated(routes[focus],input))return focus
  const active=pressedJoint(routes,input,devices)
  if(active>=0)return active
  if(validJoint(focus)&&routes[focus]&&local(routes[focus]))return focus
  const first=routes.findIndex(r=>local(r)&&devices.some(d=>d.active&&d.id===r.source.split('.')[0]))
  return first===-1?routes.findIndex(local):first
}

export function shortKey(code:string,compact=false){
  if(code.startsWith('Numpad')){
    const k=code.slice(6)
    const symbols:Record<string,string>={Add:'+',Subtract:'−',Multiply:'×',Divide:'÷',Decimal:'.'}
    return (compact?'N':'Num ')+(symbols[k]||k)
  }
  return keyName(code)
}

export function shortMouse(route:Route){
  return ['鼠标 X','鼠标 Y','左键','右键','中键','滚轮','左右键','侧键'][+route.source.split('.')[1]]??'鼠标'
}
