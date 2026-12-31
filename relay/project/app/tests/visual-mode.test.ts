import {test} from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,Float32BufferAttribute,Mesh,MeshStandardMaterial,OrthographicCamera,Uint8BufferAttribute} from 'three'
import {JointCue,cueColor} from '../src/inspector.ts'
import {software} from '../src/software.ts'
import {edgeWidth,outlinePixels,plainStage,resolveVisualMode,showCoords,VisualPass,visualModes,type VisualMode} from '../src/visualMode.ts'

test('写实为默认，回放从不继承工作台显示模式，网格和坐标偏好没有被覆盖',()=>{
  for(const key of visualModes){
    assert.equal(resolveVisualMode(key,true),key)
    assert.equal(resolveVisualMode(key,false),'realistic')
    assert.equal(plainStage(key),key==='engineering'||key==='wireframe')
    assert.equal(showCoords(key,false),key==='engineering')
    assert.equal(showCoords(key,true),true)
  }
  for(const invalid of [null,undefined,false,{},'__proto__','explode'])assert.equal(resolveVisualMode(invalid,true),'realistic')
})

test('透视只降低外层不透明度，内层保持原材质，尊重已隐藏部件，绘制后恢复可见性',()=>{
  const pass=new VisualPass(),geo=new BufferGeometry()
  const normal=Array.from({length:6},()=>new MeshStandardMaterial({color:0x753522}))
  const shell=new Mesh(geo,normal),inner=new Mesh(geo,normal),hidden=new Mesh(geo,normal),other=new Mesh(geo,normal)
  shell.userData.shell=0;inner.userData.drive=0;hidden.userData.drive=1
  inner.visible=hidden.visible=other.visible=false
  const parts=[shell,inner,hidden,other]
  const mask=1<<1
  pass.prepare(parts,normal,'xray',false,true,mask)
  assert.equal(inner.visible,false)
  pass.draw(materials=>{
    assert.equal(shell.material,materials)
    assert.equal(inner.visible,true)
    assert.equal(hidden.visible,false)
    assert.equal(other.visible,false)
    assert.equal(hidden.material,normal)
    for(const i of [0,2,4]){
      assert.notEqual(materials[i],normal[i])
      assert.equal(materials[i].transparent,true)
      assert.ok(materials[i].opacity>0&&materials[i].opacity<.4)
      assert.equal(materials[i].depthWrite,false)
    }
    for(const i of [1,3,5])assert.equal(materials[i],normal[i])
  })
  for(const part of parts)assert.equal(part.material,normal)
  assert.deepEqual(parts.map(p=>p.visible),[true,false,false,false])
  pass.prepare(parts,normal,'xray',false,false,mask)
  pass.draw(()=>assert.equal(inner.visible,false))
  for(const mat of normal){assert.equal(mat.opacity,1);assert.equal(mat.color.getHex(),0x753522);mat.dispose()}
  pass.dispose();geo.dispose()
})

test('工程和线框复用显示材质，高亮叠加发生异常也保留原材质、位置、几何和透明皮肤',()=>{
  const pass=new VisualPass(),cue=new JointCue(),geo=new BufferGeometry()
  const source=new MeshStandardMaterial({color:0xaabbcc,opacity:.3,transparent:true,depthWrite:false})
  source.customProgramCacheKey=()=> 'photographic'
  const normal=[source],part=new Mesh(geo,normal)
  part.name='J2';part.position.set(1,2,3)
  let released=0
  source.addEventListener('dispose',()=>released++)
  for(const mode of ['engineering','wireframe'] as const){
    pass.prepare([part],normal,mode,false,false,0)
    let first:MeshStandardMaterial|undefined
    let light=0
    assert.throws(()=>pass.draw(materials=>{
      first=materials[0]
      light=first.color.getHex()
      assert.notEqual(first,source)
      assert.equal(first.transparent,false)
      assert.equal(first.depthWrite,true)
      assert.equal(first.wireframe,mode==='wireframe')
      assert.notEqual(first.customProgramCacheKey(),source.customProgramCacheKey())
      cue.select([part],2,false)
      cue.draw(()=>{
        assert.equal(part.material[0].wireframe,mode==='wireframe')
        assert.equal(part.material[0].emissive.getHex(),cueColor(2,false))
        throw Error('interrupt')
      })
    }),/interrupt/)
    assert.equal(part.material,normal)
    assert.equal(part.geometry,geo)
    assert.deepEqual(part.position.toArray(),[1,2,3])
    pass.prepare([part],normal,mode,true,false,0)
    pass.draw(materials=>{
      assert.equal(materials[0],first)
      assert.notEqual(materials[0].color.getHex(),light)
    })
  }
  pass.prepare([part],normal,'realistic',false,false,0)
  pass.draw(materials=>{
    assert.equal(materials,normal)
    assert.equal(part.material[0].transparent,true)
    assert.equal(part.material[0].opacity,.3)
    assert.equal(part.material[0].color.getHex(),0xaabbcc)
  })
  cue.dispose();pass.dispose()
  assert.equal(released,0)
  geo.dispose();source.dispose()
})

