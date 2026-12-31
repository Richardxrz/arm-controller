import {useState} from 'react'
import {ChevronLeft,ChevronRight,Plus,X} from 'lucide-react'
import {IconBtn} from '../ui.tsx'
import type {PairEditor,Slot} from './handoff.ts'
import {quantities,reasonNames} from './selection.ts'
import {addEvent,fieldNames,fmt,label,numeric,reasons,upper,type Peer,type TimeView} from './review.ts'
import type {Policy} from './clock.ts'

export type Change=(perform:(editor:PairEditor)=>void,success?:string)=>boolean
type Props={view:TimeView;editor:PairEditor;change:Change}

function EventPicker({slot,view,line,choose}:{slot:Slot;view:TimeView;line:string;choose:(line:string)=>void}){
  const source=view.sources.find(s=>s.slot===slot)!
  const p=/^\d+$/.test(line)?view.atLine(slot,Number(line)):null
  const move=(index:number)=>choose(String(view.sample(slot,index).line))
  return <div className="co-event" data-source={slot}>
    <label><strong className="co-letter">{slot}</strong>{quantities[source.quantity]} · 原行号
      <input aria-label={slot+' 事件行号'} data-cmd={'coop-event-'+slot} inputMode="numeric" value={line}
        onChange={e=>choose(e.target.value)} maxLength={12} placeholder="原行号" autoComplete="off"/>
    </label>
    <div><IconBtn label={slot+' 上一行'} disabled={!p||!p.index} icon={ChevronLeft} onClick={()=>p&&move(p.index-1)}/>
      <input type="range" min={0} max={source.count-1} value={p?.index??0} disabled={source.count===1}
        aria-label={slot+' 查找原始读数'} onChange={e=>move(Number(e.target.value))}/>
      <IconBtn label={slot+' 下一行'} icon={ChevronRight} disabled={!p||p.index===source.count-1} onClick={()=>p&&move(p.index+1)}/>
    </div>
    <span>{p?'第 '+(p.segment+1)+' 段 · '+fmt(p.localMs)+' ms · '+fmt(p.value,4)+' '+source.unit:'请输入存在的行号'}
      {p?.reasons.length?' · '+p.reasons.map(x=>reasonNames[x]).join('、'):''}</span>
    {source.segments>1&&p&&<div className="co-edges">
      <button disabled={!p.segment} onClick={()=>move(view.span(slot,p.segment-1)!.firstIndex)}>上一段</button>
      <button disabled={p.segment+1===source.segments} onClick={()=>move(view.span(slot,p.segment+1)!.firstIndex)}>下一段</button>
    </div>}
  </div>
}

