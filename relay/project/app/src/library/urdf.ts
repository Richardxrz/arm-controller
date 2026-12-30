import * as T from 'three'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import type { LibraryModel } from './types.ts'

// Everything stays in URDF's right-handed Z-up frame. Only distances and the
// values exposed to the inspector change units (m -> mm and rad -> degrees).
const MM=1000, DEG=180/Math.PI, MiB=1024*1024
const maxTriangles=600_000
const items=(parent:Element,kind:string)=>Array.from(parent.children).filter(e=>e.localName===kind)
const child=(parent:Element,kind:string)=>items(parent,kind)[0]
const attr=(e:Element|undefined,key:string)=>e?.getAttribute(key)?.trim()||''
const brief=(s:string)=>s.length<=100?s:s.slice(0,45)+'…'+s.slice(-50)
function required(e:Element|undefined,key:string){
  const s=attr(e,key)
  if(!s||s.length>512)throw Error('URDF 缺少有效的 '+key+' 属性')
  return s
}
function number(s:string){
  if(s.length>48||!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(s))throw Error('无效的 URDF 数值')
  const n=Number(s)
  if(!Number.isFinite(n)||Math.abs(n)>1e6)throw Error('URDF 数值超出预览范围')
  return n
}
function tuple(s:string,count:number){
  if(s.length>512)throw Error('URDF 向量过长')
  const fields=s.split(/\s+/)
  if(fields.length!==count)throw Error('URDF 向量分量数量不符')
  return fields.map(number)
}
const vector=(s:string)=>new T.Vector3().fromArray(tuple(s,3))
function origin(node:T.Object3D,element:Element){
  const o=child(element,'origin')
  if(!o)return
  node.position.copy(vector(attr(o,'xyz')||'0 0 0')).multiplyScalar(MM)
  const [r,p,y]=tuple(attr(o,'rpy')||'0 0 0',3)
  // Fixed-axis roll, pitch and yaw give Rz(yaw) Ry(pitch) Rx(roll).
  node.rotation.set(r,p,y,'ZYX')
}

function documentRoot(text:string){
  // Preflight before building the XML tree; never expand custom entities.
  if(/<!\s*(?:DOCTYPE|ENTITY)\b|<\?xml-stylesheet\b/i.test(text))throw Error('URDF 不支持文档类型、实体声明或外部样式')
  let tags=0
  for(let i=text.indexOf('<');i!==-1;i=text.indexOf('<',i+1)){
    if(++tags>20_000)throw Error('URDF 标签过多')
  }
  const doc=new DOMParser().parseFromString(text,'application/xml')
  const root=doc.documentElement
  if(root.localName!=='robot'||doc.getElementsByTagName('parsererror').length)
    throw Error('无法解析 URDF，请检查 robot 根节点和 XML 格式')
  const stack:[Element,number][]=[[root,0]]
  let nodes=0
  while(stack.length){
    const [node,depth]=stack.pop()!
    if(++nodes>10000||depth>64)throw Error('URDF 节点过多或嵌套过深')
    for(const e of node.children)stack.push([e,depth+1])
  }
  return root
}

