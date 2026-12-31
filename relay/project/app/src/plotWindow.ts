import {findFrame,type Frame} from './signal.ts'
import type {LoadStudy,LoadRow} from './loads.ts'

type Series=Pick<LoadStudy,'series'>
type Cached={study:Series;source:Frame[];whole:boolean;last:Frame;rows:LoadRow[]}

// 每张画布只保留当前数据。录制片段和冻结曲线不可变，实时数组仅追加或裁掉旧帧。
export class PlotWindow {
  private cached?:Cached
  clear(){this.cached=undefined}
  read(study:Series,source:Frame[],whole:boolean):LoadRow[]{
    const last=source.at(-1)
    if(!last){this.clear();return []}
    const cache=this.cached
    const prior=cache?.study===study&&cache.source===source&&cache.whole===whole?cache:undefined
    if(prior?.last===last)return prior.rows
    const start=whole?0:findFrame(source,Math.max(0,last.t-31))
    if(prior&&!whole){
      const index=findFrame(source,prior.last.t)
      const keep=index-start+1
      if(keep>0&&keep<=prior.rows.length&&source[index]===prior.last){
        // 与 LoadStudy.calculate 相同的 64 帧前置历史。只将新增结果追加到曲线。
        const from=Math.max(start,index+1-64)
        const tail=study.series(source.slice(from))
        if(keep<prior.rows.length)prior.rows.splice(0,prior.rows.length-keep)
        for(let i=index+1-from;i<tail.length;i++)prior.rows.push(tail[i])
        prior.last=last
        return prior.rows
      }
    }
    const rows=study.series(whole?source:source.slice(start))
    this.cached={study,source,whole,last,rows}
    return rows
  }
}

const browserFrames={
  request:(run:FrameRequestCallback)=>requestAnimationFrame(run),
  cancel:(job:number)=>cancelAnimationFrame(job)
}

// 只在内容变化时请求画面。离开页面后，迟到的可见性通知也不能重新订阅。
export function plotRefresh(subscribe:(wake:()=>void)=>()=>void,draw:FrameRequestCallback,
    frames=browserFrames){
  let visible=false,disposed=false,previous=-Infinity
  let job:number|undefined,unsubscribe:(()=>void)|undefined
  function schedule(){
    if(visible&&job===undefined)job=frames.request(tick)
  }
  function tick(now:number){
    job=undefined
    if(!visible)return
    if(now-previous<31.8){schedule();return}
    previous=now
    draw(now)
  }
  function update(shown:boolean,follow:boolean){
    visible=shown&&!disposed
    if(visible&&follow)unsubscribe??=subscribe(schedule)
    else if(unsubscribe){unsubscribe();unsubscribe=undefined}
    if(visible)schedule()
    else if(job!==undefined){frames.cancel(job);job=undefined}
  }
  return {update,dispose:()=>{disposed=true;update(false,false)}}
}
