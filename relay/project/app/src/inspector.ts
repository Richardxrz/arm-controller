// Inspect the active mapping without modifying input state or the stored map.
import type {Material,Mesh,MeshStandardMaterial} from 'three'
import {keyName,pairOf} from './bindings.ts'
import {channels,darkInk,lightInk,joints,type Device,type Input,type Route} from './signal.ts'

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

// Opposing directions can both be visibly held while their input cancels.
export function opposed(route:Route,input:Input){
  if(route.source.startsWith('keys.'))return pairOf(route).every(k=>!!k&&input.keys.has(k))
  if(route.source==='mouse.6')return (input.buttons&3)===3
  if(route.source==='mouse.7')return (input.buttons&24)===24
  return false
}

type Overrides=(number|null)[]
function heldRoute(routes:Route[],input:Input,devices:Device[],preferred:number,eligible:(i:number)=>boolean){
  if(!input.keys.size&&!input.buttons&&!input.wheel)return -1
  const match=(r:Route,i:number)=>actuated(r,input)&&eligible(i)&&devices.some(d=>d.active&&d.id===r.source.split('.')[0])
  if(validJoint(preferred)&&routes[preferred]&&match(routes[preferred],preferred))return preferred
  return routes.findIndex(match)
}

export function pressedJoint(routes:Route[],input:Input,devices:Device[],manual?:Overrides,preferred=-1){
  return heldRoute(routes,input,devices,preferred,i=>manual?.[i]==null&&!opposed(routes[i],input))
}

// Keep the editable selection independent of the temporary visual focus.
// A pin protects the graph and model together. It never redirects an input.
export function inspectionFocus(chosen:number,fixed:boolean,pressed:number,hover:number){
  const focus=fixed&&validJoint(chosen)?chosen:validJoint(pressed)?pressed:
    validJoint(chosen)?chosen:validJoint(hover)?hover:-1
  return {focus,activity:focus===pressed?focus:-1}
}

export function hintRoute(routes:Route[],devices:Device[],input:Input,focus:number,manual?:Overrides){
  const local=(r:Route)=>r.source.startsWith('keys.')||r.source.startsWith('mouse.')
  const active=pressedJoint(routes,input,devices,manual,focus)
  if(active>=0)return active
  const physical=heldRoute(routes,input,devices,focus,()=>true)
  if(physical>=0)return physical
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

// Display only. Moving housings have explicit joint IDs. The static stand
// shares J0's shell ID and attachments are independent of the joint cue.
export function partOfJoint(part:Mesh,joint:number){
  if(!validJoint(joint)||!part.visible||part.userData.attachment||part.name==='base'||part.name==='Sakura_Base')return false
  const id=part.userData.drive??part.userData.shell
  return id===undefined?part.name==='J'+joint:id===joint
}

export const cueColor=(joint:number,dark:boolean)=>
  validJoint(joint)?parseInt((dark?darkInk:lightInk)[joint].slice(1),16):-1

// Native image data uses RGBA bytes. Leave the opacity and depth unchanged.
const blend=(a:number,b:number)=>((a&255)*5+(b&255)*3+4)>>3
export function cuePixel(pixel:number,ink:number){
  return (pixel&0xff000000)|blend(pixel,ink>>>16)|(blend(pixel>>>8,ink>>>8)<<8)|(blend(pixel>>>16,ink)<<16)
}

type Surface=Material|Material[]
export class JointCue{
  private readonly copies=new Map<MeshStandardMaterial,MeshStandardMaterial>()
  private readonly targets:{part:Mesh,normal:Surface,lit:Surface}[]=[]

  select(parts:readonly Mesh[],joint:number,dark:boolean){
    this.targets.length=0
    const ink=cueColor(joint,dark)
    if(ink<0)return
    const variant=(source:Material)=>{
      const original=source as MeshStandardMaterial
      if(!original.isMeshStandardMaterial)return source
      let copy=this.copies.get(original)
      if(!copy){
        copy=original.clone()
        this.copies.set(original,copy)
      }else{
        const rebuild=copy.transparent!==original.transparent
        copy.copy(original)
        if(rebuild)copy.needsUpdate=true
      }
      // Three does not clone shader callbacks. The alternate finish reuses
      // the existing shaders and alpha settings, even after a theme switch.
      copy.customProgramCacheKey=original.customProgramCacheKey
      copy.onBeforeCompile=original.onBeforeCompile
      copy.emissive.setHex(ink)
      copy.emissiveIntensity=dark ? .33 : .62
      copy.color.lerp(copy.emissive,.3)
      return copy
    }
    const shared=new Map<Surface,Surface>()
    for(const part of parts)if(partOfJoint(part,joint)){
      const normal=part.material
      let lit=shared.get(normal)
      if(!lit){
        lit=Array.isArray(normal)?normal.map(variant):variant(normal)
        shared.set(normal,lit)
      }
      this.targets.push({part,normal,lit})
    }
  }

  draw(render:()=>void){
    // The stage can be reused by replay immediately after this render.
    try{
      for(const item of this.targets)item.part.material=item.lit
      render()
    }finally{
      for(const item of this.targets)item.part.material=item.normal
    }
  }

  dispose(){
    this.targets.length=0
    for(const copy of this.copies.values())copy.dispose()
    this.copies.clear()
  }
}
