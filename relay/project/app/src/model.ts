import * as T from 'three'
import {addShell} from './sakura.ts'
import {addDrives} from './drives.ts'
import modelUri from './robot.bin?inline'
import {home,rad} from './signal.ts'

import {unzlibSync} from 'fflate'
import {offsets,axisVectors} from './geometry.ts'
export {offsets,axisVectors}

// Milled aluminium, graphite, slate-blue hard anodising and stainless steel.
export const colorway=[0xb9bec4,0x414853,0x516b82,0x8e9ba9]
function fromUri(){
  const encoded=modelUri.slice(modelUri.indexOf(',')+1)
  const native=Uint8Array as typeof Uint8Array&{fromBase64?:(s:string)=>Uint8Array}
  if(native.fromBase64)return native.fromBase64(encoded)
  const raw=atob(encoded)
  const array=new Uint8Array(raw.length)
  for(let i=0;i<raw.length;i++)array[i]=raw.charCodeAt(i)
  return array
}

const driveFinish=`
   // The motor end plate is coplanar with the adjoining housing in the STL.
   // Ease local occlusion on this face to retain the finish in shadow.
   vec2 delta=p.xz-vec2(-95.65,270.85);
   float r=length(delta);
   if(p.y < -39.0 && r < 30.8) {
     float variation=dot(normalize(delta+vec2(.0001)),vec2(.6247,.7809));
     float grain=sin(r*5.33)*.08*(1.-smoothstep(.06,.46,fwidth(r)));
     float glint=pow(variation*variation,3.0);
     float radial=1.-smoothstep(19.,30.,r);
     diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(.064,.069,.078),vec3(.7,.665,.644),step(.68,diffuse.r))*(.72+glint*.54+grain),.42+.52*radial);
     roughnessFactor=.39-.075*glint;
   }
`

