import {ScanLine} from 'lucide-react'
import {PlaybackButtons,PlaybackOptions} from './Controls.tsx'
import {stamp,seconds} from './analysis.ts'
import {Review} from './Review.tsx'
import type {Replay} from './useReplay.ts'
import './replay.css'

type Props={r:Replay;name:string;focus:number;select:(i:number)=>void}

export function ReplayTransport({r,name,focus,select}:Props){
  const label=stamp(r.frames[r.index].t)
  const progress=r.seek/r.end*100
  return <>
    <div className="transport panel rp-transport" data-capture-keys="" onKeyDown={r.keys}>
      <PlaybackButtons r={r}/>
      <div className="rp-time" title={'第 '+(r.index+1)+' 帧 · '+seconds(r.frames[r.index].t)}>
        {label}<small> / {stamp(r.end)}</small>
      </div>
      <span className="transport-indicator">{r.playing?'播放中':r.index===0?'首帧':r.index===r.full.b?'末帧':'第 '+(r.index+1)+' 帧'}</span>
      <div className="rp-seek">
        <div>
          <i style={{width:progress+'%'}}/>
          {r.partial&&<b style={{left:r.start/r.end*100+'%',width:(r.stop-r.start)/r.end*100+'%'}}/>}
          <em style={{left:progress+'%'}}/>
        </div>
        <input aria-label="回放进度" aria-valuetext={'第 '+(r.index+1)+' 帧，'+label} type="range"
          min={0} max={r.end} step="any" value={r.seek} onChange={e=>r.seekTo(+e.target.value)}/>
      </div>
      <PlaybackOptions r={r}/>
      <button className="rp-entry" aria-label="区间复核" aria-haspopup="dialog" aria-expanded={r.review}
        data-selected={r.partial} title={r.partial?'复核选段 '+stamp(r.start)+' – '+stamp(r.stop):'区间复核 · 设置 A 和 B'}
        onClick={()=>r.inspect(true)}>
        <ScanLine size={16}/><strong>{r.partial?'已选 '+(r.range.b-r.range.a+1)+' 帧':'区间复核'}</strong>
      </button>
    </div>
    {r.review&&<Review r={r} name={name} focus={focus} select={select}/>}
  </>
}
