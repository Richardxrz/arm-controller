import test from 'node:test'
import assert from 'node:assert/strict'
import {asCSV, blankInput, clamp, clipDemo, defaults, findFrame, home, initialDevices, mapped, parseCSV, sensorFrame, sourceValues, type Frame} from '../src/signal.ts'

test('ten bounded, time-based samples plus six default channels',()=>{
  const devices=initialDevices()
  for(let k=0;k<12000;k++){
    const t=k/100,raw=sensorFrame(t)
    assert.equal(raw.length,10)
    assert.ok(raw.every(x=>Number.isFinite(x)&&Math.abs(x)<=45))
    const val=sourceValues(t,raw,devices,blankInput())
    assert.deepEqual(mapped(defaults(),val,[]),raw.slice(0,6))
  }
})
test('local keys and pointer are converted to preview angles only',()=>{
  const io=blankInput(),ds=initialDevices()
  io.keys.add('W');io.keys.add('D');io.keys.add('Shift')
  io.buttons=3;io.x=-1;io.y=.5
  let values=sourceValues(0,sensorFrame(0),ds,io)
  assert.deepEqual(['keys.0','keys.1','keys.2','keys.3','mouse.0','mouse.1','mouse.2','mouse.3'].map(k=>values[k]),[32,32,0,32,-36,18,32,32])
  io.keys.add('S');ds[4].active=false
  values=sourceValues(0,sensorFrame(0),ds,io)
  assert.equal(values['keys.1'],0)
  assert.equal(values['mouse.0'],undefined)
})
test('dropped source returns home, manual override has priority, values are clamped',()=>{
  const r=defaults()
  r[0]={source:'esp.1',gain:1.5,flip:true}
  const values={'esp.1':20,'pad.2':180}
  assert.deepEqual(mapped(r,values,[null,0,null,null,55,null]),[-30,0,90,home[3],55,home[5]])
  assert.equal(clamp(-100,-90,90),-90)
})
test('the built-in clip is indexed accurately at and between timestamps',()=>{
  const demo=clipDemo()
  assert.equal(demo.length,1201)
  assert.equal(findFrame(demo,-1),0);assert.equal(findFrame(demo,9.214),921);assert.equal(findFrame(demo,12.5),1200)
})
test('Mac and Windows line endings, UTF-8 signature, replay and export agree',()=>{
  const sample=clipDemo()
  const csv=asCSV(sample),imported=parseCSV(csv)
  assert.equal(asCSV(imported),csv)
  assert.deepEqual(parseCSV('\uFEFF'+csv.replaceAll('\r\n','\n')),imported)
  const full:Frame[]=Array.from({length:12001},(_,i)=>({t:i/100,v:[-90,0,5,90,34.5,-.13]}))
  assert.deepEqual(parseCSV(asCSV(full)),full)
})
test('malformed and non-numeric clips fail before replay',()=>{
  const sample=asCSV([{t:0,v:[1,0,0,0,0,0]},{t:1,v:[1,0,0,0,0,0]}])
  for(const s of ['=1+1','NaN','Infinity','91','1E9','-90.001','','7,0'])assert.throws(()=>parseCSV(sample.replace(',1.000,',','+s+',')))
  assert.throws(()=>parseCSV(sample.replace('\r\n1.000,','\r\n0.000,')))
  assert.throws(()=>parseCSV(sample.replace('time_s','')))
  assert.throws(()=>parseCSV(sample.replace('\r\n1.000,','\r\n120.001,')))
  assert.throws(()=>parseCSV('A'.repeat(2000001)))
})
