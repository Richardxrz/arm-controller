// Independent playback check: load the delivered GLB using Three's stock GLTFLoader.
// Compare every pivot and mesh transform to the actual UI model in metres.
import {createRequire} from 'node:module'
import {resolve,join} from 'node:path'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
const app=resolve(process.argv[2]),dest=resolve(process.argv[3]),out=resolve(process.argv[4])
const require=createRequire(join(app,'package.json'))
const {GLTFLoader}=await import(pathToFileURL(require.resolve('three/examples/jsm/loaders/GLTFLoader.js')).href)
const THREE=await import(pathToFileURL(join(app,'node_modules','three','build','three.module.js')).href)
const result=await require('esbuild').build({platform:'node',format:'cjs',bundle:true,write:false,target:'node22',loader:{'.bin':'dataurl'},
  stdin:{resolveDir:join(app,'src'),loader:'ts',contents:'export {model} from "./model.ts";export {clipDemo} from "./signal.ts"'}})
const compiled={exports:{}}
new Function('module','exports','require',result.outputFiles[0].text)(compiled,compiled.exports,require)
const {model,clipDemo}=compiled.exports
const rig=model()
const raw=read(join(dest,'Relay-Arm.glb'))
const json=JSON.parse(raw.subarray(20,20+raw.readUInt32LE(12)).toString('utf8'))
assert.equal(raw.readUInt32LE(8),raw.length)
assert.ok(json.buffers.every(x=>!x.uri))
assert.ok(json.images===undefined)
const reference=JSON.parse(read(join(dest,'drives.json'),'utf8'))
assert.equal(reference.gltf.sha256,createHash('sha256').update(raw).digest('hex'))
const glass=read(join(dest,'Relay-Arm-Glass.glb'))
const variant=JSON.parse(glass.subarray(20,20+glass.readUInt32LE(12)).toString('utf8'))
assert.equal(glass.readUInt32LE(8),glass.length)
assert.equal(reference.glass.sha256,createHash('sha256').update(glass).digest('hex'))
assert.deepEqual({...variant,materials:json.materials},json)
assert.ok(glass.subarray(20+glass.readUInt32LE(12)).equals(raw.subarray(20+raw.readUInt32LE(12))))
assert.deepEqual(variant.materials.map(m=>m.alphaMode),['BLEND','OPAQUE','BLEND','OPAQUE'])
const restored=await new GLTFLoader().parseAsync(glass.buffer.slice(glass.byteOffset,glass.byteOffset+glass.byteLength),'')
assert.equal(restored.animations[0].tracks.length,6)
let blend=0
restored.scene.traverse(o=>{if(o.isMesh&&o.material.transparent)blend++})
assert.ok(blend>1)
const gltf=await new GLTFLoader().parseAsync(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength),'')
assert.equal(gltf.animations.length,1)
assert.equal(gltf.animations[0].tracks.length,6)
assert.equal(gltf.animations[0].duration,12)
assert.equal(json.meshes.length,17)
let triangles=0
gltf.scene.traverse(o=>{if(o.isMesh)triangles+=o.geometry.index.count/3})
assert.equal(triangles,rig.parts.reduce((n,p)=>n+p.geometry.index.count/3,0))
const mixer=new THREE.AnimationMixer(gltf.scene)
const action=mixer.clipAction(gltf.animations[0])
action.clampWhenFinished=true
action.setLoop(THREE.LoopOnce,1)
action.play()
const nodes=await Promise.all(json.nodes.map((_,i)=>gltf.parser.getDependency('node',i)))
const records=nodes.map((x,i)=>{
  const name=json.nodes[i].name
  const p=name.startsWith('Axis_')?rig.pivots[+name.slice(5)]:rig.parts.find(o=>o.name===name)
  return {node:x,source:p}
}).filter(x=>x.source)
assert.equal(records.length,23)
let worstPosition=0,worstBasis=0,checks=0
for(const [k,frame] of clipDemo().entries()){
  if(k%4)continue
  rig.pose(frame.v)
  mixer.setTime(frame.t)
  gltf.scene.updateMatrixWorld(true)
  for(const {node,source} of records){
    const a=node.matrixWorld.elements,b=source.matrixWorld.elements
    const e=Math.hypot(...[12,13,14].map(i=>b[i]-a[i]*1000))
    worstPosition=Math.max(worstPosition,e)
    for(const i of [0,1,2,4,5,6,8,9,10])worstBasis=Math.max(worstBasis,Math.abs(a[i]-b[i]))
    checks++
  }
}
const report={glass:reference.glass.sha256,identicalBinary:true,transparentPrimitives:blend,triangles,meshes:json.meshes.length,bones:rig.pivots.length,checks,worstPosition_mm:worstPosition,worstBasis,seconds:gltf.animations[0].duration,glb:reference.gltf.sha256}
console.log(report)
assert.ok(worstPosition<.001&&worstBasis<1e-5)
write(out,JSON.stringify({...report,ok:true},null,2)+'\n')
