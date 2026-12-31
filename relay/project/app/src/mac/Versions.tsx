import {useEffect,useRef,useState} from 'react'
import {ArrowUpRight,CheckCircle2,Copy,Download,FileJson,Globe2,Monitor,Package,RefreshCw,X} from 'lucide-react'
import {bus,useStateBus} from '../engine.ts'
import {encodeProject} from '../project.ts'
import {getPlatformInfo,isDesktop,saveProject,type PlatformInfo} from '../bridge.ts'
import {compareVersions,parseVersions,readVersionsFile,type RelayVersions} from '../updates.ts'
import {useVersions,versionChecks} from '../versionService.ts'
import {version} from '../version.ts'
import {Brand,IconBtn} from '../ui.tsx'
import {Sheet} from './Sheet.tsx'
import packaged from '../../relay-versions.json'
import './versions.css'

const bundled=parseVersions(JSON.stringify(packaged))
const home='https://richardxrz.github.io/arm-controller/relay/'
const releases='https://github.com/Richardxrz/arm-controller/releases/latest'
const kind=isDesktop?'Qt 桌面版':location.protocol==='file:'?'离线网页版':'网页版'
const systems={windows:'Windows',macos:'macOS',linux:'Linux',other:'其他系统'}
const arch={x86_64:'x64',arm64:'ARM64',x86:'x86',arm:'ARM',other:'其他架构'}

function downloadBuild(){
  const url=URL.createObjectURL(new Blob([JSON.stringify(bundled)+'\n'],{type:'application/json'}))
  const a=document.createElement('a')
  a.href=url
  a.download='relay-versions.json'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(()=>URL.revokeObjectURL(url),5000)
}

function relation(other:string,reference:string){
  const direction=compareVersions(other,reference)
  return direction===0?'版本相同':direction>0?'版本较新':'版本较早'
}

function Channel({web,number,remote}:{web:boolean;number:string;remote:boolean}){
  const Icon=web?Globe2:Package
  const same=version===number
  const newer=compareVersions(number,version)>0
  const hint=web?
    same?'与当前一致':newer?'有新版网页':'当前版本较新':
    same?'与当前一致':newer?'有更新的正式版':'早于当前版本'
  const url=web?home:releases
  return <div className="versions-channel" data-channel={web?'web':'stable'} data-newer={remote&&newer||undefined}>
    <span className="versions-symbol"><Icon size={17}/></span>
    <div><strong>{web?'网页工作台':'正式下载版'}</strong><small>{hint}</small></div>
    <b>{number}</b>
    {!isDesktop&&<a href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
      aria-label={web?'在新标签打开在线工作台':'在新标签查看正式版发布页'}>
      {web?'打开':'查看'}<ArrowUpRight size={14}/></a>}
  </div>
}

function Platform({info}:{info:PlatformInfo|null|undefined}){
  if(!isDesktop)return null
  if(!info)return <p className="sheet-caption" role="status">
    {info===undefined?'正在读取桌面环境…':'没有收到桌面环境信息，请核对配套程序。'}</p>
  return <>
    <dl className="versions-native">
      <div><dt>运行平台</dt><dd data-platform={info.platform} data-architecture={info.architecture}
        data-serial-port={String(info.serialPort)}>{systems[info.platform]} · {arch[info.architecture]}</dd></div>
      <div><dt>桌面程序</dt><dd data-app-version="">{info.appVersion}</dd></div>
      <div><dt>Qt 运行库</dt><dd data-qt-version="">{info.qtVersion}</dd></div>
      <div><dt>串口模块</dt><dd>{info.serialPort?'已编入':'未编入'}</dd></div>
    </dl>
    {info.appVersion!==version&&<p className="mac-error" role="alert">桌面程序和前端版本不同。请使用同一份打包文件。</p>}
  </>
}

function Backup({target}:{target:string}){
  const {record}=useStateBus()
  const [notice,setNotice]=useState('')
  const [failed,setFailed]=useState(false)
  const backup=()=>{
    if(bus.record)return
    try{
      saveProject(encodeProject(bus.snapshot()))
      setFailed(false)
      setNotice(isDesktop?'请在系统窗口确认保存位置。':'已请求下载，请在浏览器中确认文件已保存。')
    }catch{
      setFailed(true)
      setNotice('无法导出，请到「项目与存档」检查工程。')
    }
  }
  return <div className="versions-backup" data-backup-version={target}>
    <div><strong>切换版本前保留工程</strong><small>当前 {version} · 对照 {target}</small></div>
    <p>保存完整 .relay 文件，包含自定义名称和依据说明。此操作不会安装或切换版本。</p>
    <button type="button" className="mac-plain" data-cmd="backup-project" disabled={!!record} onClick={backup}>
      <Download size={14}/>备份当前工程</button>
    {record?<p role="status">请先停止录制。</p>:notice&&<p role={failed?'alert':'status'} className={failed?'mac-error':''}>{notice}</p>}
  </div>
}

