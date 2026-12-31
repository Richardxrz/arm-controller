import {defaultLayout,panelIds,sameLayout,type PanelId,type SplitKey,type WorkbenchLayout} from './layout.ts'

export type WorkspaceSize={
  width:number;height:number;viewportWidth:number;viewportHeight:number
  padding:number;gap:number
}
export type Grip={
  key:SplitKey;label:string;axis:'x'|'y'
  // 以 CSS 网格线定位，不重排或重新挂载正在运行的面板。
  column:string;row:string;sign:1|-1
  value:number;min:number;max:number;span:number
}
export type LayoutPlan={
  size:'desktop'|'compact'|'mobile'
  areas:PanelId[][];columns:string;rows:string;grips:Grip[]
  docked:boolean;stock:boolean;centerWidth:number
}

const clamp=(v:number,min:number,max:number)=>Math.max(min,Math.min(max,v))
const px=(n:number)=>Math.round(n*100)/100+'px'
const flex='minmax(0,1fr)'
const fromPercent=(value:number|null,span:number,natural:number)=>{
  return value===null?natural:span*value/100
}

function mobile(layout:WorkbenchLayout,size:WorkspaceSize,inspect:boolean):LayoutPlan{
  const two=size.viewportWidth>545
  const rows:{items:PanelId[];height:string}[]=[]
  function add(ids:PanelId[],height:string){
    const items=ids.filter(id=>layout.visible.includes(id)||(inspect&&id==='events'))
    if(!items.length)return
    if(layout.side==='left')items.reverse()
    if(two)rows.push({items:items.length===1?[items[0],items[0]]:items,height})
    else for(const id of items)rows.push({items:[id],height})
  }
  const primary=()=>{
    add(['scene'],two?'clamp(320px,56vw,410px)':'315px')
    add(['devices','joints'],two?'385px':'380px')
  }
  const secondary=()=>{
    add(['chart'],layout.visible.includes('scene')?'222px':'clamp(255px,46vh,450px)')
    add(['monitor','events'],'195px')
  }
  if(layout.secondary==='top'){secondary();primary()}else{primary();secondary()}
  return {size:'mobile',stock:sameLayout(layout,defaultLayout()),docked:true,centerWidth:size.width,
    areas:rows.map(row=>row.items),columns:two?flex+' '+flex:flex,rows:rows.map(row=>row.height).join(' '),grips:[]}
}

type Column={group:'input'|'main'|'side';top?:PanelId;bottom?:PanelId}
const pair=(c:Column)=>!!c.top&&!!c.bottom