test('软件轮廓不填充透明背景，网格宽度由屏幕空间距离控制',()=>{
  for(const dark of [true,false]){
    const pixels=new Uint32Array(25)
    for(const p of [6,7,8,11,12,13,16,17,18])pixels[p]=0xffffffff
    outlinePixels(pixels,5,5,dark)
    assert.equal(pixels[0],0)
    assert.equal(pixels[12],0xffffffff)
    assert.notEqual(pixels[11],0xffffffff)
    assert.equal(pixels[11]>>>24,255)
    assert.equal(pixels.filter(p=>p!==0).length,9)
  }
  assert.equal(edgeWidth(3,4),edgeWidth(0,5))
  assert.equal(edgeWidth(.5,0),edgeWidth(1,0)/2)
})

test('合成单三角形验证 CPU 实际路径，实心、轮廓、透明、空心网格和写实还原',()=>{
  // Node-only canvas sink. No browser, WebGL or project geometry required.
  const frames:Uint32Array[]=[]
  let shadows=0
  const layer={
    createImageData:(w:number,h:number)=>({data:new Uint8ClampedArray(w*h*4)}),
    putImageData:(data:ImageData)=>frames.push(new Uint32Array(data.data.buffer).slice())
  }
  const ctx={
    createRadialGradient:()=>({addColorStop(){}}),
    fillRect:()=>shadows++,save(){},restore(){},translate(){},scale(){},clearRect(){},drawImage(){}
  }
  const previous=Object.getOwnPropertyDescriptor(globalThis,'document')
  Object.defineProperty(globalThis,'document',{value:{createElement:()=>({getContext:()=>layer})},configurable:true})
  const geo=new BufferGeometry(),pass=new VisualPass()
  geo.setAttribute('position',new Float32BufferAttribute([-.75,-.75,0,.75,-.75,0,0,.75,0],3))
  geo.setAttribute('normal',new Float32BufferAttribute([0,0,1,0,0,1,0,0,1],3))
  geo.setAttribute('color',new Uint8BufferAttribute(Array(9).fill(255),3,true))
  geo.addGroup(0,3,0)
  const materials=[new MeshStandardMaterial({color:0x6588bb,vertexColors:true})]
  const tri=new Mesh(geo,materials),parts=[tri]
  const camera=new OrthographicCamera(-1,1,1,-1,.1,10)
  camera.position.z=3
  try{
    const renderer=software({getContext:()=>ctx} as unknown as HTMLCanvasElement,camera,
      {parts,materials} as unknown as Parameters<typeof software>[2])
    renderer.resize(32,32,1)
    const draw=(mode:VisualMode)=>{
      frames.length=0
      pass.prepare(parts,materials,mode,false,false,0)
      pass.draw(visible=>renderer.draw(false,true,false,mode,-1,false,visible))
      return frames.at(-1)!
    }
    const center=16*32+16,edge=28*32+16
    const real=draw('realistic')
    assert.equal(shadows,1)
    assert.notEqual(real[center],0)
    const solid=draw('engineering')
    assert.notEqual(solid[edge],solid[center])
    assert.equal(solid[0],0)
    const wire=draw('wireframe')
    assert.equal(wire[center],0)
    assert.notEqual(wire[edge],0)
    assert.ok(wire.filter(Boolean).length<solid.filter(Boolean).length*.5)
    assert.equal(shadows,1)
    const glass=draw('xray')
    assert.equal(frames.length,2)
    assert.equal(frames[0][center],0)
    assert.ok((glass[center]>>>24)>0&&(glass[center]>>>24)<128)
    assert.deepEqual(draw('realistic'),real)
    assert.equal(shadows,3)
    renderer.dispose()
  }finally{
    if(previous)Object.defineProperty(globalThis,'document',previous)
    else Reflect.deleteProperty(globalThis,'document')
    pass.dispose();geo.dispose();materials[0].dispose()
  }
})
