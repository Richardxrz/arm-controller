import type {Route} from './signal.ts'
export type Pair=[string,string]
export const pairs:Pair[]=[['A','D'],['S','W'],['Q','E'],['J','L'],['K','I'],['U','O']]
const keyboard:Pair[]=[pairs[0],pairs[1],['','Space'],['','Shift'],['',''],...pairs.slice(2),['ArrowLeft','ArrowRight'],['ArrowDown','ArrowUp']]
export const mouseChannels=['水平位置','垂直位置','左键','右键','中键','滚轮 ↓ / ↑','左键 / 右键','后退 / 前进']
const names:Record<string,string>={ArrowLeft:'←',ArrowRight:'→',ArrowUp:'↑',ArrowDown:'↓',Space:'空格',Shift:'Shift',
  Minus:'−',Equal:'=',BracketLeft:'[',BracketRight:']',Comma:',',Period:'.',Slash:'/',Semicolon:';',Quote:"'",Backquote:'~',Backslash:'\\'}
export function keyName(v:string){return names[v]||v.replace('Digit','').replace('Numpad','小键盘 ')}
export function normalKey(code:string){
  if(/^Key[A-Z]$/.test(code))return code.slice(3)
  if(code==='ShiftLeft'||code==='ShiftRight')return 'Shift'
  if(/^(Digit[0-9]|Numpad([0-9]|Add|Subtract|Multiply|Divide|Decimal)|F[1-9]|F1[0-2])$/.test(code)||Object.hasOwn(names,code))return code
  return ''
}
export function pairOf(r:Route):Pair{
  return r.source==='keys.4'?(r.pair??pairs[0]):keyboard[Number(r.source.split('.')[1])]??['','']
}
export const pairText=(pair:Pair)=>pair.map(keyName).filter(Boolean).join(' / ')
export const keyChannels=keyboard.map((p,i)=>i===4?'自定义按键':pairText(p))
export function keyboardValues(keys:Set<string>){
  return keyboard.map(([a,b])=>32*(Number(keys.has(b))-Number(keys.has(a))))
}
export function label(r:Route){
  if(r.source.startsWith('keys.'))return pairText(pairOf(r))
  if(r.source.startsWith('mouse.'))return mouseChannels[+r.source.split('.')[1]]
  return ''
}
export const isLocal=(r:Route)=>/^(keys|mouse)\./.test(r.source)
export function preset(mixed:boolean):Route[]{
  return pairs.map((pair,i)=>mixed&&i>=3
    ?{source:'mouse.'+[0,1,5][i-3],gain:1,flip:false,rate:i===5}
    :{source:'keys.4',pair:[...pair],gain:1,flip:false,rate:true})
}
export function drive(r:Route,v:number,previous:number,dt:number){
  if(!r.rate||!isLocal(r))return v
  return Math.min(90,Math.max(-90,previous+v*Math.max(0,Math.min(.05,dt))))
}
export function overlaps(routes:Route[]){
  const used=new Set<string>(),shared=new Set<string>()
  for(const r of routes)if(r.source.startsWith('keys.'))for(const key of pairOf(r)){
    if(!key)continue
    if(used.has(key))shared.add(key)
    used.add(key)
  }
  return [...shared].map(keyName)
}
export function validSaved(rows:unknown):rows is Route[]{
  return Array.isArray(rows)&&rows.length===6&&Array.from(rows).every(r=>r&&typeof r.source==='string'&&
    /^(pad\.[0-5]|keys\.([0-9]|10)|mouse\.[0-7]|stm\.[01]|esp\.[01])$/.test(r.source)&&
    [.25,.5,.75,1,1.25,1.5,2].includes(r.gain)&&typeof r.flip==='boolean'&&
    (r.rate===undefined||typeof r.rate==='boolean')&&
    (r.source!=='keys.4'||(Array.isArray(r.pair)&&r.pair.length===2&&r.pair[0]!==r.pair[1]&&r.pair.every((s:unknown)=>typeof s==='string'&&(s===''||normalKey(s.length===1?'Key'+s:s)===s)))))
}
