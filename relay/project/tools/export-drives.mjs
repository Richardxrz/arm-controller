// Generate all portable motor visuals, the reference catalogue and a self-contained
// glTF assembly from the exact vertex buffers and transforms used by the app.
// Executed in Node. No remote inputs, WebEngine, browser or device connections.
import {fileURLToPath} from 'node:url'
import {join,resolve} from 'node:path'
import {createRequire} from 'node:module'
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const app=fileURLToPath(new URL('../app/',import.meta.url))
const src=join(app,'src')
if(process.argv.length!==3)throw Error('node tools/export-drives.mjs DESTINATION')
const dst=resolve(process.argv[2])
mkdirSync(join(dst,'meshes'),{recursive:true})
const require=createRequire(join(app,'package.json'))
const result=await require('esbuild').build({
  platform:'node',format:'cjs',bundle:true,write:false,target:'node22',loader:{'.bin':'dataurl'},
  stdin:{resolveDir:src,loader:'ts',contents:[
    'export {model, offsets} from "./model.ts"',
    'export {finishes,sheetOpacity} from "./finish.ts"',
    'export {catalogue,mounts,properties,floorZ,bracket} from "./motors.ts"',
    'export {clipDemo,home} from "./signal.ts"',
    'export * as T from "three"'
  ].join('\n')}
})
// Only the bundled, local project modules above are executed. No user data is code.
const compiled={exports:{}}
new Function('module','exports','require',result.outputFiles[0].text)(compiled,compiled.exports,require)
const {model,offsets,finishes,sheetOpacity,catalogue,mounts,properties,floorZ,bracket,clipDemo,home,T}=compiled.exports
const arm=model(),frames=clipDemo().filter((f,k)=>k%4===0)
const sha=b=>createHash('sha256').update(b).digest('hex')
const basename='Relay-Arm'
const metadata={
  format:'relay.physical-preview/1',version:JSON.parse(readFileSync(join(app,'package.json'))).version,
  application:sha(readFileSync(join(app,'dist/index.html'))),
  reference:'达妙 DM-J8009-2EC 和 DM-J4340-2EC，24 V，V1.0，第 8 页。型号后缀待核。',
  use:'仅用于离线预览。安装方向和偏移为假设。不可用作控制参数、加工尺寸、碰撞或负载判据。',
  assumptions:'转动惯量为整机均匀实心圆柱的质心惯量估算。全质量计入壳体，法兰仅供显示。未建模转子与减速器的等效惯量。',
  original:'arm2/preview/model.urdf',
  preserved:'J2 · IM6014 仅保留原件，不计入附加电机质量',
  modelUnits:{mm:'外径 mm',depth:'轴长 mm',g:'参考质量 g',ratio:'减速比（输入转数 / 输出转数）',rated:'额定转矩 N·m',peak:'峰值转矩 N·m',rpm:'额定转速 rpm',free:'空载转速 rpm',edition:'说明书版本日期'},
  catalogue,volts:24,floorZ_mm:floorZ,home_deg:home,origin_mm:offsets,
  mounts:[],mass_kg:{},mesh:{}
}
const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b}
const pad=(b,v=0)=>Buffer.concat([b,Buffer.alloc((4-b.length%4)%4,v)])
// STL is in metres, in the nonrotating joint frame, centred at the motor.
// The axis sign, chamfer, cover and flange geometry are the same as in Three.
function stl(part){
  const g=part.geometry,a=g.attributes.position,idx=g.index
  const count=idx.count/3
  const out=Buffer.alloc(84+50*count)
  out.write('Relay | visual only | m | '+part.name,'ascii');out.writeUInt32LE(count,80)
  const vertex=k=>new T.Vector3().fromBufferAttribute(a,idx.getX(k)).applyQuaternion(part.quaternion).multiplyScalar(.001)
  for(let k=0;k<count;k++){
    const p=vertex(3*k),q=vertex(3*k+1),r=vertex(3*k+2)
    const n=new T.Triangle(p,q,r).getNormal(new T.Vector3())
    if(!(n.lengthSq()>.99))throw Error('Degenerate triangle '+k+' in '+part.name)
    const block=[...n,...p,...q,...r]
    block.forEach((x,i)=>out.writeFloatLE(x,84+50*k+4*i))
  }
  const file='meshes/'+part.name+'.stl'
  writeFileSync(join(dst,file),out)
  metadata.mesh[file]={sha256:sha(out),triangles:count,units:'m',use:'visual'}
  return file
}
for(const m of mounts){
  const i=m.joint,{kg,axial,transverse}=properties(m)
  const [body,flange]=arm.parts.filter(part=>part.userData.drive===i)
  const remote=i===5
  const axisVector=remote?[...bracket.direction]:m.axis==='Z'?[0,0,1]:[0,1,0]
  const center=remote?[0,0,0]:axisVector.map(x=>x*m.offset*.001)
  const local=body.position.toArray().map(x=>x*.001)
  const diag=axisVector.map(q=>transverse+(axial-transverse)*q*q)
  const xz=axisVector[0]*axisVector[2]*(axial-transverse)
  metadata.mounts.push({
    id:'J'+i,sku:m.sku,axis:m.axis,longitudinalOffset_mm:m.offset,outputFace:m.face,
    placement:m.note,provisional:true,statorParent:remote?'J3':i===0?'base':'J'+(i-1),
    remote,axisInParent:axisVector,inertiaXZ_kg_m2:xz,flangeParent:remote?'DM_4340_J5':'J'+i,
    bodyCenterInParent_m:local,flangeCenterInChild_m:center,bodyMesh:stl(body),flangeMesh:stl(flange),
    mass_kg:kg,axial_kg_m2:axial,transverse_kg_m2:transverse,inertiaAtCenter_kg_m2:diag
  })
}
const mass=items=>Number(items.reduce((n,x)=>n+x.mass_kg,0).toFixed(6))
metadata.mass_kg={J0_J3_J4_J5:mass(metadata.mounts.filter(m=>m.id!=='J1')),includingJ1:mass(metadata.mounts)}

