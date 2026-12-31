import {isFinish,type Finish} from './finish.ts'

export type Scheme='light'|'dark'|'auto'
export type Glass='glass'|'mist'|'solid'
export const skies=['sakura','glacier','cedar','dusk','aurora','graphite'] as const
export type Sky=typeof skies[number]
export type Look={
  wall:Sky; scheme:Scheme; material:Glass; accent:string; opacity:number; sky:boolean; finish:Finish
  wash?:number; glints?:boolean; art?:boolean
}
export type Personal={name:string;look:Look}
export const appearanceKey='relay.appearance.v1'
export const personalKey='relay.appearance.saved.v1'

type Recipe={name:string;desc:string;look:Look;light:[string,string,string];dark:[string,string,string]}
export const collection:Record<Sky,Recipe>={
  sakura:{name:'樱花粉',desc:'樱粉与珍珠灰',
    look:{wall:'sakura',scheme:'light',material:'glass',accent:'#ae3d6b',sky:true,opacity:76,finish:'粉晶'},
    light:['#fbecf2','#eebacb','#dac3e3'],dark:['#21151f','#4f3145','#392638']},
  glacier:{name:'冰川蓝',desc:'冰蓝与浅雾紫',
    look:{wall:'glacier',scheme:'light',material:'glass',accent:'#2262cc',sky:true,opacity:69,finish:'冰晶'},
    light:['#f8fcff','#aecdea','#799bd2'],dark:['#10192b','#264664','#416688']},
  cedar:{name:'松林雾',desc:'鼠尾草与青瓷',
    look:{wall:'cedar',scheme:'light',material:'glass',accent:'#087867',sky:true,opacity:80,finish:'钛银'},
    light:['#f2f7e9','#abcfc6','#4a927c'],dark:['#0c1d1d','#12413f','#33786b']},
  dusk:{name:'杏橙落日',desc:'暖砂与杏仁白',
    look:{wall:'dusk',scheme:'light',material:'glass',accent:'#b05416',sky:true,opacity:72,finish:'琥珀'},
    light:['#fff6e3','#f7cdab','#e08e76'],dark:['#261826','#693845','#c3654e']},
  aurora:{name:'极光夜',desc:'深海与微光',
    look:{wall:'aurora',scheme:'dark',material:'glass',accent:'#8064de',sky:true,opacity:67,finish:'烟晶'},
    light:['#f0efff','#c4c7fd','#8b86c5'],dark:['#101427','#273760','#594b90']},
  graphite:{name:'石墨灰',desc:'纯色与拉丝银',
    look:{wall:'graphite',scheme:'dark',material:'solid',accent:'#5278aa',sky:true,opacity:100,finish:'钛银'},
    light:['#f7f8f9','#e4e8ec','#ced3db'],dark:['#17191e','#272c32','#353b43']}
}
export const accents=['#ae3d6b','#c34146','#b05416','#997000','#337749','#087867','#166888','#2262cc','#8064de','#6a6873']
export const original=()=>({...collection.sakura.look})
export function validLook(v:unknown):v is Look{
  if(!v || typeof v!=='object')return false
  const x=v as Look
  return skies.includes(x.wall)&&['light','dark','auto'].includes(x.scheme)&&['glass','mist','solid'].includes(x.material)&&
    typeof x.accent==='string'&&/^#[a-f0-9]{6}$/i.test(x.accent)&&typeof x.sky==='boolean'&&isFinish(x.finish)&&
    Number.isInteger(x.opacity)&&x.opacity>=50&&x.opacity<=100&&
    (x.wash===undefined||(Number.isInteger(x.wash)&&x.wash>=0&&x.wash<=100))&&
    (x.glints===undefined||typeof x.glints==='boolean')&&(x.art===undefined||typeof x.art==='boolean')
}
export function readLook(dark:boolean,sky:boolean,finish:Finish):Look{
  try{
    const s=JSON.parse(localStorage.getItem(appearanceKey)||'null')
    if(validLook(s))return s
  }catch{ /* 使用旧版外观 */ }
  return {...original(),scheme:dark?'dark':'light',sky,finish}
}
export function readPersonal():Personal[]{
  try{
    const list=JSON.parse(localStorage.getItem(personalKey)||'[]')
    if(Array.isArray(list))return list.filter(v=>v&&typeof v.name==='string'&&v.name.trim()&&v.name.length<=20&&validLook(v.look)).slice(0,16)
  }catch{ /* 本地存储可能不可用 */ }
  return []
}
export function darkFor(l:Look,systemDark:boolean){return l.scheme==='auto'?systemDark:l.scheme==='dark'}
export function sameLook(a:Look,b:Look){return (Object.keys(original()) as (keyof Look)[]).every(k=>a[k]===b[k])&&
  (a.wash??70)===(b.wash??70)&&(a.glints!==false)===(b.glints!==false)&&!!a.art===!!b.art}
