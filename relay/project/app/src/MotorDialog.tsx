import {useState,useRef,useLayoutEffect} from 'react'
import {Cog,X,LocateFixed} from 'lucide-react'
import {IconBtn,Switch} from './ui.tsx'
import {bracket,catalogue,im6014,mounts,properties,type Drive} from './motors.ts'
import {bus,useStateBus} from './engine.ts'
import {joints} from './signal.ts'

function Drawing({m}:{m?:Drive}){
  const s=m?catalogue[m.sku]:im6014,r=36,w=s.depth/s.mm*r*2
  return <svg viewBox="0 0 249 126" className="drive-draft" aria-hidden="true">
    <g transform="translate(52 51)">
      {[36,32,24,15,7].map(a=><circle key={a} r={a}/>)}
      {[0,1,2,3,4,5,6,7].map(a=><circle key={a} r={2.3} cy="-28.2" transform={'rotate('+a*45+')'}/>)}
      <path d="M-45 0H45M0-45V45" strokeDasharray="9 3 1 3" opacity=".64"/>
      <path d="M-36 9V54M36 9V54M-36 49H36M-39 52l6-6M33 52l6-6" opacity=".72"/>
      <text x="0" y="66">Ø{s.mm}</text>
    </g>
    <g transform={'translate('+(181-w/2)+' 51)'}>
      <path d={`M0 -32l3 -4H${w-10}l3 3V33l-3 3H3l-3 -4Z M${w-7} -21H${w-2}V-12H${w}V12H${w-2}V21H${w-7}`}/>
      <path d={`M6 -36V36 M8 -36V36 M${w-15} -36V36 M${w-12} -36V36 M${w-2} -12V12`}/>
      <path d={`M-11 0H${w+11}`} strokeDasharray="9 3 1 3" opacity=".64"/>
      <path d={`M0 37V54M${w} 16V54M0 49H${w}M-3 52l6-6M${w-3} 52l6-6`} opacity=".72"/>
      <text x={w/2} y="66">{s.depth} mm</text>
    </g>
  </svg>
}
function Spec({m}:{m:Drive}){
  const s=catalogue[m.sku],p=properties(m)
  const fields=[
    ['参考质量',s.g+' g'],['减速比',s.ratio+'∶1'],
    ['额定 / 峰值转矩',s.rated+' / '+s.peak+' N·m'],
    ['额定 / 空载转速',s.rpm+' / '+s.free+' rpm'],
    ['轴向惯量估算',(1e4*p.axial).toFixed(3)+' × 10⁻⁴ kg·m²'],
    [m.joint===4?'距 J3 轴心':'中心偏移',m.joint===4?'沿梁 '+bracket.station+' mm':m.axis+' '+(m.offset>0?'+':'')+m.offset+' mm']
  ]
  return <>
    <div className="drive-overview">
      <div><strong>{s.model}</strong><p>达妙 · 24 V 参考</p>
      <p className="drive-size">Ø{s.mm} × {s.depth} mm</p><p>说明书 V1.0<br/>{s.edition} · 第 8 页</p></div>
      <Drawing m={m}/>
    </div>
    <dl className="drive-data">{fields.map(([title,v])=><div key={title}><dt>{title}</dt><dd>{v}</dd></div>)}</dl>
    <p className="drive-note">{m.note}</p>
    <p>实物后缀与安装偏移待核。惯量按整机均匀圆柱估算，仅用于离线预览，不作为转子惯量、加工尺寸或控制限值。</p>
  </>
}

export function MotorDialog({initial,close,locate}:{initial:number;close:()=>void;locate:(joint:number)=>void}){
  const ref=useRef<HTMLDialogElement>(null)
  const [id,choose]=useState(initial>=0?initial:0)
  const m=mounts.find(m=>m.joint===id)
  const all=mounts.reduce<number>((value,current)=>value|(1<<current.joint),0)
  const {hiddenMotors:mask}=useStateBus()
  useLayoutEffect(()=>{
    const el=ref.current!
    el.showModal()
    return ()=>el.close()
  },[])
  return <dialog className="modal drives" ref={ref} aria-labelledby="drives-title"
    onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===ref.current)close()}}>
    <div className="modal-in">
      <header><h2 id="drives-title"><Cog size={19}/>电机模型</h2><IconBtn label="关闭" icon={X} onClick={close}/></header>
      <div className="drive-list" role="group" aria-label="选择关节">{joints.map((name,i)=>
        <button aria-pressed={i===id} key={name} onClick={()=>choose(i)} title={name}>J{i}<span>{mounts.find(k=>k.joint===i)?.sku??'IM6014'}</span></button>
      )}</div>
      <div className="drive-name"><strong>J{id}　{joints[id]}</strong>
        {m&&<div>显示外形<Switch checked={!(mask&(1<<id))} label="显示包络" change={()=>bus.setHiddenMotors(mask^(1<<id))}/></div>}
      </div>
      {m?<Spec m={m}/>:<>
        <div className="drive-overview">
          <div><strong>宇树 IM6014</strong><p>{im6014.model}</p>
            <p className="drive-size">Ø{im6014.mm} × {im6014.depth} mm</p><p>原有肘部组件<br/>整机 {im6014.g} g</p>
          </div><Drawing/>
        </div>
        <dl className="drive-data">
          <div><dt>输入电压</dt><dd>24–75 V</dd></div><div><dt>速比（输出∶电机）</dt><dd>3∶38</dd></div>
          <div><dt>同向 / 反向峰值</dt><dd>31.7 / 34.4 N·m</dd></div>
          <div><dt>60 V 空载转速</dt><dd>54.2 rad/s</dd></div>
          <div><dt>最大线电流</dt><dd>40 A</dd></div>
          <div><dt>持续额定扭矩</dt><dd>{bus.loadStudy.settings.imRated?bus.loadStudy.settings.imRated+' N·m（自填）':'待标定'}</dd></div>
        </dl>
        <details className="im-extra"><summary>查看惯量、编码器和电气规格</summary>
          <dl className="drive-data">
            <div><dt>转子惯量 · kg·m²</dt><dd>{im6014.rotor}</dd></div>
            <div><dt>输出惯量 · kg·m²</dt><dd>{im6014.output}</dd></div>
            <div><dt>总线</dt><dd>RS485 · 8N1</dd></div>
            <div><dt>波特率</dt><dd>6 / 4 Mbps</dd></div>
            <div><dt>最高轮询频率</dt><dd>10 000 Hz</dd></div>
            <div><dt>双绝对编码器</dt><dd>15 bit</dd></div>
            <div><dt>过压 / 欠压</dt><dd>85 / 16 V</dd></div>
            <div><dt>最低工作温度</dt><dd>−20 °C</dd></div>
            <div><dt>绕组 / 驱动过温</dt><dd>130 / 90 °C</dd></div>
          </dl>
          <p>惯量和保护阈值来自开发指南截图。转子折算与输出惯量不一致，仅选用一项。</p>
        </details>
        <p className="drive-note">J2 沿用原模型，整机质量只计一次，定子随 J1 运动。速比折算约 12.67∶1。</p>
        <p>峰值方向按扭矩与转速的相对方向区分。来源为宇树 IM6014 参数页，链接见《电机负载说明》。外形仅作示意。</p>
      </>}
      <div className="drive-actions">
        <button className="secondary" onClick={()=>bus.setHiddenMotors(mask===all?0:all)}>{mask===all?'显示全部电机':'仅看原模型'}</button>
        <button className="primary" onClick={()=>locate(id)}><LocateFixed size={15}/>标记 J{id}</button>
      </div>
    </div>
  </dialog>
}
