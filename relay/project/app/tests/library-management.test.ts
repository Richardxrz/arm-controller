import {strict as assert} from 'node:assert'
import {test} from 'node:test'
import {filterModels,localFiles,readStars,writeStars} from '../src/library/manage.ts'

const file=(name:string,relative?:string)=>{
  const f=new File([],name)
  if(relative)Object.defineProperty(f,'webkitRelativePath',{value:relative})
  return f
}
const models=[
  {id:'demo',name:'六轴工具',format:'URDF'},
  {id:'81-97-43-55',name:'Arm 01.urdf',format:'URDF',files:[file('Arm 01.urdf'),file('助力杆.STL')]},
  {id:'34-34-98-93',name:'Part.stp',format:'STEP',temporary:true,files:[file('Part.stp')]},
]
const stars=new Set([models[0].id,models[2].id])
test('model filters preserve identity and list order for keyboard browsing',()=>{
  const visible=filterModels(models,'',true,stars)
  assert.equal(visible.length,2)
  assert.equal(visible[0],models[0])
  assert.equal(visible[1],models[2])
  assert.deepEqual(filterModels(models,'  ｕＲＤＦ  助力杆  arm  ',false,stars),[models[1]])
  assert.deepEqual(filterModels(models,'Stl',true,stars),[])
  assert.deepEqual(filterModels(models,'本地',false,stars),[models[1]])
  assert.deepEqual(filterModels(models,'仅本次 STEP',true,stars),[models[2]])
  assert.deepEqual(filterModels(models,'内置',true,stars),[models[0]])
})

test('favorites persist opaque identifiers only and tolerate private mode',()=>{
  const before=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  let stored=''
  try{
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
      getItem:()=>stored, setItem:(_k:string,v:string)=>{stored=v}
    }})
    assert.equal(writeStars(new Set(models.map(m=>m.id)),new Set([models[2].id])),true)
    assert.equal(stored,'["demo","81-97-43-55"]')
    assert.deepEqual([...readStars()],['demo','81-97-43-55'])
    stored='[null,4,{},false,"demo","demo",""]'
    assert.deepEqual([...readStars()],['demo'])
    stored='invalid'
    assert.equal(readStars().size,0)
    Object.defineProperty(globalThis,'localStorage',{configurable:true,get:()=>{throw Error()}})
    assert.equal(writeStars(stars,new Set()),false)
    assert.equal(readStars().size,0)
  }finally{
    if(before)Object.defineProperty(globalThis,'localStorage',before)
    else Reflect.deleteProperty(globalThis,'localStorage')
  }
})

test('URDF reports repeated local references, missing files, ambiguous names and unused files',()=>{
  const arm=file('arm.urdf','robot/description/arm.urdf')
  const shaft=file('shaft 1.STL','robot/meshes/shaft 1.STL')
  const alt=file('shaft 1.STL','other/shaft 1.STL')
  const {locate,report}=localFiles(arm,[shaft,alt,file('unused.stl')])
  assert.equal(locate('../meshes/shaft%201.stl'),shaft)
  assert.equal(locate('../meshes/shaft%201.stl'),shaft)
  assert.equal(locate('package://robot/meshes/shaft%201.STL'),shaft)
  assert.throws(()=>locate('shaft 1.STL'),/多个同名网格/)
  assert.throws(()=>locate('missing.stl'),/缺少/)
  const rows=report()
  assert.deepEqual(rows.map(r=>r.status),['ambiguous','missing','ready','ready','unused','unused'])
  assert.deepEqual(rows.map(r=>r.count),[1,1,2,1,0,0])
  assert.equal(rows[2].matches,shaft.name)
  assert.equal(rows.at(-1)?.reference,'unused.stl')
  assert.deepEqual(report(),rows)
})

test('URDF never resolves external, absolute or unsupported references via matching basenames',()=>{
  const selected=file('mesh.STL')
  const {locate,report}=localFiles(file('a.urdf'),[selected])
  for(const bad of ['https://test.invalid/mesh.STL','file:///mesh.STL','/mesh.STL','C:\\mesh.STL','%2f%2fhost/mesh.STL','mesh.STL?x','mesh.STL#y']){
    assert.throws(()=>locate(bad),/只读取本次选择/)
  }
  assert.throws(()=>locate('mesh.obj'),/请提供 STL/)
  assert.equal(report().filter(r=>r.status==='blocked').length,7)
  assert.equal(report().filter(r=>r.status==='unsupported').length,1)
  assert.equal(locate('mesh.STL'),selected)
})
