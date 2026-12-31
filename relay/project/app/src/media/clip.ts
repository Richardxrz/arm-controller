export type Clip=Readonly<{
  blob:Blob
  extension:'webm'|'mp4'
  origin:'camera'|'pattern'|'file'
  elapsedMs:number|null
}>

const maximum=32*1024*1024
const headerLimit=4096
const cancelled='已取消打开本地短片。'
const failed='无法打开本地短片，请重新选择文件。'
const messages=new WeakMap<object,string>()
function problem(message:string){
  const error=new Error(message)
  messages.set(error,message)
  return error
}
const abort=()=>new DOMException(cancelled,'AbortError')

// 只显示本模块生成的固定提示。浏览器错误、文件名、调用方提供的取消原因都不回显。
export function clipError(error:unknown):string{
  if(error&&typeof error==='object'){
    const message=messages.get(error)
    if(message)return message
    try{if('name' in error&&error.name==='AbortError')return cancelled}catch{/* 外部错误对象也可能无法读取。 */}
  }
  return failed
}

function readHeader(blob:Blob,signal:AbortSignal):Promise<ArrayBuffer>{
  const count=Math.min(blob.size,headerLimit)
  return new Promise((resolve,reject)=>{
    let finished=false
    const cancel=()=>finish()
    function finish(data?:ArrayBuffer){
      if(finished)return
      finished=true
      signal.removeEventListener('abort',cancel)
      if(signal.aborted)reject(abort())
      else if(!data||data.byteLength!==count)reject(problem('读取短片头部失败，请重新选择完整的本地文件。'))
      else resolve(data)
    }
    if(signal.aborted)return cancel()
    signal.addEventListener('abort',cancel,{once:true})
    try{blob.slice(0,count).arrayBuffer().then(finish,cancel)}catch{cancel()}
  })
}

const four=(b:Uint8Array,i:number)=>String.fromCharCode(b[i],b[i+1],b[i+2],b[i+3])

// EBML 的元素 ID 保留宽度标记，长度则去掉标记。只有 Segment 可以使用未知长度。
function vint(data:Uint8Array,at:number,id=false){
  const first=data[at]
  if(!first)return null
  let mask=128,width=1
  while(!(first&mask)){mask>>=1;width++}
  if((id&&width>4)||at+width>data.length)return null
  let value=id?first:first-mask,unknown=!id&&value===mask-1
  for(let j=1;j<width;j++){
    value=value*256+data[at+j]
    if(data[at+j]!==255)unknown=false
  }
  if(!unknown&&!Number.isSafeInteger(value))return null
  return {value:unknown?Infinity:value,next:at+width}
}
function webm(data:Uint8Array,total:number){
  const header=vint(data,0,true)
  if(header?.value!==0x1a45dfa3)return false
  const size=vint(data,header.next)
  if(!size)return false
  const end=size.next+size.value
  if(end>data.length)return false
  let offset=size.next,found=false
  while(offset<end){
    const id=vint(data,offset,true),len=id&&vint(data,id.next)
    if(!id||!len||len.next+len.value>end)return false
    if(id.value===0x4282){
      if(found||len.value!==4||four(data,len.next)!=='webm')return false
      found=true
    }
    offset=len.next+len.value
  }
  if(!found)return false
  const segment=vint(data,end,true)
  if(segment?.value!==0x18538067)return false
  const bytes=vint(data,segment.next)
  return !!bytes&&bytes.next<total&&bytes.value>0&&
    (bytes.value===Infinity||bytes.value<=total-bytes.next)
}

// 只接收常见视频品牌。相同的 ftyp 外壳也用于图片、音频和其他容器。
const videoBrand=/^(?:isom|iso[2-9]|mp4[12]|avc[13]|hvc1|hev1|av01|M4V |M4VH|M4VP|MSNV|XAVC|F4V |dash)$/
const metadata=new Set(['free','skip','wide','uuid','sidx','ssix','pdin','prft','emsg'])
function mp4(data:Uint8Array,total:number){
  const view=new DataView(data.buffer,data.byteOffset,data.byteLength)
  let offset=0
  while(offset+8<=data.length){
    let length=view.getUint32(offset),start=offset+8
    const name=four(data,offset+4)
    if(length===1){
      // 扩展长度高 32 位非零时必定超过本地文件上限。
      if(start+8>data.length||view.getUint32(start)!==0)return false
      length=view.getUint32(start+4)
      start+=8
    }else if(length===0)length=total-offset
    const end=offset+length
    if(end<start||end>total)return false
    if(offset===0){
      if(name!=='ftyp'||end>data.length||end-start<8||(end-start)%4!==0||
          !videoBrand.test(four(data,start)))return false
    }else if(name==='moov'||name==='moof'||name==='mdat')return end>start
    else if(!metadata.has(name))return false
    offset=end
  }
  return false
}

// 初筛扩展名、容器及短头，不依赖系统提供的 MIME。解码、有无视频画面和静音由播放器确认。
export async function inspectLocalClip(file:File,signal:AbortSignal):Promise<Clip>{
  if(signal.aborted)throw abort()
  let local=false
  try{local=typeof File==='function'&&file instanceof File}catch{/* 无法确认本地文件。 */}
  if(!local)throw problem('请选择本机的 .webm 或 .mp4 文件。')
  let name:string,size:number
  try{
    name=file.name
    size=Reflect.get(Blob.prototype,'size',file)
    if(size!==file.size)throw Error()
  }catch{throw problem(failed)}
  if(!Number.isSafeInteger(size)||size<=0||size>maximum)
    throw problem('请选择非空的本地短片，文件不能超过 32 MiB。')
  if(typeof name!=='string'||!/^[^/\\:\u0000-\u001f\u007f]+\.(webm|mp4)$/i.test(name))
    throw problem('仅支持 .webm 和 .mp4 本地短片，不能打开网址或播放列表。')
  const extension=name.toLowerCase().endsWith('.webm')?'webm':'mp4'
  let blob:Blob
  try{blob=Blob.prototype.slice.call(file,0,size,'video/'+extension)}
  catch{throw problem(failed)}
  let bytes:ArrayBuffer
  try{bytes=await readHeader(blob,signal)}
  catch(error){
    if(signal.aborted)throw abort()
    throw problem(clipError(error))
  }
  if(signal.aborted)throw abort()
  const data=new Uint8Array(bytes)
  if(!(extension==='webm'?webm(data,size):mp4(data,size)))
    throw problem('短片头部不完整或与扩展名不符。请检查文件格式，不支持播放列表。')
  return Object.freeze({blob,extension,origin:'file',elapsedMs:null})
}

export function clipClock(seconds:number):string{
  if(!Number.isFinite(seconds)||seconds<0)return '—'
  const total=Math.floor(seconds)
  if(!Number.isSafeInteger(total))return '—'
  const pad=(v:number)=>String(v).padStart(2,'0')
  const hours=Math.floor(total/3600)
  return (hours?hours+':':'')+pad(Math.floor(total/60)%60)+':'+pad(total%60)
}

export function clipSize(bytes:number):string{
  if(!Number.isSafeInteger(bytes)||bytes<0)return '—'
  if(bytes<1024)return bytes+' B'
  const kib=Math.round(bytes/1024*10)/10
  return kib<1024?kib+' KiB':Math.round(bytes/(1024*1024)*10)/10+' MiB'
}
