import type {Frame} from './signal.ts'

export function adjacent(index:number,step:number,count:number){
  return count<1?-1:((index+step)%count+count)%count
}

// Break the trace at capture cuts. Keep the first/last and local extrema in
// each pixel column, in sample order, so sharp peaks survive long recordings.
export function previewTrace(frames:Frame[],columns=720){
  const end=frames.at(-1)?.t||1
  const width=Math.max(1,Math.round(columns))
  let peak=0
  for(const f of frames)for(const q of f.v)peak=Math.max(peak,Math.abs(q))
  const limit=Math.max(5,Math.ceil(peak/5)*5)
  const x=(i:number)=>frames[i].t/end*width
  const y=(i:number,k:number)=>100-frames[i].v[k]*90/limit
  const paths=Array.from({length:6},(_,k)=>{
    let path=''
    for(let i=0;i<frames.length;){
      const pixel=Math.floor(x(i))
      let next=i+1,low=i,high=i
      while(next<frames.length&&!frames[next].cut&&Math.floor(x(next))===pixel){
        if(frames[next].v[k]<frames[low].v[k])low=next
        if(frames[next].v[k]>frames[high].v[k])high=next
        next++
      }
      let last=-1
      for(const j of [i,Math.min(low,high),Math.max(low,high),next-1]){
        if(j===last)continue
        path+=(j===0||frames[j].cut?'M':'L')+x(j).toFixed(2)+' '+y(j,k).toFixed(2)
        last=j
      }
      i=next
    }
    return path
  })
  return {paths,limit,width,end}
}
