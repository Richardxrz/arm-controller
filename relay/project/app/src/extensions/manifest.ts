/** .relayext v1 只声明本地环境读数卡片，不携带数据、资源或可执行内容。 */
export type Quantity='temperature'|'humidity'|'illuminance'
export type Display='summary'|'line'|'range'
export type Statistic='last'|'min'|'max'|'mean'
export type Tint='teal'|'blue'|'rose'|'amber'|'slate'
export type CardSpec=Readonly<{title:string;quantity:Quantity;display:Display;stat:Statistic;tint:Tint}>
export type ExtensionSpec=Readonly<{format:'relay-extension';schema:1;name:string;cards:readonly CardSpec[]}>
export const extensionLimits=Object.freeze({bytes:16384,cards:6,name:32,title:24})

const messages={
  file:'请选择一个 .relayext 扩展文件。',
  size:'扩展文件不能为空，最大为 16 KiB。',
  read:'读取扩展文件失败，请重新选择文件。',
  cancelled:'已取消读取扩展文件。',
  utf8:'请将扩展文件保存为 UTF-8。',
  format:'请检查扩展的 JSON 格式，仅支持 relay-extension 第 1 版。',
  fields:'扩展字段不完整或包含额外、重复、转义的字段名。',
  count:'每个扩展需要 1 至 6 张卡片。',
  choice:'请检查卡片的物理量、显示方式、统计项和颜色。',
  label:'名称限 32 字，标题限 24 字。请使用中英文、数字和常用标点，勿加入链接或代码。',
  duplicate:'同一扩展内的卡片标题不能重复。'
}
type Issue=keyof typeof messages
// 错误只按本模块签发的类别展示，不转述解析器、文件系统或外部取消原因。
const issues=new WeakMap<object,Issue>()
function problem(issue:Issue){
  const error=new Error(messages[issue])
  if(issue==='cancelled')error.name='AbortError'
  issues.set(error,issue)
  return error
}
function known(error:unknown){
  return error!==null&&typeof error==='object'?issues.get(error):undefined
}
export function extensionError(error:unknown):string{
  return messages[known(error)??'read']
}

// 在 JSON.parse 合并重复键之前逐个检查。三个容器依次是根对象、卡片数组和卡片。
// 仅 schema 使用数字，只接受字面量 1，避免浮点舍入把其他版本变成 1。
function inspect(text:string){
  const token=/"((?:[^"\\]|\\.)*)"[ \t\r\n]*(:)?|[ \t\r\n,]+|[1{}\[\]]/y
  const stack:(Set<string>|null)[]=[]
  while(token.lastIndex<text.length){
    const part=token.exec(text)
    if(!part)throw problem('format')
    const [raw,key,colon]=part
    if(raw==='{'||raw==='['){
      if(stack.length>=3)throw problem('format')
      stack.push(raw==='{'?new Set():null)
    }else if(raw==='}'||raw===']'){
      if(stack.pop()===undefined)throw problem('format')
    }else if(colon){
      const names=stack.at(-1)
      if(!names||key.includes('\\')||names.has(key))throw problem('fields')
      names.add(key)
    }
  }
}

// 直接导出也只读取自有数据属性，避免调用 getter、toJSON 或数组上附带的方法。
function field(value:object,key:string):unknown{
  const item=Object.getOwnPropertyDescriptor(value,key)
  if(!item?.enumerable||!('value' in item))throw problem('fields')
  return item.value
}
function fields(value:unknown,keys:readonly string[]){
  if(!value||typeof value!=='object'||Array.isArray(value)||
    ![Object.prototype,null].includes(Object.getPrototypeOf(value))||
    Reflect.ownKeys(value).length!==keys.length)throw problem('fields')
  const row:Record<string,unknown>={}
  for(const key of keys)row[key]=field(value,key)
  return row
}

