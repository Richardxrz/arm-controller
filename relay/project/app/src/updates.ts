export type VersionChannel='web'|'stable'
export type RelayVersions=Readonly<{format:'relay-versions';schema:1;web:string;stable:string}>
export const versionLimits=Object.freeze({bytes:1024,timeoutMs:6000})

const origin='https://richardxrz.github.io'
const appPath='/arm-controller/relay/'
const manifest=origin+'/arm-controller/relay-versions.json'
class VersionError extends Error{}
const invalid=()=>new VersionError('无效的版本清单。请选择 relay-versions 格式的版本 1 文件。')
const cancelled=()=>new DOMException('已取消版本检查。','AbortError')
function checkSize(bytes:number){
  if(!Number.isSafeInteger(bytes)||bytes<1)throw invalid()
  if(bytes>versionLimits.bytes)throw new VersionError('版本清单不能超过 1 KiB。')
}

function checkVersion(value:unknown):asserts value is string{
  if(typeof value!=='string'||value.length>20||/[^0-9.]/.test(value))throw invalid()
  const fields=value.split('.')
  if(fields.length!==3||fields.some(f=>!f.length||f.length>6||(f.length>1&&f[0]==='0')))
    throw invalid()
}

// 只比较正式的三段数字，前者较新返回 1。网页和正式版各自比较。
export function compareVersions(a:string,b:string):-1|0|1{
  checkVersion(a)
  checkVersion(b)
  const left=a.split('.').map(Number),right=b.split('.').map(Number)
  for(let i=0;i<3;i++)if(left[i]!==right[i])return left[i]>right[i]?1:-1
  return 0
}

export function parseVersions(text:string):RelayVersions{
  if(typeof text!=='string')throw invalid()
  checkSize(text.length)
  // 全部合法字段都是 ASCII，禁止转义。四个冒号和四个不同自有键共同排除重复键。
  if(/[^ \t\n\r{},:"a-z0-9.-]/.test(text)||text.split(':').length!==5||
     !/"schema"\s*:\s*1\s*[,}]/.test(text))throw invalid()
  let data:unknown
  try{data=JSON.parse(text)}catch{throw invalid()}
  if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==4||
     !['format','schema','web','stable'].every(k=>Object.hasOwn(data,k)))throw invalid()
  const {format,schema,web,stable}=data as Record<string,unknown>
  if(format!=='relay-versions'||schema!==1)throw invalid()
  checkVersion(web)
  checkVersion(stable)
  return Object.freeze({format,schema,web,stable})
}

export function canCheckVersions():boolean{
  const page=globalThis.location
  if(page?.origin!==origin||typeof page.pathname!=='string'||!page.pathname.startsWith(appPath))return false
  const segments=page.pathname.slice(appPath.length).split('/')
  return segments.every((part,i)=>part===''?i===segments.length-1:
    part!=='.'&&part!=='..'&&!/[^a-zA-Z0-9._~-]/.test(part))
}

// 即使底层读取没有主动响应 AbortSignal，也要立即拒绝，忽略迟到结果。
async function run(signal:AbortSignal|undefined,online:boolean,
                   read:(stop:AbortSignal)=>Promise<RelayVersions>):Promise<RelayVersions>{
  if(signal?.aborted)throw cancelled()
  const controller=new AbortController()
  let interrupt!:(reason:DOMException)=>void
  const stopped=new Promise<never>((_,reject)=>{
    interrupt=reason=>{controller.abort(reason);reject(reason)}
  })
  const abort=()=>interrupt(cancelled())
  signal?.addEventListener('abort',abort,{once:true})
  const timer=online?setTimeout(()=>interrupt(new DOMException('版本检查超时。','TimeoutError')),
    versionLimits.timeoutMs):undefined
  try{
    const result=await Promise.race([read(controller.signal),stopped])
    controller.signal.throwIfAborted()
    return result
  }catch(error){
    if(controller.signal.aborted)throw controller.signal.reason
    if(error instanceof VersionError)throw error
    throw new Error(online?'无法获取版本清单，请稍后重试。':'无法读取版本文件，请重新选择。')
  }finally{
    clearTimeout(timer)
    signal?.removeEventListener('abort',abort)
  }
}

// 不依赖 Content-Length。对已解压的数据逐块计数，既不分配无界缓冲区，也不执行内容。
async function readBody(body:ReadableStream<Uint8Array>,stop:AbortSignal,expected?:number){
  const reader=body.getReader()
  const bytes=new Uint8Array(versionLimits.bytes)
  let count=0,complete=false
  const cancel=()=>{void reader.cancel().catch(()=>{})}
  stop.addEventListener('abort',cancel,{once:true})
  try{
    while(true){
      stop.throwIfAborted()
      const {value,done}=await reader.read()
      stop.throwIfAborted()
      if(done){complete=true;break}
      if(!value?.byteLength)throw invalid()
      checkSize(count+value.byteLength)
      bytes.set(value,count)
      count+=value.byteLength
    }
  }finally{
    stop.removeEventListener('abort',cancel)
    if(!complete&&!stop.aborted)cancel()
    reader.releaseLock()
  }
  checkSize(count)
  if(expected!==undefined&&count!==expected)throw invalid()
  let text:string
  // 保留开头的 BOM 以便和其他白名单之外的特殊字符一同拒绝。
  try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes.subarray(0,count))}
  catch{throw new VersionError('版本清单必须采用有效的 UTF-8 编码。')}
  return parseVersions(text)
}

export function readVersionsFile(file:File,signal?:AbortSignal):Promise<RelayVersions>{
  return run(signal,false,async stop=>{
    checkSize(file.size)
    return readBody(file.stream(),stop,file.size)
  })
}

export function checkVersionsOnline(signal?:AbortSignal,fetcher?:typeof fetch):Promise<RelayVersions>{
  return run(signal,true,async stop=>{
    if(!canCheckVersions())throw new VersionError('仅 Relay 官网的网页工作台可在线检查版本。')
    const response=await (fetcher??globalThis.fetch)(manifest,{
      method:'GET',mode:'same-origin',credentials:'omit',redirect:'error',cache:'no-store',
      referrer:'',referrerPolicy:'no-referrer',signal:stop
    })
    const body=response.body
    try{
      stop.throwIfAborted()
      if(response.status!==200||response.redirected||(response.url&&response.url!==manifest)||
         (response.type!=='basic'&&response.type!=='default')||!body)
        throw new VersionError('无法获取站点版本清单。')
      const declared=response.headers.get('content-length')
      if(declared!==null){
        if(!/^[0-9]+$/.test(declared))throw invalid()
        checkSize(Number(declared))
      }
    }catch(error){
      if(body)void body.cancel().catch(()=>{})
      throw error
    }
    return readBody(body,stop)
  })
}
