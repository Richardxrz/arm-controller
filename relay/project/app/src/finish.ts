// Display-only finishes. No physical parameters, pose data or geometry.
export const finishes={
  '粉晶':{color:[0xf39ab6,0xfffaf6,0xe7799a,0xc4bec0],metal:[.135,.245,.15,.88],rough:[.164,.285,.138,.213]},
  '烟晶':{color:[0x95b5c5,0x394047,0x607886,0xc7cdd0],metal:[.14,.63,.18,.91],rough:[.146,.287,.133,.214]},
  '冰晶':{color:[0xc4e8f6,0x404347,0x8acce4,0xd7cab8],metal:[.10,.58,.12,.9],rough:[.115,.306,.108,.19]},
  '钛银':{color:[0xc5c2bb,0x373c42,0x7c7c7c,0xd0c9bd],metal:[.81,.56,.85,.91],rough:[.34,.315,.26,.225]},
  '岩黑':{color:[0x575b60,0x33373f,0xbab8b2,0xb2ac9e],metal:[.70,.51,.82,.91],rough:[.365,.33,.305,.24]},
  '琥珀':{color:[0xbcbdbd,0x34383d,0xd5752a,0xbab8b1],metal:[.76,.55,.52,.87],rough:[.35,.33,.31,.24]},
  '樱铠':{color:[0xddd8d7,0xfff7ef,0xe7829d,0xbab7bc],metal:[.63,.25,.34,.87],rough:[.32,.28,.21,.225]},
  '原色':{color:[0xb9bec4,0x414853,0x516b82,0x8e9ba9],metal:[.76,.43,.64,.84],rough:[.36,.36,.335,.245]}
} as const
export type Finish=keyof typeof finishes
export function sheetOpacity(name:Finish,index:number){
  if(index!==0&&index!==2)return 1
  if(name==='粉晶')return index===0?.36:.54
  if(name==='烟晶')return index===0?.305:.465
  if(name==='冰晶')return index===0?.155:.265
  return 1
}
export function isFinish(name:any):name is Finish{
  return typeof name==='string'&&Object.hasOwn(finishes,name)
}
export function storedFinish():Finish{
  try{const id=localStorage.getItem('relay.visual.finish')
    if(isFinish(id))return id
  }catch{/* Offline and privacy modes may disable storage. */}
  return '粉晶'
}