export function planLayout(layout:WorkbenchLayout,size:WorkspaceSize,inspect=false):LayoutPlan{
  if(size.viewportWidth<=740)return mobile(layout,size,inspect)
  const desktop=size.viewportWidth>=1001&&size.viewportHeight>=641
  const shown=(p:PanelId)=>layout.visible.includes(p)?p:undefined
  const docked=!desktop||!shown('scene')||layout.inputs==='docked'
  const columns:Column[]=[]
  function add(group:Column['group'],top?:PanelId,bottom?:PanelId){
    if(top||bottom)columns.push({group,top,bottom})
  }
  if(docked)add('input',shown('devices'),shown('monitor'))
  add('main',shown('scene'),shown('chart'))
  add('side',shown('joints'),shown('events'))
  if(layout.side==='left')columns.reverse()
  const divided=columns.some(pair)
  const lowerFirst=layout.secondary==='top'
  const top=columns.map(c=>c.top??c.bottom!)
  const bottom=columns.map(c=>c.bottom??c.top!)
  const areas=divided?(lowerFirst?[bottom,top]:[top,bottom]):[top]
  const has=(group:Column['group'])=>columns.some(c=>c.group===group)
  const room=Math.max(1,size.width-size.padding*2-(columns.length-1)*size.gap)
  const height=Math.max(1,size.height-(divided?size.gap:0))
  const grips:Grip[]=[]
  // 中央可以只留一块画布，也可只展示数据。始终留一个弹性栏吸收小数像素。
  const fluid=has('main')?'main':has('side')?'side':'input'
  const input=has('input')&&fluid!=='input',side=has('side')&&fluid!=='side'
  let inputWidth=0,sideWidth=0
  const widths:Partial<Record<Column['group'],string>>={[fluid]:flex}
  if(desktop){
    const minInput=input?184:0
    const minSide=side?(shown('joints')?260:225):0
    const minMain=fluid==='main'?(docked?420:shown('monitor')?632:485):294
    const available=Math.max(minInput+minSide,room-minMain)
    if(input)inputWidth=clamp(fromPercent(layout.inputWidth,room,clamp(size.width*.17,202,292)),
      minInput,Math.min(390,available-minSide))
    if(side)sideWidth=clamp(fromPercent(layout.sideWidth,room,clamp(size.viewportWidth*.225,272,394)),
      minSide,Math.min(512,available-inputWidth))
    function edge(group:'input'|'side',key:SplitKey,label:string,value:number,min:number,max:number){
      widths[group]=px(value)
      const index=columns.findIndex(c=>c.group===group)
      if(max-min<2)return
      grips.push({key,axis:'x',label,value,min,max,span:room,sign:index===0?1:-1,
        column:String(index===0?2:index+1),row:'1 / -1'})
    }
    if(input)edge('input','inputWidth','调整输入栏宽度',inputWidth,minInput,Math.min(390,available-sideWidth))
    if(side)edge('side','sideWidth','调整参数栏宽度',sideWidth,minSide,Math.min(512,available-inputWidth))
  }else{
    // 小窗口采用现有紧凑控件，不改写用户在大屏调整的比例。
    if(input)widths.input='minmax(170px,23%)'
    if(side)widths.side='minmax(210px,26%)'
  }
  let rows=flex
  if(divided){
    let strip='var(--bottom)'
    if(desktop){
      const min=shown('monitor')&&docked?154:shown('events')?144:134
      const upper=columns.some(c=>c.top==='joints'&&pair(c))?clamp(size.viewportHeight*.43,330,413):260
      const max=Math.max(min,Math.min(height-upper,height*.72))
      const value=clamp(fromPercent(layout.secondaryHeight,height,clamp(size.viewportHeight*.245,164,307)),min,max)
      strip=px(value)
      // 分隔线只落在真正拆分的列上，避免遮住跨越两行的图表或模型。
      for(let i=0;i<columns.length&&max-min>=2;i++){
        if(!pair(columns[i]))continue
        const start=i
        while(i+1<columns.length&&pair(columns[i+1]))i++
        const label=columns[start].group==='side'?'调整日志区高度':columns[start].group==='input'&&start===i?'调整监视区高度':'调整下方面板高度'
        grips.push({key:'secondaryHeight',label:lowerFirst?label.replace('下方','上方'):label,axis:'y',
          value,min,max,span:height,sign:lowerFirst?1:-1,column:(start+1)+' / '+(i+2),row:'2'})
      }
    }
    rows=lowerFirst?strip+' '+flex:flex+' '+strip
  }
  return {
    size:desktop?'desktop':'compact',areas,columns:columns.map(c=>widths[c.group]).join(' '),rows,grips,
    docked,stock:sameLayout(layout,defaultLayout()),centerWidth:room-inputWidth-sideWidth
  }
}

export function gridAreas(plan:LayoutPlan){
  return plan.areas.map(row=>'"'+row.join(' ')+'"').join(' ')
}
export function hiddenPanels(layout:WorkbenchLayout){
  return panelIds.filter(id=>!layout.visible.includes(id)).join(' ')
}
export function setSplit(layout:WorkbenchLayout,grip:Grip,pxValue:number|null):WorkbenchLayout{
  if(pxValue===null)return {...layout,[grip.key]:null}
  if(!Number.isFinite(pxValue))return layout
  const desired=clamp(pxValue,grip.min,grip.max)
  if(Math.abs(desired-grip.value)<.01)return layout
  const ratio=clamp(Math.round(desired*10000/grip.span)/100,1,99)
  return {...layout,[grip.key]:ratio}
}
export function moveSplit(layout:WorkbenchLayout,grip:Grip,delta:number){
  return setSplit(layout,grip,grip.value+delta*grip.sign)
}
export function keySplit(layout:WorkbenchLayout,grip:Grip,key:string,large=false){
  if(key==='Home')return setSplit(layout,grip,grip.min)
  if(key==='End')return setSplit(layout,grip,grip.max)
  if(key==='Enter'||key==='0')return setSplit(layout,grip,null)
  const step=large?24:8
  if(key===(grip.axis==='x'?'ArrowLeft':'ArrowUp'))return moveSplit(layout,grip,-step)
  if(key===(grip.axis==='x'?'ArrowRight':'ArrowDown'))return moveSplit(layout,grip,step)
  return null
}