// 与 native/extension_manifest.hpp 一致。白名单不含换行、方向控制、零宽字符、组合残片、
// 斜线、反斜线、等号、尖括号和 ASCII 双引号。NFKC 仅用于识别标记和重复标题。
const letter=/(?!\p{M})[\p{Script=Han}\p{Script=Latin}0-9０-９]/u
const punctuation=" .,:;!?-_()[]'，。、：；！？（）【】《》「」“”‘’·…—–～％%°℃℉±＋+×＃#"
const unsafe=[
  /(?:https?|ftp|file|data|blob|mailto|javascript|vbscript|tel|qrc|about|wss?) *:|[a-z][a-z0-9+.-]*:[a-z]/,
  /[.。][a-z]{2}|[.][一-鿿]{2}|(?:[0-9]+[.。]){3}[0-9]+|%[0-9a-f]{2}/,
  /\] *[\[(]|(?:alert|prompt|confirm|eval|function|url|import|require|settimeout|setinterval) *\(/
]
function label(input:unknown,max:number){
  if(typeof input!=='string'||input.length>extensionLimits.bytes)throw problem('label')
  const text=input.normalize('NFC').replace(/[ \u3000]+/g,' ').replace(/^ | $/g,'')
  const chars=[...text]
  if(chars.length>max||!letter.test(text)||chars.some(c=>!letter.test(c)&&!punctuation.includes(c)))
    throw problem('label')
  const key=text.normalize('NFKC').toLowerCase()
  if(unsafe.some(pattern=>pattern.test(key)))throw problem('label')
  return text
}
function option<T extends string>(input:unknown,allowed:readonly T[]):T{
  const value=allowed.find(x=>x===input)
  if(!value)throw problem('choice')
  return value
}
function canonical(value:unknown):ExtensionSpec{
  const row=fields(value,['format','schema','name','cards'])
  if(row.format!=='relay-extension'||row.schema!==1)throw problem('format')
  const name=label(row.name,extensionLimits.name),list=row.cards
  if(!Array.isArray(list)||list.length<1||list.length>extensionLimits.cards)throw problem('count')
  if(Object.getPrototypeOf(list)!==Array.prototype||Reflect.ownKeys(list).length!==list.length+1)
    throw problem('fields')
  const cards:CardSpec[]=[],seen=new Set<string>()
  for(let i=0;i<list.length;i++){
    const card=fields(field(list,String(i)),['title','quantity','display','stat','tint'])
    const title=label(card.title,extensionLimits.title),key=title.normalize('NFKC').toLowerCase()
    if(seen.has(key))throw problem('duplicate')
    seen.add(key)
    cards.push(Object.freeze({
      title,
      quantity:option(card.quantity,['temperature','humidity','illuminance']),
      display:option(card.display,['summary','line','range']),
      stat:option(card.stat,['last','min','max','mean']),
      tint:option(card.tint,['teal','blue','rose','amber','slate'])
    }))
  }
  return Object.freeze({format:'relay-extension',schema:1,name,cards:Object.freeze(cards)})
}

export function decodeExtension(text:string):ExtensionSpec{
  if(typeof text!=='string')throw problem('format')
  if(!text.length||text.length>extensionLimits.bytes||new TextEncoder().encode(text).length>extensionLimits.bytes)
    throw problem('size')
  // 允许文件开头的一个 UTF-8 BOM，计入原始体积，导出时不保留。
  if(text.startsWith('\uFEFF'))text=text.slice(1)
  inspect(text)
  let value:unknown
  try{value=JSON.parse(text)}catch{throw problem('format')}
  return canonical(value)
}
export function encodeExtension(spec:ExtensionSpec):string{
  try{return JSON.stringify(canonical(spec),null,2)+'\n'}
  catch(error){throw problem(known(error)??'fields')}
}

// 与快照导入一样在页面读取 ArrayBuffer。取消立即结束等待，忽略迟到的字节和错误。
function readBytes(file:File,size:number,signal:AbortSignal):Promise<ArrayBuffer>{
  return new Promise((resolve,reject)=>{
    let settled=false
    const abort=()=>done()
    function done(bytes?:ArrayBuffer){
      if(settled)return
      settled=true
      signal.removeEventListener('abort',abort)
      if(signal.aborted)reject(problem('cancelled'))
      else if(!bytes)reject(problem('read'))
      else resolve(bytes)
    }
    if(signal.aborted)return abort()
    signal.addEventListener('abort',abort,{once:true})
    try{file.slice(0,size).arrayBuffer().then(done,()=>done())}
    catch{done()}
  })
}
export async function readExtension(file:File,signal:AbortSignal):Promise<ExtensionSpec>{
  try{
    if(signal.aborted)throw problem('cancelled')
    if(!/\.relayext$/i.test(file.name))throw problem('file')
    const size=file.size
    if(!Number.isSafeInteger(size)||size<1||size>extensionLimits.bytes)throw problem('size')
    const bytes=await readBytes(file,size,signal)
    if(signal.aborted)throw problem('cancelled')
    if(!(bytes instanceof ArrayBuffer)||bytes.byteLength!==size)throw problem('read')
    let text:string
    try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)}
    catch{throw problem('utf8')}
    return decodeExtension(text)
  }catch(error){throw problem(known(error)??'read')}
}
