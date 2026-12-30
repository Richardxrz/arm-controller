// Deterministic cross-checks on the actual TypeScript modules, without a browser.
import {readFileSync as read, writeFileSync as write, existsSync, mkdirSync} from 'node:fs'
import {resolve,join,dirname} from 'node:path'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'

const args=process.argv.slice(2)
if(args.length<2)throw Error('node lab/data.mjs PROJECT RUN [DEPENDENCY_APP] [CORE_EXE]')
const src=resolve(args[0]),out=resolve(args[1]),dep=resolve(args[2]||join(src,'app'))
mkdirSync(out,{recursive:true})
const require=createRequire(join(dep,'package.json')),esbuild=require('esbuild')
const start=performance.now()
const exe=resolve(args[3]||('bench-build/core_load'+(process.platform==='win32'?'.exe':'')))
const data=JSON.parse(execFileSync(exe,[join(out,'fixture.csv')],{encoding:'utf8',windowsHide:true}))
const source=join(src,'app/src')
const frameExists=existsSync(join(source,'framing.ts'))
const entry='export * from "./signal.ts";export {bus} from "./engine.ts";export {model,bounds} from "./model.ts";export * as Three from "three";'+(frameExists?'export {fitDefault} from "./framing.ts";':'')
const modFile=join(out,'modules.cjs')
await esbuild.build({platform:'node',format:'cjs',stdin:{contents:entry,resolveDir:source,loader:'ts'},bundle:true,target:'node22',outfile:modFile,write:true,
  loader:{'.bin':'dataurl'},nodePaths:[join(dep,'node_modules')]})
