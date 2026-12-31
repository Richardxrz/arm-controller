import {original} from '../appearance.ts'
import {TraceBuilder,type Setup} from '../captureContext.ts'
import {presetLayout} from '../layout.ts'
import {initialSetup} from '../loadRig.ts'
import {clipDemo,defaults,initialDevices,type Frame} from '../signal.ts'
import type {Project} from '../project.ts'

// 独立的合成示例。预览、下载示例时不读取当前项目、个人偏好或输入历史。
export function handoff(created=new Date().toISOString()):Project{
  const start=new Date(Date.parse(created)-1200).toISOString()
  const setup:Setup={routes:defaults(),devices:initialDevices(),profile:initialSetup(),evidence:{}}
  const trace=new TraceBuilder(0,setup,start)
  const frames:Frame[]=clipDemo().slice(0,121)
  frames[60].cut=true
  setup.evidence={body:{grade:'estimate',note:'交接示例，采用内置估算值'}}
  trace.mark('manual')
  trace.mark('source')
  trace.append(60,true,()=>setup)
  return {created,devices:setup.devices,routes:setup.routes,look:original(),profile:setup.profile,
    workspace:{layout:presetLayout('input'),viewpoint:null,evidence:setup.evidence},
    clips:[{name:'交接示例 · 第 61 帧中断',date:'合成数据',frames,trace:trace.snapshot()}]}
}
