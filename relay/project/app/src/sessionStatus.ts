// 工程从不持有输入快照和对时包。主窗口只需要数量以提醒用户，不加载解析器或保存读数。
type Status=Readonly<{snapshots:number;external:number;lanes:number;changed:boolean;extensions:number;extensionDraft:boolean}>
let current:Status={snapshots:0,external:0,lanes:0,changed:false,extensions:0,extensionDraft:false}
const events=new Set<()=>void>()
export const sessionStatus=()=>current
export const onSessionChange=(fn:()=>void)=>{events.add(fn);return ()=>{events.delete(fn)}}
export function hasTemporaryData(){return current.changed||current.external>0||current.extensionDraft||current.extensions>0}
export function sessionChange(next:Partial<Status>){
  if((Object.keys(next) as (keyof Status)[]).every(k=>current[k]===next[k]))return
  current=Object.freeze({...current,...next})
  if(typeof document!=='undefined'&&document.documentElement)
    document.documentElement.dataset.hasTemporaryData=hasTemporaryData()?'yes':'no'
  events.forEach(fn=>fn())
}
