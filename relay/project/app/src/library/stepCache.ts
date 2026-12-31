// Persist plain display data only. No renderer, application state or executable
// code is deserialised. Keeping this Blob with its source record also makes
// removal atomic and avoids decoding every model when the library opens.
export type Solid={p:Float32Array;n?:Float32Array;i:Uint32Array;color?:number[];name:string}
type Layout={name:string;color?:number[];positions:number;normals:boolean;indices:number}
export type StepPreview={revision:number;source:string;layout:Layout[];body:Blob}
export type StepPhase=1|2|3|4|5
export type StepProgress=(phase:StepPhase)=>void
export const phaseLabels=['核对 STEP 与本机缓存','载入本地解析组件','解析 STEP 曲面','检查三角网格','准备模型预览'] as const

// Bump if the parser, mesh options or packing format change. These are
// optional cache limits only: larger valid models still use the normal parser.
const revision=1
export const maxPreviewBytes=48*1024*1024
const previews=new WeakMap<File,StepPreview>()
export function attachPreview(file:File,row:StepPreview){previews.set(file,row)}
export function previewFor(file:File){return previews.get(file)}

export function abortable<T>(task:Promise<T>,signal?:AbortSignal):Promise<T>{
  if(!signal)return task
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason)
    signal.addEventListener('abort',abort,{once:true})
    task.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort))
    if(signal.aborted)abort()
  })
}

async function signature(bytes:ArrayBuffer){
  try{
    const hash=await crypto.subtle.digest('SHA-256',bytes)
    return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')
  }catch{return null}
}
function checkLayout(layout:Layout[]){
  if(!Array.isArray(layout)||!layout.length||layout.length>1200)return 0
  let bytes=0,indices=0
  for(const row of layout){
    if(!row||typeof row.name!=='string'||row.name.length>1024||typeof row.normals!=='boolean')return 0
    if(row.color!==undefined&&(!Array.isArray(row.color)||row.color.length<3||row.color.length>4||!row.color.every(Number.isFinite)))return 0
    if(![row.positions,row.indices].every(n=>Number.isSafeInteger(n)&&n>0&&n%3===0))return 0
    indices+=row.indices
    bytes+=4*(row.positions*(row.normals?2:1)+row.indices)
    if(indices>3000000||bytes>maxPreviewBytes)return 0
  }
  return bytes
}
function pack(parts:Solid[],source:string):StepPreview|undefined{
  const layout=parts.map(s=>({name:s.name??'',color:s.color?Array.from(s.color):undefined,positions:s.p.length,normals:!!s.n,indices:s.i.length}))
  const expected=checkLayout(layout)
  if(!expected)return
  const chunks:BlobPart[]=[]
  for(const s of parts){
    if(s.n&&s.n.length!==s.p.length)return
    for(const array of s.n?[s.p,s.n,s.i]:[s.p,s.i]){
      if(!(array.buffer instanceof ArrayBuffer))return
      chunks.push(new Uint8Array(array.buffer,array.byteOffset,array.byteLength))
    }
  }
  const body=new Blob(chunks)
  if(body.size===expected)return {revision,source,layout,body}
}
async function unpack(preview:StepPreview,source:string,signal?:AbortSignal):Promise<Solid[]|undefined>{
  if(preview.revision!==revision||preview.source!==source||!(preview.body instanceof Blob))return
  const bytes=checkLayout(preview.layout)
  if(!bytes||bytes!==preview.body.size)return
  const buffer=await abortable(preview.body.arrayBuffer(),signal)
  if(buffer.byteLength!==bytes)return
  let offset=0
  const parts:Solid[]=[]
  for(const row of preview.layout){
    const p=new Float32Array(buffer,offset,row.positions)
    offset+=p.byteLength
    const n=row.normals?new Float32Array(buffer,offset,row.positions):undefined
    if(n)offset+=n.byteLength
    const i=new Uint32Array(buffer,offset,row.indices)
    offset+=i.byteLength
    // Repeat the worker's geometry bounds on every persistent-cache read.
    if(!p.every(Number.isFinite)||n&&!n.every(Number.isFinite)||i.some(k=>k>=p.length/3))return
    parts.push({name:row.name,color:row.color?.slice(),p,n,i})
  }
  return parts
}

// The checksum is calculated over the original bytes before the worker takes
// ownership of their buffer. Matching filenames, size and dates never suffice.
export async function stepParts(file:File,bytes:ArrayBuffer,parse:()=>Promise<Solid[]>,signal?:AbortSignal,alternates:File[]=[]){
  signal?.throwIfAborted()
  const source=await abortable(signature(bytes),signal)
  signal?.throwIfAborted()
  if(source){
    const candidate=previewFor(file)??alternates.map(previewFor).find(row=>row?.source===source&&row.revision===revision)
    if(candidate){
      try{
        const parts=await unpack(candidate,source,signal)
        signal?.throwIfAborted()
        if(parts){
          attachPreview(file,candidate)
          return {parts,state:'reused' as const}
        }
      }catch{signal?.throwIfAborted()}
    }
  }
  signal?.throwIfAborted()
  const parts=await parse()
  signal?.throwIfAborted()
  previews.delete(file)
  if(source){
    try{
      const result=pack(parts,source)
      if(result)attachPreview(file,result)
    }catch{/* Storage is optional. The parsed model can still be displayed. */}
  }
  return {parts,state:previewFor(file)?'created' as const:'uncached' as const}
}