export function model(includeCosmetic=false){
  const packed=fromUri()
  const bytes=modelUri.startsWith('data:application/zlib;')?unzlibSync(packed):packed
  const stream=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const frame=new T.Group()
  frame.rotation.x=-Math.PI/2
  const parts:T.Mesh[]=[]
  const pivots:T.Group[]=[]
  const materials=colorway.map((color,i)=>new T.MeshStandardMaterial({
    color,metalness:[.76,.43,.64,.84][i],roughness:[.36,.36,.335,.245][i],
    vertexColors:true,side:T.DoubleSide
  }))
  // Break up broad mirror reflections on the machined faces without adding
  // decorative mesh or changing the optical silhouette. A local-space finish
  // follows the actual joint when the preview moves.
  for(const [id,material] of materials.entries()){
    material.customProgramCacheKey=()=>id===1?'drive':'plate'
    material.onBeforeCompile=shader=>{
      shader.vertexShader='varying vec3 machined;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n machined = position;')
      shader.fragmentShader='varying vec3 machined;\n'+shader.fragmentShader.replace('#include <roughnessmap_fragment>',`
        #include <roughnessmap_fragment>
        vec3 p=machined;
        float brush=.5+.5*sin(p.z*5.012+p.y*.08+sin(p.z*1.942));
        float weight=1.-smoothstep(.24,2.,fwidth(p.z));
        roughnessFactor+=.054*(brush-.5)*weight;
        diffuseColor.rgb*=1.+(.048*(brush-.5)*weight);
        ${id===1?driveFinish:''}
      `).replace('#include <opaque_fragment>',`
        // Finite strip softboxes reflected over the plate surface. Orthographic
        // projection by itself gives a constant reflection on every flat face.
        vec3 surfaceN=normalize(normal);
        vec3 eye=normalize(vec3(vViewPosition.xy*.00152,1.));
        vec3 R=reflect(-eye,surfaceN);
        float cut=dot(R.xy,vec2(.831,.556));
        float ribbon=1.-smoothstep(.03,.39,abs(cut-.39));
        float card=(.06+.26*ribbon)*smoothstep(-.65,.55,R.z);
        float flag=smoothstep(-.45,.18,cut)-smoothstep(.1,.25,cut);
        vec3 accent=mix(vec3(.57,.72,1.),vec3(1.,.915,.78),smoothstep(-.8,.35,cut));
        float up=clamp(1.-vViewPosition.y*.00129,.62,1.38);
        float cavity=smoothstep(.06,.83,vColor.r);
        vec3 trim=accent*(.033+card)*(.045+.61*diffuseColor.rgb);
        float front=clamp(surfaceN.z,0.,1.);
        vec3 edge=vec3(.85,.917,1.)*pow(1.-front,4.5)*(.024+.15*abs(surfaceN.x));
        outgoingLight=outgoingLight*up*(.935-flag*.28)*(.5+.5*cavity)+(trim+edge)*cavity;
        // Display-only smoked optical finish. The assembly, picking and joint
        // matrices are untouched. Rear and front surfaces are blended in order.
        if(opacity<.99){
          float edgeF=pow(1.-front,2.8);
          float grazing=smoothstep(.19,.93,1.-front);
          float streak=dot(R.xy,vec2(.77,-.63));
          float pane=smoothstep(.18,.24,streak)-smoothstep(.246,.43,streak);
          float strip=1.-smoothstep(.011,.074,abs(cut+.17));
          float bright=max(.45*pane,.84*strip)*smoothstep(-.35,.66,R.z);
          float frosted=.60+.38*cavity;
          vec3 tint=diffuseColor.rgb;
          vec3 rimColor=mix(vec3(.52,.83,.98),vec3(1.,.72,.82),step(diffuse.b+.035,diffuse.r));
          vec3 florescence=rimColor*(.55*edgeF+.12*grazing);
          vec3 reflected=mix(vec3(.97),rimColor,.25)*bright+florescence;
          vec3 body=mix(tint*.49,outgoingLight,.59)*frosted;
          outgoingLight=body+reflected;
          diffuseColor.a=clamp(opacity+.43*bright+.53*grazing+.15*(1.-cavity),.12,.97);
          #ifdef FLIP_SIDED
            diffuseColor.a*=.48;
            outgoingLight*=.75;
          #endif
        }
        if(opacity>.995 && diffuse.r>.90 && diffuse.b>.80){
          // Warm pearl enamel. Retain the darker machined seams cut into the
          // motor geometry and the local shading of the existing end caps.
          float coat=smoothstep(.18,.83,vColor.r);
          outgoingLight=mix(outgoingLight*.47,outgoingLight*.76+vec3(.235,.22,.22),coat);
        }
        // A soft shoulder before 8-bit MSAA resolve retains the highlight rolloff.
        vec3 excess=max(vec3(0.),outgoingLight-.55);
        outgoingLight=min(outgoingLight,vec3(.55))+.44*excess/(excess+vec3(.44));
        #include <opaque_fragment>
      `)
    }
  }
  let parent=frame
  let at=0
  const read=()=>{const v=stream.getUint32(at,true);at+=4;return v}
  if(read()!==0x324c4552)throw Error('预览模型版本不匹配')
  for(let i=-1;i<6;i++){
    const n=read(),counts=[read(),read(),read(),read()]
    const geo=new T.BufferGeometry()
    const coords=new Int16Array(bytes.buffer,bytes.byteOffset+at,n*3)
    at+=n*6
    const positions=new Float32Array(n*3)
    for(let j=0;j<positions.length;j++)positions[j]=coords[j]*.01
    const normals=new Int16Array(n*3),color=new Uint8Array(n*3)
    // Octahedral normal and local visibility baked per rigid component.
    for(let j=0;j<n;j++){
      const word=read()
      let x=(word&4095)/2047.5-1,y=(word>>>12&4095)/2047.5-1
      const z=1-Math.abs(x)-Math.abs(y)
      if(z<0){
        const ox=x
        x=(1-Math.abs(y))*(x<0?-1:1)
        y=(1-Math.abs(ox))*(y<0?-1:1)
      }
      const k=32767/Math.max(.00001,Math.sqrt(x*x+y*y+z*z))
      normals[3*j]=Math.round(x*k);normals[3*j+1]=Math.round(y*k);normals[3*j+2]=Math.round(z*k)
      const ambient=.165+.835*((word>>>24)/255)**1.42
      color[3*j]=color[3*j+1]=color[3*j+2]=Math.round(255*ambient)
    }
    geo.setAttribute('position',new T.BufferAttribute(positions,3))
    geo.setAttribute('normal',new T.BufferAttribute(normals,3,true))
    geo.setAttribute('color',new T.BufferAttribute(color,3,true))
    const idx=counts.reduce((s,v)=>s+v)
    if(n<65536){
      geo.setIndex(new T.BufferAttribute(new Uint16Array(bytes.buffer,bytes.byteOffset+at,idx),1))
      at+=idx*2
    } else {
      const ids=new Uint32Array(idx)
      for(let j=0;j<idx;j++)ids[j]=read()
      geo.setIndex(new T.BufferAttribute(ids,1))
    }
    let start=0
    counts.forEach((length,k)=>{
      if(length>0)geo.addGroup(start,length,k)
      start+=length
    })
    const part=new T.Mesh(geo,materials)
    part.name=i===-1?'base':'J'+i
    part.castShadow=true
    part.receiveShadow=true
    parts.push(part)
    if(i!==-1){
      const joint=new T.Group()
      joint.position.fromArray(offsets[i])
      parent.add(joint)
      pivots.push(joint)
      parent=joint
    }
    parent.add(part)
  }
  addDrives(pivots,parts,materials)
  let built=false
  // 附件在壳体之后占用独立的材质槽。未选用外壳时只预留槽位，
  // 等首次切换再生成外壳网格，已有网格始终引用同一个材质数组。
  let reserved=-1
  const reserveShell=()=>{
    if(built||reserved>=0)return
    reserved=materials.length
    materials.push(new T.MeshStandardMaterial())
  }
  const ensureShell=()=>{
    if(built)return
    addShell(frame,pivots,parts,materials,offsets)
    if(reserved>=0){
      materials[reserved].dispose()
      materials[reserved]=materials.pop()!
      reserved=-1
    }
    built=true
    frame.updateMatrixWorld(true)
  }
  if(includeCosmetic)ensureShell()
  const axes=axisVectors.map(a=>new T.Vector3().fromArray(a))
  const pose=(v:number[])=>{
    pivots.forEach((p,i)=>{
      p.quaternion.setFromAxisAngle(axes[i],v[i]*rad)
    })
    frame.updateMatrixWorld(true)
  }
  pose(home)
  return {frame,pivots,parts,materials,pose,reserveShell,ensureShell}
}
export type Arm=ReturnType<typeof model>

// Get the true projected bounds instead of a rotated world-aligned bounding box.
export function bounds(arm:Arm,camera:T.Camera){
  const box=new T.Box3(),pt=new T.Vector3(),mat=new T.Matrix4()
  for(const part of arm.parts){
    if(!part.visible)continue
    const position=part.geometry.getAttribute('position')
    mat.multiplyMatrices(camera.matrixWorldInverse,part.matrixWorld)
    for(let i=0;i<position.count;i++)box.expandByPoint(pt.fromBufferAttribute(position,i).applyMatrix4(mat))
  }
  return box
}
