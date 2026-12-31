type Row={id:string;name:string;format:string;files?:readonly Pick<File,'name'>[];temporary?:boolean}
const fold=(s:string)=>s.normalize('NFKC').toLowerCase()
export function filterModels<T extends Row>(models:readonly T[],query:string,onlyStars:boolean,stars:ReadonlySet<string>){
  const words=fold(query).split(/\s+/).filter(Boolean)
  return models.filter(model=>{
    if(onlyStars&&!stars.has(model.id))return false
    if(!words.length)return true
    const tags=model.files?model.temporary?'仅本次':'本地副本':'内置'
    const names=[model.name,model.format,tags,...model.files?.map(file=>file.name)??[]].map(fold)
    return words.every(word=>names.some(name=>name.includes(word)))
  })
}

// Never put a name, filename, directory or imported contents in preferences.
const starKey='relay.library.stars.1'
export function readStars():Set<string>{
  try{
    const ids:unknown=JSON.parse(localStorage.getItem(starKey)??'[]')
    if(Array.isArray(ids))return new Set(ids.filter(id=>typeof id==='string'&&id.length>0&&id.length<=64))
  }catch{/* A private window may disable storage. */}
  return new Set()
}
export function writeStars(stars:ReadonlySet<string>,temporary:ReadonlySet<string>){
  try{
    localStorage.setItem(starKey,JSON.stringify([...stars].filter(id=>!temporary.has(id))))
    return true
  }catch{return false}
}

export type Dependency={
  reference:string; matches?:string; count:number
  status:'ready'|'missing'|'ambiguous'|'blocked'|'unsupported'|'unused'
}
const brief=(s:string)=>s.length<=100?s:s.slice(0,45)+'…'+s.slice(-50)

// Resolve only from the user's selection. A library reference is never a URL
// to fetch, a filesystem path to open, or permission to enumerate a folder.
function cleanPath(s:string){
  const segments:string[]=[]
  for(const part of s.normalize('NFC').replaceAll('\\','/').split('/')){
    if(part==='..')segments.pop()
    else if(part&&part!=='.')segments.push(part)
  }
  return segments.join('/')
}
const filePath=(f:File)=>cleanPath(f.webkitRelativePath||f.name)
export function localFiles(file:File,assets:File[]){
  const folder=filePath(file).split('/').slice(0,-1).join('/')
  const files=Array.from(new Set(assets)).map(f=>({f,name:filePath(f)})).filter(x=>/\.stl$/i.test(x.name))
  const used=new Set<File>()
  const rows=new Map<string,Dependency>()
  function locate(reference:string){
    function record(status:Dependency['status'],matches?:string){
      const old=rows.get(reference)
      if(old)old.count++
      else rows.set(reference,{reference:brief(reference),matches,status,count:1})
    }
    function reject(status:Dependency['status'],problem:string):never{
      record(status)
      throw Error(problem)
    }
    let path=reference
    try{path=decodeURIComponent(path)}catch{ /* A literal percent is valid in a local filename. */ }
    path=path.trim().replaceAll('\\','/')
    const pkg=/^package:\/\//i.test(path)
    if(pkg)path=path.slice('package://'.length)
    if(!path||path.startsWith('/')||/[:?#\u0000-\u001f]/.test(path))reject('blocked','只读取本次选择的本地网格，已忽略 '+brief(reference))
    if(!/\.stl$/i.test(path))reject('unsupported','暂不支持这种网格 '+brief(reference)+'，请提供 STL')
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
        if(matches.length===1){
          const asset=matches[0].f
          record('ready',brief(asset.name))
          used.add(asset)
          return asset
        }
        if(matches.length>1)reject('ambiguous','有多个同名网格，无法确定 '+brief(reference))
      }
    }
    return reject('missing','缺少 '+brief(reference)+'，请将 URDF 与对应的 STL 一起选择')
  }
  function report():Dependency[]{
    const result=[...rows.values()].sort((a,b)=>Number(a.status==='ready')-Number(b.status==='ready'))
    for(const {f} of files)if(!used.has(f))result.push({reference:brief(f.name),status:'unused',count:0})
    return result
  }
  return {locate,report}
}