function SegmentEditor({slot,view,editor,change,show}:{slot:Peer;show:(index:number)=>void}&Props){
  const lane=editor.current.plan.lanes.find(s=>s.slot===slot)!
  const reports=view.reports.find(s=>s.slot===slot)!.groups
  const matched=view.confidence(slot,view.initial.reference.line)!
  const [selected,select]=useState<number|null>(()=>matched.group??(lane.groups.length?0:null))
  const index=selected===null?lane.groups.length:Math.min(selected,lane.groups.length-1)
  const group=lane.groups[index],report=reports[index],fit=report?.fit
  const [left,A]=useState(String(view.initial.reference.line))
  const [right,B]=useState(String(view.sample(slot,0).line))
  const [uncertainty,U]=useState('')
  const [role,setRole]=useState<'anchors'|'checks'>('anchors')
  const add=()=>change(e=>{
    const pair={referenceLine:numeric(left,true,true),localLine:numeric(right,true,true),uncertaintyMs:numeric(uncertainty)}
    const next=addEvent(lane.groups,index<0?0:index,role,pair)
    e.replace(slot,next)
    select(next.findIndex(g=>g[role].includes(pair)))
  },role==='anchors'&&group?.checks.length?'已更新锚点。请重新选取独立复核事件。':'已记录这对共同事件。')
  const newGroup=()=>{select(null);setRole('anchors')}
  return <div className="co-columns">
    <section className="co-card">
      <div className="co-subhead">
        <h3>标记共同事件</h3>
        <button className="link-action" onClick={newGroup} data-cmd="coop-new-group"><Plus size={14}/>新组</button>
      </div>
      <label className="co-option">对时组
        <select aria-label="选择对时组" value={group?String(index):''} onChange={e=>{
          if(!e.target.value)newGroup()
          else{select(Number(e.target.value));setRole('anchors')}
        }}>
          {reports.map((r,i)=><option key={i} value={String(i)}>第 {i+1} 组 · A 行 {r.firstLine}–{r.lastLine} · {label[r.status]}</option>)}
          <option value="">新建一组</option>
        </select>
      </label>
      <p className="co-note">两边各自查找同一事件。每个连续段先配两对锚点，再用中间未参与拟合的事件复核。</p>
      <EventPicker view={view} slot="A" line={left} choose={A}/>
      <EventPicker view={view} slot={slot} line={right} choose={B}/>
      <div className="co-compose">
        <label>用途<select aria-label="事件用途" data-cmd="coop-role" value={role} onChange={e=>setRole(e.target.value as typeof role)}>
          <option value="anchors">对时锚点</option><option value="checks">独立复核</option></select></label>
        <label>合成时间误差上界 · ms<input aria-label="合成时间误差上界" data-cmd="coop-uncertainty" inputMode="decimal"
          value={uncertainty} onChange={e=>U(e.target.value)} placeholder="根据记录填写" maxLength={28}/></label>
      </div>
      <div className="co-actions">
        <button className="mac-primary" data-cmd="coop-add-event" onClick={add}><Plus size={15}/>添加{role==='anchors'?'锚点':'复核'}</button>
        <button className="mac-plain" onClick={()=>A(String(view.initial.reference.line))}>取 A 游标行</button>
      </div>
      <p className="co-note">误差包括两边的取样和标记误差，换算到 A 的毫秒。增删锚点会清除组内复核，可撤销。</p>
    </section>
    <section className="co-card">
      <div className="co-subhead"><h3>{slot} 对 A 的复核</h3><span data-check={report?.status??'empty'}>{report?label[report.status]:'等待标记'}</span></div>
      {!group?<p className="co-note">请手动指定首对事件。记录的行号、时间和数值接近，都不能单独证明它们在同一时刻发生。</p>:<>
        <p className="co-note">{report.message}</p>
        {fit&&<>
          <dl className="co-stats">
            <div><dt>估计漂移</dt><dd>{fmt(fit.driftPpm)} ppm</dd></div>
            <div><dt>首锚点时差</dt><dd>{fmt(fit.offsetAtFirstMs)} ms</dd></div>
            <div><dt>最大绝对残差</dt><dd>{upper(fit.maxResidualMs)} ms</dd></div>
            <div><dt>均方根残差</dt><dd>{fmt(fit.rmsMs,5)} ms</dd></div>
          </dl>
          {!!fit.failures.length&&<p className="co-caution" data-cmd="coop-issues">{fit.failures.map(x=>reasons[x]??x).join('、')}</p>}
          {!fit.redundant&&<p className="co-note">仅两对锚点可确定直线，残差不能独自证明准确性。</p>}
          <details className="co-help"><summary>查看计算依据</summary>
            <p>A 预测时间 = {fmt(fit.slope,9)} × {slot} 的相对时间 + ({fmt(fit.interceptMs,6)}) ms。</p>
            <p>漂移范围为 {fmt(fit.driftRangePpm[0])} 到 {fmt(fit.driftRangePpm[1])} ppm。仅在本组锚点覆盖的区间内配对。</p>
            <p>时差上界 = |A 时间 − 预测时间| + 时钟误差界。复核事件的允许误差还包含标记误差。</p>
          </details>
        </>}
        <div className="co-marks" role="group" aria-label={slot+' 的共同事件'}>
          <div><span>用途</span><span>A / {slot} 行</span><span>误差界</span><span>残差</span><span/></div>
          {(['anchors','checks'] as const).map(key=>group[key].map((pair,k)=>{
            const residual=key==='anchors'?fit?.anchors[k]?.residualMs:fit?.holdouts[k]?.residualMs
            const check=key==='checks'?fit?.holdouts[k]:undefined
            const kind=key==='anchors'?'锚点':'复核'
            return <div key={key+'-'+k} data-valid={check?.ok} title={check?'复核允许误差 '+upper(check.limitMs)+' ms':kind}>
              <span>{kind}{check&&!check.ok?' ×':''}</span>
              <button type="button" className="link-action" aria-label={'查看 A 行 '+pair.referenceLine} onClick={()=>show(view.atLine('A',pair.referenceLine)!.index)}>{pair.referenceLine} / {pair.localLine}</button>
              <span>{upper(pair.uncertaintyMs)}</span>
              <span>{residual===undefined?'—':fmt(residual,4)}</span>
              <IconBtn label={'删除'+kind+' '+(k+1)} size={14} icon={X}
                onClick={()=>change(e=>{e.remove(slot,index,key,k);if(key==='anchors'&&group.anchors.length===1)newGroup()},'已移除，可撤销。')}/>
            </div>
          }))}
        </div>
        <p className="co-note">误差和残差单位为 ms，点行号返回回放。每组最多各 32 对。</p>
        <form key={index+'-'+group.maxSeparationMs} className="co-limit" onSubmit={e=>{
          e.preventDefault()
          const text=String(new FormData(e.currentTarget).get('limit')).trim()
          change(ed=>ed.setBudget(slot,index,text?numeric(text):null),'已更新本组时差预算。')
        }}>
          <label>本组对 A 的时差预算 · ms
            <input aria-label="本组时差预算" name="limit" inputMode="decimal" maxLength={28}
              placeholder={'继承 '+editor.current.plan.policy.maxSeparationMs} defaultValue={group.maxSeparationMs??''}/>
          </label>
          <button type="submit" className="mac-plain">应用</button>
        </form>
        <p className="co-note">留空继承统一预算。全组两两比较仍用统一预算。</p>
      </>}
    </section>
  </div>
}