// Resolve names exclusively inside the File[] the user selected. Never turn a
// URI into a request or read from a local filesystem path supplied by the XML.
function cleanPath(s:string){
  const segments:string[]=[]
  for(const part of s.normalize('NFC').replaceAll('\\','/').split('/')){
    if(part==='..')segments.pop()
    else if(part&&part!=='.')segments.push(part)
  }
  return segments.join('/')
}
const filePath=(f:File)=>cleanPath(f.webkitRelativePath||f.name)
function localFiles(file:File,assets:File[]){
  const folder=filePath(file).split('/').slice(0,-1).join('/')
  const files=Array.from(new Set(assets)).map(f=>({f,name:filePath(f)})).filter(x=>/\.stl$/i.test(x.name))
  return (reference:string)=>{
    let path=reference
    try{path=decodeURIComponent(path)}catch{ /* A literal percent is valid in a local filename. */ }
    path=path.trim().replaceAll('\\','/')
    const pkg=/^package:\/\//i.test(path)
    if(pkg)path=path.slice('package://'.length)
    if(!path||path.startsWith('/')||/[:?#\u0000-\u001f]/.test(path))throw Error('只读取本次选择的本地网格，已忽略 '+brief(reference))
    if(!/\.stl$/i.test(path))throw Error('暂不支持这种网格 '+brief(reference)+'，请提供 STL')
    const canonical=cleanPath(path)
    const keys=[pkg?canonical:cleanPath(folder+'/'+path),canonical]
    if(pkg&&canonical.includes('/'))keys.push(canonical.slice(canonical.indexOf('/')+1))
    keys.push(canonical.split('/').at(-1)!)
    for(const key of new Set(keys)){
      for(const exact of [true,false]){
        const expected=exact?key:key.toLowerCase()
        const matches=files.filter(x=>{
          const name=exact?x.name:x.name.toLowerCase()
          return name===expected||name.endsWith('/'+expected)
        })
        if(matches.length===1)return matches[0].f
        if(matches.length>1)throw Error('有多个同名网格，无法确定 '+brief(reference))
      }
    }
    throw Error('缺少 '+brief(reference)+'，请将 URDF 与对应的 STL 一起选择')
  }
}

// STLLoader allocates arrays using the header count. Check the exact size
// before calling it. For text STL bound the parser input and facet structure.
function readMesh(buffer:ArrayBuffer,remaining:number){
  if(buffer.byteLength<84)throw Error('STL 数据不完整')
  const count=new DataView(buffer).getUint32(80,true)
  let data:ArrayBuffer|string=buffer,faces=count
  if(84+count*50!==buffer.byteLength){
    const ascii=new TextDecoder('utf-8',{fatal:true}).decode(buffer).trim().toLowerCase()
    if(!/^solid\b/.test(ascii)||ascii.includes('\0'))throw Error('STL 文件长度与面数不符')
    const lines:string[]=[]
    let opened=false,vertices=-1,solids=0
    faces=0
    // Normalise ASCII structure and numeric fields before STLLoader.parse.
    for(const row of ascii.matchAll(/[^\n\r]+/g)){
      const line=row[0].trim()
      if(!line)continue
      if(line.length>1024)throw Error('STL 文本行过长')
      if(/^solid\b/.test(line)&&!opened){
        if(++solids>1024)throw Error('STL 实体数量过多')
        opened=true;lines.push('solid local');continue
      }
      if(/^endsolid\b/.test(line)&&opened&&vertices===-1){opened=false;lines.push('endsolid local');continue}
      if(!opened)throw Error('STL 实体结构无效')
      if(/^facet\s+normal\s/.test(line)&&vertices===-1){
        if(++faces>remaining)throw Error('STL 三角面过多')
        lines.push('facet normal '+tuple(line.replace(/^facet\s+normal\s+/,''),3).join(' '),'outer loop')
        vertices=0
      }else if(/^vertex\s/.test(line)&&vertices>=0&&vertices<3){
        lines.push('vertex '+tuple(line.slice(6).trim(),3).join(' '));vertices++
      }else if(line==='endfacet'&&vertices===3){
        lines.push('endloop','endfacet');vertices=-1
      }else if(!/^(?:outer\s+loop|endloop)$/.test(line))throw Error('STL 三角面结构无效')
    }
    if(opened||vertices!==-1)throw Error('STL 文本未结束')
    data=lines.join('\n')
  }
  if(!faces||faces>remaining)throw Error('STL 为空或三角面超出预览上限')
  const g=new STLLoader().parse(data)
  const p=g.getAttribute('position')
  if(!p||p.count!==faces*3)throw Error('STL 三角面数量不符')
  for(let i=0;i<p.array.length;i++){
    if(!Number.isFinite(p.array[i])||Math.abs(p.array[i])>1e6)throw Error('STL 坐标超出范围')
  }
  g.computeVertexNormals()
  g.computeBoundingBox()
  return g
}
function dimension(s:string){
  const v=number(s)
  if(v<=0)throw Error('几何体尺寸须大于零')
  return v*MM
}
function primitive(shape:Element):T.BufferGeometry{
  if(shape.localName==='box'){
    const [x,y,z]=tuple(attr(shape,'size'),3)
    if(Math.min(x,y,z)<=0)throw Error('长方体尺寸须大于零')
    return new T.BoxGeometry(x*MM,y*MM,z*MM)
  }
  if(shape.localName==='sphere')return new T.SphereGeometry(dimension(attr(shape,'radius')),24,16)
  if(shape.localName==='cylinder'||shape.localName==='capsule'){
    const r=dimension(attr(shape,'radius')),h=dimension(attr(shape,'length'))
    const g=shape.localName==='cylinder'?new T.CylinderGeometry(r,r,h,32):new T.CapsuleGeometry(r,h,8,24)
    return g.rotateX(Math.PI/2)
  }
  throw Error('暂不支持几何体 '+brief(shape.localName))
}

type Bone={
  parent:T.Group;mount:T.Group;link:T.Group;axis:T.Vector3
  slider:boolean;movable:boolean;sync?:()=>void
}

function skeleton(root:T.Group,bones:Bone[],links:T.Group[]){
  // Markers are preview-only and do not contribute to the imported part count.
  root.updateMatrixWorld(true)
  const extent=new T.Box3().setFromObject(root)
  for(const link of links)extent.expandByPoint(link.getWorldPosition(new T.Vector3()))
  const diagonal=extent.getSize(new T.Vector3()).length()
  const radius=T.MathUtils.clamp(diagonal*.012||5,.2,100)
  const ball=new T.SphereGeometry(1,12,8),rod=new T.CylinderGeometry(1,1,1,10)
  const color=(hex:number)=>new T.MeshBasicMaterial({
    color:hex,depthTest:false,depthWrite:false,transparent:true,opacity:.88
  })
  const steel=color(0x647797),amber=color(0xea853b),blue=color(0x21799d)
  const up=new T.Vector3(0,1,0)
  const mark=(node:T.Group,shape:T.BufferGeometry,material:T.MeshBasicMaterial)=>{
    const obj=new T.Mesh(shape,material)
    obj.name='关节骨架'
    obj.userData.skeleton=true
    obj.renderOrder=shape===ball?22:21
    node.add(obj)
    return obj
  }
  for(const link of links)mark(link,ball,amber).scale.setScalar(radius)
  const connect=(obj:T.Mesh,end:T.Vector3)=>{
    const h=end.length()
    obj.visible=h>1e-7
    if(!obj.visible)return
    obj.scale.set(radius*.32,h,radius*.32)
    obj.position.copy(end).multiplyScalar(.5)
    obj.quaternion.setFromUnitVectors(up,end.clone().normalize())
  }
  for(const bone of bones){
    if(bone.mount.position.lengthSq()>1e-14)connect(mark(bone.parent,rod,steel),bone.mount.position)
    if(bone.movable){
      const shaft=mark(bone.link,rod,blue)
      shaft.scale.set(radius*.42,radius*5,radius*.42)
      shaft.quaternion.setFromUnitVectors(up,bone.axis)
    }
    if(bone.slider){
      const slide=mark(bone.mount,rod,steel)
      bone.sync=()=>connect(slide,bone.link.position)
      bone.sync()
    }
  }
}

export async function readURDF(file:File,assets:File[]):Promise<LibraryModel>{
  if(file.size>2*MiB)throw Error('URDF 文件超过 2 MiB')
  if(assets.length>1024)throw Error('每次最多选择 1024 个本地文件')
  const robot=documentRoot(await file.text())
  const root=new T.Group()
  root.name=brief(attr(robot,'name')||file.name.replace(/\.urdf$/i,'')||'机械臂')
  const definitions=items(robot,'link'),connections=items(robot,'joint')
  if(!definitions.length||definitions.length>128||connections.length>128)throw Error('URDF 需要 1 至 128 个连杆，关节不能超过 128 个')
  if(definitions.reduce((n,e)=>n+items(e,'visual').length+items(e,'collision').length,0)>512)
    throw Error('URDF 几何体超过 512 个')
  const links=new Map<string,T.Group>(),parents=new Map<T.Group,T.Group>()
  const jointNames=new Set<string>(),joints:LibraryModel['joints']=[],bones:Bone[]=[]
  const warnings:string[]=[]
  const warn=(s:string)=>{
    if(warnings.length<24&&!warnings.includes(s))warnings.push(s)
  }
  let needSkeleton=false
  for(const def of definitions){
    const name=required(def,'name')
    if(links.has(name))throw Error('连杆重名 '+brief(name))
    const link=new T.Group()
    link.name=name
    links.set(name,link)
  }
  for(const joint of connections){
    const name=required(joint,'name'),type=required(joint,'type')
    if(jointNames.has(name))throw Error('关节重名 '+brief(name))
    jointNames.add(name)
    const parent=links.get(required(child(joint,'parent'),'link'))
    const link=links.get(required(child(joint,'child'),'link'))
    if(!parent||!link)throw Error('关节缺少有效的父子连杆 '+brief(name))
    if(parents.has(link))throw Error('一个连杆不能同时由两个关节连接 '+brief(link.name))
    let p:T.Group|undefined=parent
    while(p){
      if(p===link)throw Error('检测到循环关节 '+brief(name))
      p=parents.get(p)
    }
    parents.set(link,parent)
    const mount=new T.Group()
    mount.name=name
    origin(mount,joint)
    parent.add(mount)
    mount.add(link)
    const slider=type==='prismatic'
    const angular=type==='revolute'||type==='continuous'
    const movable=slider||angular
    if(!movable&&type!=='fixed')warn(brief(name)+' 的 '+brief(type)+' 关节按固定姿态显示')
    if(child(joint,'mimic'))warn(brief(name)+' 含 mimic 约束，本版仅供独立调节预览')
    const axis=vector(movable?attr(child(joint,'axis'),'xyz')||'1 0 0':'1 0 0')
    if(axis.lengthSq()<1e-16)throw Error('关节轴向量不能为零 '+brief(name))
    axis.normalize()
    const bone:Bone={parent,mount,link,axis,slider,movable}
    bones.push(bone)
    let min=0,max=0
    if(movable){
      const factor=slider?MM:DEG
      const fallback=slider?100:180
      const limit=type==='continuous'?undefined:child(joint,'limit')
      const lower=attr(limit,'lower'),upper=attr(limit,'upper')
      min=lower?number(lower)*factor:-fallback
      max=upper?number(upper)*factor:fallback
      if(!lower)min=Math.min(min,max)
      if(!upper)max=Math.max(max,min)
      if(min>max)throw Error('关节下限大于上限 '+brief(name))
      if(type!=='continuous'&&(!lower||!upper))warn(brief(name)+' 缺少完整限位，空缺项采用预览范围')
      if(min>0||max<0)warn(brief(name)+' 的参考零位超出给定范围，调节时按限位处理')
    }
    joints.push({name,type,min,max,set(value:number){
      if(!movable||!Number.isFinite(value))return
      const v=T.MathUtils.clamp(value,min,max)
      if(slider)link.position.copy(axis).multiplyScalar(v)
      else link.quaternion.setFromAxisAngle(axis,v/DEG)
      bone.sync?.()
    }})
  }
  for(const link of links.values())if(!parents.has(link))root.add(link)
  if(root.children.length>1)warn('检测到多棵独立连杆树，按各自参考原点叠放')

  const locate=localFiles(file,assets)
  const meshes=new Map<File,Promise<T.BufferGeometry>>()
  let usedBytes=0,triangles=0,parts=0
  const load=async(asset:File)=>{
    if(asset.size>32*MiB||usedBytes+asset.size>48*MiB)throw Error('STL 超过单件 32 MiB 或合计 48 MiB 的预览上限')
    usedBytes+=asset.size
    return readMesh(await asset.arrayBuffer(),maxTriangles-triangles)
  }
  const colors=new Map<string,number[]>()
  function rgba(material:Element){
    const name=attr(material,'name'),color=attr(child(material,'color'),'rgba')
    if(child(material,'texture'))warn('已忽略外部贴图，仅保留材质颜色')
    if(!color)return colors.get(name)
    try{
      const c=tuple(color,4).map(x=>T.MathUtils.clamp(x,0,1))
      if(name&&!colors.has(name))colors.set(name,c)
      return c
    }catch{warn('材质颜色无效，已使用默认颜色')}
  }
  for(const material of items(robot,'material'))rgba(material)
  const add=async(link:T.Group,visual:Element)=>{
    const shape=child(visual,'geometry')?.firstElementChild
    if(!shape)throw Error('缺少 geometry 几何定义')
    let geometry:T.BufferGeometry
    const scale=new T.Vector3(1,1,1)
    if(shape.localName==='mesh'){
      const asset=locate(required(shape,'filename'))
      scale.copy(vector(attr(shape,'scale')||'1 1 1')).multiplyScalar(MM)
      if(!scale.x||!scale.y||!scale.z)throw Error('网格缩放不能为零')
      if(!meshes.has(asset))meshes.set(asset,load(asset))
      geometry=await meshes.get(asset)!
    }else geometry=primitive(shape)
    const n=(geometry.index?.count??geometry.getAttribute('position').count)/3
    if(triangles+n>maxTriangles)throw Error('预览总计最多容纳 60 万个三角面')
    const material=child(visual,'material')
    const c=material?rgba(material):undefined
    const vertexColors=!c&&!!geometry.getAttribute('color')
    const alpha=c?.[3]??(vertexColors?(geometry as T.BufferGeometry&{alpha?:number}).alpha??1:1)
    const paint=new T.MeshStandardMaterial({
      color:vertexColors?0xffffff:0xbac3cd,roughness:.4,metalness:.24,side:T.DoubleSide,
      opacity:alpha,transparent:alpha<1,depthWrite:alpha>=1,vertexColors
    })
    if(c)paint.color.setRGB(c[0],c[1],c[2],T.SRGBColorSpace)
    const mesh=new T.Mesh(geometry,paint)
    mesh.name=attr(visual,'name')||link.name+' · '+shape.localName
    origin(mesh,visual)
    mesh.scale.copy(scale)
    link.add(mesh)
    triangles+=n;parts++
  }
  for(const def of definitions){
    const link=links.get(attr(def,'name'))!
    const initial=parts
    for(const kind of ['visual','collision']){
      if(parts>initial)break // Do not duplicate a rendered link with its collision hull.
      const shapes=items(def,kind)
      for(const shape of shapes){
        try{await add(link,shape)}
        catch(e){
          needSkeleton=true
          warn(brief(link.name)+' · '+(e instanceof Error?brief(e.message):'几何体读取失败'))
        }
      }
      if(kind==='collision'&&parts>initial)warn(brief(link.name)+' 无可用 visual，使用碰撞外形预览')
    }
  }
  if(!parts||needSkeleton){
    skeleton(root,bones,Array.from(links.values()))
    warnings.unshift(parts?'部分外形未载入，已叠加关节骨架':'缺少可显示的外形，当前仅显示关节骨架')
  }
  root.updateMatrixWorld(true)
  return {name:root.name,format:'URDF',root,parts,joints,warnings}
}