function rgb(hex:string){return [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16))}
export function mix(a:string,b:string,f:number){
  const second=rgb(b)
  return '#'+rgb(a).map((v,i)=>Math.round(v+(second[i]-v)*Math.min(1,Math.max(0,f))).toString(16).padStart(2,'0')).join('')
}
function luminance(c:string){
  return rgb(c).reduce((sum,v,i)=>{
    const s=v/255
    return sum+[.2126,.7152,.0722][i]*(s<=.04045?s/12.92:((s+.055)/1.055)**2.4)
  },0)
}
export function contrast(a:string,b:string){
  const x=luminance(a),y=luminance(b)
  return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)
}
function legible(color:string,base:string,dark:boolean,ratio=5){
  for(let i=0;i<=40;i++){
    const swatch=mix(color,dark?'#ffffff':'#000000',i/40)
    if(contrast(swatch,base)>=ratio)return swatch
  }
  return dark?'#ffffff':'#000000'
}
const alpha=(s:string,n:number)=>s+Math.round(Math.max(0,Math.min(1,n))*255).toString(16).padStart(2,'0')
// 漫射底色。中央光域给半透明连杆留出轮廓，暖色和冷色只在画面边缘相遇。
const washColors:Record<Sky,[string,string,string,string,string]>={
  sakura:  ['#f2dee1','#e39bb4','#c3badb','#fce6d3','#bcacc8'],
  glacier: ['#dbe4ed','#85b5d4','#b2b4d8','#ffefd7','#9aacc5'],
  cedar:   ['#dae5df','#80b2ac','#a2c2b1','#f4e5c6','#9caeaf'],
  dusk:    ['#f0e0d6','#edb38e','#cfa7aa','#fff1d5','#b79f9c'],
  aurora:  ['#e1dfed','#b9a6e5','#92c8d6','#f4dfed','#9c9bbc'],
  graphite:['#dfe2e5','#a4b1bd','#b7bec7','#f6efe4','#a6aeb4']
}
export function washLayers(wall:Sky,amount=70){
  const intensity=Math.min(1,Math.max(0,amount/100))
  const [base,main,cool,warm,rim]=washColors[wall]
  const gray='#dfe2e5'
  const center=mix(gray,base,intensity)
  const hue=(color:string,level=1)=>mix(center,color,intensity*level)
  const left=hue(main),right=hue(cool),glow=hue(warm),shade=mix('#bcc2ca',rim,intensity)
  // 在浅色透明连杆背后用中性的柔光遮一小部分高亮区域。
  const shadeBehind=!intensity?gray:wall==='glacier'?'#718696':wall==='sakura'?'#8996a9':'#838c94'
  const lights:[number,number,number,number,string,number,number][]=[
    [38,33,40,28,alpha(shadeBehind,intensity*(wall==='glacier'?.42:.19)),0,98],
    [48,35,41,65,alpha(mix(center,'#ffffff',.35),.68),0,97],
    [47,63,17,-10,mix(glow,'#ffffff',.25),2,98],
    [43,62,80,3,alpha(mix(right,'#fffaff',.21),.87),0,96],
    [48,60,94,51,alpha(left,.83),0,96],
    [48,53,-7,33,left,6,97],
    [41,59,11,95,right,0,96],
    [44,67,59,99,alpha(glow,.88),0,100],
  ]
  return {lights,base:[mix(center,'#ffffff',.24),center,mix(center,shade,.57),shade]}
}
export function studio(wall:Sky,amount=70){
  const {lights,base}=washLayers(wall,amount)
  return [...lights.map(([rx,ry,x,y,color,from,to])=>
    'radial-gradient(ellipse '+rx+'% '+ry+'% at '+x+'% '+y+'%,'+color+(from?' '+from+'%':'')+',transparent '+to+'%)'),
    'linear-gradient(161deg,'+base[0]+','+base[1]+' 43%,'+base[2]+' 86%,'+base[3]+')'
  ].join(',')
}
export const hasArt=(look:Look,dark:boolean)=>look.sky&&(dark||look.art===true)
export const highlights=(look:Look)=>look.material==='glass'&&look.opacity<100&&look.glints!==false
export const legacyLook=():Look=>({...original(),art:true,glints:false})
export function appearanceTokens(l:Look,dark:boolean):Record<string,string>{
  const recipe=collection[l.wall]
  const [sky,mid,far]=dark?recipe.dark:recipe.light
  const white='#ffffff',black='#000000',rose=l.wall==='sakura'
  const panel=rose?(dark?'#2d232d':'#fffafa'):mix(dark?'#191c21':white,mid,dark?.28:.1)
  const ink=rose?(dark?'#fff6fa':'#261e27'):mix(dark?'#fcfcfe':'#131824',far,dark?.055:.09)
  const darkBase=dark?mix(panel,mid,.31):mix(panel,mid,.22)
  const tint=legible(l.accent,darkBase,dark,5.1)
  const onColor=contrast(white,tint)>contrast(black,tint)?white:black
  const primary=rose?(dark?'#ffeff6':'#28242b'):mix(ink,far,dark?.07:.055)
  const opacity=l.material==='solid'?1:l.material==='mist'?.65+.35*l.opacity/100:l.opacity/100
  const solid=opacity===1
  const stage=!dark&&!hasArt(l,dark)?studio(l.wall,l.sky?l.wash:0):rose?(dark?
    'radial-gradient(ellipse at 38% 14%,#644254 1%,transparent 50%),radial-gradient(ellipse at 77% 62%,#4a324b 0%,transparent 58%),linear-gradient(140deg,#412933,#211921 56%,#120f15)':
    'radial-gradient(ellipse at 53% 22%,#fff7f5 1%,transparent 42%),radial-gradient(ellipse at 7% 34%,#f7bbcf 0%,transparent 43%),radial-gradient(ellipse at 83% 45%,#eeb2c7 0%,transparent 50%),radial-gradient(ellipse at 28% 82%,#e1d6ed,transparent 55%),linear-gradient(130deg,#fbd8e4,#ffeaf0 58%,#f7cedb)'):
    'radial-gradient(ellipse 54% 61% at 41% 36%,'+sky+',transparent 100%),linear-gradient(135deg,'+mid+','+mix(mid,sky,.56)+' 68%,'+mid+')'
  return {
    '--page':sky,'--panel':panel,'--bar':mix(panel,mid,.12),'--field':mix(panel,ink,dark?.06:.015),
    '--panel-2':mix(panel,mid,.19),'--side':mix(panel,mid,.09),'--surface':panel,
    '--text':ink,'--medium':mix(ink,panel,.12),'--soft':mix(ink,panel,dark?.18:.22),'--faint':mix(ink,panel,.25),
    '--brand':ink,'--accent':tint,'--on-accent':onColor,'--hot':legible(l.accent,darkBase,dark,6.5),
    '--active':mix(panel,l.accent,dark?.29:.145),'--hover':alpha(tint,.09),'--swatch':l.accent,
    '--primary':primary,'--primary-hi':mix(primary,l.accent,.19),'--on-primary':dark?'#16171d':white,
    '--edge':mix(panel,ink,.16),'--edge-soft':alpha(ink,.1),'--line':alpha(ink,.16),'--line-strong':mix(panel,ink,.32),
    '--subtle':alpha(ink,.045),'--keycap':mix(panel,mid,.1),'--inset':mix(panel,ink,.11),'--sink':mix(panel,ink,.073),
    '--control':dark?alpha(white,.14):alpha(white,.95),'--on-control':ink,'--rim':alpha(white,dark?.21:.89),'--gloss':alpha(white,dark?.15:1),
    '--stage':stage,'--lens-base':alpha(panel,solid?1:Math.max(dark?.47:.29,opacity-.31)),
    '--stage-ink':mix(ink,panel,.14),'--crystal':alpha(panel,solid?1:Math.max(.48,opacity-.2)),
    '--frost':alpha(panel,solid?1:Math.max(dark?.72:.65,opacity)),'--glass-line':solid?alpha(ink,.13):alpha(white,dark?.17:.87),'--tint-edge':alpha(white,dark?.2:.93),
    '--sheet':alpha(panel,Math.max(.95,opacity)),'--far-wall':far,'--mid-wall':mid,
    '--soft-shadow':alpha(dark?black:mix(ink,far,.44),dark?.36:.15),
    '--lens':solid?'0 2px 12px -4px var(--soft-shadow)':'inset 0 1px 1px '+alpha(white,dark?.16:.8)+', inset 0 -1px 1px '+alpha(ink,.06)+', 0 9px 26px -10px var(--soft-shadow)',
    '--cast':'0 8px 25px -9px var(--soft-shadow)','--silver':'inset 0 1px 1px '+alpha(white,dark?.15:.72)+',0 2px 6px var(--soft-shadow)'
  }
}
