import {Hz,sensorFrame} from './signal.ts'

export type PreviewPolicy={
  recording:()=>boolean
  paused:()=>void
  resumed:(elapsedMs:number)=>void
}

const browser={
  now:()=>performance.now(),
  hidden:()=>document.hidden,
  repeat:(run:()=>void)=>{
    const timer=window.setInterval(run,20)
    return ()=>window.clearInterval(timer)
  }
}

// 仅网页演示使用这个时钟。隐藏且没有录制时冻结模拟时间，保留真实的到达间隔。
// 录制时和正常前台卡顿沿用原来的两秒上限，让接收诊断按实际时间戳标记中断。
export function previewLoop(ingest:(t:number,raw:number[])=>void,receive:()=>void,
    policy:PreviewPolicy,clock=browser){
  let origin=clock.now(),tick=0
  let pausedAt:number|undefined,stop:(()=>void)|undefined
  function sync(){
    if(clock.hidden()&&!policy.recording()){
      if(pausedAt!==undefined)return
      pausedAt=clock.now()
      stop?.();stop=undefined
      policy.paused()
      return
    }
    if(pausedAt!==undefined){
      const elapsed=clock.now()-pausedAt
      origin+=elapsed
      pausedAt=undefined
      policy.resumed(elapsed)
    }
    stop??=clock.repeat(pump)
  }
  function pump(){
    if(pausedAt!==undefined)return
    const background=clock.hidden()
    if(background&&!policy.recording()){sync();return}
    const now=Math.floor((clock.now()-origin)*Hz/1000)
    if(tick<now-Hz*2)tick=now-Hz*2
    if(tick>=now)return
    while(tick<now){
      const t=++tick/Hz
      ingest(t,sensorFrame(t))
      // 一批样本内可能达到录制上限，余下的后台时长不再产生演示数据。
      if(background&&!policy.recording()){
        origin+=(now-tick)*1000/Hz
        break
      }
    }
    receive()
    if(background)sync()
  }
  sync()
  return sync
}
