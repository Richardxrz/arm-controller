// 工作区只保存面板标识、排列和比例。不同尺寸的窗口分别决定实际像素位置。
export const panelIds=['devices','scene','joints','monitor','chart','events'] as const
export type PanelId=typeof panelIds[number]
export const panelNames:Record<PanelId,string>={
  devices:'输入设备',scene:'三维模型',joints:'关节参数',monitor:'输入监视',chart:'实时波形',events:'事件日志'
}
export const presetIds=['daily','model','analysis','input','demo'] as const
export type LayoutPreset=typeof presetIds[number]
export const layoutTitles:Record<LayoutPreset,string>={
  daily:'日常工作',model:'模型检查',analysis:'数据分析',input:'输入调试',demo:'演示'
}
export type SplitKey='sideWidth'|'inputWidth'|'secondaryHeight'
export type WorkbenchLayout=Readonly<{
  version:1
  visible:readonly PanelId[]
  side:'left'|'right'
  secondary:'top'|'bottom'
  inputs:'floating'|'docked'
  sideWidth:number|null
  inputWidth:number|null
  secondaryHeight:number|null
}>

export function defaultLayout():WorkbenchLayout{
  return {version:1,visible:[...panelIds],side:'right',secondary:'bottom',inputs:'floating',
    sideWidth:null,inputWidth:null,secondaryHeight:null}
}
export function presetLayout(preset:LayoutPreset):WorkbenchLayout{
  const base=defaultLayout()
  switch(preset){
    case 'daily':return base
    case 'model':return {...base,visible:['scene','joints']}
    case 'analysis':return {...base,visible:['joints','chart','events'],secondaryHeight:36}
    case 'input':return {...base,inputs:'docked'}
    case 'demo':return {...base,visible:['scene']}
  }
}
const layoutFields=Object.keys(defaultLayout())
function ratio(x:unknown){
  if(x===null)return null
  if(typeof x!=='number'||!Number.isFinite(x)||x<1||x>99)throw Error('工作台分隔位置应为 1% 至 99%')
  return x
}
export function parseLayout(value:unknown):WorkbenchLayout{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==layoutFields.length||
    !layoutFields.every(key=>Object.hasOwn(value,key)))throw Error('工作台布局字段不完整或含有未知字段')
  const {version,visible,side,secondary,inputs,sideWidth,inputWidth,secondaryHeight}=value as Record<string,unknown>
  if(version!==1||(side!=='left'&&side!=='right')||(secondary!=='top'&&secondary!=='bottom')||
    (inputs!=='floating'&&inputs!=='docked'))throw Error('工作台布局版本或排列方式不受支持')
  if(!Array.isArray(visible)||!visible.length||visible.length>panelIds.length)throw Error('工作台至少需要一个可见面板')
  const ordered=panelIds.filter(id=>visible.includes(id))
  if(ordered.length!==visible.length)throw Error('工作台面板名称无效或重复')
  return {version,visible:ordered,side,secondary,inputs,sideWidth:ratio(sideWidth),
    inputWidth:ratio(inputWidth),secondaryHeight:ratio(secondaryHeight)}
}

export function togglePanel(layout:WorkbenchLayout,panel:PanelId):WorkbenchLayout{
  const visible=layout.visible
  if(visible.includes(panel)&&visible.length===1)return layout
  return {...layout,visible:panelIds.filter(key=>key===panel?!visible.includes(key):visible.includes(key))}
}
// 搜索命令可以临时显示先前隐藏的面板，不改变已应用的布局。
export function revealPanel(layout:WorkbenchLayout,panel:PanelId):WorkbenchLayout{
  return layout.visible.includes(panel)?layout:togglePanel(layout,panel)
}
export function sameLayout(a:WorkbenchLayout,b:WorkbenchLayout){
  return a.side===b.side&&a.secondary===b.secondary&&a.inputs===b.inputs&&
    a.sideWidth===b.sideWidth&&a.inputWidth===b.inputWidth&&a.secondaryHeight===b.secondaryHeight&&
    a.visible.length===b.visible.length&&a.visible.every((id,i)=>b.visible[i]===id)
}
export function selectedPreset(layout:WorkbenchLayout){
  return presetIds.find(id=>sameLayout(layout,presetLayout(id)))
}
export function isPreset(value:unknown):value is LayoutPreset{
  return presetIds.some(id=>id===value)
}

const storageName='relay.workspace.layout.v1'
type LocalStore=Pick<Storage,'getItem'|'setItem'>
function browserStorage(){
  try{return typeof window==='undefined'?null:window.localStorage}catch{return null}
}
function seal(layout:WorkbenchLayout){
  Object.freeze(layout.visible)
  return Object.freeze(layout)
}

// 布局编辑、拖拽的中间状态由组件持有。只有正式应用时才写入并通知工程。
export class LayoutStore{
  private current=seal(defaultLayout())
  private readonly listeners=new Set<()=>void>()
  private readonly storage:LocalStore|null
  temporary=false
  constructor(storage:LocalStore|null=browserStorage()){
    this.storage=storage
    this.temporary=!storage
    try{
      const saved=storage?.getItem(storageName)
      if(saved&&saved.length<2048)this.current=seal(parseLayout(JSON.parse(saved)))
    }catch{ /* 无法读取时沿用默认布局，不在打开页面时覆盖原始设置。 */ }
  }
  snapshot=():WorkbenchLayout=>this.current
  subscribe=(listener:()=>void)=>{
    this.listeners.add(listener)
    return ()=>{this.listeners.delete(listener)}
  }
  replace=(next:WorkbenchLayout):void=>{
    const layout=parseLayout(next)
    if(sameLayout(this.current,layout))return
    this.current=seal(layout)
    if(this.storage){
      try{this.storage.setItem(storageName,JSON.stringify(layout));this.temporary=false}
      catch{this.temporary=true}
    }
    for(const notify of this.listeners)notify()
  }
}

export const workspaceLayout=new LayoutStore()
