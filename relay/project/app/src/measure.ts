import {Hz} from './signal.ts'

function finiteRow(row:readonly number[]){
  // 稀疏数组的 every 会跳过空位。
  for(let i=0;i<row.length;i++)if(!Number.isFinite(row[i]))return false
  return true
}

// Rolling arrival statistics. Keep the raw simulator's timestamps separate
// from the moment a group of samples is handed over to the page.
export class Reception {
  private sequence=0
  private previous:number|null=null
  private batch=0
  private arrival=0
  private seen=0
  private gaps=new Float64Array(240)
  readonly count={samples:0,missing:0,repeat:0,invalid:0,broken:0,badBatch:0}
  // 仅针对固定 100 Hz 的本机模拟源。外部日志、手柄和这个时钟彼此独立。
  push(t:number,raw:readonly number[]):'ok'|'gap'|'reject'{
    const tick=t*Hz,index=Math.round(tick)
    if(!Number.isSafeInteger(index)||index<1||Math.abs(tick-index)>1e-5||raw.length!==10||!finiteRow(raw)){
      this.count.invalid++;return 'reject'
    }
    if(index<=this.sequence){this.count.repeat++;return 'reject'}
    const missing=index-this.sequence-1
    this.sequence=index
    this.count.samples++
    if(!missing)return 'ok'
    this.count.missing+=missing;this.count.broken++
    return 'gap'
  }
  badFrame=()=>{this.count.invalid++}
  badPacket=()=>{this.count.badBatch++}
  arrive(ms:number){
    if(this.arrival===this.count.samples)return
    if(this.previous!==null){
      this.gaps[this.seen%this.gaps.length]=ms-this.previous
      this.seen++
    }
    this.batch=this.count.samples-this.arrival
    this.arrival=this.count.samples
    this.previous=ms
  }
  snapshot(){
    const n=Math.min(this.seen,this.gaps.length)
    const times=Array.from({length:n},(_,i)=>this.gaps[(this.seen-n+i)%this.gaps.length])
    const sorted=times.slice().sort((a,b)=>a-b)
    return {...this.count,batch:this.batch,times,p95:n?sorted[Math.ceil(n*.95)-1]:null}
  }
}

// 丢弃损坏的桥接消息，保持后一批可读。无有效帧时不更新收样时间。
export function ingestPacket(data:unknown,ingest:(t:number,raw:number[])=>boolean,
    invalid:()=>void,malformed:()=>void):boolean{
  if(!Array.isArray(data)||!data.length||data.length>Hz*2){malformed();return false}
  let taken=false
  for(const row of data){
    if(!Array.isArray(row)||row.length!==11||typeof row[0]!=='number'){invalid();continue}
    if(ingest(row[0],row.slice(1)))taken=true
  }
  return taken
}
