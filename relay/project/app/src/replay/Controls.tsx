import {Pause,Play,Repeat2,StepBack,StepForward} from 'lucide-react'
import {IconBtn,Picker} from '../ui.tsx'
import type {Replay} from './useReplay.ts'

export function PlaybackButtons({r}:{r:Replay}){
  const label=r.playing?'暂停回放':r.partial?'播放选段':'播放片段'
  const Icon=r.playing?Pause:Play
  return <div className="rp-buttons">
    <IconBtn label="上一帧" title="上一帧 · ←" size={16} disabled={r.index===0} icon={StepBack} onClick={()=>r.jump(r.index-1)}/>
    <button className="play" aria-label={label} title={label} onClick={r.toggle}><Icon size={15} fill="currentColor"/></button>
    <IconBtn label="下一帧" title="下一帧 · →" size={16} disabled={r.index===r.full.b} icon={StepForward} onClick={()=>r.jump(r.index+1)}/>
  </div>
}

export function PlaybackOptions({r}:{r:Replay}){
  return <div className="rp-options">
    <IconBtn label="循环回放" title={r.loop?'关闭循环':r.partial?'循环播放选段':'循环播放整段'}
      icon={Repeat2} size={16} active={r.loop} onClick={()=>r.repeat(!r.loop)}/>
    <Picker label="回放速度" value={String(r.speed)} values={['0.25','0.5','1','1.5','2'].map(s=>[s,s+' ×'])}
      change={s=>r.setSpeed(Number(s))}/>
  </div>
}
