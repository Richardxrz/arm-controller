import {ExtensionLaunch} from './extensions/ExtensionLaunch.tsx'
import {VideoLaunch} from './media/VideoLaunch.tsx'
import {DiagnosticLaunch} from './io/DiagnosticLaunch.tsx'
import {useEffect, useReducer, useState, useSyncExternalStore} from 'react'
import {Activity, ChartSpline, ChevronRight, SlidersHorizontal, Workflow} from 'lucide-react'
import {bus} from './engine.ts'
import {joints, palette, type Device} from './signal.ts'
import {PanelTitle, tint} from './ui.tsx'
import {deviceSnapshot} from './telemetry.ts'
import {deferred} from './mac/Deferred.tsx'
import {sourceShelf} from './io/sourceShelf.ts'
import './deviceDiagnostics.css'

const Center=deferred<{device:Device;inputs?:()=>void;close:()=>void}>('来源与历史',
  ()=>import('./io/SourceCenter.tsx').then(m=>m.SourceCenter))
type Snapshot = ReturnType<typeof deviceSnapshot>
const displayIntervalMs = 100
const statusNames = {
  disabled: '已停用', waiting: '等待采样', empty: '暂无读数',
  partial: '部分缺失', zero: '读数为零', sampled: '已采样'
}
const format = (n: number | null) => n === null ? '—' : (Math.abs(n) < .05 ? 0 : n).toFixed(1)

function SessionSummary({session,open}: {session: Snapshot['session'];open:()=>void}) {
  const list=useSyncExternalStore(sourceShelf.subscribe,sourceShelf.read)
  return <section className="panel telemetry-session" aria-label="整体数据流">
    <h2><Activity size={16}/>整体数据流</h2>
    <dl>
      <div><dt>页面收样</dt><dd>{session.rate === null ? '—' : session.rate + ' Hz'}</dd></div>
      <div><dt>本次累计</dt><dd>{session.samples.toLocaleString('zh-CN')} 帧</dd></div>
      <div><dt>时间戳跳过</dt><dd>{session.missing} 帧</dd></div>
      <div><dt>重复或倒序</dt><dd>{session.repeat} 帧</dd></div>
    </dl>
    <ExtensionLaunch className="secondary"/>
    <VideoLaunch className="secondary"/>
    <DiagnosticLaunch className="secondary"/>
    <button type="button" className="secondary source-launch" onClick={open} aria-label="来源与历史">
      <ChartSpline size={16}/>来源与历史{list.length>0&&<b>{list.length}</b>}<ChevronRight size={14}/>
    </button>
  </section>
}

function InputChannels({snapshot}: {snapshot: Snapshot}) {
  const {origin, rows, status} = snapshot
  const note = status === 'disabled' ? '通道读数已隐藏，已配置的映射仍保留。' :
    origin === 'window' ? '显示当前窗口的映射前数值，不保存按键文本。' :
    '显示本地模拟值，尚未应用增益或反向设置。'
  return <article className="panel telemetry-input" aria-label="输入通道">
    <PanelTitle icon={SlidersHorizontal} count={rows.length}
      extra={<span className="telemetry-state" data-status={status} title={'通道读数约每 ' + displayIntervalMs + ' 毫秒刷新一次'}>{statusNames[status]}</span>}>输入通道</PanelTitle>
    <p className="telemetry-note">{note}</p>
    <ul className="telemetry-rows" aria-live="off">
      {rows.map(row => {
        const width = row.value === null ? 0 : Math.min(50, Math.abs(row.value) / 40 * 50)
        return <li key={row.id}>
          <span>{row.name}</span>
          <div className="telemetry-bar" aria-hidden="true" title="左端 −40，中心 0，右端 +40">
            <i style={{width: width + '%', left: (row.value != null && row.value < 0 ? 50 - width : 50) + '%'}}/>
          </div>
          <b aria-label={row.value === null ? '无读数' : undefined}>{format(row.value)}</b>
        </li>
      })}
    </ul>
  </article>
}

function JointLinks({links, map}: {links: Snapshot['links']; map: () => void}) {
  return <article className="panel telemetry-links" aria-label="关联关节">
    <PanelTitle icon={Workflow} count={links.length}
      extra={!!links.length && <span className="telemetry-label">预览角度</span>}>关联关节</PanelTitle>
    {links.length ? <ul className="telemetry-rows" aria-live="off">
      {links.map(({index, channel, state, value, mode, gain, flip}) =>
        <li key={index} style={tint(palette[index])}>
          <b>J{index}</b>
          <div>
            <strong>{joints[index]}</strong>
            <span>{channel} · {mode === 'velocity' ? '速度' : '角度'} ×{flip ? '−' : ''}{gain}</span>
          </div>
          <div className="telemetry-angle">
            <strong>{value === null ? '—' : format(value) + '°'}</strong>
            {state !== 'mapped' && <span>{state === 'manual' ? '手动接管' : state === 'disabled' ? '源已停用' : '等待读数'}</span>}
          </div>
        </li>)}
    </ul> : <div className="telemetry-empty"><Workflow size={28}/><strong>还没有关联关节</strong><span>在输入映射中为关节选择此来源。</span></div>}
    <button className="secondary" onClick={map}>编辑输入映射<ChevronRight size={15}/></button>
  </article>
}

export function DeviceDiagnostics({device, map, inputs}: {device: Device; map: () => void;inputs?:()=>void}) {
  const [history,show]=useState(false)
  const [, refresh] = useReducer((i: number) => i + 1, 0)
  useEffect(() => {
    if(history)return
    // Keep the display independent of the simulator's sample rate.
    let previous = performance.now()
    return bus.liveSubscribe(() => {
      const now = performance.now()
      if (document.hidden || now - previous < displayIntervalMs) return
      previous = now
      refresh()
    })
  }, [history])
  if(history)return <Center device={device} inputs={inputs} close={()=>show(false)}/>
  const snapshot = deviceSnapshot(device, bus)
  return <>
    <div className="device-detail telemetry-grid">
      <InputChannels snapshot={snapshot}/>
      <JointLinks links={snapshot.links} map={map}/>
    </div>
    <SessionSummary session={snapshot.session} open={()=>show(true)}/>
  </>
}