export function Versions({close}:{close:()=>void}){
  const [info,platform]=useState<PlatformInfo|null>()
  const [peer,compare]=useState<RelayVersions>()
  const [error,warn]=useState('')
  const [notice,tell]=useState('')
  const [manual,select]=useState('')
  const [reading,read]=useState(false)
  const picker=useRef<HTMLInputElement>(null)
  const pending=useRef<AbortController|null>(null)
  const fallback=useRef<HTMLTextAreaElement>(null)
  const query=useVersions()
  const data=query.result??bundled
  const target=peer?.web??query.result?.web
  const time=query.checkedAt?new Date(query.checkedAt).toLocaleTimeString('zh-CN',{hour12:false}):''
  useEffect(()=>{
    let live=true
    void getPlatformInfo().then(value=>{if(live)platform(value)})
    return ()=>{
      live=false
      pending.current?.abort()
      versionChecks.cancel()
    }
  },[])
  useEffect(()=>{
    if(manual){fallback.current?.focus();fallback.current?.select()}
  },[manual])
  const copy=async()=>{
    const lines=['Relay '+version+' · '+kind]
    if(info)lines.push(systems[info.platform]+' '+arch[info.architecture]+' · Qt '+info.qtVersion+' · 串口模块'+(info.serialPort?'已编入':'未编入'))
    lines.push((query.result?'官网上次检查':'本版发布时')+' · 网页 '+data.web+' · 正式版 '+data.stable,home,releases)
    const text=lines.join('\n')
    tell('');select('')
    try{
      await navigator.clipboard.writeText(text)
      tell('已复制版本、运行环境和两个官网入口')
    }catch{
      select(text)
      tell('请选择并复制下方的交接信息')
    }
  }
  const inspect=async(file:File)=>{
    pending.current?.abort()
    const controller=new AbortController()
    pending.current=controller
    warn('');compare(undefined);read(true)
    try{
      const parsed=await readVersionsFile(file,controller.signal)
      if(!controller.signal.aborted)compare(parsed)
    }catch(e){
      if(!controller.signal.aborted)warn(e instanceof Error?e.message:'无法读取版本清单。')
    }finally{
      if(pending.current===controller){pending.current=null;read(false)}
    }
  }
  return <Sheet title="版本与更新" panel="versions" kind="versions-sheet" close={close}>
    <header className="sheet-head">
      <div><h2>版本与更新</h2></div>
      <div><IconBtn label="关闭版本与更新" icon={X} onClick={close} data-cmd="close-versions"/></div>
    </header>
    <div className="sheet-scroll versions-body">
      <div className="versions-current">
        <Brand/>
        <span className="versions-edition"><Monitor size={14}/>{kind}</span>
        <strong data-current-version="">{version}</strong>
      </div>
      <Platform info={info}/>
      <div className="versions-source">
        <h3>{query.result?'官网版本':'本版随附信息'}</h3>
        <small>{query.result?'上次成功检查 '+time:query.enabled?'尚未联网核对':'离线可用'}</small>
      </div>
      <div className="versions-list">
        <Channel web number={data.web} remote={!!query.result}/>
        <Channel web={false} number={data.stable} remote={!!query.result}/>
      </div>
      {query.enabled?<div className="versions-check">
        <label><input type="checkbox" checked={query.auto} onChange={e=>{
          const ok=versionChecks.setAuto(e.currentTarget.checked)
          tell(ok?(versionChecks.snapshot().auto?'下次启动时检查一次':'已关闭启动检查'):'浏览器未保存偏好，请手动检查。')
        }}/>启动时检查版本</label>
        <button className="mac-primary" data-cmd="check-versions" onClick={()=>{
          tell('');select('')
          if(query.busy)versionChecks.cancel()
          else void versionChecks.check()
        }}><RefreshCw size={14}/>{query.busy?'取消检查':'检查更新'}</button>
      </div>:null}
      <div role="status" className={query.problem?'mac-error':'sheet-caption'} data-check-state={query.busy?'busy':query.problem?'error':query.result?'ok':'idle'}>
        {query.problem||(query.busy?'正在读取官网版本清单…':query.enabled?
          '只向本站请求版本号，不发送项目或设备数据，也不会自动安装。':
          '当前环境不联网检查。可从网站首页下载版本清单，在这里核对。')}
      </div>
      <div className="versions-share">
        <h3>与队友核对</h3>
        <div className="versions-actions">
          {!isDesktop&&<button className="mac-plain" data-cmd="save-versions" onClick={downloadBuild}><Download size={14}/>导出本版清单</button>}
          <button className="mac-plain" data-cmd="open-versions" onClick={()=>picker.current?.click()}><FileJson size={14}/>比对清单</button>
          <input hidden type="file" ref={picker} aria-label="选择版本清单" accept=".json,application/json" onChange={e=>{
            const file=e.currentTarget.files?.[0];e.currentTarget.value=''
            if(file)void inspect(file)
          }}/>
        </div>
      </div>
      {reading&&<p className="sheet-caption" role="status">正在读取文件…</p>}
      {error&&<p className="mac-error" role="alert">{error}</p>}
      {peer?<div className="versions-peer" data-peer="" role="status">
        <div><CheckCircle2 size={15}/>文件中的网页 {peer.web}，与当前相比{relation(peer.web,version)}。
          <IconBtn label="清除文件比对" icon={X} size={14} onClick={()=>compare(undefined)}/></div>
        <p>文件标注的正式版为 {peer.stable}。文件来源未经验证，不会覆盖上方信息。</p>
      </div>:!error&&<p className="sheet-caption">只比对版本号。不同版本打开同一工程时，建议先保留原文件。</p>}
      {target&&target!==version&&<Backup target={target} key={target}/>}
      {manual&&<textarea aria-label="交接信息" ref={fallback} readOnly value={manual} rows={4}/>}
    </div>
    <footer className="sheet-tools">
      <span className="sheet-caption" role="status">{notice}</span>
      <button className="mac-plain" data-cmd="copy-versions" onClick={()=>void copy()}><Copy size={14}/>复制交接信息</button>
    </footer>
  </Sheet>
}
