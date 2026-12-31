import * as T from 'three'
import {STLLoader} from 'three/addons/loaders/STLLoader.js'
import {axisVectors,model} from '../model.ts'
import {attachDisplay,loadMesh} from '../toolMesh.ts'
import {toolPlacement,attachment,type Attachment} from '../tool.ts'
import {joints,rad} from '../signal.ts'
import {readURDF} from './urdf.ts'
import {readSTEP} from './step.ts'
import type {LibraryModel} from './types.ts'

export type Entry={id:string;name:string;format:LibraryModel['format'];files:File[]}
export function componentModel():LibraryModel{
  const root=new T.Group()
  const mesh=loadMesh(false)
  const {rotation:[a,b,c]}=toolPlacement({...attachment(true),yaw:90})
  mesh.quaternion.setFromRotationMatrix(new T.Matrix4().set(a[0],a[1],a[2],0,b[0],b[1],b[2],0,c[0],c[1],c[2],0,0,0,0,1))
  root.add(mesh)
  return {name:'发射机构 5.0 · 顶部打印接口',root,format:'STEP',parts:35,joints:[],warnings:[]}
}
export function builtin(payload?:Attachment):LibraryModel{
  const arm=model()
  if(payload)attachDisplay(arm,false)({...payload,enabled:true})
  arm.frame.rotation.x=0
  arm.pose([0,0,0,0,0,0])
  const axes=axisVectors.map(v=>new T.Vector3().fromArray(v))
  return {name:payload?'六轴机械臂 · 已挂载 5.0':'Relay · 六轴机械臂',root:arm.frame,format:'URDF',parts:arm.parts.length+(payload?34:0),warnings:[],
    joints:arm.pivots.map((p,i)=>({name:'J'+i+' '+joints[i],type:'revolute',min:-90,max:90,
      set:(v:number)=>{p.quaternion.setFromAxisAngle(axes[i],v*rad)}}))}
}

async function readSTL(file:File):Promise<LibraryModel>{
  const data=await file.arrayBuffer()
  const binary=data.byteLength>=84&&84+new DataView(data).getUint32(80,true)*50===data.byteLength
  if(!binary&&!/^\s*solid\b/i.test(new TextDecoder().decode(data.slice(0,100))))throw Error('无效的 STL 文件')
  const g=new STLLoader().parse(data),p=g.getAttribute('position')
  if(!p?.count||p.count%3||p.count>3000000||!p.array.every(Number.isFinite))throw Error('STL 没有可用的三角面')
  g.computeVertexNormals()
  const root=new T.Group()
  root.add(new T.Mesh(g,new T.MeshStandardMaterial({color:0xcab6bf,metalness:.5,roughness:.35,side:T.DoubleSide})))
  return {name:file.name,root,format:'STL',parts:1,joints:[],warnings:['STL 不含单位，按毫米预览。']}
}
export async function parseEntry(files:File[],signal?:AbortSignal){
  signal?.throwIfAborted()
  if(files.length>160||files.reduce((n,f)=>n+f.size,0)>48*1024*1024)throw Error('一次最多选择 160 个文件，总大小不超过 48 MB')
  const urdf=files.filter(f=>/\.urdf$/i.test(f.name))
  if(urdf.length>1||!urdf.length&&files.length!==1)throw Error('每次导入一个主文件，URDF 可以同时选择配套 STL')
  const main=urdf[0]??files[0]
  if(!main?.size)throw Error('文件为空')
  const assets=files.filter(f=>/\.stl$/i.test(f.name))
  if(urdf.length&&files.length!==assets.length+1)throw Error('请选择一个 URDF 及其配套的 STL 文件')
  let parsed:LibraryModel
  if(urdf.length)parsed=await readURDF(main,assets)
  else if(/\.(step|stp)$/i.test(main.name))parsed=await readSTEP(main,signal)
  else if(assets.length)parsed=await readSTL(main)
  else throw Error('请选择 URDF、STEP、STP 或 STL 文件')
  signal?.throwIfAborted()
  const id=Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
  const entry:Entry={id,name:main.name,format:parsed.format,files}
  return {entry,model:parsed}
}

type Stored=Omit<Entry,'files'>&{files:{name:string;content:ArrayBuffer}[]}
function query<T>(mode:IDBTransactionMode,action:(s:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('relay-models',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('assets',{keyPath:'id'})
    req.onerror=()=>reject(req.error)
    req.onblocked=()=>reject(Error('本机模型库被占用'))
    req.onsuccess=()=>{
      const db=req.result
      try{
        const tx=db.transaction('assets',mode)
        const io=action(tx.objectStore('assets'))
        tx.oncomplete=()=>resolve(io.result)
        tx.onabort=()=>reject(tx.error)
      }catch(e){reject(e)}finally{db.close()}
    }
  })
}
export async function listEntries():Promise<Entry[]>{
  const items:Stored[]=await query('readonly',s=>s.getAll())
  return items.map(entry=>({...entry,files:entry.files.map(f=>new File([f.content],f.name))}))
}
export async function storeEntry(entry:Entry):Promise<void>{
  const files=await Promise.all(entry.files.map(async f=>({name:f.name,content:await f.arrayBuffer()})))
  await query('readwrite',s=>s.put({...entry,files}))
}
export async function removeEntry(id:string):Promise<void>{
  await query('readwrite',s=>s.delete(id))
}
