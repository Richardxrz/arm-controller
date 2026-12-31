import {hasVisibleText} from './fileValidation.ts'
import {parseLayout,sameLayout,type WorkbenchLayout} from './layout.ts'

export const personalLimit=8
export type LayoutItem=Readonly<{name:string;layout:WorkbenchLayout}>
export type Collection=Readonly<{revision:number;items:readonly LayoutItem[]}>
export type LocalLayouts=Readonly<{value:Collection;mode:'saved'|'temporary'|'protected'}>
export type Change={type:'add';name:string;layout:WorkbenchLayout}|
  {type:'rename';index:number;name:string}|{type:'replace';index:number;layout:WorkbenchLayout}|{type:'remove';index:number}
export const emptyLayouts=():Collection=>({revision:0,items:[]})
export const nameKey=(value:string)=>value.normalize('NFKC').toLowerCase().replace(/[\u200b\u2060\ufeff]/gu,'').replace(/\s+/gu,' ').trim()
export function layoutName(raw:string){
  if(typeof raw!=='string'||raw.length>128||/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(raw))throw Error('布局名称中有无法显示的字符。')
  const value=raw.trim().normalize('NFC').replace(/\s+/gu,' ')
  if(!hasVisibleText(value)||[...value].length>32)throw Error('请填写 1 至 32 个可见字符。')
  return value
}
function record(input:unknown,keys:string[]):input is Record<string,unknown>{
  if(!input||typeof input!=='object'||Array.isArray(input))return false
  return Object.keys(input).length===keys.length&&keys.every(k=>Object.hasOwn(input,k))
}
export function readLayouts(stored:unknown):Collection{
  if(!record(stored,['revision','items'])||typeof stored.revision!=='number'||
      !Number.isSafeInteger(stored.revision)||stored.revision<0||
      !Array.isArray(stored.items)||stored.items.length>personalLimit)throw Error('布局列表无法读取。')
  const names=new Set<string>(),items:LayoutItem[]=[]
  for(const row of stored.items){
    if(!record(row,['name','layout'])||typeof row.name!=='string'||layoutName(row.name)!==row.name||
        names.has(nameKey(row.name)))throw Error('发现重复或无效的布局名称。')
    const layout=parseLayout(row.layout)
    Object.freeze(layout.visible)
    items.push(Object.freeze({name:row.name,layout:Object.freeze(layout)}))
    names.add(nameKey(row.name))
  }
  return Object.freeze({revision:stored.revision,items:Object.freeze(items)})
}
export function sameCollection(a:Collection,b:Collection){
  return a.revision===b.revision&&a.items.length===b.items.length&&
    a.items.every((x,i)=>x.name===b.items[i].name&&sameLayout(x.layout,b.items[i].layout))
}
export function editLayouts(original:Collection,operation:Change):Collection{
  const {items:source,revision}=readLayouts(original)
  const items=[...source]
  if(revision>=Number.MAX_SAFE_INTEGER)throw Error('个人布局需要重新核对。')
  if(operation.type==='add'){
    if(items.length>=personalLimit)throw Error('已保存 8 套布局，可更新已有布局或移除一套。')
    items.push({name:layoutName(operation.name),layout:operation.layout})
  }else{
    const i=operation.index
    if(!Number.isInteger(i)||!items[i])throw Error('找不到选择的个人布局。')
    if(operation.type==='rename')items[i]={...items[i],name:layoutName(operation.name)}
    else if(operation.type==='replace')items[i]={...items[i],layout:operation.layout}
    else if(operation.type==='remove')items.splice(i,1)
    else throw Error('不能执行此操作。')
  }
  if(new Set(items.map(item=>nameKey(item.name))).size!==items.length)throw Error('已存在同名个人布局，请换个名称。')
  return readLayouts({revision:revision+1,items})
}