export function AlignmentEditor(props:Props&{peer:Peer;choose:(s:Peer)=>void;show:(i:number)=>void}){
  const {view,peer,choose}=props
  return <>
    <div className="co-selection" role="group" aria-label="对照来源">
      {view.sources.slice(1).map(s=><button key={s.slot} aria-pressed={peer===s.slot} data-source={s.slot}
        onClick={()=>choose(s.slot as Peer)}>
        <strong className="co-letter">{s.slot}</strong>{quantities[s.quantity]}<span>{s.segments} 段</span>
      </button>)}
    </div>
    <SegmentEditor key={peer} slot={peer} {...props}/>
  </>
}

export function LimitsEditor({view,editor,change}:Props){
  const policy=editor.current.plan.policy
  return <div className="co-columns">
    <section className="co-card">
      <h3>统一判断条件</h3>
      <p className="co-note">以下初值用于合成示例。换用实际记录时，请按时钟和采样精度核实，放宽预算不会改善原始数据。</p>
      <form className="co-settings" key={JSON.stringify(policy)} onSubmit={e=>{
        e.preventDefault()
        const values=new FormData(e.currentTarget)
        change(ed=>{
          const next={...policy}
          for(const key of Object.keys(fieldNames) as (keyof Policy)[])
            next[key]=numeric(String(values.get(key)),key==='minSpanMs'||key==='maxDriftPpm')
          ed.setPolicy(next)
        },'已重新核对所有来源。')
      }}>
        {(Object.keys(fieldNames) as (keyof Policy)[]).map(key=>
          <label key={key}>{fieldNames[key]}<input name={key} inputMode="decimal" defaultValue={policy[key]} maxLength={28} autoComplete="off"/></label>)}
        <button className="mac-primary" data-cmd="coop-apply-policy" type="submit">应用并核对</button>
      </form>
      <p className="co-note">漂移描述两边的计时速率差。残差是标记时刻与直线预测的差。时钟变化假设来自记录条件，程序无法自行证实。</p>
    </section>
    <section className="co-card">
      <h3>各来源的连续记录</h3>
      <p className="co-note">相邻记录超过设定间隔、时钟倒退、时刻重复或序号断开时，开始新段。已标记的事件不能跨段。</p>
      {view.sources.map(s=><form key={s.slot+'-'+s.maxGapMs} className="co-gap-row" data-source={s.slot} onSubmit={e=>{
        e.preventDefault()
        const value=String(new FormData(e.currentTarget).get('gap'))
        change(ed=>ed.setGap(s.slot,numeric(value,true)),'已更新 '+s.slot+' 的分段。')
      }}>
        <div><strong className="co-letter">{s.slot}</strong><b>{s.count.toLocaleString('zh-CN')} 条 · {s.segments} 段</b>
          <span>{Object.entries(s.reasons).filter(([,n])=>n>0).map(([k,n])=>reasonNames[k as keyof typeof reasonNames]+' '+n).join('、')||'未检出中断'}</span>
        </div>
        <label>最大间隔 · ms<input aria-label={s.slot+' 最大间隔'} name="gap" defaultValue={s.maxGapMs} maxLength={28} inputMode="decimal"/></label>
        <button className="mac-plain" type="submit">更新</button>
      </form>)}
    </section>
  </div>
}
