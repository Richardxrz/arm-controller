// 只简化显示用网格，动力学仍用 Open Cascade 的原始实体积分。
import {readFileSync,writeFileSync} from 'node:fs'
import {inflateSync,deflateSync} from 'node:zlib'
import {MeshoptSimplifier as opt} from '../app/node_modules/meshoptimizer/index.js'
await opt.ready
const locate=n=>new URL('../app/src/'+n,import.meta.url)
const raw=inflateSync(readFileSync(locate('tool.bin')))
let pos=0
const u32=()=>{const k=raw.readUInt32LE(pos);pos+=4;return k}
if(u32()!==0x38594c52||u32()!==35)throw Error('载荷几何版本不符')
const list=[]
for(let m=0;m<35;m++){
  const id=u32(),tone=u32(),v=u32(),n=u32()
  const map=new Map(),remap=[],coords=[]
  for(let i=0;i<v;i++){
    const x=raw.readInt16LE(pos),y=raw.readInt16LE(pos+2),z=raw.readInt16LE(pos+4);pos+=6
    const key=(x*65536+y)*65536+z
    if(!map.has(key)){map.set(key,coords.length/3);coords.push(x/100,y/100,z/100)}
    remap.push(map.get(key))
  }
  const faces=[]
  for(let j=0;j<n;j++){
    const a=remap[u32()],b=remap[u32()],c=remap[u32()]
    if(a!==b&&a!==c&&b!==c)faces.push(a,b,c)
  }
  list.push({id,tone,P:Float32Array.from(coords),F:Uint32Array.from(faces)})
}
if(pos!==raw.length)throw Error('STEP 网格不完整')
for(const simple of [false,true]){
 const chunks=[],tris=[]
 let verts=0
 for(const {id,tone,P,F} of list){
  const fraction=simple?.095:.38
  const small=id===7||id===9
  const n=3*Math.max(40,Math.floor(F.length/3*fraction*(small?.45:1)))
  const [indices]=opt.simplify(F,P,3,Math.min(n,F.length),simple?.6:small?.32:.13,['ErrorAbsolute'])
  const split=new Map(),vtx=[],faces=[]
  const point=i=>[P[3*i],P[3*i+1],P[3*i+2]]
  const diff=(a,b)=>a.map((x,i)=>x-b[i])
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
  for(let t=0;t<indices.length;t+=3){
    const a=point(indices[t]),b=diff(point(indices[t+1]),a),c=diff(point(indices[t+2]),a)
    const x=b[1]*c[2]-b[2]*c[1],y=b[2]*c[0]-b[0]*c[2],z=b[0]*c[1]-b[1]*c[0]
    const len=Math.hypot(x,y,z)
    if(len<1.e-7)continue
    const normal=[x/len,y/len,z/len]
    for(const i of indices.subarray(t,t+3)){
      if(!split.has(i))split.set(i,[])
      const groups=split.get(i)
      let g=groups.find(k=>dot(k.normal,normal)>.63)
      if(!g){g={index:vtx.length,normal};groups.push(g);vtx.push(point(i))}
      faces.push(g.index)
    }
  }
  if(!faces.length||vtx.length>=65535)throw Error('无效显示网格 '+id)
  tris.push(faces.length/3);verts+=vtx.length
  const ints=arr=>Buffer.from(arr.buffer,arr.byteOffset,arr.byteLength)
  chunks.push(ints(Uint32Array.from([id,tone,vtx.length,faces.length])),ints(Int16Array.from(vtx.flat(),v=>Math.round(v*100))),ints(Uint16Array.from(faces)))
 }
 const payload=deflateSync(Buffer.concat(chunks),{level:9})
 writeFileSync(locate(simple?'tool-lite.bin':'tool-view.bin'),payload)
 console.log(simple?'CPU':'WebGL',tris.reduce((a,b)=>a+b),verts,payload.length)
}