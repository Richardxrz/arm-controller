import * as T from 'three'
import {unzlibSync} from 'fflate'
import type {LibraryModel} from './types.ts'
import {abortable,stepParts,type Solid,type StepProgress} from './stepCache.ts'
type Payload={code:string;wasm:string}
// Quick Look sessions can overlap the first local parser load.
let pending:Promise<Payload>|undefined
function loadCAD():Promise<Payload>{
  const host=window as Window&{RelayCAD?:Payload}
  if(host.RelayCAD)return Promise.resolve(host.RelayCAD)
  if(!pending)pending=new Promise<Payload>((resolve,reject)=>{
    const el=document.createElement('script')
    const fail=()=>{el.remove();reject(Error('找不到 STEP 组件，请将 Relay-CAD.js 和 Relay.html 放在同一目录。'))}
    el.src='./Relay-CAD.js'
    el.onload=()=>{
      if(!host.RelayCAD)return fail()
      el.remove()
      resolve(host.RelayCAD)
    }
    el.onerror=fail
    document.head.appendChild(el)
  }).finally(()=>{pending=undefined})
  return pending
}
const program=`
self.onmessage=async ({data})=>{
  try{
    const occ=await occtimportjs({wasmBinary:data.binary,printErr:()=>{},print:()=>{}})
    self.postMessage({phase:3})
    const parsed=occ.ReadStepFile(data.file,{linearUnit:'millimeter'})
    if(!parsed.success||!parsed.meshes?.length)throw Error('STEP 中没有可显示的实体或曲面')
    if(parsed.meshes.length>1200)throw Error('零件数超过 1200，请先拆分装配')
    self.postMessage({phase:4})
    let count=0
    const transfer=[]
    const parts=parsed.meshes.map(mesh=>{
      const p=new Float32Array(mesh.attributes.position.array),i=new Uint32Array(mesh.index.array)
      count+=i.length
      if(count>3000000)throw Error('模型超过 100 万三角面，请先简化')
      if(!p.length||p.length%3||!i.length||i.length%3||!p.every(Number.isFinite)||i.some(k=>k>=p.length/3))throw Error('STEP 网格无效')
      const n=mesh.attributes.normal?.array?.length===p.length?new Float32Array(mesh.attributes.normal.array):undefined
      transfer.push(p.buffer,i.buffer)
      if(n)transfer.push(n.buffer)
      return {name:mesh.name,p,i,n,color:mesh.color}
    })
    self.postMessage({parts},transfer)
  }catch(e){self.postMessage({error:e.message?.match(/[一-龥]/)?e.message:'STEP 解析失败，请检查文件是否完整'})}
}
`
async function triangulate(data:Uint8Array<ArrayBuffer>,signal?:AbortSignal,progress?:StepProgress):Promise<Solid[]>{
  signal?.throwIfAborted()
  progress?.(2)
  const {code,wasm}=await abortable(loadCAD(),signal)
  signal?.throwIfAborted()
  const binary=unzlibSync(Uint8Array.from(atob(wasm),s=>s.charCodeAt(0)))
  const url=URL.createObjectURL(new Blob([code,'\n',program],{type:'text/javascript'}))
  let worker:Worker|undefined,timeout=0
  let abort:(()=>void)|undefined
  try{
    const w=worker=new Worker(url)
    return await new Promise<Solid[]>((ok,fail)=>{
      abort=()=>fail(signal?.reason)
      signal?.addEventListener('abort',abort,{once:true})
      timeout=window.setTimeout(()=>fail(Error('STEP 解析超过 45 秒，请先简化模型')),45000)
      w.onmessage=({data})=>{
        if(signal?.aborted)return
        if(data.phase===3||data.phase===4)progress?.(data.phase)
        else if(data.parts)ok(data.parts)
        else fail(Error(data.error))
      }
      w.onerror=e=>{e.preventDefault();fail(Error('无法运行 STEP 解析器，请检查浏览器是否支持 WebAssembly'))}
      w.postMessage({file:data,binary},[data.buffer,binary.buffer])
    })
  }finally{
    if(abort)signal?.removeEventListener('abort',abort)
    window.clearTimeout(timeout);worker?.terminate();URL.revokeObjectURL(url)
  }
}
export async function readSTEP(file:File,signal?:AbortSignal,progress?:StepProgress,alternates?:File[]):Promise<LibraryModel>{
  signal?.throwIfAborted()
  progress?.(1)
  const data=new Uint8Array(await abortable(file.arrayBuffer(),signal))
  if(!new TextDecoder().decode(data.subarray(0,1024)).includes('ISO-10303-21;'))throw Error('无效的 STEP 文件，需要 ISO-10303-21 格式')
  const {parts,state}=await stepParts(file,data.buffer,()=>triangulate(data,signal,progress),signal,alternates)
  signal?.throwIfAborted()
  progress?.(5)
  const root=new T.Group()
  for(const s of parts){
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.BufferAttribute(s.p,3))
    g.setIndex(new T.BufferAttribute(s.i,1))
    if(s.n&&s.n.every(Number.isFinite))g.setAttribute('normal',new T.BufferAttribute(s.n,3))
    else g.computeVertexNormals()
    const color=s.color?new T.Color().fromArray(s.color):new T.Color(0xd2b4b9)
    const obj=new T.Mesh(g,new T.MeshStandardMaterial({metalness:.48,roughness:.33,color,side:T.DoubleSide}))
    obj.name=s.name||file.name
    root.add(obj)
  }
  return {name:file.name,root,format:'STEP',parts:parts.length,joints:[],warnings:[],stepPreview:state}
}
