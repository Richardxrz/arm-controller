import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {AlertTriangle,Scan,LoaderCircle} from 'lucide-react'
import {IconBtn} from '../ui.tsx'
import type {Attachment} from '../tool.ts'
import {builtin,componentModel,parseEntry,type Entry} from './catalog.ts'
import {preview,describe} from './preview.ts'
import type {LibraryModel} from './types.ts'
import {phaseLabels,type StepPhase,type StepProgress} from './stepCache.ts'

export const presets=[
  {id:'builtin',name:'六轴机械臂',format:'URDF'},
  {id:'assembly',name:'已挂载 5.0',format:'URDF'},
  {id:'payload',name:'发射机构 5.0',format:'STEP'},
] as const
type Source=typeof presets[number]|Entry
type View={model:LibraryModel;info:ReturnType<typeof describe>;shared:boolean}

async function prepare(item:Source,current:{id:string;model:LibraryModel},tool:Attachment,signal:AbortSignal,progress:StepProgress){
  // A selected model already has a renderer. Clone just its transform tree and
  // borrow immutable mesh data. Never reparent the live object or reset joints.
  const shared=item.id===current.id
  const model=shared?{...current.model,root:current.model.root.clone(true)}:
    'files' in item?(await parseEntry(item.files,signal,progress)).model:
    item.id==='payload'?componentModel():builtin(item.id==='assembly'?tool:undefined)
  signal.throwIfAborted()
  return {model,info:describe(model),shared}
}
export function ModelLook({item,current,tool}:{item:Source;current:{id:string;model:LibraryModel};tool:Attachment}){
  const [view,display]=useState<View|null>(null)
  const [error,fail]=useState('')
  const [phase,progress]=useState<StepPhase|null>(null)
  useEffect(()=>{
    const controller=new AbortController()
    const {signal}=controller
    display(null);fail('');progress(null)
    prepare(item,current,tool,signal,progress).then(model=>{
      if(!signal.aborted)display(model)
    }).catch(err=>{
      if(!signal.aborted)fail(err instanceof Error?err.message:'无法预览此文件')
    })
    return ()=>controller.abort()
  },[item,current,tool])
  if(error)return <div className="ql-loading" role="alert"><AlertTriangle size={21}/>{error}</div>
  if(!view&&phase)return <div className="ql-loading lib-quick-progress" role="status">
    <span>{phaseLabels[phase-1]} · {phase} / {phaseLabels.length}</span>
    <progress aria-label="STEP 快速查看阶段" max={phaseLabels.length} value={phase}/>
    <span>关闭快速查看即可取消</span>
  </div>
  if(!view)return <div className="ql-loading" role="status"><LoaderCircle size={23}/>正在解析 {item.format}…</div>
  return <ModelView view={view}/>
}
function ModelView({view:{model,info,shared}}:{view:View}){
  const holder=useRef<HTMLDivElement>(null)
  const api=useRef<ReturnType<typeof preview>>(null)
  const [fallback,setFallback]=useState(false)
  useLayoutEffect(()=>{
    try{api.current=preview(holder.current!,model,info,shared)}
    catch{api.current=null}
    setFallback(!api.current)
    return ()=>{api.current?.dispose();api.current=null}
  },[model,info,shared])
  const dims=info.size.toArray().map(v=>v.toLocaleString('zh-CN',{maximumFractionDigits:2,useGrouping:false})).join(' × ')
  return <div className="ql-model">
    <div className="ql-stage" ref={holder} onDoubleClick={()=>api.current?.fit()}/>
    {fallback?<p className="ql-loading">当前环境不支持 3D 预览，可查看模型信息。</p>:
      <IconBtn label="适配预览视图" icon={Scan} onClick={()=>api.current?.fit()}/>}
    <div className="ql-model-notes">
      {model.warnings.length>0&&<p title={model.warnings.join(' · ')}><AlertTriangle size={13}/>{model.warnings[0]}</p>}
      <div className="ql-facts"><strong>{dims} mm</strong>
        <span>{model.parts} 个零件</span><span>{info.triangles.toLocaleString('zh-CN')} 个三角面</span>
      </div>
    </div>
  </div>
}