globalThis.window=globalThis
globalThis.localStorage={getItem:()=>null,setItem:()=>{}}
const {Three:T,bus,model,bounds,fitDefault,Hz,home,parseCSV,asCSV,findFrame,blankInput,initialDevices,defaults,sourceValues,mapped,sensorFrame,clipDemo}=require(modFile)
const log={version:JSON.parse(read(join(src,'app/package.json'),'utf8')).version,node:process.version,date:new Date().toISOString(),page:createHash('sha256').update(read(join(src,'app/dist/index.html'))).digest('hex'),values:{},annotations:{},errors:[]}
const values=log.values,R=log.annotations
const pct=(xs,q=.95)=>[...xs].sort((a,b)=>a-b)[Math.ceil(q*xs.length)-1]
const ms=(n,f)=>{const a=[];for(let i=-3;i<n;i++){const t=performance.now();f();if(i>=0)a.push(performance.now()-t)}return a}
if(data.errors)throw Error('Native clock fails rewind/wakeup')
R.native=data
values.B06=pct(data.rates,.5);values.B07=data.recovered
let max=0
const rows=read(join(out,'fixture.csv'),'utf8').trim().split(/\r?\n/)
for(const raw of rows){
  const [t,...v]=raw.split(',').map(Number),q=sensorFrame(t)
  if(v.length!==10||q.length!==10)throw Error('channels')
  for(let i=0;i<v.length;i++)max=Math.max(max,Math.abs(v[i]-q[i]))
}
values.B05=max;R.parityRows=rows.length
let total=0
const devices=initialDevices(),io=blankInput(),routes=defaults(),manual=new Array(6).fill(null)
for(let i=0;i<5;i++){
  for(const channel of ['W','A','S','D','Space','Shift'])if(io.keys.has(channel))io.keys.delete(channel)
}
const simTimes=ms(5,()=>{
  for(let i=0;i<50000;i++){
    const t=i/100
    const inputs=sourceValues(t,sensorFrame(t),devices,io),v=mapped(routes,inputs,manual)
    total+=v[(i+3)%6]
  }
})
values.B08=5000/pct(simTimes,.5);R.computeMs=simTimes;R.consumer=total
const frames=Array.from({length:12001},(_,i)=>({t:i/100,v:sensorFrame(i/100).slice(0,6)}))
let csv=asCSV(frames),back=parseCSV(csv)
R.exportMs=ms(20,()=>{csv=asCSV(frames)})
R.importMs=ms(20,()=>{back=parseCSV(csv)})
values.E05=pct(R.importMs);values.E06=pct(R.exportMs)
let err=0
for(const text of [csv,'\uFEFF'+csv.replace(/\r\n/g,'\n')]){
  back=parseCSV(text)
  if(back.length!==frames.length)throw Error('dropped record')
  for(let i=0;i<back.length;i++){
    if(back[i].t!==frames[i].t)throw Error('timestamp')
    for(let j=0;j<6;j++)err=Math.max(err,Math.abs(back[i].v[j]-frames[i].v[j]))
  }
}
values.E02=err;R.csvBytes=Buffer.byteLength(csv)
const seed=asCSV(frames.slice(0,5)).trimEnd().split('\r\n'),bad=[]
for(let row=1;row<=5;row++){
  for(let col=0;col<7;col++){
    for(const x of ['','--1','NaN','Infinity','∞','=1+2','2,5','1e3',col===0?'121.100':'-90.001',col===0?'-0.010':'90.01','+CMD','0.0008']){
      const clone=[...seed],cells=clone[row].split(',')
      cells[col]=x;clone[row]=cells.join(',')
      bad.push(clone.join('\n'))
    }
  }
}
bad.push(...['','a,b,c\n1,2,3',seed.slice(0,2).join('\n'),[seed[0],seed[2],seed[3]].join('\n'),[seed[0],seed[1],seed[3],seed[2]].join('\n'),[seed[0],seed[1],seed[1]].join('\n'),'A'.repeat(2000001),csv+seed[1]])
let missed=0
for(const s of bad){try{parseCSV(s);missed++}catch{}}
R.badCSV=bad.length;values.E03=missed
let lookup=0
const sample=clipDemo()
for(let i=0;i<30000;i++){
  const millis=(i*571)%14230-1100
  const expected=Math.max(0,Math.min(Math.floor(millis/10),sample.length-1))
  if(findFrame(sample,millis/1000)!==expected)lookup++
}
R.seekQueries=30000;values.E04=lookup
const checks=[]
function test(s,ok){checks.push({s,ok});if(!ok)log.errors.push(s)}
const eq=(x,y)=>Math.abs(x-y)<1e-9
for(let i=0;i<6;i++){
  const q=mapped(routes,sourceValues(.7,sensorFrame(.7),devices,io),manual)
  test('default axis '+i,eq(q[i],sensorFrame(.7)[i]))
  const off=initialDevices();off[0].active=false
  test('disconnected returns home '+i,eq(mapped(routes,sourceValues(.7,sensorFrame(.7),off,io),manual)[i],home[i]))
}
for(const [key,channel,sign] of [['D',0,1],['A',0,-1],['W',1,1],['S',1,-1],['Space',2,1],['Shift',3,1]]){
  const v=blankInput();v.keys.add(key)
  const x=sourceValues(0,sensorFrame(0),devices,v)['keys.'+channel]
  test('keyboard '+key,x===sign*32)
}
const ptr=blankInput();ptr.buttons=3;ptr.x=-.75;ptr.y=.25
const px=sourceValues(0,sensorFrame(0),devices,ptr)
test('mouse',px['mouse.0']===-27&&px['mouse.1']===9&&px['mouse.2']===32&&px['mouse.3']===32)
for(const id of ['stm.0','stm.1','esp.0','esp.1','keys.0','mouse.1']){
  const r=defaults();r[2]={source:id,gain:1.5,flip:true}
  test('inversion '+id,eq(mapped(r,{[id]:24},[])[2],-36))
  test('bound '+id,eq(mapped(r,{[id]:-100},[])[2],90))
  test('override zero '+id,eq(mapped(r,{[id]:58},[null,null,0])[2],0))
}
R.routing=checks;R.routePass=checks.filter(x=>x.ok).length
let violation=0
bus.rate=100
for(let i=0;i<200;i++)bus.log('test')
if(bus.entries.length>70)violation++
for(let count=0;count<13;count++){
  bus.beginCapture()
  if(count<12){
    for(let i=1;i<=12002;i++){
      const t=(count*12002+i)/100
      bus.ingest(t,sensorFrame(t))
    }
    if(bus.record!==null)violation++
    const newest=bus.captures[0].frames
    if(newest.length>12001||newest.length<12000||newest.at(-1).t>120.00001)violation++
  }else if(bus.record!==null)violation++
}
if(bus.captures.length!==13||bus.samples.length>3300||bus.entries.length>70)violation++
clearTimeout(bus.timeout)
values.E07=violation
R.retained={clips:bus.captures.length-1,frames:bus.captures.map(c=>c.frames.length),history:bus.samples.length,logs:bus.entries.length}
// Independent 3x3 rotation matrices from the trusted URDF instead of the renderer.
const urdf=read(join(src,'assets/preview/model.urdf'),'utf8')
const chain=[...urdf.matchAll(/<joint [^>]*>([\s\S]*?)<\/joint>/g)].map(m=>{
  const vec=tag=>m[1].match(new RegExp('<'+tag+' xyz="([^"]+)"'))[1].split(/\s+/).map(Number)
  return [vec('origin'),vec('axis')]
})
if(chain.length!==6)throw Error('incomplete urdf')
const sum=(x,y)=>x.reduce((v,a,i)=>v+a*y[i],0)
const vec=(m,x)=>m.map(r=>sum(r,x))
function kinematics(q){
  let r=[[1,0,0],[0,1,0],[0,0,1]],p=[0,0,0]
  for(let i=0;i<6;i++){
    const [o,[x,y,z]]=chain[i]
    const delta=vec(r,o)
    p=p.map((a,k)=>a+delta[k]*1000)
    const t=q[i]*Math.PI/180,c=Math.cos(t),s=Math.sin(t),b=1-c
    const u=[[x*x*b+c,x*y*b-z*s,x*z*b+y*s],[y*x*b+z*s,y*y*b+c,y*z*b-x*s],[z*x*b-y*s,z*y*b+x*s,z*z*b+c]]
    r=r.map(row=>[0,1,2].map(col=>sum(row,u.map(line=>line[col]))))
  }
  return p
}
const rig=model();let errMm=0
for(let i=0;i<500;i++){
  const v=routes.map((_,j)=>89*Math.sin(i*.429+j*1.46))
  rig.pose(v)
  const pt=rig.pivots[5].getWorldPosition(new T.Vector3()),p=kinematics(v)
  errMm=Math.max(errMm,Math.hypot(pt.x-p[0],-pt.z-p[1],pt.y-p[2]))
}
R.fkPoses=500;values.E08=errMm
function originalView(rig,camera,aspect){
  const dir=new T.Vector3(.43,.55,1).normalize()
  camera.position.copy(dir).multiplyScalar(1300);camera.lookAt(0,0,0);camera.updateMatrixWorld()
  rig.pose(home)
  const box=bounds(rig,camera),s=box.getSize(new T.Vector3()),c=box.getCenter(new T.Vector3()).applyMatrix4(camera.matrixWorld)
  camera.position.copy(c).addScaledVector(dir,1300);camera.lookAt(c)
  const height=Math.max(s.y/.765,s.x/(aspect*.78),220)
  Object.assign(camera,{left:-height*aspect/2,right:height*aspect/2,top:height*.532,bottom:-height*.468})
  camera.updateProjectionMatrix();camera.updateMatrixWorld()
}
let outside=0
R.projection=[]
for(const aspect of [1.28,1.5,1.76,2.0]){
  const cam=new T.OrthographicCamera(-300,300,240,-240,1,5000)
  if(fitDefault)fitDefault(rig,cam,aspect)
  else originalView(rig,cam,aspect)
  const vp=new T.Matrix4().multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse)
  let tip=0,clipped=0
  for(let i=0;i<=60;i++){
    const mat=new T.Matrix4(),v=new T.Vector3()
    rig.pose(sample[20*i].v)
    let limit=0
    for(const m of rig.parts){
      mat.multiplyMatrices(vp,m.matrixWorld)
      const a=m.geometry.getAttribute('position')
      for(let j=0;j<a.count;j++){
        v.fromBufferAttribute(a,j).applyMatrix4(mat)
        limit=Math.max(limit,Math.abs(v.x),Math.abs(v.y),Math.abs(v.z))
      }
    }
    if(limit>1.000001){clipped++;outside++}
    tip=Math.max(tip,limit)
  }
  R.projection.push({aspect,clipped,tip})
}
values.F05=outside
R.geometryPoseChecks=244
if(Object.values(values).some(x=>!Number.isFinite(x)))throw Error('nonfinite metrics')
log.wallMs=performance.now()-start
write(join(out,'data.json'),JSON.stringify(log,null,2))
console.log(JSON.stringify({values,error:log.errors,wallMs:log.wallMs}))