// glTF 2.0, in metres. Bake unit conversion into translations and positions,
// keep the original hierarchy, motor pivots, finish and real six-axis rotations.
const doc={
  asset:{version:'2.0',generator:'Relay '+metadata.version+' offline preview'},
  scene:0,scenes:[{name:'Relay arm',nodes:[0]}],nodes:[],meshes:[],accessors:[],bufferViews:[],buffers:[],
  materials:arm.materials.map((mat,k)=>({
    name:['Aluminium','Graphite','Blue anodised','Stainless'][k],doubleSided:true,
    pbrMetallicRoughness:{baseColorFactor:[...mat.color.toArray(),1],roughnessFactor:mat.roughness,metallicFactor:mat.metalness}
  })),
  extras:{use:metadata.use,parameters:'drives.json',mounts:metadata.mounts.map(m=>[m.id,m.sku]),angles:'离线演示，非实机轨迹'}
}
const buffers=[]
let cursor=0
function data(values,type,components,options={},target){
  const bytes=Buffer.from(values.buffer,values.byteOffset,values.byteLength)
  const item={buffer:0,byteOffset:cursor,byteLength:bytes.byteLength}
  if(target)item.target=target
  const bufferView=doc.bufferViews.push(item)-1
  const block=pad(bytes)
  buffers.push(block);cursor+=block.length
  const componentType=values instanceof Uint8Array?5121:values instanceof Uint16Array?5123:values instanceof Uint32Array?5125:5126
  return doc.accessors.push({bufferView,componentType,type,count:values.length/components,...options})-1
}
const byObject=new Map()
function add(object){
  const node={
    name:object===arm.frame?'Relay-Base-Z-up':object.isMesh?object.name:'Axis_'+arm.pivots.indexOf(object),
    translation:object.position.toArray().map(x=>x*.001),rotation:object.quaternion.toArray()
  }
  const id=doc.nodes.push(node)-1
  byObject.set(object,id)
  if(object.isMesh){
    const geo=object.geometry,a=geo.attributes
    const p=Float32Array.from(a.position.array,x=>x*.001)
    const n=new Float32Array(p.length),c=new Uint8Array(a.color.count*4)
    const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity]
    const tmp=new T.Vector3()
    for(let j=0;j<a.position.count;j++){
      tmp.fromBufferAttribute(a.normal,j).normalize().toArray(n,3*j)
      for(let k=0;k<3;k++){
        const val=p[3*j+k]
        low[k]=Math.min(low[k],val);high[k]=Math.max(high[k],val)
        c[j*4+k]=a.color.array[3*j+k]
      }
      c[4*j+3]=255
    }
    const attrs={
      POSITION:data(p,'VEC3',3,{min:low,max:high},34962),
      NORMAL:data(n,'VEC3',3,{},34962),
      COLOR_0:data(c,'VEC4',4,{normalized:true},34962)
    }
    const primitives=geo.groups.map(g=>({
      attributes:attrs,material:g.materialIndex,
      indices:data(geo.index.array.slice(g.start,g.start+g.count),'SCALAR',1,{},34963)
    }))
    node.mesh=doc.meshes.push({name:node.name,primitives})-1
    if(object.userData.drive!==undefined)node.extras={drive:'J'+object.userData.drive,schematic:true}
  }
  if(object.children.length)node.children=object.children.map(add)
  return id
}
add(arm.frame)
const timeline=data(Float32Array.from(frames,f=>f.t),'SCALAR',1,{min:[0],max:[frames.at(-1).t]})
const motion={name:'Relay · 六轴离线演示',samplers:[],channels:[]}
for(const [i,pivot] of arm.pivots.entries()){
  const v=new Float32Array(4*frames.length)
  const q=new T.Quaternion(),axis=new T.Vector3(0,1,0)
  if(i===0||i===5)axis.set(0,0,1)
  frames.forEach((f,k)=>q.setFromAxisAngle(axis,f.v[i]*Math.PI/180).toArray(v,4*k))
  const index=motion.samplers.push({input:timeline,output:data(v,'VEC4',4),interpolation:'LINEAR'})-1
  motion.channels.push({sampler:index,target:{node:byObject.get(pivot),path:'rotation'}})
}
doc.animations=[motion]
doc.buffers=[{byteLength:cursor}]
const table=pad(Buffer.from(JSON.stringify(doc),'utf8'),32)
const total=28+cursor+table.length
const glb=Buffer.concat([Buffer.from('glTF'),u32(2),u32(total),u32(table.length),Buffer.from('JSON'),table,u32(cursor),Buffer.from([66,73,78,0]),...buffers])
if(glb.length!==total)throw Error('Wrong GLB size')
writeFileSync(join(dst,basename+'.glb'),glb)
metadata.gltf={sha256:sha(glb),nodes:doc.nodes.length,meshes:doc.meshes.length,samples:frames.length,seconds:frames.at(-1).t,meters:true}
// A portable material variant. The GLB binary buffer, nodes, transforms and
// animation are byte-for-byte identical. No extra meshes or shader extension.
const glass=structuredClone(doc),finish=finishes['粉晶']
for(const [k,mat] of glass.materials.entries()){
  const alpha=sheetOpacity('粉晶',k)
  mat.name=['Rose glass','Pearl enamel','Rose bracket','Steel'][k]
  mat.alphaMode=alpha<1?'BLEND':'OPAQUE'
  mat.pbrMetallicRoughness={
    baseColorFactor:[...new T.Color(finish.color[k]).toArray(),alpha],
    roughnessFactor:finish.rough[k],metallicFactor:finish.metal[k]
  }
}
const labels=pad(Buffer.from(JSON.stringify(glass),'utf8'),32)
const transparent=Buffer.concat([glb.subarray(0,8),u32(28+cursor+labels.length),u32(labels.length),Buffer.from('JSON'),labels,glb.subarray(20+table.length)])
writeFileSync(join(dst,basename+'-Glass.glb'),transparent)
metadata.glass={sha256:sha(transparent),geometryAndMotionIdentical:true,method:'glTF 2.0 ALPHA_BLEND, flat PBR. No runtime studio lighting.'}
writeFileSync(join(dst,'drives.json'),JSON.stringify(metadata,null,2)+'\n')
console.log('Generated',metadata.gltf,metadata.mass_kg)
