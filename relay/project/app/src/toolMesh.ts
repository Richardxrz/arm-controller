import * as T from 'three'
import {unzlibSync} from 'fflate'
import visual from './tool-view.bin?inline'
import lite from './tool-lite.bin?inline'
import type {Arm} from './model.ts'
import {toolData} from './toolParts.ts'
import {toolPlacement,type Attachment} from './tool.ts'

// 画面与载荷使用同一基准。网格只负责外观，不反向参与质量积分。
function geometry(cpu:boolean){
  const data=cpu?lite:visual
  const raw=unzlibSync(Uint8Array.from(atob(data.slice(data.indexOf(',')+1)),x=>x.charCodeAt(0)))
  const view=new DataView(raw.buffer,raw.byteOffset,raw.byteLength)
  let pos=0
  const u32=()=>{const k=view.getUint32(pos,true);pos+=4;return k}
  const blocks=[]
  let verts=0,indexCount=0
  const [dx,dy,dz]=toolData.datum
  for(let n=0;n<toolData.parts.length;n++){
    const id=u32(),tone=u32(),nv=u32(),ni=u32()
    const points=new Int16Array(raw.buffer,raw.byteOffset+pos,nv*3);pos+=6*nv
    const indices=new Uint16Array(raw.buffer,raw.byteOffset+pos,ni);pos+=2*ni
    if(id!==toolData.parts[n].id)throw Error('显示网格与载荷清单不符')
    blocks.push({id,tone,nv,ni,points,indices})
    verts+=nv;indexCount+=ni
  }
  if(pos!==raw.length)throw Error('显示网格读取失败')
  const p=new Float32Array(verts*3),c=new Uint8Array(verts*3)
  const tri=verts<65536?new Uint16Array(indexCount):new Uint32Array(indexCount)
  let base=0,idx=0
  const toneMap=[0xd5d3d9,0x905b70,0xeee3ea,0x555765,0xbdbec9,0x454452,0xc49b70]
  for(const {id,tone,nv,ni,points,indices} of blocks){
    const tint=new T.Color(id===0?0x494b55:id===19||id===28?0xe0a8b8:id===35||id===32?0x343641:id===7||id===9?0x706678:toneMap[tone])
    for(let j=0;j<nv*3;j+=3){
      const k=base*3+j
      p[k]=points[j]/100-dx;p[k+1]=points[j+1]/100-dy;p[k+2]=points[j+2]/100-dz
      c[k]=Math.round(255*tint.r);c[k+1]=Math.round(255*tint.g);c[k+2]=Math.round(255*tint.b)
    }
    for(let j=0;j<ni;j++)tri[idx++]=base+indices[j]
    base+=nv
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.BufferAttribute(p,3))
  geo.setAttribute('color',new T.BufferAttribute(c,3,true))
  geo.setIndex(new T.BufferAttribute(tri,1))
  geo.computeVertexNormals()
  return geo
}
export function loadMesh(cpu:boolean){
  const geo=geometry(cpu)
  const mat=new T.MeshStandardMaterial({color:0xffffff,vertexColors:true,metalness:.48,roughness:.37,side:T.DoubleSide})
  return new T.Mesh(geo,mat)
}
export function attachDisplay(arm:Arm,cpu:boolean){
  const {geometry:geo,material:mat}=loadMesh(cpu)
  geo.addGroup(0,geo.index!.count,arm.materials.length)
  arm.materials.push(mat)
  const tool=new T.Mesh(geo,arm.materials)
  tool.name='STEP 5.0 · 随动负载'
  tool.castShadow=true;tool.receiveShadow=true
  tool.userData.attachment=true
  arm.pivots[5].add(tool)
  arm.parts.push(tool)
  return (s:Attachment)=>{
    tool.visible=s.enabled
    const {rotation:[a,b,c],translate}=toolPlacement(s)
    const matrix=new T.Matrix4().set(a[0],a[1],a[2],0,b[0],b[1],b[2],0,c[0],c[1],c[2],0,0,0,0,1)
    tool.quaternion.setFromRotationMatrix(matrix)
    tool.position.fromArray(translate)
    tool.updateMatrixWorld(true)
  }
}